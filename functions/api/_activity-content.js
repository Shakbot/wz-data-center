const CHUNK_LENGTH = 180000;
export const MAX_ACTIVITY_REQUEST_BYTES = 24 * 1024 * 1024;

export function ensureActivityContent(db) {
  return db.prepare(`CREATE TABLE IF NOT EXISTS activity_content_chunks (
    activity_id TEXT NOT NULL, content_key TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (activity_id, content_key, part)
  )`).run();
}

export async function readActivityContent(db, id, editor, today) {
  const column = editor ? "draft" : "published";
  const { results } = await db.prepare(`SELECT a.revision, a.published IS NOT NULL AS published,
    CASE WHEN c.part IS NULL THEN a.${column} ELSE NULL END AS inline_content, c.payload
    FROM activities a LEFT JOIN activity_content_chunks c
      ON c.activity_id = a.id AND c.content_key = json_extract(a.${column}, '$._payload')
    WHERE a.id = ? AND a.${column} IS NOT NULL
      AND (? OR json_extract(a.${column}, '$.start') <= ?)
    ORDER BY c.part`).bind(id, editor ? 1 : 0, today).all();
  if (!results.length) return null;
  const { revision, published, inline_content } = results[0];
  const content = inline_content ?? results.map((row) => row.payload).join("");
  return { ...JSON.parse(content), id, revision, ...(editor && { published: Boolean(published) }) };
}

export function prepareActivityContent(db, id, activity, revision) {
  const serialized = JSON.stringify(activity);
  if (serialized.length <= CHUNK_LENGTH) return { reference: serialized, chunks: [] };

  const key = crypto.randomUUID();
  const reference = JSON.stringify({ title: activity.title, start: activity.start, end: activity.end, _payload: key });
  const chunks = [];
  for (let start = 0; start < serialized.length;) {
    let end = Math.min(start + CHUNK_LENGTH, serialized.length);
    if (/[\uD800-\uDBFF]/.test(serialized[end - 1])) end--;
    const chunk = serialized.slice(start, end);
    const part = chunks.length;
    // A stale edit must leave neither content nor dangling chunks behind.
    const statement = revision == null
      ? db.prepare("INSERT INTO activity_content_chunks VALUES (?, ?, ?, ?)").bind(id, key, part, chunk)
      : db.prepare(`INSERT INTO activity_content_chunks SELECT ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM activities WHERE id = ? AND revision = ?)`)
        .bind(id, key, part, chunk, id, revision);
    chunks.push(statement);
    start = end;
  }
  return { reference, chunks };
}

export function removeUnusedActivityContent(db, id) {
  return db.prepare(`DELETE FROM activity_content_chunks
    WHERE activity_id = ? AND NOT EXISTS (
      SELECT 1 FROM activities WHERE id = ?
        AND (json_extract(draft, '$._payload') = content_key OR json_extract(published, '$._payload') = content_key)
    )`).bind(id, id);
}

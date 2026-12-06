import { isAdmin, json, readState, userFromRequest } from "./_utils.js";
import { activityDay, validateActivity } from "../../activity/model.mjs";
import {
  ensureActivityContent, MAX_ACTIVITY_REQUEST_BYTES, prepareActivityContent, readActivityContent, removeUnusedActivityContent,
} from "./_activity-content.js";

async function requireAdmin(session, db) {
  const state = await readState(db);
  const actor = state?.users.find((user) => user.identityCode === session.identity_code);
  return isAdmin(actor) ? null : json({ error: "仅全体管理员可以管理活动" }, 403);
}

export async function onRequest({ request, env }) {
  if (!env.DB) return json({ error: "数据库未绑定" }, 500);
  const db = env.DB;
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const method = request.method;
  const editor = method !== "GET" || url.searchParams.get("scope") === "manage";
  if (!["GET", "POST", "DELETE"].includes(method)) return json({ error: "不支持的操作" }, 405);
  try {
    const session = await userFromRequest(request, db);
    if (!session) return json({ error: "请先登录 OGDC" }, 401);
    if (editor) {
      const denial = await requireAdmin(session, db);
      if (denial) return denial;
    }
    await db.prepare(`CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY, revision INTEGER NOT NULL, draft TEXT NOT NULL, published TEXT
    )`).run();
    await ensureActivityContent(db);

    if (method === "GET") {
      if (id) {
        const activity = await readActivityContent(db, id, editor, activityDay());
        if (!activity) return json({ error: "找不到活动" }, 404);
        return json({ activity });
      }
      const column = editor ? "draft" : "published";
      const result = await db.prepare(`SELECT id, revision, published IS NOT NULL AS published,
        json_extract(${column}, '$.title') AS title, json_extract(${column}, '$.start') AS start,
        json_extract(${column}, '$.end') AS end FROM activities WHERE ${column} IS NOT NULL`).all();
      const today = activityDay();
      const activities = result.results
        .filter((row) => editor || row.start <= today)
        .map((row) => ({ ...row, published: Boolean(row.published) }));
      return json({ activities });
    }

    const length = Number(request.headers.get("content-length"));
    if (length > MAX_ACTIVITY_REQUEST_BYTES) return json({ error: "单次保存的活动内容不能超过 24 MB" }, 413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_ACTIVITY_REQUEST_BYTES) return json({ error: "单次保存的活动内容不能超过 24 MB" }, 413);
    let body;
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
      if (!body || Array.isArray(body) || typeof body !== "object") throw new Error();
    } catch {
      return json({ error: "请提交有效的 JSON" }, 400);
    }

    if (id && (!Number.isSafeInteger(body.revision) || body.revision < 1)) {
      return json({ error: "缺少活动修订号" }, 400);
    }
    if (method === "DELETE") {
      if (!id) return json({ error: "缺少活动编号" }, 400);
      const [result] = await db.batch([
        db.prepare("DELETE FROM activities WHERE id = ? AND revision = ?").bind(id, body.revision),
        removeUnusedActivityContent(db, id),
      ]);
      return result.meta.changes ? json({ ok: true }) : json({ error: "活动已被更新或移除，请重新读取" }, 409);
    }
    if (!["draft", "publish"].includes(body.action)) return json({ error: "请选择保存草稿或发布" }, 400);
    let activity;
    try {
      activity = validateActivity(body.activity);
    } catch (error) {
      return json({ error: error.message }, 400);
    }
    const activityId = id || crypto.randomUUID();
    const { reference, chunks } = prepareActivityContent(db, activityId, activity, id ? body.revision : null);
    const publish = body.action === "publish";
    if (!id) {
      await db.batch([
        db.prepare("INSERT INTO activities (id, revision, draft, published) VALUES (?, 1, ?, ?)")
          .bind(activityId, reference, publish ? reference : null),
        ...chunks,
      ]);
      return json({ activity: { ...activity, id: activityId, revision: 1, published: publish } }, 201);
    }
    const result = await db.batch([...chunks, db.prepare(`UPDATE activities SET revision = revision + 1, draft = ?,
      published = CASE WHEN ? THEN ? ELSE published END WHERE id = ? AND revision = ?
      RETURNING published IS NOT NULL AS published`).bind(reference, publish ? 1 : 0, reference, id, body.revision),
      removeUnusedActivityContent(db, id),
    ]);
    const row = result[chunks.length].results[0];
    return row
      ? json({ activity: { ...activity, id, revision: body.revision + 1, published: Boolean(row.published) } })
      : json({ error: "活动已被更新或移除，请重新读取" }, 409);
  } catch (error) {
    console.error("Activities API:", error);
    return json({ error: "活动服务暂时不可用，请稍后重试" }, 500);
  }
}

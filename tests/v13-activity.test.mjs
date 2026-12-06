import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { MAX_ACTIVITY_IMAGE_BYTES, activityDay, activityStatus, orderActivities, validateActivity } from "../activity/model.mjs";
import { onRequest } from "../functions/api/activities.js";
import { onRequestPut as savePlatformState } from "../functions/api/state.js";
import { ensureSchema, writeState } from "../functions/api/_utils.js";
import { pendingReminders } from "../reminders.mjs";

test("reminders use publication, grant and actual training submission times", () => {
  const now = Date.parse("2026-12-06T10:00:00Z");
  const before = (days) => new Date(now - days * 86400000).toISOString();
  const state = {
    announcements: [
      { id: "open", createdAt: before(30) },
      { id: "read", createdAt: before(1), readBy: ["03"] },
      { id: "expired", createdAt: before(30.01) },
      { id: "future", createdAt: before(-1) },
    ],
    medals: [
      { id: "mine", userIdentityCode: "03", createdAt: before(7) },
      { id: "other", userIdentityCode: "04", createdAt: before(1) },
    ],
  };
  const training = [
    { id: "new", createdAt: before(3), date: "2025-06-12" },
    { id: "promoted", trainingIncluded: true, trainingPromotedAt: before(1), createdAt: before(15) },
    { id: "old-edited", createdAt: before(4), updatedAt: before(1) },
  ];
  const result = pendingReminders(state, "03", training, now);
  assert.deepEqual(result.announcements.map(({ id }) => id), ["open"]);
  assert.deepEqual(result.medals.map(({ id }) => id), ["mine"]);
  assert.deepEqual(result.training.map(({ id }) => id), ["promoted", "new"]);
});

test("activity dates include both endpoints in the Asia/Shanghai time zone", () => {
  const base = { id: "current", title: "Club event", start: "2026-12-06", end: "2026-12-06", blocks: [] };
  assert.equal(activityDay(new Date("2026-12-05T16:00:00Z")), "2026-12-06");
  assert.equal(activityStatus(base, "2026-12-06"), "current");
  assert.equal(activityStatus(base, "2026-12-07"), "past");
  assert.equal(activityStatus(base, "2026-12-05"), "upcoming");
  assert.deepEqual(orderActivities([{ ...base, id: "past", start: "2026-12-05", end: "2026-12-05" }, base], "2026-12-06").map(({ id }) => id), ["current", "past"]);
  assert.throws(() => validateActivity({ ...base, end: "2026-12-32" }));
  assert.throws(() => validateActivity({ ...base, blocks: [{ type: "link", value: "http://example.test/" }] }));
});

function memoryDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  return {
    prepare(query) {
      const statement = sqlite.prepare(query);
      function wrap(args = []) {
        return {
          bind: (...values) => wrap(values),
          first: () => statement.get(...args) || null,
          all: () => ({ results: statement.all(...args) }),
          run: () => ({ meta: { changes: statement.run(...args).changes } }),
          execute: () => /RETURNING/i.test(query) ? { results: statement.all(...args) } : { meta: { changes: statement.run(...args).changes } },
        };
      }
      return wrap();
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map((statement) => statement.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

test("featured medal changes require ownership of the medal and permission to edit the member", async () => {
  const db = memoryDatabase();
  await ensureSchema(db);
  const state = {
    legacyObserverCleanupV12: true,
    users: [{ identityCode: "03", role: "一般运动员" }, { identityCode: "04", role: "一般运动员" }],
    medals: [{ id: "admin-medal", userIdentityCode: "03" }, { id: "member-medal", userIdentityCode: "04" }],
    announcements: [],
  };
  await writeState(db, state);
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind("owner-token", "03", "2026-12-06").run();
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind("member-token", "04", "2026-12-06").run();
  const save = async (token, next) => savePlatformState({
    request: new Request("https://club.test/api/state", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ state: next }),
    }),
    env: { DB: db },
  });
  const wrongMedal = structuredClone(state);
  wrongMedal.users[1].featuredMedalId = "admin-medal";
  assert.equal((await save("member-token", wrongMedal)).status, 400);
  const wrongMember = structuredClone(state);
  wrongMember.users[0].featuredMedalId = "admin-medal";
  assert.equal((await save("member-token", wrongMember)).status, 403);
  const ownMedal = structuredClone(state);
  ownMedal.users[1].featuredMedalId = "member-medal";
  const saved = await save("member-token", ownMedal);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).state.users[1].featuredMedalId, "member-medal");
  assert.equal((await save("owner-token", state)).status, 200);
});

test("activity API checks permissions and revisions and keeps published content separate", async () => {
  const db = memoryDatabase();
  await ensureSchema(db);
  await writeState(db, { legacyObserverCleanupV12: true, users: [
    { identityCode: "03", role: "一般运动员" }, { identityCode: "04", role: "一般运动员" },
  ] });
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind("owner-token", "03", "2026-12-06").run();
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind("member-token", "04", "2026-12-06").run();
  function call(path, token, method = "GET", body) {
    const request = new Request(`https://club.test/api/activities${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method,
      body: body && JSON.stringify(body),
    });
    return onRequest({ request, env: { DB: db } });
  }
  const activity = { title: "Club Event", start: activityDay(), end: activityDay(), blocks: [{ type: "text", value: "Practice" }] };
  assert.equal((await call("", null)).status, 401);
  assert.equal((await call("?scope=manage", "member-token")).status, 403);
  assert.equal((await call("", "member-token", "POST", { action: "draft", activity })).status, 403);
  const draft = await call("", "owner-token", "POST", { action: "draft", activity });
  assert.equal(draft.status, 201);
  const { id, revision } = (await draft.json()).activity;
  assert.deepEqual((await (await call("", "member-token")).json()).activities, []);
  const future = { ...activity, start: "9999-01-01", end: "9999-01-02" };
  const scheduled = await call("", "owner-token", "POST", { action: "publish", activity: future });
  assert.equal(scheduled.status, 201);
  const scheduledId = (await scheduled.json()).activity.id;
  assert.equal((await call(`?id=${scheduledId}`, "member-token")).status, 404);
  assert.deepEqual((await (await call("", "member-token")).json()).activities, []);
  assert.equal((await call(`?id=${id}`, "member-token")).status, 404);
  const published = await call(`?id=${id}`, "owner-token", "POST", { action: "publish", activity, revision });
  assert.equal(published.status, 200);
  const update = { ...activity, title: "Unpublished change" };
  const save = await call(`?id=${id}`, "owner-token", "POST", { action: "draft", activity: update, revision: 2 });
  assert.equal(save.status, 200);
  assert.equal((await (await call(`?id=${id}`, "member-token")).json()).activity.title, "Club Event");
  assert.equal((await (await call(`?scope=manage&id=${id}`, "owner-token")).json()).activity.title, "Unpublished change");
  assert.equal((await call(`?id=${id}`, "owner-token", "DELETE", { revision: 2 })).status, 409);
  assert.equal((await call(`?id=${id}`, "owner-token", "DELETE", { revision: 3 })).status, 200);
  assert.deepEqual((await (await call("", "member-token")).json()).activities, []);
  const image = (size) => `data:image/png;base64,${Buffer.alloc(size).toString("base64")}`;
  const withImage = {
    ...activity, blocks: [{ type: "image", value: image(MAX_ACTIVITY_IMAGE_BYTES), caption: "活动图片" }],
  };
  assert.throws(() => validateActivity({ ...activity, blocks: [{ type: "image", value: image(MAX_ACTIVITY_IMAGE_BYTES + 1) }] }), /4 MB/);
  const large = await call("", "owner-token", "POST", { action: "publish", activity: withImage });
  assert.equal(large.status, 201);
  const largeId = (await large.json()).activity.id;
  const chunks = () => db.prepare("SELECT payload FROM activity_content_chunks WHERE activity_id = ?").bind(largeId).all().results;
  const stored = chunks();
  assert.ok(stored.length > 1);
  assert.ok(stored.every(({ payload }) => Buffer.byteLength(payload) < 2000000));
  const stale = await call(`?id=${largeId}`, "owner-token", "POST", { action: "draft", activity: withImage, revision: 99 });
  assert.equal(stale.status, 409);
  assert.equal(chunks().length, stored.length);
  const savedDraft = await call(`?id=${largeId}`, "owner-token", "POST", { action: "draft", activity, revision: 1 });
  assert.equal(savedDraft.status, 200);
  const live = await call(`?id=${largeId}`, "member-token");
  assert.deepEqual((await live.json()).activity.blocks, withImage.blocks);
  assert.equal((await call(`?id=${largeId}`, "owner-token", "DELETE", { revision: 2 })).status, 200);
  assert.deepEqual(chunks(), []);
});

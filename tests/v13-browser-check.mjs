import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { onRequest } from "../functions/api/activities.js";
import { ensureSchema, writeState } from "../functions/api/_utils.js";
import { activityDay } from "../activity/model.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.OGDC_PLAYWRIGHT || "playwright");
const sqlite = new DatabaseSync(":memory:");
const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    function wrap(args = []) {
      return {
        bind: (...values) => wrap(values),
        first: () => statement.get(...args) || null,
        all: () => ({ results: statement.all(...args) }),
        run: () => ({ meta: { changes: statement.run(...args).changes } }),
      };
    }
    return wrap();
  },
};
const today = activityDay();
const now = new Date().toISOString();
const users = [
  { identityCode: "03", gameId: "OG_765", name: "Test Admin", role: "一般运动员" },
  { identityCode: "04", gameId: "OG_WiFi", name: "Test Member", role: "一般运动员" },
  { identityCode: "T0", gameId: "OG_cny", name: "Test Invitee", role: "特邀运动员" },
];
const state = {
  users, legacyObserverCleanupV12: true, matchRecords: [],
  seasons: [{ id: "season", shortName: "26NS", name: "2026年度常规赛季", start: "2026-01-01", end: "2026-12-31" }],
  announcements: [{ id: "a", title: "训练时间调整", body: "今晚 20:00 集合", createdAt: now, createdBy: "03", readBy: [] }],
  medals: [{ id: "m", userIdentityCode: "03", text: "赛训贡献", level: "gold", createdAt: now }],
  records: [{ id: "r", userIdentityCode: "03", seasonId: "season", date: today, matchOrder: 1, rating: 1.2, adr: 88, rws: 11, createdAt: now }],
};
await ensureSchema(db);
await writeState(db, state);
for (const user of users) db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(`token-${user.identityCode}`, user.identityCode, now).run();
const mime = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", jpg: "image/jpeg", png: "image/png" };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/api/activities") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const response = await onRequest({ request: new Request(url, { method: req.method, headers: req.headers, body }), env: { DB: db } });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(await response.text());
    }
    if (url.pathname === "/api/state") {
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ state, identityCode: req.headers.authorization.split("-").at(-1) }));
    }
    const path = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    assert.match(path, /^\/(?:activity\/|assets\/)?[\w./-]+$/);
    assert.ok(!path.includes(".."));
    const type = mime[path.split(".").at(-1)];
    if (!type) return res.writeHead(404).end();
    const bytes = await readFile(new URL(`..${path}`, import.meta.url));
    res.writeHead(200, { "content-type": type }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.OGDC_CHROMIUM, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  context.on("page", (tab) => tab.on("pageerror", (error) => errors.push(error.message)));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.getByText("V13.0  ©OJiPC Gaming", { exact: true }).waitFor();
  await page.evaluate(() => localStorage.setItem("og-esports-token-v2", "token-03"));
  await page.reload();
  const reminder = page.getByRole("dialog", { name: "未尽事宜提醒" });
  await reminder.getByRole("button", { name: /训练时间调整/ }).waitFor();
  assert.equal(await reminder.locator(".reminder-row").count(), 3);
  if (process.env.OGDC_QA_DIR) await page.screenshot({ path: `${process.env.OGDC_QA_DIR}/v13-reminder.png` });
  await reminder.getByRole("button", { name: /训练时间调整/ }).click();
  await page.getByRole("dialog", { name: "训练时间调整" }).waitFor();
  assert.equal(await reminder.count(), 0);
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.reload();
  await reminder.getByRole("button", { name: /赛训贡献/ }).click();
  await page.getByRole("heading", { name: "勋章系统", exact: true }).waitFor();
  await page.reload();
  await reminder.getByRole("button", { name: /近 3 日新增 1 条训练记录/ }).click();
  await page.getByRole("heading", { name: "训练填报", exact: true }).waitFor();
  await page.getByRole("button", { name: /色彩风格/ }).click();
  await page.getByRole("button", { name: "蔚蓝", exact: true }).click();
  assert.equal(await page.locator("body").getAttribute("data-color-theme"), "azure");
  await page.getByRole("button", { name: "收起侧栏", exact: true }).click();
  await page.locator(".workspace.sidebar-collapsed").waitFor();
  await page.getByRole("button", { name: "展开侧栏", exact: true }).click();
  await page.locator(".nav [data-view=activity]").click();
  const activity = page.frameLocator(".activity-frame");
  await activity.getByText("暂无活动", { exact: true }).waitFor();
  const editorPromise = context.waitForEvent("page");
  await page.getByRole("link", { name: "编辑", exact: true }).click();
  const editor = await editorPromise;
  await editor.getByLabel("活动名称").fill("俱乐部训练日");
  await editor.getByRole("button", { name: "正文", exact: true }).click();
  await editor.getByLabel("内容", { exact: true }).fill("测试活动正文");
  await editor.getByRole("button", { name: "保存草稿" }).click();
  await editor.getByText("草稿已保存").waitFor();
  assert.equal(await activity.getByText("俱乐部训练日", { exact: true }).count(), 0);
  await editor.getByRole("button", { name: "预览", exact: true }).click();
  await editor.getByRole("dialog").getByText("测试活动正文").waitFor();
  await editor.getByRole("button", { name: "关闭", exact: true }).click();
  await editor.getByRole("button", { name: "发布", exact: true }).click();
  await editor.getByText("活动已发布", { exact: true }).waitFor();
  await activity.getByRole("heading", { name: "俱乐部训练日" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("heading", { name: "活动中心", exact: true }).waitFor();
  assert.ok(await page.getByRole("heading", { name: "活动中心", exact: true }).evaluate((heading) => heading.getBoundingClientRect().top < 100));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.OGDC_QA_DIR) await page.screenshot({ path: `${process.env.OGDC_QA_DIR}/v13-activity-mobile.png`, fullPage: true });
  await editor.getByRole("button", { name: "新增", exact: true }).click();
  await editor.getByLabel("活动名称").fill("往期集训");
  await editor.getByLabel("开始日期").fill("2020-01-01");
  await editor.getByLabel("结束日期").fill("2020-01-02");
  await editor.getByRole("button", { name: "发布", exact: true }).click();
  await activity.getByRole("button", { name: /往期集训/ }).click();
  await activity.getByRole("heading", { name: "往期集训" }).waitFor();
  assert.equal(await activity.locator(".activity-card.past").count(), 1);
  await activity.getByRole("button", { name: /俱乐部训练日/ }).click();
  await activity.getByRole("heading", { name: "俱乐部训练日" }).waitFor();
  await page.reload();
  await reminder.waitFor();
  await page.mouse.click(4, 4);
  await reminder.waitFor({ state: "detached" });
  await page.evaluate(() => localStorage.setItem("og-esports-token-v2", "token-04"));
  state.announcements[0].readBy.push("04");
  await page.reload();
  await page.locator(".nav [data-view=activity]").waitFor({ state: "attached" });
  assert.equal(await reminder.count(), 0);
  await page.getByRole("button", { name: "菜单" }).click();
  await page.locator(".nav [data-view=activity]").click();
  await activity.getByRole("heading", { name: "俱乐部训练日" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "编辑", exact: true }).count(), 0);
  assert.equal(await page.locator("canvas.splash-cursor-canvas").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Desktop and mobile activity and reminder flows passed");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}

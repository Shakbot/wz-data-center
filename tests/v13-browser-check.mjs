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
        execute: () => /RETURNING/i.test(sql) ? { results: statement.all(...args) } : { meta: { changes: statement.run(...args).changes } },
      };
    }
    return wrap();
  },
  async batch(statements) {
    return statements.map((statement) => statement.execute());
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
  medals: [
    { id: "m", userIdentityCode: "03", text: "赛训贡献", level: "gold", createdAt: now, memberOrder: 1 },
    ...[["gold", "金", 4], ["silver", "银", 7], ["bronze", "铜", 10]].flatMap(([level, label, count]) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${level}-${index}`, userIdentityCode: "04", level, text: `${label}质荣誉 ${index + 1}`, memberOrder: index + 1,
      }))),
  ],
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
      if (req.method === "PUT") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        Object.assign(state, JSON.parse(Buffer.concat(chunks)).state);
      }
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
  await page.getByText("V13.2  ©OJiPC Gaming", { exact: true }).waitFor();
  assert.ok(await page.locator(".login-bg-image").evaluate((image) => image.getBoundingClientRect().right <= document.querySelector(".login-panel").getBoundingClientRect().left));
  if (process.env.OGDC_QA_DIR) await page.screenshot({ path: `${process.env.OGDC_QA_DIR}/v131-login.png` });
  await page.evaluate(() => localStorage.setItem("og-esports-token-v2", "token-03"));
  await page.reload();
  const reminder = page.getByRole("dialog", { name: "未尽事宜提醒" });
  await reminder.getByRole("button", { name: /训练时间调整/ }).waitFor();
  assert.equal(await reminder.locator(".reminder-row").count(), 3);
  await reminder.getByRole("button", { name: /训练时间调整/ }).click();
  await page.getByRole("dialog", { name: "训练时间调整" }).waitFor();
  assert.equal(await reminder.count(), 0);
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.reload();
  await reminder.getByRole("button", { name: /赛训贡献/ }).click();
  await page.getByRole("heading", { name: "勋章系统", exact: true }).waitFor();
  await page.getByLabel("选择成员").selectOption("04");
  assert.deepEqual(await Promise.all(["gold", "silver", "bronze"].map((color) => page.locator(`.medal-orbit.${color} button`).count())), [3, 6, 9]);
  assert.deepEqual(await page.locator(".medal-orbit-track").evaluateAll((tracks) =>
    tracks.map((track) => getComputedStyle(track).animationDirection)), ["normal", "reverse", "normal"]);
  await page.getByRole("button", { name: "暂停勋章旋转" }).click();
  if (process.env.OGDC_QA_DIR) await page.screenshot({ path: `${process.env.OGDC_QA_DIR}/v131-medals.png`, fullPage: true });
  await page.getByRole("button", { name: "金质勋章：金质荣誉 1", exact: true }).click();
  const vault = page.getByRole("dialog", { name: "OG_WiFi · 全部勋章" });
  assert.equal(await vault.locator(".vault-row").count(), 21);
  await vault.locator('[data-drag-medal="gold-3"]').dragTo(vault.locator('[data-drag-medal="gold-0"]'));
  await vault.getByText(/已保存/).waitFor();
  assert.equal(await page.locator(".medal-orbit.gold button").first().getAttribute("title"), "金质荣誉 4");
  const silver = vault.getByRole("button", { name: "展示 银质荣誉 2", exact: true });
  assert.equal(await silver.evaluate((button) => button.nextElementSibling.dataset.action), "move-medal");
  await silver.click();
  await vault.getByRole("button", { name: "展示中 银质荣誉 2", exact: true }).waitFor();
  await vault.getByText(/已保存/).waitFor();
  assert.equal(await page.locator(".medal-orbit.silver button").first().getAttribute("title"), "银质荣誉 1");
  page.once("dialog", (dialog) => dialog.accept());
  await vault.getByRole("button", { name: "删除 铜质荣誉 10", exact: true }).click();
  await vault.getByText(/已保存/).waitFor();
  assert.equal(await vault.locator(".vault-row").count(), 20);
  await page.reload();
  await reminder.getByRole("button", { name: /近 3 日新增 1 条训练记录/ }).click();
  await page.getByRole("heading", { name: "训练填报", exact: true }).waitFor();
  assert.ok(await page.locator(".training-definition-panel").count());
  await page.locator(".nav [data-view=matches]").click();
  assert.equal(await page.getByRole("heading", { name: "赛训定义", exact: true }).count(), 0);
  await page.locator(".nav [data-view=users]").click();
  assert.equal(await page.getByRole("heading", { name: /5E 链接后台/ }).count(), 0);
  assert.ok(await page.locator("[data-form=profile]").evaluate((profile) => Boolean(profile.compareDocumentPosition(document.querySelector("[data-form=register]")) & Node.DOCUMENT_POSITION_FOLLOWING)));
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
  await editor.getByRole("button", { name: "图片", exact: true }).click();
  const image = Buffer.alloc(4 * 1024 * 1024);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII=", "base64");
  png.copy(image);
  await editor.locator('input[type="file"]').setInputFiles({ name: "banner.png", mimeType: "image/png", buffer: image });
  await editor.getByPlaceholder("已上传图片，可用链接替换").waitFor();
  await editor.getByRole("button", { name: "保存草稿" }).click();
  await editor.getByText("草稿已保存").waitFor();
  assert.equal(await activity.getByText("俱乐部训练日", { exact: true }).count(), 0);
  await editor.getByRole("button", { name: "预览", exact: true }).click();
  await editor.getByRole("dialog").getByText("测试活动正文").waitFor();
  await editor.getByRole("button", { name: "关闭", exact: true }).click();
  await editor.getByRole("button", { name: "发布", exact: true }).click();
  await editor.getByText("活动已发布", { exact: true }).waitFor();
  await activity.getByRole("heading", { name: "俱乐部训练日" }).waitFor();
  assert.ok(await activity.locator("img").evaluate((image) => image.src.length > 5000000));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("heading", { name: "活动中心", exact: true }).waitFor();
  assert.ok(await page.getByRole("heading", { name: "活动中心", exact: true }).evaluate((heading) => heading.getBoundingClientRect().top < 100));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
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
  await page.getByRole("button", { name: "菜单" }).click();
  await page.locator(".nav [data-view=medals]").click();
  await page.getByLabel("选择成员").selectOption("03");
  await page.getByRole("button", { name: "查看 OG_765 的全部勋章" }).click();
  const memberVault = page.getByRole("dialog", { name: "OG_765 · 全部勋章" });
  assert.equal(await memberVault.locator("[draggable], [data-action=move-medal], [data-action=delete-medal], [data-action=feature-medal]").count(), 0);
  await memberVault.getByRole("button", { name: "关闭" }).click();
  await page.getByLabel("选择成员").selectOption("04");
  if (process.env.OGDC_QA_DIR) await page.screenshot({ path: `${process.env.OGDC_QA_DIR}/v131-medals-mobile.png`, fullPage: true });
  await page.getByRole("button", { name: "查看 OG_WiFi 的全部勋章" }).click();
  assert.equal(await vault.locator("[data-action=delete-medal]").count(), 0);
  await vault.getByRole("button", { name: "展示中 银质荣誉 2", exact: true }).waitFor();
  await vault.getByRole("button", { name: "上移 金质荣誉 1", exact: true }).click();
  await vault.getByText(/已保存/).waitFor();
  assert.equal(await page.locator(".medal-orbit.gold button").first().getAttribute("title"), "金质荣誉 1");
  assert.equal(await page.locator(".sidebar-profile .medal").textContent(), "银质荣誉 2");
  await vault.getByRole("button", { name: "展示 铜质荣誉 3", exact: true }).click();
  await vault.getByText(/已保存/).waitFor();
  assert.equal(await page.locator(".sidebar-profile .medal").textContent(), "铜质荣誉 3");
  await page.reload();
  await page.locator(".sidebar-profile .medal").getByText("铜质荣誉 3", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Desktop and mobile activity and reminder flows passed");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}

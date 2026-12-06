import { ACTIVITY_IMAGE_TYPES, MAX_ACTIVITY_IMAGE_BYTES, activityDay, activityStatus, orderActivities, validateActivity } from "./model.mjs?v=13.1";
import { activityApi, applyActivityTheme, dateRange, element, labels, renderActivityArticle } from "./ui.mjs?v=13.1";

const editor = document.querySelector("#activity-editor");
const form = document.querySelector("#activity-form");
const fields = document.querySelector("#edit-fields");
const library = document.querySelector("#editor-list");
const blockList = document.querySelector("#editor-blocks");
const statusLine = document.querySelector("#editor-status");
const remove = document.querySelector("#delete-activity");
const add = document.querySelector("#new-activity");
const preview = document.querySelector("#editor-preview");
const types = { heading: "标题", text: "正文", image: "图片", video: "视频", audio: "音频", link: "链接", html: "HTML" };
let activities = [];
let active = null;
let blocks = [];
let dirty = false;
let busy = false;
applyActivityTheme();

function status(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("is-error", error);
}

function setBusy(value) {
  busy = value;
  fields.disabled = value;
  add.disabled = value;
  for (const button of library.querySelectorAll("button")) button.disabled = value;
}

function mayLeave() {
  return !dirty || confirm("放弃尚未保存的修改？");
}

function renderLibrary() {
  const today = activityDay();
  library.replaceChildren(...orderActivities(activities, today).map((item) => {
    const button = element("button", "editor-list-item");
    button.type = "button";
    button.setAttribute("aria-pressed", String(active?.id === item.id));
    button.append(element("strong", "", item.title), element("small", "", item.published ? labels[activityStatus(item, today)] : "草稿"));
    button.addEventListener("click", () => {
      if (!busy && mayLeave()) void openActivity(item.id);
    });
    return button;
  }));
}

function blockAction(label, glyph, act, disabled = false) {
  const button = element("button", "ghost icon-button", glyph);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.disabled = disabled;
  button.addEventListener("click", act);
  return button;
}

function changePosition(index, offset) {
  [blocks[index + offset], blocks[index]] = [blocks[index], blocks[index + offset]];
  dirty = true;
  renderBlocks();
}

function labeledInput(label, input) {
  const field = element("label", "field");
  field.append(element("span", "", label), input);
  return field;
}

function formatText(buttonLabel, glyph, control, block, marker) {
  return blockAction(buttonLabel, glyph, () => {
    const start = control.selectionStart;
    const end = control.selectionEnd;
    const text = control.value.slice(start, end);
    control.setRangeText(`${marker}${text}${marker}`, start, end);
    block.value = control.value;
    dirty = true;
    control.focus();
    control.setSelectionRange(start + marker.length, end + marker.length);
  });
}

function imageUpload(block) {
  const upload = element("input");
  upload.type = "file";
  upload.accept = ACTIVITY_IMAGE_TYPES.join(",");
  upload.addEventListener("change", () => {
    const file = upload.files[0];
    if (!file) return;
    if (file.size > MAX_ACTIVITY_IMAGE_BYTES || !ACTIVITY_IMAGE_TYPES.includes(file.type)) {
      status("请选择不超过 4 MB 的 PNG、JPEG、GIF、WebP 或 AVIF 图片", true);
      return;
    }
    setBusy(true);
    const reader = new FileReader();
    reader.onload = () => {
      if (!blocks.includes(block)) return;
      block.value = String(reader.result);
      dirty = true;
      renderBlocks();
    };
    reader.onerror = () => status("无法读取图片", true);
    reader.onloadend = () => setBusy(false);
    reader.readAsDataURL(file);
  });
  return labeledInput("上传图片（单张最多 4 MB）", upload);
}

function renderBlocks() {
  blockList.replaceChildren(...blocks.map((block, index) => {
    const card = element("section", "editor-block");
    const head = element("div", "editor-block-head");
    const actions = element("div", "editor-block-actions");
    actions.append(
      blockAction("上移", "↑", () => changePosition(index, -1), index === 0),
      blockAction("下移", "↓", () => changePosition(index, 1), index === blocks.length - 1),
      blockAction("移除内容块", "×", () => { blocks.splice(index, 1); dirty = true; renderBlocks(); }),
    );
    head.append(element("strong", "", types[block.type]), actions);
    card.append(head);

    const longText = ["text", "html"].includes(block.type);
    const isMedia = !longText && block.type !== "heading";
    const value = element(longText ? "textarea" : "input");
    if (longText) {
      value.rows = block.type === "html" ? 8 : 4;
      if (block.type === "html") value.className = "editor-code";
    }
    if (isMedia) value.placeholder = "https://";
    value.maxLength = isMedia ? 500000 : 20000;
    const uploaded = block.type === "image" && block.value.startsWith("data:");
    value.value = uploaded ? "" : block.value;
    if (uploaded) value.placeholder = "已上传图片，可用链接替换";
    value.addEventListener("input", () => { block.value = value.value; dirty = true; });
    if (block.type === "text") {
      const formatting = element("div", "editor-block-actions");
      formatting.setAttribute("role", "group");
      formatting.setAttribute("aria-label", "正文格式");
      formatting.append(formatText("加粗", "B", value, block, "**"), formatText("斜体", "I", value, block, "_"));
      card.append(formatting);
    }
    card.append(labeledInput(isMedia ? "地址" : "内容", value));
    if (block.type === "image") card.append(imageUpload(block));
    if (isMedia) {
      const caption = element("input");
      caption.maxLength = 200;
      caption.value = block.caption || "";
      caption.addEventListener("input", () => { block.caption = caption.value; dirty = true; });
      card.append(labeledInput(block.type === "link" ? "链接文字" : "说明", caption));
    }
    return card;
  }));
}

function loadForm(activity) {
  active = activity;
  form.elements.namedItem("title").value = activity?.title || "";
  form.elements.namedItem("start").value = activity?.start || activityDay();
  form.elements.namedItem("end").value = activity?.end || activityDay();
  blocks = structuredClone(activity?.blocks || []);
  remove.hidden = !activity;
  dirty = false;
  renderBlocks();
  renderLibrary();
}

function formActivity() {
  const fields = new FormData(form);
  return validateActivity({ title: fields.get("title"), start: fields.get("start"), end: fields.get("end"), blocks });
}

async function refreshLibrary() {
  const result = await activityApi({ scope: "manage" });
  activities = result.activities;
  renderLibrary();
}

async function openActivity(id) {
  setBusy(true);
  try {
    const { activity } = await activityApi({ scope: "manage", id });
    loadForm(activity);
    status(activity.published ? `已发布 · ${dateRange(activity)}` : "草稿");
  } catch (error) {
    status(error.message, true);
  } finally {
    setBusy(false);
  }
}

function notifyPublished() {
  localStorage.setItem("ogdc-activity-updated", String(Date.now()));
}

add.addEventListener("click", () => {
  if (!mayLeave()) return;
  loadForm(null);
  status("");
  form.elements.namedItem("title").focus();
});
form.addEventListener("input", () => { dirty = true; });
form.addEventListener("click", (event) => {
  const type = event.target.closest("[data-add]")?.dataset.add;
  if (!type) return;
  if (blocks.length >= 40) {
    status("每项活动最多 40 个内容块", true);
    return;
  }
  blocks.push({ type, value: "" });
  dirty = true;
  renderBlocks();
  blockList.lastElementChild.querySelector("textarea, input").focus();
});
document.querySelector("#preview-activity").addEventListener("click", () => {
  try {
    const activity = formActivity();
    renderActivityArticle(document.querySelector("#preview-content"), activity, activityStatus(activity, activityDay()));
    preview.showModal();
  } catch (error) {
    status(error.message, true);
  }
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const action = event.submitter?.value || "draft";
  try {
    const activity = formActivity();
    setBusy(true);
    const query = active ? { id: active.id } : {};
    const result = await activityApi(query, {
      method: "POST",
      body: JSON.stringify({ action, activity, revision: active?.revision }),
    });
    if (action === "publish") notifyPublished();
    loadForm(result.activity);
    status(action === "publish" ? "活动已发布" : "草稿已保存");
    await refreshLibrary();
  } catch (error) {
    status(error.message, true);
  } finally {
    setBusy(false);
  }
});
remove.addEventListener("click", async () => {
  if (!active || busy || !confirm(`移除「${active.title}」？活动将从列表和展示页面中删除。`)) return;
  setBusy(true);
  try {
    await activityApi({ id: active.id }, { method: "DELETE", body: JSON.stringify({ revision: active.revision }) });
    notifyPublished();
    loadForm(null);
    status("活动已移除");
    await refreshLibrary();
  } catch (error) {
    status(error.message, true);
  } finally {
    setBusy(false);
  }
});
window.addEventListener("beforeunload", (event) => { if (dirty) event.preventDefault(); });
window.addEventListener("storage", (event) => {
  if (event.key === "og-esports-preferences-v2") applyActivityTheme();
});

try {
  await refreshLibrary();
  loadForm(null);
  editor.hidden = false;
  status("");
} catch (error) {
  status(error.message, true);
}

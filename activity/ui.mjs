import { mediaUrl } from "./model.mjs?v=13.1";

export const labels = { current: "进行中", upcoming: "未开始", past: "已结束" };

export function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

export function applyActivityTheme() {
  try {
    const { colorTheme } = JSON.parse(localStorage.getItem("og-esports-preferences-v2") || "{}");
    document.body.dataset.colorTheme = colorTheme === "azure" ? "azure" : "orange";
  } catch {
    document.body.dataset.colorTheme = "orange";
  }
}

export async function activityApi(query = {}, options = {}) {
  const params = new URLSearchParams(query);
  const token = localStorage.getItem("og-esports-token-v2");
  const response = await fetch(`/api/activities?${params}`, {
    ...options,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(options.body && { "content-type": "application/json" }),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "无法加载活动");
  return body;
}

export function dateRange(activity) {
  const date = (iso) => {
    const [year, month, day] = iso.split("-").map(Number);
    return `${year}年${month}月${day}日`;
  };
  return `${date(activity.start)} 至 ${date(activity.end)}`;
}

function renderHtml(value) {
  const frame = element("iframe", "activity-html");
  frame.title = "活动小网页";
  frame.setAttribute("sandbox", "");
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; media-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>body{margin:0;padding:16px;font:16px/1.55 system-ui,sans-serif;color:#ededee;background:#18191b}img,video{max-width:100%}a{color:#8ad3ff}</style>${value}`;
  return frame;
}

function renderText(value) {
  const paragraph = element("p", "activity-text");
  for (const part of value.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_)/g)) {
    if (part.startsWith("**") && part.endsWith("**")) paragraph.append(element("strong", "", part.slice(2, -2)));
    else if (part.startsWith("_") && part.endsWith("_")) paragraph.append(element("em", "", part.slice(1, -1)));
    else paragraph.append(document.createTextNode(part));
  }
  return paragraph;
}

function renderBlock(block) {
  const { type, value, caption } = block;
  if (type === "text") return renderText(value);
  if (type === "heading") return element("h2", "", value);
  if (type === "html") return renderHtml(value);
  const url = mediaUrl(value, type);
  if (!url) return null;
  if (type === "link") {
    const link = element("a", "activity-text-link", caption || url);
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }
  const figure = element("figure", "activity-media");
  const media = element(type === "image" ? "img" : type);
  media.src = url;
  if (type === "image") {
    media.alt = caption || "";
    media.referrerPolicy = "no-referrer";
    media.loading = "lazy";
  } else {
    media.controls = true;
    media.preload = "metadata";
  }
  figure.append(media);
  if (caption) figure.append(element("figcaption", "", caption));
  return figure;
}

export function renderActivityArticle(container, activity, status) {
  const header = element("header", "activity-article-head");
  header.append(element("span", `activity-state ${status}`, labels[status]), element("h1", "", activity.title));
  header.append(element("p", "activity-dates", dateRange(activity)));
  const content = element("div", "activity-body");
  for (const block of activity.blocks) {
    const rendered = renderBlock(block);
    if (rendered) content.append(rendered);
  }
  container.replaceChildren(header, content);
}

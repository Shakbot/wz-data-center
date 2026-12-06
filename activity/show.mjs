import { activityDay, activityStatus, orderActivities } from "./model.mjs?v=13.0";
import { activityApi, applyActivityTheme, dateRange, element, labels, renderActivityArticle } from "./ui.mjs?v=13.0";

applyActivityTheme();
const shell = document.querySelector("#activity-show");
const content = document.querySelector("#activity-content");
const list = document.querySelector("#activity-list");
const archive = list.closest("section");
const params = new URLSearchParams(location.search);
const embedded = params.get("embed") === "1";
if (embedded) document.body.classList.add("activity-embedded");
let selected = params.get("id");
let requested = selected;
let activities = [];
let today = activityDay();
let requestSequence = 0;

if (embedded) {
  new ResizeObserver(() => {
    parent.postMessage({ type: "ogdc-activity-height", height: shell.getBoundingClientRect().height }, location.origin);
  }).observe(shell);
}

function renderList() {
  archive.hidden = !activities.length;
  list.replaceChildren(...activities.map((activity) => {
    const status = activityStatus(activity, today);
    const button = element("button", `activity-card ${status}`);
    button.type = "button";
    button.setAttribute("aria-pressed", String(activity.id === selected));
    button.append(element("span", `activity-state ${status}`, labels[status]));
    button.append(element("strong", "", activity.title), element("span", "activity-dates", dateRange(activity)));
    button.addEventListener("click", () => {
      requested = activity.id;
      void showActivity(requested, true);
    });
    return button;
  }));
}

async function showActivity(id, scroll = false) {
  const sequence = ++requestSequence;
  const initial = activities.find((item) => item.id === id) || activities.find((item) => activityStatus(item, today) === "current");
  selected = initial?.id || null;
  renderList();
  if (!selected) {
    content.replaceChildren(element("section", "activity-empty", "暂无活动"));
    return;
  }
  content.replaceChildren(element("p", "", "正在加载活动"));
  try {
    const { activity } = await activityApi({ id: selected });
    if (sequence !== requestSequence) return;
    const article = element("article", "activity-article");
    renderActivityArticle(article, activity, activityStatus(activity, today));
    content.replaceChildren(article);
    if (scroll) {
      article.tabIndex = -1;
      article.focus({ preventScroll: true });
      article.scrollIntoView({ block: "start" });
    }
  } catch (error) {
    if (sequence === requestSequence) renderError(error, () => showActivity(id, scroll), content);
  }
}

function renderError(error, retry, container) {
  const button = element("button", "ghost", "重试");
  button.addEventListener("click", retry);
  container.replaceChildren(element("p", "", error.message), button);
}

async function refresh() {
  try {
    const result = await activityApi();
    today = activityDay();
    activities = orderActivities(result.activities, today);
    await showActivity(requested);
  } catch (error) {
    renderError(error, refresh, content);
  } finally {
    shell.setAttribute("aria-busy", "false");
  }
}

window.addEventListener("storage", (event) => {
  if (event.key === "ogdc-activity-updated") void refresh();
  if (event.key === "og-esports-preferences-v2") applyActivityTheme();
});
window.setInterval(() => {
  if (today !== activityDay()) {
    void refresh();
  }
}, 60000);
void refresh();

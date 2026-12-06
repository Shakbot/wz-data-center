export const ACTIVITY_TYPES = ["text", "heading", "image", "video", "audio", "link", "html"];
export const MAX_ACTIVITY_IMAGE_BYTES = 4 * 1024 * 1024;
export const ACTIVITY_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([a-z0-9+/]+={0,2})$/i;

export function activityDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function activityStatus(activity, today) {
  if (today < activity.start) return "upcoming";
  if (today > activity.end) return "past";
  return "current";
}

export function orderActivities(activities, today) {
  const order = { current: 0, upcoming: 1, past: 2 };
  return [...activities].sort((a, b) =>
    order[activityStatus(a, today)] - order[activityStatus(b, today)]
    || (activityStatus(a, today) === "upcoming" ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start))
    || a.title.localeCompare(b.title, "zh-CN")
    || a.id.localeCompare(b.id));
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === value;
}

export function mediaUrl(value, type) {
  if (typeof value !== "string") return "";
  if (type === "image" && DATA_IMAGE.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function validateActivity(value) {
  const title = typeof value?.title === "string" ? value.title.trim() : "";
  if (!title || title.length > 120) throw new Error("活动名称需填写 1 至 120 字");
  const { start, end, blocks } = value;
  if (!validDate(start) || !validDate(end) || start > end) throw new Error("请填写有效的活动起止日");
  if (!Array.isArray(blocks) || blocks.length > 40) throw new Error("每项活动最多 40 个内容块");
  const content = blocks.map((block) => {
    const type = block?.type;
    if (!ACTIVITY_TYPES.includes(type) || typeof block.value !== "string") throw new Error("内容块格式有误");
    const content = block.value.trim();
    if (["image", "video", "audio", "link"].includes(type)) {
      if (type === "image" && content.startsWith("data:")) {
        const encoded = DATA_IMAGE.exec(content)?.[2];
        if (!encoded || encoded.length % 4 !== 0) throw new Error("图片数据格式有误");
        const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
        if (encoded.length * 3 / 4 - padding > MAX_ACTIVITY_IMAGE_BYTES) throw new Error("单张图片不能超过 4 MB");
      } else if (content.length > 500000 || !mediaUrl(content, type)) {
        throw new Error("请输入有效的 HTTPS 地址或上传支持的图片");
      }
      const caption = typeof block.caption === "string" ? block.caption.trim().slice(0, 200) : "";
      return { type, value: content, caption };
    }
    if (content.length > 20000) throw new Error("单个文字或 HTML 内容块最多 20,000 字");
    return { type, value: content };
  });
  return { title, start, end, blocks: content };
}

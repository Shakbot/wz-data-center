const DAY = 24 * 60 * 60 * 1000;

export function recentItems(items, days, now, timestamp = (item) => item.createdAt) {
  return items
    .map((item) => ({ item, time: Date.parse(timestamp(item)) }))
    .filter(({ time }) => time >= now - days * DAY && time <= now)
    .sort((a, b) => b.time - a.time)
    .map(({ item }) => item);
}

export function pendingReminders(data, code, training, now = Date.now()) {
  return {
    announcements: recentItems((data.announcements || []).filter((item) => !(item.readBy || []).includes(code)), 30, now),
    medals: recentItems((data.medals || []).filter((item) => item.userIdentityCode === code), 7, now),
    training: recentItems(training, 3, now, (record) =>
      record.trainingIncluded ? record.trainingPromotedAt || record.createdAt : record.createdAt),
  };
}

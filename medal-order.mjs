export const MEDAL_LEVELS = [
  { id: "gold", label: "金质勋章", limit: 3, radius: 20, seconds: 52 },
  { id: "silver", label: "银质勋章", limit: 6, radius: 31.75, seconds: 72 },
  { id: "bronze", label: "铜质勋章", limit: 9, radius: 43.5, seconds: 92 },
];

export function orderedMedals(medals, code) {
  return medals.filter((medal) => medal.userIdentityCode === code)
    .sort((a, b) => Number(a.memberOrder ?? a.order ?? Infinity) - Number(b.memberOrder ?? b.order ?? Infinity)
      || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
}

export function featuredMedal(medals, member) {
  const selected = medals.find((medal) =>
    medal.userIdentityCode === member.identityCode && medal.id === member.featuredMedalId);
  return selected || orderedMedals(medals, member.identityCode)[0];
}

export function reorderMedals(medals, sourceId, targetId, actorCode, isAdmin) {
  const source = medals.find((medal) => medal.id === sourceId);
  const target = medals.find((medal) => medal.id === targetId);
  if (!source || !target || source === target || source.level !== target.level
    || source.userIdentityCode !== target.userIdentityCode
    || (!isAdmin && source.userIdentityCode !== actorCode)) return false;

  const ordered = orderedMedals(medals, source.userIdentityCode);
  const level = ordered.filter((medal) => medal.level === source.level);
  const targetIndex = level.indexOf(target);
  level.splice(level.indexOf(source), 1);
  level.splice(targetIndex, 0, source);
  let next = 0;
  ordered.forEach((medal, index) => {
    const entry = medal.level === source.level ? level[next++] : medal;
    entry.memberOrder = index + 1;
    entry.order = index + 1;
  });
  return true;
}

import assert from "node:assert/strict";
import test from "node:test";
import { featuredMedal, MEDAL_LEVELS, orderedMedals, reorderMedals } from "../medal-order.mjs";

test("card displays the selected medal independently of orbit order", () => {
  const medals = [
    { id: "first", userIdentityCode: "04", memberOrder: 1 },
    { id: "picked", userIdentityCode: "04", memberOrder: 2 },
    { id: "other", userIdentityCode: "05", memberOrder: 1 },
  ];
  const member = { identityCode: "04" };
  assert.equal(featuredMedal(medals, member).id, "first");
  member.featuredMedalId = "picked";
  assert.equal(featuredMedal(medals, member).id, "picked");
  assert.deepEqual(orderedMedals(medals, "04").map(({ id }) => id), ["first", "picked"]);
  assert.equal(featuredMedal(medals.filter(({ id }) => id !== "picked"), member).id, "first");
  member.featuredMedalId = "other";
  assert.equal(featuredMedal(medals, member).id, "first");
  assert.equal(featuredMedal([], member), undefined);
});

test("spacing and order data retain rank within a medal level and enforce ownership", () => {
  const medals = [
    { id: "a", userIdentityCode: "04", level: "gold", order: 15 },
    { id: "s", userIdentityCode: "04", level: "silver", order: 16 },
    { id: "b", userIdentityCode: "04", level: "gold", order: 18 },
    { id: "c", userIdentityCode: "05", level: "gold", order: 19 },
  ];
  assert.deepEqual(MEDAL_LEVELS.map((level) => level.limit), [3, 6, 9]);
  assert.equal(reorderMedals(medals, "b", "a", "05", false), false);
  assert.equal(reorderMedals(medals, "s", "a", "04", false), false);
  assert.equal(reorderMedals(medals, "b", "c", "04", true), false);
  assert.equal(reorderMedals(medals, "b", "a", "04", false), true);
  assert.deepEqual(orderedMedals(medals, "04").map(({ id }) => id), ["b", "s", "a"]);
  assert.equal(reorderMedals(medals, "a", "b", "03", true), true);
  assert.deepEqual(orderedMedals(medals, "04").map(({ id }) => id), ["a", "s", "b"]);
});

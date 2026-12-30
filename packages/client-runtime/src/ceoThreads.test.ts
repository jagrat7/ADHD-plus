import { expect, it } from "vite-plus/test";

import { ceoThreadsFirst, invokesCeoSkill } from "./ceoThreads.ts";

it("lists a group's CEO threads first without moving the groups", () => {
  const a = { id: "a", name: "A" };
  const b = { id: "b", name: "B" };
  const threads = [
    { id: "a1", group: a },
    { id: "a2", group: a, tags: ["ceo"] },
    { id: "b1", group: b },
    { id: "b2", group: b, tags: ["x", "ceo"] },
    { id: "b3", group: b, tags: ["ceo"] },
    { id: "loose" },
  ];
  expect(ceoThreadsFirst(threads).map((thread) => thread.id)).toEqual([
    "a2",
    "a1",
    "b2",
    "b3",
    "b1",
    "loose",
  ]);
});

it("reads only an invoked CEO skill, not talk about it", () => {
  expect(["$ceo", "i forgot $ceo", "/ceo take over", "$ceo, go"].map(invokesCeoSkill)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  expect(
    ["the ceo skill", "skills/ceo/SKILL.md", "$ceo-notes", "see /ceo"].map(invokesCeoSkill),
  ).toEqual([false, false, false, false]);
});

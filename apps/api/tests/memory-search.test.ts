// Which of an employee's notes a run or a chat reply is given.
import { describe, expect, it } from "vitest";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "../src/services/memory-search.service.js";

const note = (content: string, pinned = false) => ({ content, pinned });
const pad = " padding".repeat(40);

describe("choosing notes", () => {
  it("gives all of them while they fit, in the same order", () => {
    const notes = [note("Pinned one", true), note("Newest"), note("Oldest")];
    expect(chooseNotes(notes, "anything")).toEqual({ given: notes, left: 0 });
    expect(chooseNotes([], "x")).toEqual({ given: [], left: 0 });
  });

  const many = [
    note(`Always sign off with the team name.${pad}`, true),
    ...Array.from({ length: 24 }, (_, i) => note(`Generic note ${i}.${pad}`)),
    note(`Invoices are sent on the last Friday of the month.${pad}`),
  ];

  it("keeps the pinned notes and the ones that match, within the budget", () => {
    const { given, left } = chooseNotes(many, "When do we send invoices?");
    expect(given[0].content).toContain("sign off");
    expect(given.some((n) => n.content.startsWith("Invoices are sent"))).toBe(true);
    expect(given.reduce((total, n) => total + n.content.length, 0)).toBeLessThanOrEqual(NOTES_BUDGET_CHARS);
    expect(left).toBe(many.length - given.length);
    expect(left).toBeGreaterThan(0);
    // The order is the one given: pinned first, then as listed.
    expect(given.map((n) => many.indexOf(n))).toEqual([...given.map((n) => many.indexOf(n))].sort((a, b) => a - b));
  });

  it("gives the newest when nothing matches, and always the pinned ones", () => {
    const { given } = chooseNotes(many, "zebra quantum");
    expect(given[0].pinned).toBe(true);
    expect(given[1].content).toContain("Generic note 0.");
    expect(given.some((n) => n.content.startsWith("Invoices are sent"))).toBe(false);
    // Pinned notes are given even when they alone are over the budget.
    const heavy = [note("x".repeat(NOTES_BUDGET_CHARS + 10), true), note("Other")];
    expect(chooseNotes(heavy, "other")).toEqual({ given: [heavy[0]], left: 1 });
  });

  it("describes what goes into the prompt", () => {
    expect(describeNotes({ given: [], left: 0 }, "Intro:")).toBeUndefined();
    expect(describeNotes({ given: [note("A"), note("B")], left: 0 }, "Intro:")).toBe("Intro:\n- A\n- B");
    expect(describeNotes({ given: [note("A")], left: 1 }, "Intro:")).toBe("Intro:\n- A\n(1 more note is kept but not shown, because it does not seem to relate to this request.)");
    expect(describeNotes({ given: [note("A")], left: 3 }, "Intro:")).toContain("(3 more notes are kept but not shown, because they do not");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseIntent, pickResponder, ticketTitle } from "../../src/lib/agent-sim";
import { safeNext, slugify } from "../../src/lib/api";
import { timeAgo, waveformBars } from "../../src/lib/format";
import { parseInline, parseMarkdown, prefixLines, refineText, wrapSelection } from "../../src/lib/markdown";

describe("markdown", () => {
  it("parses headings, paragraphs, lists and quotes", () => {
    const blocks = parseMarkdown("# Title\n\n## Mission\n\nLine one\nline two\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted");
    assert.deepEqual(blocks, [
      { type: "h1", text: "Title" },
      { type: "h2", text: "Mission" },
      { type: "p", text: "Line one line two" },
      { type: "ul", items: ["a", "b"] },
      { type: "ol", items: ["x", "y"] },
      { type: "quote", text: "quoted" },
    ]);
  });

  it("parses inline bold, italic and code, keeping HTML as plain text", () => {
    assert.deepEqual(parseInline("a **b** *c* `d` <script>"), [
      { text: "a " }, { text: "b", bold: true }, { text: " " }, { text: "c", italic: true }, { text: " " }, { text: "d", code: true }, { text: " <script>" },
    ]);
  });

  it("wraps a selection and prefixes lines", () => {
    assert.deepEqual(wrapSelection("hello world", 6, 11, "**"), { value: "hello **world**", selectionStart: 8, selectionEnd: 13 });
    assert.equal(prefixLines("one\ntwo", 0, 7, "- ").value, "- one\n- two");
    assert.equal(prefixLines("- one", 0, 5, "## ").value, "## one");
  });

  it("refines text by removing filler words", () => {
    assert.equal(refineText("we basically just need to ship it in order to learn"), "We need to ship it to learn.");
  });
});

describe("agent intent parsing", () => {
  const people = [{ id: "theo", name: "Theo" }, { id: "priya", name: "Priya" }];
  it("detects add-participant requests", () => {
    assert.deepEqual(parseIntent("Can you put Theo on the call, please?", people), { kind: "add_participant", employeeId: "theo" });
    assert.deepEqual(parseIntent("Put Bob on the call", people), { kind: "chat" });
  });
  it("detects tickets and status questions", () => {
    assert.equal(parseIntent("Create a ticket for the login bug", people).kind, "create_ticket");
    assert.equal(parseIntent("How is it going with the beta?", people).kind, "status");
  });
  it("derives ticket titles", () => {
    assert.equal(ticketTitle("Could you please create a ticket to fix the invoice export?"), "Fix the invoice export");
    assert.equal(ticketTitle("open an issue: dark mode"), "Dark mode");
    assert.equal(ticketTitle("create a ticket"), "Follow-up from conversation");
    assert.equal(ticketTitle("Theo, please create a ticket to add CSV export to invoices"), "Add CSV export to invoices");
  });
  it("picks the addressed participant", () => {
    assert.equal(pickResponder("Priya, can you check this?", people), "priya");
    assert.equal(pickResponder("anyone?", people), "theo");
  });
});

describe("format", () => {
  it("formats relative times", () => {
    const now = 1_000_000_000;
    assert.equal(timeAgo(now - 10_000, now), "Just now");
    assert.equal(timeAgo(now - 5 * 60_000, now), "5 min ago");
    assert.equal(timeAgo(now + 2 * 86_400_000, now), "in 2 d");
    assert.equal(timeAgo(undefined, now), "Never");
  });
  it("produces deterministic waveforms", () => {
    assert.deepEqual(waveformBars("nadia"), waveformBars("nadia"));
    assert.notDeepEqual(waveformBars("nadia"), waveformBars("theo"));
    assert.ok(waveformBars("x").every((b) => b > 0 && b <= 1));
  });
});

describe("api helpers", () => {
  it("only allows same-site redirect targets", () => {
    assert.equal(safeNext("/invite/abc"), "/invite/abc");
    assert.equal(safeNext("//evil.example"), undefined);
    assert.equal(safeNext("/\\evil.example"), undefined);
    assert.equal(safeNext("https://evil.example"), undefined);
    assert.equal(safeNext(undefined), undefined);
  });
  it("builds slugs", () => {
    assert.equal(slugify("  Acme GmbH & Co. "), "acme-gmbh-co");
    assert.equal(slugify("Café Noir"), "cafe-noir");
  });
});

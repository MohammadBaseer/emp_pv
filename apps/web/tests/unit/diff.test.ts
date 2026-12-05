import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineDiff } from "../../src/lib/diff";

const marks = (before: string, after: string) => lineDiff(before, after).map((l) => `${{ same: " ", added: "+", removed: "-" }[l.kind]}${l.text}`);

describe("lineDiff", () => {
  it("marks added, removed and unchanged lines", () => {
    assert.deepEqual(marks("a\nb\nc\n", "a\nB\nc\nd\n"), [" a", "-b", "+B", " c", "+d"]);
  });
  it("shows everything as added to an empty file, and no change for equal text", () => {
    assert.deepEqual(marks("", "x\ny"), ["+x", "+y"]);
    assert.deepEqual(marks("\n", "# Title"), ["-", "+# Title"]);
    assert.deepEqual(marks("same\n", "same\n"), [" same"]);
  });
});

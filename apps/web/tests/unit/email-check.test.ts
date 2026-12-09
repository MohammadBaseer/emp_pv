import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkEmail, checkList } from "../../src/lib/email-check";

const draft = { to: "a@x.com", cc: "", bcc: "", subject: "Hi", body: "Hello" };

describe("checkList", () => {
  it("accepts one or several addresses separated by commas or semicolons", () => {
    assert.deepEqual(checkList("a@x.com").addresses, ["a@x.com"]);
    assert.deepEqual(checkList("a@x.com, b@y.org;c@z.net").addresses, ["a@x.com", "b@y.org", "c@z.net"]);
    assert.equal(checkList("a@x.com, b@y.org").error, undefined);
    assert.equal(checkList("").error, undefined);
  });
  it("says what is wrong with an address", () => {
    assert.match(checkList("name").error!, /needs an @/);
    assert.match(checkList("name@").error!, /no valid domain/);
    assert.match(checkList("name@host").error!, /no valid domain/);
    assert.match(checkList("a@@x.com").error!, /valid|more than one @/);
    assert.match(checkList("Sam <sam@x.com>").error!, /only the address|space/);
    assert.match(checkList("a b@x.com").error!, /space/);
  });
  it("asks for commas between addresses written with spaces", () => {
    assert.equal(checkList("a@x.com b@y.org").error, "Put a comma between the addresses: a@x.com, b@y.org");
  });
  it("notices an extra comma and a repeated address", () => {
    assert.match(checkList("a@x.com,, b@y.org").error!, /extra comma/);
    assert.match(checkList("a@x.com, b@y.org,").error!, /extra comma/);
    assert.match(checkList("a@x.com, A@x.com").hint!, /only once/);
  });
});

describe("checkEmail", () => {
  it("passes a good draft", () => {
    assert.equal(checkEmail(draft).ok, true);
    assert.equal(checkEmail({ ...draft, to: "a@x.com, b@x.com", cc: "c@x.com", bcc: "d@x.com" }).ok, true);
  });
  it("needs a To address, a subject and a text", () => {
    assert.match(checkEmail({ ...draft, to: "" }).to!, /at least one/);
    assert.match(checkEmail({ ...draft, subject: " " }).subject!, /cannot be empty/);
    assert.match(checkEmail({ ...draft, subject: "a\nb" }).subject!, /one line/);
    assert.match(checkEmail({ ...draft, body: "" }).body!, /cannot be empty/);
    assert.equal(checkEmail({ ...draft, to: "" }).ok, false);
  });
  it("checks Cc and Bcc like To, but they may be empty", () => {
    assert.match(checkEmail({ ...draft, cc: "nope" }).cc!, /needs an @/);
    assert.match(checkEmail({ ...draft, bcc: "nope" }).bcc!, /needs an @/);
    assert.equal(checkEmail({ ...draft, cc: "", bcc: "" }).ok, true);
  });
  it("allows ten addresses in all and says so beyond that", () => {
    const some = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `p${from + i}@x.com`).join(", ");
    assert.equal(checkEmail({ ...draft, to: some(6), cc: some(2, 6), bcc: some(2, 8) }).ok, true);
    assert.match(checkEmail({ ...draft, to: some(6), cc: some(3, 6), bcc: some(2, 9) }).total!, /11 addresses/);
  });
  it("does not block an address that is in two lists, but says what happens", () => {
    const result = checkEmail({ ...draft, cc: "a@x.com", bcc: "A@x.com" });
    assert.equal(result.ok, true);
    assert.match(result.hints.cc!, /already in To/);
    assert.match(result.hints.bcc!, /already in To or Cc/);
  });
});

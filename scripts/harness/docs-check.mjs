// Keeps the manual (uswah-docs) in step with the app.
//  1. Always: both languages have the same pages and the same pictures, and every picture used exists.
//  2. When DOCS_BASE is set (CI, pull requests): a change to what users see (web screens, API routes) must also change the manual.
//     Put [no-docs] in the pull request title when a change really needs no manual update.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "../..");
const docs = path.join(root, "uswah-docs");
const problems = [];

const files = (lang) => readdirSync(path.join(docs, "content", lang)).filter((f) => f.endsWith(".md")).sort();
const images = (lang, file) => [...readFileSync(path.join(docs, "content", lang, file), "utf8").matchAll(/!\[[^\]]*\]\((img\/[^)]+)\)/g)].map((m) => m[1]);

const en = files("en"), fa = files("fa");
for (const f of en) if (!fa.includes(f)) problems.push(`Dari page missing: content/fa/${f}`);
for (const f of fa) if (!en.includes(f)) problems.push(`English page missing: content/en/${f}`);
for (const f of en.filter((x) => fa.includes(x))) {
  const a = new Set(images("en", f)), b = new Set(images("fa", f));
  for (const img of a) if (!b.has(img)) problems.push(`${f}: ${img} is in English but not in Dari`);
  for (const img of b) if (!a.has(img)) problems.push(`${f}: ${img} is in Dari but not in English`);
  for (const img of a) if (!existsSync(path.join(docs, "site", img))) problems.push(`${f}: picture ${img} does not exist (run the docs-shots test)`);
}

const base = process.env.DOCS_BASE;
if (base) {
  const changed = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const visible = changed.filter((f) => /^apps\/web\/src\/(app|features|components)\//.test(f) || /^apps\/api\/src\/(?!evals\/).*\.ts$/.test(f));
  const touchedDocs = changed.some((f) => f.startsWith("uswah-docs/content/en/")) && changed.some((f) => f.startsWith("uswah-docs/content/fa/"));
  if (visible.length && !touchedDocs) {
    problems.push(`This change touches what users see or do (${visible.slice(0, 4).join(", ")}${visible.length > 4 ? ", …" : ""}) but not both languages of the manual. Update uswah-docs/content/en and /fa and retake the pictures (see CLAUDE.md), or put [no-docs] in the pull request title.`);
  }
}

if (problems.length) {
  process.stderr.write(`Manual check failed:\n- ${problems.join("\n- ")}\n`);
  process.exit(1);
}
process.stdout.write("Manual check passed.\n");

// `pnpm run harness:check`: the rules of the project that a compiler cannot see.
//   1. migrations that are on main are unchanged;
//   2. no secrets in tracked files;
//   3. CLAUDE.md and .claude/ stay inside their size budget and point at files that exist.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { findSecret, isSecretFile } = require("./secret-patterns.cjs");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
const problems = [];

// 1. Applied migrations are immutable.
const hasMain = git("rev-parse", "--verify", "--quiet", "origin/main").status === 0;
if (hasMain) {
  const changed = git("diff", "--name-status", "origin/main...HEAD", "--", "packages/db/migrations").stdout.split(/\r?\n/).filter(Boolean);
  for (const line of changed) {
    const [status, file] = line.split(/\s+/);
    if (file?.endsWith(".sql") && status !== "A") problems.push(`Migration ${file} is on main and was changed (${status}). Add a new migration instead.`);
  }
} else process.stdout.write("harness:check: origin/main not found, skipping the migration check.\n");

// 2. No secrets in tracked files (and none of the secret files themselves).
const tracked = git("ls-files", "-z").stdout.split("\0").filter(Boolean);
for (const file of tracked) {
  if (isSecretFile(file)) problems.push(`${file} is tracked but holds secrets.`);
  if (/\.(png|jpe?g|gif|ico|webp|woff2?|pdf|zip|docx|xlsx|lock)$/i.test(file)) continue;
  const full = path.join(root, file);
  if (!existsSync(full) || statSync(full).size > 1_000_000) continue;
  const kind = findSecret(readFileSync(full, "utf8"));
  if (kind) problems.push(`${file} looks like it contains a ${kind}.`);
}

// 3. CLAUDE.md and .claude/ stay short and truthful.
const claude = readFileSync(path.join(root, "CLAUDE.md"), "utf8");
const lines = claude.split(/\r?\n/);
if (lines.length > 90) problems.push(`CLAUDE.md has ${lines.length} lines (budget 90). Move detail to docs/ or .claude/rules/.`);
lines.forEach((line, i) => {
  if (line.length > 600) problems.push(`CLAUDE.md line ${i + 1} is ${line.length} characters (budget 600).`);
});

const markdown = [path.join(root, "CLAUDE.md")];
const walk = (dir) => {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith(".md")) markdown.push(full);
  }
};
walk(path.join(root, ".claude"));
for (const file of markdown) {
  const text = readFileSync(file, "utf8");
  if (file !== markdown[0] && text.length > 6000) problems.push(`${path.relative(root, file)} is ${text.length} characters (budget 6000).`);
  for (const [, ref] of text.matchAll(/`([A-Za-z0-9_.@/-]+\/[A-Za-z0-9_.*/-]*)`/g)) {
    if (/^(https?:|@|\.\/?$)/.test(ref) || ref.includes("*") || isSecretFile(ref) || /^(feat|fix|chore)\//.test(ref)) continue;
    if (/^(apps|packages|docs|scripts|\.claude|\.github)\//.test(ref) || /^[A-Za-z0-9_-]+\.(md|json|cjs|mjs|yml)$/.test(ref)) {
      if (!existsSync(path.join(root, ref.replace(/\/$/, "")))) problems.push(`${path.relative(root, file)} mentions \`${ref}\`, which does not exist.`);
    }
  }
}

if (problems.length) {
  process.stderr.write(`harness:check found ${problems.length} problem(s):\n- ${problems.join("\n- ")}\n`);
  process.exit(1);
}
process.stdout.write("harness:check: ok.\n");

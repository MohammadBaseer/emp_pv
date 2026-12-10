// Fast check: lint and typecheck of what changed, in seconds. Used by `pnpm run check:fast` and by the Stop hook.
// With --hook it reads the hook input, does nothing when the agent was already sent back once (stop_hook_active)
// or when no source file changed, and otherwise exits 2 with the problems so the agent fixes them before stopping.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const asHook = process.argv.includes("--hook");

function run(command, args) {
  return spawnSync(command, args, { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
}

function main() {
  const listed = run("git", ["status", "--porcelain", "-uall"]).stdout ?? "";
  const files = listed
    .split(/\r?\n/)
    .map((line) => line.slice(3).replace(/^"|"$/g, "").trim())
    .map((file) => file.replace(/^.* -> /, "")) // a rename is listed as "old -> new"
    .filter((file) => /\.(ts|tsx|mjs|cjs|js)$/.test(file) && require("node:fs").existsSync(path.join(root, file))); // deleted files have nothing to check
  if (files.length === 0) return console.log("check:fast: no changed source files.");

  const eslint = path.join(path.dirname(require.resolve("eslint/package.json")), "bin/eslint.js");
  const lint = spawnSync(process.execPath, [eslint, "--no-warn-ignored", ...files], { cwd: root, encoding: "utf8" });
  let problems = lint.status === 0 ? "" : `${lint.stdout}${lint.stderr}`;

  const packages = ["apps/api", "apps/web", "packages/db"].filter((dir) => files.some((f) => f.startsWith(`${dir}/`)));
  for (const dir of packages) {
    const tsc = path.join(root, "node_modules/.bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
    const result = spawnSync(tsc, ["--noEmit", "-p", path.join(root, dir)], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
    if (result.status !== 0) problems += `\nTypecheck failed in ${dir}:\n${result.stdout}${result.stderr}`;
  }

  if (!problems.trim()) return console.log("check:fast: ok.");
  process.stderr.write(`check:fast found problems:\n${problems.slice(0, 6000)}\n`);
  process.exitCode = 2;
}

if (!asHook) return main();
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  try {
    if (JSON.parse(input).stop_hook_active) return;
  } catch {
    return;
  }
  main();
});

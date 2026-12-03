// Claude Code hook: lints the file that was just edited and reports problems back to the agent.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let file;
  try {
    file = JSON.parse(input).tool_input?.file_path;
  } catch {
    return;
  }
  if (!file || !/\.(ts|tsx|mjs|cjs|js)$/.test(file)) return;
  const root = path.resolve(__dirname, "../..");
  if (path.relative(root, path.resolve(file)).startsWith("..")) return;
  const eslint = path.join(path.dirname(require.resolve("eslint/package.json")), "bin/eslint.js");
  const result = spawnSync(process.execPath, [eslint, "--no-warn-ignored", path.resolve(file)], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stdout || result.stderr);
    process.exitCode = 2; // shows the output to the agent so it can fix it
  }
});

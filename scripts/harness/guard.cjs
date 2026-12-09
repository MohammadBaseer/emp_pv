// Claude Code PreToolUse hook: refuses what the project rules forbid, before it happens. Exit code 2 sends the
// message back to the agent. It is a safety net, not a security boundary: it looks at tool inputs, not at what a
// program does. Rules refused here:
//   1. writing or reading a secret file (.env, keys, certificates), also by a shell command that reads one;
//   2. writing something that looks like a secret into any file (the repository is public);
//   3. editing a migration that is already on main (add a new one instead).
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { findSecret, isSecretFile } = require("./secret-patterns.cjs");

const root = path.resolve(__dirname, "../..");
const refuse = (why) => {
  process.stderr.write(`Refused by scripts/harness/guard.cjs: ${why}\n`);
  process.exit(2);
};

/** Names of secret files inside a shell command that also reads or copies files. */
function secretFilesRead(full) {
  // Text inside a here-document is content being written, not a file being read.
  const command = full.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, "");
  const readers = /\b(cat|type|more|less|head|tail|sed|awk|grep|egrep|rg|Get-Content|gc|Select-String|sls|cp|copy|Copy-Item|mv|base64|xxd|od|strings|source|print|echo)\b/i;
  if (!readers.test(command)) return [];
  const names = command.match(/[^\s"'=:;|&()<>`]*(?:\.env(?:\.[A-Za-z0-9_-]+)?|\.(?:pem|key|p12|pfx|crt)|id_(?:rsa|ed25519|ecdsa)[A-Za-z0-9_.-]*)(?=$|[\s"';|&)<>`])/g) ?? [];
  return names.filter(isSecretFile);
}

/** True when this file is a migration that exists on main. */
function isMigrationOnMain(relative) {
  if (!/^packages\/db\/migrations\/[^/]+\.sql$/.test(relative)) return false;
  const exists = spawnSync("git", ["cat-file", "-e", `origin/main:${relative}`], { cwd: root });
  return exists.status === 0;
}

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let call;
  try {
    call = JSON.parse(input);
  } catch {
    return;
  }
  const tool = call.tool_name;
  const args = call.tool_input ?? {};

  if (["Edit", "Write", "NotebookEdit", "Read"].includes(tool) && typeof (args.file_path ?? args.notebook_path) === "string") {
    const file = path.resolve(args.file_path ?? args.notebook_path);
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (isSecretFile(file)) refuse(`${path.basename(file)} holds secrets. Never read, print or write .env files, keys or certificates.`);
    if (tool === "Read" || relative.startsWith("..")) return;
    if (process.env.ALLOW_MIGRATION_EDIT !== "1" && isMigrationOnMain(relative)) {
      refuse(`${relative} is already on main. Never edit an applied migration; add a new one (pnpm --filter @uswah/db run db:generate).`);
    }
    const written = [args.content, args.new_string, ...(Array.isArray(args.edits) ? args.edits.map((e) => e.new_string) : [])].filter((t) => typeof t === "string").join("\n");
    const kind = findSecret(written);
    if (kind) refuse(`what you are writing into ${relative} looks like a ${kind}. This repository is public: keep secrets out, or add "secret-scan:allow" to a line that must hold a harmless example.`);
    return;
  }

  if ((tool === "Bash" || tool === "PowerShell") && typeof args.command === "string") {
    const files = secretFilesRead(args.command);
    if (files.length) refuse(`this command reads or copies ${files[0]}, which holds secrets. Never read, print or commit .env files, keys or certificates.`);
    const kind = findSecret(args.command);
    if (kind && !/^\s*(git|gh)\b/.test(args.command)) refuse(`this command contains what looks like a ${kind}. Do not put secrets in commands.`);
  }
});

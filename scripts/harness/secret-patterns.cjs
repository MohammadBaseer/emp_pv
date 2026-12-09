// What a secret looks like. Shared by the edit guard (guard.cjs) and the scan of tracked files (harness-check.mjs).
// The repository is public, so a key written into any file is a leak. Only kinds with a clear shape are listed, so that
// ordinary code and test fixtures do not trip it. A line that must contain one on purpose can say `secret-scan:allow`.
const kinds = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["Google OAuth client secret", /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ["GitHub token", /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ["Slack token", /\bxox[abprs]-[0-9A-Za-z-]{20,}/],
  ["Linear API key", /\blin_api_[0-9A-Za-z]{20,}/],
  ["Notion token", /\bntn_[0-9A-Za-z]{30,}/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["database URL with a password", /postgres(?:ql)?:\/\/[^\s:@/'"`]+:[^\s@/'"`]{8,}@(?!localhost|127\.0\.0\.1)/],
];

/** The name of the first kind of secret found in the text, or undefined. Never returns the secret itself. */
function findSecret(text) {
  for (const line of String(text).split(/\r?\n/)) {
    if (line.includes("secret-scan:allow")) continue;
    for (const [name, pattern] of kinds) if (pattern.test(line)) return name;
  }
  return undefined;
}

/** True for files that hold secrets: .env files (not the examples), keys and certificates. */
function isSecretFile(file) {
  const name = String(file).split(/[\\/]/).pop() ?? "";
  if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template)$/.test(name);
  return /\.(pem|key|p12|pfx|crt)$/i.test(name) || /^id_(rsa|ed25519|ecdsa)/.test(name);
}

module.exports = { findSecret, isSecretFile };

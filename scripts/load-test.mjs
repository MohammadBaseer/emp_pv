/* global process, console, performance, fetch, URL, AbortSignal */
// A small load test: many requests at once against a running copy of Uswah, then how fast and how many failed.
//
//   node scripts/load-test.mjs http://localhost:3000 [--connections 50] [--seconds 20] [--path /api/v1/health ...]
//
// It only reads. Run it against your own computer or a test server. A server that is not on this computer needs
// --remote, so that the live site is never loaded by accident.
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const base = args[0]?.startsWith("http") ? new URL(args[0]) : undefined;
if (!base) {
  console.error("Give the address to test, for example: node scripts/load-test.mjs http://localhost:3000");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) && !args.includes("--remote")) {
  console.error(`${base.host} is not this computer. Add --remote if you really mean to load it.`);
  process.exit(2);
}
const connections = Number(option("connections", 50));
const seconds = Number(option("seconds", 20));
const given = args.flatMap((a, i) => (a === "--path" ? [args[i + 1]] : []));
const paths = given.length ? given : ["/api/v1/health", "/api/v1/me", "/login"];
// /api/v1/me without a session is meant to answer 401; that is a correct answer, not a failure.
const expected = (path, status) => status < 400 || (path === "/api/v1/me" && status === 401);

const results = new Map(paths.map((p) => [p, { times: [], failed: 0, statuses: new Map() }]));
const until = Date.now() + seconds * 1000;
async function user(n) {
  for (let i = n; Date.now() < until; i++) {
    const path = paths[i % paths.length];
    const result = results.get(path);
    const started = performance.now();
    try {
      const res = await fetch(new URL(path, base), { signal: AbortSignal.timeout(15_000), redirect: "manual" });
      await res.arrayBuffer();
      result.statuses.set(res.status, (result.statuses.get(res.status) ?? 0) + 1);
      if (!expected(path, res.status)) result.failed++;
    } catch {
      result.failed++;
    }
    result.times.push(performance.now() - started);
  }
}
console.log(`${connections} at once for ${seconds} seconds against ${base.origin}`);
await Promise.all(Array.from({ length: connections }, (_, n) => user(n)));

let all = 0;
let bad = 0;
for (const [path, { times, failed, statuses }] of results) {
  times.sort((a, b) => a - b);
  const at = (share) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0);
  all += times.length;
  bad += failed;
  console.log(`${path}\n  ${times.length} requests, ${failed} failed, half under ${at(0.5)} ms, 95% under ${at(0.95)} ms, slowest ${at(1)} ms, answers ${[...statuses].map(([s, c]) => `${s}×${c}`).join(" ")}`);
}
console.log(`Total: ${all} requests (${Math.round(all / seconds)} per second), ${bad} failed (${((bad / Math.max(all, 1)) * 100).toFixed(2)}%)`);
process.exit(bad / Math.max(all, 1) > 0.01 ? 1 : 0);

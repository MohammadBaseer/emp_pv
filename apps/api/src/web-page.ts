// Reads the text of a public web page, so that it can become a project document. The server makes
// the request, so it must never reach the server's own network: every address a name resolves to
// is checked at the moment of connecting, and so is every redirect.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

/** A problem that can be shown to the person as it is. */
export class PageError extends Error {}

export interface Page { title: string; content: string }
export type PageFetcher = (url: string) => Promise<Page>;

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;

function v4(address: string): number[] | undefined {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : undefined;
}

function publicV4([a, b, c]: number[]) {
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
}

/** The eight 16-bit groups of an IPv6 address. */
function groupsOf(address: string): number[] | undefined {
  let text = address.split("%")[0].toLowerCase();
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const parts = v4(tail[1]);
    if (!parts) return undefined;
    text = `${text.slice(0, -tail[1].length)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const side = (s: string) => (s ? s.split(":") : []);
  const [head, rest] = [side(halves[0]), side(halves[1] ?? "")];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest].map((g) => parseInt(g, 16));
  return all.length === 8 && all.every((n) => n >= 0 && n <= 0xffff) ? all : undefined;
}

/** Whether `address` is on the public internet. What cannot be understood is not public. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return publicV4(v4(address)!);
  if (kind !== 6) return false;
  const g = groupsOf(address);
  if (!g) return false;
  const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  // IPv4 inside IPv6 (mapped, compatible, and NAT64) is as public as that IPv4 address.
  if (g.slice(0, 5).every((n) => n === 0)) return g[5] === 0xffff ? publicV4(embedded) : false;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) return publicV4(embedded);
  return !(g.every((n) => n === 0) || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00
    || g[0] === 0x2002 || (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) || g[0] < 0x2000 || g[0] >= 0x4000);
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
  if (name[0] === "#") {
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }
  return NAMED[name.toLowerCase()] ?? whole;
});

/** The readable text of an HTML page, and its title if it has one. */
export function textOfHtml(html: string): { title?: string; text: string } {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  let body = html.replace(/<!--[\s\S]*?-->/g, " ");
  for (const tag of ["script", "style", "noscript", "template", "svg", "head", "title", "nav", "footer", "aside", "form", "iframe", "select", "button"]) {
    body = body.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}\\s*>`, "gi"), " ");
  }
  // A page that marks its main part is read from there.
  const main = body.match(/<(main|article)\b[^>]*>([\s\S]*)<\/\1\s*>/i);
  if (main) body = main[2];
  const text = decode(body
    .replace(/<\/?(p|div|section|li|ul|ol|tr|table|h[1-6]|br|hr|blockquote|pre|dt|dd|figure|figcaption)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, ""))
    .split("\n").map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
  return { title: title ? decode(title).replace(/\s+/g, " ").trim() : undefined, text };
}

interface Options { /** For tests, which talk to a server on this machine. */ allowPrivate?: boolean }

/** One request, without following redirects. */
function request(url: URL, options: Options): Promise<{ status: number; location?: string; type: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const get = url.protocol === "https:" ? https.get : http.get;
    const req = get(url, {
      headers: { "user-agent": "UswahBot/1.0", accept: "text/html,text/plain;q=0.9" },
      timeout: TIMEOUT_MS,
      // Checked as the connection is made, so a name that changes its answer cannot get past.
      lookup: (host, opts, callback) => dns.lookup(host, { ...opts, all: true }, (error, found) => {
        const addresses = (found ?? []) as dns.LookupAddress[];
        if (error || !addresses.length) return (callback as (e: Error) => void)(error ?? new Error("not found"));
        if (!options.allowPrivate && !addresses.every((a) => isPublicAddress(a.address))) return (callback as (e: Error) => void)(new PageError("That address is not allowed."));
        if (opts.all) return (callback as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
        (callback as (e: null, a: string, f: number) => void)(null, addresses[0].address, addresses[0].family);
      }),
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) return req.destroy(new PageError("The page is larger than 2 MB."));
        chunks.push(chunk);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new PageError("The page did not answer in time.")));
    req.on("error", (error) => reject(error instanceof PageError ? error : new PageError("The page could not be reached.")));
  });
}

export async function fetchPage(address: string, options: Options = {}): Promise<Page> {
  let url: URL;
  try { url = new URL(address); } catch { throw new PageError("That is not a web address."); }
  for (let step = 0; ; step++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new PageError("Only http and https addresses can be read.");
    if (url.username || url.password) throw new PageError("An address with a user name or password is not allowed.");
    if (!options.allowPrivate && url.port && url.port !== (url.protocol === "https:" ? "443" : "80")) throw new PageError("Only the usual web ports are allowed.");
    // A number as the host is not looked up, so it is checked here.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!options.allowPrivate && isIP(host) && !isPublicAddress(host)) throw new PageError("That address is not allowed.");
    const res = await request(url, options);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
      if (step >= MAX_REDIRECTS) throw new PageError("The address redirects too many times.");
      try { url = new URL(res.location, url); } catch { throw new PageError("The page redirects to a bad address."); }
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new PageError(`The page answered with status ${res.status}.`);
    const type = res.type.toLowerCase();
    const html = /text\/html|application\/xhtml/.test(type);
    if (!html && !/text\/(plain|markdown)/.test(type)) throw new PageError("Only web pages and plain text can be read here. Load a PDF as a file instead.");
    const charset = type.match(/charset="?([\w-]+)/)?.[1];
    let raw: string;
    try { raw = new TextDecoder(charset ?? "utf-8").decode(res.body); } catch { raw = new TextDecoder().decode(res.body); }
    const read = html ? textOfHtml(raw) : { title: undefined, text: raw.replace(/\r\n/g, "\n").trim() };
    if (!read.text) throw new PageError("The page has no text. It may be built by scripts, which are not run here.");
    return { title: read.title || url.hostname, content: read.text };
  }
}

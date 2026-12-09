// Checks an email draft as a person edits it, and says in plain words what is wrong and how to fix it.
// The server checks the same rules again: this only saves a failed try.

export const MAX_RECIPIENTS = 10;
const MAX_SUBJECT = 200;
const MAX_BODY = 5_000;

/** The same shape the server accepts: something@something.something, with no spaces or separators inside. */
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export interface ListCheck {
  /** The addresses found, in order. */
  addresses: string[];
  /** What is wrong, or undefined. */
  error?: string;
  /** Not wrong, but worth knowing. */
  hint?: string;
}

const shown = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/** One field of addresses separated by commas (a semicolon works too). */
export function checkList(text: string): ListCheck {
  const parts = text.split(/[,;]/).map((p) => p.trim());
  const addresses = parts.filter(Boolean);
  if (parts.length > 1 && parts.some((p) => !p) && addresses.length) {
    // "a@x.com,, b@y.com" or a comma at the end.
    return { addresses, error: "There is an extra comma. Remove it, or add the missing address after it." };
  }
  for (const part of addresses) {
    if (ADDRESS.test(part)) continue;
    // Two addresses written with a space and no comma.
    const pieces = part.split(/\s+/).filter(Boolean);
    if (pieces.length > 1 && pieces.every((p) => ADDRESS.test(p))) {
      return { addresses, error: `Put a comma between the addresses: ${pieces.join(", ")}` };
    }
    if (!part.includes("@")) return { addresses, error: `"${shown(part)}" is not an email address. It needs an @, like name@example.com.` };
    if (/\s/.test(part)) return { addresses, error: `"${shown(part)}" has a space in it. Addresses have no spaces: name@example.com.` };
    if (/[<>"]/.test(part)) return { addresses, error: `"${shown(part)}" should be only the address, like name@example.com, without a name or < >.` };
    if (part.split("@").length > 2) return { addresses, error: `"${shown(part)}" has more than one @. Separate addresses with commas.` };
    if (!/@[^@]+\.[^@.]+$/.test(part)) return { addresses, error: `"${shown(part)}" has no valid domain after the @. It should end like .com.` };
    return { addresses, error: `"${shown(part)}" is not a valid email address. Use the form name@example.com.` };
  }
  const lower = addresses.map((a) => a.toLowerCase());
  const repeated = lower.find((a, i) => lower.indexOf(a) !== i);
  return { addresses, ...(repeated ? { hint: `${addresses[lower.indexOf(repeated)]} is written twice. It will be sent only once.` } : {}) };
}

export interface EmailDraft { to: string; cc: string; bcc: string; subject: string; body: string }
export interface EmailCheck {
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body?: string;
  /** Hints that do not block approving. */
  hints: Partial<Record<"to" | "cc" | "bcc", string>>;
  /** Across the lists: more than ten, or one address in two lists. */
  total?: string;
  ok: boolean;
}

export function checkEmail({ to, cc, bcc, subject, body }: EmailDraft): EmailCheck {
  const lists = { to: checkList(to), cc: checkList(cc), bcc: checkList(bcc) };
  const out: EmailCheck = { hints: {}, ok: true };
  if (lists.to.error) out.to = lists.to.error;
  else if (!lists.to.addresses.length) out.to = "Add at least one email address to send this to.";
  if (lists.cc.error) out.cc = lists.cc.error;
  if (lists.bcc.error) out.bcc = lists.bcc.error;
  for (const key of ["to", "cc", "bcc"] as const) if (lists[key].hint) out.hints[key] = lists[key].hint;

  const all = [...lists.to.addresses, ...lists.cc.addresses, ...lists.bcc.addresses];
  const unique = new Set(all.map((a) => a.toLowerCase()));
  if (unique.size > MAX_RECIPIENTS) out.total = `That is ${unique.size} addresses. At most ${MAX_RECIPIENTS} are allowed in To, Cc and Bcc together.`;
  // An address in two lists is kept once, in the more visible one.
  const before = new Set(lists.to.addresses.map((a) => a.toLowerCase()));
  const dupCc = lists.cc.addresses.find((a) => before.has(a.toLowerCase()));
  if (dupCc && !out.hints.cc) out.hints.cc = `${dupCc} is already in To, so it will be sent only there.`;
  lists.cc.addresses.forEach((a) => before.add(a.toLowerCase()));
  const dupBcc = lists.bcc.addresses.find((a) => before.has(a.toLowerCase()));
  if (dupBcc && !out.hints.bcc) out.hints.bcc = `${dupBcc} is already in To or Cc, so it will not get a hidden copy.`;

  if (!subject.trim()) out.subject = "The subject cannot be empty.";
  else if (/[\r\n]/.test(subject)) out.subject = "The subject must be one line.";
  else if (subject.trim().length > MAX_SUBJECT) out.subject = `The subject is too long (${subject.trim().length} of ${MAX_SUBJECT} characters).`;
  if (!body.trim()) out.body = "The email text cannot be empty.";
  else if (body.trim().length > MAX_BODY) out.body = `The text is too long (${body.trim().length} of ${MAX_BODY} characters).`;

  out.ok = !(out.to || out.cc || out.bcc || out.total || out.subject || out.body);
  return out;
}

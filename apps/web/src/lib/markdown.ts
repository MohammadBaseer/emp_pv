// Small, dependency-free Markdown subset used for job descriptions and the project brief.
// Output is a block list rendered as React elements (no HTML injection).

export type Block =
  | { type: "h1" | "h2" | "h3" | "p" | "quote"; text: string }
  | { type: "ul" | "ol"; items: string[] };

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "p", text: para.join(" ") });
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    if (!line.trim()) { flush(); continue; }
    if (heading) {
      flush();
      blocks.push({ type: (["h1", "h2", "h3"] as const)[heading[1].length - 1], text: heading[2].trim() });
    } else if (bullet || numbered) {
      flush();
      const type = bullet ? "ul" : "ol";
      const text = (bullet ?? numbered)![1].trim();
      const last = blocks[blocks.length - 1];
      if (last && last.type === type) last.items.push(text);
      else blocks.push({ type, items: [text] });
    } else if (quote) {
      flush();
      blocks.push({ type: "quote", text: quote[1] });
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}

export type InlineToken = { text: string; bold?: boolean; italic?: boolean; code?: boolean };

/** Split **bold**, *italic* and `code` spans. Unclosed markers are kept as text. */
export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) tokens.push({ text: text.slice(last, m.index) });
    const s = m[0];
    if (s.startsWith("**")) tokens.push({ text: s.slice(2, -2), bold: true });
    else if (s.startsWith("`")) tokens.push({ text: s.slice(1, -1), code: true });
    else tokens.push({ text: s.slice(1, -1), italic: true });
    last = m.index! + s.length;
  }
  if (last < text.length) tokens.push({ text: text.slice(last) });
  return tokens;
}

/** Wrap the selected range of a textarea value with Markdown markers (toolbar buttons). */
export function wrapSelection(value: string, start: number, end: number, before: string, after = before) {
  const selected = value.slice(start, end) || "text";
  const next = value.slice(0, start) + before + selected + after + value.slice(end);
  return { value: next, selectionStart: start + before.length, selectionEnd: start + before.length + selected.length };
}

/** Prefix every line touched by the selection (headings, lists). */
export function prefixLines(value: string, start: number, end: number, prefix: string) {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const segment = value.slice(lineStart, end);
  const replaced = segment.split("\n").map((l) => (l.startsWith(prefix) ? l : prefix + l.replace(/^(#{1,3}\s+|[-*]\s+)/, ""))).join("\n");
  return { value: value.slice(0, lineStart) + replaced + value.slice(end), selectionStart: lineStart, selectionEnd: lineStart + replaced.length };
}

/**
 * Demo-mode "refine with AI": tightens wording deterministically.
 * The real implementation calls POST /api/v1/ai/refine-text (docs/11-api-endpoints.md).
 */
export function refineText(text: string): string {
  const fillers = /\b(basically|really|very|just|actually|in order to|kind of|sort of)\b\s*/gi;
  let t = text.replace(fillers, (m) => (/in order to/i.test(m) ? "to " : "")).replace(/\s{2,}/g, " ").trim();
  if (t && !/[.!?:]$/.test(t) && !t.includes("\n")) t += ".";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

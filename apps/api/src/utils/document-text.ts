// The text of Word (.docx) and PDF files, for the files an employee may read in Google Drive.
// A .docx is a zip with the text in word/document.xml: it is read here with Node's own zlib, so nothing is installed for it.
// A PDF is read with pdfjs-dist, the same library the web app uses to load a PDF into Knowledge.
import { createInflateRaw } from "node:zlib";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PDF_MIME = "application/pdf";
/** The biggest file that is downloaded to be read. */
export const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
/** How much of a .docx's text is unpacked. Only the start is wanted, and a tiny zip cannot fill the memory. */
const MAX_UNPACKED_BYTES = 4 * 1024 * 1024;
const MAX_PDF_PAGES = 100;

export class DocumentError extends Error {}

/** The start of a deflated stream, at most `maxBytes`. The rest is never unpacked, so a book is read from its beginning at no cost. */
function unpackStart(data: Buffer, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const inflater = createInflateRaw();
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      inflater.destroy();
      resolve(Buffer.concat(chunks).subarray(0, maxBytes));
    };
    inflater.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= maxBytes) finish();
    });
    inflater.on("end", finish);
    inflater.on("error", () => {
      if (settled) return;
      // A damaged end is no reason to lose the beginning.
      if (chunks.length) finish();
      else {
        settled = true;
        reject(new DocumentError("This Word document is damaged and cannot be read"));
      }
    });
    inflater.end(data);
  });
}

/** One file from a zip, or undefined when there is none with that name. Only stored and deflated entries are read. */
async function zipEntry(zip: Buffer, name: string): Promise<Buffer | undefined> {
  // The end-of-directory record sits within the last 64 KB.
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new DocumentError("This file is not a valid Word document");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count && at + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) break;
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw new DocumentError("This file is not a valid Word document");
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      if (method === 0) return data.subarray(0, MAX_UNPACKED_BYTES);
      if (method !== 8) throw new DocumentError("This Word document uses a compression that cannot be read");
      return unpackStart(data, MAX_UNPACKED_BYTES);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
  if (code[0] === "#") {
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  }
  return ENTITIES[code.toLowerCase()] ?? whole;
});

/** Spaces and tabs at the ends of lines. Not a pattern: one that looks for them takes minutes on a long run of spaces. */
const trimLines = (text: string) => text.split("\n").map((line) => line.trimEnd()).join("\n");

/**
 * The text between the tags of a document's XML. Read in one pass: anyone may upload a file, and patterns that look
 * backwards take hours on a few kilobytes made for it, with the whole server waiting.
 */
function withoutTags(xml: string): string {
  const parts: string[] = [];
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf("<", at);
    if (open < 0) {
      parts.push(xml.slice(at));
      break;
    }
    parts.push(xml.slice(at, open));
    const close = xml.indexOf(">", open + 1);
    // The start of a long document ends in the middle of a tag.
    if (close < 0) break;
    const tag = xml.slice(open + 1, close);
    at = close + 1;
    if (/^w:instrText(\s|$)/.test(tag)) {
      // Field codes are not text.
      const end = xml.indexOf("</w:instrText>", at);
      if (end < 0) break;
      at = end + "</w:instrText>".length;
    } else if (/^w:tab\s*\/$/.test(tag) || tag === "/w:tc") parts.push("\t");
    else if (/^w:(br|cr)\s*\/$/.test(tag) || tag === "/w:p") parts.push("\n");
  }
  return parts.join("");
}

/** The text of a Word document: paragraphs on lines, tables as lines, no formatting, no field codes. */
export async function docxText(file: Buffer, limit: number): Promise<string> {
  const xml = await zipEntry(file, "word/document.xml");
  if (!xml) throw new DocumentError("This file is not a valid Word document");
  const text = decode(withoutTags(xml.toString("utf8")));
  return trimLines(text).replace(/\n{3,}/g, "\n\n").trim().slice(0, limit);
}

/** The text of a PDF. A scan (a picture of text) has none, and is said to be so. */
export async function pdfText(file: Buffer, limit: number): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(file), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const pdf = await task.promise.catch((error: { name?: string }) => {
    throw new DocumentError(error?.name === "PasswordException" ? "This PDF is protected by a password" : "This PDF cannot be read");
  });
  try {
    const parts: string[] = [];
    let length = 0;
    for (let page = 1; page <= Math.min(pdf.numPages, MAX_PDF_PAGES) && length < limit; page++) {
      const content = await (await pdf.getPage(page)).getTextContent();
      const text = trimLines(content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("")).trim();
      if (text) {
        parts.push(text);
        length += text.length + 2;
      }
    }
    if (!parts.length) throw new DocumentError("This PDF has no text, it is probably a scan");
    return parts.join("\n\n").slice(0, limit);
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

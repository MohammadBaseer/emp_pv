import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createDrive } from "../src/integrations/drive.js";
import { DOCX_MIME, docxText, pdfText, PDF_MIME } from "../src/utils/document-text.js";
import { GoogleError, type Google } from "../src/integrations/google-api.js";

/** A zip file with these entries (name, text, whether to deflate). */
function zip(entries: [string, string, boolean?][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text, deflate = true] of entries) {
    const raw = Buffer.from(text, "utf8");
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const paragraph = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const docx = (body: string, deflate = true) => zip([["[Content_Types].xml", "<Types/>", deflate], ["word/document.xml", `<w:document><w:body>${body}</w:body></w:document>`, deflate]]);

/** A one-page PDF with this line of text. The offsets in its table are real, as in a file from a program. */
function pdf(line: string): Buffer {
  const stream = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

describe("Word documents", () => {
  it("gives the paragraphs as lines, and decodes the characters", async () => {
    const file = docx(`${paragraph("The refund window is 45 days.")}${paragraph("Fish &amp; chips &lt;3 &#233;")}<w:p><w:r><w:t>A</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>B</w:t></w:r></w:p>`);
    expect(await docxText(file, 1000)).toBe("The refund window is 45 days.\nFish & chips <3 é\nA\tB");
  });
  it("leaves out field codes and cuts at the limit", async () => {
    const file = docx(`<w:p><w:r><w:instrText> HYPERLINK "http://evil.test" </w:instrText></w:r><w:r><w:t>Visible</w:t></w:r></w:p>`);
    expect(await docxText(file, 1000)).toBe("Visible");
    expect(await docxText(docx(paragraph("x".repeat(500))), 100)).toHaveLength(100);
  });
  it("reads a document stored without compression", async () => {
    expect(await docxText(docx(paragraph("Plain"), false), 100)).toBe("Plain");
  });
  it("refuses what is not a Word document", async () => {
    await expect(docxText(Buffer.from("not a zip at all"), 100)).rejects.toThrow("not a valid Word document");
    await expect(docxText(zip([["other.xml", "<a/>"]]), 100)).rejects.toThrow("not a valid Word document");
  });
  it("reads a file made to be slow without holding up the server", async () => {
    // Each of these took the earlier version many seconds at this size, and hours at the largest.
    const started = Date.now();
    for (const body of ["<".repeat(400_000) + ">x", `a${" ".repeat(400_000)}a`, "<w:instrText".repeat(40_000)]) {
      await docxText(zip([["word/document.xml", body]]), 1000);
    }
    expect(Date.now() - started).toBeLessThan(3_000);
  });
  it("reads a very long document from its start instead of refusing it", async () => {
    // About 30 MB of text once unpacked, as in a book: only the beginning is unpacked.
    const book = Array.from({ length: 400 }, (_, i) => paragraph(`Chapter ${i}. ${"word ".repeat(15_000)}`)).join("");
    const text = await docxText(docx(book), 12_000);
    expect(text).toHaveLength(12_000);
    expect(text.startsWith("Chapter 0. word word")).toBe(true);
    expect(text).not.toContain("<");
  });
});

describe("PDF files", () => {
  it("gives the text of the page", async () => {
    expect(await pdfText(pdf("The refund window is 45 days."), 1000)).toContain("The refund window is 45 days.");
  });
  it("says so when the file is broken, or has no text", async () => {
    await expect(pdfText(Buffer.from("%PDF-1.4 this is not a real pdf"), 100)).rejects.toThrow(/cannot be read/);
    await expect(pdfText(pdf(""), 100)).rejects.toThrow(/no text/);
  });
});

describe("reading a Drive file", () => {
  const file = (mime: string) => ({ id: "f1", name: "x", mime, modified: "" });
  const drive = (bytes: Buffer | Error) => createDrive({
    bytes: async () => { if (bytes instanceof Error) throw bytes; return bytes; },
    text: async () => "plain text",
  } as unknown as Google);

  it("reads Word and PDF files, and says which can be read", async () => {
    expect(await drive(docx(paragraph("From Word"))).read("t", file(DOCX_MIME), 1000)).toBe("From Word");
    expect(await drive(pdf("From PDF")).read("t", file(PDF_MIME), 1000)).toContain("From PDF");
    expect(await drive(Buffer.alloc(0)).read("t", file("text/plain"), 1000)).toBe("plain text");
  });
  it("turns a broken file and a file that is too large into messages", async () => {
    await expect(drive(Buffer.from("junk")).read("t", file(DOCX_MIME), 1000)).rejects.toThrow("not a valid Word document");
    await expect(drive(new GoogleError("This file is larger than 25 MB, which is too large to read")).read("t", file(DOCX_MIME), 1000)).rejects.toThrow("larger than 25 MB");
    await expect(drive(new GoogleError("This file is larger than 10 MB, which is too large to read")).read("t", file(PDF_MIME), 1000)).rejects.toThrow("larger than 10 MB");
    await expect(drive(Buffer.alloc(0)).read("t", file("image/png"), 1000)).rejects.toThrow("cannot be read as text");
  });
});

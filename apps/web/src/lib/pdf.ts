// The text of a PDF, taken out in the browser: the file itself is never uploaded.
// The library is loaded only when someone opens a PDF.

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;

/** Throws an Error with a message that can be shown as it is. */
export async function pdfText(file: File): Promise<string> {
  if (file.size > MAX_PDF_BYTES) throw new Error(`${file.name} is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
  GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise.catch((error: Error) => {
      throw new Error(error.name === "PasswordException" ? `${file.name} is protected by a password.` : `${file.name} could not be read as a PDF.`);
    });
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`${file.name} has ${pdf.numPages} pages. At most ${MAX_PDF_PAGES} can be read.`);
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const { items } = await (await pdf.getPage(number)).getTextContent();
      pages.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("").trim());
    }
    const text = pages.filter(Boolean).join("\n\n");
    if (!text) throw new Error(`${file.name} has no text to take out. It may be a scan, which is only a picture.`);
    return text;
  } finally {
    await task.destroy();
  }
}

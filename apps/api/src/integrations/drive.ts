// Google Drive for an employee, read only: the files in one folder an admin chose (and one level of subfolders).
// The employee's own refresh token is used (see models/google-connections.model.ts); nothing here keeps a secret.
import { DOCX_MIME, DocumentError, docxText, MAX_DOWNLOAD_BYTES, PDF_MIME, pdfText } from "../utils/document-text.js";
import { GoogleError, type Google } from "./google-api.js";

/** Reading files is a restricted permission at Google. */
export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.readonly"];

const FOLDER = "application/vnd.google-apps.folder";
const MAX_FILES = 60;
const MAX_SUBFOLDERS = 5;

export interface DriveFile {
  id: string;
  name: string;
  mime: string;
  modified: string;
  /** The subfolder it is in, when it is not directly in the chosen folder. */
  inside?: string;
}

/** A folder's id from a Drive link or a bare id; undefined when it is neither. Only safe characters pass. */
export function folderIdFrom(text: string): string | undefined {
  const t = text.trim();
  const fromLink = /\/folders\/([A-Za-z0-9_-]{10,100})/.exec(t)?.[1] ?? /[?&]id=([A-Za-z0-9_-]{10,100})/.exec(t)?.[1];
  const id = fromLink ?? t;
  return /^[A-Za-z0-9_-]{10,100}$/.test(id) ? id : undefined;
}

interface Raw {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
}

const EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};
const PLAIN = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);

export const isReadable = (mime: string) => mime in EXPORTS || PLAIN.has(mime) || mime === DOCX_MIME || mime === PDF_MIME;

export function createDrive(google: Google) {
  const files = "https://www.googleapis.com/drive/v3/files";
  async function children(accessToken: string, folderId: string): Promise<Raw[]> {
    const answer = await google.call<{ files?: Raw[] }>(`${files}?${new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`, fields: "files(id,name,mimeType,modifiedTime)", pageSize: "100", orderBy: "modifiedTime desc",
    })}`, google.authed(accessToken));
    return answer.files ?? [];
  }
  return {
    /** The folder's name, or an error when the id is not a folder this account can open. */
    async folder(accessToken: string, id: string) {
      const found = await google.call<Raw>(`${files}/${id}?fields=id,name,mimeType`, google.authed(accessToken));
      if (found.mimeType !== FOLDER) throw new GoogleError("That is not a folder", false, "not_folder");
      return { id: found.id, name: found.name };
    },
    /** The files directly in the folder and in up to 5 of its subfolders, newest first. */
    async list(accessToken: string, folderId: string): Promise<DriveFile[]> {
      const top = await children(accessToken, folderId);
      const out: DriveFile[] = top.filter((f) => f.mimeType !== FOLDER).map((f) => ({ id: f.id, name: f.name, mime: f.mimeType, modified: f.modifiedTime ?? "" }));
      for (const sub of top.filter((f) => f.mimeType === FOLDER).slice(0, MAX_SUBFOLDERS)) {
        for (const f of (await children(accessToken, sub.id)).filter((x) => x.mimeType !== FOLDER)) {
          out.push({ id: f.id, name: f.name, mime: f.mimeType, modified: f.modifiedTime ?? "", inside: sub.name });
        }
      }
      return out.slice(0, MAX_FILES);
    },
    /** The text of one file, at most `limit` characters. */
    async read(accessToken: string, file: DriveFile, limit: number): Promise<string> {
      const exportAs = EXPORTS[file.mime];
      if (exportAs) return google.text(`${files}/${file.id}/export?${new URLSearchParams({ mimeType: exportAs })}`, accessToken, limit);
      if (PLAIN.has(file.mime)) return google.text(`${files}/${file.id}?alt=media`, accessToken, limit);
      if (file.mime === DOCX_MIME || file.mime === PDF_MIME) {
        const bytes = await google.bytes(`${files}/${file.id}?alt=media`, accessToken, MAX_DOWNLOAD_BYTES);
        try {
          return file.mime === DOCX_MIME ? await docxText(bytes, limit) : await pdfText(bytes, limit);
        } catch (error) {
          if (error instanceof DocumentError) throw new GoogleError(error.message, false, "unsupported");
          throw new GoogleError("This file could not be read", false, "unsupported");
        }
      }
      throw new GoogleError("This kind of file cannot be read as text", false, "unsupported");
    },
  };
}
export type Drive = ReturnType<typeof createDrive>;

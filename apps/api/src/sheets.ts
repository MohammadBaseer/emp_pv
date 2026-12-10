// Google Sheets for an employee: one spreadsheet an admin chose. It reads the cells and may add rows or change cells
// after a person approves it. Values are always written as plain text, so nothing it drafts can run as a formula.
import { GoogleError, type Google } from "./google-api.js";

/** One permission covers reading and writing spreadsheets. */
export const SHEETS_SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

/** A spreadsheet's id from its link or a bare id; undefined when it is neither. Only safe characters pass. */
export function spreadsheetIdFrom(text: string): string | undefined {
  const t = text.trim();
  const id = /\/spreadsheets\/d\/([A-Za-z0-9_-]{10,100})/.exec(t)?.[1] ?? t;
  return /^[A-Za-z0-9_-]{10,100}$/.test(id) ? id : undefined;
}

/** A tab's name inside a range, quoted the way Google expects (a quote in the name is doubled). */
export const rangeOf = (tab: string, cells?: string) => `'${tab.replace(/'/g, "''")}'${cells ? `!${cells}` : ""}`;

const columnNumber = (letters: string) => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
const columnLetters = (n: number): string => (n > 26 ? columnLetters(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** The block of cells that `rows` cover when the first one goes into `start` (like "B2"). Undefined for a bad cell name. */
export function blockFrom(start: string, rows: string[][]): string | undefined {
  const found = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(start);
  if (!found || !rows.length) return undefined;
  const width = Math.max(...rows.map((r) => r.length));
  return `${start}:${columnLetters(columnNumber(found[1]) + width - 1)}${Number(found[2]) + rows.length - 1}`;
}

export function createSheets(google: Google) {
  const base = "https://sheets.googleapis.com/v4/spreadsheets";
  const values = (id: string, range: string) => `${base}/${id}/values/${encodeURIComponent(range)}`;
  const send = (token: string, method: "POST" | "PUT", body: unknown) =>
    google.authed(token, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const link = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
  return {
    /** The spreadsheet's title and the names of its tabs. */
    async info(accessToken: string, id: string) {
      const found = await google.call<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
        `${base}/${id}?fields=properties.title,sheets.properties.title`, google.authed(accessToken));
      const tabs = (found.sheets ?? []).map((s) => s.properties?.title ?? "").filter(Boolean);
      if (!tabs.length) throw new GoogleError("That spreadsheet has no tabs to read", false, "empty");
      return { id, title: found.properties?.title ?? "Spreadsheet", tabs };
    },
    /** The cells of a range as shown in the sheet. Empty rows at the end are not sent by Google. */
    async read(accessToken: string, id: string, range: string): Promise<string[][]> {
      const found = await google.call<{ values?: unknown[][] }>(values(id, range), google.authed(accessToken));
      return (found.values ?? []).map((row) => row.map((cell) => String(cell ?? "")));
    },
    /** Adds rows under what is already in the tab. */
    async append(accessToken: string, id: string, tab: string, rows: string[][]) {
      await google.call(`${values(id, rangeOf(tab))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, send(accessToken, "POST", { values: rows }));
      return link(id);
    },
    /** Replaces one block of cells. */
    async update(accessToken: string, id: string, range: string, rows: string[][]) {
      await google.call(`${values(id, range)}?valueInputOption=RAW`, send(accessToken, "PUT", { values: rows }));
      return link(id);
    },
  };
}
export type Sheets = ReturnType<typeof createSheets>;

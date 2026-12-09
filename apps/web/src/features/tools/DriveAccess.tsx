"use client";

import { useState } from "react";
import { SiGoogledrive } from "react-icons/si";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import { GoogleAccountCard } from "./GoogleAccountCard";
import type { GoogleAccount, GoogleAccountsState } from "./useGoogleAccounts";

/** The folder an admin lets the employee read. */
function Folder({ employee, account, google, run, mine }: { employee: Employee; account: GoogleAccount; google: GoogleAccountsState; run: (work: () => Promise<unknown>) => Promise<void>; mine: string }) {
  const [link, setLink] = useState("");
  return (
    <div className="field">
      <label htmlFor={`drive-folder-${employee.id}`}>Folder {employee.name} may read (paste its link)</label>
      <div className="row">
        <input id={`drive-folder-${employee.id}`} className="input" style={{ flex: 1 }} value={link} disabled={!google.canChange} placeholder="https://drive.google.com/drive/folders/…" onChange={(e) => setLink(e.target.value)} />
        {google.canChange && <button className="btn btn-secondary btn-sm" disabled={!link.trim()} onClick={() => void run(async () => { await api(mine, "PUT", { folder: link.trim() }); setLink(""); })}>Save folder</button>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>
        {account.folderName ? <>Reads <strong>{account.folderName}</strong> and one level of folders inside it.</> : "No folder yet, so nothing can be read."} Docs, Sheets, Slides, Word (.docx), PDF and text files can be read; nothing is changed.
      </p>
    </div>
  );
}

/** One employee's own Google Drive, read only. */
export function DriveAccess({ employee, google }: { employee: Employee; google: GoogleAccountsState }) {
  return (
    <GoogleAccountCard service="drive" employee={employee} google={google} icon={<SiGoogledrive aria-hidden />}
      summary={(a) => (a.folderName ? `reads the folder ${a.folderName}` : "no folder chosen yet")}
      extra={(account, run, mine) => <Folder employee={employee} account={account} google={google} run={run} mine={mine} />} />
  );
}

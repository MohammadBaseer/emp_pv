"use client";

import { useCallback, useEffect, useState } from "react";
import { LuPaperclip, LuTrash2 } from "react-icons/lu";
import { Modal, toast } from "@/components/ui";
import { attachments, sprintApi, type Attachment, type Sprint } from "@/lib/task-extras";

const fail = (error: unknown) => toast((error as Error).message, "error");
const kilobytes = (size: number) => (size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`);

/** The project's sprints. Empty in the demo. */
export function useSprints(real: boolean, projectId: string) {
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const reload = useCallback(() => {
    if (real) sprintApi.list().then(setSprints, fail);
  }, [real]);
  useEffect(reload, [reload, projectId]);
  return { sprints, reload };
}

/** Adding and removing sprints. */
export function SprintsDialog({ sprints, onChange, onClose }: { sprints: Sprint[]; onChange: () => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [startDay, setStartDay] = useState("");
  const [endDay, setEndDay] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onChange();
    } catch (error) {
      fail(error);
    }
    setBusy(false);
  };
  return (
    <Modal title="Sprints" onClose={onClose}>
      {sprints.length === 0 && <p className="small muted">No sprints yet.</p>}
      {sprints.map((s) => (
        <div key={s.id} className="list-row" style={{ padding: "8px 0" }}>
          <span style={{ flex: 1 }}><strong>{s.name}</strong> <span className="small muted">{s.startDay} to {s.endDay}</span></span>
          <button className="btn btn-ghost btn-sm" aria-label={`Delete sprint ${s.name}`} disabled={busy} onClick={() => void run(() => sprintApi.remove(s.id))}><LuTrash2 /></button>
        </div>
      ))}
      <form className="stack" aria-label="New sprint" style={{ marginTop: 14 }}
        onSubmit={(e) => { e.preventDefault(); void run(async () => { await sprintApi.create({ name: name.trim(), startDay, endDay }); setName(""); setStartDay(""); setEndDay(""); }); }}>
        <div className="field"><label htmlFor="sprint-name">Sprint name</label><input id="sprint-name" className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <div className="field" style={{ flex: 1 }}><label htmlFor="sprint-start">First day</label><input id="sprint-start" type="date" className="input" value={startDay} onChange={(e) => setStartDay(e.target.value)} /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="sprint-end">Last day</label><input id="sprint-end" type="date" className="input" value={endDay} min={startDay} onChange={(e) => setEndDay(e.target.value)} /></div>
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy || !name.trim() || !startDay || !endDay}>Add sprint</button>
        <p className="small muted" style={{ margin: 0 }}>Deleting a sprint keeps its tasks.</p>
      </form>
    </Modal>
  );
}

/** Files on a task: add, download, remove. */
export function Attachments({ taskId }: { taskId: string }) {
  const [files, setFiles] = useState<Attachment[]>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { attachments.list(taskId).then(setFiles, fail); }, [taskId]);
  useEffect(load, [load]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      fail(error);
    }
    setBusy(false);
    load();
  };
  return (
    <div style={{ marginBottom: 22 }} data-testid="attachments">
      <h3 style={{ margin: "0 0 10px", fontSize: 17 }}>Files</h3>
      {files?.map((f) => (
        <div key={f.id} className="list-row" style={{ padding: "8px 0" }}>
          <LuPaperclip aria-hidden />
          <span style={{ flex: 1 }}>
            <a className="link-btn" href={attachments.link(f.id)} download={f.name}>{f.name}</a>
            <span className="small faint"> · {kilobytes(f.size)}{f.readable ? " · the employee can read it" : ""}</span>
          </span>
          <button className="btn btn-ghost btn-sm" aria-label={`Remove ${f.name}`} disabled={busy} onClick={() => void run(() => attachments.remove(f.id))}><LuTrash2 /></button>
        </div>
      ))}
      <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
        <LuPaperclip aria-hidden /> {busy ? "Adding…" : "Add file"}
        <input type="file" className="sr-only" aria-label="Add file" disabled={busy}
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void run(() => attachments.upload(taskId, file)); }} />
      </label>
      <p className="small faint" style={{ margin: "6px 0 0" }}>Up to 10 files of 5 MB. The assigned employee reads text, PDF and Word files.</p>
    </div>
  );
}

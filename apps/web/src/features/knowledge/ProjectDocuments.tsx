"use client";

// The documents of a real project. The demo project has its own page with files and web pages.
import { useCallback, useEffect, useRef, useState } from "react";
import { LuBookOpen, LuPencil, LuPlus, LuTrash2, LuUpload } from "react-icons/lu";
import { ConfirmDialog, EmptyState, Modal, PageHeader, TimeAgo, toast } from "@/components/ui";
import { pdfText } from "@/lib/pdf";
import { useAppState } from "@/lib/store";
import { documents, type DocumentLimits, type DocumentSummary } from "@/lib/workspace";

interface Draft { id?: string; title: string; content: string }

export function ProjectDocuments() {
  const state = useAppState();
  const projectId = state.project.id;
  const [rows, setRows] = useState<DocumentSummary[]>();
  const [limits, setLimits] = useState<DocumentLimits>();
  const [draft, setDraft] = useState<Draft>();
  const [removing, setRemoving] = useState<DocumentSummary>();
  const [error, setError] = useState("");
  const [draftError, setDraftError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const { data, limits } = await documents.list();
      setRows(data);
      setLimits(limits);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load, projectId]);

  const used = rows?.reduce((total, d) => total + d.chars, 0) ?? 0;
  const open = (next: Draft) => { setDraftError(""); setDraft(next); };

  async function edit(row: DocumentSummary) {
    try {
      const { title, content } = await documents.get(row.id);
      open({ id: row.id, title, content });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function fromFile(file: File) {
    const pdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    // A character takes at most four bytes, so a larger text file cannot fit. A PDF holds far more than its text.
    if (!pdf && limits && file.size > limits.documentChars * 4) return setError(`${file.name} is too large. A document can hold ${limits.documentChars} characters.`);
    setError("");
    setReading(pdf);
    try {
      const content = pdf ? await pdfText(file) : await file.text();
      // The form shows the text before anything is saved, and says when it is too long.
      open({ title: file.name.replace(/\.(txt|md|markdown|pdf)$/i, "").slice(0, 200), content });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setDraftError("");
    try {
      await documents.save(draft.id, { title: draft.title, content: draft.content });
      setDraft(undefined);
      toast("Document saved");
      await load();
    } catch (e) {
      setDraftError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: DocumentSummary) {
    setRemoving(undefined);
    try {
      await documents.remove(row.id);
      toast("Document deleted");
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  }

  const length = draft?.content.trim().length ?? 0;
  const tooLong = !!limits && length > limits.documentChars;

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Knowledge`} title="Knowledge" subtitle="Documents your employees are given on every task in this project."
        actions={
          <div className="row">
            <button className="btn btn-secondary" disabled={reading} onClick={() => fileRef.current?.click()}><LuUpload /> {reading ? "Reading…" : "Load a file"}</button>
            <button className="btn btn-primary" onClick={() => open({ title: "", content: "" })}><LuPlus /> New document</button>
            <input ref={fileRef} type="file" hidden accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf" aria-label="Text or PDF file" onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void fromFile(file);
              e.target.value = "";
            }} />
          </div>
        } />
      {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      <p className="small muted">
        Do not add passwords or keys: the text is sent to the AI model. From a PDF only the text is kept: check it before saving.
        {limits && rows && ` ${used.toLocaleString("en")} of ${limits.projectChars.toLocaleString("en")} characters used. More text makes each run cost more.`}
      </p>
      <div className="card">
        {!rows ? !error && <p className="muted" style={{ padding: 16 }}>Loading…</p>
          : rows.length === 0 ? <EmptyState icon={<LuBookOpen />} title="No documents yet" body="Add what your team should know, such as product facts, a style guide or how you work." />
          : rows.map((d) => (
            <div key={d.id} className="list-row" data-testid="document-row">
              <LuBookOpen />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{d.title}</span>
              <span className="small muted">{d.chars.toLocaleString("en")} characters</span>
              <span className="small faint" style={{ width: 90 }}><TimeAgo at={Date.parse(d.updatedAt)} /></span>
              <button className="btn btn-ghost btn-sm" aria-label={`Edit ${d.title}`} onClick={() => void edit(d)}><LuPencil /></button>
              <button className="btn btn-ghost btn-sm" aria-label={`Delete ${d.title}`} onClick={() => setRemoving(d)}><LuTrash2 /></button>
            </div>
          ))}
      </div>
      {draft && (
        <Modal wide title={draft.id ? "Edit document" : "New document"} onClose={() => setDraft(undefined)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setDraft(undefined)}>Cancel</button>
            <button className="btn btn-primary" disabled={saving || !draft.title.trim() || !length || tooLong} onClick={() => void save()}>Save</button>
          </>}>
          <label className="small muted" htmlFor="document-title">Title</label>
          <input id="document-title" className="input" style={{ width: "100%", marginBottom: 12 }} maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <label className="small muted" htmlFor="document-text">Text</label>
          <textarea id="document-text" className="input" style={{ width: "100%", minHeight: 280, resize: "vertical" }} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
          {limits && <p className="small" style={{ margin: "6px 0 0", color: tooLong ? "var(--danger)" : "var(--text-muted)" }}>{length.toLocaleString("en")} of {limits.documentChars.toLocaleString("en")} characters</p>}
          {draftError && <p role="alert" style={{ color: "var(--danger)" }}>{draftError}</p>}
        </Modal>
      )}
      {removing && (
        <ConfirmDialog title="Delete document" body="Your employees will no longer be given it. This cannot be undone." detail={<div>{removing.title}</div>}
          confirmLabel="Delete" danger onCancel={() => setRemoving(undefined)} onConfirm={() => void remove(removing)} />
      )}
    </>
  );
}

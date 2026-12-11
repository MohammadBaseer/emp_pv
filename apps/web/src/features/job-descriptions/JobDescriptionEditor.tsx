"use client";

import { useCallback, useRef, useState } from "react";
import { LuBold, LuCheck, LuCode, LuEye, LuHeading2, LuItalic, LuList, LuPencil, LuSparkles } from "react-icons/lu";
import { Markdown, toast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { prefixLines, wrapSelection } from "@/lib/markdown";
import { useAppState } from "@/lib/store";
import { isDemo, jobs } from "@/lib/workspace";
import type { Employee, JDStatus } from "@/lib/types";
import { RichEditor, type Selection } from "./RichEditor";

/** The rich editor cannot hold tables, so text with one is edited as Markdown and nothing is lost. */
const hasTable = (markdown: string) => /^\s*\|.*\|\s*$/m.test(markdown);
type Style = "clearer" | "shorter" | "formal";

const STATUS_BADGE: Record<JDStatus, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "badge" },
  pending_approval: { label: "Pending approval", cls: "badge warning" },
  approved: { label: "Approved", cls: "badge success" },
  superseded: { label: "Superseded", cls: "badge" },
};

export function JobDescriptionEditor({ jdId, usedBy, writeFor }: { jdId: string; usedBy?: string[]; writeFor?: Employee }) {
  const state = useAppState();
  const jd = state.jobDescriptions.find((j) => j.id === jdId);
  const latest = jd?.versions[jd.versions.length - 1];
  const [mode, setMode] = useState<"preview" | "write">("preview");
  const [draft, setDraft] = useState(latest?.content ?? "");
  const [viewing, setViewing] = useState<number | undefined>(undefined);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [plain, setPlain] = useState(false);
  const [style, setStyle] = useState<Style>("clearer");
  const [refining, setRefining] = useState(false);
  const [suggestion, setSuggestion] = useState<{ text: string; use: () => void }>();
  const richSelection = useRef<() => Selection | undefined>(() => undefined);
  const ready = useCallback((selection: () => Selection | undefined) => { richSelection.current = selection; }, []);

  /** Runs a change and reports the result; returns false if it failed. */
  const run = async (change: Promise<unknown>, done?: string) => {
    try {
      await change;
      if (done) toast(done);
      return true;
    } catch (error) {
      toast((error as Error).message, "error");
      return false;
    }
  };

  if (!jd || !latest) {
    return (
      <div className="stack">
        <p className="muted">No job description yet.</p>
        {writeFor && !isDemo(state.project.id) && (
          <div><button className="btn btn-primary" onClick={() => run(jobs.create(writeFor), "Draft created")}>Write job description</button></div>
        )}
      </div>
    );
  }
  // The server does not allow edits while a version waits for approval.
  const locked = !isDemo(state.project.id) && latest.status === "pending_approval";
  const shown = viewing ? jd.versions.find((v) => v.version === viewing)! : latest;
  const dirty = draft !== latest.content;

  const apply = (fn: (v: string, s: number, e: number) => { value: string; selectionStart: number; selectionEnd: number }) => {
    const el = ref.current;
    if (!el) return;
    const r = fn(draft, el.selectionStart, el.selectionEnd);
    setDraft(r.value);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.selectionStart, r.selectionEnd); });
  };
  const asMarkdown = plain || hasTable(draft);
  /** The text a suggestion would replace: what is selected, in whichever editor is open. */
  const selected = (): Selection | undefined => {
    if (!asMarkdown) return richSelection.current();
    const el = ref.current;
    if (!el || el.selectionStart === el.selectionEnd) return undefined;
    const [from, to] = [el.selectionStart, el.selectionEnd];
    const before = draft.slice(0, from);
    const after = draft.slice(to);
    return { text: draft.slice(from, to), replace: (text) => setDraft(before + text + after) };
  };
  // The suggestion is shown first; the person decides whether it replaces their text.
  const refine = async () => {
    const target = selected();
    if (!target) { toast("Select some text to refine first", "error"); return; }
    setRefining(true);
    setSuggestion(undefined);
    try {
      const text = await jobs.refine(target.text, style);
      setSuggestion({ text, use: () => { target.replace(text); setSuggestion(undefined); } });
    } catch (error) {
      toast((error as Error).message, "error");
    }
    setRefining(false);
  };
  const close = () => { setSuggestion(undefined); setMode("preview"); };

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 280px", alignItems: "start" }}>
      <div className="card card-pad">
        <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
          <span className={STATUS_BADGE[shown.status].cls} data-testid="jd-status">v{shown.version} · {STATUS_BADGE[shown.status].label}</span>
          {usedBy && usedBy.length > 1 && <span className="small muted">Changes apply to {usedBy.length} employees</span>}
          <div className="spacer" />
          {!viewing && !locked && (
            <button className="btn btn-ghost btn-sm" onClick={() => { if (mode === "preview") setDraft(latest.content); setSuggestion(undefined); setMode(mode === "preview" ? "write" : "preview"); }}>
              {mode === "preview" ? <><LuPencil /> Edit</> : <><LuEye /> Preview</>}
            </button>
          )}
        </div>
        {viewing ? (
          <>
            <div className="row" style={{ marginBottom: 12 }}>
              <span className="small muted">Viewing an older version.</span>
              <button className="link-btn" onClick={() => setViewing(undefined)}>Back to latest</button>
            </div>
            <Markdown source={shown.content} />
          </>
        ) : mode === "write" ? (
          <>
            <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
              <div className="row" role="group" aria-label="Editor" style={{ gap: 4 }}>
                <button type="button" className={asMarkdown ? "btn btn-ghost btn-sm" : "btn btn-soft btn-sm"} aria-pressed={!asMarkdown} disabled={hasTable(draft)}
                  title={hasTable(draft) ? "This text has a table. It is edited as Markdown so the table is kept." : undefined} onClick={() => { setSuggestion(undefined); setPlain(false); }}>Rich text</button>
                <button type="button" className={asMarkdown ? "btn btn-soft btn-sm" : "btn btn-ghost btn-sm"} aria-pressed={asMarkdown} onClick={() => { setSuggestion(undefined); setPlain(true); }}><LuCode /> Markdown</button>
              </div>
              <div className="spacer" />
              <select className="select" style={{ width: "auto" }} aria-label="How to refine" value={style} onChange={(e) => setStyle(e.target.value as Style)}>
                <option value="clearer">Clearer</option>
                <option value="shorter">Shorter</option>
                <option value="formal">More formal</option>
              </select>
              <button type="button" className="btn btn-soft btn-sm" disabled={refining} onMouseDown={(ev) => ev.preventDefault()} onClick={() => void refine()}><LuSparkles /> {refining ? "Writing…" : "Refine with AI"}</button>
            </div>
            {suggestion && (
              <div className="suggestion" role="region" aria-label="AI suggestion">
                <div className="small muted">Suggested instead of your selection</div>
                <Markdown source={suggestion.text} />
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSuggestion(undefined)}>Keep mine</button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={suggestion.use}>Use suggestion</button>
                </div>
              </div>
            )}
            {asMarkdown ? (
              <>
                <div className="editor-toolbar">
                  <button className="tb" aria-label="Bold" onClick={() => apply((v, s, e) => wrapSelection(v, s, e, "**"))}><LuBold /></button>
                  <button className="tb" aria-label="Italic" onClick={() => apply((v, s, e) => wrapSelection(v, s, e, "*"))}><LuItalic /></button>
                  <button className="tb" aria-label="Heading" onClick={() => apply((v, s, e) => prefixLines(v, s, e, "## "))}><LuHeading2 /></button>
                  <button className="tb" aria-label="Bulleted list" onClick={() => apply((v, s, e) => prefixLines(v, s, e, "- "))}><LuList /></button>
                </div>
                <textarea ref={ref} aria-label="Job description markdown" className="textarea editor-area" value={draft} onChange={(e) => setDraft(e.target.value)} />
              </>
            ) : <RichEditor value={draft} onChange={setDraft} onReady={ready} />}
            <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
              <button className="btn btn-ghost" onClick={() => { setDraft(latest.content); close(); }}>Discard</button>
              <button className="btn btn-primary" disabled={!dirty} onClick={async () => { if (await run(jobs.saveDraft(jdId, draft), "Draft saved")) close(); }}>Save draft</button>
            </div>
          </>
        ) : (
          <Markdown source={latest.content} />
        )}
      </div>
      <aside className="stack">
        <div className="card card-pad">
          <div className="card-title" style={{ fontSize: 16 }}>Approval</div>
          {latest.status === "draft" && (
            <>
              <p className="small muted">Employees keep using the last approved version until this draft is approved.</p>
              <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => run(jobs.submit(jdId), "Submitted for approval")}>Submit for approval</button>
            </>
          )}
          {latest.status === "pending_approval" && (
            <>
              <p className="small muted">Version {latest.version} is waiting for an owner or admin.</p>
              <div className="row">
                <button className="btn btn-primary btn-sm" onClick={() => run(jobs.approve(jdId), `Version ${latest.version} approved`)}><LuCheck /> Approve</button>
                <button className="btn btn-ghost btn-sm" onClick={() => run(jobs.reject(jdId))}>Send back</button>
              </div>
            </>
          )}
          {latest.status === "approved" && <p className="small muted" style={{ marginBottom: 0 }}>Version {latest.version} is live. Edit to create a new draft.</p>}
        </div>
        <div className="card card-pad">
          <div className="card-title" style={{ fontSize: 16 }}>Versions</div>
          <ul className="steps">
            {[...jd.versions].reverse().map((v) => (
              <li key={v.version}>
                <div style={{ flex: 1 }}>
                  <button className="link-btn" onClick={() => setViewing(v.version === latest.version ? undefined : v.version)}>Version {v.version}</button>
                  <div className="small muted">{STATUS_BADGE[v.status].label}{v.approvedBy ? ` by ${v.approvedBy}` : ""}</div>
                  <div className="small faint" suppressHydrationWarning>{formatDateTime(v.approvedAt ?? v.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

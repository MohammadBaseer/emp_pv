"use client";

import { useCallback, useEffect, useState } from "react";
import { LuLightbulb, LuPencil, LuPin, LuPlus, LuTrash2, LuUsers } from "react-icons/lu";
import { ConfirmDialog, toast } from "@/components/ui";
import { teamMemory, type Lesson, type TeamNote } from "@/lib/team-memory";
import { memory } from "@/lib/workspace";
import type { Employee } from "@/lib/types";

/** Lessons suggested from corrections, and the notes shared with every employee of the project. */
export function TeamMemory({ e }: { e: Employee }) {
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [notes, setNotes] = useState<TeamNote[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [l, n] = await Promise.all([teamMemory.lessons(e.id), teamMemory.list()]);
    setLessons(l);
    setNotes(n);
  }, [e.id]);
  useEffect(() => {
    reload().catch((error: Error) => toast(error.message, "error"));
  }, [reload]);

  const run = async (change: Promise<unknown>, done?: string) => {
    try {
      await change;
      await reload();
      if (done) toast(done);
      return true;
    } catch (error) {
      toast((error as Error).message, "error");
      return false;
    }
  };
  const accept = async (lesson: Lesson, scope: "employee" | "team") => {
    const content = (drafts[lesson.id] ?? lesson.content).trim();
    if (await run(teamMemory.accept(lesson.id, scope, content), scope === "team" ? "Shared with the whole team" : `${e.name} will remember it`)) await memory.load(e.id).catch(() => undefined);
  };

  return (
    <>
      {lessons.length > 0 && (
        <div style={{ marginTop: 28 }} data-testid="lesson-list">
          <div className="section-head"><div><h2><LuLightbulb /> Suggested from corrections</h2><p>{e.name} may have learned something from what you changed or rejected. Nothing is remembered until you accept it.</p></div></div>
          {lessons.map((l) => (
            <div key={l.id} className="card card-pad" style={{ marginBottom: 12 }}>
              <div className="row small muted" style={{ marginBottom: 8 }}><span className="badge">{l.cause === "edited" ? "You edited a draft" : "You rejected a draft"}</span></div>
              <textarea aria-label="Suggested note" className="textarea" value={drafts[l.id] ?? l.content} onChange={(ev) => setDrafts({ ...drafts, [l.id]: ev.target.value })} />
              <div className="row" style={{ justifyContent: "flex-end", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
                <button className="btn btn-ghost btn-sm" onClick={() => run(teamMemory.dismiss(l.id))}>Dismiss</button>
                <button className="btn btn-secondary btn-sm" onClick={() => accept(l, "team")}>Remember for the whole team</button>
                <button className="btn btn-primary btn-sm" onClick={() => accept(l, "employee")}>Remember for {e.name}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: 28 }}>
        <div className="section-head">
          <div><h2><LuUsers /> Team notes</h2><p>Shared with every employee in this project. Do not put passwords or keys here.</p></div>
          <div className="actions"><button className="btn btn-secondary" onClick={() => setAdding(true)}><LuPlus /> Add team note</button></div>
        </div>
        {adding && (
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <textarea aria-label="New team note" className="textarea" value={text} onChange={(ev) => setText(ev.target.value)} />
            <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
              <button className="btn btn-ghost" onClick={() => { setAdding(false); setText(""); }}>Cancel</button>
              <button className="btn btn-primary" disabled={!text.trim()} onClick={async () => { if (await run(teamMemory.add(text.trim()), "Team note added")) { setText(""); setAdding(false); } }}>Save team note</button>
            </div>
          </div>
        )}
        <div className="timeline" data-testid="team-memory-list">
          {notes.map((n) => (
            <div key={n.id} className="timeline-item">
              <div className="card card-pad">
                <div className="row small muted" style={{ marginBottom: 10 }}>
                  <span className="badge">{n.source === "learned" ? "Learned from a correction" : "Added by your team"}</span>
                  {n.pinned && <span className="badge warning">Pinned</span>}
                </div>
                {editing === n.id ? (
                  <>
                    <textarea aria-label="Edit team note" className="textarea" value={editText} onChange={(ev) => setEditText(ev.target.value)} />
                    <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                      <button className="btn btn-primary btn-sm" disabled={!editText.trim()} onClick={async () => { if (await run(teamMemory.update(n.id, { content: editText.trim() }), "Team note updated")) setEditing(null); }}>Save</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p style={{ margin: 0, fontSize: 16, color: "var(--text-strong)" }}>{n.content}</p>
                    <div className="row" style={{ justifyContent: "flex-end", gap: 22, marginTop: 14 }}>
                      <button className="link-btn" onClick={() => run(teamMemory.update(n.id, { pinned: !n.pinned }))}><LuPin size={16} /> {n.pinned ? "Unpin" : "Pin"}</button>
                      <button className="link-btn" onClick={() => { setEditing(n.id); setEditText(n.content); }}><LuPencil size={16} /> Edit</button>
                      <button className="link-btn danger" onClick={() => setDeleting(n.id)}><LuTrash2 size={16} /> Delete</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      {deleting && (
        <ConfirmDialog title="Delete this team note?" body="No employee of this project will use it any more. This can't be undone." confirmLabel="Delete" danger onCancel={() => setDeleting(null)}
          onConfirm={() => { const id = deleting; setDeleting(null); run(teamMemory.remove(id), "Team note deleted"); }} />
      )}
    </>
  );
}

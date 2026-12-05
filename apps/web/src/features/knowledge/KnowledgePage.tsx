"use client";

import { useRef, useState } from "react";
import { LuBookOpen, LuLink, LuTrash2, LuUpload } from "react-icons/lu";
import { EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { actions, useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";
import { ProjectDocuments } from "./ProjectDocuments";

export function KnowledgePage() {
  const projectId = useAppState().project.id;
  return isDemo(projectId) ? <DemoKnowledge /> : <ProjectDocuments />;
}

function DemoKnowledge() {
  const state = useAppState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const urlValid = /^https?:\/\/[^\s.]+\.[^\s]+$/.test(url.trim());
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Knowledge`} title="Knowledge" subtitle="Documents and pages every employee in this project can search, with citations."
        actions={<>
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}><LuUpload /> Upload files</button>
          <input ref={fileRef} type="file" multiple hidden aria-label="Upload files" onChange={(e) => {
            const files: File[] = Array.from(e.target.files ?? []);
            files.forEach((f) => actions.addKnowledge(f.name, "upload", Math.max(1, Math.round(f.size / 1024))));
            if (files.length) toast(`Indexing ${files.length} file${files.length > 1 ? "s" : ""}`);
            e.target.value = "";
          }} />
        </>} />
      <form className="row" style={{ marginBottom: 16, maxWidth: 640 }} onSubmit={(e) => { e.preventDefault(); if (!urlValid) return; actions.addKnowledge(url.trim(), "url", 50); setUrl(""); toast("Indexing page"); }}>
        <input className="input" aria-label="Page URL" placeholder="https://docs.example.com/page" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn btn-secondary" type="submit" disabled={!urlValid}><LuLink /> Add URL</button>
      </form>
      <div className="card">
        {state.knowledge.length === 0 ? <EmptyState icon={<LuBookOpen />} title="No knowledge yet" body="Upload documents or add URLs your team should know." /> : state.knowledge.map((k) => (
          <div key={k.id} className="list-row" data-testid="knowledge-row">
            {k.kind === "url" ? <LuLink /> : <LuBookOpen />}
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{k.name}</span>
            <span className={`badge ${k.status === "ready" ? "success" : "warning"}`}>{k.status === "ready" ? "Ready" : "Indexing…"}</span>
            <span className="small muted" style={{ width: 70 }}>{k.sizeKb} KB</span>
            <span className="small faint" style={{ width: 90 }}><TimeAgo at={k.addedAt} /></span>
            <button className="btn btn-ghost btn-sm" aria-label={`Remove ${k.name}`} onClick={() => actions.removeKnowledge(k.id)}><LuTrash2 /></button>
          </div>
        ))}
      </div>
    </>
  );
}

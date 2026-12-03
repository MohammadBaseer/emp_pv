"use client";

import Link from "next/link";
import { LuArrowLeft, LuFileText } from "react-icons/lu";
import { Avatar, EmptyState, PageHeader } from "@/components/ui";
import { parseMarkdown } from "@/lib/markdown";
import { routes } from "@/lib/routes";
import { useAppState } from "@/lib/store";
import { JobDescriptionEditor } from "./JobDescriptionEditor";

export function JobDescriptionsPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const jds = state.jobDescriptions.filter((jd) => state.employees.some((e) => e.jobDescriptionId === jd.id && e.kind === "teammate"));
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Job descriptions`} title="Job descriptions" subtitle="Each role is written in plain language and approved before an employee works with it." />
      {jds.length === 0 ? <div className="card"><EmptyState icon={<LuFileText />} title="No job descriptions yet" /></div> : (
        <div className="grid grid-3">
          {jds.map((jd) => {
            const latest = jd.versions[jd.versions.length - 1];
            const mission = parseMarkdown(latest.content).find((b, i, all) => b.type === "p" && all[i - 1]?.type === "h2");
            const users = state.employees.filter((e) => e.jobDescriptionId === jd.id);
            return (
              <Link key={jd.id} href={routes.jobDescription(projectId, jd.id)} className="tool-card" data-testid={`jd-card-${jd.id}`}>
                <div className="tool-name">{jd.title}</div>
                <div className="small muted">{mission && "text" in mission ? mission.text : ""}</div>
                <div className="row">
                  {users.map((u) => <Avatar key={u.id} employee={u} size={24} />)}
                  <span className="spacer" />
                  <span className={`badge ${latest.status === "approved" ? "success" : latest.status === "pending_approval" ? "warning" : ""}`}>v{latest.version} · {latest.status.replace("_", " ")}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

export function JobDescriptionDetailPage({ projectId, jdId }: { projectId: string; jdId: string }) {
  const state = useAppState();
  const jd = state.jobDescriptions.find((j) => j.id === jdId);
  const users = state.employees.filter((e) => e.jobDescriptionId === jdId);
  return (
    <>
      <Link href={routes.jobDescriptions(projectId)} className="btn btn-secondary" style={{ marginBottom: 24 }}><LuArrowLeft /> All job descriptions</Link>
      <PageHeader crumb={`${state.project.name} / Job descriptions`} title={jd?.title ?? "Job description"} subtitle={users.length ? `Used by ${users.map((u) => u.name).join(", ")}` : "Not used by anyone yet"} />
      <JobDescriptionEditor jdId={jdId} usedBy={users.map((u) => u.id)} />
    </>
  );
}

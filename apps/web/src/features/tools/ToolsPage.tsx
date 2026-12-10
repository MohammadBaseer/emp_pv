"use client";

import { useState } from "react";
import { AppTile, ConfirmDialog, PageHeader, toast } from "@/components/ui";
import { plural } from "@/lib/format";
import { actions, useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";
import { GitHubTool } from "./GitHubTool";
import { GitLabTool } from "./GitLabTool";
import { MetaTool } from "./MetaTool";
import { SlackTool } from "./SlackTool";
import { LinearTool } from "./LinearTool";
import { NotionTool } from "./NotionTool";
import { IntegrationHub } from "./IntegrationHub";

export function ToolsPage() {
  const state = useAppState();
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const usage = (id: string) => state.grants.filter((g) => g.integrationId === id && g.enabled).length;
  const connected = state.integrations.filter((i) => i.status !== "disconnected");
  const available = state.integrations.filter((i) => i.status === "disconnected");
  const target = state.integrations.find((i) => i.id === disconnecting);
  const affected = target ? state.grants.filter((g) => g.integrationId === target.id && g.enabled).map((g) => state.employees.find((e) => e.id === g.employeeId)?.name) : [];

  const connect = (id: string) => {
    setConnecting(id);
    // Demo: the real flow opens the provider's OAuth window (POST /orgs/:id/integrations/:provider/connect).
    setTimeout(() => { actions.connectIntegration(id); setConnecting(null); toast("Connected"); }, 700);
  };

  const card = (i: (typeof state.integrations)[number]) => (
    <div key={i.id} className="tool-card" data-testid={`integration-${i.id}`}>
      <div className="row" style={{ gap: 14 }}>
        <AppTile integration={i} />
        <div style={{ flex: 1 }}>
          <div className="tool-name">{i.name}</div>
          <div className="small muted">{i.description}</div>
        </div>
      </div>
      <div className="row">
        {i.status === "connected" ? <span className="badge success">Connected</span> : i.status === "needs_reauth" ? <span className="badge danger">Needs reconnect</span> : <span className="badge">Not connected</span>}
        {i.status === "connected" && <span className="small muted">{plural(usage(i.id), "employee")}</span>}
        <span className="spacer" />
        {i.status === "disconnected"
          ? <button className="btn btn-primary btn-sm" disabled={connecting === i.id} onClick={() => connect(i.id)}>{connecting === i.id ? "Connecting…" : "Connect"}</button>
          : <button className="btn btn-ghost btn-sm" onClick={() => setDisconnecting(i.id)}>Disconnect</button>}
      </div>
    </div>
  );

  if (!isDemo(state.project.id)) {
    return (
      <>
        <PageHeader crumb={`${state.project.name} / Tools`} title="Tools" subtitle="Connect apps once, then choose what each employee may do. Nothing changes outside Uswah without approval." />
        <IntegrationHub />
        <section className="hub">
          <h2 className="overline hub-title">Code</h2>
          <div className="tool-grid"><GitHubTool /><GitLabTool /></div>
        </section>
        <section className="hub">
          <h2 className="overline hub-title">Team and tasks</h2>
          <div className="tool-grid"><SlackTool /><LinearTool /><NotionTool /></div>
        </section>
        <section className="hub">
          <h2 className="overline hub-title">Social media</h2>
          <div className="tool-grid"><MetaTool service="facebook" /><MetaTool service="instagram" /></div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Tools`} title="Tools" subtitle="Connect your apps once. Then choose, per employee, which ones they may use through MCP." />
      <h2 className="overline" style={{ margin: "0 0 12px" }}>Connected ({connected.length})</h2>
      <div className="tool-grid" style={{ marginBottom: 28 }}>{connected.map(card)}</div>
      {available.length > 0 && <>
        <h2 className="overline" style={{ margin: "0 0 12px" }}>Available</h2>
        <div className="tool-grid">{available.map(card)}</div>
      </>}
      {target && (
        <ConfirmDialog
          title={`Disconnect ${target.name}?`}
          body={affected.length ? `${affected.join(", ")} will lose access to ${target.name}.` : `No employee uses ${target.name} right now.`}
          confirmLabel="Disconnect"
          danger
          onCancel={() => setDisconnecting(null)}
          onConfirm={() => { actions.disconnectIntegration(target.id); setDisconnecting(null); toast(`${target.name} disconnected`); }}
        />
      )}
    </>
  );
}

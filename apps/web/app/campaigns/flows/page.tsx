"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Workflow,
  UserPlus,
  MessageCircle,
  Star,
  GitBranch,
  Zap,
  ArrowRight,
  Clock3,
} from "lucide-react";
import { api, messageFrom } from "@/lib/api";

type Client = {
  id: string;
  name: string;
  portal_slug?: string;
};

type FlowStatus = "active" | "paused" | "needs_attention";

type Flow = {
  flow_key: string;
  name: string;
  trigger: string;
  action: string;
  description: string;
  icon: typeof UserPlus;
  color: string;
  status: FlowStatus;
};

const PLANNED_FLOWS: Omit<Flow, "status">[] = [
  {
    flow_key: "welcome",
    name: "Welcome flow",
    trigger: "New lead created",
    action: "Send approved welcome template",
    description: "Automatically welcome newly captured leads.",
    icon: UserPlus,
    color: "#3B82F6",
  },
  {
    flow_key: "no_reply",
    name: "No-reply follow-up",
    trigger: "No reply within configured period",
    action: "Send approved follow-up template",
    description: "Re-engage leads who haven't responded.",
    icon: MessageCircle,
    color: "#8B5CF6",
  },
  {
    flow_key: "review",
    name: "Review request",
    trigger: "Lead marked as Won",
    action: "Send approved review request",
    description: "Request feedback after a successful conversion.",
    icon: Star,
    color: "#D69E36",
  },
  {
    flow_key: "stage_change",
    name: "Stage change",
    trigger: "Lead stage changes",
    action: "Trigger the configured next step",
    description: "Connect pipeline movement with follow-up actions.",
    icon: GitBranch,
    color: "#0D9488",
  },
];

function statusLabel(s: FlowStatus) {
  if (s === "paused") return "Paused";
  if (s === "needs_attention") return "Needs attention";
  return "Active";
}

function statusColors(s: FlowStatus) {
  if (s === "paused") return { background: "#FEF3C7", color: "#92400E", border: "#FDE68A" };
  if (s === "needs_attention") return { background: "#FEE2E2", color: "#B91C1C", border: "#FECACA" };
  return { background: "#DCFCE7", color: "#166534", border: "#BBF7D0" };
}

function defaultFlows(): Flow[] {
  return PLANNED_FLOWS.map((f) => ({ ...f, status: "active" as FlowStatus }));
}

export default function FlowsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [clientId, setClientId] = useState("all");
  const [flowsByClient, setFlowsByClient] = useState<Record<string, Flow[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api<Client[]>("/clients")
      .then((list) => {
        setClients(list);
        setFlowsByClient(Object.fromEntries(list.map((c) => [c.id, defaultFlows()])));
        if (list.length === 1) setClientId(list[0].id);
        else setLoading(false);
      })
      .catch((e) => {
        setError(messageFrom(e));
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (clients.length === 0) return;
    const targets = clientId === "all" ? clients : clients.filter((c) => c.id === clientId);
    if (targets.length === 0) return;
    setLoading(true);
    setError("");
    Promise.all(
      targets.map((c) =>
        api<{ flows: { flow_key: string; status: FlowStatus }[] }>(`/flows?client_id=${c.id}`).then(
          (r) => {
            const byKey = new Map(r.flows.map((f) => [f.flow_key, f.status]));
            return [c.id, PLANNED_FLOWS.map((f) => ({ ...f, status: byKey.get(f.flow_key) || ("active" as FlowStatus) }))] as const;
          }
        )
      )
    )
      .then((entries) => setFlowsByClient((prev) => ({ ...prev, ...Object.fromEntries(entries) })))
      .catch((e) => setError(messageFrom(e)))
      .finally(() => setLoading(false));
  }, [clientId, clients]);

  const visibleClients = useMemo(
    () => (clientId === "all" ? clients : clients.filter((c) => c.id === clientId)),
    [clientId, clients]
  );

  const counts = useMemo(() => {
    const all = visibleClients.flatMap((c) => flowsByClient[c.id] || defaultFlows());
    return {
      total: all.length,
      active: all.filter((f) => f.status === "active").length,
      paused: all.filter((f) => f.status === "paused").length,
      attention: all.filter((f) => f.status === "needs_attention").length,
    };
  }, [visibleClients, flowsByClient]);

  async function changeStatus(client: Client, flow: Flow, next: FlowStatus) {
    if (next === flow.status) return;
    const key = `${client.id}:${flow.flow_key}`;
    setSaving(key);
    try {
      await api(`/flows/${client.id}/${flow.flow_key}`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      setFlowsByClient((prev) => ({
        ...prev,
        [client.id]: (prev[client.id] || defaultFlows()).map((f) =>
          f.flow_key === flow.flow_key ? { ...f, status: next } : f
        ),
      }));
    } catch (e) {
      setError(messageFrom(e));
    } finally {
      setSaving("");
    }
  }

  return (
    <div style={{ width: "100%", minWidth: 0 }}>
      {/* Header — padded, native card */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          marginBottom: 16,
          padding: "16px 18px",
          background: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 11,
              display: "grid",
              placeItems: "center",
              background: "var(--muted)",
              color: "var(--foreground)",
            }}
          >
            <Workflow size={21} />
          </div>
          <div>
            <h1 style={{ fontSize: 21, fontWeight: 650, margin: 0 }}>Flows</h1>
            <p style={{ fontSize: 13, opacity: 0.65, margin: "4px 0 0" }}>
              Live automation workflows — Active sends automatically, Paused never sends
            </p>
          </div>
        </div>

        {/* Client selector — same box style as Reports */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Clock3 size={14} style={{ opacity: 0.6 }} />
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            style={{
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "10px 12px",
              fontSize: 13,
              background: "var(--card)",
              color: "var(--foreground)",
              minWidth: 180,
              cursor: "pointer",
            }}
          >
            {clients.length > 1 && <option value="all">All clients</option>}
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div
          style={{
            border: "1px solid #FECACA",
            background: "#FEF2F2",
            color: "#B91C1C",
            borderRadius: 8,
            padding: "10px 12px",
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          {error} — cards still show with default Active. Restart API to load real /api/flows.
        </div>
      )}

      {/* Overview — colored left border like Reports */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 12,
          marginBottom: 24,
        }}
      >
        {[
          { label: "Total flows", value: String(counts.total).padStart(2, "0"), color: "#3B82F6" },
          { label: "Active flows", value: String(counts.active).padStart(2, "0"), color: "#22C55E" },
          { label: "Paused", value: String(counts.paused).padStart(2, "0"), color: "#F59E0B" },
          { label: "Needs attention", value: String(counts.attention).padStart(2, "0"), color: "#EF4444" },
        ].map((item) => (
          <div
            key={item.label}
            style={{
              border: "1px solid var(--border)",
              borderLeft: `4px solid ${item.color}`,
              borderRadius: 11,
              padding: "15px 16px",
              background: "var(--card)",
            }}
          >
            <div style={{ fontSize: 12, opacity: 0.65 }}>{item.label}</div>
            <div style={{ fontSize: 25, fontWeight: 650, marginTop: 5 }}>{item.value}</div>
          </div>
        ))}
      </div>

      {/* Section heading */}
      <div style={{ marginBottom: 14 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>Workflow overview</h2>
        <p style={{ fontSize: 12, opacity: 0.6, margin: "4px 0 0" }}>
          {loading
            ? "Loading flows…"
            : "Change status from dropdown. Active = sends automatically per card rule."}
        </p>
      </div>

      {visibleClients.map((client) => (
        <div key={client.id} style={{ marginBottom: 22 }}>
          {clientId === "all" && (
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, paddingLeft: 2 }}>
              {client.name}
            </div>
          )}
          {/* Flow cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 14,
            }}
          >
            {(flowsByClient[client.id] || defaultFlows()).map((flow, index) => {
              const Icon = flow.icon;
              const isOn = flow.status === "active";
              const isPaused = flow.status === "paused";
              const c = statusColors(flow.status);
              const key = `${client.id}:${flow.flow_key}`;
              return (
                <div
                  key={flow.name}
                  style={{
                    border: "1px solid var(--border)",
                    borderTop: `3px solid ${flow.color}`,
                    borderRadius: 12,
                    padding: 17,
                    background: "var(--card)",
                    minWidth: 0,
                  }}
                >
                  {/* Card header — dropdown as minor box, no toggle */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 9,
                          display: "grid",
                          placeItems: "center",
                          flexShrink: 0,
                          background: `${flow.color}16`,
                          color: flow.color,
                        }}
                      >
                        <Icon size={18} />
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{flow.name}</div>
                    </div>

                    <select
                      value={flow.status === "needs_attention" ? "paused" : flow.status}
                      disabled={saving === key}
                      onChange={(e) => changeStatus(client, flow, e.target.value as FlowStatus)}
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        lineHeight: 1,
                        padding: "1px 4px",
                        height: 20,
                        width: "auto",
                        minWidth: 0,
                        borderRadius: 12,
                        border: "none",
                        background: c.background,
                        color: c.color,
                        cursor: "pointer",
                        outline: "none",
                      }}
                    >
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                    </select>
                  </div>

                  <p
                    style={{
                      fontSize: 12,
                      opacity: 0.6,
                      lineHeight: 1.5,
                      margin: "13px 0 17px",
                      minHeight: 36,
                    }}
                  >
                    {flow.description}
                  </p>

                  {/* Trigger — native card */}
                  <div
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      padding: 11,
                      background: "var(--card)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        opacity: 0.55,
                        letterSpacing: 0.6,
                        marginBottom: 6,
                      }}
                    >
                      WHEN
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{flow.trigger}</div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "center",
                      padding: "7px 0",
                      opacity: 0.5,
                    }}
                  >
                    <ArrowRight size={15} style={{ transform: "rotate(90deg)" }} />
                  </div>

                  {/* Action — native card with colored left accent */}
                  <div
                    style={{
                      border: "1px solid var(--border)",
                      borderLeft: `3px solid ${flow.color}`,
                      borderRadius: 8,
                      padding: 11,
                      background: "var(--card)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        opacity: 0.55,
                        letterSpacing: 0.6,
                        marginBottom: 6,
                      }}
                    >
                      THEN
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{flow.action}</div>
                  </div>

                  {/* Minor box — status note, no toggle */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      marginTop: 14,
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      padding: "8px 10px",
                      background: "var(--card)",
                    }}
                  >
                    <span style={{ fontSize: 11, opacity: 0.75 }}>
                      {saving === key
                        ? "Saving…"
                        : isOn
                          ? "ON — sends automatically when this rule triggers."
                          : isPaused
                            ? "OFF — will not send until resumed."
                            : "Fix failures in Automations, then set to Active."}
                    </span>
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 11,
                        opacity: 0.55,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Zap size={13} />
                      Workflow {String(index + 1).padStart(2, "0")}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
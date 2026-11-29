
"use client";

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

const PLANNED_FLOWS = [
  {
    name: "Welcome flow",
    trigger: "New lead created",
    action: "Send approved welcome template",
    description: "Automatically welcome newly captured leads.",
    icon: UserPlus,
    color: "#3B82F6",
  },
  {
    name: "No-reply follow-up",
    trigger: "No reply within configured period",
    action: "Send approved follow-up template",
    description: "Re-engage leads who haven't responded.",
    icon: MessageCircle,
    color: "#8B5CF6",
  },
  {
    name: "Review request",
    trigger: "Lead marked as Won",
    action: "Send approved review request",
    description: "Request feedback after a successful conversion.",
    icon: Star,
    color: "#D69E36",
  },
  {
    name: "Stage change",
    trigger: "Lead stage changes",
    action: "Trigger the configured next step",
    description: "Connect pipeline movement with follow-up actions.",
    icon: GitBranch,
    color: "#0D9488",
  },
];

export default function FlowsPage() {
  return (
    <div style={{ width: "100%", minWidth: 0 }}>
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          marginBottom: 24,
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
            <h1 style={{ fontSize: 21, fontWeight: 650, margin: 0 }}>
              Flows
            </h1>
            <p style={{ fontSize: 13, opacity: 0.65, margin: "4px 0 0" }}>
              Visual overview of your planned automation workflows
            </p>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "7px 11px",
            fontSize: 12,
            opacity: 0.75,
          }}
        >
          <Clock3 size={14} />
          Flow builder coming later
        </div>
      </div>

      {/* Overview */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 12,
          marginBottom: 24,
        }}
      >
        {[
          { label: "Planned flows", value: "04" },
          { label: "Active flows", value: "00" },
          { label: "Available actions", value: "04" },
        ].map((item) => (
          <div
            key={item.label}
            style={{
              border: "1px solid var(--border)",
              borderRadius: 11,
              padding: "15px 16px",
              background: "var(--card)",
            }}
          >
            <div style={{ fontSize: 12, opacity: 0.65 }}>
              {item.label}
            </div>
            <div style={{ fontSize: 25, fontWeight: 650, marginTop: 5 }}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Section heading */}
      <div style={{ marginBottom: 14 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
          Workflow overview
        </h2>
        <p style={{ fontSize: 12, opacity: 0.6, margin: "4px 0 0" }}>
          These are planned patterns, not currently active automations.
        </p>
      </div>

      {/* Flow cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 14,
        }}
      >
        {PLANNED_FLOWS.map((flow, index) => {
          const Icon = flow.icon;

          return (
            <div
              key={flow.name}
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: 17,
                background: "var(--card)",
                minWidth: 0,
              }}
            >
              {/* Card header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    minWidth: 0,
                  }}
                >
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

                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    {flow.name}
                  </div>
                </div>

                <span
                  style={{
                    fontSize: 10,
                    padding: "4px 8px",
                    borderRadius: 20,
                    background: "var(--muted)",
                    color: "var(--muted-foreground)",
                    whiteSpace: "nowrap",
                  }}
                >
                  Planned
                </span>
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

              {/* Trigger */}
              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 11,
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
                <div style={{ fontSize: 13, fontWeight: 500 }}>
                  {flow.trigger}
                </div>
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

              {/* Action */}
              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 11,
                  background: "var(--muted)",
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
                <div style={{ fontSize: 13, fontWeight: 500 }}>
                  {flow.action}
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 14,
                  fontSize: 11,
                  opacity: 0.55,
                }}
              >
                <Zap size={13} />
                Workflow {String(index + 1).padStart(2, "0")}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

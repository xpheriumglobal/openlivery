
"use client";

import { useCallback, useEffect, useState } from "react";
import { Zap, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type FailedMsg = {
  id: number;
  conversation_id?: string | null;
  message_id?: string | null;
  message_text?: string | null;
  error_text?: string | null;
  created_at?: string | null;
};

type FollowupResult = {
  checked?: number;
  sent?: number;
  skipped?: number;
  failed?: number;
};

const BUILT_IN = [
  { name: "Welcome", fn: "send_welcome", desc: "Sent when a new lead is created. Logs and records prevent duplicate sends." },
  { name: "Stage change", fn: "on_stage_change", desc: "Runs when a lead moves stage in the Leads table." },
  { name: "No-reply follow-up", fn: "run_no_reply_followups", desc: "Triggered by cron, n8n or authorized manual execution." },
  { name: "Review request", fn: "send_review_request", desc: "Sent after a lead is marked Won or converted." },
];

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString();
}

export default function AutomationsPage() {
  const [failed, setFailed] = useState<FailedMsg[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [runResult, setRunResult] = useState("");
  const [running, setRunning] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadFailed = useCallback(async (cancelled: () => boolean) => {
    try {
      setError("");
      const res = await api<FailedMsg[]>("/automations/failed");

      if (cancelled()) return;

      if (!Array.isArray(res)) {
        throw new Error("Invalid failed automation response.");
      }

      setFailed(res);
    } catch (err: unknown) {
      if (!cancelled()) {
        setError(
          err instanceof Error
            ? err.message
            : "Could not load failed automations."
        );
      }
    } finally {
      if (!cancelled()) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);

    loadFailed(() => cancelled);

    return () => {
      cancelled = true;
    };
  }, [loadFailed, refreshKey]);

  async function runFollowups() {
    if (running) return;

    const confirmed = window.confirm(
      "Run no-reply follow-ups now? This may send WhatsApp messages to eligible contacts."
    );

    if (!confirmed) return;

    setRunning(true);
    setRunResult("");

    try {
      const res = await api<FollowupResult>(
        "/automations/run-followups",
        { method: "POST" }
      );

      setRunResult(
        `Checked ${res.checked ?? 0}, sent ${res.sent ?? 0}, skipped ${res.skipped ?? 0}, failed ${res.failed ?? 0}.`
      );

      setRefreshKey((v) => v + 1);
    } catch (err: unknown) {
      setRunResult(
        err instanceof Error ? err.message : "Execution failed."
      );
    } finally {
      setRunning(false);
    }
  }

  if (!loaded) return <TableSkeleton columns={5} />;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
        <Zap size={20} />
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>
            Automations
          </h1>
          <p style={{ margin: 0, opacity: 0.7 }}>
            Existing automation infrastructure. No new engine.
          </p>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
          gap: 12,
          marginBottom: 24,
        }}
      >
        {BUILT_IN.map((a) => (
          <div
            key={a.fn}
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 14,
            }}
          >
            <div style={{ fontWeight: 600 }}>{a.name}</div>
            <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 6 }}>
              {a.fn}
            </div>
            <div style={{ fontSize: 13, opacity: 0.8 }}>{a.desc}</div>
            <span style={{ display: "inline-block", marginTop: 8, fontSize: 12, opacity: 0.7 }}>
              Built-in
            </span>
          </div>
        ))}
      </div>

      <div style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>
            Run no-reply follow-ups
          </h2>

          <button
            type="button"
            onClick={runFollowups}
            disabled={running}
          >
            {running ? "Running…" : "Run now"}
          </button>
        </div>

        {runResult && (
          <p role="status" style={{ fontSize: 13, marginTop: 8 }}>
            {runResult}
          </p>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>
          Failed automation messages
        </h2>

        <button
          type="button"
          onClick={() => setRefreshKey((v) => v + 1)}
          aria-label="Refresh failed messages"
        >
          <RefreshCw size={15} />
        </button>
      </div>

      {error ? (
        <Alert type="error">{error}</Alert>
      ) : failed.length === 0 ? (
        <EmptyState
          icon={<Zap size={24} />}
          title="No failed messages"
          description="Failed automation sends will appear here."
        />
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Conversation</th>
                <th>Message</th>
                <th>Error</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {failed.map((f) => (
                <tr key={f.id}>
                  <td>{f.id}</td>
                  <td>{f.conversation_id || "—"}</td>
                  <td style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>
                    {f.message_text || "—"}
                  </td>
                  <td style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>
                    {f.error_text || "—"}
                  </td>
                  <td>{formatDate(f.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type Broadcast = {
  id: number;
  template_name?: string;
  template_language?: string;
  status?: string;
  total_count?: number;
  sent_count?: number;
  delivered_count?: number;
  read_count?: number;
  failed_count?: number;
  recipient_count?: number;
  created_at?: string;
};

const numberValue = (value?: number) =>
  Number.isFinite(Number(value)) ? Number(value ?? 0) : 0;

const formatDate = (value?: string) => {
  if (!value) return "—";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString();
};

export default function DeliveryReportsPage() {
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const loadReports = useCallback(async () => {
    setLoaded(false);
    setError("");

    try {
      const response = await api<{ broadcasts?: Broadcast[] }>("/broadcasts");

      if (!Array.isArray(response?.broadcasts)) {
        throw new Error("Unexpected delivery reports response.");
      }

      setBroadcasts(response.broadcasts);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load delivery reports."
      );
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoaded(false);
      setError("");

      try {
        const response = await api<{ broadcasts?: Broadcast[] }>("/broadcasts");

        if (!Array.isArray(response?.broadcasts)) {
          throw new Error("Unexpected delivery reports response.");
        }

        if (!cancelled) setBroadcasts(response.broadcasts);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load delivery reports."
          );
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const totals = useMemo(() => {
    return broadcasts.reduce(
      (acc, broadcast) => ({
        recipients:
          acc.recipients +
          numberValue(broadcast.recipient_count ?? broadcast.total_count),
        sent: acc.sent + numberValue(broadcast.sent_count),
        delivered: acc.delivered + numberValue(broadcast.delivered_count),
        read: acc.read + numberValue(broadcast.read_count),
        failed: acc.failed + numberValue(broadcast.failed_count),
      }),
      { recipients: 0, sent: 0, delivered: 0, read: 0, failed: 0 }
    );
  }, [broadcasts]);

  if (!loaded) return <TableSkeleton columns={8} />;

  if (error) {
    return (
      <div>
        <Alert type="error">{error}</Alert>
        <button
          onClick={() => setRefreshKey((key) => key + 1)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            marginTop: 12,
            padding: "8px 12px",
            border: "1px solid var(--border)",
            borderRadius: 8,
            background: "var(--card)",
            color: "var(--foreground)",
            cursor: "pointer",
          }}
        >
          <RefreshCw size={14} />
          Retry
        </button>
      </div>
    );
  }

  const summary = [
    { label: "Recipients", value: totals.recipients },
    { label: "Sent", value: totals.sent },
    { label: "Delivered", value: totals.delivered },
    { label: "Read", value: totals.read },
    { label: "Failed", value: totals.failed },
  ];

  return (
    <div style={{ width: "100%", minWidth: 0 }}>
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 22,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              display: "grid",
              placeItems: "center",
              background: "var(--muted)",
            }}
          >
            <BarChart3 size={20} />
          </div>

          <div>
            <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>
              Delivery Reports
            </h1>
            <p style={{ fontSize: 12, opacity: 0.65, margin: "4px 0 0" }}>
              WhatsApp broadcast delivery performance
            </p>
          </div>
        </div>

        <button
          onClick={() => setRefreshKey((key) => key + 1)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            padding: "8px 12px",
            border: "1px solid var(--border)",
            borderRadius: 8,
            background: "var(--card)",
            color: "var(--foreground)",
            cursor: "pointer",
            fontSize: 13,
          }}
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {broadcasts.length === 0 ? (
        <EmptyState
          icon={<BarChart3 size={24} />}
          title="No delivery data yet"
          description="Once you send a broadcast, delivery and read updates will appear here."
        />
      ) : (
        <>
          {/* Summary cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: 12,
              marginBottom: 22,
            }}
          >
            {summary.map((item) => (
              <div
                key={item.label}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 11,
                  padding: 15,
                  background: "var(--card)",
                  minWidth: 0,
                }}
              >
                <div style={{ fontSize: 12, opacity: 0.65 }}>
                  {item.label}
                </div>
                <div
                  style={{
                    fontSize: 24,
                    fontWeight: 650,
                    marginTop: 5,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {item.value.toLocaleString()}
                </div>
              </div>
            ))}
          </div>

          {/* Broadcast table */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 11,
              overflow: "hidden",
              background: "var(--card)",
            }}
          >
            <div style={{ padding: "15px 16px", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                Broadcast performance
              </div>
              <div style={{ fontSize: 12, opacity: 0.6, marginTop: 3 }}>
                {broadcasts.length} broadcast{broadcasts.length !== 1 ? "s" : ""}
              </div>
            </div>

            <div style={{ width: "100%", overflowX: "auto" }}>
              <table className="table" style={{ minWidth: 850, width: "100%" }}>
                <thead>
                  <tr>
                    <th>Broadcast</th>
                    <th>Template</th>
                    <th>Recipients</th>
                    <th>Sent</th>
                    <th>Delivered</th>
                    <th>Read</th>
                    <th>Failed</th>
                    <th>Created</th>
                  </tr>
                </thead>

                <tbody>
                  {broadcasts.map((broadcast) => (
                    <tr key={broadcast.id}>
                      <td>#{broadcast.id}</td>
                      <td>{broadcast.template_name || "—"}</td>
                      <td>{numberValue(broadcast.recipient_count ?? broadcast.total_count)}</td>
                      <td>{numberValue(broadcast.sent_count)}</td>
                      <td>{numberValue(broadcast.delivered_count)}</td>
                      <td>{numberValue(broadcast.read_count)}</td>
                      <td>{numberValue(broadcast.failed_count)}</td>
                      <td>{formatDate(broadcast.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}


"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import {
  BarChart3,
  RefreshCw,
  Search,
  Download,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
  Clock3,
} from "lucide-react";
import { api, apiUrl } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type Summary = {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  pending: number;
  delivery_rate: number;
  read_rate: number;
};

type Campaign = Summary & {
  id: number;
  template_name?: string;
  template_language?: string;
  status?: string;
  created_at?: string | null;
};

type Recipient = {
  sn: number;
  name: string | null;
  phone: string;
  message_id: string | null;
  status: string;
  error: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
};

type CampaignDetail = {
  id: number;
  template_name?: string;
  template_language?: string;
  status?: string;
  created_at?: string | null;
};

type DetailResponse = {
  campaign: CampaignDetail;
  summary: Summary;
  recipients: Recipient[];
  total: number;
};

type ClientsResponse = {
  clients?: {
    client_id: string;
    name: string;
    portal_slug: string;
  }[];
};

const PAGE_SIZE = 20;
const RECIPIENT_PAGE_SIZE = 50;

const numberValue = (value?: number | null) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatNumber = (value?: number | null) =>
  numberValue(value).toLocaleString();

const formatDate = (value?: string | null) => {
  if (!value) return "—";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
};

const formatRate = (value?: number | null) => {
  const rate = numberValue(value);
  return `${rate.toFixed(1)}%`;
};

function StatusPill({ status }: { status?: string | null }) {
  const normalized = (status || "unknown").toLowerCase();

  const styles: Record<string, CSSProperties> = {
    read: {
      color: "#8b5cf6",
      background: "rgba(139,92,246,.10)",
      borderColor: "rgba(139,92,246,.25)",
    },
    delivered: {
      color: "#16a34a",
      background: "rgba(22,163,74,.09)",
      borderColor: "rgba(22,163,74,.23)",
    },
    sent: {
      color: "#2563eb",
      background: "rgba(37,99,235,.09)",
      borderColor: "rgba(37,99,235,.23)",
    },
    failed: {
      color: "#dc2626",
      background: "rgba(220,38,38,.09)",
      borderColor: "rgba(220,38,38,.23)",
    },
    pending: {
      color: "#b7791f",
      background: "rgba(183,121,31,.09)",
      borderColor: "rgba(183,121,31,.23)",
    },
    queued: {
      color: "#b7791f",
      background: "rgba(183,121,31,.09)",
      borderColor: "rgba(183,121,31,.23)",
    },
    sending: {
      color: "#2563eb",
      background: "rgba(37,99,235,.09)",
      borderColor: "rgba(37,99,235,.23)",
    },
    completed: {
      color: "#16a34a",
      background: "rgba(22,163,74,.09)",
      borderColor: "rgba(22,163,74,.23)",
    },
    partial: {
      color: "#b7791f",
      background: "rgba(183,121,31,.09)",
      borderColor: "rgba(183,121,31,.23)",
    },
  };

  const style = styles[normalized] || {
    color: "var(--muted-foreground, #64748b)",
    background: "var(--muted, #f1f5f9)",
    borderColor: "var(--border, #e2e8f0)",
  };

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "4px 9px",
        borderRadius: 999,
        border: "1px solid",
        fontSize: 11,
        fontWeight: 600,
        lineHeight: 1.3,
        textTransform: "capitalize",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {normalized}
    </span>
  );
}

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  border: "1px solid var(--border, #e2e8f0)",
  borderRadius: 8,
  background: "var(--card, white)",
  color: "var(--foreground, inherit)",
  fontSize: 13,
  outline: "none",
};

const buttonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 7,
  padding: "9px 12px",
  border: "1px solid var(--border, #e2e8f0)",
  borderRadius: 8,
  background: "var(--card, white)",
  color: "var(--foreground, inherit)",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 500,
  whiteSpace: "nowrap",
};

const cardStyle: CSSProperties = {
  border: "1px solid var(--border, #e2e8f0)",
  borderRadius: 11,
  background: "var(--card, white)",
  minWidth: 0,
};

function MetricCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: string;
}) {
  return (
    <div
      style={{
        ...cardStyle,
        padding: "17px 18px",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {accent && (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 3,
            background: accent,
          }}
        />
      )}
      <div
        style={{
          fontSize: 12,
          color: "var(--muted-foreground, #64748b)",
          fontWeight: 500,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 25,
          fontWeight: 700,
          letterSpacing: "-.5px",
          marginTop: 8,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {value}
      </div>
      {hint && (
        <div
          style={{
            fontSize: 11,
            color: "var(--muted-foreground, #64748b)",
            marginTop: 5,
          }}
        >
          {hint}
        </div>
      )}
    </div>
  );
}

function Pagination({
  page,
  total,
  pageSize,
  onChange,
}: {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        padding: "13px 16px",
        borderTop: "1px solid var(--border, #e2e8f0)",
      }}
    >
      <span
        style={{
          fontSize: 12,
          color: "var(--muted-foreground, #64748b)",
        }}
      >
        Showing {start}–{end} of {formatNumber(total)}
      </span>

      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          style={{
            ...buttonStyle,
            padding: 8,
            opacity: page <= 1 ? 0.45 : 1,
            cursor: page <= 1 ? "not-allowed" : "pointer",
          }}
        >
          <ChevronLeft size={15} />
          Previous
        </button>

        <span style={{ fontSize: 12, padding: "0 5px" }}>
          {page} / {pages}
        </span>

        <button
          type="button"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
          style={{
            ...buttonStyle,
            padding: 8,
            opacity: page >= pages ? 0.45 : 1,
            cursor: page >= pages ? "not-allowed" : "pointer",
          }}
        >
          Next
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

export default function DeliveryReportsPage() {
  const [adminClients, setAdminClients] = useState<
    { client_id: string; agent_name: string }[]
  >([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [selectedAdminClient, setSelectedAdminClient] = useState("");

  const [overview, setOverview] = useState<Summary | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [rSearch, setRSearch] = useState("");
  const [rStatus, setRStatus] = useState("");
  const [rPage, setRPage] = useState(1);

  const clientSuffix =
    isSuperAdmin && selectedAdminClient
      ? `client_id=${encodeURIComponent(selectedAdminClient)}`
      : "";

  const withClient = useCallback(
    (base: string, extra = "") => {
      const parts = [clientSuffix, extra].filter(Boolean);
      return parts.length ? `${base}?${parts.join("&")}` : base;
    },
    [clientSuffix]
  );

  // This is a UI capability check only. Backend authorization remains mandatory.
  useEffect(() => {
    let cancelled = false;

    async function detectAdmin() {
      try {
        const response = await fetch("/lyra-api/clients", {
          credentials: "include",
        });

        if (!response.ok) throw new Error("Not an admin");

        const result = await api<ClientsResponse>("/broadcasts/clients");

        if (cancelled) return;

        const list = (result.clients || []).map((client) => ({
          client_id: client.portal_slug || client.client_id,
          agent_name:
            client.name || client.portal_slug || client.client_id,
        }));

        if (list.length > 0) {
          setAdminClients(list);
          setIsSuperAdmin(true);
        }
      } catch {
        if (!cancelled) {
          setAdminClients([]);
          setIsSuperAdmin(false);
        }
      }
    }

    detectAdmin();

    return () => {
      cancelled = true;
    };
  }, []);

  // Campaign overview and history.
  useEffect(() => {
    let cancelled = false;

    async function loadAll() {
      setError("");

      try {
        const [overviewResponse, historyResponse] = await Promise.all([
          api<Summary>(
            withClient("/broadcasts/reports/overview")
          ),
          api<{ campaigns: Campaign[]; total: number }>(
            withClient(
              "/broadcasts/reports/history",
              `search=${encodeURIComponent(search)}&page=${page}&limit=${PAGE_SIZE}`
            )
          ),
        ]);

        if (cancelled) return;

        setOverview(overviewResponse);
        setCampaigns(historyResponse.campaigns || []);
        setTotal(numberValue(historyResponse.total));
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load delivery reports."
          );
        }
      } finally {
        if (!cancelled) {
          setInitialLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadAll();

    return () => {
      cancelled = true;
    };
  }, [withClient, search, page, refreshKey]);

  // Recipient-level campaign report.
  useEffect(() => {
    if (selected === null) {
      setDetail(null);
      setDetailError("");
      return;
    }

    let cancelled = false;

    async function loadDetail() {
      setDetailLoading(true);
      setDetailError("");

      try {
        const response = await api<DetailResponse>(
          withClient(
            `/broadcasts/reports/${selected}`,
            `search=${encodeURIComponent(rSearch)}&status=${encodeURIComponent(rStatus)}&page=${rPage}&limit=${RECIPIENT_PAGE_SIZE}`
          )
        );

        if (!cancelled) {
          setDetail(response);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setDetailError(
            err instanceof Error
              ? err.message
              : "Could not load campaign report."
          );
        }
      } finally {
        if (!cancelled) {
          setDetailLoading(false);
        }
      }
    }

    loadDetail();

    return () => {
      cancelled = true;
    };
  }, [selected, withClient, rSearch, rStatus, rPage, refreshKey]);

  const refresh = () => {
    setRefreshing(true);
    setRefreshKey((key) => key + 1);
  };

  const openReport = (id: number) => {
    setSelected(id);
    setDetail(null);
    setDetailError("");
    setRPage(1);
    setRSearch("");
    setRStatus("");
  };

  const closeReport = () => {
    setSelected(null);
    setDetail(null);
    setDetailError("");
  };

  const exportCsv = () => {
    if (selected === null) return;

    const extra = `search=${encodeURIComponent(rSearch)}&status=${encodeURIComponent(rStatus)}`;
    const url = apiUrl(
      withClient(`/broadcasts/reports/${selected}/export`, extra)
    );

    window.open(url, "_blank", "noopener,noreferrer");
  };

  const summaryCards = useMemo(() => {
    if (!overview) return [];

    return [
      {
        label: "Total Recipients",
        value: formatNumber(overview.total),
        hint: "Campaign recipients",
      },
      {
        label: "Sent",
        value: formatNumber(overview.sent),
        hint: "Accepted by Meta",
        accent: "#3b82f6",
      },
      {
        label: "Delivered",
        value: formatNumber(overview.delivered),
        hint: "Confirmed delivery",
        accent: "#16a34a",
      },
      {
        label: "Read",
        value: formatNumber(overview.read),
        hint: "Read receipts",
        accent: "#8b5cf6",
      },
      {
        label: "Failed",
        value: formatNumber(overview.failed),
        hint: "Failed messages",
        accent: "#dc2626",
      },
      {
        label: "Pending",
        value: formatNumber(overview.pending),
        hint: "Awaiting outcome",
        accent: "#d97706",
      },
      {
        label: "Delivery Rate",
        value: formatRate(overview.delivery_rate),
        hint: "Delivered / Sent",
      },
      {
        label: "Read Rate",
        value: formatRate(overview.read_rate),
        hint: "Read / Delivered",
      },
    ];
  }, [overview]);

  if (initialLoading) {
    return (
      <div style={{ padding: "30px 24px" }}>
        <TableSkeleton columns={8} />
      </div>
    );
  }

  return (
    <div
      style={{
        width: "100%",
        minWidth: 0,
        boxSizing: "border-box",
        padding: "32px 26px 40px",
      }}
    >
      {/* Page heading */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          marginBottom: 26,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 11,
              display: "grid",
              placeItems: "center",
              background: "var(--muted, #f1f5f9)",
              border: "1px solid var(--border, #e2e8f0)",
            }}
          >
            <BarChart3 size={21} />
          </div>

          <div>
            <h1
              style={{
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: "-.4px",
                margin: 0,
              }}
            >
              Delivery Reports
            </h1>
            <p
              style={{
                fontSize: 13,
                color: "var(--muted-foreground, #64748b)",
                margin: "5px 0 0",
              }}
            >
              Monitor campaign performance and recipient delivery status.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          style={{
            ...buttonStyle,
            opacity: refreshing ? 0.65 : 1,
            cursor: refreshing ? "wait" : "pointer",
          }}
        >
          <RefreshCw
            size={14}
            style={{
              animation: refreshing ? "spin 1s linear infinite" : "none",
            }}
          />
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div style={{ marginBottom: 18 }}>
          <Alert type="error">{error}</Alert>
        </div>
      )}

      {/* Filters */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 22,
        }}
      >
        {isSuperAdmin && (
          <select
            value={selectedAdminClient}
            onChange={(event) => {
              setSelectedAdminClient(event.target.value);
              setPage(1);
              closeReport();
            }}
            style={{ ...inputStyle, width: "auto", minWidth: 210 }}
          >
            <option value="">All clients</option>
            {adminClients.map((client) => (
              <option key={client.client_id} value={client.client_id}>
                {client.agent_name}
              </option>
            ))}
          </select>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flex: 1,
            minWidth: 220,
            maxWidth: 440,
            padding: "0 11px",
            border: "1px solid var(--border, #e2e8f0)",
            borderRadius: 8,
            background: "var(--card, white)",
          }}
        >
          <Search size={15} color="var(--muted-foreground, #64748b)" />
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Search template or campaign ID..."
            style={{
              ...inputStyle,
              border: 0,
              padding: "10px 0",
              background: "transparent",
              minWidth: 0,
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setPage(1);
              }}
              aria-label="Clear search"
              style={{
                border: 0,
                background: "transparent",
                color: "var(--muted-foreground, #64748b)",
                cursor: "pointer",
                padding: 3,
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Overview metrics */}
      {overview && (
        <section style={{ marginBottom: 26 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              marginBottom: 13,
            }}
          >
            <h2 style={{ fontSize: 15, fontWeight: 650, margin: 0 }}>
              Performance overview
            </h2>
            <span
              style={{
                fontSize: 11,
                color: "var(--muted-foreground, #64748b)",
              }}
            >
              Across visible tenant scope
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
              gap: 12,
            }}
          >
            {summaryCards.map((metric) => (
              <MetricCard
                key={metric.label}
                label={metric.label}
                value={metric.value}
                hint={metric.hint}
                accent={metric.accent}
              />
            ))}
          </div>

          <p
            style={{
              fontSize: 11,
              color: "var(--muted-foreground, #64748b)",
              margin: "10px 2px 0",
            }}
          >
            Sent, delivered and read are overlapping lifecycle stages. They
            should not be added together.
          </p>
        </section>
      )}

      {/* Campaign history */}
      <section style={{ ...cardStyle, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            padding: "17px 19px",
            borderBottom: "1px solid var(--border, #e2e8f0)",
          }}
        >
          <div>
            <h2 style={{ fontSize: 15, fontWeight: 650, margin: 0 }}>
              Campaign history
            </h2>
            <p
              style={{
                fontSize: 12,
                color: "var(--muted-foreground, #64748b)",
                margin: "4px 0 0",
              }}
            >
              {formatNumber(total)} campaigns
            </p>
          </div>

          <span
            style={{
              fontSize: 11,
              color: "var(--muted-foreground, #64748b)",
            }}
          >
            Select a campaign to inspect recipients
          </span>
        </div>

        {campaigns.length === 0 ? (
          <div style={{ padding: 30 }}>
            <EmptyState
              icon={<BarChart3 size={24} />}
              title="No campaigns found"
              description="Your campaign delivery reports will appear here after broadcasts are created."
            />
          </div>
        ) : (
          <div style={{ width: "100%", overflowX: "auto" }}>
            <table
              className="table"
              style={{ minWidth: 1050, width: "100%" }}
            >
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Created</th>
                  <th>Total</th>
                  <th>Sent</th>
                  <th>Delivered</th>
                  <th>Read</th>
                  <th>Failed</th>
                  <th>Pending</th>
                  <th>Status</th>
                  <th>Report</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr key={campaign.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {campaign.template_name || "Untitled campaign"}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--muted-foreground, #64748b)",
                          marginTop: 3,
                        }}
                      >
                        #{campaign.id}
                        {campaign.template_language
                          ? ` · ${campaign.template_language}`
                          : ""}
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                      {formatDate(campaign.created_at)}
                    </td>
                    <td>{formatNumber(campaign.total)}</td>
                    <td>{formatNumber(campaign.sent)}</td>
                    <td>{formatNumber(campaign.delivered)}</td>
                    <td>{formatNumber(campaign.read)}</td>
                    <td>{formatNumber(campaign.failed)}</td>
                    <td>{formatNumber(campaign.pending)}</td>
                    <td>
                      <StatusPill status={campaign.status} />
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => openReport(campaign.id)}
                        style={{
                          ...buttonStyle,
                          padding: "7px 10px",
                          borderColor: "var(--primary, #64748b)",
                        }}
                      >
                        <Eye size={14} />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <Pagination
            page={page}
            total={total}
            pageSize={PAGE_SIZE}
            onChange={setPage}
          />
        )}
      </section>

      {/* Selected campaign details */}
      {selected !== null && (
        <section
          style={{
            ...cardStyle,
            marginTop: 25,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 12,
              flexWrap: "wrap",
              padding: "18px 20px",
              borderBottom: "1px solid var(--border, #e2e8f0)",
            }}
          >
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <h2 style={{ fontSize: 16, fontWeight: 650, margin: 0 }}>
                  Campaign #{selected}
                </h2>
                {detail?.campaign.status && (
                  <StatusPill status={detail.campaign.status} />
                )}
              </div>
              <p
                style={{
                  fontSize: 12,
                  color: "var(--muted-foreground, #64748b)",
                  margin: "5px 0 0",
                }}
              >
                {detail?.campaign.template_name || "Recipient delivery report"}
                {detail?.campaign.template_language
                  ? ` · ${detail.campaign.template_language}`
                  : ""}
              </p>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={exportCsv}
                style={buttonStyle}
              >
                <Download size={14} />
                Export CSV
              </button>
              <button
                type="button"
                onClick={closeReport}
                aria-label="Close campaign report"
                style={{ ...buttonStyle, padding: 8 }}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {detailError && (
            <div style={{ padding: 16 }}>
              <Alert type="error">{detailError}</Alert>
            </div>
          )}

          {detailLoading && !detail ? (
            <div style={{ padding: 20 }}>
              <TableSkeleton columns={7} />
            </div>
          ) : detail ? (
            <>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(115px, 1fr))",
                  gap: 10,
                  padding: 16,
                  borderBottom: "1px solid var(--border, #e2e8f0)",
                }}
              >
                {[
                  ["Total", detail.summary.total],
                  ["Sent", detail.summary.sent],
                  ["Delivered", detail.summary.delivered],
                  ["Read", detail.summary.read],
                  ["Failed", detail.summary.failed],
                  ["Pending", detail.summary.pending],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    style={{
                      padding: 11,
                      borderRadius: 8,
                      background: "var(--muted, #f8fafc)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--muted-foreground, #64748b)",
                      }}
                    >
                      {label}
                    </div>
                    <div
                      style={{
                        fontSize: 18,
                        fontWeight: 650,
                        marginTop: 4,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatNumber(Number(value))}
                    </div>
                  </div>
                ))}
              </div>

              <div
                style={{
                  display: "flex",
                  gap: 9,
                  flexWrap: "wrap",
                  alignItems: "center",
                  padding: "14px 16px",
                  borderBottom: "1px solid var(--border, #e2e8f0)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    flex: 1,
                    minWidth: 190,
                    padding: "0 10px",
                    border: "1px solid var(--border, #e2e8f0)",
                    borderRadius: 8,
                  }}
                >
                  <Search size={14} color="var(--muted-foreground, #64748b)" />
                  <input
                    value={rSearch}
                    onChange={(event) => {
                      setRSearch(event.target.value);
                      setRPage(1);
                    }}
                    placeholder="Search name or phone..."
                    style={{
                      ...inputStyle,
                      border: 0,
                      padding: "9px 0",
                      background: "transparent",
                    }}
                  />
                </div>

                <select
                  style={{ ...inputStyle, width: "auto", minWidth: 150 }}
                  value={rStatus}
                  onChange={(event) => {
                    setRStatus(event.target.value);
                    setRPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  <option value="pending">Pending</option>
                  <option value="sent">Sent</option>
                  <option value="delivered">Delivered</option>
                  <option value="read">Read</option>
                  <option value="failed">Failed</option>
                </select>
              </div>

              {detailLoading && (
                <div
                  style={{
                    padding: "8px 16px",
                    fontSize: 11,
                    color: "var(--muted-foreground, #64748b)",
                  }}
                >
                  Updating recipient results...
                </div>
              )}

              <div style={{ width: "100%", overflowX: "auto" }}>
                <table
                  className="table"
                  style={{ minWidth: 1100, width: "100%" }}
                >
                  <thead>
                    <tr>
                      <th>S.N.</th>
                      <th>Recipient</th>
                      <th>Phone</th>
                      <th>Message ID</th>
                      <th>Status</th>
                      <th>Failure reason</th>
                      <th>Sent</th>
                      <th>Delivered</th>
                      <th>Read</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.recipients.map((recipient) => (
                      <tr key={`${recipient.sn}-${recipient.message_id || ""}`}>
                        <td>{recipient.sn}</td>
                        <td style={{ fontWeight: 500 }}>
                          {recipient.name || "—"}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {recipient.phone}
                        </td>
                        <td
                          title={recipient.message_id || ""}
                          style={{
                            fontFamily: "monospace",
                            fontSize: 11,
                            maxWidth: 180,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {recipient.message_id || "—"}
                        </td>
                        <td>
                          <StatusPill status={recipient.status} />
                        </td>
                        <td
                          title={recipient.error || ""}
                          style={{
                            maxWidth: 220,
                            color: recipient.error
                              ? "#dc2626"
                              : "var(--muted-foreground, #64748b)",
                            fontSize: 12,
                          }}
                        >
                          {recipient.error || "—"}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                          {formatDate(recipient.sent_at)}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                          {formatDate(recipient.delivered_at)}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                          {formatDate(recipient.read_at)}
                        </td>
                      </tr>
                    ))}

                    {detail.recipients.length === 0 && (
                      <tr>
                        <td
                          colSpan={9}
                          style={{
                            padding: 25,
                            textAlign: "center",
                            color: "var(--muted-foreground, #64748b)",
                          }}
                        >
                          <Clock3
                            size={20}
                            style={{ display: "block", margin: "0 auto 8px" }}
                          />
                          No recipients match these filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <Pagination
                page={rPage}
                total={detail.total}
                pageSize={RECIPIENT_PAGE_SIZE}
                onChange={setRPage}
              />
            </>
          ) : (
            <div style={{ padding: 20 }}>
              <p style={{ fontSize: 13, opacity: 0.7 }}>
                Select a campaign to view its recipient report.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

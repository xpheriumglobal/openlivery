
"use client";

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  FileText,
  RefreshCw,
  Search,
  Eye,
  X,
  CheckCircle2,
  Clock3,
  AlertCircle,
  MessageSquare,
  Image as ImageIcon,
  Video,
  File,
  ShieldCheck,
  Layers,
} from "lucide-react";

import { api } from "@/lib/api";
import { Alert, EmptyState, Modal } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

// --------------------------------------------------
// TYPES
// --------------------------------------------------

type Client = {
  id: string;
  name: string;
  portal_slug?: string;
};

type TemplateHeader = {
  format: string;
  text?: string;
  parameters?: string[];
};

type TemplateButton = {
  type: string;
  text?: string;
  url?: string;
  phone_number?: string;
  example?: string;
  dynamic?: boolean;
};

type Template = {
  id?: string | null;
  name: string;
  language: string;
  category: string;
  previous_category?: string | null;
  status: string;
  parameter_format?: string;
  header?: TemplateHeader | null;
  body: string;
  footer?: string;
  buttons?: TemplateButton[];
  parameters?: string[];
  variables?: number;
  rejected_reason?: string | null;
};

type ClientResponse = Client[] | { clients?: Client[] };
type TemplateResponse = Template[] | { templates?: Template[] };

type StatusFilter =
  | "ALL"
  | "APPROVED"
  | "PENDING"
  | "REJECTED"
  | "PAUSED";

type CategoryFilter =
  | "ALL"
  | "MARKETING"
  | "UTILITY"
  | "AUTHENTICATION";

// --------------------------------------------------
// CONSTANTS
// --------------------------------------------------

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "ALL", label: "All statuses" },
  { value: "APPROVED", label: "Approved" },
  { value: "PENDING", label: "Pending" },
  { value: "REJECTED", label: "Rejected" },
  { value: "PAUSED", label: "Paused" },
];

const CATEGORY_OPTIONS: { value: CategoryFilter; label: string }[] = [
  { value: "ALL", label: "All categories" },
  { value: "MARKETING", label: "Marketing" },
  { value: "UTILITY", label: "Utility" },
  { value: "AUTHENTICATION", label: "Authentication" },
];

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

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function getList<T>(
  response: T[] | { clients?: T[]; templates?: T[] },
  key: "clients" | "templates"
): T[] {
  if (Array.isArray(response)) return response;

  const list = response?.[key];

  if (!Array.isArray(list)) {
    throw new Error(`Invalid ${key} response from server.`);
  }

  return list;
}

function normalizeStatus(status?: string | null) {
  return (status || "UNKNOWN").trim().toUpperCase() || "UNKNOWN";
}

function normalizeCategory(category?: string | null) {
  return (category || "").trim().toUpperCase();
}

function templateKeyOf(template: Template) {
  return `${template.name}::${template.language}`;
}

function variableCountOf(template: Template) {
  if (typeof template.variables === "number") {
    return template.variables;
  }

  return template.parameters?.length ?? 0;
}

function headerLabel(header?: TemplateHeader | null) {
  if (!header) return "—";

  const format = (header.format || "").toUpperCase();

  if (!format || format === "NONE") return "—";
  if (format === "TEXT") return "Text";
  if (format === "IMAGE") return "Image";
  if (format === "VIDEO") return "Video";
  if (format === "DOCUMENT") return "Document";
  if (format === "LOCATION") return "Location";

  return format;
}

function categoryLabel(category?: string | null) {
  const normalized = normalizeCategory(category);

  if (!normalized) return "Unknown";

  return normalized.charAt(0) + normalized.slice(1).toLowerCase();
}

function categoryColor(category?: string | null) {
  switch (normalizeCategory(category)) {
    case "MARKETING":
      return {
        color: "#b7791f",
        background: "rgba(217,153,27,.10)",
        borderColor: "rgba(217,153,27,.24)",
      };

    case "UTILITY":
      return {
        color: "#2563eb",
        background: "rgba(37,99,235,.09)",
        borderColor: "rgba(37,99,235,.22)",
      };

    case "AUTHENTICATION":
      return {
        color: "#7c3aed",
        background: "rgba(124,58,237,.09)",
        borderColor: "rgba(124,58,237,.22)",
      };

    default:
      return {
        color: "var(--muted-foreground, #64748b)",
        background: "var(--muted, #f1f5f9)",
        borderColor: "var(--border, #e2e8f0)",
      };
  }
}

// --------------------------------------------------
// STATUS PILL
// --------------------------------------------------

function StatusPill({
  status,
}: {
  status?: string | null;
}) {
  const normalized = normalizeStatus(status);

  const styles: Record<string, CSSProperties> = {
    approved: {
      color: "#16a34a",
      background: "rgba(22,163,74,.09)",
      borderColor: "rgba(22,163,74,.23)",
    },
    pending: {
      color: "#b7791f",
      background: "rgba(183,121,31,.09)",
      borderColor: "rgba(183,121,31,.23)",
    },
    rejected: {
      color: "#dc2626",
      background: "rgba(220,38,38,.09)",
      borderColor: "rgba(220,38,38,.23)",
    },
    paused: {
      color: "#64748b",
      background: "rgba(100,116,139,.09)",
      borderColor: "rgba(100,116,139,.23)",
    },
  };

  const style = styles[normalized.toLowerCase()] || {
    color: "var(--muted-foreground, #64748b)",
    background: "var(--muted, #f1f5f9)",
    borderColor: "var(--border, #e2e8f0)",
  };

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "4px 9px",
        borderRadius: 999,
        border: "1px solid",
        fontSize: 11,
        fontWeight: 650,
        lineHeight: 1.3,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {normalized === "APPROVED" && <CheckCircle2 size={11} />}
      {normalized === "PENDING" && <Clock3 size={11} />}
      {normalized === "REJECTED" && <AlertCircle size={11} />}
      {normalized}
    </span>
  );
}

// --------------------------------------------------
// CATEGORY PILL
// --------------------------------------------------

function CategoryPill({
  category,
}: {
  category?: string | null;
}) {
  const style = categoryColor(category);

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "4px 9px",
        border: "1px solid",
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {categoryLabel(category)}
    </span>
  );
}

// --------------------------------------------------
// METRIC CARD
// --------------------------------------------------

function MetricCard({
  label,
  value,
  hint,
  accent,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: string;
  icon?: ReactNode;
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
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
        <span
          style={{
            fontSize: 12,
            color: "var(--muted-foreground, #64748b)",
            fontWeight: 500,
          }}
        >
          {label}
        </span>

        {icon && (
          <span
            style={{
              display: "grid",
              placeItems: "center",
              color: accent || "var(--muted-foreground, #64748b)",
              opacity: 0.8,
            }}
          >
            {icon}
          </span>
        )}
      </div>

      <div
        style={{
          fontSize: 25,
          fontWeight: 700,
          letterSpacing: "-.5px",
          marginTop: 9,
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

// --------------------------------------------------
// VARIABLE HIGHLIGHTING
// --------------------------------------------------

function renderWithVariables(text: string) {
  const parts = String(text || "").split(/(\{\{[^}]+\}\})/g);

  return parts.map((part, index) =>
    /^\{\{[^}]+\}\}$/.test(part) ? (
      <span
        key={index}
        style={{
          display: "inline-block",
          background: "#fef3c7",
          color: "#92400e",
          border: "1px solid #fcd34d",
          borderRadius: 5,
          padding: "0 5px",
          fontWeight: 650,
          whiteSpace: "nowrap",
        }}
      >
        {part}
      </span>
    ) : (
      <span key={index}>{part}</span>
    )
  );
}

// --------------------------------------------------
// TEMPLATE HEADER ICON
// --------------------------------------------------

function HeaderIcon({
  format,
}: {
  format?: string | null;
}) {
  const normalized = (format || "").toUpperCase();

  if (normalized === "IMAGE") return <ImageIcon size={14} />;
  if (normalized === "VIDEO") return <Video size={14} />;
  if (normalized === "DOCUMENT") return <File size={14} />;

  return <FileText size={14} />;
}

// --------------------------------------------------
// MAIN PAGE
// --------------------------------------------------

export default function TemplatesPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [clientId, setClientId] = useState("");
  const [templates, setTemplates] = useState<Template[]>([]);

  const [clientsLoading, setClientsLoading] = useState(true);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [clientsError, setClientsError] = useState("");
  const [templatesError, setTemplatesError] = useState("");

  const [clientsRetry, setClientsRetry] = useState(0);
  const [templatesRetry, setTemplatesRetry] = useState(0);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<StatusFilter>("ALL");
  const [categoryFilter, setCategoryFilter] =
    useState<CategoryFilter>("ALL");

  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // ------------------------------------------------
  // LOAD CLIENTS
  // ------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    async function loadClients() {
      setClientsLoading(true);
      setClientsError("");

      try {
        const response = await api<ClientResponse>("/clients");
        const list = getList(response, "clients");

        if (cancelled) return;

        setClients(list);

        setClientId((current) =>
          list.some((client) => client.id === current)
            ? current
            : list[0]?.id || ""
        );
      } catch (err: unknown) {
        if (cancelled) return;

        setClientsError(
          err instanceof Error
            ? err.message
            : "Could not load clients."
        );
      } finally {
        if (!cancelled) setClientsLoading(false);
      }
    }

    loadClients();

    return () => {
      cancelled = true;
    };
  }, [clientsRetry]);

  // ------------------------------------------------
  // LOAD TEMPLATES
  // ------------------------------------------------

  useEffect(() => {
    if (!clientId) {
      setTemplates([]);
      setTemplatesLoading(false);
      setRefreshing(false);
      return;
    }

    let cancelled = false;

    async function loadTemplates() {
      setTemplatesError("");
      setTemplatesLoading(true);

      try {
        const response = await api<TemplateResponse>(
          `/clients/${encodeURIComponent(clientId)}/templates`
        );

        const list = getList(response, "templates");

        if (!cancelled) {
          setTemplates(list);
        }
      } catch (err: unknown) {
        if (cancelled) return;

        setTemplatesError(
          err instanceof Error
            ? err.message
            : "Could not load templates. Check the Cloud connection."
        );
      } finally {
        if (!cancelled) {
          setTemplatesLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadTemplates();

    return () => {
      cancelled = true;
    };
  }, [clientId, templatesRetry]);

  // ------------------------------------------------
  // FILTER TEMPLATES
  // ------------------------------------------------

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return templates.filter((template) => {
      if (
        query &&
        !template.name.toLowerCase().includes(query)
      ) {
        return false;
      }

      if (
        statusFilter !== "ALL" &&
        normalizeStatus(template.status) !== statusFilter
      ) {
        return false;
      }

      if (
        categoryFilter !== "ALL" &&
        normalizeCategory(template.category) !== categoryFilter
      ) {
        return false;
      }

      return true;
    });
  }, [templates, search, statusFilter, categoryFilter]);

  // ------------------------------------------------
  // METRICS
  // ------------------------------------------------

  const metrics = useMemo(() => {
    const count = (status: string) =>
      templates.filter(
        (template) =>
          normalizeStatus(template.status) === status
      ).length;

    return {
      total: templates.length,
      approved: count("APPROVED"),
      pending: count("PENDING"),
      rejected: count("REJECTED"),
      paused: count("PAUSED"),
    };
  }, [templates]);

  const summaryCards = useMemo(
    () => [
      {
        label: "Total Templates",
        value: String(metrics.total),
        hint: "Synchronized templates",
        icon: <Layers size={17} />,
      },
      {
        label: "Approved",
        value: String(metrics.approved),
        hint: "Ready for broadcasts",
        accent: "#16a34a",
        icon: <CheckCircle2 size={17} />,
      },
      {
        label: "Pending",
        value: String(metrics.pending),
        hint: "Awaiting Meta review",
        accent: "#d97706",
        icon: <Clock3 size={17} />,
      },
      {
        label: "Rejected",
        value: String(metrics.rejected),
        hint: "Require attention",
        accent: "#dc2626",
        icon: <AlertCircle size={17} />,
      },
      {
        label: "Paused",
        value: String(metrics.paused),
        hint: "Currently unavailable",
        accent: "#64748b",
        icon: <ShieldCheck size={17} />,
      },
    ],
    [metrics]
  );

  const selected = selectedKey
    ? templates.find(
        (template) => templateKeyOf(template) === selectedKey
      ) ?? null
    : null;

  // ------------------------------------------------
  // HANDLERS
  // ------------------------------------------------

  function handleClientChange(value: string) {
    setTemplates([]);
    setTemplatesError("");
    setSearch("");
    setStatusFilter("ALL");
    setCategoryFilter("ALL");
    setSelectedKey(null);
    setClientId(value);
  }

  function handleRefresh() {
    if (!clientId || templatesLoading) return;

    setRefreshing(true);
    setSelectedKey(null);
    setTemplatesRetry((value) => value + 1);
  }

  // ------------------------------------------------
  // LOADING
  // ------------------------------------------------

  if (clientsLoading) {
    return (
      <div style={{ padding: "32px 26px" }}>
        <TableSkeleton columns={5} />
      </div>
    );
  }

  // ------------------------------------------------
  // CLIENT ERROR
  // ------------------------------------------------

  if (clientsError) {
    return (
      <div style={{ padding: "32px 26px" }}>
        <Alert type="error">{clientsError}</Alert>

        <button
          type="button"
          onClick={() => setClientsRetry((value) => value + 1)}
          style={{ ...buttonStyle, marginTop: 14 }}
        >
          <RefreshCw size={14} />
          Retry
        </button>
      </div>
    );
  }

  // ------------------------------------------------
  // PAGE
  // ------------------------------------------------

  return (
    <div
      style={{
        width: "100%",
        minWidth: 0,
        boxSizing: "border-box",
        padding: "32px 26px 40px",
      }}
    >
      {/* PAGE HEADER */}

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
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 13,
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              flexShrink: 0,
              borderRadius: 11,
              display: "grid",
              placeItems: "center",
              background: "var(--muted, #f1f5f9)",
              border: "1px solid var(--border, #e2e8f0)",
            }}
          >
            <FileText size={21} />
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
              WhatsApp Templates
            </h1>

            <p
              style={{
                fontSize: 13,
                color: "var(--muted-foreground, #64748b)",
                margin: "5px 0 0",
              }}
            >
              Manage and inspect message templates synchronized with Meta.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={!clientId || templatesLoading}
          style={{
            ...buttonStyle,
            opacity: !clientId || templatesLoading ? 0.6 : 1,
            cursor: !clientId || templatesLoading ? "not-allowed" : "pointer",
          }}
        >
          <RefreshCw
            size={14}
            style={{
              animation: refreshing
                ? "spin 1s linear infinite"
                : "none",
            }}
          />
          {refreshing || templatesLoading ? "Syncing..." : "Refresh / Sync"}
        </button>
      </div>

      {/* NO CLIENTS */}

      {clients.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="No clients yet"
          description="Add a client and connect WhatsApp Cloud API to view its templates."
        />
      ) : (
        <>
          {/* FILTERS */}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 22,
            }}
          >
            <div style={{ minWidth: 200 }}>
              <label
                htmlFor="campaign-client"
                style={{
                  display: "block",
                  marginBottom: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--muted-foreground, #64748b)",
                }}
              >
                CLIENT
              </label>

              <select
                id="campaign-client"
                value={clientId}
                onChange={(event) =>
                  handleClientChange(event.target.value)
                }
                style={{
                  ...inputStyle,
                  width: "100%",
                  minWidth: 200,
                }}
              >
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                flex: 1,
                minWidth: 220,
                maxWidth: 440,
              }}
            >
              <label
                htmlFor="template-search"
                style={{
                  display: "block",
                  marginBottom: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--muted-foreground, #64748b)",
                }}
              >
                SEARCH TEMPLATES
              </label>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "0 11px",
                  border: "1px solid var(--border, #e2e8f0)",
                  borderRadius: 8,
                  background: "var(--card, white)",
                }}
              >
                <Search
                  size={15}
                  color="var(--muted-foreground, #64748b)"
                />

                <input
                  id="template-search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by template name..."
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
                    onClick={() => setSearch("")}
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

            <div>
              <label
                htmlFor="template-status"
                style={{
                  display: "block",
                  marginBottom: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--muted-foreground, #64748b)",
                }}
              >
                STATUS
              </label>

              <select
                id="template-status"
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as StatusFilter)
                }
                style={{
                  ...inputStyle,
                  width: "auto",
                  minWidth: 145,
                }}
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="template-category"
                style={{
                  display: "block",
                  marginBottom: 6,
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--muted-foreground, #64748b)",
                }}
              >
                CATEGORY
              </label>

              <select
                id="template-category"
                value={categoryFilter}
                onChange={(event) =>
                  setCategoryFilter(event.target.value as CategoryFilter)
                }
                style={{
                  ...inputStyle,
                  width: "auto",
                  minWidth: 155,
                }}
              >
                {CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* ERROR */}

          {templatesError && (
            <div style={{ marginBottom: 18 }}>
              <Alert type="error">{templatesError}</Alert>

              <button
                type="button"
                onClick={() => setTemplatesRetry((value) => value + 1)}
                style={{ ...buttonStyle, marginTop: 12 }}
              >
                <RefreshCw size={14} />
                Retry loading templates
              </button>
            </div>
          )}

          {/* METRICS */}

          {templatesError === "" && (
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
                <h2
                  style={{
                    fontSize: 15,
                    fontWeight: 650,
                    margin: 0,
                  }}
                >
                  Template overview
                </h2>

                <span
                  style={{
                    fontSize: 11,
                    color: "var(--muted-foreground, #64748b)",
                  }}
                >
                  Current client
                </span>
              </div>

              {templatesLoading && templates.length === 0 ? (
                <TableSkeleton columns={5} />
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "repeat(auto-fit, minmax(155px, 1fr))",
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
                      icon={metric.icon}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TEMPLATE HISTORY */}

          <section
            style={{
              ...cardStyle,
              overflow: "hidden",
            }}
          >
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
                <h2
                  style={{
                    fontSize: 15,
                    fontWeight: 650,
                    margin: 0,
                  }}
                >
                  Template library
                </h2>

                <p
                  style={{
                    fontSize: 12,
                    color: "var(--muted-foreground, #64748b)",
                    margin: "4px 0 0",
                  }}
                >
                  {filtered.length} of {templates.length} templates
                </p>
              </div>

              <span
                style={{
                  fontSize: 11,
                  color: "var(--muted-foreground, #64748b)",
                }}
              >
                Only approved templates can be used in broadcasts
              </span>
            </div>

            {templatesLoading && templates.length === 0 ? (
              <div style={{ padding: 18 }}>
                <TableSkeleton columns={7} />
              </div>
            ) : !templatesError && filtered.length === 0 ? (
              <div style={{ padding: 30 }}>
                <EmptyState
                  icon={<FileText size={24} />}
                  title={
                    templates.length === 0
                      ? "No templates found"
                      : "No templates match your filters"
                  }
                  description={
                    templates.length === 0
                      ? "Check the client's Cloud API connection and template synchronization."
                      : "Try clearing your search or selecting All statuses and All categories."
                  }
                />
              </div>
            ) : !templatesError ? (
              <div style={{ width: "100%", overflowX: "auto" }}>
                <table
                  className="table"
                  style={{
                    width: "100%",
                    minWidth: 950,
                  }}
                >
                  <thead>
                    <tr>
                      <th style={{ minWidth: 220 }}>Template</th>
                      <th>Category</th>
                      <th>Language</th>
                      <th>Status</th>
                      <th>Variables</th>
                      <th>Header</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filtered.map((template) => {
                      const status = normalizeStatus(template.status);
                      const key = templateKeyOf(template);

                      return (
                        <tr key={key}>
                          <td>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 13,
                              }}
                            >
                              {template.name || "Untitled template"}
                            </div>

                            <div
                              style={{
                                fontSize: 11,
                                color: "var(--muted-foreground, #64748b)",
                                marginTop: 4,
                              }}
                            >
                              {template.language || "Language unavailable"}
                            </div>
                          </td>

                          <td>
                            <CategoryPill category={template.category} />
                          </td>

                          <td style={{ fontSize: 12 }}>
                            {template.language || "—"}
                          </td>

                          <td>
                            <StatusPill status={status} />

                            {status === "REJECTED" &&
                              template.rejected_reason && (
                                <div
                                  title={template.rejected_reason}
                                  style={{
                                    fontSize: 11,
                                    color: "#dc2626",
                                    marginTop: 5,
                                    maxWidth: 190,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {template.rejected_reason}
                                </div>
                              )}

                            {template.previous_category && (
                              <div
                                style={{
                                  fontSize: 11,
                                  color: "var(--muted-foreground, #64748b)",
                                  marginTop: 5,
                                }}
                              >
                                Previous: {categoryLabel(template.previous_category)}
                              </div>
                            )}
                          </td>

                          <td>
                            <div
                              style={{
                                fontWeight: 600,
                                fontVariantNumeric: "tabular-nums",
                              }}
                            >
                              {variableCountOf(template)}
                            </div>

                            {template.parameters &&
                              template.parameters.length > 0 && (
                                <div
                                  title={template.parameters.join(", ")}
                                  style={{
                                    fontSize: 10,
                                    color: "var(--muted-foreground, #64748b)",
                                    marginTop: 3,
                                    maxWidth: 120,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {template.parameters
                                    .map((parameter) => `{{${parameter}}}`)
                                    .join(" ")}
                                </div>
                              )}
                          </td>

                          <td>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                fontSize: 12,
                                color: "var(--muted-foreground, #64748b)",
                              }}
                            >
                              <HeaderIcon format={template.header?.format} />
                              {headerLabel(template.header)}
                            </span>
                          </td>

                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              onClick={() => setSelectedKey(key)}
                              style={{
                                ...buttonStyle,
                                padding: "7px 10px",
                              }}
                            >
                              <Eye size={14} />
                              Preview
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}

            <div
              style={{
                padding: "12px 17px",
                borderTop: "1px solid var(--border, #e2e8f0)",
                fontSize: 11,
                color: "var(--muted-foreground, #64748b)",
              }}
            >
              Templates are synchronized from Meta. This page does not maintain
              a separate template source of truth.
            </div>
          </section>
        </>
      )}

      {/* TEMPLATE PREVIEW MODAL */}

      <Modal
        open={!!selected}
        title={selected ? selected.name : "Template preview"}
        description={
          selected
            ? `${categoryLabel(selected.category)} · ${
                selected.language || "Unknown language"
              } · ${normalizeStatus(selected.status)}`
            : undefined
        }
        onClose={() => setSelectedKey(null)}
        wide
      >
        {selected && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1.05fr) minmax(0, .95fr)",
              gap: 20,
              alignItems: "start",
            }}
          >
            {/* LEFT: WHATSAPP PREVIEW */}

            <div
              style={{
                minWidth: 0,
                display: "grid",
                gap: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 13,
                  fontWeight: 650,
                }}
              >
                <MessageSquare size={16} />
                Message preview
              </div>

              <div
                style={{
                  background: "#e9e5df",
                  borderRadius: 12,
                  padding: 18,
                  minHeight: 330,
                  display: "flex",
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    maxWidth: 440,
                    margin: "0 auto",
                    background: "#ffffff",
                    borderRadius: 9,
                    padding: 13,
                    boxShadow: "0 1px 3px rgba(0,0,0,.12)",
                    color: "#1f2937",
                    fontSize: 13,
                    lineHeight: 1.65,
                    overflowWrap: "anywhere",
                  }}
                >
                  {selected.header?.format &&
                    selected.header.format.toUpperCase() !== "NONE" && (
                      <div style={{ marginBottom: 10 }}>
                        {selected.header.format.toUpperCase() === "TEXT" &&
                        selected.header.text ? (
                          <div style={{ fontWeight: 700 }}>
                            {renderWithVariables(selected.header.text)}
                          </div>
                        ) : (
                          <div
                            style={{
                              borderRadius: 7,
                              background: "#f1f5f9",
                              padding: 15,
                              color: "#64748b",
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 12,
                            }}
                          >
                            <HeaderIcon format={selected.header.format} />
                            {headerLabel(selected.header)} header
                          </div>
                        )}

                        {selected.header.parameters &&
                          selected.header.parameters.length > 0 && (
                            <div
                              style={{
                                marginTop: 5,
                                fontSize: 10,
                                color: "#64748b",
                              }}
                            >
                              Header variables:{" "}
                              {selected.header.parameters
                                .map((parameter) => `{{${parameter}}}`)
                                .join(", ")}
                            </div>
                          )}
                      </div>
                    )}

                  <div style={{ whiteSpace: "pre-wrap" }}>
                    {renderWithVariables(selected.body || "")}
                  </div>

                  {selected.footer && (
                    <div
                      style={{
                        marginTop: 10,
                        fontSize: 11,
                        color: "#6b7280",
                      }}
                    >
                      {selected.footer}
                    </div>
                  )}

                  <div
                    style={{
                      marginTop: 10,
                      fontSize: 10,
                      color: "#94a3b8",
                      textAlign: "right",
                    }}
                  >
                    {selected.language} · Template preview
                  </div>
                </div>
              </div>

              {(selected.buttons?.length ?? 0) > 0 && (
                <div style={{ display: "grid", gap: 6 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 650,
                      marginBottom: 2,
                    }}
                  >
                    Interactive buttons
                  </div>

                  {(selected.buttons || []).map((button, index) => (
                    <div
                      key={`${button.type}-${index}`}
                      style={{
                        border: "1px solid var(--border, #e2e8f0)",
                        borderRadius: 8,
                        padding: "10px 12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        background: "var(--card, white)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {button.text || button.type}
                        </div>

                        <div
                          style={{
                            fontSize: 10,
                            color: "var(--muted-foreground, #64748b)",
                            marginTop: 3,
                          }}
                        >
                          {button.type}
                          {button.dynamic ? " · Dynamic value" : ""}
                        </div>
                      </div>

                      <span
                        style={{
                          fontSize: 11,
                          color: "#16a34a",
                          fontWeight: 600,
                        }}
                      >
                        Button
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* RIGHT: TEMPLATE DETAILS */}

            <div
              style={{
                minWidth: 0,
                display: "grid",
                gap: 13,
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 650,
                }}
              >
                Template details
              </div>

              {normalizeStatus(selected.status) !== "APPROVED" && (
                <Alert type="error">
                  This template is {normalizeStatus(selected.status)} and
                  cannot be used for broadcasts. Only APPROVED templates can
                  be sent.
                  {selected.rejected_reason
                    ? ` Reason: ${selected.rejected_reason}`
                    : ""}
                </Alert>
              )}

              <div
                style={{
                  ...cardStyle,
                  padding: 15,
                  display: "grid",
                  gap: 14,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      fontWeight: 600,
                      marginBottom: 6,
                    }}
                  >
                    APPROVAL STATUS
                  </div>
                  <StatusPill status={selected.status} />
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 15,
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted-foreground, #64748b)",
                        marginBottom: 5,
                      }}
                    >
                      CATEGORY
                    </div>
                    <CategoryPill category={selected.category} />
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted-foreground, #64748b)",
                        marginBottom: 5,
                      }}
                    >
                      LANGUAGE
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {selected.language || "—"}
                    </div>
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted-foreground, #64748b)",
                        marginBottom: 5,
                      }}
                    >
                      BODY VARIABLES
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {variableCountOf(selected)}
                    </div>
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted-foreground, #64748b)",
                        marginBottom: 5,
                      }}
                    >
                      HEADER TYPE
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      <HeaderIcon format={selected.header?.format} />
                      {headerLabel(selected.header)}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      marginBottom: 6,
                    }}
                  >
                    PARAMETER FORMAT
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 500 }}>
                    {selected.parameter_format || "—"}
                  </div>
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      marginBottom: 6,
                    }}
                  >
                    BODY PARAMETERS
                  </div>

                  <div style={{ fontSize: 12 }}>
                    {selected.parameters && selected.parameters.length > 0
                      ? selected.parameters
                          .map((parameter) => `{{${parameter}}}`)
                          .join(", ")
                      : "No parameters provided"}
                  </div>
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      marginBottom: 6,
                    }}
                  >
                    HEADER CONTENT
                  </div>

                  <div
                    style={{
                      fontSize: 12,
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {selected.header?.text || headerLabel(selected.header)}
                  </div>
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      marginBottom: 6,
                    }}
                  >
                    FOOTER
                  </div>

                  <div style={{ fontSize: 12 }}>
                    {selected.footer || "—"}
                  </div>
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground, #64748b)",
                      marginBottom: 6,
                    }}
                  >
                    BUTTON CONFIGURATION
                  </div>

                  {(selected.buttons?.length ?? 0) === 0 ? (
                    <div style={{ fontSize: 12 }}>No buttons</div>
                  ) : (
                    <div style={{ display: "grid", gap: 9 }}>
                      {(selected.buttons || []).map((button, index) => (
                        <div
                          key={`${button.type}-${index}`}
                          style={{
                            fontSize: 12,
                            overflowWrap: "anywhere",
                          }}
                        >
                          <strong>{button.type}</strong>
                          {button.text ? `: ${button.text}` : ""}
                          {button.url ? ` · ${button.url}` : ""}
                          {button.phone_number
                            ? ` · ${button.phone_number}`
                            : ""}
                          {button.dynamic ? " · Dynamic" : ""}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {selected.id && (
                  <div
                    style={{
                      borderTop: "1px solid var(--border, #e2e8f0)",
                      paddingTop: 12,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted-foreground, #64748b)",
                        marginBottom: 6,
                      }}
                    >
                      META TEMPLATE ID
                    </div>

                    <div
                      style={{
                        fontSize: 11,
                        fontFamily: "monospace",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {selected.id}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

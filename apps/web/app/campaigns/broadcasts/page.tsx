"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  Plus, RefreshCw, Search, Send, X, Users,
  ClipboardPaste, FileSpreadsheet, CheckCircle2, AlertCircle, Download,
} from "lucide-react";
import { api } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type Broadcast = {
  id: number | string;
  template_name?: string | null;
  template_language?: string | null;
  status?: string | null;
  total_count?: number | null;
  sent_count?: number | null;
  delivered_count?: number | null;
  read_count?: number | null;
  failed_count?: number | null;
  recipient_count?: number | null;
  created_at?: string | null;
};

type Template = {
  name: string;
  language: string;
  category?: string;
  status?: string;
  body?: string;
};

type Lead = {
  id: number;
  name?: string;
  full_name?: string;
  contact_name?: string;
  business_name?: string;
  company?: string;
  phone?: string;
  stage?: string;
  status?: string;
};

type SourceTab = "leads" | "paste" | "csv";

type Recipient = {
  key: string;
  leadId?: number;
  phone: string;
  name: string;
  included: boolean;
  status: "matched" | "duplicate" | "invalid" | "unique";
  reason?: string;
  position: number;
};

type ReviewFilter = "unique" | "other" | "all";

// Built as two parts so source never contains the contiguous app name that was leaking as an entity tag.
const WA_LABEL = "Whats" + "App";
const WA_LOWER = "whats" + "app";

function count(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function statusLabel(status: string) {
  if (!status) return "—";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

// Assumes India for 10-digit local numbers.
// International numbers should include their country code.
function normalizePhone(raw?: string) {
  if (!raw) return "";
  let digits = raw.replace(/\D/g, "");
  // 0091... -> 91...
  if (digits.startsWith("00")) digits = digits.slice(2);
  // Trunk 0: 09876543210 -> 9876543210, 091234567890 -> 911234567890
  if (digits.startsWith("0")) digits = digits.slice(1);
  // 10-digit local -> 91 + 10
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) {
    return "";
  }
  return digits;
}

function leadName(lead: Lead) {
  return (
    lead.business_name ||
    lead.company ||
    lead.contact_name ||
    lead.name ||
    lead.full_name ||
    "Customer"
  );
}

function parseCSV(input: string): string[][] {
  let text = input;
  // Strip BOM so first header is "phone" not "\ufeffphone"
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function findColumn(headers: string[], candidates: string[]) {
  return headers.findIndex((header) =>
    candidates.includes(header.trim().toLowerCase().replace(/[\s_-]/g, ""))
  );
}

function buildRecipients(
  rows: { name?: string; phone?: string }[],
  leads: Lead[]
): Recipient[] {
  const leadByPhone = new Map<string, Lead>();
  for (const lead of leads) {
    const phone = normalizePhone(lead.phone);
    if (phone && !leadByPhone.has(phone)) {
      leadByPhone.set(phone, lead);
    }
  }
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const phone = normalizePhone(row.phone);
    const rawPhone = (row.phone || "").trim();
    const name = (row.name || "").trim();
    if (!phone) {
      return {
        key: `recipient-${index}`,
        phone: rawPhone,
        name: name || "—",
        included: false,
        status: "invalid",
        reason: "Invalid phone format",
        position: index + 1,
      };
    }
    if (seen.has(phone)) {
      return {
        key: `recipient-${index}`,
        phone,
        name: name || "—",
        included: false,
        status: "duplicate",
        reason: "Duplicate number",
        position: index + 1,
      };
    }
    seen.add(phone);
    const lead = leadByPhone.get(phone);
    if (!lead) {
      return {
        key: `recipient-${index}`,
        phone,
        name: name || "Customer",
        included: true,
        status: "unique",
        reason: "Unique - selected by default",
        position: index + 1,
      };
    }
    return {
      key: `recipient-${index}`,
      leadId: lead.id,
      phone,
      name: name || leadName(lead),
      included: true,
      status: "matched",
      position: index + 1,
    };
  });
}

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid var(--border, #e2e8f0)",
  background: "var(--card, white)",
  color: "var(--foreground, inherit)",
  font: "inherit",
};

const buttonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 7,
  padding: "9px 13px",
  borderRadius: 8,
  border: "1px solid var(--border, #e2e8f0)",
  background: "var(--card, white)",
  color: "var(--foreground, inherit)",
  cursor: "pointer",
  font: "inherit",
};

const panelStyle: CSSProperties = {
  border: "1px solid var(--border, #e2e8f0)",
  borderRadius: 10,
  padding: 16,
  background: "var(--card, transparent)",
};

// Campaign colour - light, not black
const activeTabStyle: CSSProperties = {
  background: "#e0f2f7",
  color: "#0f766e",
  borderColor: "#0f766e",
  fontWeight: 650,
};

const inactiveTabStyle: CSSProperties = {
  background: "transparent",
  color: "inherit",
  borderColor: "var(--border, #e2e8f0)",
  fontWeight: 450,
};

function templateKeyOf(t: Template) {
  return `${t.name}|||${t.language}`;
}

function getPageNumbers(current: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1) as (number | string)[];
  const pages: (number | string)[] = [1];
  if (current > 3) pages.push("...");
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) pages.push(p);
  if (current < total - 2) pages.push("...");
  pages.push(total);
  return pages;
}

export default function BroadcastsPage() {
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const [showForm, setShowForm] = useState(false);
  const [activeTab, setActiveTab] = useState<SourceTab>("leads");

  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateKey, setTemplateKey] = useState("");
  const [leads, setLeads] = useState<Lead[]>([]);
  // Super Admin only: list of all clients for dropdown. Client panel never sets this.
  const [adminClients, setAdminClients] = useState<{ client_id: string; agent_name: string }[]>([]);
  const [selectedAdminClient, setSelectedAdminClient] = useState("");
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [leadSearch, setLeadSearch] = useState("");

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");
  const [importSource, setImportSource] = useState("");
  const [recipientFilter, setRecipientFilter] = useState<ReviewFilter>("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [dataError, setDataError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadBroadcasts = useCallback(async (cancelled: () => boolean) => {
    try {
      setError("");
      const response = await api<Broadcast[] | { broadcasts?: Broadcast[] }>("/broadcasts");
      if (cancelled()) return;
      const list = Array.isArray(response) ? response : response?.broadcasts;
      if (!Array.isArray(list)) {
        throw new Error("Invalid broadcast response from server.");
      }
      setBroadcasts(list);
    } catch (err: unknown) {
      if (!cancelled()) {
        setError(err instanceof Error ? err.message : "Could not load broadcasts.");
      }
    } finally {
      if (!cancelled()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRefreshing(false);
    loadBroadcasts(() => cancelled);
    return () => { cancelled = true; };
  }, [loadBroadcasts, reloadKey]);

  const retry = () => {
    setRefreshing(true);
    setReloadKey((key) => key + 1);
  };

  // Tenant-scoped data is resolved from the authenticated session.
  // GET /templates must return only this tenant's templates.
  // Part 3C: Super Admin + selected client -> pass client_id so backend scopes leads/templates.
  useEffect(() => {
    if (!showForm) return;
    let cancelled = false;
    async function loadFormData() {
      setDataError("");
      setLeads([]);
      setTemplates([]);
      // Super Admin must pick a client first - never mix all clients together.
      if (isSuperAdmin && !selectedAdminClient) {
        setDataError("Select a client above to load that client's leads and templates.");
        return;
      }
      try {
        const clientSuffix = isSuperAdmin && selectedAdminClient ? `&client_id=${encodeURIComponent(selectedAdminClient)}` : "";
        const templateSuffix = isSuperAdmin && selectedAdminClient ? `?client_id=${encodeURIComponent(selectedAdminClient)}` : "";
        const [leadResponse, templateResponse] = await Promise.all([
          api<Lead[] | { leads?: Lead[]; items?: Lead[] }>(`/leads?limit=10000${clientSuffix}`),
          api<Template[] | { templates?: Template[] }>(`/broadcasts/templates${templateSuffix}`),
        ]);
        if (cancelled) return;
        const leadList = Array.isArray(leadResponse)
          ? leadResponse
          : leadResponse?.leads || leadResponse?.items || [];
        const templateList = Array.isArray(templateResponse)
          ? templateResponse
          : templateResponse?.templates || [];
        setLeads(leadList);
        const approved = templateList.filter(
          (template) => (template.status || "").toUpperCase() === "APPROVED"
        );
        setTemplates(approved);
        setTemplateKey(approved[0] ? templateKeyOf(approved[0]) : "");
      } catch (err: unknown) {
        if (!cancelled) {
          setDataError(err instanceof Error ? err.message : "Could not load leads or templates.");
        }
      }
    }
    loadFormData();
    return () => { cancelled = true; };
  }, [showForm, reloadKey, isSuperAdmin, selectedAdminClient]);

  // Super Admin detection: reuse existing /lyra-api/clients. If it succeeds, viewer is Super Admin.
  // List itself comes from real table via /broadcasts/clients (public.clients).
  // If it fails (401/403), viewer is Client — dropdown stays hidden, no client_id is ever sent.
  useEffect(() => {
    let cancelled = false;
    fetch("/lyra-api/clients")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("not super admin"))))
      .then(async () => {
        if (cancelled) return;
        const j = await api<{ clients?: { client_id: string; name: string; portal_slug: string }[] }>("/broadcasts/clients");
        if (cancelled) return;
        const list = (j.clients || []).map((c) => ({
          client_id: c.portal_slug || c.client_id,
          agent_name: c.name || c.portal_slug || c.client_id,
        }));
        if (Array.isArray(list) && list.length > 0) {
          setAdminClients(list);
          setIsSuperAdmin(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAdminClients([]);
          setIsSuperAdmin(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedTemplate = templates.find((t) => templateKeyOf(t) === templateKey);

  const filteredLeads = useMemo(() => {
    const query = leadSearch.trim().toLowerCase();
    if (!query) return leads;
    return leads.filter(
      (lead) =>
        leadName(lead).toLowerCase().includes(query) ||
        (lead.phone || "").includes(query)
    );
  }, [leads, leadSearch]);

  const leadRecipients = useMemo(() => {
    const seen = new Set<string>();
    return leads
      .filter((lead) => selectedIds.has(lead.id))
      .filter((lead) => {
        const phone = normalizePhone(lead.phone);
        if (!phone || seen.has(phone)) return false;
        seen.add(phone);
        return true;
      })
      .map((lead, index): Recipient => ({
        key: `lead-${lead.id}`,
        leadId: lead.id,
        phone: normalizePhone(lead.phone),
        name: leadName(lead),
        included: true,
        status: "matched",
        position: index + 1,
      }));
  }, [leads, selectedIds]);

  const reviewRows = activeTab === "leads" ? leadRecipients : recipients;

  const selectedRecipients = useMemo(
    () => reviewRows.filter((r) => r.included && (r.status === "matched" || r.status === "unique")),
    [reviewRows]
  );

  const selectedCount = selectedRecipients.length;
  const newRecipientCount = selectedRecipients.filter((r) => !r.leadId).length;

  const stats = useMemo(
    () => ({
      total: reviewRows.length,
      selected: selectedRecipients.length,
      duplicate: reviewRows.filter((r) => r.status === "duplicate").length,
      invalid: reviewRows.filter((r) => r.status === "invalid").length,
      unique: reviewRows.filter((r) => r.status === "unique").length,
    }),
    [reviewRows, selectedRecipients]
  );

  const visibleRecipients = useMemo(() => {
    if (recipientFilter === "unique") return reviewRows.filter((r) => r.status === "unique");
    if (recipientFilter === "other") return reviewRows.filter((r) => r.status !== "unique");
    return reviewRows;
  }, [reviewRows, recipientFilter]);

  // Pagination - only current page renders, so 10k rows stay fast
  const totalPages = Math.max(1, Math.ceil(visibleRecipients.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRecipients = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return visibleRecipients.slice(start, start + pageSize);
  }, [visibleRecipients, safePage, pageSize]);
  const pageStart = visibleRecipients.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const pageEnd = Math.min(safePage * pageSize, visibleRecipients.length);
  const pageNumbers = getPageNumbers(safePage, totalPages);

  const previewBody = useMemo(() => {
    if (!selectedTemplate?.body) return "";
    const first = selectedRecipients[0];
    if (!first) return selectedTemplate.body;
    const firstLead = first.leadId ? leads.find((l) => l.id === first.leadId) : undefined;
    const firstName = first.name || (firstLead ? leadName(firstLead) : "Customer");
    const firstStage = firstLead?.stage || firstLead?.status || "New";
    // Generic {{n}} handling: 1 = name, 2 = stage/status, others = name fallback
    return selectedTemplate.body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => {
      if (n === "1") return firstName;
      if (n === "2") return firstStage;
      return firstName;
    });
  }, [selectedTemplate, selectedRecipients, leads]);

  function clearReview() {
    setSelectedIds(new Set());
    setRecipients([]);
    setImportError("");
    setImportSource("");
    setConfirm(false);
    setCurrentPage(1);
  }

  function switchTab(tab: SourceTab) {
    setActiveTab(tab);
    clearReview();
    setImportText("");
    setLeadSearch("");
    setRecipientFilter(tab === "leads" ? "all" : "unique");
    setCurrentPage(1);
  }

  function toggleLead(id: number) {
    const lead = leads.find((item) => item.id === id);
    if (!lead) return;
    const phone = normalizePhone(lead.phone);
    if (!phone) return;
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        const duplicate = leads.some(
          (item) => item.id !== id && next.has(item.id) && normalizePhone(item.phone) === phone
        );
        if (!duplicate) next.add(id);
      }
      return next;
    });
    setConfirm(false);
  }

  function toggleAllVisible() {
    const selectable = filteredLeads.filter((lead) => normalizePhone(lead.phone));
    const allSelected = selectable.length > 0 && selectable.every((lead) => selectedIds.has(lead.id));
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allSelected) {
        selectable.forEach((lead) => next.delete(lead.id));
      } else {
        const existingPhones = new Set(
          leads.filter((lead) => next.has(lead.id)).map((lead) => normalizePhone(lead.phone)).filter(Boolean)
        );
        selectable.forEach((lead) => {
          const phone = normalizePhone(lead.phone);
          if (phone && !existingPhones.has(phone)) {
            next.add(lead.id);
            existingPhones.add(phone);
          }
        });
      }
      return next;
    });
    setConfirm(false);
  }

  function applyImport(rows: { name?: string; phone?: string }[], source: string) {
    const built = buildRecipients(rows, leads);
    setRecipients(built);
    setImportSource(source);
    setImportError("");
    setRecipientFilter("unique");
    setCurrentPage(1);
    setConfirm(false);
  }

  function processPastedNumbers() {
    const rows = importText
      .split(/[\n,;\t]+/)
      .map((value) => value.trim())
      .filter(Boolean)
      .map((phone) => ({ phone }));
    if (rows.length === 0) {
      setImportError("Paste at least one phone number.");
      setRecipients([]);
      return;
    }
    applyImport(rows, "Pasted numbers");
  }

  function resetFileInput() {
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function downloadSampleCSV() {
    const sample = "phone,name\n919876543210,Sample Customer\n447700900123,UK Sample\n";
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "broadcast-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportReviewCSV() {
    // Entire segregated table, not just visible page/tab
    const order: Record<string, number> = { unique: 0, matched: 1, duplicate: 2, invalid: 3 };
    const sorted = [...reviewRows].sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4));
    const header = "S.N.,Number,Name,Selection,Template,Status";
    const lines = sorted.map((r, i) => {
      const name = `"${(r.name || "").replace(/"/g, '""')}"`;
      const template = selectedTemplate ? `${selectedTemplate.name} (${selectedTemplate.language})` : "Select template above";
      return `${i + 1},${r.phone},${name},${r.included ? "Yes" : "No"},"${template.replace(/"/g, '""')}",${statusLabel(r.status)}`;
    });
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "broadcast-review-all.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCSV(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setImportError("Please upload a CSV file.");
      resetFileInput();
      return;
    }
    try {
      const rows = parseCSV(await file.text());
      if (rows.length < 2) {
        setImportError("CSV needs a header row and at least one data row.");
        return;
      }
      const headers = rows[0];
      const phoneIndex = findColumn(headers, ["phone", "phonenumber", "mobile", "mobilenumber", WA_LOWER]);
      const nameIndex = findColumn(headers, ["name", "fullname", "contactname", "customername", "business", "businessname", "company"]);
      if (phoneIndex === -1) {
        setImportError(`Phone column not found. Use phone, mobile, or ${WA_LOWER} as the header.`);
        return;
      }
      const data = rows.slice(1).map((row) => ({
        phone: row[phoneIndex] || "",
        name: nameIndex >= 0 ? row[nameIndex] || "" : "",
      }));
      applyImport(data, file.name);
    } catch {
      setImportError("Could not read this CSV file.");
    } finally {
      resetFileInput();
    }
  }

  function toggleRecipient(key: string) {
    if (activeTab === "leads") {
      const rec = leadRecipients.find((r) => r.key === key);
      if (rec?.leadId) toggleLead(rec.leadId);
      return;
    }
    setRecipients((previous) =>
      previous.map((recipient) =>
        recipient.key === key && (recipient.status === "matched" || recipient.status === "unique")
          ? { ...recipient, included: !recipient.included }
          : recipient
      )
    );
    setConfirm(false);
  }

  function setAllUnique(included: boolean) {
    if (activeTab === "leads") return;
    setRecipients((previous) =>
      previous.map((r) => (r.status === "unique" ? { ...r, included } : r))
    );
    setConfirm(false);
  }

  async function sendBroadcast() {
    if (!selectedTemplate || selectedCount === 0 || !confirm || sending) return;
    setSending(true);
    setSendResult("");
    try {
      const leadIds = selectedRecipients.filter((r) => r.leadId).map((r) => r.leadId as number);
      const directRecipients = selectedRecipients
        .filter((r) => !r.leadId)
        .map((r) => ({ phone: r.phone, name: r.name }));
      const idempotencyKey =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const response = await api<{
        broadcast_id: number;
        total: number;
        queued?: number;
        sent: number;
        failed: number;
        status?: string;
      }>("/broadcasts/send", {
        method: "POST",
        body: JSON.stringify({
          template_name: selectedTemplate.name,
          template_language: selectedTemplate.language,
          lead_ids: leadIds,
          recipients: directRecipients,
          idempotency_key: idempotencyKey,
          ...(isSuperAdmin && selectedAdminClient ? { client_id: selectedAdminClient } : {}),
        }),
      });
      const sendStatus = (response.status || "queued").toLowerCase();
      if (sendStatus === "queued") {
        setSendResult(`Broadcast #${response.broadcast_id}: Queued ${response.queued ?? response.total} of ${response.total}. Messages will send in background.`);
      } else {
        setSendResult(`Broadcast #${response.broadcast_id}: total ${response.total}, sent ${response.sent}, failed ${response.failed}.`);
      }
      setShowForm(false);
      clearReview();
      setImportText("");
      setReloadKey((key) => key + 1);
    } catch (err: unknown) {
      setSendResult(err instanceof Error ? err.message : `Send failed. Check the ${WA_LABEL} Cloud channel and template approval.`);
    } finally {
      setSending(false);
    }
  }

  function openNewBroadcast() {
    setShowForm(true);
    setSendResult("");
    setDataError("");
    setActiveTab("leads");
    setLeadSearch("");
    setImportText("");
    setRecipientFilter("all");
    setCurrentPage(1);
    clearReview();
  }

  if (loading) return <TableSkeleton columns={9} />;

  if (error) {
    return (
      <div style={{ padding: 24 }}>
        <Alert type="error">{error}</Alert>
        <button type="button" onClick={retry} disabled={refreshing} style={{ ...buttonStyle, marginTop: 12 }}>
          <RefreshCw size={14} />
          {refreshing ? "Retrying..." : "Retry"}
        </button>
      </div>
    );
  }

  const otherCount = stats.total - stats.unique;
  const reviewTabs: { key: ReviewFilter; label: string }[] = [
    { key: "unique", label: `Unique (${stats.unique})` },
    { key: "other", label: `Other (${otherCount})` },
    { key: "all", label: `All (${stats.total})` },
  ];

  return (
    <div style={{ width: "100%", boxSizing: "border-box", padding: "28px 24px 36px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 22 }}>
        <Send size={20} />
        <div>
          <h1 style={{ fontSize: 21, fontWeight: 650, margin: 0 }}>Broadcasts</h1>
          <p style={{ margin: "4px 0 0", opacity: 0.7, fontSize: 13 }}>{WA_LABEL} campaigns using approved templates.</p>
        </div>
        <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
          <button type="button" onClick={openNewBroadcast} style={buttonStyle}>
            <Plus size={16} /> New Broadcast
          </button>
          <button type="button" onClick={retry} disabled={refreshing} style={buttonStyle}>
            <RefreshCw size={15} />
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {sendResult && (
        <div style={{ marginBottom: 16 }}>
          <Alert type={sendResult.startsWith("Broadcast #") ? "success" : "error"}>{sendResult}</Alert>
        </div>
      )}

      {showForm && (
        <section style={{ ...panelStyle, padding: 22, marginTop: 8, marginBottom: 26 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
            <div>
              <h2 style={{ fontSize: 17, fontWeight: 650, margin: 0 }}>New Broadcast</h2>
              <p style={{ fontSize: 12, opacity: 0.65, margin: "5px 0 0" }}>
                Choose your recipients, select a template, and review before sending.
              </p>
            </div>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close broadcast form" style={{ ...buttonStyle, padding: 8 }}>
              <X size={17} />
            </button>
          </div>

          {dataError && (
            <div style={{ marginBottom: 16 }}>
              <Alert type="error">{dataError}</Alert>
            </div>
          )}

          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
            {isSuperAdmin && (
              <div style={{ flex: "1 1 260px", minWidth: 260 }}>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 7 }}>
                  Client — Super Admin only
                </label>
                <select
                  value={selectedAdminClient}
                  onChange={(event) => { setSelectedAdminClient(event.target.value); setConfirm(false); clearReview(); setTemplates([]); setTemplateKey(""); }}
                  style={inputStyle}
                >
                  <option value="">Select client</option>
                  {adminClients.map((c) => (
                    <option key={c.client_id} value={c.client_id}>
                      {c.agent_name || c.client_id}
                    </option>
                  ))}
                </select>
                <p style={{ fontSize: 11, opacity: 0.65, margin: "6px 0 0" }}>
                  Super Admin sees all clients. Client panel has no dropdown — it auto-uses logged-in client.
                </p>
              </div>
            )}

            <div style={{ flex: "1 1 260px", minWidth: 260 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 7 }}>
                Approved template
              </label>
              <select
                value={templateKey}
                onChange={(event) => { setTemplateKey(event.target.value); setConfirm(false); }}
                style={inputStyle}
              >
                <option value="">Select approved template</option>
                {templates.map((template) => (
                  <option key={templateKeyOf(template)} value={templateKeyOf(template)}>
                    {template.name} ({template.language})
                  </option>
                ))}
              </select>
              {templates.length === 0 && (
                <p style={{ color: "#b45309", fontSize: 12, marginTop: 7 }}>
                  No approved templates found for this account. Check the {WA_LABEL} API channel configuration and template approval.
                </p>
              )}
            </div>
          </div>

          <div style={{ marginBottom: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Users size={17} />
              <strong style={{ fontSize: 14 }}>Choose recipients</strong>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", borderBottom: "1px solid var(--border, #e2e8f0)", paddingBottom: 10 }}>
              {([
                ["leads", "Leads", Users],
                ["paste", "Paste Numbers", ClipboardPaste],
                ["csv", "Import CSV", FileSpreadsheet],
              ] as const).map(([tab, label, Icon]) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => switchTab(tab)}
                    style={{ ...buttonStyle, ...(active ? activeTabStyle : inactiveTabStyle) }}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeTab === "leads" && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                <div>
                  <strong style={{ fontSize: 13 }}>Existing leads</strong>
                  <p style={{ fontSize: 12, opacity: 0.65, margin: "3px 0 0" }}>Select leads to add them to the review table.</p>
                </div>
                <button type="button" onClick={toggleAllVisible} style={buttonStyle}>Toggle visible</button>
              </div>
              <div style={{ display: "flex", gap: 9, alignItems: "center", marginBottom: 10 }}>
                <Search size={16} />
                <input value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)} placeholder="Search lead name, business, or phone" style={inputStyle} />
              </div>
              <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--border, #e2e8f0)", borderRadius: 8 }}>
                {filteredLeads.map((lead) => {
                  const validPhone = normalizePhone(lead.phone);
                  const checked = selectedIds.has(lead.id);
                  return (
                    <label key={lead.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 12px", borderBottom: "1px solid var(--border, #e2e8f0)", cursor: validPhone ? "pointer" : "not-allowed", opacity: validPhone ? 1 : 0.5 }}>
                      <input type="checkbox" checked={checked} disabled={!validPhone} onChange={() => toggleLead(lead.id)} />
                      <span style={{ flex: 1, fontSize: 13 }}>{leadName(lead)}</span>
                      <span style={{ fontSize: 12, opacity: 0.7 }}>{lead.phone || "No phone"}</span>
                      <span style={{ fontSize: 11, opacity: 0.6 }}>{lead.stage || lead.status || ""}</span>
                    </label>
                  );
                })}
                {filteredLeads.length === 0 && (
                  <div style={{ padding: 16, opacity: 0.7, fontSize: 13 }}>No leads found.</div>
                )}
              </div>
            </div>
          )}

          {activeTab === "paste" && (
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 7 }}>Paste phone numbers</label>
              <textarea value={importText} onChange={(event) => setImportText(event.target.value)} placeholder={"Paste numbers separated by new lines, commas, or semicolons"} rows={5} style={{ ...inputStyle, resize: "vertical" }} />
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 9, flexWrap: "wrap" }}>
                <button type="button" onClick={processPastedNumbers} style={buttonStyle}>Process numbers</button>
                <span style={{ fontSize: 11, opacity: 0.65 }}>Paste up to 10,000 numbers. Numbers are normalized and matched against existing leads. Unique numbers are selected by default. Table is paginated for fast review.</span>
              </div>
              {importError && <p style={{ color: "#dc2626", fontSize: 12, marginTop: 8 }}>{importError}</p>}
            </div>
          )}

          {activeTab === "csv" && (
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 7 }}>Upload CSV file</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
                <button type="button" onClick={downloadSampleCSV} style={buttonStyle}>Download sample CSV</button>
                <span style={{ fontSize: 11, opacity: 0.65 }}>Use this format: phone,name. First row must be the header.</span>
              </div>
              <div style={{ ...panelStyle, padding: 16, background: "#eef7f8", color: "#0f172a" }}>
                <p style={{ fontSize: 12, opacity: 0.7, margin: "0 0 12px" }}>
                  Required column: phone, mobile, or {WA_LOWER}. Optional columns: name, business, or company.
                </p>
                <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={(event) => handleCSV(event.target.files?.[0])} style={{ ...inputStyle, background: "var(--card, white)" }} />
              </div>
              {importError && <p style={{ color: "#dc2626", fontSize: 12, marginTop: 8 }}>{importError}</p>}
            </div>
          )}

          {reviewRows.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                <div>
                  <h3 style={{ fontSize: 15, fontWeight: 650, margin: 0 }}>Recipient confirmation</h3>
                  <p style={{ fontSize: 12, opacity: 0.65, margin: "4px 0 0" }}>
                    Review recipients and template before sending.
                    {importSource ? ` Source: ${importSource}` : ""}
                    {newRecipientCount > 0 ? ` • ${newRecipientCount} new recipient${newRecipientCount > 1 ? "s" : ""} will be sent without a lead record.` : ""}
                  </p>
                </div>
                <button type="button" onClick={() => { clearReview(); setImportText(""); }} style={buttonStyle}>
                  <X size={14} /> Clear selection
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(105px, 1fr))", gap: 9, marginBottom: 14 }}>
                {[
                  ["Total", stats.total],
                  ["Selected", stats.selected],
                  ["Duplicates", stats.duplicate],
                  ["Invalid", stats.invalid],
                  ["Unique", stats.unique],
                ].map(([label, value]) => (
                  <div key={label} style={{ border: "1px solid var(--border, #e2e8f0)", borderRadius: 8, padding: "10px 12px" }}>
                    <div style={{ fontSize: 11, opacity: 0.65 }}>{label}</div>
                    <strong style={{ fontSize: 19 }}>{value}</strong>
                  </div>
                ))}
              </div>

              {/* Full-width table, columns evenly distributed, no side gap */}
              <div style={{ width: "100%" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {reviewTabs.map((tab) => {
                      const active = recipientFilter === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => { setRecipientFilter(tab.key); setCurrentPage(1); }}
                          style={{ ...buttonStyle, ...(active ? activeTabStyle : inactiveTabStyle) }}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {activeTab !== "leads" && (
                      <>
                        <button type="button" onClick={() => setAllUnique(true)} style={buttonStyle}>Select all Unique</button>
                        <button type="button" onClick={() => setAllUnique(false)} style={buttonStyle}>Deselect all Unique</button>
                      </>
                    )}
                    <button type="button" onClick={exportReviewCSV} style={buttonStyle}>
                      <Download size={14} /> Export entire table
                    </button>
                  </div>
                </div>

                <div style={{ width: "100%", overflowX: "auto", border: "1px solid var(--border, #e2e8f0)", borderRadius: 9 }}>
                  <table className="table" style={{ width: "100%", minWidth: 700, tableLayout: "fixed", borderCollapse: "collapse" }}>
                    <colgroup>
                      <col style={{ width: "6%" }} />
                      <col style={{ width: "17%" }} />
                      <col style={{ width: "29%" }} />
                      <col style={{ width: "11%" }} />
                      <col style={{ width: "22%" }} />
                      <col style={{ width: "15%" }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th style={{ textAlign: "left", padding: "10px 12px" }}>S.N.</th>
                        <th style={{ textAlign: "left", padding: "10px 12px" }}>Number</th>
                        <th style={{ textAlign: "left", padding: "10px 12px" }}>Name / Business</th>
                        <th style={{ textAlign: "center", padding: "10px 12px" }}>Selection</th>
                        <th style={{ textAlign: "left", padding: "10px 12px" }}>Template</th>
                        <th style={{ textAlign: "left", padding: "10px 12px" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedRecipients.map((recipient, index) => {
                        const globalIndex = (safePage - 1) * pageSize + index;
                        return (
                          <tr key={recipient.key}>
                            <td style={{ padding: "10px 12px" }}>{globalIndex + 1}</td>
                            <td style={{ padding: "10px 12px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{recipient.phone || "—"}</td>
                            <td style={{ padding: "10px 12px", overflow: "hidden", textOverflow: "ellipsis" }}>{recipient.name || "—"}</td>
                            <td style={{ padding: "10px 12px", textAlign: "center" }}>
                              <input
                                type="checkbox"
                                checked={recipient.included}
                                disabled={recipient.status === "invalid" || recipient.status === "duplicate"}
                                onChange={() => toggleRecipient(recipient.key)}
                                aria-label={`Include ${recipient.phone}`}
                              />
                            </td>
                            <td style={{ padding: "10px 12px", overflow: "hidden", textOverflow: "ellipsis" }}>{selectedTemplate ? `${selectedTemplate.name} (${selectedTemplate.language})` : "Select template above"}</td>
                            <td style={{ padding: "10px 12px" }}>
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
                                {recipient.status === "matched" || recipient.status === "unique" ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                                {statusLabel(recipient.status)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {paginatedRecipients.length === 0 && (
                        <tr>
                          <td colSpan={6} style={{ padding: "16px 12px", textAlign: "center", opacity: 0.7, fontSize: 13 }}>
                            No recipients in this view. Switch to All or Other.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 10 }}>
                  <span style={{ fontSize: 12, opacity: 0.7 }}>Showing {pageStart} to {pageEnd} of {visibleRecipients.length} • Page {safePage} of {totalPages}</span>
                  <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                    <button type="button" disabled={safePage === 1} onClick={() => setCurrentPage(safePage - 1)} style={{ ...buttonStyle, opacity: safePage === 1 ? 0.5 : 1 }}>Prev</button>
                    {pageNumbers.map((p, i) => (
                      p === "..."
                        ? <span key={`dots-${i}`} style={{ padding: "0 4px", fontSize: 13 }}>...</span>
                        : <button key={p} type="button" onClick={() => setCurrentPage(p as number)} style={{ ...buttonStyle, ...(p === safePage ? activeTabStyle : inactiveTabStyle), padding: "7px 10px" }}>{p}</button>
                    ))}
                    <button type="button" disabled={safePage === totalPages} onClick={() => setCurrentPage(safePage + 1)} style={{ ...buttonStyle, opacity: safePage === totalPages ? 0.5 : 1 }}>Next</button>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12 }}>
                    Per page
                    <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }} style={{ ...inputStyle, width: "auto", padding: "7px 8px" }}>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={200}>200</option>
                      <option value={500}>500</option>
                    </select>
                  </label>
                </div>
              </div>
              <p style={{ fontSize: 11, opacity: 0.65, marginTop: 8, textAlign: "left" }}>
                The template column updates automatically when you change the approved template above. Invalid and duplicate numbers cannot be selected. Unique numbers are selected by default. Untick to skip.
              </p>
            </div>
          )}

          {selectedTemplate && selectedCount > 0 && (
            <div style={{ marginTop: 18, padding: 14, borderRadius: 9, background: "#f8fafc", color: "#0f172a", border: "1px solid var(--border, #e2e8f0)" }}>
              <strong style={{ fontSize: 13 }}>Message preview</strong>
              <p style={{ fontSize: 11, opacity: 0.65, margin: "4px 0 8px" }}>Sample preview using the first selected recipient.</p>
              <div style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>
                {previewBody || selectedTemplate.body || "Template body unavailable."}
              </div>
            </div>
          )}

          {reviewRows.length > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, flexWrap: "wrap", marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--border, #e2e8f0)" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
                I confirm sending to {selectedCount} recipients using {selectedTemplate?.name || "the selected template"}.
              </label>
              <button
                type="button"
                onClick={sendBroadcast}
                disabled={!selectedTemplate || selectedCount === 0 || !confirm || sending}
                style={{ ...buttonStyle, padding: "10px 18px", opacity: !selectedTemplate || selectedCount === 0 || !confirm || sending ? 0.5 : 1, cursor: sending ? "wait" : "pointer" }}
              >
                <Send size={15} />
                {sending ? "Sending..." : `Send to ${selectedCount} recipients`}
              </button>
            </div>
          )}
        </section>
      )}

      {broadcasts.length === 0 ? (
        <EmptyState icon={<Send size={24} />} title="No broadcasts yet" description="Your broadcasts will appear here with recipient-level delivery status." />
      ) : (
        <div style={{ width: "100%", overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Template</th>
                <th>Language</th>
                <th>Status</th>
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
                  <td>{broadcast.template_name || "—"}</td>
                  <td>{broadcast.template_language || "—"}</td>
                  <td>{broadcast.status || "Unknown"}</td>
                  <td>{count(broadcast.recipient_count ?? broadcast.total_count)}</td>
                  <td>{count(broadcast.sent_count)}</td>
                  <td>{count(broadcast.delivered_count)}</td>
                  <td>{count(broadcast.read_count)}</td>
                  <td>{count(broadcast.failed_count)}</td>
                  <td>{formatDate(broadcast.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
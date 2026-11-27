"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DataGrid, Column, RenderEditCellContentProps, SelectColumn, SortColumn, renderTextEditor } from "react-data-grid";
import { TablePager } from "@/components/table-pager";
import { Check, Download, Plus, Search, Users, LayoutGrid, Table2, ChevronDown, ChevronUp, Phone, Mail, Pencil, Trash2, X, Upload } from "lucide-react";
import { api, apiWithHeaders } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

const STAGES = ["New", "Contacted", "Replied", "In Conversation", "Proposal", "Won", "Lost"];
const FOLLOW_UP_STATUSES = ["Pending", "Done", "Scheduled", "Missed", "No Answer"];
const ENQ_STATUSES = ["Open", "In Progress", "Converted", "Lost", "Closed"];
const SOURCE_OPTIONS = ["WEB", "INSTA", "FB", "WHATSAPP", "MANUAL", "OTHER"];
const DEFAULT_CLIENT_ID = "quiet-blade";
const BASE_ORDER = ["id", "inquiry_date", "name", "phone", "email", "problem_snapshot", "source", "status", "follow_up_status", "follow_up_date", "enq_status", "next_follow_up_date", "estimated_value", "notes", "actions"];
const GRID_STORAGE_KEY = `xpherium-leads-grid:${DEFAULT_CLIENT_ID}`;
type AdvancedFilter = { id: number; field: string; operator: string; value: string };
type SavedView = { name: string; search: string; monthFilter: string; stageFilter: string; enqFilter: string; followFilter: string; advancedFilters: AdvancedFilter[]; sortColumns: SortColumn[]; columnOrder: string[]; hiddenCols: string[] };

type Lead = {
  id: number;
  name?: string | null;
  full_name?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  contact_details?: string | null;
  email?: string | null;
  problem_snapshot?: string | null;
  source?: string | null;
  status?: string | null;
  stage?: string | null;
  follow_up_status?: string | null;
  follow_up_date?: string | null;
  enq_status?: string | null;
  inq_status?: string | null;
  next_follow_up_date?: string | null;
  inquiry_date?: string | null;
  estimated_value?: number | string | null;
  assigned_to?: string | null;
  notes?: string | null;
  remark?: string | null;
  client_id?: string | null;
  conversation_id?: string | null;
  agent_id?: string | null;
};

const emptyForm = { inquiry_date: "", name: "", phone: "", email: "", problem_snapshot: "", source: "MANUAL", status: "New", follow_up_status: "Pending", enq_status: "Open", next_follow_up_date: "", estimated_value: "", assigned_to: "", follow_up_date: "", notes: "" };

function csvCell(v: unknown) {
  const s = v == null ? "" : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}
function enqId(id: number) {
  return `ENQ${String(id).padStart(5, "0")}`;
}
function today() {
  return new Date().toISOString().slice(0, 10);
}
function monthLabel(ym: string) {
  try {
    return new Date(`${ym}-02`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  } catch {
    return ym;
  }
}
function getApiBase() {
  return "/api";
}
// Single source of truth for Inq Status, Stage, Follow-Up Date. Kills all (as any) repeats.
function getInqStatus(l: Lead): string {
  return l.inq_status ?? l.enq_status ?? "Open";
}
function getStage(l: Lead): string {
  return l.status ?? l.stage ?? "New";
}
function getFollowUpDate(l: Lead): string {
  return (l.next_follow_up_date ?? l.follow_up_date ?? "").slice(0, 10);
}
function getName(l: Lead): string {
  return l.name ?? l.full_name ?? l.contact_name ?? "";
}
function getPhone(l: Lead): string {
  return l.phone ?? l.contact_details ?? "";
}
function syncPatch(patch: Record<string, unknown>) {
  if (patch.status != null) patch.stage = patch.status;
  if ((patch as Record<string, unknown>).enq_status != null) (patch as Record<string, unknown>).inq_status = (patch as Record<string, unknown>).enq_status;
  if ((patch as Record<string, unknown>).inq_status != null) (patch as Record<string, unknown>).enq_status = (patch as Record<string, unknown>).inq_status;
  if ((patch as Record<string, unknown>).source != null) (patch as Record<string, unknown>).source = String((patch as Record<string, unknown>).source).toUpperCase();
  if ((patch as Record<string, unknown>).name != null) { (patch as Record<string, unknown>).full_name = (patch as Record<string, unknown>).name; (patch as Record<string, unknown>).contact_name = (patch as Record<string, unknown>).name; }
  if ((patch as Record<string, unknown>).phone != null) (patch as Record<string, unknown>).contact_details = (patch as Record<string, unknown>).phone;
  if ((patch as Record<string, unknown>).notes != null) (patch as Record<string, unknown>).remark = (patch as Record<string, unknown>).notes;
  // Follow-Up Date and Next Follow-Up are same field in UI, keep both in sync
  if ((patch as Record<string, unknown>).next_follow_up_date != null) (patch as Record<string, unknown>).follow_up_date = (patch as Record<string, unknown>).next_follow_up_date;
  if ((patch as Record<string, unknown>).follow_up_date != null && (patch as Record<string, unknown>).next_follow_up_date == null) (patch as Record<string, unknown>).next_follow_up_date = (patch as Record<string, unknown>).follow_up_date;
  return patch;
}

// ONE pill size everywhere — grid + cards — 20px height, 11px text
function pillStyle(value: string, kind: "stage" | "enq" | "follow" | "source"): React.CSSProperties {
  const maps: Record<string, Record<string, [string, string]>> = {
    stage: {
      New: ["#f3f4f6", "#374151"], Contacted: ["#dbeafe", "#1e40af"], Replied: ["#ccfbf1", "#0f766e"],
      "In Conversation": ["#ede9fe", "#6d28d9"], Proposal: ["#ffedd5", "#9a3412"], Won: ["#dcfce7", "#166534"], Lost: ["#fee2e2", "#991b1b"],
    },
    enq: {
      Open: ["#dbeafe", "#1e40af"], "In Progress": ["#ffedd5", "#9a3412"], Converted: ["#dcfce7", "#166534"], Lost: ["#fee2e2", "#991b1b"], Closed: ["#f3f4f6", "#374151"],
    },
    follow: {
      Pending: ["#ffedd5", "#9a3412"], Done: ["#dcfce7", "#166534"], Scheduled: ["#dbeafe", "#1e40af"], Missed: ["#fee2e2", "#991b1b"], "No Answer": ["#f3f4f6", "#374151"],
    },
    source: {
        WHATSAPP: ["#dcfce7", "#166534"],
        WEB: ["#dbeafe", "#1e40af"],
        INSTA: ["#fce7f3", "#9d174d"],
        FB: ["#dbeafe", "#1e40af"],
        MANUAL: ["#f3f4f6", "#374151"],
        OTHER: ["#fef3c7", "#92400e"],
      },
  };
  const [bg, color] = maps[kind][value] || ["#f3f4f6", "#374151"];
  return { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 20, minHeight: 20, boxSizing: "border-box", background: bg, color, borderRadius: 999, padding: "0 8px", fontSize: 11, fontWeight: 600, lineHeight: 1, whiteSpace: "nowrap" as const, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" };
}

function DateEditor({ row, column, onRowChange, onClose }: RenderEditCellContentProps<Lead>) {
  const key = column.key as keyof Lead;
  const value = ((row[key] as string | null | undefined) ?? "").slice(0, 10);
  return <input autoFocus type="date" style={{ width: "100%", height: "100%", border: 0, padding: "0 4px", boxSizing: "border-box", fontSize: 11 }} value={value} onChange={(e) => onRowChange({ ...row, [key]: e.target.value || null }, true)} onBlur={() => onClose(true)} />;
}

function makeSelectEditor(options: string[]) {
  return function SelectEditor({ row, column, onRowChange, onClose }: RenderEditCellContentProps<Lead>) {
    const key = column.key as keyof Lead;
    const value = (row[key] as string | null | undefined) ?? "";
    return <select autoFocus style={{ width: "100%", height: "100%", border: 0, padding: "0 6px", boxSizing: "border-box", fontSize: 11 }} value={value} onChange={(e) => onRowChange({ ...row, [key]: e.target.value }, true)} onBlur={() => onClose(true)}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
  };
}

export default function LeadsPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [exportMsg, setExportMsg] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [newForm, setNewForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [total, setTotal] = useState(0);
  const [view, setView] = useState<"cards" | "table">("table");
  const [expandedLeads, setExpandedLeads] = useState<Set<number>>(new Set());
  const [sortColumns, setSortColumns] = useState<SortColumn[]>([{ columnKey: "id", direction: "DESC" }]);
  const [columnOrder, setColumnOrder] = useState<string[]>(BASE_ORDER);
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [selectedRows, setSelectedRows] = useState<ReadonlySet<number>>(new Set());
  const [monthFilter, setMonthFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [enqFilter, setEnqFilter] = useState("all");
  const [followFilter, setFollowFilter] = useState("all");
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilter[]>([]);
  const [showFilterBuilder, setShowFilterBuilder] = useState(false);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [activeViewName, setActiveViewName] = useState("All leads");
  const [hydrated, setHydrated] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const loadIdRef = useRef(0);

  // Debounce search: 1 request per pause, not per keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  async function load() {
    const myId = ++loadIdRef.current;
    try {
      const params = new URLSearchParams();
      params.set("limit", String(pageSize));
      params.set("offset", String(page * pageSize));
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (stageFilter !== "all") params.set("stage", stageFilter);
      if (enqFilter !== "all") params.set("enq_status", enqFilter);
      if (followFilter !== "all") params.set("follow_up_status", followFilter);
      if (monthFilter !== "all") params.set("month", monthFilter);
      const { data, headers } = await apiWithHeaders<Lead[] | { leads?: Lead[]; items?: Lead[] }>(`/leads?${params.toString()}`);
      if (loadIdRef.current !== myId) return;
      const list = Array.isArray(data) ? data : (data as { leads?: Lead[]; items?: Lead[] }).leads ?? (data as { leads?: Lead[]; items?: Lead[] }).items ?? [];
      setLeads(list);
      const t = headers.get("X-Total-Count");
      if (t) setTotal(parseInt(t, 10));
      setError("");
    } catch {
      if (loadIdRef.current !== myId) return;
      setError("Could not load leads.");
    } finally {
      if (loadIdRef.current === myId) setLoaded(true);
    }
  }

  useEffect(() => { load(); }, [page, pageSize, debouncedSearch, stageFilter, enqFilter, followFilter, monthFilter]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(GRID_STORAGE_KEY);
      if (raw) {
        const config = JSON.parse(raw);
        if (Array.isArray(config.columnOrder)) {
          const filtered = (config.columnOrder as string[]).filter((k) => BASE_ORDER.includes(k));
          const merged = [...filtered, ...BASE_ORDER.filter((k) => !filtered.includes(k))];
          setColumnOrder(merged);
        }
        if (Array.isArray(config.hiddenCols)) setHiddenCols(new Set((config.hiddenCols as string[]).filter((k) => BASE_ORDER.includes(k))));
        if (Array.isArray(config.sortColumns)) setSortColumns(config.sortColumns);
        if (Array.isArray(config.savedViews)) setSavedViews(config.savedViews);
      }
    } catch { /* Ignore invalid/stale local preferences. */ }
    setHydrated(true);
  }, []);

    useEffect(() => {
    (async () => {
      try {
        const rows = await api("/leads/saved-views") as { filters: SavedView }[];
        const fromDb = rows.map((r) => r.filters).filter(Boolean);
        if (fromDb.length) {
          setSavedViews((prev) => {
            const names = new Set(prev.map((v) => v.name));
            return [...prev, ...fromDb.filter((v) => !names.has(v.name))];
          });
        }
      } catch {}
    })();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(GRID_STORAGE_KEY, JSON.stringify({ columnOrder, hiddenCols: [...hiddenCols], sortColumns, savedViews }));
    } catch { /* Browser storage may be unavailable or full. */ }
  }, [columnOrder, hiddenCols, sortColumns, savedViews, hydrated]);

  useEffect(() => { setPage(0); setSelectedRows(new Set()); }, [debouncedSearch, pageSize, monthFilter, stageFilter, enqFilter, followFilter, advancedFilters]);

  useEffect(() => {
    if (!modalOpen && !showColumnPicker && !showExportMenu) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setModalOpen(false); setShowColumnPicker(false); setShowExportMenu(false); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [modalOpen, showColumnPicker, showExportMenu]);

  // Months: last 12 months from today, not from current page
  const months = useMemo(() => {
    const out: string[] = [];
    const d = new Date();
    for (let i = 0; i < 12; i++) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      out.push(`${y}-${m}`);
      d.setMonth(d.getMonth() - 1);
    }
    return out;
  }, []);

  // Server already filters by search/stage/enq/follow/month. Only advanced filters run here (client-only for now).
  const visible = useMemo(() => leads.filter((item) => {
    return advancedFilters.every((filter) => {
      if (filter.operator !== "is_empty" && filter.operator !== "is_not_empty" && filter.value.trim() === "") return true;
      const raw = (item as unknown as Record<string, unknown>)[filter.field];
      const actual = raw == null ? "" : String(raw).toLowerCase();
      const expected = filter.value.toLowerCase();
      if (filter.operator === "is_empty") return actual.trim() === "";
      if (filter.operator === "is_not_empty") return actual.trim() !== "";
      if (filter.operator === "equals") return actual === expected;
      if (filter.operator === "not_equals") return actual !== expected;
      if (filter.operator === "starts_with") return actual.startsWith(expected);
      return actual.includes(expected);
    });
  }), [leads, advancedFilters]);

  const gridRows = useMemo(() => {
    const list = [...visible];
    const sorts = sortColumns;
    if (sorts.length === 0) {
      list.sort((a, b) => b.id - a.id);
    } else {
      for (let i = sorts.length - 1; i >= 0; i--) {
        const { columnKey, direction } = sorts[i];
        list.sort((a, b) => {
          const av = (a as unknown as Record<string, unknown>)[columnKey];
          const bv = (b as unknown as Record<string, unknown>)[columnKey];
          if (av == null && bv == null) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          if (columnKey === "estimated_value") {
            const an = Number(av);
            const bn = Number(bv);
            if (!Number.isNaN(an) && !Number.isNaN(bn)) return direction === "ASC" ? an - bn : bn - an;
          }
          if (typeof av === "number" && typeof bv === "number") return direction === "ASC" ? av - bv : bv - av;
          const cmp = String(av).localeCompare(String(bv));
          return direction === "ASC" ? cmp : -cmp;
        });
      }
    }
    return list;
  }, [visible, sortColumns]);

  // FIX: No second slice. Server already returned only this page. Slicing again made Page 2 empty.
  const gridPageRows = gridRows;
  const rows = gridRows;

  function openNewModal() {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setModalOpen(true);
  }

  function toggleLeadDetails(id: number) {
    setExpandedLeads((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

    function toPayload(f: typeof emptyForm) {
    const ev = f.estimated_value === "" ? null : Number(f.estimated_value);
    const nextDate = f.next_follow_up_date || f.follow_up_date || null;
    return {
      inquiry_date: f.inquiry_date || today(),
      name: f.name,
      full_name: f.name,
      contact_name: f.name,
      phone: f.phone,
      contact_details: f.phone,
      email: f.email || null,
      problem_snapshot: f.problem_snapshot || null,
      source: (f.source || "MANUAL").toUpperCase(),
      stage: f.status,
      status: f.status,
      follow_up_status: f.follow_up_status,
      enq_status: f.enq_status,
      inq_status: f.enq_status,
      follow_up_date: nextDate,
      next_follow_up_date: nextDate,
      estimated_value: ev == null || Number.isNaN(ev) ? null : ev,
      assigned_to: f.assigned_to || null,
      notes: f.notes || null,
      remark: f.notes || null,
      client_id: DEFAULT_CLIENT_ID,
    };
  }

  async function saveNew() {
    if (!newForm.name.trim() && !newForm.phone.trim()) {
      setError("Add a name or phone in the top row.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api("/leads", { method: "POST", body: JSON.stringify(toPayload(newForm)) });
      setNewForm(emptyForm);
      setPage(0);
      await load();
    } catch {
      setError("Could not save lead.");
    } finally {
      setSaving(false);
    }
  }

  function openEdit(lead: Lead) {
    setEditing(lead);
    setForm({
      inquiry_date: (lead.inquiry_date ?? "").slice(0, 10),
      name: getName(lead),
      phone: getPhone(lead),
      email: lead.email ?? "",
      problem_snapshot: lead.problem_snapshot ?? "",
      source: (lead.source ?? "MANUAL").toUpperCase(),
      status: getStage(lead),
      follow_up_status: lead.follow_up_status ?? "Pending",
      enq_status: getInqStatus(lead),
      next_follow_up_date: getFollowUpDate(lead),
      estimated_value: lead.estimated_value == null ? "" : String(lead.estimated_value),
      assigned_to: lead.assigned_to ?? "",
      follow_up_date: getFollowUpDate(lead),
      notes: lead.notes ?? lead.remark ?? "",
    });
    setError("");
    setModalOpen(true);
  }

  async function save() {
    if (!form.name.trim() && !form.phone.trim()) {
      setError("Add a name or phone.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = toPayload(form);
      if (editing) await api(`/leads/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      else await api("/leads", { method: "POST", body: JSON.stringify(payload) });
      setModalOpen(false);
      await load();
    } catch {
      setError("Could not save lead.");
    } finally {
      setSaving(false);
    }
  }

  async function changeField(lead: Lead, patch: Record<string, unknown>) {
    try {
      await api(`/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify(patch) });
      setLeads((prev) => prev.map((item) => (item.id === lead.id ? { ...item, ...patch } : item)));
    } catch {
      setError("Could not change lead.");
    }
  }

  async function changeStage(lead: Lead, status: string) {
    await changeField(lead, { stage: status, status });
  }

  async function remove(lead: Lead) {
    if (!window.confirm(`Delete ${lead.name || lead.phone || "this lead"}?`)) return;
    try {
      await api(`/leads/${lead.id}`, { method: "DELETE" });
      await load();
    } catch {
      setError("Could not delete lead.");
    }
  }

  async function deleteSelected() {
    if (selectedRows.size === 0) return;
    const toDelete = [...selectedRows];
    if (!window.confirm(`Delete ${toDelete.length} selected leads?`)) return;
    try {
      await Promise.all(toDelete.map((id) => api(`/leads/${id}`, { method: "DELETE" })));
      setSelectedRows(new Set());
      await load();
    } catch {
      setError("Could not delete selected leads.");
    }
  }

  async function handleGridRowsChange(updatedRows: Lead[], { indexes }: { indexes: number[] }) {
    const items: { id: number; patch: Record<string, unknown> }[] = [];
    const patchesById = new Map<number, Record<string, unknown>>();
    for (const idx of indexes) {
      const updated = updatedRows[idx];
      const original = leads.find((l) => l.id === updated.id);
      if (!original) continue;
      const patch: Record<string, unknown> = {};
      (Object.keys(updated) as (keyof Lead)[]).forEach((k) => {
        if (k === "id") return;
        if (updated[k] !== original[k]) {
          if (k === "estimated_value") {
            const n = updated[k] === "" || updated[k] == null ? null : Number(updated[k]);
            patch[k] = n != null && Number.isNaN(n) ? null : n;
          } else patch[k] = updated[k];
        }
      });
      syncPatch(patch);
      if (Object.keys(patch).length === 0) continue;
      items.push({ id: updated.id, patch });
      patchesById.set(updated.id, patch);
    }
    if (items.length === 0) return;
    setLeads((prev) => prev.map((item) => patchesById.has(item.id) ? { ...item, ...(patchesById.get(item.id) as Record<string, unknown>) } : item));
    try {
      await api(`/leads/batch-patch`, { method: "POST", body: JSON.stringify({ items }) });
    } catch {
      setError("Could not save cells — reload to see saved value.");
      await load();
    }
  }

  function handleColumnsReorder(sourceKey: string, targetKey: string) {
    setColumnOrder((prev) => {
      const next = [...prev];
      const s = next.indexOf(sourceKey);
      const t = next.indexOf(targetKey);
      if (s === -1 || t === -1) return prev;
      const [moved] = next.splice(s, 1);
      next.splice(t, 0, moved);
      return next;
    });
  }

  function toggleHidden(key: string) {
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function resetColumns() {
    setColumnOrder(BASE_ORDER);
    setHiddenCols(new Set());
    setSortColumns([{ columnKey: "id", direction: "DESC" }]);
  }

  function clearFilters() {
    setMonthFilter("all"); setStageFilter("all"); setEnqFilter("all"); setFollowFilter("all"); setSearch(""); setAdvancedFilters([]);
    setActiveViewName("All leads");
  }

  async function saveCurrentView() {
    const name = window.prompt("Name this view:");
    if (!name?.trim()) return;
    const viewConfig: SavedView = { name: name.trim(), search, monthFilter, stageFilter, enqFilter, followFilter, advancedFilters, sortColumns, columnOrder, hiddenCols: [...hiddenCols] };
    setSavedViews((prev) => [...prev.filter((v) => v.name !== viewConfig.name), viewConfig]);
    setActiveViewName(viewConfig.name);
    try {
      await api("/leads/saved-views", { method: "POST", body: JSON.stringify({ name: viewConfig.name, filters: viewConfig }) });
      setExportMsg(`Saved view "${viewConfig.name}"`);
    } catch {}
  }

  function applySavedView(name: string) {
    if (name === "All leads") { clearFilters(); setSortColumns([{ columnKey: "id", direction: "DESC" }]); setColumnOrder(BASE_ORDER); setHiddenCols(new Set()); return; }
    const saved = savedViews.find((v) => v.name === name);
    if (!saved) return;
    setSearch(saved.search); setMonthFilter(saved.monthFilter); setStageFilter(saved.stageFilter); setEnqFilter(saved.enqFilter); setFollowFilter(saved.followFilter);
    setAdvancedFilters(saved.advancedFilters || []); setSortColumns(saved.sortColumns); setColumnOrder(saved.columnOrder); setHiddenCols(new Set(saved.hiddenCols)); setActiveViewName(name);
  }

  async function deleteSavedView() {
    if (activeViewName === "All leads") return;
    const nameToDelete = activeViewName;
    setSavedViews((prev) => prev.filter((v) => v.name !== nameToDelete));
    setActiveViewName("All leads");
    try {
      await api(`/leads/saved-views/${encodeURIComponent(nameToDelete)}`, { method: "DELETE" });
    } catch { /* Server may not have DELETE yet, local delete already done */ }
  }

  function addAdvancedFilter() {
    setAdvancedFilters((prev) => [...prev, { id: Date.now(), field: "name", operator: "contains", value: "" }]);
  }

  function buildExportRows() {
    return gridRows.map((l) => [
      enqId(l.id),
      (l.inquiry_date ?? "").slice(0, 10),
      getName(l),
      getPhone(l),
      l.email ?? "",
      l.problem_snapshot ?? "",
      (l.source ?? "MANUAL").toUpperCase(),
      getStage(l),
      l.follow_up_status ?? "",
      getFollowUpDate(l),
      getInqStatus(l),
      getFollowUpDate(l),
      l.estimated_value ?? "",
      l.notes ?? l.remark ?? "",
    ]);
  }

  function downloadFile(filename: string, content: string, type: string) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportMsg(`Exported ${total} leads.`);
  }

  // SERVER EXPORT — uses /leads/export/csv from backend
  async function exportCSV() {
    try {
      const params = new URLSearchParams();
      if (stageFilter !== "all") params.set("stage", stageFilter);
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (enqFilter !== "all") params.set("enq_status", enqFilter);
      if (followFilter !== "all") params.set("follow_up_status", followFilter);
      if (monthFilter !== "all") params.set("month", monthFilter);
      const url = `${getApiBase()}/leads/export/csv?${params.toString()}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("server export failed");
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = "leads.csv";
      a.click();
      URL.revokeObjectURL(blobUrl);
      setExportMsg(`Exported ${total} leads from server.`);
      setShowExportMenu(false);
    } catch {
      // Fallback to client-side export if server not reachable
      const headers = ["#ID", "Inquiry Date", "Full Name", "Contact Details", "Email", "Problem Snapshot", "Source", "Stage", "Follow-Up Status", "Follow-UP Date (Auto Read)", "Inq Status", "Next Follow-UP Date", "Estimated Value", "Remark / Note"];
      const lines = [headers.map(csvCell).join(","), ...buildExportRows().map((r) => r.map(csvCell).join(","))];
      downloadFile("lyra-leads.csv", lines.join("\n"), "text/csv;charset=utf-8");
      setShowExportMenu(false);
    }
  }
  
  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await fetch(`${getApiBase()}/leads/import/csv`, { method: "POST", body: fd, credentials: "include" });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setExportMsg(`Imported ${data.imported} leads${data.errors?.length ? `, ${data.errors.length} errors` : ""}.`);
      if (data.errors?.length) setError(`Import errors: ${data.errors.slice(0, 3).join(" | ")}`);
      await load();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "check file";
      setError(`Could not import CSV: ${msg}`);
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = "";
    }
  }

  const baseColumns: Column<Lead>[] = [
    { key: "id", name: "#ID", width: 80, frozen: true, editable: false, sortable: true, resizable: true, draggable: false, renderCell: ({ row }) => <strong style={{ fontSize: 12 }}><em>{enqId(row.id)}</em></strong> },
    { key: "inquiry_date", name: "Inquiry Date", width: 112, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 11, whiteSpace: "nowrap" }}>{(row.inquiry_date ?? "").slice(0, 10) || "—"}</span>, renderEditCell: DateEditor },
    { key: "name", name: "Full Name", width: 148, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <strong style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }} title={getName(row)}>{getName(row) || "Unnamed"}</strong>, renderEditCell: renderTextEditor },
    { key: "phone", name: "Contact Details", width: 122, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 12 }}>{getPhone(row) || "—"}</span>, renderEditCell: renderTextEditor },
    { key: "email", name: "Email", width: 168, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }} title={row.email ?? ""}>{row.email || "—"}</span>, renderEditCell: renderTextEditor },
    { key: "problem_snapshot", name: "Problem Snapshot", width: 208, editable: true, sortable: false, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }} title={row.problem_snapshot ?? ""}>{row.problem_snapshot || "—"}</span>, renderEditCell: renderTextEditor },
    { key: "source", name: "Source", width: 98, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={pillStyle((row.source || "MANUAL").toUpperCase(), "source")}>{(row.source || "MANUAL").toUpperCase()}</span>, renderEditCell: makeSelectEditor(SOURCE_OPTIONS) },
    { key: "status", name: "Stage", width: 132, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={pillStyle(getStage(row), "stage")}>{getStage(row)}</span>, renderEditCell: makeSelectEditor(STAGES) },
    { key: "follow_up_status", name: "Follow-Up Status", width: 128, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={pillStyle(row.follow_up_status ?? "Pending", "follow")}>{row.follow_up_status ?? "Pending"}</span>, renderEditCell: makeSelectEditor(FOLLOW_UP_STATUSES) },
    { key: "follow_up_date", name: "Follow-Up Date", width: 112, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 11, whiteSpace: "nowrap" }}>{getFollowUpDate(row) || "—"}</span>, renderEditCell: DateEditor },
    { key: "enq_status", name: "Inq Status", width: 108, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={pillStyle(getInqStatus(row), "enq")}>{getInqStatus(row)}</span>, renderEditCell: makeSelectEditor(ENQ_STATUSES) },
    { key: "next_follow_up_date", name: "Next Follow-Up", width: 114, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 11, whiteSpace: "nowrap" }}>{getFollowUpDate(row) || "—"}</span>, renderEditCell: DateEditor },
    { key: "estimated_value", name: "Estimated Value", width: 102, editable: true, sortable: true, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 12 }}>{row.estimated_value == null || row.estimated_value === "" ? "—" : String(row.estimated_value)}</span>, renderEditCell: renderTextEditor },
    { key: "notes", name: "Remark / Note", width: 208, editable: true, sortable: false, resizable: true, draggable: true, renderCell: ({ row }) => <span style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }} title={row.notes ?? row.remark ?? ""}>{row.notes ?? row.remark ?? "—"}</span>, renderEditCell: renderTextEditor },
    { key: "actions", name: "Actions", width: 92, editable: false, sortable: false, resizable: true, draggable: false, renderCell: ({ row }) => (<span style={{ display: "inline-flex", gap: 6 }}><button title="Edit" onClick={(e) => { e.stopPropagation(); openEdit(row); }} style={{ width: 26, height: 26, border: "1px solid #fecaca", borderRadius: 6, background: "#fff", cursor: "pointer", color: "#dc2626" }}>✏</button><button title="Delete" onClick={(e) => { e.stopPropagation(); remove(row); }} style={{ width: 26, height: 26, border: "1px solid #e5e7eb", borderRadius: 6, background: "#fff", cursor: "pointer" }}>🗑</button></span>) },
  ];

  const orderedBase = columnOrder.map((k) => baseColumns.find((c) => c.key === k)).filter((c): c is Column<Lead> => Boolean(c));
  const gridColumns: Column<Lead>[] = [SelectColumn as unknown as Column<Lead>, ...orderedBase.filter((c) => !hiddenCols.has(String(c.key)))];

  return <div className="page leads-full">
    <style>{`
      .leads-full { max-width: none !important; width: 100% !important; margin: 0 !important; transform: none !important; padding: 10px 10px 10px 10px !important; box-sizing: border-box !important; height: auto !important; min-height: 0 !important; display: block !important; overflow: visible !important; }
      .leads-shell { margin: 0 2px 0 10px !important; background: #fff; border: 1px solid #eef1f4; border-radius: 12px; padding: 12px 14px 12px 14px; box-sizing: border-box; overflow: visible; }
      .leads-sticky-top { flex-shrink: 0; background: #fff; padding: 2px 6px 6px 6px; border-bottom: 1px solid #eef1f4; overflow: visible; }
      .leads-page-head { display: flex !important; justify-content: space-between !important; align-items: center !important; gap: 12px; margin: 0 0 8px !important; padding: 4px 0 0 6px !important; min-height: 48px !important; overflow: visible !important; box-sizing: border-box !important; }
      .leads-page-head > div:first-child { display: flex; flex-direction: column; justify-content: center; min-width: 0; padding-left: 2px; }
      .leads-eyebrow { display: block !important; font-size: 10px; letter-spacing: 0.06em; font-weight: 700; color: #0f766e; line-height: 1.4; white-space: normal; overflow: visible; }
      .leads-page-head h1 { margin: 3px 0 2px !important; font-size: 20px; line-height: 1.2; letter-spacing: 0; font-weight: 700; color: #111827; white-space: normal; overflow: visible; }
      .leads-page-head p { margin: 0 !important; font-size: 12px; line-height: 1.4; color: #6b7280; white-space: normal; }
      .leads-page-head .button.primary { height: 32px !important; padding: 0 12px !important; font-size: 12px; display: inline-flex !important; align-items: center !important; justify-content: center !important; gap: 6px; border-radius: 7px; white-space: nowrap; align-self: center !important; box-sizing: border-box !important; flex-shrink: 0; }
      .leads-page-head .button.primary svg { color: #fff !important; }
      .leads-full .toolbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 5px 0; margin: 0; }
      .leads-top { justify-content: flex-start !important; gap: 10px !important; flex-wrap: nowrap !important; height: 32px !important; align-items: center !important; box-sizing: border-box !important; padding-left: 6px !important; }
      .leads-top .search-box { min-width: 240px; flex: 0 1 420px; height: 32px !important; min-height: 32px !important; display: flex !important; align-items: center !important; gap: 7px; padding: 0 10px !important; box-sizing: border-box !important; }
      .leads-top .search-box svg { color: #0f766e; flex-shrink: 0; }
      .leads-top .search-box input { height: 30px !important; font-size: 12.5px; border: 0; outline: 0; width: 100%; background: transparent; box-sizing: border-box !important; }
      .leads-count-inline { height: 32px !important; display: inline-flex !important; align-items: center !important; font-size: 12px; color: #6b7280; font-weight: 500; white-space: nowrap; line-height: 1; flex-shrink: 0; box-sizing: border-box !important; }
      .leads-top-actions { display: flex !important; align-items: stretch !important; gap: 6px !important; margin-left: auto; flex-shrink: 0; height: 32px !important; box-sizing: border-box !important; }
      .leads-top-actions .button { height: 32px !important; min-height: 32px !important; padding: 0 10px !important; font-size: 12px; font-weight: 600; display: inline-flex !important; align-items: center !important; justify-content: center !important; gap: 5px; border-radius: 7px; line-height: 1; white-space: nowrap; box-sizing: border-box !important; }
      .leads-top-actions .button svg { color: #0f766e; }
      .leads-view-switch { display: inline-flex !important; gap: 2px !important; padding: 2px !important; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; flex-shrink: 0; height: 32px !important; min-height: 32px !important; align-items: stretch !important; box-sizing: border-box !important; background: #fff; }
      .leads-view-switch button { display: inline-flex !important; align-items: center !important; justify-content: center !important; gap: 6px; padding: 0 9px !important; border: 0; border-radius: 6px; background: transparent; color: var(--muted-foreground, #6b7280); cursor: pointer; font-size: 12px; line-height: 1; height: 28px !important; min-height: 28px !important; box-sizing: border-box !important; }
      .leads-view-switch button.active { background: var(--surface, #f3f4f6); color: var(--foreground, #111827); font-weight: 600; }
      .leads-view-switch button svg { color: #0f766e; }
      .leads-control-line { flex-wrap: wrap !important; overflow-x: visible; overflow-y: visible; scrollbar-width: thin; padding: 12px 6px 14px 10px !important; gap: 14px; row-gap: 12px; column-gap: 16px; justify-content: space-between; margin-top: 2px; }
      .leads-control-line label { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; color: #475569; white-space: nowrap; flex-shrink: 0; }
      .leads-control-line select { font-size: 12px; height: 30px; padding: 0 10px; border: 1px solid var(--border, #e5e7eb); border-radius: 7px; background: var(--card, #fff); font-weight: 500; color: #111827; min-width: 112px; }
      .leads-control-line .button { height: 30px; padding: 0 12px; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; border-radius: 7px; line-height: 1; white-space: nowrap; flex-shrink: 0; }
      .leads-control-line .button svg { color: #0f766e; }
      .leads-sep { width: 1px; height: 22px; background: #e5e7eb; flex-shrink: 0; margin: 0 2px; }
      .leads-export-wrap { position: relative; flex-shrink: 0; height: 32px; display: flex; align-items: stretch; }
      .leads-export-menu { position: absolute; top: 34px; left: 0; z-index: 30; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 4px; box-shadow: 0 10px 28px rgba(0,0,0,0.12); min-width: 178px; display: grid; gap: 2px; }
      .leads-export-menu button { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; border: 0; background: transparent; padding: 7px 8px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; color: #111827; height: auto !important; }
      .leads-export-menu button:hover { background: #f8fafc; }
      .leads-export-menu button svg { color: #0f766e; }
      .leads-export-menu small { display: block; font-weight: 400; color: #6b7280; font-size: 11px; }
      .leads-export-backdrop { position: fixed; inset: 0; z-index: 25; }
      .leads-col-picker-backdrop { position: fixed; inset: 0; z-index: 19; background: transparent; }
      .leads-col-picker { position: absolute; top: 34px; right: 0; z-index: 20; background: var(--card, #fff); border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 8px 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.08); min-width: 220px; }
      .leads-col-picker label { display: flex; gap: 8px; align-items: center; padding: 3px 0; font-size: 12px; cursor: pointer; }
      .leads-filter-builder { display: grid; gap: 7px; padding: 10px; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; background: var(--card, #fff); margin: 4px 0 2px; }
      .leads-filter-row { display: grid; grid-template-columns: minmax(130px, 1fr) minmax(130px, 1fr) minmax(140px, 1.4fr) auto; gap: 6px; align-items: center; }
      .leads-filter-row .input { min-width: 0; font-size: 12px; height: 30px; }
      .leads-airtable-wrap { border: 1px solid var(--border, #e5e7eb); border-radius: 10px; overflow: hidden; background: var(--card, #fff); box-shadow: 0 1px 3px rgba(0,0,0,0.04); display: flex; flex-direction: column; flex: none; height: auto; min-height: 0; margin-top: 8px; }
      .leads-add-row { flex-shrink: 0; display: flex; gap: 4px; overflow-x: hidden; padding: 5px 6px; border-bottom: 1px solid var(--border, #e5e7eb); background: #fcfcfd; align-items: center; flex-wrap: nowrap; }
      .leads-add-row .input { flex: 1 1 0; min-width: 0; width: auto; font-size: 11px; height: 28px; padding: 0 5px; box-sizing: border-box; }
      .leads-add-row .input.wide { flex: 1.4 1 0; min-width: 0; }
      .leads-add-row select.input { flex: 0 0 76px; min-width: 0; padding: 0 4px; }
      .leads-add-plus { flex: 0 0 28px; width: 28px; height: 28px; min-width: 28px; border: 0; border-radius: 7px; background: #1e3a8a; color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; padding: 0; }
      .leads-add-save { flex: 0 0 28px; width: 28px; height: 28px; min-width: 28px; border: 0; border-radius: 7px; background: #16a34a; color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; padding: 0; }
      .leads-add-plus svg, .leads-add-save svg { color: #fff !important; }
      .leads-modal-grid input[type="date"], .leads-full input[type="date"] { font-size: 11px !important; padding: 0 4px !important; min-width: 128px !important; letter-spacing: -0.01em; box-sizing: border-box !important; }
      .leads-add-row input[type="date"] { font-size: 11px !important; padding: 0 4px !important; width: 86px !important; min-width: 86px !important; max-width: 86px !important; letter-spacing: -0.01em; box-sizing: border-box !important; }
      .leads-full input[type="date"]::-webkit-calendar-picker-indicator { width: 12px !important; height: 12px !important; margin-left: 2px !important; opacity: 0.6; }
      .leads-full input[type="date"]::-webkit-datetime-edit { font-size: 11px !important; padding: 0 !important; }
      .leads-grid-scroll { height: 480px; max-height: 58vh; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
      .leads-grid-scroll .rdg { flex: 1; min-height: 0; }
      .leads-full .rdg { --rdg-background-color: #fff; --rdg-header-background-color: #f8fafc; --rdg-row-hover-background-color: #f8fafc; --rdg-selection-color: #dbeafe; --rdg-border-color: #e9edf2; font-size: 12.5px; border: 0; }
      .leads-full .rdg-header-row { font-size: 11px !important; font-weight: 600 !important; letter-spacing: 0.01em; color: #475569; height: 28px !important; position: sticky !important; top: 0; z-index: 3; background: #f8fafc; }
      .leads-full .rdg-header-cell { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; padding: 0 8px !important; }
      .leads-full .rdg-row { height: 32px !important; }
      .leads-full .rdg-cell { border-right: 1px solid #edf0f3; border-bottom: 1px solid #edf0f3; padding: 0 8px !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 32px; }
      .leads-full .rdg-cell[aria-selected="true"] { box-shadow: inset 0 0 0 1px #2563eb; }
      .leads-grid-foot { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 7px 12px; border-top: 1px solid var(--border, #e5e7eb); background: #fff; }
      .leads-grid-foot .leads-hint { font-size: 11px; color: #6b7280; }
      .lead-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: 10px; width: 100%; margin-top: 8px; overflow-y: auto; flex: none; min-height: 0; padding-bottom: 4px; }
      .lead-card { min-width: 0; border: 1px solid var(--border, #e5e7eb); border-radius: 10px; padding: 10px 12px; background: var(--card, #fff); display: flex; flex-direction: column; gap: 6px; }
      .lead-card-head, .lead-card-meta, .lead-card-contact, .lead-card-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
      .lead-card-meta, .lead-card-muted { color: var(--muted-foreground, #6b7280); font-size: 12px; }
      .lead-card-contact { justify-content: flex-start; flex-wrap: wrap; font-size: 12px; }
      .lead-card-contact span { display: inline-flex; align-items: center; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
      .lead-card-problem { font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
      .lead-card-footer { padding-top: 6px; border-top: 1px solid var(--border, #e5e7eb); }
      .lead-card-details { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 12px; font-size: 12px; }
      .lead-card-details span { min-width: 0; overflow-wrap: anywhere; }
      .lead-card-actions { display: flex; align-items: center; gap: 5px; }
      .lead-card .input { max-width: 150px; padding: 4px 7px; font-size: 11px; height: 20px; min-height: 20px; border-radius: 999px; box-sizing: border-box; }
      .leads-modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); display: flex; align-items: flex-start; justify-content: center; padding: 24px 16px; z-index: 50; overflow-y: auto; }
      .leads-modal { background: var(--card, #fff); border-radius: 12px; width: min(720px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.22); }
      .leads-modal-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 14px 18px 10px; border-bottom: 1px solid var(--border, #e5e7eb); }
      .leads-modal-head h3 { margin: 0; font-size: 16px; line-height: 1.25; }
      .leads-modal-head p { margin: 2px 0 0; font-size: 12px; color: var(--muted-foreground, #6b7280); }
      .leads-modal-x { border: 0; background: #f3f4f6; border-radius: 8px; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
      .leads-modal-body { padding: 14px 18px; overflow-y: auto; overflow-x: hidden; }
      .leads-modal-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      .leads-modal-grid .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12.5px; font-weight: 600; color: #334155; }
      .leads-modal-grid .field-wide { grid-column: span 2; }
      .leads-modal-grid .input { width: 100%; box-sizing: border-box; font-size: 13px; font-weight: 400; padding: 7px 10px; height: 34px; }
      .leads-modal-grid textarea.input { height: auto; }
      .leads-modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 18px; border-top: 1px solid var(--border, #e5e7eb); background: var(--card, #fff); }
      .leads-modal-foot .button { height: 32px; padding: 0 12px; font-size: 12.5px; }
      @media (max-width: 720px) { .leads-filter-row { grid-template-columns: 1fr 1fr; } .leads-modal-grid { grid-template-columns: 1fr; } .leads-modal-grid .field-wide { grid-column: span 1; } .leads-shell { margin-left: 2px !important; padding-left: 10px !important; padding-right: 10px !important; } .leads-airtable-wrap { min-height: 420px; } .leads-top { flex-wrap: wrap !important; height: auto !important; } .leads-control-line { justify-content: flex-start; } }
      @media (max-width: 640px) { .lead-cards { grid-template-columns: 1fr; } .lead-card-details { grid-template-columns: 1fr; } }
    `}</style>
    <div className="leads-shell">
    <div className="leads-sticky-top">
      <div className="leads-page-head">
        <div>
          <div className="leads-eyebrow">LYRA · ENQUIRY</div>
          <h1>View All Enquiry</h1>
          <p>Manage and track your leads.</p>
        </div>
        <button className="button primary" onClick={openNewModal}><Plus size={16} /> New Lead</button>
      </div>

      <div className="toolbar leads-top">
        <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, phone, email, problem, remark..." /></label>
        <span className="leads-count-inline">{total} leads · Newest first · 15 / page</span>
        <div className="leads-top-actions">
          <input ref={importRef} type="file" accept=".csv" hidden onChange={handleImportFile} />
          <button className="button" type="button" onClick={() => importRef.current?.click()} disabled={importing}><Upload size={14} /> {importing ? "Importing..." : "Import CSV"}</button>
          <div className="leads-export-wrap">
            <button className="button" type="button" onClick={() => setShowExportMenu((v) => !v)}><Download size={14} /> Export <ChevronDown size={14} /></button>
            {showExportMenu && <><div className="leads-export-backdrop" onClick={() => setShowExportMenu(false)} /><div className="leads-export-menu">
              <button type="button" onClick={() => { exportCSV(); }}><Download size={14} /><span>CSV<small>From server</small></span></button>
            </div></>}
          </div>
          <button className="button" type="button" onClick={saveCurrentView}>Save view</button>
          {activeViewName !== "All leads" && <button className="button" type="button" onClick={deleteSavedView}>Delete view</button>}
          <div className="leads-view-switch" aria-label="Lead view">
            <button type="button" className={view === "table" ? "active" : ""} onClick={() => setView("table")}><Table2 size={14} /> Spreadsheet</button>
            <button type="button" className={view === "cards" ? "active" : ""} onClick={() => setView("cards")}><LayoutGrid size={14} /> Cards</button>
          </div>
        </div>
      </div>

      <div className="toolbar leads-control-line">
        <label>Month <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}><option value="all">All months</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
        <label>Stage <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}><option value="all">All stages</option>{STAGES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Inq Status <select value={enqFilter} onChange={(e) => setEnqFilter(e.target.value)}><option value="all">All Inquiry</option>{ENQ_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Follow-Up <select value={followFilter} onChange={(e) => setFollowFilter(e.target.value)}><option value="all">All follow-up</option>{FOLLOW_UP_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <button className="button" type="button" onClick={clearFilters}>Clear filters</button>
        <span className="leads-sep" />
        <button className="button" type="button" onClick={() => setShowColumnPicker((v) => !v)}>Columns ({BASE_ORDER.length - hiddenCols.size} / {BASE_ORDER.length})</button>
        <button className="button" type="button" onClick={resetColumns}>Reset columns</button>
        <button className="button" type="button" onClick={() => setShowFilterBuilder((v) => !v)}>Advanced filters {showFilterBuilder ? "• On" : ""}</button>
        <label>View <select value={activeViewName} onChange={(e) => applySavedView(e.target.value)}><option value="All leads">All leads</option>{savedViews.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}</select></label>
        {selectedRows.size > 0 && <><span style={{ fontSize: 12 }}>{selectedRows.size} selected</span><button className="button" type="button" onClick={deleteSelected}>Delete selected</button></>}
        {showColumnPicker && <><div className="leads-col-picker-backdrop" onClick={() => setShowColumnPicker(false)} /><div className="leads-col-picker">{baseColumns.map((c) => <label key={String(c.key)}><input type="checkbox" checked={!hiddenCols.has(String(c.key))} disabled={c.key === "id" || c.key === "actions"} onChange={() => toggleHidden(String(c.key))} /> {c.name}</label>)}</div></>}
      </div>

      {view === "table" && showFilterBuilder && <div className="leads-filter-builder">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><strong style={{ fontSize: 12.5 }}>Advanced filters · Match all conditions</strong><button className="button" type="button" onClick={addAdvancedFilter}>+ Add condition</button></div>
        {advancedFilters.length === 0 && <span style={{ fontSize: 12, color: "var(--muted-foreground, #6b7280)" }}>No conditions yet — click + Add condition.</span>}
        {advancedFilters.map((filter) => <div className="leads-filter-row" key={filter.id}>
          <select className="input" value={filter.field} onChange={(e) => setAdvancedFilters((prev) => prev.map((f) => f.id === filter.id ? { ...f, field: e.target.value } : f))}>{baseColumns.filter((c) => c.key !== "actions").map((c) => <option key={String(c.key)} value={String(c.key)}>{c.name}</option>)}</select>
          <select className="input" value={filter.operator} onChange={(e) => setAdvancedFilters((prev) => prev.map((f) => f.id === filter.id ? { ...f, operator: e.target.value } : f))}><option value="contains">contains</option><option value="equals">is</option><option value="not_equals">is not</option><option value="starts_with">starts with</option><option value="is_empty">is empty</option><option value="is_not_empty">is not empty</option></select>
          {!['is_empty','is_not_empty'].includes(filter.operator) && <input className="input" value={filter.value} placeholder="Value" onChange={(e) => setAdvancedFilters((prev) => prev.map((f) => f.id === filter.id ? { ...f, value: e.target.value } : f))} />}
          <button className="button" type="button" onClick={() => setAdvancedFilters((prev) => prev.filter((f) => f.id !== filter.id))}>Remove</button>
        </div>)}
      </div>}

      {exportMsg && <Alert type="success">{exportMsg}</Alert>}
      {error && <Alert>{error}</Alert>}
    </div>

    {!loaded ? <TableSkeleton columns={15} /> : view === "cards" ? <div className="lead-cards">
      <button type="button" className="lead-card" onClick={openNewModal} style={{ alignItems: "center", justifyContent: "center", cursor: "pointer", minHeight: 110 }}><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Plus size={16} /> Add New Lead</span><span className="lead-card-muted">Opens the same form as Spreadsheet add</span></button>
      {rows.map((lead) => {
        const expanded = expandedLeads.has(lead.id);
        return <article className="lead-card" key={lead.id}>
          <div className="lead-card-head">
            <div style={{ minWidth: 0 }}>
              <strong>{getName(lead) || "Unnamed lead"}</strong>
              <div className="lead-card-meta">{enqId(lead.id)} · {(lead.inquiry_date ?? "").slice(0, 10) || "No inquiry date"} · {lead.source || "Unknown source"}</div>
            </div>
            <span style={pillStyle(getStage(lead), "stage")}>{getStage(lead)}</span>
          </div>
          <div className="lead-card-contact">
            {getPhone(lead) && <span><Phone size={13} />{getPhone(lead)}</span>}
            {lead.email && <span><Mail size={13} />{lead.email}</span>}
          </div>
          {lead.problem_snapshot && <div className="lead-card-problem">{lead.problem_snapshot}</div>}
          <div className="lead-card-footer">
            <span style={pillStyle(lead.follow_up_status || "Pending", "follow")}>{lead.follow_up_status || "Pending"}</span>
            <strong style={{ fontSize: 13 }}>{lead.estimated_value == null || lead.estimated_value === "" ? "—" : String(lead.estimated_value)}</strong>
          </div>
          {expanded && <div className="lead-card-details">
            <span><b>Inquiry:</b> {getInqStatus(lead)}</span>
            <span><b>Follow-up date:</b> {getFollowUpDate(lead) || "—"}</span>
            <span><b>Assigned to:</b> {lead.assigned_to || "—"}</span>
            <span><b>Email:</b> {lead.email || "—"}</span>
            <span style={{ gridColumn: "1 / -1" }}><b>Remark:</b> {lead.notes ?? lead.remark ?? "—"}</span>
          </div>}
          <div className="lead-card-actions">
            <button className="button" type="button" onClick={() => toggleLeadDetails(lead.id)}>{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{expanded ? "Less" : "More"}</button>
            <span style={{ flex: 1 }} />
            <select className="input" value={getStage(lead)} onChange={(event) => changeStage(lead, event.target.value)} aria-label={`Stage for ${getName(lead) || getPhone(lead)}`} style={pillStyle(getStage(lead), "stage")}>
              {STAGES.map((stage) => <option key={stage} value={stage}>{stage}</option>)}
            </select>
            <button className="button" type="button" onClick={() => openEdit(lead)}><Pencil size={14} /> Edit</button>
            <button className="button" type="button" onClick={() => remove(lead)} aria-label={`Delete ${getName(lead) || "lead"}`}><Trash2 size={14} /></button>
          </div>
        </article>;
      })}
      {gridRows.length > 0 && <div style={{ gridColumn: "1 / -1" }}><TablePager label={`${total} leads`} total={total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} /></div>}
    </div> : <div className="leads-airtable-wrap">
      <div className="leads-add-row">
        <button type="button" className="leads-add-plus" onClick={saveNew} disabled={saving} title="Add lead" aria-label="Add lead"><Plus size={16} /></button>
        <input className="input" type="date" value={newForm.inquiry_date} onChange={(e) => setNewForm({ ...newForm, inquiry_date: e.target.value })} />
        <input className="input" value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="Full Name" />
        <input className="input" value={newForm.phone} onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })} placeholder="Phone" />
        <input className="input wide" value={newForm.email} onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} placeholder="Email" />
        <input className="input wide" value={newForm.problem_snapshot} onChange={(e) => setNewForm({ ...newForm, problem_snapshot: e.target.value })} placeholder="Problem Snapshot" />
        <select className="input" value={newForm.source} onChange={(e) => setNewForm({ ...newForm, source: e.target.value })}>{SOURCE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <select className="input" value={newForm.status} onChange={(e) => setNewForm({ ...newForm, status: e.target.value })}>{STAGES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <select className="input" value={newForm.follow_up_status} onChange={(e) => setNewForm({ ...newForm, follow_up_status: e.target.value })}>{FOLLOW_UP_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <select className="input" value={newForm.enq_status} onChange={(e) => setNewForm({ ...newForm, enq_status: e.target.value })}>{ENQ_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <input className="input" type="date" value={newForm.next_follow_up_date} onChange={(e) => setNewForm({ ...newForm, next_follow_up_date: e.target.value })} />
        <input className="input" type="number" value={newForm.estimated_value} onChange={(e) => setNewForm({ ...newForm, estimated_value: e.target.value })} placeholder="Value" />
        <input className="input wide" value={newForm.notes} onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })} placeholder="Free text remark" />
        <button type="button" className="leads-add-save" onClick={saveNew} disabled={saving} title="Save" aria-label="Save"><Check size={16} /></button>
      </div>
      <div className="leads-grid-scroll">
        <DataGrid columns={gridColumns} rows={gridPageRows} onRowsChange={handleGridRowsChange} sortColumns={sortColumns} onSortColumnsChange={setSortColumns} defaultColumnOptions={{ resizable: true, draggable: true, sortable: true }} onColumnsReorder={handleColumnsReorder} selectedRows={selectedRows} onSelectedRowsChange={setSelectedRows} headerRowHeight={28} rowHeight={32} style={{ height: "100%" }} />
      </div>
      <div className="leads-grid-foot">
        <TablePager label={`${total} leads`} total={total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />
        <span className="leads-hint">Double-click to edit · Tab / arrows to navigate · Drag headers to reorder</span>
      </div>
    </div>}
    {loaded && gridRows.length === 0 && <EmptyState icon={<Users />} title={debouncedSearch ? "No matching leads" : "No leads yet"} description={debouncedSearch ? "Try a different search or clear filters." : "Add your first lead to get started."} action={undefined} />}
    </div>
    {modalOpen && <div className="leads-modal-backdrop" onClick={() => setModalOpen(false)}>
      <div className="leads-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="leads-modal-head"><div><h3>{editing ? "Edit lead" : "New lead"}</h3><p>Manage lead details.</p></div><button className="leads-modal-x" onClick={() => setModalOpen(false)} aria-label="Close"><X size={16} /></button></div>
        <div className="leads-modal-body">
          <div className="leads-modal-grid">
            <label className="field"><span>Inquiry Date</span><input className="input" type="date" value={form.inquiry_date} onChange={(e) => setForm({ ...form, inquiry_date: e.target.value })} /></label>
            <label className="field"><span>Full Name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>Contact Details</span><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="field"><span>Email</span><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="field"><span>Problem Snapshot</span><input className="input" value={form.problem_snapshot} onChange={(e) => setForm({ ...form, problem_snapshot: e.target.value })} placeholder="Free text problem snapshot" /></label>
            <label className="field"><span>Source</span><select className="input" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>{SOURCE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="field"><span>Stage</span><select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{STAGES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="field"><span>Follow-Up Status</span><select className="input" value={form.follow_up_status} onChange={(e) => setForm({ ...form, follow_up_status: e.target.value })}>{FOLLOW_UP_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="field"><span>Inq Status</span><select className="input" value={form.enq_status} onChange={(e) => setForm({ ...form, enq_status: e.target.value })}>{ENQ_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="field"><span>Next Follow-UP Date</span><input className="input" type="date" value={form.next_follow_up_date} onChange={(e) => setForm({ ...form, next_follow_up_date: e.target.value })} /></label>
            <label className="field"><span>Estimated Value</span><input className="input" type="number" value={form.estimated_value} onChange={(e) => setForm({ ...form, estimated_value: e.target.value })} /></label>
            <label className="field"><span>Assigned to</span><input className="input" value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })} /></label>
            <label className="field field-wide"><span>Remark / Note</span><textarea className="input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Free text remark" /></label>
          </div>
        </div>
        <div className="leads-modal-foot"><button className="button" onClick={() => setModalOpen(false)}>Cancel</button><button className="button primary" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save lead"}</button></div>
      </div>
    </div>}
  </div>;
}
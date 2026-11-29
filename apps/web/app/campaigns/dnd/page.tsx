"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { RefreshCw, Search, Download, Plus, ShieldOff } from "lucide-react";
import { api } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type DndRow = {
  id: number;
  agency_id?: string;
  client_id?: string | null;
  phone: string;
  reason?: string | null;
  source?: string | null;
  opted_out_at?: string | null;
};

const PAGE_SIZE = 15;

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

function formatSource(s?: string | null) {
  if (!s) return "—";
  const cleaned = s.replace(/_/g, " ").toLowerCase();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatDate(v?: string | null) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(d);
}

// High 3 — frontend normalize: strip spaces / dashes / brackets, keep leading +.
// Backend still re-normalizes to E.164 and enforces uniqueness (patch below).
function normalizePhone(raw: string) {
  let p = raw.trim().replace(/[\s\-().]/g, "");
  if (p.startsWith("+")) p = "+" + p.slice(1).replace(/\D/g, "");
  else p = p.replace(/\D/g, "");
  return p;
}
function isValidPhone(p: string) {
  const digits = p.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

// High 4 — CSV escape: quote every field, escape quotes, neutralize formula injection.
function escapeCsvField(v: string | null | undefined) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

export default function DndPage() {
  const [rows, setRows] = useState<DndRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);
  const [adminClients, setAdminClients] = useState<{ client_id: string; agent_name: string }[]>([]);
  const [selectedAdminClient, setSelectedAdminClient] = useState("");
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const requestIdRef = useRef(0);

  // Critical 1 — frontend: Super Admin must pick a client. No client = no load, no add.
  // Server still enforces tenant scope (backend patch below) — UI never trusts itself.
  const needsClient = isSuperAdmin && !selectedAdminClient;

  const load = useCallback(async (isFirst = false) => {
    const reqId = ++requestIdRef.current;
    if (isFirst) setLoading(true);
    else setRefreshing(true);
    setError("");
    try {
      if (needsClient) { if (requestIdRef.current === reqId) { setRows([]); } return; }
      const suffix = isSuperAdmin && selectedAdminClient ? `?client_id=${encodeURIComponent(selectedAdminClient)}` : "";
      const res = await api<DndRow[] | { suppression?: DndRow[] }>(`/broadcasts/suppression${suffix}`);
      if (requestIdRef.current !== reqId) return; // stale response — ignore
      const list = Array.isArray(res) ? res : res?.suppression || [];
      setRows(list);
    } catch (e) {
      if (requestIdRef.current !== reqId) return;
      setError(e instanceof Error ? e.message : "Could not load DND list.");
    } finally {
      if (requestIdRef.current === reqId) { setLoading(false); setRefreshing(false); }
    }
  }, [isSuperAdmin, selectedAdminClient, needsClient]);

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
        if (list.length > 0) { setAdminClients(list); setIsSuperAdmin(true); }
      })
      .catch(() => { if (!cancelled) { setAdminClients([]); setIsSuperAdmin(false); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { load(true); }, [load]);
  useEffect(() => { setPage(1); }, [search, selectedAdminClient]);

  async function addDnd() {
    const norm = normalizePhone(phone);
    if (!isValidPhone(norm)) { setPhoneError("Enter a valid phone — 10 to 15 digits, e.g. 919876543210"); return; }
    if (needsClient) { setPhoneError("Select a client first."); return; }
    if (adding) return;
    setPhoneError("");
    setAdding(true);
    setMessage(""); setMessageIsError(false);
    try {
      const suffix = isSuperAdmin && selectedAdminClient ? `?client_id=${encodeURIComponent(selectedAdminClient)}` : "";
      await api(`/broadcasts/suppression${suffix}`, {
        method: "POST",
        body: JSON.stringify({ phone: norm, reason: reason.trim() || "Manual DND" }),
      });
      setMessage(`Added ${norm} to DND (Opted Out).`);
      setPhone(""); setReason("");
      await load(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not add to DND.";
      // High 6 — duplicate feedback: backend returns 409 Already in DND
      setMessage(msg.toLowerCase().includes("already") ? `${norm} is already in DND (Opted Out).` : msg);
      setMessageIsError(true);
    } finally { setAdding(false); }
  }

  async function removeDnd(id: number) {
    // Critical 2 — removing is NOT re-opt-in. Consent must be recorded separately.
    if (!confirm("Remove from DND?\n\nThis only stops suppression. It does NOT grant marketing consent. Marketing consent must be recorded separately before messaging this number.")) return;
    setRemovingId(id);
    try {
      const suffix = isSuperAdmin && selectedAdminClient ? `?client_id=${encodeURIComponent(selectedAdminClient)}` : "";
      await api(`/broadcasts/suppression/${id}${suffix}`, { method: "DELETE" });
      // Optimistic — UI updates instantly, no full reload wait
      setRows((prev) => prev.filter((r) => r.id !== id));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not remove from DND.");
      setMessageIsError(true);
    } finally { setRemovingId(null); }
  }

  function exportCsv() {
    const header = ["Phone", "Reason", "Source", "Opted Out At"].map(escapeCsvField).join(",");
    const lines = filtered.map((r) => [r.phone, r.reason || "", r.source || "", r.opted_out_at || ""].map(escapeCsvField).join(","));
    const blob = new Blob([[header, ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "dnd-opted-out.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return r.phone.toLowerCase().includes(q) || (r.reason || "").toLowerCase().includes(q) || (r.source || "").toLowerCase().includes(q);
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (loading) return <TableSkeleton columns={6} />;

  return (
    <div style={{ width: "100%", boxSizing: "border-box", padding: "28px 24px 36px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <ShieldOff size={20} />
        <div>
          <h1 style={{ fontSize: 21, fontWeight: 650, margin: 0 }}>DND (Opted Out)</h1>
          <p style={{ margin: "4px 0 0", opacity: 0.7, fontSize: 13 }}>Numbers here never receive broadcasts. Broadcasts auto-exclude them.</p>
        </div>
        <div style={{ display: "flex", gap: 8, marginLeft: "auto", alignItems: "center" }}>
          {refreshing && <span style={{ fontSize: 12, opacity: 0.6 }}>Refreshing…</span>}
          <button type="button" onClick={() => load(false)} style={buttonStyle}><RefreshCw size={15} /> Refresh</button>
          <button type="button" onClick={exportCsv} style={buttonStyle}><Download size={14} /> Export</button>
        </div>
      </div>

      {/* Critical 2 — consent notice */}
      <div style={{ marginBottom: 16 }}><Alert type="error">Removing a number from DND does NOT grant marketing consent. Record explicit consent separately before messaging that number.</Alert></div>
      {message && <div style={{ marginBottom: 16 }}><Alert type={messageIsError ? "error" : "success"}>{message}</Alert></div>}
      {error && <div style={{ marginBottom: 16 }}><Alert type="error">{error}</Alert></div>}

      {isSuperAdmin && (
        <div style={{ marginBottom: 18 }}>
          <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 7 }}>Client — Super Admin only *</label>
          <select value={selectedAdminClient} onChange={(e) => setSelectedAdminClient(e.target.value)} style={{ ...inputStyle, maxWidth: 520 }}>
            <option value="">Select client</option>
            {adminClients.map((c) => (<option key={c.client_id} value={c.client_id}>{c.agent_name}</option>))}
          </select>
          {needsClient && <p style={{ fontSize: 12, color: "#b45309", margin: "6px 0 0" }}>Select a client to view / add DND. Server enforces tenant scope — no all-clients view.</p>}
        </div>
      )}

      <div style={{ border: "1px solid var(--border, #e2e8f0)", borderRadius: 10, padding: 16, marginBottom: 22 }}>
        <strong style={{ fontSize: 14 }}>Add to DND manually</strong>
        <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ maxWidth: 280, flex: 1 }}>
            <input value={phone} onChange={(e) => { setPhone(e.target.value); setPhoneError(""); }} placeholder="Phone, e.g. 919876543210" style={inputStyle} />
            {phoneError && <p style={{ fontSize: 12, color: "#dc2626", margin: "6px 0 0" }}>{phoneError}</p>}
          </div>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. STOP / Requested" style={{ ...inputStyle, maxWidth: 320 }} />
          <button type="button" onClick={addDnd} disabled={adding || !phone.trim() || needsClient} style={{ ...buttonStyle, opacity: adding || !phone.trim() || needsClient ? 0.5 : 1 }}>
            <Plus size={15} /> {adding ? "Adding..." : "Add to DND"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 9, alignItems: "center", marginBottom: 12 }}>
        <Search size={16} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search phone, reason, or source" style={inputStyle} />
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={<ShieldOff size={24} />} title={needsClient ? "Select a client" : "No DND numbers"} description={needsClient ? "Pick a client above to view its DND list." : "No one has opted out yet. Opted-out numbers will appear here and be auto-excluded from broadcasts."} />
      ) : (
        <>
          <div style={{ width: "100%", overflowX: "auto", border: "1px solid var(--border, #e2e8f0)", borderRadius: 10 }}>
            <table className="table" style={{ minWidth: 900, width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: 64 }} />
                <col style={{ width: 170 }} />
                <col />
                <col style={{ width: 120 }} />
                <col style={{ width: 200 }} />
                <col style={{ width: 180 }} />
              </colgroup>
              <thead style={{ position: "sticky", top: 0, zIndex: 1 }}>
                <tr><th style={{ textAlign: "left" }}>S.No</th><th style={{ textAlign: "left" }}>Phone</th><th style={{ textAlign: "left" }}>Reason</th><th style={{ textAlign: "left" }}>Source</th><th style={{ textAlign: "left" }}>Opted Out At</th><th style={{ textAlign: "left" }}>Action</th></tr>
              </thead>
              <tbody>
                {paged.map((r, idx) => (
                  <tr key={r.id}>
                    <td>{(safePage - 1) * PAGE_SIZE + idx + 1}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{r.phone}</td>
                    <td>{r.reason || "—"}</td>
                    <td>{formatSource(r.source)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{formatDate(r.opted_out_at)}</td>
                    <td><button type="button" onClick={() => removeDnd(r.id)} disabled={removingId === r.id} style={{ ...buttonStyle, opacity: removingId === r.id ? 0.5 : 1 }}>{removingId === r.id ? "Removing..." : "Remove from DND"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12, fontSize: 13 }}>
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1} style={buttonStyle}>Previous</button>
            <span>Page {safePage} of {totalPages} · {filtered.length} total</span>
            <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages} style={buttonStyle}>Next</button>
          </div>
        </>
      )}
    </div>
  );
}
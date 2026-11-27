"use client";
import { useEffect, useMemo, useState } from "react";
import { DataGrid, Column, SortColumn } from "react-data-grid";
import { TablePager } from "@/components/table-pager";
import { Pencil, Plus, Search, Trash2, Users, X } from "lucide-react";
import { Alert, EmptyState } from "@/components/ui";

type Row = { id: string; client_id: string; agent_name: string; dify_api_key: string; dify_api_key_full?: string; dify_base_url: string; status: string; leads_routing?: string; google_review_link?: string };

function shortKey(k: string) {
  if (!k) return "—";
  if (k.includes("****")) return k;
  if (k.length <= 11) return k.slice(0, 3) + "****" + k.slice(-3);
  return k.slice(0, 7) + "****" + k.slice(-4);
}
function cap(s: string) { if (!s) return ""; return s.charAt(0).toUpperCase() + s.slice(1); }

const emptyForm = { client_id: "", agent_name: "", dify_api_key: "", dify_base_url: "https://api.xpheriumglobal.com", status: "active", leads_routing: "leads", google_review_link: "" };
// Short form height - matches Leads row height
const inp = { height: 34, padding: "6px 10px", fontSize: 13 } as const;

export default function LyraAdmin() {
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [sortColumns, setSortColumns] = useState<SortColumn[]>([]);
  const [form, setForm] = useState({ ...emptyForm });
  const [editingId, setEditingId] = useState<string | null>(null);

  async function load() {
    const r = await fetch("/lyra-api/clients");
    const j = await r.json();
    setRows((j.clients || []).map((c: Row) => ({ ...c, id: c.client_id })));
  }
  useEffect(() => { load(); }, []);

  async function save() {
    if (!form.client_id || !form.dify_api_key) { setMsg("Client ID + Dify Key required"); return; }
    const r = await fetch("/lyra-api/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const j = await r.json(); setMsg(j.message || "Saved");
    setForm({ ...emptyForm }); setEditingId(null); load();
  }
  async function del(id: string) { await fetch(`/lyra-api/clients?client_id=${encodeURIComponent(id)}`, { method: "DELETE" }); load(); }

  function startEdit(row: Row) {
    setEditingId(row.client_id);
    setForm({ client_id: row.client_id, agent_name: row.agent_name, dify_api_key: row.dify_api_key_full || row.dify_api_key, dify_base_url: row.dify_base_url, status: row.status, leads_routing: row.leads_routing || "leads", google_review_link: row.google_review_link || "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function cancelEdit() { setEditingId(null); setForm({ ...emptyForm }); }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => [r.client_id, r.agent_name, r.dify_base_url, r.leads_routing].join(" ").toLowerCase().includes(q));
  }, [rows, search]);

  const pageRows = useMemo(() => filtered.slice(page * pageSize, page * pageSize + pageSize), [filtered, page, pageSize]);

  const columns: Column<Row>[] = [
    { key: "sn", name: "S.N.", width: 56, sortable: false, draggable: false, resizable: false, renderCell: ({ rowIdx }) => page * pageSize + rowIdx + 1 },
    { key: "client_id", name: "Client ID", flex: 1, minWidth: 130 },
    { key: "agent_name", name: "Agent", flex: 1, minWidth: 110 },
    { key: "dify_api_key", name: "Dify Key", flex: 1, minWidth: 140, renderCell: ({ row }) => shortKey(row.dify_api_key) },
    { key: "dify_base_url", name: "Base URL", flex: 1.4, minWidth: 170 },
    { key: "leads_routing", name: "Leads Routing", flex: 0.8, minWidth: 110 },
    { key: "google_review_link", name: "Review Link", flex: 0.8, minWidth: 100, renderCell: ({ row }) => row.google_review_link ? "Saved" : "—" },
    { key: "status", name: "Status", flex: 0.6, minWidth: 80, renderCell: ({ row }) => cap(row.status) },
    { key: "actions", name: "Actions", flex: 0.8, minWidth: 110, renderCell: ({ row }) => (
      <span style={{ display: "inline-flex", gap: 6 }}>
        <button className="button" type="button" onClick={() => startEdit(row)}><Pencil size={13} /> Edit</button>
        <button className="button" type="button" onClick={() => del(row.client_id)}><Trash2 size={13} /></button>
      </span>
    )},
  ];

  return (
    <div className="leads-shell" style={{ padding: "24px 20px 16px" }}>
      {/* Header - more top + breathing room */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18, paddingTop: 4 }}>
        <div style={{ paddingLeft: 2 }}>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0, lineHeight: 1.3 }}>Dify Clients</h1>
          <p style={{ fontSize: 13, opacity: 0.65, margin: "6px 0 0", lineHeight: 1.5 }}>Dify bridge only &middot; Brand, Logo, Knowledge &amp; WhatsApp live in Client / Agent / Channel.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, paddingTop: 4 }}>
          <span style={{ fontSize: 12, opacity: 0.7, whiteSpace: "nowrap" }}>{filtered.length} clients</span>
          <label className="search-box" style={{ width: 260 }}><Search size={16} /><input value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="Search client, agent..." /></label>
        </div>
      </div>

      {msg && <div style={{ marginBottom: 10 }}><Alert>{msg}</Alert></div>}

      {/* Single short form - no "Add new" label */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <input className="input" style={{ ...inp, flex: 1, minWidth: 110 }} value={form.client_id} disabled={!!editingId} onChange={e => setForm({ ...form, client_id: e.target.value })} placeholder="Client ID" />
        <input className="input" style={{ ...inp, flex: 1, minWidth: 100 }} value={form.agent_name} onChange={e => setForm({ ...form, agent_name: e.target.value })} placeholder="Agent" />
        <input className="input" style={{ ...inp, flex: 1, minWidth: 120 }} type="password" value={form.dify_api_key} onChange={e => setForm({ ...form, dify_api_key: e.target.value })} placeholder="Dify Key" />
        <input className="input" style={{ ...inp, flex: 1.3, minWidth: 150 }} value={form.dify_base_url} onChange={e => setForm({ ...form, dify_base_url: e.target.value })} placeholder="Base URL" />
        <select className="input" style={{ ...inp, width: 130 }} value={form.leads_routing} onChange={e => setForm({ ...form, leads_routing: e.target.value })}><option value="leads">leads</option><option value="leads + whatsapp">leads + whatsapp</option></select>
        <input className="input" style={{ ...inp, flex: 1, minWidth: 130 }} value={form.google_review_link} onChange={e => setForm({ ...form, google_review_link: e.target.value })} placeholder="Google Review Link" />
        <select className="input" style={{ ...inp, width: 110 }} value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select>
        <button className="button primary" onClick={save} style={{ height: 34, padding: "0 16px", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: 6 }}>{editingId ? "Save Edit" : <><Plus size={15} /> Save</>}</button>
        {editingId && <button className="button" onClick={cancelEdit} style={{ height: 34 }}><X size={14} /> Cancel</button>}
      </div>
      <p style={{ fontSize: 11, opacity: 0.55, margin: "0 0 12px", lineHeight: 1.4 }}>Google Review Link is stored only in P1 - not sent to clients.</p>

      {/* Grid - full width */}
      <div className="leads-airtable-wrap" style={{ height: 440 }}>
        <DataGrid columns={columns} rows={pageRows} sortColumns={sortColumns} onSortColumnsChange={setSortColumns} defaultColumnOptions={{ resizable: true, draggable: true, sortable: true }} headerRowHeight={30} rowHeight={34} style={{ height: "100%", width: "100%" }} />
      </div>

      <div className="leads-grid-foot">
        <TablePager label={`${filtered.length} clients`} total={filtered.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />
        <span className="leads-hint">Click Edit to load a row into the form above &middot; Drag headers to reorder</span>
      </div>

      {filtered.length === 0 && <EmptyState icon={<Users />} title="No clients yet" description="Add your first Dify client using the form above." action={undefined} />}
    </div>
  );
}
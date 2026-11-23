"use client";
import { useEffect, useState } from "react";

type Row = { client_id: string; agent_name: string; dify_api_key: string; dify_api_key_full?: string; dify_base_url: string; status: string };

function shortKey(k: string) {
  if (!k) return "—";
  if (k.includes("****")) return k;
  if (k.length <= 11) return k.slice(0, 3) + "****" + k.slice(-3);
  return k.slice(0, 7) + "****" + k.slice(-4);
}

function cap(s: string) {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function LyraAdmin() {
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState("");
  const [newRow, setNewRow] = useState({ client_id: "", agent_name: "", dify_api_key: "", dify_base_url: "https://api.xpheriumglobal.com", status: "active" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ client_id: "", agent_name: "", dify_api_key: "", dify_base_url: "", status: "active" });

  async function load() {
    const r = await fetch("/lyra-api/clients");
    const j = await r.json();
    setRows(j.clients || []);
  }
  useEffect(() => { load(); }, []);

  async function saveNew() {
    if (!newRow.client_id || !newRow.dify_api_key) { setMsg("Client ID + Dify Key required"); return; }
    const r = await fetch("/lyra-api/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newRow) });
    const j = await r.json();
    setMsg(j.message || "Saved");
    setNewRow({ client_id: "", agent_name: "", dify_api_key: "", dify_base_url: "https://api.xpheriumglobal.com", status: "active" });
    load();
  }

  async function saveEdit() {
    const r = await fetch("/lyra-api/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editForm) });
    const j = await r.json();
    setMsg(j.message || "Saved");
    setEditingId(null);
    load();
  }

  async function del(id: string) {
    await fetch(`/lyra-api/clients?client_id=${encodeURIComponent(id)}`, { method: "DELETE" });
    load();
  }

  function startEdit(row: Row) {
    setEditingId(row.client_id);
    setEditForm({ client_id: row.client_id, agent_name: row.agent_name, dify_api_key: row.dify_api_key_full || row.dify_api_key, dify_base_url: row.dify_base_url, status: row.status });
  }

  const cellInp = { width: "100%", padding: "7px 8px", background: "#1c1c1c", border: "1px solid #c9a227", borderRadius: 6, color: "#fff", fontSize: 13, outline: "none", boxSizing: "border-box" } as const;
  const th = { textAlign: "left", padding: "10px 12px", fontSize: 14 } as const;
  const td = { padding: "10px 12px", fontSize: 13, borderBottom: "1px solid #333" } as const;

  return (
    <div style={{ width: "100%", minHeight: "100vh", padding: 24, background: "#141414", color: "#fff", fontFamily: "sans-serif", boxSizing: "border-box" }}>
      <h1 style={{ fontSize: 32, margin: "0 0 20px", fontWeight: 800 }}>Current Dify Clients</h1>
      {msg && <div style={{ fontSize: 13, color: "#c9a227", marginBottom: 12 }}>{msg}</div>}

      <table style={{ width: "100%", borderCollapse: "collapse", border: "1px solid #c9a227", borderRadius: 8, overflow: "hidden" }}>
        <thead><tr style={{ background: "#c9a227", color: "#000" }}>
          <th style={th}>Client ID</th><th style={th}>Agent</th><th style={th}>Dify Key</th><th style={th}>Base URL</th><th style={th}>Status</th><th style={th}>Action</th>
        </tr></thead>
        <tbody>
          {rows.map(r => editingId === r.client_id ? (
            <tr key={r.client_id} style={{ background: "#1c1c1c" }}>
              <td style={td}><input style={cellInp} value={editForm.client_id} disabled /></td>
              <td style={td}><input style={cellInp} value={editForm.agent_name} onChange={e => setEditForm({ ...editForm, agent_name: e.target.value })} /></td>
              <td style={td}><input style={cellInp} type="password" value={editForm.dify_api_key} onChange={e => setEditForm({ ...editForm, dify_api_key: e.target.value })} /></td>
              <td style={td}><input style={cellInp} value={editForm.dify_base_url} onChange={e => setEditForm({ ...editForm, dify_base_url: e.target.value })} /></td>
              <td style={td}><select style={cellInp} value={editForm.status} onChange={e => setEditForm({ ...editForm, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select></td>
              <td style={{ ...td, display: "flex", gap: 6 }}><button onClick={saveEdit} style={{ padding: "6px 14px", background: "#c9a227", color: "#000", border: "none", borderRadius: 6, fontWeight: 700, cursor: "pointer" }}>Save</button><button onClick={() => setEditingId(null)} style={{ padding: "6px 10px", background: "transparent", border: "1px solid #666", color: "#fff", borderRadius: 6, cursor: "pointer" }}>Cancel</button></td>
            </tr>
          ) : (
            <tr key={r.client_id} style={{ background: "#1a1a1a" }}>
              <td style={td}>{r.client_id}</td>
              <td style={td}>{r.agent_name}</td>
              <td style={td}>{shortKey(r.dify_api_key)}</td>
              <td style={td}>{r.dify_base_url}</td>
              <td style={td}><span style={{ color: "#4ade80" }}>●</span> {cap(r.status)}</td>
              <td style={{ ...td, display: "flex", gap: 6 }}><button onClick={() => startEdit(r)} style={{ padding: "5px 12px", background: "transparent", border: "1px solid #c9a227", color: "#c9a227", borderRadius: 6, cursor: "pointer", fontSize: 12 }}>EDIT</button><button onClick={() => del(r.client_id)} style={{ padding: "5px 12px", background: "transparent", border: "1px solid #ff6b6b", color: "#ff6b6b", borderRadius: 6, cursor: "pointer", fontSize: 12 }}>Delete</button></td>
            </tr>
          ))}

          {/* NEW ENTRY ROW - inside table itself */}
          <tr style={{ background: "#1c1c1c" }}>
            <td style={td}><input style={cellInp} placeholder="Enter Client ID" value={newRow.client_id} onChange={e => setNewRow({ ...newRow, client_id: e.target.value })} /></td>
            <td style={td}><input style={cellInp} placeholder="Enter Agent" value={newRow.agent_name} onChange={e => setNewRow({ ...newRow, agent_name: e.target.value })} /></td>
            <td style={td}><input style={cellInp} type="password" placeholder="Enter Dify Key" value={newRow.dify_api_key} onChange={e => setNewRow({ ...newRow, dify_api_key: e.target.value })} /></td>
            <td style={td}><input style={cellInp} placeholder="Enter Base URL" value={newRow.dify_base_url} onChange={e => setNewRow({ ...newRow, dify_base_url: e.target.value })} /></td>
            <td style={td}><select style={cellInp} value={newRow.status} onChange={e => setNewRow({ ...newRow, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select></td>
            <td style={td}><button onClick={saveNew} style={{ width: "100%", padding: "8px", background: "#c9a227", color: "#000", border: "none", borderRadius: 6, fontWeight: 700, cursor: "pointer" }}>Save</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
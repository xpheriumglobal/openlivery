"use client";

import { useEffect, useMemo, useState } from "react";
import { Zap, Plus, Trash2, Play } from "lucide-react";
import { api, messageFrom } from "@/lib/api";

type Client = { id: string; name: string };
type Auto = {
  id?: string;
  name: string;
  webhook_url: string;
  status: "active" | "paused";
  last_delivery?: string;
  _dirty?: boolean;
  _testing?: boolean;
  _saving?: boolean;
};

export default function AutomationsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [clientId, setClientId] = useState("all");
  const [byClient, setByClient] = useState<Record<string, Auto[]>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<Client[]>("/clients").then((list) => {
      setClients(list);
      // Seed empty so UI shows even before API returns
      setByClient(Object.fromEntries(list.map((c) => [c.id, []])));
      if (list.length === 1) setClientId(list[0].id);
      setLoading(false);
    }).catch((e) => { setError(messageFrom(e)); setLoading(false); });
  }, []);

  useEffect(() => {
    if (!clients.length) return;
    const targets = clientId === "all" ? clients : clients.filter((c) => c.id === clientId);
    Promise.all(targets.map((c) =>
      api<{ automations: Auto[] }>(`/automations?client_id=${c.id}`)
        .then((r) => [c.id, r.automations] as const)
        .catch(() => [c.id, []] as const)
    )).then((e) => setByClient((p) => ({ ...p, ...Object.fromEntries(e) })));
  }, [clientId, clients]);

  const visible = useMemo(
    () => (clientId === "all" ? clients : clients.filter((c) => c.id === clientId)),
    [clientId, clients]
  );

  function add(client: Client) {
    setByClient((p) => ({
      ...p,
      [client.id]: [...(p[client.id] || []), { name: "", webhook_url: "", status: "active", _dirty: true }],
    }));
  }

  function edit(client: Client, idx: number, patch: Partial<Auto>) {
    setByClient((p) => ({
      ...p,
      [client.id]: (p[client.id] || []).map((a, i) => (i === idx ? { ...a, ...patch, _dirty: true } : a)),
    }));
  }

  function remove(client: Client, idx: number) {
    setByClient((p) => ({
      ...p,
      [client.id]: (p[client.id] || []).filter((_, i) => i !== idx),
    }));
  }

  async function save(client: Client, idx: number, auto: Auto) {
    if (!auto.name.trim() || !auto.webhook_url.trim()) { setError("Name + n8n webhook URL required"); return; }
    edit(client, idx, { _saving: true });
    try {
      const saved = await api<Auto>(auto.id ? `/automations/${auto.id}` : "/automations", {
        method: auto.id ? "PATCH" : "POST",
        body: JSON.stringify({ client_id: client.id, name: auto.name, webhook_url: auto.webhook_url, status: auto.status }),
      });
      setByClient((p) => ({
        ...p,
        [client.id]: (p[client.id] || []).map((a, i) => (i === idx ? { ...saved, _dirty: false, _saving: false } : a)),
      }));
    } catch (e) { setError(messageFrom(e)); edit(client, idx, { _saving: false }); }
  }

  async function testConn(client: Client, idx: number, auto: Auto) {
    edit(client, idx, { _testing: true });
    try {
      const r = await api<{ ok: boolean; status?: string }>(`/automations/${auto.id}/test`, { method: "POST", body: JSON.stringify({}) });
      edit(client, idx, { _testing: false, last_delivery: r.ok ? "Successful" : "Failed" });
    } catch (e) {
      // Fallback: direct test to n8n webhook (no backend yet)
      try {
        const res = await fetch(auto.webhook_url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ test: true, client_id: client.id, event: "test_connection" }) });
        edit(client, idx, { _testing: false, last_delivery: res.ok ? "Successful" : "Failed" });
      } catch { edit(client, idx, { _testing: false, last_delivery: "Failed" }); setError(messageFrom(e)); }
    }
  }

  return (
    <div style={{ width: "100%", maxWidth: 920, margin: "0 auto", minWidth: 0, padding: "16px 16px 24px", boxSizing: "border-box" }}>
      {/* Header — padded, native */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 10, padding: "10px 12px", background: "#F1F5F9", border: "1px solid var(--border)", borderRadius: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 36, height: 36, borderRadius: 9, display: "grid", placeItems: "center", background: "#E6F4F3", color: "#0F766E" }}><Zap size={18} /></div>
          <div>
            <h1 style={{ fontSize: 19, fontWeight: 650, margin: 0 }}>Automations</h1>
            <p style={{ fontSize: 12, opacity: 0.65, margin: "2px 0 0" }}>Connect client to n8n workflow — no code. Paste webhook, save, test.</p>
          </div>
        </div>
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", fontSize: 13, background: "#FFFFFF", color: "#0F172A", minWidth: 160, cursor: "pointer" }}>
          {clients.length > 1 && <option value="all">All clients</option>}
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {error && <div style={{ border: "1px solid #FECACA", background: "#FEF2F2", color: "#B91C1C", borderRadius: 8, padding: "8px 10px", fontSize: 12, marginBottom: 10 }}>{error}</div>}
      {loading && <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 10 }}>Loading…</div>}

      {visible.map((client) => (
        <div key={client.id} style={{ marginBottom: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, padding: "8px 10px", background: "#F1F5F9", border: "1px solid var(--border)", borderRadius: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{client.name}</div>
            <button onClick={() => add(client)} style={{ display: "flex", alignItems: "center", gap: 6, border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 600, background: "var(--card)", cursor: "pointer" }}>
              <Plus size={14} /> Add workflow
            </button>
          </div>

          {(byClient[client.id] || []).length === 0 && (
            <div style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: "12px", fontSize: 12, opacity: 0.6 }}>
              No custom workflow connected. Click Add workflow → paste n8n webhook URL from n8n → Save → Test.
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 420px))", justifyContent: "start", gap: 12 }}>
            {(byClient[client.id] || []).map((auto, idx) => {
              const isActive = auto.status === "active";
              return (
                <div key={idx} style={{ border: "1px solid var(--border)", borderTop: `3px solid ${isActive ? "#0F766E" : "#CBD5E1"}`, borderRadius: 12, padding: 12, background: "var(--card)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <input value={auto.name} onChange={(e) => edit(client, idx, { name: e.target.value })} placeholder="Workflow name — e.g. VIP follow-up" style={{ flex: 1, border: "1px solid var(--border)", borderRadius: 6, padding: "6px 8px", fontSize: 13, fontWeight: 600, background: "var(--card)", outline: "none" }} />
                    <select value={auto.status} onChange={(e) => edit(client, idx, { status: e.target.value as Auto["status"] })} style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2, padding: "1px 5px", height: "auto", width: "auto", minWidth: 0, borderRadius: 12, border: "none", background: isActive ? "#E6F4F3" : "var(--muted)", color: isActive ? "#0F766E" : "var(--muted-foreground)", cursor: "pointer", outline: "none" }}>
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                    </select>
                  </div>
                  <input value={auto.webhook_url} onChange={(e) => edit(client, idx, { webhook_url: e.target.value })} placeholder="Paste n8n webhook URL — https://your-n8n/webhook/..." style={{ width: "100%", boxSizing: "border-box", border: "1px solid var(--border)", borderRadius: 6, padding: "7px 8px", fontSize: 12, background: "var(--card)", outline: "none", marginBottom: 8 }} />
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <button onClick={() => save(client, idx, auto)} disabled={auto._saving} style={{ border: "1px solid var(--border)", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, background: auto._dirty ? "#0F766E" : "var(--card)", color: auto._dirty ? "#fff" : "var(--foreground)", cursor: "pointer" }}>
                      {auto._saving ? "Saving…" : auto._dirty ? "Save" : "Saved"}
                    </button>
                    <button onClick={() => testConn(client, idx, auto)} disabled={!auto.webhook_url} style={{ display: "flex", alignItems: "center", gap: 5, border: "1px solid var(--border)", borderRadius: 6, padding: "5px 10px", fontSize: 12, background: "var(--card)", cursor: "pointer" }}>
                      <Play size={12} /> {auto._testing ? "Testing…" : "Test"}
                    </button>
                    <button onClick={() => remove(client, idx)} style={{ marginLeft: "auto", border: "none", background: "transparent", cursor: "pointer", opacity: 0.6 }}><Trash2 size={14} /></button>
                    {auto.last_delivery && <span style={{ fontSize: 11, opacity: 0.6 }}>Last: {auto.last_delivery}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <p style={{ fontSize: 11, opacity: 0.55, marginTop: 4 }}>
        How it works: n8n workflow → Webhook URL copied → paste here → when lead event happens, OpenLivery POSTs to that URL. n8n controls logic, OpenLivery only controls Active / Paused.
      </p>
    </div>
  );
}
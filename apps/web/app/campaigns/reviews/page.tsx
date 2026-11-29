"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

type ReviewItem = {
  id: number;
  client_id: string;
  client_name?: string | null;
  lead_id: number | string | null;
  lead_id_display?: string | null;
  lead_enq_number?: string | null;
  lead_name?: string | null;
  lead_contact?: string | null;
  phone?: string | null;
  contact_details?: string | null;
  rating: number;
  comment: string | null;
  remark: string | null;
  follow_up_date: string | null;
  follow_up_status: string | null;
  show_google: boolean;
  created_at?: string | null;
};

type Kind = "bad" | "good" | "all";

export default function ReviewsPage() {
  const [kind, setKind] = useState<Kind>("bad");
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [clientFilter, setClientFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState({
    remark: "",
    follow_up_date: "",
    follow_up_status: "Pending",
  });
  const [savingId, setSavingId] = useState<number | null>(null);

  async function loadClients() {
    try {
      const data = await api<any>("/clients");
      const list = Array.isArray(data)
        ? data
        : data?.clients || data?.items || [];

      setClients(
        list.map((c: any) => ({
          id: String(c.id || c.client_id || c.slug),
          name: c.name || c.client_name || String(c.id),
        }))
      );
    } catch {
      setClients([]);
    }
  }

  async function load(kindValue: Kind) {
    setLoading(true);
    setError("");

    try {
      const qs =
        clientFilter !== "all"
          ? `?client_id=${encodeURIComponent(clientFilter)}`
          : "";

      const data = await api<ReviewItem[]>(`/reviews/${kindValue}${qs}`);
      const list = Array.isArray(data) ? data : [];

      list.sort((a, b) =>
        String(b.created_at || "").localeCompare(
          String(a.created_at || "")
        )
      );

      setReviews(list);
      setPage(1);
    } catch {
      setError("Could not load reviews.");
      setReviews([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadClients();
  }, []);

  useEffect(() => {
    load(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, clientFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return reviews;

    return reviews.filter((r) =>
      [
        r.comment,
        r.remark,
        r.lead_name,
        r.lead_id_display,
        r.lead_enq_number,
        r.lead_contact,
        r.phone,
        r.contact_details,
        r.client_name,
        String(r.lead_id),
        String(r.rating),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [reviews, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  function startEdit(item: ReviewItem) {
    setEditingId(item.id);

    setEditDraft({
      remark: item.remark || "",
      follow_up_date: item.follow_up_date
        ? item.follow_up_date.slice(0, 10)
        : "",
      follow_up_status: item.follow_up_status || "Pending",
    });
  }

  async function saveEdit(item: ReviewItem) {
    setSavingId(item.id);

    try {
      await api(`/reviews/${kind}/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          remark: editDraft.remark,
          follow_up_date: editDraft.follow_up_date || null,
          follow_up_status: editDraft.follow_up_status,
        }),
      });

      setReviews((prev) =>
        prev.map((r) =>
          r.id === item.id
            ? {
                ...r,
                remark: editDraft.remark,
                follow_up_date: editDraft.follow_up_date || null,
                follow_up_status: editDraft.follow_up_status,
              }
            : r
        )
      );

      setEditingId(null);
    } catch {
      setError("Could not save. Try again.");
    } finally {
      setSavingId(null);
    }
  }

  function exportCsv() {
    const header = [
      "Sr. No.",
      "Lead ID",
      "Client",
      "Name",
      "Contact",
      "Rating",
      "Comment",
      "Remark",
      "Follow-up Date",
      "Follow-up Status",
      "Google Shown",
    ];

    const rows = filtered.map((r, i) => [
      String((safePage - 1) * pageSize + i + 1),
      r.lead_id_display || r.lead_enq_number || r.lead_id || "",
      r.client_name || r.client_id,
      r.lead_name || "",
      r.lead_contact || r.phone || r.contact_details || "",
      r.rating,
      (r.comment || "").replace(/"/g, '""'),
      (r.remark || "").replace(/"/g, '""'),
      r.follow_up_date ? r.follow_up_date.slice(0, 10) : "",
      r.follow_up_status || "",
      r.show_google ? "Yes" : "No",
    ]);

    const csv = [header, ...rows]
      .map((row) =>
        row.map((v) => `"${String(v)}"`).join(",")
      )
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = `reputation-${kind}.csv`;
    a.click();

    URL.revokeObjectURL(url);
  }

  function statusClass(status: string) {
    const value = status.toLowerCase();

    if (value === "pending") return "rv-status rv-pending";
    if (value === "done") return "rv-status rv-success";
    if (value === "approved") return "rv-status rv-success";
    if (value === "skipped") return "rv-status rv-neutral";

    return "rv-status rv-neutral";
  }

  if (loading) {
    return (
      <div className="page">
        <div className="rv-loading">Loading reviews...</div>
      </div>
    );
  }

  return (
    <div className="page rv-page">
      <style>{`
        .rv-page {
          color: #172033;
        }

        .rv-page * {
          box-sizing: border-box;
        }

        .rv-header {
          margin-bottom: 20px;
        }

        .rv-header h1 {
          font-size: 23px;
          font-weight: 650;
          letter-spacing: -0.5px;
          margin: 0 0 5px;
          color: #172033;
        }

        .rv-header p {
          font-size: 13px;
          color: #7b8494;
          margin: 0;
        }

        .rv-toolbar {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
          padding: 13px;
          margin-bottom: 14px;
          background: #fff;
          border: 1px solid #e5e9f0;
          border-radius: 9px;
        }

        .rv-tabs {
          display: flex;
          align-items: center;
          gap: 3px;
          padding: 3px;
          background: #f1f4f8;
          border-radius: 7px;
        }

        .rv-tabs button {
          border: 0;
          background: transparent;
          padding: 8px 13px;
          border-radius: 5px;
          color: #647084;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }

        .rv-tabs button.active {
          background: #fff;
          color: #1e293b;
          box-shadow: 0 1px 3px rgba(0,0,0,.09);
        }

        .rv-toolbar select,
        .rv-toolbar input {
          height: 35px;
          border: 1px solid #e1e6ed;
          border-radius: 6px;
          background: #fff;
          padding: 0 10px;
          font-size: 12px;
          color: #334155;
          outline: none;
        }

        .rv-toolbar input {
          flex: 1;
          min-width: 180px;
        }

        .rv-toolbar select:focus,
        .rv-toolbar input:focus,
        .rv-page td input:focus,
        .rv-page td select:focus {
          border-color: #94a3b8;
          box-shadow: 0 0 0 2px rgba(148,163,184,.12);
        }

        .rv-export {
          height: 35px;
          padding: 0 13px;
          border: 1px solid #e1e6ed;
          border-radius: 6px;
          background: #fff;
          color: #334155;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }

        .rv-export:hover {
          background: #f8fafc;
        }

        .rv-table-card {
          background: #fff;
          border: 1px solid #e2e7ee;
          border-radius: 9px;
          overflow: hidden;
        }

        .rv-table-scroll {
          width: 100%;
          overflow-x: auto;
        }

        .rv-table {
          width: 100%;
          min-width: 1120px;
          border-collapse: separate;
          border-spacing: 0;
          table-layout: auto;
          font-size: 12px;
        }

        .rv-table thead {
          position: sticky;
          top: 0;
          z-index: 2;
        }

        .rv-table th {
          height: 39px;
          padding: 0 11px;
          text-align: left;
          white-space: nowrap;
          background: #f8fafc;
          color: #647084;
          font-weight: 600;
          font-size: 11px;
          letter-spacing: .1px;
          border-bottom: 1px solid #e2e7ee;
          border-right: 1px solid #edf0f4;
        }

        .rv-table td {
          height: 39px;
          padding: 6px 11px;
          color: #334155;
          border-bottom: 1px solid #edf0f4;
          border-right: 1px solid #f0f2f5;
          white-space: nowrap;
          max-width: 240px;
          overflow: hidden;
          text-overflow: ellipsis;
          vertical-align: middle;
        }

        .rv-table th:last-child,
        .rv-table td:last-child {
          border-right: 0;
        }

        .rv-table tbody tr {
          background: #fff;
          transition: background .12s ease;
        }

        .rv-table tbody tr:nth-child(even) {
          background: #fbfcfd;
        }

        .rv-table tbody tr:hover {
          background: #f1f6fc;
        }

        .rv-table tbody tr:last-child td {
          border-bottom: 0;
        }

        .rv-lead-name {
          font-weight: 650;
          color: #172033 !important;
        }

        .rv-client {
          font-weight: 550;
          color: #334155 !important;
        }

        .rv-rating {
          color: #b7791f !important;
          font-weight: 650;
        }

        .rv-pill {
          display: inline-flex;
          align-items: center;
          min-height: 21px;
          padding: 2px 9px;
          border-radius: 20px;
          font-size: 10px;
          font-weight: 650;
          white-space: nowrap;
        }

        .rv-pending {
          color: #c2410c;
          background: #fff0df;
        }

        .rv-success {
          color: #087443;
          background: #dcfce9;
        }

        .rv-neutral {
          color: #475569;
          background: #eef1f5;
        }

        .rv-google-yes {
          color: #087443;
          background: #dcfce9;
        }

        .rv-google-no {
          color: #64748b;
          background: #eef1f5;
        }

        .rv-page td input,
        .rv-page td select {
          height: 29px;
          min-width: 110px;
          max-width: 190px;
          padding: 0 7px;
          border: 1px solid #dce2ea;
          border-radius: 5px;
          font-size: 11px;
          background: #fff;
          outline: none;
        }

        .rv-page td input[type="date"] {
          min-width: 130px;
        }

        .rv-action {
          height: 27px;
          padding: 0 10px;
          border: 1px solid #dfe5ed;
          border-radius: 5px;
          background: #fff;
          color: #475569;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }

        .rv-action:hover {
          background: #f1f5f9;
        }

        .rv-action-primary {
          background: #1e293b;
          border-color: #1e293b;
          color: #fff;
        }

        .rv-action-primary:hover {
          background: #334155;
        }

        .rv-action:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .rv-pagination {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          padding: 12px 14px;
          border-top: 1px solid #e8ecf1;
          background: #fff;
        }

        .rv-pagination-info {
          font-size: 11px;
          color: #7b8494;
        }

        .rv-pagination-controls {
          display: flex;
          align-items: center;
          gap: 7px;
        }

        .rv-pagination select {
          height: 30px;
          padding: 0 8px;
          border: 1px solid #e1e6ed;
          border-radius: 5px;
          background: #fff;
          font-size: 11px;
          color: #475569;
        }

        .rv-empty {
          padding: 45px 20px;
          text-align: center;
          color: #8792a2;
          font-size: 13px;
        }

        .rv-loading {
          padding: 30px;
          color: #64748b;
          font-size: 13px;
        }

        .rv-error {
          margin-bottom: 12px;
          padding: 10px 13px;
          border: 1px solid #fecaca;
          border-radius: 6px;
          background: #fef2f2;
          color: #b91c1c;
          font-size: 12px;
        }

        @media (max-width: 640px) {
          .rv-toolbar {
            align-items: stretch;
          }

          .rv-tabs {
            width: 100%;
          }

          .rv-tabs button {
            flex: 1;
          }

          .rv-toolbar select,
          .rv-toolbar input,
          .rv-export {
            width: 100%;
          }

          .rv-pagination {
            align-items: flex-start;
          }
        }
      `}</style>

      <div className="rv-header">
        <h1>Reputation</h1>
        <p>Bad and good reviews with remark and follow-up.</p>
      </div>

      <div className="rv-toolbar">
        <div className="rv-tabs">
          <button
            type="button"
            className={kind === "bad" ? "active" : ""}
            onClick={() => setKind("bad")}
          >
            Bad Reviews
          </button>

          <button
            type="button"
            className={kind === "good" ? "active" : ""}
            onClick={() => setKind("good")}
          >
            Good Reviews
          </button>

          <button
            type="button"
            className={kind === "all" ? "active" : ""}
            onClick={() => setKind("all")}
          >
            All Reviews
          </button>
        </div>

        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
        >
          <option value="all">All Clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search reviews..."
        />

        <button
          type="button"
          className="rv-export"
          onClick={exportCsv}
        >
          ↓ Export CSV
        </button>
      </div>

      {error && <div className="rv-error">{error}</div>}

      <div className="rv-table-card">
        <div className="rv-table-scroll">
          <table className="rv-table">
            <thead>
              <tr>
                <th style={{ width: 65 }}>Sr. No.</th>
                <th style={{ width: 110 }}>Lead ID</th>
                <th style={{ minWidth: 130 }}>Client</th>
                <th style={{ minWidth: 145 }}>Name</th>
                <th style={{ minWidth: 140 }}>Contact</th>
                <th style={{ width: 85 }}>Rating</th>
                <th style={{ minWidth: 220 }}>Comment</th>
                <th style={{ minWidth: 180 }}>Remark</th>
                <th style={{ minWidth: 125 }}>Follow-up Date</th>
                <th style={{ minWidth: 130 }}>Follow-up Status</th>
                <th style={{ width: 115 }}>Google Shown</th>
                <th style={{ minWidth: 125 }}>Action</th>
              </tr>
            </thead>

            <tbody>
              {pageRows.length === 0
                ? Array.from({ length: pageSize }).map((_, i) => (
                    <tr key={`empty-${i}`}>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>
                        <span className="rv-status rv-neutral">Pending</span>
                      </td>
                      <td>
                        <span className="rv-pill rv-google-no">No</span>
                      </td>
                      <td>
                        <button type="button" className="rv-action" disabled>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                : pageRows.map((r, idx) => {
                    const isEditing = editingId === r.id;
                    const srNo = (safePage - 1) * pageSize + idx + 1;
                    const leadId = r.lead_id_display || r.lead_enq_number || (r.lead_id != null ? String(r.lead_id) : "-");
                    const contact = r.lead_contact || r.phone || r.contact_details || "-";

                    return (
                      <tr key={r.id}>
                        <td>{srNo}</td>

                        <td>{leadId}</td>

                        <td
                          className="rv-client"
                          title={r.client_name || r.client_id}
                        >
                          {r.client_name || r.client_id}
                        </td>

                        <td
                          className="rv-lead-name"
                          title={r.lead_name || String(r.lead_id || "-")}
                        >
                          {r.lead_name || r.lead_id || "-"}
                        </td>

                        <td title={contact}>{contact}</td>

                        <td className="rv-rating">{r.rating} ★</td>

                        <td title={r.comment || ""}>{r.comment || "-"}</td>

                        <td>
                          {isEditing ? (
                            <input
                              value={editDraft.remark}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  remark: e.target.value,
                                })
                              }
                              placeholder="Remark"
                            />
                          ) : (
                            <span title={r.remark || ""}>{r.remark || "-"}</span>
                          )}
                        </td>

                        <td>
                          {isEditing ? (
                            <input
                              type="date"
                              value={editDraft.follow_up_date}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  follow_up_date: e.target.value,
                                })
                              }
                            />
                          ) : r.follow_up_date ? (
                            r.follow_up_date.slice(0, 10)
                          ) : (
                            "-"
                          )}
                        </td>

                        <td>
                          {isEditing ? (
                            <select
                              value={editDraft.follow_up_status}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  follow_up_status: e.target.value,
                                })
                              }
                            >
                              <option value="Pending">Pending</option>
                              <option value="Done">Done</option>
                              <option value="Skipped">Skipped</option>
                            </select>
                          ) : (
                            <span className={statusClass(r.follow_up_status || "Pending")}>
                              {r.follow_up_status || "Pending"}
                            </span>
                          )}
                        </td>

                        <td>
                          <span
                            className={`rv-pill ${
                              r.show_google ? "rv-google-yes" : "rv-google-no"
                            }`}
                          >
                            {r.show_google ? "Yes" : "No"}
                          </span>
                        </td>

                        <td>
                          {isEditing ? (
                            <div style={{ display: "flex", gap: 5 }}>
                              <button
                                type="button"
                                className="rv-action rv-action-primary"
                                onClick={() => saveEdit(r)}
                                disabled={savingId === r.id}
                              >
                                {savingId === r.id ? "Saving..." : "Save"}
                              </button>

                              <button
                                type="button"
                                className="rv-action"
                                onClick={() => setEditingId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="rv-action"
                              onClick={() => startEdit(r)}
                            >
                              Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              {pageRows.length > 0 && pageRows.length < 5
                ? Array.from({ length: 5 - pageRows.length }).map((_, i) => (
                    <tr key={`filler-${i}`}>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>-</td>
                      <td>
                        <span className="rv-status rv-neutral">Pending</span>
                      </td>
                      <td>
                        <span className="rv-pill rv-google-no">No</span>
                      </td>
                      <td>
                        <button type="button" className="rv-action" disabled>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                : null}
            </tbody>
          </table>
        </div>

        <div className="rv-pagination">
          <span className="rv-pagination-info">
            Page {safePage} of {totalPages} · {filtered.length} rows
          </span>

          <div className="rv-pagination-controls">
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              <option value={10}>10 rows</option>
              <option value={15}>15 rows</option>
            </select>

            <button
              type="button"
              className="rv-action"
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
            >
              Previous
            </button>

            <button
              type="button"
              className="rv-action"
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
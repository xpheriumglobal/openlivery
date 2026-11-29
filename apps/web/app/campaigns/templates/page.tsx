
"use client";

import { useEffect, useState } from "react";
import { FileText, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { Alert, EmptyState } from "@/components/ui";
import { TableSkeleton } from "@/components/skeleton";

type Client = {
  id: string;
  name: string;
  portal_slug?: string;
};

type Template = {
  id?: string | null;
  name: string;
  language: string;
  category: string;
  status: string;
  body: string;
  rejected_reason?: string | null;
};

type ClientResponse = Client[] | { clients?: Client[] };
type TemplateResponse = Template[] | { templates?: Template[] };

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

function normalizeStatus(status?: string) {
  return (status || "UNKNOWN").trim().toUpperCase() || "UNKNOWN";
}

export default function TemplatesPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [clientId, setClientId] = useState("");
  const [templates, setTemplates] = useState<Template[]>([]);

  const [clientsLoading, setClientsLoading] = useState(true);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  const [clientsError, setClientsError] = useState("");
  const [templatesError, setTemplatesError] = useState("");

  const [clientsRetry, setClientsRetry] = useState(0);
  const [templatesRetry, setTemplatesRetry] = useState(0);

  // Load accessible clients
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

        setClientId((current) => {
          return list.some((client) => client.id === current)
            ? current
            : list[0]?.id || "";
        });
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

  // Load templates for selected client
  useEffect(() => {
    if (!clientId) {
      setTemplates([]);
      setTemplatesLoading(false);
      return;
    }

    let cancelled = false;

    async function loadTemplates() {
      setTemplates([]);
      setTemplatesError("");
      setTemplatesLoading(true);

      try {
        const response = await api<TemplateResponse>(
          `/clients/${encodeURIComponent(clientId)}/templates`
        );

        const list = getList(response, "templates");

        if (!cancelled) setTemplates(list);
      } catch (err: unknown) {
        if (cancelled) return;

        setTemplatesError(
          err instanceof Error
            ? err.message
            : "Could not load templates. Check the Cloud connection."
        );
      } finally {
        if (!cancelled) setTemplatesLoading(false);
      }
    }

    loadTemplates();

    return () => {
      cancelled = true;
    };
  }, [clientId, templatesRetry]);

  function handleClientChange(value: string) {
    setTemplates([]);
    setTemplatesError("");
    setClientId(value);
  }

  if (clientsLoading) {
    return <TableSkeleton columns={5} />;
  }

  if (clientsError) {
    return (
      <div>
        <Alert type="error">{clientsError}</Alert>
        <button
          type="button"
          onClick={() => setClientsRetry((v) => v + 1)}
          style={{ marginTop: 12 }}
        >
          <RefreshCw size={15} /> Retry
        </button>
      </div>
    );
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 16,
        }}
      >
        <FileText size={20} />

        <div>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>
            Templates
          </h1>
          <p style={{ margin: 0, opacity: 0.7 }}>
            WhatsApp templates synchronized with Meta.
            Only APPROVED templates can be used for broadcasts.
          </p>
        </div>
      </div>

      {clients.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="No clients yet"
          description="Add a client and connect WhatsApp Cloud API to view its templates."
        />
      ) : (
        <>
          <div style={{ marginBottom: 16 }}>
            <label
              htmlFor="campaign-client"
              style={{
                display: "block",
                marginBottom: 6,
                fontSize: 13,
                opacity: 0.8,
              }}
            >
              Client
            </label>

            <select
              id="campaign-client"
              value={clientId}
              onChange={(e) => handleClientChange(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                minWidth: 220,
                maxWidth: "100%",
              }}
            >
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </div>

          {templatesError && (
            <div>
              <Alert type="error">{templatesError}</Alert>
              <button
                type="button"
                onClick={() => setTemplatesRetry((v) => v + 1)}
                style={{ marginTop: 12 }}
              >
                <RefreshCw size={15} /> Retry
              </button>
            </div>
          )}

          {templatesLoading ? (
            <TableSkeleton columns={5} />
          ) : !templatesError && templates.length === 0 ? (
            <EmptyState
              icon={<FileText size={24} />}
              title="No templates found"
              description="This client has no synchronized Meta templates. Check its Cloud API connection and template synchronization."
            />
          ) : !templatesError ? (
            <div style={{ width: "100%", overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Language</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Body</th>
                  </tr>
                </thead>

                <tbody>
                  {templates.map((template) => {
                    const status = normalizeStatus(template.status);

                    return (
                      <tr
                        key={`${template.name}-${template.language}`}
                      >
                        <td>{template.name || "—"}</td>
                        <td>{template.language || "—"}</td>
                        <td>{template.category || "—"}</td>

                        <td>
                          <span
                            className="campaign-template-status"
                            data-status={status.toLowerCase()}
                          >
                            {status}
                          </span>

                          {status === "REJECTED" &&
                            template.rejected_reason && (
                              <div
                                style={{
                                  fontSize: 12,
                                  opacity: 0.7,
                                  marginTop: 4,
                                }}
                              >
                                {template.rejected_reason}
                              </div>
                            )}
                        </td>

                        <td
                          style={{
                            maxWidth: 420,
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {template.body || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          <p style={{ marginTop: 12, fontSize: 13, opacity: 0.7 }}>
            Phase 1: Read-only template management. Sending is restricted
            to Meta-approved templates.
          </p>
        </>
      )}
    </div>
  );
}

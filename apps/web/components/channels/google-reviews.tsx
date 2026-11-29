"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, Save, Star } from "lucide-react";
import { Alert } from "@/components/ui";
import { api, messageFrom } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { ChannelSetupProps } from "@/lib/channels";

/** Google Reviews channel inside client's Channels tab.
 *  Client is already selected (TAS Home) - so client_id comes from `client.id`,
 *  no All Clients / multitenancy needed. Saves to lyra.client_brains.google_review_link
 *  via existing /reviews/google-link endpoint. */
export function GoogleReviewsSetup({ client, onBack }: ChannelSetupProps) {
  const t = useT();
  const id = client.id;
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setLoading(true);
    api<any>(`/reviews/google-link?client_id=${encodeURIComponent(id)}`)
      .then((d: any) => {
        const v = d?.google_review_link || d?.google_link || d?.link || d?.data?.google_review_link || "";
        setLink(typeof v === "string" ? v : "");
      })
      .catch(() => setLink(""))
      .finally(() => setLoading(false));
  }, [id]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaved(false);
    const v = link.trim();
    if (!v) { setError("Paste your Google Review Link"); return; }
    if (!v.startsWith("http")) { setError("Link must start with https://"); return; }
    setBusy(true);
    try {
      await api(`/reviews/google-link`, {
        method: "POST",
        body: JSON.stringify({ client_id: id, google_review_link: v }),
      });
      setSaved(true);
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section-block">
      <div className="section-heading">
        <div>
          <h2><Star size={18} /> Google Reviews</h2>
          <p>Collect Google reviews after Won - paste your Google review link for {client.name}. Used for 4-5 star feedback.</p>
        </div>
        <button type="button" className="button secondary" onClick={onBack}><ArrowLeft size={16} /> Back</button>
      </div>
      {loading ? <p className="field-help"><LoaderCircle className="spin" size={14} /> Loading...</p> : (
        <form className="page-form" onSubmit={save}>
          <section className="form-section">
            <div className="section-copy"><h2>Google Review Link</h2><p>Paste link from Google Business Profile - Share review form - Copy link. Example: https://g.page/r/xxxx/review</p></div>
            <div className="form-fields">
              <label>Google Review Link<input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://g.page/r/xxxx/review" /></label>
              {link.trim() && <span className="field-help"><a href={link.trim()} target="_blank" rel="noreferrer">Open link to test</a></span>}
              {error && <Alert>{error}</Alert>}
              {saved && <p className="field-help">Saved for {client.name}.</p>}
            </div>
          </section>
          <div className="form-footer"><button className="button primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />} Save</button></div>
        </form>
      )}
    </section>
  );
}
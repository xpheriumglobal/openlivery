"use client";
import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
function FeedbackInner() {
  const sp = useSearchParams();
  const client = sp.get("client") || sp.get("client_id") || "quiet-blade";
  const lead = sp.get("lead") || sp.get("lead_id") || "";
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [out, setOut] = useState<any>(null);
  const [sending, setSending] = useState(false);
  async function submit() {
    if (!rating) { alert("Please pick 1-5 stars"); return; }
    setSending(true);
    const r = await fetch(`/api/reviews/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: client, lead_id: lead || null, rating, comment }) });
    const j = await r.json();
    setOut(j);
    setSending(false);
  }
  if (out?.show_google && out?.google_link) {
    return (
      <div style={{ maxWidth: 480, margin: "40px auto", padding: 24, textAlign: "center", border: "1px solid #e5e5e5", borderRadius: 8 }}>
        <h2>Thanks!</h2><p>{out.message}</p>
        <a href={out.google_link} target="_blank" rel="noreferrer" style={{ display: "inline-block", padding: "10px 18px", background: "#111", color: "#fff", borderRadius: 6, textDecoration: "none" }}>Leave Google Review →</a>
      </div>
    );
  }
  if (out && !out.show_google) {
    return (
      <div style={{ maxWidth: 480, margin: "40px auto", padding: 24, textAlign: "center", border: "1px solid #e5e5e5", borderRadius: 8 }}>
        <h2>Thanks for your feedback</h2><p>{out.message}</p><p style={{ fontSize: 13, opacity: 0.6 }}>We will contact you shortly.</p>
      </div>
    );
  }
  return (
    <div style={{ maxWidth: 480, margin: "40px auto", padding: 24, border: "1px solid #e5e5e5", borderRadius: 8 }}>
      <h2 style={{ marginTop: 0 }}>How was your experience?</h2>
      <p style={{ fontSize: 13, opacity: 0.6 }}>Client: {client} {lead ? `• Job: ${lead}` : ""}</p>
      <div style={{ display: "flex", gap: 8, fontSize: 28, margin: "12px 0" }}>
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} onClick={() => setRating(n)} style={{ background: "none", border: "none", cursor: "pointer", color: n <= rating ? "#f5a623" : "#ccc" }}>★</button>
        ))}
      </div>
      <textarea value={comment} onChange={e => setComment(e.target.value)} placeholder="Tell us more (optional)" rows={4} style={{ width: "100%", padding: 8 }} />
      <button onClick={submit} disabled={sending} style={{ marginTop: 12, padding: "10px 18px", background: "#111", color: "#fff", border: "none", borderRadius: 6, cursor: "pointer" }}>{sending ? "Sending..." : "Submit"}</button>
    </div>
  );
}
export default function FeedbackPage() { return <Suspense><FeedbackInner /></Suspense>; }

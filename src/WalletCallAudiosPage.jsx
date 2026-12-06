import { useEffect, useState } from "react";
import { useSharedPolling } from "./useSharedPolling";

function formatSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function WalletCallAudiosPage({ isAdmin, content, getBrandStyles, Header }) {
  const [records, setRecords] = useState([]);
  const [form, setForm] = useState({ name: "", idNumber: "", phone: "", email: "" });
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = async () => {
    const response = await fetch("/api/wallet/llamadas-audio", { cache: "no-store" });
    const result = await response.json().catch(() => []);
    if (!response.ok) throw new Error(result.error || "No se pudieron cargar las grabaciones.");
    setRecords(Array.isArray(result) ? result : []);
    setLoading(false);
  };
  useEffect(() => { refresh().catch((cause) => { setError(cause.message); setLoading(false); }); }, []);
  useSharedPolling(() => refresh().catch((cause) => setError(cause.message)), !saving);

  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const allowedExtensions = [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"];
      if (!file || !allowedExtensions.some((extension) => file.name.toLowerCase().endsWith(extension))) throw new Error("Seleccioná un audio MP3, WAV, M4A, AAC, OGG o FLAC.");
      const response = await fetch("/api/wallet/llamadas-audio", {
        method: "POST", headers: { "Content-Type": file.type || "audio/wav", "X-Call-Details": encodeURIComponent(JSON.stringify(form)), "X-File-Name": encodeURIComponent(file.name) }, body: file,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "No se pudo guardar la grabación.");
      setForm({ name: "", idNumber: "", phone: "", email: "" }); setFile(null);
      const input = document.getElementById("wallet-call-audio-file"); if (input) input.value = "";
      setNotice("La grabación y los datos del cliente quedaron guardados."); await refresh();
    } catch (cause) { setError(cause.message || "No se pudo guardar la grabación."); }
    finally { setSaving(false); }
  };

  return <div className="app" style={getBrandStyles(content)}><Header content={content} admin={isAdmin} /><main className="admin-page wallet-call-audio-page">
    <nav className="pay-nav"><a className="module-switch-link" href={isAdmin ? "/admin/wallet" : "/"}>← Volver a {isAdmin ? "Orbital Wallet" : "Wallet"}</a><span>ORBITAL WALLET / GRABACIONES</span></nav>
    <section className="admin-form admin-content-form wallet-call-audio-panel">
      <div className="admin-section-title"><div><span className="pay-kicker">LLAMADAS A CLIENTES</span><h2>Grabaciones de llamadas</h2><p>Guardá el audio junto con los datos de referencia del cliente. Los archivos se conservan por tres meses y luego se eliminan automáticamente.{isAdmin ? " Podés escuchar y descargar todas las grabaciones." : " Las grabaciones quedan disponibles para administración."}</p></div><span className="portal-count">{records.length} {records.length === 1 ? "registro" : "registros"}</span></div>
      <form className="wallet-call-audio-form" onSubmit={submit}>
        <label>Nombre del cliente<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength="160" autoComplete="name" required /></label>
        <label>Número de cédula<input value={form.idNumber} onChange={(event) => setForm({ ...form, idNumber: event.target.value })} maxLength="40" required /></label>
        <label>Número de celular<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} maxLength="40" autoComplete="tel" required /></label>
        <label>Correo electrónico<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength="254" autoComplete="email" required /></label>
        <label className="wallet-audio-file-field">Archivo de llamada<input id="wallet-call-audio-file" type="file" accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,audio/mpeg,audio/wav,audio/mp4,audio/aac,audio/ogg,audio/flac" onChange={(event) => setFile(event.target.files?.[0] || null)} required /><small>Formatos MP3, WAV, M4A, AAC, OGG o FLAC · máximo 300 MB{file ? ` · ${file.name} (${formatSize(file.size)})` : ""}</small></label>
        <div className="wallet-call-audio-submit"><button type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar llamada"}</button></div>
      </form>
      {error && <p className="pay-notice" role="alert">{error}</p>}{notice && <p className="pay-notice" role="status">{notice}</p>}
      <section className="wallet-call-audio-records"><div className="admin-section-title"><div><h3>{isAdmin ? "Grabaciones disponibles" : "Tus cargas"}</h3><p>{isAdmin ? "Escuchá las llamadas o descargá los archivos originales." : "Podés consultar las grabaciones que cargaste."}</p></div></div>
        {loading ? <p>Cargando grabaciones…</p> : records.length ? <div className="wallet-call-audio-list">{[...records].sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt)).map((record) => <article className="wallet-call-audio-record" key={record.id}><div className="wallet-call-audio-record-head"><div><h4>{record.name}</h4><span>{record.originalName} · {formatSize(record.size)}</span></div><small>{new Intl.DateTimeFormat("es-PY", { dateStyle: "short", timeStyle: "short", timeZone: "America/Asuncion" }).format(new Date(record.uploadedAt))}</small></div><dl><div><dt>Cédula</dt><dd>{record.idNumber}</dd></div><div><dt>Celular</dt><dd>{record.phone}</dd></div><div><dt>Correo</dt><dd>{record.email}</dd></div>{isAdmin && <div><dt>Agente</dt><dd>{record.uploadedBy}</dd></div>}</dl>{isAdmin ? <div className="wallet-call-audio-controls"><audio controls preload="none" src={`/api/wallet/llamadas-audio/archivo?id=${encodeURIComponent(record.id)}`}>Tu navegador no puede reproducir este audio.</audio><a href={`/api/wallet/llamadas-audio/archivo?id=${encodeURIComponent(record.id)}&download=1`}>Descargar audio ↓</a></div> : <p className="wallet-call-audio-admin-note">El archivo de audio está reservado para administración.</p>}</article>)}</div> : <p className="portal-empty">Todavía no hay grabaciones registradas.</p>}
      </section>
    </section>
  </main></div>;
}

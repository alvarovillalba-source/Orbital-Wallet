import { useEffect, useRef, useState } from "react";
import { useAdminPasswordConfirm } from "./useAdminPasswordConfirm";

const countLabels = {
  deposits: "Depósitos",
  withdrawals: "Retiros",
  pending: "Pendientes",
};
const emptyForm = {
  title: "", date: "", account: "", analysis: "", manualReply: "",
  counts: { deposits: "", withdrawals: "", pending: "" },
};

async function readResponse(response, fallback) {
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) throw new Error(result?.error || fallback);
  return result;
}

export default function PayReportsPage({ content, getBrandStyles, Header }) {
  const { requestPassword, passwordDialog } = useAdminPasswordConfirm();
  const [casinos, setCasinos] = useState([]);
  const [casinoId, setCasinoId] = useState("");
  const [filterCasino, setFilterCasino] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [attachment, setAttachment] = useState(null);
  const attachmentInput = useRef(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/pay/casinos", { cache: "no-cache", signal: controller.signal })
      .then((response) => readResponse(response, "No se pudieron cargar los reportes."))
      .then((items) => {
        setCasinos(items);
        const active = items.filter((casino) => casino.status === "Activo");
        if (active.length === 1) setCasinoId(String(active[0].id));
      })
      .catch((error) => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const activeCasinos = casinos.filter((casino) => casino.status === "Activo");
  const reports = casinos
    .filter((casino) => !filterCasino || String(casino.id) === filterCasino)
    .flatMap((casino) => (casino.reports || [])
      .filter((report) => !filterDate || report.date === filterDate)
      .map((report) => ({ ...report, casinoName: casino.name, casinoId: String(casino.id) })))
    .sort((first, second) => String(second.date).localeCompare(String(first.date))
      || String(second.createdAt).localeCompare(String(first.createdAt)));

  function changeField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  }

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError("");
    setNotice("");
    try {
      if (!form.title.trim()) throw new Error("Ingresá un título para el reporte.");
      if (attachment && (!/\.(xlsx?|csv|pdf|docx?)$/i.test(attachment.name) || attachment.size > 25 * 1024 * 1024 || !attachment.size)) {
        throw new Error("Elegí un archivo XLSX, XLS, CSV, PDF, DOC o DOCX de hasta 25 MB.");
      }
      const password = await requestPassword("Ingresá tu contraseña para guardar el reporte.");
      if (password === null) return;
      const confirmation = { "X-Admin-Password": encodeURIComponent(password) };
      let uploaded;
      if (attachment) {
        const result = await fetch("/api/pay/documento", {
          method: "POST",
          headers: { ...confirmation, "X-Casino-Id": casinoId, "X-File-Name": encodeURIComponent(attachment.name) },
          body: attachment,
        });
        uploaded = await readResponse(result, "No se pudo adjuntar el archivo.");
      }
      const response = await fetch("/api/pay/reportes", {
        method: "POST",
        headers: { ...confirmation, "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, title: form.title.trim(), casinoId, attachment: uploaded }),
      });
      const { casino } = await readResponse(response, "No se pudo guardar el reporte.");
      setCasinos((current) => current.map((item) => String(item.id) === casinoId ? casino : item));
      setFilterCasino("");
      setFilterDate("");
      setForm(emptyForm);
      setAttachment(null);
      if (attachmentInput.current) attachmentInput.current.value = "";
      setNotice("Reporte guardado.");
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="app pay-app" style={getBrandStyles(content)}>
      <Header content={{ ...content, headerSubtitle: "Reportes · Orbital Pay" }} />
      <main className="pay-dashboard">
        <nav className="pay-nav"><a className="module-switch-link" href="/admin/pay">Volver a Orbital Pay</a><span>ORBITAL PAY / REPORTES</span></nav>
        <div className="pay-heading"><h1>Reportes de Orbital Pay</h1><p>Registrá y consultá los reportes por casino y fecha.</p></div>
        {loading && <p role="status">Cargando reportes…</p>}
        {loadError && <p role="alert">{loadError}</p>}
        {!loading && !loadError && (
          <>
            <section className="pay-panel pay-case-form-panel">
              <h2>Crear reporte</h2>
              {activeCasinos.length === 0 && <p>Configurá un casino activo para poder crear reportes.</p>}
              <form className="pay-case-form" onSubmit={save}>
                <fieldset disabled={saving || !activeCasinos.length} className="pay-report-fields">
                  <label>Casino del reporte<select required value={casinoId} onChange={(event) => setCasinoId(event.target.value)}>
                    <option value="">Elegí un casino</option>
                    {activeCasinos.map((casino) => <option key={casino.id} value={casino.id}>{casino.name}</option>)}
                  </select></label>
                  <label>Fecha del reporte<input type="date" required name="date" value={form.date} onInput={changeField} onChange={changeField} /></label>
                  <label>Título<input required maxLength={200} name="title" value={form.title} onChange={changeField} /></label>
                  <label>Cuenta de referencia<input maxLength={20000} name="account" value={form.account} onChange={changeField} /></label>
                  {Object.entries(countLabels).map(([key, label]) => (
                    <label key={key}>{label}<input type="number" min="0" max="100000000" step="1" value={form.counts[key]} onChange={(event) => {
                      const { value } = event.target;
                      setForm((current) => ({ ...current, counts: { ...current.counts, [key]: value } }));
                    }} /></label>
                  ))}
                  <label>Adjunto opcional<input ref={attachmentInput} type="file" accept=".xlsx,.xls,.csv,.pdf,.doc,.docx" onChange={(event) => setAttachment(event.target.files[0] || null)} /></label>
                  <label>Análisis<textarea maxLength={20000} name="analysis" value={form.analysis} onChange={changeField} /></label>
                  <label>Respuesta manual<textarea maxLength={20000} name="manualReply" value={form.manualReply} onChange={changeField} /></label>
                  <button className="pay-case-submit" type="submit">{saving ? "Guardando…" : "Guardar reporte"}</button>
                </fieldset>
              </form>
              {saveError && <p role="alert">{saveError}</p>}
              {notice && <p role="status">{notice}</p>}
            </section>
            <section className="pay-panel pay-cases-list-panel">
              <h2>Consultar reportes</h2>
              <div className="pay-case-form">
                <label>Filtrar por casino<select value={filterCasino} onChange={(event) => setFilterCasino(event.target.value)}>
                  <option value="">Todos los casinos</option>
                  {casinos.map((casino) => <option key={casino.id} value={casino.id}>{casino.name}</option>)}
                </select></label>
                <label>Filtrar por fecha<input type="date" value={filterDate} onInput={(event) => setFilterDate(event.currentTarget.value)} onChange={(event) => setFilterDate(event.target.value)} /></label>
              </div>
              {reports.length === 0 && <p>No hay reportes para esta selección.</p>}
              {reports.map((report) => (
                <details className="pay-report-item" key={report.id}>
                  <summary>{report.title} · {report.casinoName} · {report.date}</summary>
                  {report.author && <p>Autor: {report.author}</p>}
                  {report.account && <p>Cuenta: {report.account}</p>}
                  <dl>{Object.entries(report.counts || {}).filter(([, value]) => value !== "").map(([key, value]) => (
                    <div key={key}><dt>{countLabels[key] || key}</dt><dd>{value}</dd></div>
                  ))}</dl>
                  {report.analysis && <><h3>Análisis</h3><p>{report.analysis}</p></>}
                  {report.manualReply && <><h3>Respuesta manual</h3><p>{report.manualReply}</p></>}
                  {report.attachment?.url?.startsWith(`/api/pay/documento/${report.casinoId}/`) &&
                    <a className="module-switch-link" href={report.attachment.url}>Descargar {report.attachment.name}</a>}
                </details>
              ))}
            </section>
          </>
        )}
      </main>
      {passwordDialog}
    </div>
  );
}

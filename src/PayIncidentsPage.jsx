import { useEffect, useMemo, useState } from "react";
import { useSharedPolling } from "./useSharedPolling";
import PayImageAttachmentPicker from "./PayImageAttachmentPicker";
import { PAY_INCIDENT_OPERATIONS, PAY_INCIDENT_SEVERITIES, PAY_INCIDENT_STATUSES, PAY_INCIDENT_TYPES } from "./payIncidentTypes";

function asuncionDateTime() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Asuncion", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function emptyIncident() {
  const now = asuncionDateTime();
  return { incidentDate: now.date, incidentTime: now.time, casinoId: "", paymentMethod: "", operation: "Depósito", type: PAY_INCIDENT_TYPES[0], severity: "Media", playerIds: "", transactionId: "", assignedAdmin: "", amount: "", description: "", attachments: [] };
}

function currencyForCasino(casino) {
  if (["ARS", "PYG"].includes(casino?.currency)) return casino.currency;
  const name = String(casino?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (name.includes("paraguay")) return "PYG";
  if (name.includes("argentina")) return "ARS";
  return "";
}

function formatAmount(amount, currency) {
  if (amount == null || !currency) return "—";
  try { return new Intl.NumberFormat("es-PY", { style: "currency", currency }).format(Number(amount)); }
  catch { return `${amount} ${currency}`; }
}

function fechaHora(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-PY", { dateStyle: "short", timeStyle: "short", timeZone: "America/Asuncion" }).format(new Date(value));
}

function cambiosDeEstado(item) {
  if (Array.isArray(item.statusHistory) && item.statusHistory.length) return item.statusHistory;
  if (item.updatedAt || item.updatedBy || item.resolution) return [{ status: item.status, updatedAt: item.updatedAt, updatedBy: item.updatedBy || "Administración", comment: item.resolution || "" }];
  return [];
}

async function readJson(response, fallback) {
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) throw new Error(body?.error || fallback);
  return body;
}

export default function PayIncidentsPage({ content, getBrandStyles, Header, isAdmin = false }) {
  const [casinos, setCasinos] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [form, setForm] = useState(emptyIncident);
  const [filters, setFilters] = useState({ casinoId: "", type: "", status: "", from: "", to: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [followUp, setFollowUp] = useState(null);
  const [followUpSaving, setFollowUpSaving] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const isAdminRoute = isAdmin;
  const selectedCasino = casinos.find((casino) => String(casino.id) === String(form.casinoId) && casino.status === "Activo");
  const paymentMethods = selectedCasino?.paymentMethods || [];

  const refresh = async () => {
    const errors = [];
    try {
      const casinoResponse = await fetch("/api/pay/casinos", { cache: "no-cache" });
      const casinoItems = await readJson(casinoResponse, "No se pudo cargar el catálogo de casinos.");
      const active = Array.isArray(casinoItems) ? casinoItems.filter((casino) => casino.status === "Activo") : [];
      setCasinos(active);
      setForm((current) => {
        const casino = active.find((item) => String(item.id) === String(current.casinoId)) || active[0];
        const method = casino?.paymentMethods?.includes(current.paymentMethod) ? current.paymentMethod : casino?.paymentMethods?.[0] || "";
        return { ...current, casinoId: casino ? String(casino.id) : "", paymentMethod: method };
      });
    } catch (cause) {
      errors.push(cause.message || "No se pudo cargar el catálogo de casinos.");
    }
    try {
      const incidentResponse = await fetch("/api/pay/incidentes", { cache: "no-cache" });
      const incidentItems = await readJson(incidentResponse, "No se pudo cargar el registro de incidentes.");
      setIncidents(Array.isArray(incidentItems) ? incidentItems : []);
    } catch (cause) {
      errors.push(cause.message || "No se pudo cargar el registro de incidentes.");
    }
    setLoading(false);
    setError(errors.join(" "));
  };

  useEffect(() => { refresh().catch((cause) => { setError(cause.message); setLoading(false); }); }, []);
  useSharedPolling(() => refresh().catch((cause) => setError(cause.message)), !saving && !followUpSaving, 15000);

  const filteredIncidents = useMemo(() => incidents.filter((item) => {
    if (filters.casinoId && String(item.casinoId) !== filters.casinoId) return false;
    if (filters.type && item.type !== filters.type) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.from && item.incidentDate < filters.from) return false;
    if (filters.to && item.incidentDate > filters.to) return false;
    return true;
  }).sort((a, b) => `${b.incidentDate}T${b.incidentTime}`.localeCompare(`${a.incidentDate}T${a.incidentTime}`)), [incidents, filters]);

  function addIncidentAttachments(incomingFiles) {
    const files = Array.from(incomingFiles || []);
    const allowed = files.filter((file) => ["image/png", "image/jpeg", "image/webp"].includes(file.type));
    const withinSize = allowed.filter((file) => file.size <= 2 * 1024 * 1024);
    setAttachments((current) => [...current, ...withinSize].slice(0, 4));
    if (allowed.length !== files.length) setError("Las capturas deben estar en formato PNG, JPG o WebP.");
    else if (withinSize.length !== allowed.length) setError("Cada captura puede pesar hasta 2 MB.");
    else if (withinSize.length > Math.max(0, 4 - attachments.length)) setError("Podés adjuntar hasta 4 capturas por incidente.");
    else setError("");
  }

  function changeForm(event) {
    const { name, value } = event.target;
    if (name === "casinoId") {
      const casino = casinos.find((item) => String(item.id) === value);
      setForm((current) => ({ ...current, casinoId: value, paymentMethod: casino?.paymentMethods?.[0] || "" }));
      return;
    }
    setForm((current) => ({ ...current, [name]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      if (attachments.length > 4) throw new Error("Podés adjuntar hasta 4 capturas por incidente.");
      if (attachments.some((file) => !["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024)) throw new Error("Cada captura debe ser PNG, JPG o WebP y pesar hasta 2 MB.");
      const uploadedAttachments = [];
      for (const file of attachments) {
        const upload = await fetch("/api/pay/caso-imagen", { method: "POST", headers: { "Content-Type": file.type }, body: file });
        const uploadResult = await readJson(upload, `No se pudo adjuntar ${file.name}.`);
        uploadedAttachments.push({ ...uploadResult, name: file.name.slice(0, 120) });
      }
      const payload = { ...form, attachments: uploadedAttachments, amount: form.amount ? Number(form.amount) : null };
      const response = await fetch("/api/pay/incidentes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const record = await readJson(response, "No se pudo guardar el incidente.");
      setIncidents((current) => [record, ...current]);
      setForm({ ...emptyIncident(), casinoId: String(selectedCasino?.id || ""), paymentMethod: selectedCasino?.paymentMethods?.[0] || "" });
      setAttachments([]);
      setNotice(`Incidente ${record.id} guardado. Fecha y hora registradas según Asunción.`);
    } catch (cause) { setError(cause.message); }
    finally { setSaving(false); }
  }

  async function updateFollowUp(event) {
    event.preventDefault();
    if (!followUp || followUpSaving) return;
    setFollowUpSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/pay/incidentes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: followUp.id, status: followUp.status, resolution: followUp.resolution }) });
      const updated = await readJson(response, "No se pudo actualizar el seguimiento.");
      setIncidents((current) => current.map((item) => item.id === updated.id ? updated : item));
      setFollowUp(null);
      setNotice(`Seguimiento actualizado para el incidente ${updated.id}.`);
    } catch (cause) { setError(cause.message); }
    finally { setFollowUpSaving(false); }
  }

  return <div className="app pay-app" style={getBrandStyles(content)}>
    <Header content={{ ...content, headerSubtitle: "Incidentes · Orbital Pay" }} />
    <main className="pay-dashboard pay-cases-page pay-incidents-page">
      <nav className="pay-nav"><a className="module-switch-link" href={isAdminRoute ? "/admin/pay" : "/orbital-pay"}>Volver a Orbital Pay</a><span>ORBITAL PAY / INCIDENTES</span></nav>
      <div className="pay-heading pay-incident-heading"><div><span className="pay-kicker">OPERACIONES</span><h1>Reporte de incidentes</h1><p>Registrá problemas de depósitos y retiros asociados a los casinos y métodos habilitados.</p></div></div>
      <section className="pay-panel pay-case-form-panel">
        <div className="pay-panel-title"><span aria-hidden="true">!</span><div><small>NUEVO REPORTE</small><h2>Registrar incidente</h2></div></div>
        <form className="pay-case-form pay-incident-form" onSubmit={submit}>
          <label>Fecha desde que no funciona o se recibió el reclamo<input name="incidentDate" type="date" value={form.incidentDate} onChange={changeForm} required /></label>
          <label>Hora desde que no funciona o se recibió el reclamo<input name="incidentTime" type="time" value={form.incidentTime} onChange={changeForm} required /></label>
          <p className="pay-incident-auto-note">Al guardar, se registran automáticamente la fecha, la hora y el agente que reporta.</p>
          <label>Casino<select name="casinoId" value={form.casinoId} onChange={changeForm} required><option value="">Elegí un casino activo</option>{casinos.map((casino) => <option key={casino.id} value={casino.id}>{casino.name}</option>)}</select></label>
          <label>Método de pago<select name="paymentMethod" value={form.paymentMethod} onChange={changeForm} required disabled={!paymentMethods.length}><option value="">{paymentMethods.length ? "Elegí un método habilitado" : "Sin métodos configurados"}</option>{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
          <label>Depósito o retiro<select name="operation" value={form.operation} onChange={changeForm}>{PAY_INCIDENT_OPERATIONS.map((operation) => <option key={operation}>{operation}</option>)}</select></label>
          <label>Tipo de incidente<select name="type" value={form.type} onChange={changeForm}>{PAY_INCIDENT_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
          <label>Gravedad<select name="severity" value={form.severity} onChange={changeForm}>{PAY_INCIDENT_SEVERITIES.map((severity) => <option key={severity}>{severity}</option>)}</select></label>
          <label>ID de jugadores afectados, opcional<input name="playerIds" value={form.playerIds} onChange={changeForm} maxLength="1000" autoComplete="off" placeholder="Separá varios ID con coma" /></label>
          <label>ID de transacción, opcional<input name="transactionId" value={form.transactionId} onChange={changeForm} maxLength="160" autoComplete="off" /></label>
          <label>Monto afectado, opcional<input name="amount" type="number" min={currencyForCasino(selectedCasino) === "PYG" ? "1" : "0.01"} step={currencyForCasino(selectedCasino) === "PYG" ? "1" : "0.01"} value={form.amount} onChange={changeForm} />{selectedCasino && <small>Moneda de referencia: {currencyForCasino(selectedCasino) || "según configuración"}</small>}</label>
          <label className="pay-incident-wide">Resumen del incidente<textarea name="description" value={form.description} onChange={changeForm} rows="3" maxLength="5000" required placeholder="Qué ocurrió y cuál fue el impacto observado" /></label>
          <label>Nombre del administrador a quien se reporta<input name="assignedAdmin" value={form.assignedAdmin} onChange={changeForm} maxLength="120" autoComplete="off" required /></label>
          <div className="pay-incident-wide pay-incident-attachments"><strong>Capturas del incidente, opcional</strong><PayImageAttachmentPicker files={attachments} onFiles={addIncidentAttachments} onRemove={(index) => setAttachments((current) => current.filter((_, fileIndex) => fileIndex !== index))} multiple maxFiles={4} inputId="pay-incident-images" maxImageSizeMb={2} /></div>
          {!casinos.length && !loading && <p className="pay-case-empty">No hay casinos activos con métodos de pago configurados.</p>}
          {error && <p className="pay-notice pay-notice-error" role="alert">{error}</p>}
          {notice && <p className="pay-notice" role="status">{notice}</p>}
          <button className="pay-case-submit" type="submit" disabled={saving || loading || !casinos.length || !paymentMethods.length}><span className="pay-case-submit-label">{saving ? "Guardando…" : "Guardar incidente"}</span><span className="pay-case-submit-arrow" aria-hidden="true">→</span></button>
        </form>
      </section>

      <section className="pay-panel pay-cases-list-panel">
        <div className="pay-panel-title"><span aria-hidden="true">≡</span><div><small>REGISTRO COMPARTIDO</small><h2>Incidentes reportados</h2></div><span className="pay-incident-count">{filteredIncidents.length} {filteredIncidents.length === 1 ? "incidente" : "incidentes"}</span></div>
        <div className="pay-record-filters pay-incident-filters">
          <label>Casino<select value={filters.casinoId} onChange={(event) => setFilters((current) => ({ ...current, casinoId: event.target.value }))}><option value="">Todos</option>{casinos.map((casino) => <option key={casino.id} value={casino.id}>{casino.name}</option>)}</select></label>
          <label>Tipo<select value={filters.type} onChange={(event) => setFilters((current) => ({ ...current, type: event.target.value }))}><option value="">Todos</option>{PAY_INCIDENT_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
          <label>Estado<select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">Todos</option>{PAY_INCIDENT_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>
          <label>Desde<input type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} /></label>
          <label>Hasta<input type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} /></label>
          <button className="pay-case-filter-reset" type="button" onClick={() => setFilters({ casinoId: "", type: "", status: "", from: "", to: "" })}>Limpiar filtros</button>
        </div>
        {loading ? <p>Cargando incidentes…</p> : filteredIncidents.length ? <div className="pay-case-table-wrap"><table className="pay-case-table pay-incident-table"><thead><tr><th>ID de incidente</th><th>Fecha y hora desde que falla o llega el reclamo</th><th>Fecha y hora automática del reporte</th><th>Casino</th><th>Método</th><th>Depósito o retiro</th><th>Tipo</th><th>Gravedad</th><th>Administrador reportado</th><th>Estado</th><th>Actualizado por</th><th>Monto</th><th>Agente que reportó</th><th>Identificadores</th><th>Resumen</th><th>Comentario del cambio de estado</th>{isAdminRoute && <th>Seguimiento</th>}</tr></thead><tbody>{filteredIncidents.map((item) => <tr key={item.id}>
          <td>{item.id}</td><td>{item.incidentDate} {item.incidentTime}</td><td>{fechaHora(item.reportedAt)}</td><td>{item.casino}</td><td>{item.paymentMethod}</td><td>{item.operation}</td><td>{item.type}</td><td><span className={`pay-incident-severity is-${String(item.severity || "").toLowerCase()}`}>{item.severity}</span></td><td>{item.assignedAdmin || "—"}</td><td><span className={`pay-incident-status is-${String(item.status || "").toLowerCase().replaceAll(" ", "-")}`}>{item.status}</span></td><td>{item.updatedBy ? <>{item.updatedBy}<br /><small>{fechaHora(item.updatedAt)}</small></> : "—"}</td><td>{formatAmount(item.amount, item.currency)}</td><td>{item.reportedBy}</td><td>{(item.playerIds || item.playerId) && <div>Jugadores: {item.playerIds || item.playerId}</div>}{item.transactionId && <div>Transacción: {item.transactionId}</div>}{item.attachments?.map((attachment, index) => <a className="pay-incident-attachment" key={`${attachment.name}-${index}`} href={attachment.url} target="_blank" rel="noreferrer">Ver captura {index + 1}</a>)}</td><td><details><summary>{item.description}</summary></details></td><td>{cambiosDeEstado(item).length ? <><p className="pay-incident-status-comment">{cambiosDeEstado(item).at(-1).comment || "Sin comentario agregado."}</p>{cambiosDeEstado(item).length > 1 && <details><summary>Ver historial completo</summary>{cambiosDeEstado(item).map((change, index) => <p key={`${change.updatedAt || index}-${index}`}><strong>{change.status || "Estado actualizado"}</strong><br />{change.updatedBy || "Administración"} · {fechaHora(change.updatedAt)}{change.comment && <><br />{change.comment}</>}</p>)}</details>}</> : "Sin comentarios"}</td>{isAdminRoute && <td><button type="button" className="pay-record-edit" onClick={() => setFollowUp({ id: item.id, status: item.status, resolution: item.resolution || "" })}>Actualizar</button></td>}
        </tr>)}</tbody></table></div> : <div className="casino-empty"><strong>{incidents.length ? "No hay incidentes con esos filtros" : "Todavía no hay incidentes reportados"}</strong><p>Los reportes guardados aparecerán aquí.</p></div>}
      </section>
      {followUp && <div className="pay-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFollowUp(null); }}><section className="pay-confirm-dialog pay-incident-followup" role="dialog" aria-modal="true" aria-labelledby="pay-incident-followup-title"><span className="pay-kicker">INCIDENTE {followUp.id}</span><h2 id="pay-incident-followup-title">Actualizar seguimiento</h2><form onSubmit={updateFollowUp}><label>Estado<select value={followUp.status} onChange={(event) => setFollowUp((current) => ({ ...current, status: event.target.value }))}>{PAY_INCIDENT_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label><label>Comentario del cambio de estado{followUp.status === "Resuelto" && <span aria-hidden="true"> · respuesta obligatoria</span>}<textarea value={followUp.resolution} onChange={(event) => setFollowUp((current) => ({ ...current, resolution: event.target.value }))} rows="5" maxLength="3000" required={followUp.status === "Resuelto"} placeholder="Describí la solución aplicada y el resultado confirmado." /></label><div className="pay-incident-followup-actions"><button type="submit" disabled={followUpSaving}>{followUpSaving ? "Guardando…" : "Guardar seguimiento"}</button><button type="button" className="is-secondary" onClick={() => setFollowUp(null)}>Cancelar</button></div></form></section></div>}
    </main>
  </div>;
}

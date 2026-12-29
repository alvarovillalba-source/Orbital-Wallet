import "./App.css";
import logo from "./assets/OrbitalWallet.webp";
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { documentoAHtml } from "./documentContent";
import { useSharedPolling } from "./useSharedPolling";
import { useAdminPasswordConfirm } from "./useAdminPasswordConfirm";
import { installAdminMutationConfirmation } from "./adminMutationConfirmation";
import QRCode from "qrcode";
import { TOTP_RESET_REASONS } from "./userSecurity.js";
import { DOCX_LAYOUT_STYLES, normalizeWordDefinitionTables, restoreImportedDocumentMain } from "./documentLayout.js";

const loadCommunicationEditor = () => import("./CommunicationEditor.jsx");
const loadPayGuidePage = () => import("./PayGuidePage.jsx");
const loadPayOptionsPage = () => import("./PayOptionsPage.jsx");
const loadPayCaseRecordsPage = () => import("./PayCaseRecordsPage.jsx");
const loadPayCaseChangeHistoryPage = () => import("./PayCaseChangeHistoryPage.jsx");
const loadPayCasesPage = () => import("./PayCasesPage.jsx");
const loadPayReportsPage = () => import("./PayReportsPage.jsx");
const loadPayIncidentsPage = () => import("./PayIncidentsPage.jsx");
const loadOrbitalWalletSimulatorPage = () => import("./OrbitalWalletSimulatorPage.jsx");
const loadAdminDocumentEditorPage = () => import("./DocumentRichEditor.jsx");
const loadAdminHtmlDocumentEditorPage = () => import("./HtmlDocumentEditor.jsx");
const loadAdminStudioPage = () => import("./AdminStudioPage.jsx");
const loadWalletCallAudiosPage = () => import("./WalletCallAudiosPage.jsx");

const CommunicationEditor = lazy(loadCommunicationEditor);
const PayGuidePage = lazy(loadPayGuidePage);
const PayOptionsPage = lazy(loadPayOptionsPage);
const PayCaseRecordsPage = lazy(loadPayCaseRecordsPage);
const PayCaseChangeHistoryPage = lazy(loadPayCaseChangeHistoryPage);
const PayCasesPage = lazy(loadPayCasesPage);
const PayReportsPage = lazy(loadPayReportsPage);
const PayIncidentsPage = lazy(loadPayIncidentsPage);
const OrbitalWalletSimulatorPage = lazy(loadOrbitalWalletSimulatorPage);
const AdminDocumentEditorPage = lazy(loadAdminDocumentEditorPage);
const AdminHtmlDocumentEditorPage = lazy(loadAdminHtmlDocumentEditorPage);
const AdminStudioPage = lazy(loadAdminStudioPage);
const WalletCallAudiosPage = lazy(loadWalletCallAudiosPage);

const lazyRouteLoaders = [
  { matches: (path) => path === "/admin/nuevo" || path === "/admin/pay/comunicados/nuevo", load: loadCommunicationEditor },
  { matches: (path) => path.startsWith("/orbital-pay/guia/") || path.startsWith("/admin/pay/guia/"), load: loadPayGuidePage },
  { matches: (path) => path === "/admin/pay/opciones", load: loadPayOptionsPage },
  { matches: (path) => ["/orbital-pay/registros", "/admin/pay/registros", "/admin/pay/registros-eliminados"].includes(path), load: loadPayCaseRecordsPage },
  { matches: (path) => path === "/admin/pay/solicitudes-revisadas", load: loadPayCaseChangeHistoryPage },
  { matches: (path) => ["/orbital-pay/casos", "/admin/pay/casos"].includes(path), load: loadPayCasesPage },
  { matches: (path) => path === "/admin/pay/reportes", load: loadPayReportsPage },
  { matches: (path) => ["/admin/pay/incidentes", "/orbital-pay/incidentes"].includes(path), load: loadPayIncidentsPage },
  { matches: (path) => path === "/simulador-orbital-wallet-app" || path === "/admin/simulador-orbital-wallet-app", load: loadOrbitalWalletSimulatorPage },
  { matches: (path) => path === "/admin/studio", load: loadAdminStudioPage },
  { matches: (path) => path === "/wallet/llamadas" || path === "/admin/wallet/llamadas", load: loadWalletCallAudiosPage },
  { matches: (path) => path.startsWith("/admin/documento/"), load: loadAdminDocumentEditorPage },
];

const prefetchedRouteModules = new Set();

function prefetchRouteModule(path) {
  const route = lazyRouteLoaders.find((item) => item.matches(path));
  if (!route || prefetchedRouteModules.has(route.load)) return;
  prefetchedRouteModules.add(route.load);
  route.load().catch(() => prefetchedRouteModules.delete(route.load));
}

const CONSULTAS_KEY = "orbital-wallet-consultas";
const COMUNICADOS_KEY = "orbital-wallet-comunicados";
const ADMIN_USERNAME_KEY = "orbital-wallet-admin-username";
const ADMIN_USERS_KEY = "orbital-wallet-admin-users";
const USER_DELETION_REASONS = ["Finalización de la relación laboral.", "Finalización del contrato de prestación de servicios.", "Cambio de empresa o institución.", "Error en el registro del usuario.", "Cuenta creada por error.", "Uso indebido de credenciales.", "Actividad sospechosa en la cuenta.", "Incumplimiento de políticas de seguridad.", "Detección de fraude.", "Incumplimiento de políticas internas.", "Solicitud de baja por parte del administrador.", "Suspensión definitiva por decisión institucional.", "Migración a una nueva cuenta.", "Error de configuración.", "Unificación de cuentas.", "Cuenta de prueba o temporal que ya no se necesita."];
const ADMIN_SESSION_KEY = "orbital-wallet-admin-session";
const ADMIN_SESSION_ROLE_KEY = "orbital-wallet-admin-session-role";
const ADMIN_MUST_CHANGE_PASSWORD_KEY = "orbital-wallet-admin-must-change-password";
const ADMIN_MUST_SET_EMAIL_KEY = "orbital-wallet-admin-must-set-email";
const ADMIN_MUST_SET_TOTP_KEY = "orbital-wallet-admin-must-set-totp";
const ADMIN_ACTIVITY_KEY = "orbital-wallet-admin-activity";
const THEME_KEY = "orbital-wallet-theme";
const SESSION_TIMEOUT_MS = 8 * 60 * 60 * 1000;
const DEFAULT_ADMIN_USERNAME = "admin";
const ADMIN_ROLE = "administrador";
const AGENT_ROLE = "agente";

function localTotpExempt(user) {
  return Boolean(user?.totpExemptLocally || window.ORBITAL_LOCAL_TOTP_BYPASS || ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname));
}

function totpSetupRequired(user) {
  return !user?.totpEnabled && !localTotpExempt(user);
}

function formatSessionTimestamp(value) {
  if (!value) return "En curso";
  return new Intl.DateTimeFormat("es-PY", { dateStyle: "short", timeStyle: "short", timeZone: "America/Asuncion" }).format(new Date(value));
}

async function parseAdminHistoryResponse(response, fallback) {
  let result;
  try { result = await response.json(); }
  catch { throw new Error("El servidor respondió en un formato no válido. Recargá la versión actualizada de la plataforma."); }
  if (!response.ok) throw new Error(result.error || fallback);
  return result;
}

function downloadHistoryCsv(fileName, columns, rows) {
  const escape = (value) => {
    let text = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const csv = `\uFEFF${[columns, ...rows].map((row) => row.map(escape).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PortalDirectory({ project, manage = false }) {
  const [portals, setPortals] = useState([]);
  const [modules, setModules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [selectedProject, setSelectedProject] = useState(project || "wallet");

  const refreshPortals = async () => {
    const response = await fetch("/api/portales", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron cargar los portales.");
    const items = await response.json();
    setPortals(Array.isArray(items) ? items : []);
    setError("");
    setLoading(false);
  };
  const refreshModules = async () => {
    const response = await fetch("/api/modulos", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron cargar los módulos disponibles.");
    const items = await response.json();
    setModules(Array.isArray(items) ? items : []);
  };
  useEffect(() => { Promise.all([refreshPortals(), refreshModules()]).catch((cause) => { setError(cause.message || "No se pudieron cargar los portales."); setLoading(false); }); }, []);
  useSharedPolling(() => Promise.all([refreshPortals(), refreshModules()]).catch((cause) => setError(cause.message || "No se pudieron actualizar los portales.")), !saving);

  const visiblePortals = portals.filter((portal) => manage || portal.project === project);
  const moduleOptions = [{ id: "wallet", name: "Orbital Wallet" }, { id: "pay", name: "Orbital Pay" }, ...modules.filter((module) => module?.id && !["wallet", "pay"].includes(module.id))];
  const moduleName = (id) => moduleOptions.find((module) => module.id === id)?.name || id;
  const resetForm = () => { setEditingId(""); setName(""); setUrl(""); setDescription(""); setSelectedProject(project || "wallet"); };
  const savePortals = async (next) => {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/portales", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "No se pudieron guardar los portales.");
      setPortals(next);
      resetForm();
    } catch (cause) { setError(cause.message || "No se pudieron guardar los portales."); }
    finally { setSaving(false); }
  };
  const submit = (event) => {
    event.preventDefault();
    const portal = { id: editingId || crypto.randomUUID(), project: manage ? selectedProject : project, name: name.trim(), url: url.trim(), description: description.trim() };
    savePortals(editingId ? portals.map((item) => item.id === editingId ? portal : item) : [...portals, portal]);
  };
  const beginEdit = (portal) => { setEditingId(portal.id); setName(portal.name); setUrl(portal.url); setDescription(portal.description || ""); setSelectedProject(portal.project); };

  return <section className={`portal-directory${manage ? " portal-management" : ""}`}>
    <header><div><span className="pay-kicker">{manage ? "ACCESOS DEL EQUIPO" : project === "pay" ? "ORBITAL PAY" : "ORBITAL WALLET"}</span><h2>{manage ? "Gestión de portales" : "Portales de acceso"}</h2><p>{manage ? "Agregá y actualizá los enlaces disponibles para cada módulo." : "Enlaces útiles para acceder a las plataformas de trabajo."}</p></div><span className="portal-count">{visiblePortals.length} portales</span></header>
    {manage && <form className="portal-form" onSubmit={submit}>
      <label>Nombre del portal<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. BackOffice" maxLength="120" required /></label>
      <label>Enlace<input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://..." maxLength="2000" required /></label>
      <label>Descripción<input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Opcional" maxLength="300" /></label>
      <label>Módulo<select value={selectedProject} onChange={(event) => setSelectedProject(event.target.value)}>{moduleOptions.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}</select></label>
      <div className="portal-actions"><button type="submit" disabled={saving}>{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Agregar portal"}</button>{editingId && <button className="portal-cancel" type="button" onClick={resetForm}>Cancelar</button>}</div>
    </form>}
    {error && <p className="portal-message" role="alert">{error}</p>}
    {loading ? <p className="portal-empty">Cargando portales…</p> : visiblePortals.length ? <div className="portal-grid">{visiblePortals.map((portal) => <article className="portal-card" key={portal.id}><span className="portal-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></svg></span>{manage && <small>{moduleName(portal.project).toLocaleUpperCase("es-PY")}</small>}<h3>{portal.name}</h3>{portal.description && <p>{portal.description}</p>}<a href={portal.url} target="_blank" rel="noopener noreferrer">Abrir portal <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 17 17 7M8 7h9v9" /></svg></a>{manage && <div className="portal-card-actions"><button type="button" onClick={() => beginEdit(portal)}>Editar</button><button type="button" onClick={() => savePortals(portals.filter((item) => item.id !== portal.id))}>Eliminar</button></div>}</article>)}</div> : <p className="portal-empty">{manage ? "Todavía no hay portales. Agregá el primero desde este formulario." : "Todavía no hay portales disponibles para este módulo."}</p>}
  </section>;
}

const portalIconOptions = [
  // Operaciones y finanzas
  ["wallet", "Billetera"], ["card", "Tarjeta"], ["coins", "Monedas"], ["bank", "Banco"], ["cash", "Efectivo"], ["receipt", "Recibo"], ["transfer", "Transferencia"], ["chart", "Gráfico"], ["trend", "Tendencia"], ["calculator", "Calculadora"], ["piggy", "Ahorro"], ["safe", "Caja fuerte"], ["invoice", "Factura"], ["percent", "Porcentaje"],
  // Personas y acceso
  ["user", "Cliente"], ["users", "Equipo"], ["userplus", "Nuevo cliente"], ["badge", "Identificación"], ["shield", "Seguridad"], ["lock", "Acceso seguro"], ["key", "Contraseña"], ["fingerprint", "Huella"], ["eye", "Verificación"], ["heart", "Favorito"], ["star", "Destacado"], ["handshake", "Acuerdo"],
  // Contenido y comunicación
  ["folder", "Carpeta"], ["document", "Documento"], ["book", "Guía"], ["clipboard", "Lista"], ["message", "Mensajes"], ["chat", "Conversación"], ["megaphone", "Comunicado"], ["bell", "Notificación"], ["mail", "Correo"], ["calendar", "Calendario"], ["link", "Enlace"], ["image", "Imagen"], ["video", "Video"], ["download", "Descarga"],
  // Herramientas, gestión e ideas
  ["settings", "Herramientas"], ["building", "Empresa"], ["support", "Soporte"], ["clock", "Historial"], ["sparkles", "Ideas"], ["target", "Objetivo"], ["rocket", "Lanzamiento"], ["globe", "Mundo"], ["map", "Ubicación"], ["search", "Búsqueda"], ["tag", "Etiqueta"], ["briefcase", "Trabajo"], ["truck", "Entrega"], ["check", "Completado"], ["warning", "Atención"], ["fire", "Prioridad"], ["lightning", "Rápido"], ["puzzle", "Integración"], ["database", "Datos"], ["cloud", "Nube"], ["mobile", "Celular"], ["headphones", "Audio"], ["gift", "Beneficio"], ["trophy", "Logro"],
];

function PortalIcon({ name = "folder", className = "" }) {
  const icons = {
    folder: <><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" /><path d="M4 10h16" /></>,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.5 3.1-5.5 7-5.5s6.3 2 7 5.5" /></>,
    wallet: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 9h18m-5 5h3" /><circle cx="16" cy="14" r=".6" /></>,
    shield: <><path d="M12 3 19 6v5c0 4.6-2.8 8-7 10-4.2-2-7-5.4-7-10V6z" /><path d="m9 12 2 2 4-4" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 16.5A2.5 2.5 0 0 1 6.5 14H20M8 7h8m-8 3h7" /></>,
    sparkles: <><path d="m12 3 2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1z" /><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18z" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.6 2.7-1.7-.7a8 8 0 0 1-1.5.9l-.3 1.8h-3.2l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.7-1.6-2.7 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.6-2.7 1.7.7a8 8 0 0 1 1.5-.9l.3-1.8h3.2l.3 1.8a8 8 0 0 1 1.5.9l1.7-.7 1.6 2.7-1.4 1.1a7 7 0 0 1 0 1.8Z" /></>,
    chart: <><path d="M4 20V10m5 10V5m5 15v-7m5 7V8" /><path d="M2 20h20" /></>,
    document: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h5M9 12h6m-6 4h6" /></>,
    link: <><path d="M10 13a5 5 0 0 0 7.1 0l2-2A5 5 0 0 0 12 4l-1.1 1.1" /><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20l1.1-1.1" /></>,
    message: <><path d="M20 11.5a7.5 7.5 0 0 1-8 7.5 8.5 8.5 0 0 1-3.5-.8L4 20l1.3-3.4A7.2 7.2 0 0 1 4 12c0-4.4 3.6-8 8-8s8 3.1 8 7.5Z" /><path d="M8 12h8m-8 3h5" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></>,
    key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9m-4 4 2 2m-5 1 2 2" /></>,
    card: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 10h18m-14 5h4" /></>,
    support: <><path d="M4 13v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="12" width="4" height="7" rx="2" /><rect x="17" y="12" width="4" height="7" rx="2" /><path d="M17 19a5 5 0 0 1-5 3h-1" /></>,
    megaphone: <><path d="m3 11 17-6v14L3 13z" /><path d="M7 14 9 21h4l-2-6m9-5h2v6h-2" /></>,
    clipboard: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V2h6v2m-6 6h6m-6 4h6m-6 4h4" /></>,
    building: <><path d="M4 21V5l8-3 8 3v16M2 21h20M8 8h1m6 0h1M8 12h1m6 0h1m-5 9v-5h2v5" /></>,
    coins: <><ellipse cx="9" cy="6" rx="6" ry="3" /><path d="M3 6v5c0 1.7 2.7 3 6 3s6-1.3 6-3V6M3 11v5c0 1.7 2.7 3 6 3 1.2 0 2.3-.2 3.3-.5M15 10c3.3 0 6 1.3 6 3v5c0 1.7-2.7 3-6 3s-6-1.3-6-3v-1" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    bank: <><path d="m3 9 9-6 9 6M4 10h16M5 10v9m4-9v9m6-9v9m4-9v9M3 21h18" /></>,
    cash: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M7 9h.01M17 15h.01" /></>,
    receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6m-6 4h4" /></>,
    transfer: <><path d="M4 8h15l-3-3m4 11H5l3 3" /></>,
    trend: <><path d="m3 17 6-6 4 3 7-8m-6 0h6v6" /></>,
    calculator: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8v3H8zM8 14h.01m4 0h.01m4 0h.01M8 17h.01m4 0h.01m4 0h.01" /></>,
    piggy: <><path d="M5 10a7 7 0 0 1 12-2h3v5h-2a7 7 0 0 1-6 4v3H9v-3a7 7 0 0 1-4-4H3v-3h2Z" /><path d="M15 10h.01M7 7 6 5m11 1 2-2" /></>,
    safe: <><rect x="4" y="3" width="16" height="18" rx="2" /><rect x="7" y="6" width="10" height="12" rx="1" /><circle cx="14" cy="12" r="1" /></>,
    invoice: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6m-6 4h3" /><path d="m14 14 2 2" /></>,
    percent: <><circle cx="7" cy="7" r="3" /><circle cx="17" cy="17" r="3" /><path d="m19 5-14 14" /></>,
    users: <><circle cx="9" cy="8" r="3" /><path d="M3 20c.5-3 2.5-5 6-5s5.5 2 6 5m1-12a3 3 0 0 1 0 6m1 2c2.4.5 3.7 1.8 4 4" /></>,
    userplus: <><circle cx="9" cy="8" r="3" /><path d="M3 20c.5-3 2.5-5 6-5s5.5 2 6 5m5-11v6m-3-3h6" /></>,
    badge: <><circle cx="12" cy="8" r="5" /><path d="m8 12-1 9 5-3 5 3-1-9" /></>,
    fingerprint: <><path d="M12 11a3 3 0 0 0-3 3c0 3-1 5-2 7m5-13a6 6 0 0 0-6 6m6-9a9 9 0 0 0-9 9m9-3a3 3 0 0 1 3 3c0 3 .5 5 1 7m-4-7c0 2-.2 4-1 6m7-7a6 6 0 0 0-3-5" /></>,
    eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="3" /></>,
    heart: <><path d="M20.8 8.8c0 5-8.8 11-8.8 11s-8.8-6-8.8-11A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 8.8 2.8Z" /></>,
    star: <><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" /></>,
    handshake: <><path d="m3 11 4-4 4 1 2-1 5 1 3 3-7 8-4-2-3 1-4-4zM7 7l3-3 4 2 3-1 4 3M9 13l6 5m-3-7 5 4" /></>,
    chat: <><path d="M20 11a7 7 0 0 1-7 7H8l-4 3v-5a7 7 0 1 1 16-5Z" /><path d="M8 11h.01M12 11h.01M16 11h.01" /></>,
    bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18m-13 4h.01m4 0h.01m4 0h.01m-8 4h.01m4 0h.01" /></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
    video: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3z" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" /></>,
    target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
    rocket: <><path d="M12 15 9 12c1-5 5-8 11-9 0 6-3 10-8 11ZM9 12l-4 1-2 4 5-1m4-1 1 5 4-3v-4" /><circle cx="16" cy="8" r="1" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18m0-18a15 15 0 0 0 0 18" /></>,
    map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    tag: <><path d="M20 13 13 20 3 10V4h6z" /><circle cx="7.5" cy="7.5" r="1" /></>,
    briefcase: <><rect x="3" y="7" width="18" height="14" rx="2" /><path d="M8 7V4h8v3M3 12h18m-11 0v2h4v-2" /></>,
    truck: <><path d="M3 6h11v12H3zM14 10h4l3 4v4h-7" /><circle cx="7" cy="19" r="2" /><circle cx="18" cy="19" r="2" /></>,
    check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
    warning: <><path d="m12 3 10 18H2z" /><path d="M12 9v5m0 3h.01" /></>,
    fire: <><path d="M12 22c5 0 8-3 8-8 0-3-2-6-5-9 0 3-1 4-2 5-1-4-4-6-4-6 0 5-5 7-5 12a8 8 0 0 0 8 6Z" /><path d="M12 22c-2 0-3-2-3-4 0-1 1-3 3-4 0 2 3 3 3 5 0 2-1 3-3 3Z" /></>,
    lightning: <><path d="m13 2-9 12h7l-1 8 10-13h-7z" /></>,
    puzzle: <><path d="M4 4h5a3 3 0 1 1 6 0h5v5a3 3 0 1 0 0 6v5h-5a3 3 0 1 1-6 0H4v-5a3 3 0 1 0 0-6z" /></>,
    database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
    cloud: <><path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9Z" /></>,
    mobile: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 5h4m-3 13h2" /></>,
    headphones: <><path d="M4 13v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="12" width="4" height="7" rx="2" /><rect x="17" y="12" width="4" height="7" rx="2" /></>,
    gift: <><rect x="3" y="9" width="18" height="12" rx="1" /><path d="M2 6h20v4H2zm10 0v15m0-15H8a2 2 0 1 1 2-2z m0 2h4a2 2 0 1 0-2-2z" /></>,
    trophy: <><path d="M8 21h8m-4-4v4M7 4h10v6a5 5 0 0 1-10 0zM7 7H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4" /></>,
  };
  return <svg className={className} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name] || icons.folder}</svg>;
}

function IconPackPicker({ value, onChange }) {
  const groups = { 0: "Operaciones y finanzas", 14: "Personas y acceso", 26: "Contenido y comunicación", 40: "Herramientas y gestión" };
  return <div className="icon-pack-picker" role="group" aria-label="Pack de íconos">
    {portalIconOptions.map(([icon, label], index) => <Fragment key={icon}>{groups[index] && <h5 className="icon-pack-group-title">{groups[index]}</h5>}<button className={value === icon ? "is-selected" : ""} type="button" aria-label={label} aria-pressed={value === icon} title={label} onClick={() => onChange(icon)}><PortalIcon name={icon} /><span>{label}</span></button></Fragment>)}
  </div>;
}

function ContentIcon({ value, fallback = "document", className = "" }) {
  return portalIconOptions.some(([icon]) => icon === value)
    ? <PortalIcon name={value} className={className} />
    : value || <PortalIcon name={fallback} className={className} />;
}

function IconAssignment({ label, value, onChange, fallback = "document" }) {
  const selectedIcon = portalIconOptions.some(([icon]) => icon === value) ? value : fallback;
  return <details className="identity-icon-assignment"><summary><ContentIcon value={value} fallback={fallback} />{label}</summary><IconPackPicker value={selectedIcon} onChange={onChange} /></details>;
}

function categoryIcon(category, index = 0) {
  const icon = category?.icon;
  if (portalIconOptions.some(([value]) => value === icon)) return icon;
  const title = `${category?.title || ""} ${icon || ""}`.toLowerCase();
  if (/onboard|cliente|usuario|\buser\b/.test(title)) return "user";
  if (/operaci|cuenta|pago|wallet/.test(title)) return "wallet";
  if (/seguridad|fraude|validaci|shield/.test(title)) return "shield";
  if (/procedimiento|guía|manual|book/.test(title)) return "book";
  return ["user", "wallet", "shield", "book", "sparkles", "settings", "chart", "folder"][index % 8];
}

function leerConsultas() {
  try {
    return JSON.parse(localStorage.getItem(CONSULTAS_KEY)) || {};
  } catch {
    return {};
  }
}

function registrarConsulta(titulo) {
  const consultas = leerConsultas();
  const nuevasConsultas = {
    ...consultas,
    [titulo]: (consultas[titulo] || 0) + 1,
  };

  localStorage.setItem(CONSULTAS_KEY, JSON.stringify(nuevasConsultas));
  return nuevasConsultas;
}

const comunicadosIniciales = [
  {
    message: "Atención.\n\nEl día de hoy 17/09/2026 estaremos presentando intermitencias en el servicio de transferencias SPI debido a una actualización del BCP.\n\nEsto se llevará a cabo desde las 01:00 hs hasta las 03:00 hs.\n\nUna vez finalizadas las tareas de mantenimiento, el servicio volverá a operar con normalidad.\n\nLos servicios afectados son los siguientes:\n\n- Orbital Wallet\n- Orbital Retiros Azar Latino Paraguay",
    date: "17/09/2026",
    time: "16:38",
  },
  {
    message: "No hay comunicados nuevos disponibles.",
    date: "17/09/2026",
    time: "16:05",
  },
  {
    message: "HOLA HOLA HOLA",
    date: "17/09/2026",
    time: "16:04",
  },
];

function leerComunicados() {
  try {
    const guardados = JSON.parse(localStorage.getItem(COMUNICADOS_KEY));
    return Array.isArray(guardados) ? guardados : comunicadosIniciales;
  } catch {
    return comunicadosIniciales;
  }
}

function guardarComunicados(comunicados) {
  return fetch("/api/comunicados", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(comunicados),
  }).then(async (response) => {
    if (!response.ok) throw new Error("No se pudieron guardar los comunicados compartidos.");
    localStorage.setItem(COMUNICADOS_KEY, JSON.stringify(comunicados));
  });
}

function leerUsuarioAdmin() {
  return localStorage.getItem(ADMIN_USERNAME_KEY) || DEFAULT_ADMIN_USERNAME;
}

function leerUsuariosAdmin() {
  try {
    const usuarios = JSON.parse(localStorage.getItem(ADMIN_USERS_KEY));
    if (Array.isArray(usuarios) && usuarios.length > 0) {
      return normalizarUsuariosAdmin(usuarios);
    }
  } catch {
    // Usa las credenciales antiguas si la lista no existe o está dañada.
  }

  return [{ username: leerUsuarioAdmin(), role: ADMIN_ROLE }];
}

function normalizarUsuariosAdmin(usuarios) {
  return usuarios.map((usuario) => ({
    ...usuario,
    // The server is authoritative for roles. A username-based client override
    // can make the interface show admin controls for an agent account.
    role: usuario.role || AGENT_ROLE,
  }));
}

function usuariosSinCredenciales(usuarios) {
  return usuarios.map(({ password, ...usuario }) => usuario);
}

async function obtenerUsuariosAdmin() {
  const response = await fetch("/api/usuarios", { cache: "no-cache" });
  if (!response.ok) {
    throw new Error("No se pudieron cargar los usuarios compartidos.");
  }

  const usuarios = await response.json();
  if (!Array.isArray(usuarios)) {
    throw new Error("La lista de usuarios compartidos no es válida.");
  }

  const usuariosNormalizados = normalizarUsuariosAdmin(usuarios);
  localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(usuariosNormalizados));
  return usuariosNormalizados;
}

function guardarUsuariosAdmin(usuarios) {
  return fetch("/api/usuarios", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(usuarios),
  }).then(async (response) => {
    if (!response.ok) {
      throw new Error("No se pudieron guardar los usuarios compartidos.");
    }
    const result = await response.json();
    localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(result.users || usuariosSinCredenciales(usuarios)));
    return result.users || usuariosSinCredenciales(usuarios);
  });
}

function marcarActividadSesion() {
  if (localStorage.getItem(ADMIN_SESSION_KEY)) {
    const ultimaActividad = Number(localStorage.getItem(ADMIN_ACTIVITY_KEY));
    if (!ultimaActividad || Date.now() - ultimaActividad >= 30 * 1000) {
      localStorage.setItem(ADMIN_ACTIVITY_KEY, String(Date.now()));
    }
  }
}

function generarPassword() {
  const caracteres = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const randomValues = new Uint32Array(16);
  crypto.getRandomValues(randomValues);
  return Array.from(randomValues, (value) => caracteres[value % caracteres.length]).join("");
}

function leerSesionAdmin() {
  const sesion = localStorage.getItem(ADMIN_SESSION_KEY);
  if (!sesion) {
    return "";
  }

  const actividad = Number(localStorage.getItem(ADMIN_ACTIVITY_KEY));
  if (actividad && Date.now() - actividad >= SESSION_TIMEOUT_MS) {
    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(ADMIN_ACTIVITY_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
    return "";
  }

  if (!actividad) {
    marcarActividadSesion();
  }

  return sesion === "true" ? leerUsuarioAdmin() : sesion;
}

function leerRolSesionAdmin() {
  const sesion = leerSesionAdmin();
  if (!sesion) {
    return "";
  }

  return leerUsuariosAdmin().find((usuario) => usuario.username === sesion)?.role || AGENT_ROLE;
}

function proyectosUsuario(username = leerSesionAdmin()) {
  const user = leerUsuariosAdmin().find((item) => item.username === username);
  return Array.isArray(user?.projects) ? user.projects : [];
}

function guardarSesion(usuario) {
  const usuarios = leerUsuariosAdmin().filter((item) => item.username !== usuario.username);
  localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(usuariosSinCredenciales([...usuarios, usuario])));
  localStorage.setItem(ADMIN_SESSION_KEY, usuario.username);
  localStorage.setItem(ADMIN_SESSION_ROLE_KEY, usuario.role);
  if (usuario.mustChangePassword) {
    localStorage.setItem(ADMIN_MUST_CHANGE_PASSWORD_KEY, "true");
  } else {
    localStorage.removeItem(ADMIN_MUST_CHANGE_PASSWORD_KEY);
  }
  if (usuario.mustSetEmail) localStorage.setItem(ADMIN_MUST_SET_EMAIL_KEY, "true");
  else localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
  if (usuario.totpEnabled || localTotpExempt(usuario)) localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
  else localStorage.setItem(ADMIN_MUST_SET_TOTP_KEY, "true");
  marcarActividadSesion();
}

const procesos = [
  {
    title: "Crear una cuenta",
    category: "Onboarding",
    url: "",
  },
  {
    title: "Recuperar contraseña",
    category: "Onboarding",
    url: "",
  },
  {
    title: "Cancelar una cuenta",
    category: "Onboarding",
    url: "",
  },
  {
    title: "Transferencias",
    category: "Operaciones",
    url: "",
  },
  {
    title: "Caja de ahorro",
    category: "Operaciones",
    url: "",
  },
  {
    title: "Protocolo de Fraudes",
    category: "Seguridad",
    url: "",
  },
];

const categorias = [
  { icon: "👤", logo: "", title: "ONBOARDING", description: "Creación y gestión inicial de clientes", content: "", target: "onboarding" },
  { icon: "💳", logo: "", title: "OPERACIONES", description: "Gestión de operaciones y cuentas", content: "", target: "operaciones" },
  { icon: "🛡️", logo: "", title: "SEGURIDAD", description: "Validaciones y casos especiales", content: "", target: "seguridad" },
  { icon: "📚", logo: "", title: "PROCEDIMIENTOS", description: "Guías para gestionar casos de clientes", content: "", target: "procedimientos" },
];

const configuracionInicial = {
  logoUrl: "",
  backgroundColor: "",
  backgroundImage: "",
  payLogoUrl: "",
  payBackgroundColor: "",
  payBackgroundImage: "",
  mainLogoUrl: "",
  headerSubtitle: "Manual Interno de Atención y Procesos",
  communicationsTitle: "Comunicados",
  communicationsDescription: "Novedades y avisos importantes del equipo.",
  introTitle: "¿Qué necesitás hacer?",
  introDescription: "Seleccioná una categoría para acceder al procedimiento correspondiente.",
  popularTitle: "Procesos más utilizados",
  popularDescription: "Accedé directamente a los procedimientos que el equipo consulta con mayor frecuencia durante la atención.",
  faqTitle: "Preguntas frecuentes",
  faqDescription: "Consultá las respuestas a las preguntas más habituales del equipo.",
  faqLinkTitle: "Preguntas frecuentes",
  faqLinkText: "Consultar documentación →",
  faqIcon: "support",
  faqUrl: "",
  faqContent: "",
  suggestionsTitle: "Sugerencias",
  suggestionsDescription: "Ayudanos a mejorar el manual compartiendo tus ideas y propuestas.",
  suggestionsLinkTitle: "Enviar una sugerencia",
  suggestionsLinkText: "Abrir formulario →",
  suggestionsIcon: "sparkles",
  suggestionsUrl: "",
  footerBrand: "ORBITAL WALLET",
  footerNote: "Uso Interno - Desarrollado por Alvaro Villalba",
  categories: categorias,
  processes: procesos,
};

function combinarConfiguracion(config) {
  return {
    ...configuracionInicial,
    ...config,
    categories: (Array.isArray(config?.categories) ? config.categories : configuracionInicial.categories).map((categoria, index) => ({
      ...configuracionInicial.categories[index],
      ...categoria,
      logo: categoria.logo || "",
      content: categoria.content || "",
      documents: categoria.documents || documentosPorCategoria[categoria.target]?.documents || [],
    })),
    processes: Array.isArray(config?.processes) ? config.processes : configuracionInicial.processes,
  };
}

function getBrandStyles(content) {
  const isPay = typeof window !== "undefined" && window.location.pathname.includes("pay");
  const backgroundColor = isPay ? content.payBackgroundColor : content.backgroundColor;
  const backgroundImage = isPay ? content.payBackgroundImage : content.backgroundImage;
  return {
    "--page-background-color": backgroundColor || "#05050a",
    "--page-background-image": backgroundImage
      ? `url(${JSON.stringify(backgroundImage)})`
      : "none",
  };
}

function getPayBrandContent(content) {
  return { ...content, logoUrl: content.payLogoUrl || "", backgroundColor: content.payBackgroundColor || "", backgroundImage: content.payBackgroundImage || "" };
}

function getPayBrandStyles(content) {
  return getBrandStyles(getPayBrandContent(content));
}

const documentosPorCategoria = {
  onboarding: {
    icon: "👤",
    title: "Onboarding",
    description: "Procedimientos relacionados con la creación y gestión inicial de clientes.",
    documents: [
      { icon: "📄", title: "Crear una cuenta", url: procesos[0].url },
      { icon: "🔑", title: "Olvidé mi contraseña", url: procesos[1].url },
      { icon: "🚫", title: "Proceso de cancelación de cuenta", url: procesos[2].url },
    ],
  },
  operaciones: {
    icon: "💳",
    title: "Operaciones",
    description: "Procedimientos relacionados con operaciones y gestión de cuentas.",
    documents: [
      { icon: "💸", title: "Transferencias", url: procesos[3].url },
      { icon: "🏦", title: "Caja de ahorro", url: procesos[4].url },
      {
        icon: "🏛️",
        title: "Manual de Bancard",
        url: "",
      },
    ],
  },
  seguridad: {
    icon: "🛡️",
    title: "Seguridad",
    description: "Validaciones y procedimientos relacionados con casos especiales de seguridad.",
    documents: [{ icon: "🔒", title: "Protocolo de Fraudes", url: "" }],
  },
  procedimientos: {
    icon: "📚",
    title: "Procedimientos",
    description: "Guías internas para facilitar la gestión de casos durante la atención al cliente.",
    documents: [],
  },
};

function AgentNotificationsPanel({ username }) {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const refresh = async () => {
    try {
      const response = await fetch("/api/notificaciones", { cache: "no-cache" });
      if (!response.ok) throw new Error("No se pudieron cargar las notificaciones.");
      const result = await response.json();
      setNotifications(Array.isArray(result.notifications) ? result.notifications : []);
      setUnreadCount(Number(result.unreadCount) || 0);
      setError("");
    } catch (requestError) { setError(requestError.message); }
  };
  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 20000);
    return () => window.clearInterval(timer);
  }, [username]);
  const markRead = async (ids, markAll = false) => {
    if (saving || (!markAll && !ids.length)) return;
    setSaving(true);
    try {
      const response = await fetch("/api/notificaciones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, markAll }) });
      if (!response.ok) throw new Error("No se pudieron actualizar las notificaciones.");
      await refresh();
    } catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <details className="header-notifications" onToggle={(event) => { if (event.currentTarget.open) refresh(); }}>
    <summary aria-label={`Notificaciones${unreadCount ? `, ${unreadCount} sin leer` : ""}`} title="Notificaciones">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      {unreadCount > 0 && <span className="header-notifications-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
    </summary>
    <section className="header-notifications-panel" aria-label="Panel de notificaciones">
      <header><div><strong>Notificaciones</strong><small>{unreadCount ? `${unreadCount} sin leer` : "Todo al día"}</small></div>{unreadCount > 0 && <button type="button" onClick={() => markRead([], true)} disabled={saving}>Marcar todas como leídas</button>}</header>
      {error && <p className="header-notifications-error" role="alert">{error}</p>}
      {!notifications.length && !error ? <p className="header-notifications-empty">Todavía no hay notificaciones.</p> : <div className="header-notifications-list">{notifications.map((item) => <article key={item.id} className={item.read ? "is-read" : "is-unread"}>
        <a href={item.href || "#"}><strong>{item.title}</strong><p>{item.summary}</p><small>{item.author} · {item.createdAt ? new Date(item.createdAt).toLocaleString("es-PY", { dateStyle: "short", timeStyle: "short" }) : ""}</small></a>
        {!item.read && <button type="button" onClick={() => markRead([item.id])} disabled={saving}>Marcar leída</button>}
      </article>)}</div>}
    </section>
  </details>;
}

function Header({ content, username = "" }) {
  const activeUsername = username || leerSesionAdmin();
  const isAdministrator = Boolean(activeUsername) && leerRolSesionAdmin() === ADMIN_ROLE;
  const isAgent = Boolean(activeUsername) && leerRolSesionAdmin() === AGENT_ROLE;
  const currentPath = window.location.pathname;
  const isAdminMode = currentPath === "/admin" || currentPath.startsWith("/admin/");
  const isModuleSelector = currentPath === "/modulos" || currentPath === "/admin";
  const moduleHref = isAdminMode ? "/admin" : "/modulos";
  const theme = "dark";
  const currentRoute = currentPath.replace(/^\/+|\/+$/g, "");
  const isWalletCategory = content.categories?.some((category) => category.target === currentRoute);
  const isPayRoute = currentPath === "/orbital-pay"
    || currentPath.startsWith("/orbital-pay/")
    || currentPath === "/cuenta/seguridad"
    || currentPath === "/admin/pay"
    || currentPath.startsWith("/admin/pay/")
    || currentPath === "/admin/identidad-visual/pay"
    || currentPath.startsWith("/admin/identidad-visual/pay/");
  const isWalletModule = !isPayRoute && (isWalletCategory
    || (currentPath === "/" && Boolean(activeUsername))
    || currentPath === "/admin/wallet"
    || currentPath === "/wallet/llamadas"
    || currentPath === "/admin/wallet/llamadas"
    || currentPath === "/admin/contenido"
    || currentPath === "/admin/nuevo"
    || currentPath === "/admin/historial"
    || currentPath === "/admin/simulador-orbital-wallet-app"
    || currentPath === "/simulador-orbital-wallet-app"
    || currentPath.startsWith("/admin/documento/")
    || currentPath.startsWith("/documentos/")
    || currentPath.startsWith("/comunicados"));
  const sharedSolutionsLogo = content.payLogoUrl || "/orbital-solutions-transparent.png";
  const configuredLogo = isWalletModule ? content.logoUrl : sharedSolutionsLogo;
  const activeLogo = configuredLogo || logo;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
    window.dispatchEvent(new CustomEvent("orbital-theme-change", { detail: theme }));
  }, []);

  useEffect(() => {
    if (!activeUsername) return undefined;
    let cancelled = false;
    const validateSession = async () => {
      try {
        const response = await fetch("/api/auth/session");
        if (!response.ok && !cancelled) {
          localStorage.removeItem(ADMIN_SESSION_KEY);
          localStorage.removeItem(ADMIN_SESSION_ROLE_KEY);
          localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
          localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
          localStorage.removeItem(ADMIN_ACTIVITY_KEY);
          window.location.replace("/");
          return;
        }
        if (response.ok && !cancelled) {
          const { user } = await response.json();
          if (!user?.username) return;
          const cachedSessionUser = { ...user };
          delete cachedSessionUser.sessionToken;
          const cachedUser = leerUsuariosAdmin().find((item) => item.username === user.username);
          const oldProjects = JSON.stringify([...(cachedUser?.projects || ["wallet", "pay"])].sort());
          const newProjects = JSON.stringify([...(user.projects || ["wallet", "pay"])].sort());
          const roleChanged = cachedUser?.role !== user.role;
          const projectsChanged = oldProjects !== newProjects;
          const users = leerUsuariosAdmin().filter((item) => item.username !== user.username);
          localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify([...users, cachedSessionUser]));
          localStorage.setItem(ADMIN_SESSION_ROLE_KEY, user.role);
          if (user.mustSetEmail) localStorage.setItem(ADMIN_MUST_SET_EMAIL_KEY, "true");
          else localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
          if (user.totpEnabled || localTotpExempt(user)) localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
          else localStorage.setItem(ADMIN_MUST_SET_TOTP_KEY, "true");
          if (roleChanged || projectsChanged) {
            const requiresPay = window.location.pathname.startsWith("/orbital-pay");
            const portalMatch = window.location.pathname.match(/^\/(?:admin\/)?portal\/([^/]+)/);
            const requiredProject = portalMatch ? decodeURIComponent(portalMatch[1]) : requiresPay ? "pay" : "wallet";
            if (user.role !== ADMIN_ROLE && !user.projects?.includes(requiredProject) && window.location.pathname !== "/modulos") {
              window.location.replace("/modulos");
            } else if (window.location.pathname === "/modulos" || window.location.pathname === "/admin") {
              window.location.reload();
            } else if (roleChanged) {
              window.location.reload();
            }
          }
        }
      } catch {
        // A temporary network error does not end the local session.
      }
    };
    validateSession();
    const timer = window.setInterval(validateSession, 30 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeUsername]);

  const cerrarSesion = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(ADMIN_SESSION_ROLE_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
    localStorage.removeItem(ADMIN_ACTIVITY_KEY);
    window.location.href = "/";
  };

  return (
    <header className="hero">
      <div className="hero-actions">
        {activeUsername && <details className="header-options header-account-menu">
          <summary><span className="header-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.5 3.1-5.5 7-5.5s6.3 2 7 5.5" /></svg></span><span className="header-account-name">{activeUsername}</span><svg className="header-options-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg></summary>
          <div className="header-options-menu">
            <div className="header-account-status"><span className="header-account-status-dot" />{isAdministrator ? "Cuenta administradora" : "Cuenta de agente"}</div>
            <a className="header-option-link" href="/cuenta/seguridad"><span className="header-option-icon" aria-hidden="true">⚙</span><span>Seguridad de la cuenta</span></a>
            {isAdministrator && currentPath !== "/admin" && <a className="header-option-link" href="/admin"><span className="header-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 20V8l8-5 8 5v12h-6v-7h-4v7z" /></svg></span><span>Panel de administración</span></a>}
            {isAdministrator && isAdminMode && <a className="header-option-link" href="/modulos"><span className="header-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.5 3.1-5.5 7-5.5s6.3 2 7 5.5" /><path d="M19 5v4m-2-2h4" /></svg></span><span>Pasar a modo agente</span></a>}
            {!isModuleSelector && <a className="header-option-link" href={moduleHref}><span className="header-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg></span><span>Cambiar módulo</span></a>}
            <button className="header-option-link" type="button" onClick={cerrarSesion}><span className="header-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M10 17l5-5-5-5m5 5H3m10-9h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></svg></span><span>Cerrar sesión</span></button>
          </div>
        </details>}
        {isAgent && <AgentNotificationsPanel username={activeUsername} />}
      </div>
      <div className="hero-content">
        <img src={activeLogo} alt={isPayRoute ? "Orbital Pay" : isWalletModule && !currentPath.includes("pay") ? "Orbital Wallet" : "Orbital Solutions"} className={`logo-image${configuredLogo ? " logo-image-custom" : " logo-image-orbital"}${configuredLogo && theme === "light" ? " logo-image-theme-light" : ""}`} />
        <div>
          <p>{content.headerSubtitle}</p>
        </div>
      </div>
    </header>
  );
}

function Footer({ content }) {
  return (
    <footer>
      <strong>{content.footerBrand}</strong>
      <small>{content.footerNote}</small>
    </footer>
  );
}

function NavigationLinks({ admin = false, backHref }) {
  const destination = backHref || (admin ? "/admin" : "/");
  return (
    <div className="navigation-links">
      <a className="back-link" href={destination}><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>Volver atrás</span></a>
      <a className="back-link" href={admin ? "/admin" : "/"}><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /></svg></span><span>Volver al inicio</span></a>
    </div>
  );
}

function slugifyDocumentTitle(title) {
  return title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function getDocumentRoute(category, document) {
  return `/documentos/${category.target}/${slugifyDocumentTitle(document.title)}`;
}

function getAdminDocumentEditorRoute(category, document) {
  return `/admin/documento/${category.target}/${slugifyDocumentTitle(document.title)}`;
}

function findDocumentForProcess(content, process) {
  for (const category of content.categories) {
    const document = category.documents.find((item) => item.url === process.url || item.title === process.title);
    if (document) {
      return { category, document };
    }
  }
  return null;
}

function WalletHtmlDocumentFrame({ html, htmlUrl, title }) {
  const frameRef = useRef(null);
  const cleanHtml = htmlUrl ? undefined : DOMPurify.sanitize(String(html || "")
    .replace(/<a\b[^>]*>[\s\S]*?\b(?:editar|edit)\b[\s\S]*?<\/a\s*>/gi, "")
    .replace(/<button\b[^>]*>(?:(?!<\/button>)[\s\S]){0,1000}?(?:guardar(?:\s+una)?\s+copia|imprimir(?:\s*\/\s*pdf)?|save\s+copy|print)(?:(?!<\/button>)[\s\S]){0,1000}?<\/button>/gi, "")
    .replace(/\scontenteditable(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, ""), { WHOLE_DOCUMENT: true });
  const applyTheme = () => {
    try {
      const frameDocument = frameRef.current?.contentDocument;
      if (!frameDocument) return;
      restoreImportedDocumentMain(frameDocument);
      normalizeWordDefinitionTables(frameDocument);
      const light = document.documentElement.dataset.theme === "light";
      frameDocument.documentElement.dataset.orbitalTheme = light ? "light" : "dark";
      let style = frameDocument.getElementById("orbital-reader-width-theme");
      if (!style) { style = frameDocument.createElement("style"); style.id = "orbital-reader-width-theme"; frameDocument.head.appendChild(style); }
      style.textContent = `.wrap{width:100%!important;max-width:none!important;padding-left:clamp(20px,3vw,64px)!important;padding-right:clamp(20px,3vw,64px)!important}.content{width:100%!important;max-width:none!important;padding-left:clamp(20px,3vw,64px)!important;padding-right:clamp(20px,3vw,64px)!important}${light ? `:root[data-orbital-theme="light"]{color-scheme:light;--bg:#f0ede7;--panel:#fbfaf7;--panel2:#ece8e1;--line:#d8d1c7;--text:#25364a;--muted:#667589}body{background:#f0ede7!important;color:#25364a!important}.sidebar,aside{background:linear-gradient(180deg,#f7f4ef,#eae5dd)!important;border-color:#d8d1c7!important}.sidebar a{color:#344860!important}.sidebar a:hover,.sidebar a.active{background:#eadfe1!important;color:#922d43!important}.topbar{background:#fbfaf7f2!important;border-color:#d8d1c7!important;color:#52647a!important}.intro,.topic,article,.card,.side-note,.shot,.content-card,section.topic{background:#fff!important;border-color:#d8d1c7!important;color:#25364a!important;box-shadow:0 8px 24px #53473512!important}.intro h1,.topic h1,.topic h2,.topic h3,.topic h4{color:#25364a!important}.intro p,.topic p,.topic li,.content-card,footer,figcaption{color:#42546b!important}.note{background:#f7e9e8!important;border-color:#c73350!important;color:#4a3540!important}.toolbar button,.topbar button{background:#fff!important;border-color:#d2c8bd!important;color:#344860!important}.toolbar button.primary,.topbar button.primary{background:#c73350!important;color:#fff!important}a{color:#a9274c!important}` : ""}`;
      let docxStyle = frameDocument.getElementById("orbital-reader-docx-layout");
      if (!docxStyle) { docxStyle = frameDocument.createElement("style"); docxStyle.id = "orbital-reader-docx-layout"; frameDocument.head.appendChild(docxStyle); }
      docxStyle.textContent = DOCX_LAYOUT_STYLES;
      // Some legacy uploads contain only unstyled article markup. Give those a
      // readable Orbital fallback while leaving authored guide designs intact.
      let hasAuthoredStyles = false;
      for (const sheet of frameDocument.styleSheets) {
        if (["orbital-reader-width-theme", "orbital-reader-fallback"].includes(sheet.ownerNode?.id)) continue;
        try {
          if (sheet.cssRules.length) { hasAuthoredStyles = true; break; }
        } catch {
          hasAuthoredStyles = true;
          break;
        }
      }
      let fallback = frameDocument.getElementById("orbital-reader-fallback");
      if (!hasAuthoredStyles) {
        if (!fallback) { fallback = frameDocument.createElement("style"); fallback.id = "orbital-reader-fallback"; frameDocument.head.appendChild(fallback); }
        fallback.textContent = `html{color-scheme:dark;background:#0b0b0b}body{margin:0!important;padding:clamp(24px,4vw,56px)!important;background:#0b0b0b!important;color:#e9e7e7!important;font:15px/1.7 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif!important}body>*{max-width:1040px;margin-left:auto!important;margin-right:auto!important}h1,h2,h3,h4{color:#f4eeee;font-family:inherit;line-height:1.2}h1{font-size:clamp(30px,4vw,44px);letter-spacing:-.035em}h2{font-size:clamp(23px,3vw,32px)}p,li{color:#aaa6a8}a{color:#ee4760}img,video,iframe{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}th,td{padding:10px;border:1px solid #333}blockquote{margin-left:0;padding:12px 18px;border-left:3px solid #ee4760;background:#171717;border-radius:0 10px 10px 0}`;
      } else if (fallback) {
        fallback.remove();
      }
    } catch { /* La fuente HTML sigue disponible dentro del marco aislado. */ }
  };
  useEffect(() => {
    const observer = new MutationObserver(applyTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { observer.disconnect(); frameRef.current?._heightObserver?.disconnect(); };
  }, []);
  const handleLoad = () => {
    const frame = frameRef.current;
    applyTheme();
    try {
      const frameDocument = frame?.contentDocument;
      if (!frameDocument) return;
      const resize = () => { frame.style.height = `${Math.max(frameDocument.documentElement.scrollHeight, frameDocument.body?.scrollHeight || 0, window.innerHeight * 0.85)}px`; };
      resize();
      if (frame._hashNavigation) frameDocument.removeEventListener("click", frame._hashNavigation, true);
      frame._hashNavigation = (event) => {
        const link = event.target.closest?.('a[href^="#"]');
        if (!link) return;
        const id = decodeURIComponent((link.getAttribute("href") || "").slice(1));
        const target = id && frameDocument.getElementById(id);
        if (!target) return;
        event.preventDefault();
        frameDocument.querySelectorAll(".sidebar nav a, aside nav a").forEach((item) => {
          item.classList.toggle("active", item === link);
          if (item === link) item.setAttribute("aria-current", "location");
          else item.removeAttribute("aria-current");
        });
        const top = frame.getBoundingClientRect().top + window.scrollY + target.getBoundingClientRect().top;
        window.scrollTo({ top, behavior: "smooth" });
      };
      frameDocument.addEventListener("click", frame._hashNavigation, true);
      frame._heightObserver?.disconnect();
      frame._heightObserver = new ResizeObserver(resize);
      frame._heightObserver.observe(frameDocument.documentElement);
    } catch { /* En caso de restricciones del navegador, el marco mantiene su altura mínima. */ }
  };
  return <div className="integrated-document-original"><iframe ref={frameRef} title={`Documento original: ${title}`} {...(htmlUrl ? { src: htmlUrl } : { srcDoc: cleanHtml })} sandbox="allow-same-origin" onLoad={handleLoad} /></div>;
}

function DocumentPage({ document, category, content }) {
  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main className="category-page integrated-document-page">
        <NavigationLinks backHref={category?.target ? `/${category.target}` : "/"} />
        <article className="integrated-document">
          <header className="integrated-document-header">
            <div className="integrated-document-icon"><ContentIcon value={document.icon} /></div>
            <div>
              {category && <small>{category.title}</small>}
              <h1>{document.title}</h1>
            </div>
          </header>
          {/<html\b/i.test(document.content || "") ? (
            <WalletHtmlDocumentFrame html={document.content} htmlUrl={document.originalHtmlUrl} title={document.title} />
          ) : document.originalHtmlUrl ? (
            <WalletHtmlDocumentFrame htmlUrl={document.originalHtmlUrl} title={document.title} />
          ) : document.content ? (
            <div className="integrated-document-content">
              <div dangerouslySetInnerHTML={{ __html: documentoAHtml(document.content) }} />
            </div>
          ) : (
            <div className="document-content-pending">
              <p>Este documento todavía no tiene una copia integrada.</p>
              {document.url && <a href={document.url} target="_blank" rel="noopener noreferrer">Abrir documento original ↗</a>}
            </div>
          )}
          {document.content && document.url && (
            <a className="document-source-link" href={document.url} target="_blank" rel="noopener noreferrer">
              Abrir documento original ↗
            </a>
          )}
        </article>
      </main>
    </div>
  );
}

function CategoryPage({ category, categoryContent, onConsultation, content }) {
  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main className="category-page">
        <NavigationLinks backHref="/" />
        <section className="category-detail">
          <div className="category-detail-icon">
            {categoryContent.logo ? <img src={categoryContent.logo} alt="" /> : portalIconOptions.some(([value]) => value === category.icon) ? <PortalIcon name={category.icon} /> : category.icon}
          </div>
          <h1>{category.title}</h1>
          <p>{category.description}</p>
          {categoryContent.content && <div className="category-extra-content">{categoryContent.content}</div>}
        </section>
        {categoryContent.documents.length > 0 ? (
          <div className="document-list">
            {categoryContent.documents.map((document) => (
              <a className="document-link" href={getDocumentRoute(categoryContent, document)} key={document.title} onClick={() => onConsultation(document.title)}>
              <span><ContentIcon value={document.icon} /></span>
                <div>
                  <strong>{document.title}</strong>
                  <small>{document.content ? "Leer documento →" : "Ver documento →"}</small>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <div className="empty-section">
            <span>📖</span>
            <p>HOLA HOLA HOLA</p>
          </div>
        )}
      </main>
    </div>
  );
}

function communicationIdentity(comunicado) {
  return comunicado.publishedAt || `${comunicado.date || ""}-${comunicado.time || ""}-${comunicado.message || ""}`;
}

function CommunicationCard({ comunicado, onDelete, onEdit, compact = false }) {
  const safeMessage = DOMPurify.sanitize(comunicado.message || "");
  const preview = compact
    ? new DOMParser().parseFromString(safeMessage.replace(/<\/(?:p|div|li|h[1-6])>/gi, " "), "text/html").body.textContent.replace(/\s+/g, " ").trim()
    : "";
  return (
    <article className={`communication-item${compact ? " communication-item-compact" : ""}`}>
      <span>📢</span>
      <div className="communication-item-body">
        {compact ? <>
          <p className="communication-item-preview">{preview || "Comunicado sin texto."}</p>
          <details className="communication-item-details"><summary>Leer comunicado</summary><div className="communication-item-message" dangerouslySetInnerHTML={{ __html: safeMessage }} /></details>
        </> : <div className="communication-item-message" dangerouslySetInnerHTML={{ __html: safeMessage }} />}
        <small>{comunicado.date} - {comunicado.time}</small>
      </div>
      {(onEdit || onDelete) && <div className="communication-item-actions">
        {onEdit && <button className="communication-edit" type="button" onClick={onEdit}>Editar</button>}
        {onDelete && (
        <button className="communication-delete" type="button" onClick={onDelete}>
          Eliminar
        </button>
        )}
      </div>}
    </article>
  );
}

function CommunicationsPage({ comunicados, content, previousOnly = false, project = "wallet" }) {
  const avisos = previousOnly ? comunicados.slice(1) : comunicados.slice(0, 1).filter(Boolean);

  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main className="category-page">
        <NavigationLinks backHref={previousOnly ? (project === "pay" ? "/orbital-pay/comunicados" : "/comunicados") : (project === "pay" ? "/orbital-pay" : "/")} />
        <section className="category-detail">
          <div className="category-detail-icon">📢</div>
          <h1>{previousOnly ? "Comunicados anteriores" : "Comunicados"}</h1>
          <p>
            {previousOnly
              ? "Historial de avisos publicados anteriormente."
              : "Novedades y avisos importantes del equipo."}
          </p>
        </section>

        <div className="communications-list">
          {avisos.length > 0 ? (
            avisos.map((comunicado) => (
              <CommunicationCard
                comunicado={comunicado}
                key={`${comunicado.date}-${comunicado.time}-${comunicado.message}`}
                compact={previousOnly}
              />
            ))
          ) : (
            <div className="empty-section">
              <span>📢</span>
              <p>No hay comunicados anteriores disponibles.</p>
            </div>
          )}
        </div>

        {!previousOnly && comunicados.length > 1 && (
          <a className="category-link communication-action" href={project === "pay" ? "/orbital-pay/comunicados/anteriores" : "/comunicados/anteriores"}>
            Ver comunicados anteriores →
          </a>
        )}
      </main>
    </div>
  );
}

function PublicLoginSection({ redirectTo = "/admin" }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [error, setError] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryConfirm, setRecoveryConfirm] = useState("");
  const [recoveryToken, setRecoveryToken] = useState("");
  const [recoveryVerified, setRecoveryVerified] = useState(false);

  const authenticate = async (event) => {
    event.preventDefault();
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password, ...(otpRequired ? { otp } : {}) }),
      });
      const result = await response.json();
      if (response.status === 401 && result.otpRequired) { setOtpRequired(true); setOtp(""); setError(""); return; }
      if (!response.ok) {
        setError(result.error || "No se pudo iniciar sesión.");
        return;
      }
      const usuario = result.user;
      guardarSesion(usuario);
      const safeRedirect = typeof redirectTo === "string"
        && redirectTo.startsWith("/")
        && !redirectTo.startsWith("//")
        && redirectTo !== "/"
        ? redirectTo
        : "/modulos";
      window.location.href = usuario.mustChangePassword ? "/cambiar-password" : usuario.mustSetEmail ? "/configurar-correo" : totpSetupRequired(usuario) ? "/cuenta/seguridad" : safeRedirect;
    } catch {
      setError("No se pudo conectar con el servidor de acceso.");
    }
  };

  const verifyRecovery = async (event) => {
    event.preventDefault();
    try {
      const response = await fetch("/api/auth/recover-password/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: recoveryEmail.trim(), code: recoveryCode }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo verificar la cuenta.");
      setRecoveryToken(result.recoveryToken); setRecoveryVerified(true); setError("");
    } catch (recoveryError) { setError(recoveryError.message || "No se pudo verificar la cuenta."); }
  };

  const completePasswordRecovery = async (event) => {
    event.preventDefault();
    if (recoveryPassword !== recoveryConfirm) { setError("Las contraseñas no coinciden."); return; }
    try {
      const response = await fetch("/api/auth/recover-password/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recoveryToken, password: recoveryPassword }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo guardar la nueva contraseña.");
      setUsername(recoveryEmail.trim()); setPassword(""); setOtpRequired(false); setOtp(""); setRecovering(false);
      setRecoveryCode(""); setRecoveryPassword(""); setRecoveryConfirm(""); setRecoveryToken(""); setRecoveryVerified(false); setError("Contraseña actualizada. Ya podés iniciar sesión con tu correo y la nueva contraseña.");
    } catch (recoveryError) { setError(recoveryError.message || "No se pudo guardar la nueva contraseña."); }
  };

  if (recovering) return (
    <section className="public-login-section">
      <div className="section-heading"><h2>{recoveryVerified ? "Definí una nueva contraseña" : "Verificá tu cuenta"}</h2><p>{recoveryVerified ? `La verificación de ${recoveryEmail} fue correcta. Ahora ingresá la nueva contraseña.` : "Primero confirmá el correo asociado y el código de 6 dígitos de Google Authenticator."}</p></div>
      <form className="public-login-form" onSubmit={recoveryVerified ? completePasswordRecovery : verifyRecovery}>
        {!recoveryVerified ? <>
          <label>Correo electrónico<input type="email" value={recoveryEmail} onChange={(event) => setRecoveryEmail(event.target.value)} autoComplete="email" required /></label>
          <label>Código de Google Authenticator<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
        </> : <>
          <label>Nueva contraseña<input type="password" minLength={8} value={recoveryPassword} onChange={(event) => setRecoveryPassword(event.target.value)} autoComplete="new-password" required /></label>
          <label>Confirmar contraseña<input type="password" minLength={8} value={recoveryConfirm} onChange={(event) => setRecoveryConfirm(event.target.value)} autoComplete="new-password" required /></label>
        </>}
        {error && <p className="public-login-error" role="alert">{error}</p>}
        <button type="submit">{recoveryVerified ? "Guardar nueva contraseña" : "Verificar correo y código"}</button>
        {recoveryVerified && <button type="button" className="public-otp-back" onClick={() => { setRecoveryVerified(false); setRecoveryToken(""); setRecoveryPassword(""); setRecoveryConfirm(""); setError(""); }}>Volver a verificar</button>}
        <button type="button" className="public-otp-back" onClick={() => { setRecovering(false); setRecoveryVerified(false); setRecoveryToken(""); setError(""); }}>Volver al inicio de sesión</button>
      </form>
    </section>
  );

  if (otpRequired) {
    return (
      <section className="public-login-section public-otp-section">
        <div className="section-heading">
          <h2>Verificación en dos pasos</h2>
          <p>Ingresá el código de 6 dígitos de Google Authenticator para continuar con la sesión de <strong>{username.trim()}</strong>.</p>
        </div>
        <form className="public-login-form" onSubmit={authenticate}>
          <label>
            Código de autenticación
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(event) => { setOtp(event.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }} autoFocus required />
          </label>
          {error && <p className="public-login-error" role="alert">{error}</p>}
          <button type="submit">Verificar código</button>
          <button type="button" className="public-otp-back" onClick={() => { setOtpRequired(false); setOtp(""); setError(""); }}>Volver al inicio de sesión</button>
        </form>
      </section>
    );
  }

  return (
    <section className="public-login-section">
      <div className="section-heading">
        <h2>Iniciar sesión</h2>
        <p>Accedé con tu usuario o correo asociado y contraseña.</p>
      </div>
      <form className="public-login-form" onSubmit={authenticate}>
        <label>
          Usuario
          <input type="text" value={username} onChange={(event) => { setUsername(event.target.value); setError(""); }} autoComplete="username" placeholder="Usuario o correo asociado" required />
        </label>
        <label>
          Contraseña
          <input type="password" value={password} onChange={(event) => { setPassword(event.target.value); setError(""); }} required />
        </label>
        {error && <p className="public-login-error" role="alert">{error}</p>}
        <button type="submit">Ingresar</button>
        <button type="button" className="public-otp-back" onClick={() => { setRecoveryEmail(username.includes("@") ? username : ""); setRecovering(true); setError(""); }}>¿Olvidaste tu contraseña?</button>
      </form>
    </section>
  );
}

function ModulePicker({ content, isAdmin = false }) {
  const [customPortals, setCustomPortals] = useState([]);
  const [showPortalForm, setShowPortalForm] = useState(false);
  const [portalName, setPortalName] = useState("");
  const [portalDescription, setPortalDescription] = useState("");
  const portalIcon = "folder";
  const [portalError, setPortalError] = useState("");
  const [savingPortal, setSavingPortal] = useState(false);
  useEffect(() => {
    fetch("/api/modulos", { cache: "no-cache" }).then((response) => response.ok ? response.json() : []).then((items) => setCustomPortals(Array.isArray(items) ? items : [])).catch(() => setPortalError("No se pudieron cargar los portales creados."));
  }, [isAdmin]);
  const createPortal = async (event) => {
    event.preventDefault();
    setSavingPortal(true); setPortalError("");
    try {
      const response = await fetch("/api/modulos", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify([...customPortals, { id: crypto.randomUUID(), name: portalName.trim(), description: portalDescription.trim(), icon: portalIcon }]) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo crear el portal.");
      setCustomPortals(result.modules || []); setPortalName(""); setPortalDescription(""); setShowPortalForm(false);
    } catch (error) { setPortalError(error.message || "No se pudo crear el portal."); }
    finally { setSavingPortal(false); }
  };
  // /modulos is the admin's agent-facing mode. Use the same project grants as
  // an agent there; /admin remains the separate administration surface.
  const projects = isAdmin ? ["wallet", "pay"] : proyectosUsuario();
  const walletHref = isAdmin ? "/admin/wallet" : "/";
  const payHref = isAdmin ? "/admin/pay" : "/orbital-pay";
  return <div className={`app${isAdmin ? " admin-home-module-picker" : ""}`} data-theme="dark" style={getBrandStyles(content)}>
    <Header content={content} />
    <main className="module-picker">
      <div className="section-heading"><span className="pay-kicker">{isAdmin ? "CENTRO DE ADMINISTRACIÓN" : "PLATAFORMA ORBITAL"}</span><h1>{isAdmin ? "Elegí un módulo" : "¿A qué módulo querés ingresar?"}</h1><p>{isAdmin ? "Seleccioná el espacio que querés administrar." : "Elegí el espacio de trabajo que necesitás usar."}</p></div>
      <div className={`module-grid${isAdmin ? " admin-home-module-grid" : ""}`}>
        {projects.includes("wallet") && <a className="module-card wallet-module" href={walletHref}><span className="module-symbol" aria-hidden="true"><PortalIcon name={content.walletModuleIcon || "wallet"} /></span><span className="module-tag">{isAdmin ? "CONTENIDO Y ACCESOS" : "ATENCIÓN Y OPERACIONES"}</span><h2>Orbital Wallet</h2><p>{isAdmin ? "Administrá comunicados, documentación y portales de Wallet." : "Manuales, procedimientos y comunicados del equipo."}</p><span className="module-cta">{isAdmin ? "Administrar Wallet" : "Ingresar a Wallet"} <b>→</b></span></a>}
        {projects.includes("wallet") && <a className="module-card" href={isAdmin ? "/admin/wallet/llamadas" : "/wallet/llamadas"}><span className="module-symbol" aria-hidden="true"><PortalIcon name="headphones" /></span><span className="module-tag">LLAMADAS A CLIENTES</span><h2>Grabaciones</h2><p>{isAdmin ? "Escuchá y descargá los audios de llamadas guardados por el equipo." : "Registrá los datos del cliente y guardá el audio de la llamada."}</p><span className="module-cta">{isAdmin ? "Revisar grabaciones" : "Guardar una llamada"} <b>→</b></span></a>}
        {projects.includes("pay") && <a className="module-card pay-module" href={payHref}><span className="module-symbol" aria-hidden="true"><PortalIcon name={content.payModuleIcon || "card"} /></span><span className="module-tag">{isAdmin ? "CASINOS Y OPERACIONES" : "GESTIÓN DE CASINOS"}</span><h2>Orbital Pay</h2><p>{isAdmin ? "Configurá casinos y métodos de pago para los procesos de Pay." : "Administrá casinos, contactos y el estado de cada operación."}</p><span className="module-cta">{isAdmin ? "Administrar Pay" : "Ingresar a Pay"} <b>→</b></span></a>}
        {customPortals.filter((portal) => isAdmin || projects.includes(portal.id)).map((portal) => <a className="module-card custom-portal-module" href={`${isAdmin ? "/admin/portal" : "/portal"}/${encodeURIComponent(portal.id)}`} key={portal.id}><span className="module-symbol"><PortalIcon name={portal.brand?.icon || portal.icon || "folder"} /></span><span className="module-tag">PORTAL DE TRABAJO</span><h2>{portal.name}</h2><p>{portal.description || "Espacio de trabajo para organizar contenido, avisos y accesos."}</p><span className="module-cta">{isAdmin ? "Administrar portal" : "Ingresar al portal"} <b>→</b></span></a>)}
        {isAdmin && <section className="module-card create-portal-card"><span className="module-symbol"><PortalIcon name="sparkles" /></span><span className="module-tag">NUEVO ESPACIO</span><h2>Crear un portal</h2><p>Agregá un módulo de trabajo con una estructura inicial como Wallet y Pay.</p>{!showPortalForm ? <button type="button" className="module-cta create-portal-trigger" onClick={() => setShowPortalForm(true)}>Crear portal <b>→</b></button> : <form className="create-portal-form" onSubmit={createPortal}><label>Nombre del portal<input value={portalName} onChange={(event) => setPortalName(event.target.value)} maxLength="80" placeholder="Ej. Orbital Soporte" required /></label><label>Descripción<input value={portalDescription} onChange={(event) => setPortalDescription(event.target.value)} maxLength="240" placeholder="¿Para qué se usará este espacio?" /></label><div><button type="submit" disabled={savingPortal}>{savingPortal ? "Creando…" : "Crear portal"}</button><button type="button" className="create-portal-cancel" onClick={() => { setShowPortalForm(false); setPortalError(""); }}>Cancelar</button></div></form>}{portalError && <p className="create-portal-error" role="alert">{portalError}</p>}</section>}
        {isAdmin && <a className="module-card portals-module" href="/admin/portales"><span className="module-symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></svg></span><span className="module-tag">ACCESOS COMPARTIDOS</span><h2>Gestión de portales</h2><p>Administrá en un solo lugar los enlaces disponibles para Orbital Wallet y Orbital Pay.</p><span className="module-cta">Gestionar portales <b>→</b></span></a>}
        {isAdmin && <a className="module-card studio-module" href="/admin/studio"><span className="module-symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4z" /><path d="m14.8 5.7 3.5 3.5M4 20.8 8.2 20" /></svg></span><span className="module-tag">HERRAMIENTAS DE CONTENIDO</span><h2>Orbital Studio</h2><p>Importá archivos, organizá el contenido y prepará guías visuales para Wallet o Pay.</p><span className="module-cta">Abrir constructor <b>→</b></span></a>}
        {isAdmin && <a className="module-card identity-module" href="/admin/identidad-visual"><span className="module-symbol" aria-hidden="true"><PortalIcon name={content.mainModuleIcon || "sparkles"} /></span><span className="module-tag">PERSONALIZACIÓN</span><h2>Identidad visual</h2><p>Configurá la apariencia de Wallet, Pay y los portales de trabajo.</p><span className="module-cta">Administrar identidad <b>→</b></span></a>}
        {isAdmin && <a className="module-card users-module" href="/admin/usuarios"><span className="module-symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.5 3.1-5.5 7-5.5s6.3 2 7 5.5" /><path d="M18.5 5.5v4m-2-2h4" /></svg></span><span className="module-tag">CUENTAS Y PERMISOS</span><h2>Usuarios y acceso</h2><p>Creá usuarios, asigná módulos y administrá contraseñas, roles y estado de acceso.</p><span className="module-cta">Administrar usuarios <b>→</b></span></a>}
        {!projects.length && <p className="module-access-empty">Tu cuenta no tiene módulos habilitados. Contactá a un administrador.</p>}
      </div>
    </main>
  </div>;
}

function AdminModulePicker({ content }) {
  return <ModulePicker content={{ ...content, headerSubtitle: "Administración · Plataforma Orbital" }} isAdmin />;
}

function portalBaseContent(content, portal) {
  return {
    title: portal.name,
    description: portal.description || "Organizá la información y los procesos de este equipo.",
    categories: (content.categories || []).map((category, index) => ({
      id: category.target || crypto.randomUUID(),
      icon: categoryIcon(category, index),
      title: category.title,
      description: category.description || "",
      documents: (category.documents || []).map((document) => ({ ...document, id: crypto.randomUUID(), title: document.title || "Documento", url: document.url || "", content: document.content || "" })),
    })),
  };
}

function CustomPortalPage({ content, portalId }) {
  const isAdmin = leerRolSesionAdmin() === ADMIN_ROLE && window.location.pathname.startsWith("/admin/portal/");
  const [portal, setPortal] = useState(null);
  const [activeView, setActiveView] = useState("inicio");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [messageDraft, setMessageDraft] = useState("");
  const [linkDraft, setLinkDraft] = useState({ name: "", description: "", url: "", icon: "link" });
  const [documentDrafts, setDocumentDrafts] = useState({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadPortal = async () => {
    const response = await fetch(`/api/modulo?id=${encodeURIComponent(portalId)}`, { cache: "no-cache" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se pudo cargar el portal.");
    const portalContent = result.content || portalBaseContent(content, result);
    setPortal({ ...result, brand: result.brand || { backgroundColor: "#05050a", backgroundImage: "" }, content: { ...portalContent, categories: portalContent.categories.map((category, index) => ({ ...category, icon: categoryIcon(category, index) })) }, communications: result.communications || [], links: result.links || [] });
  };
  useEffect(() => { loadPortal().catch((cause) => setError(cause.message)); }, [portalId]);

  const savePortal = async (next = portal) => {
    if (!isAdmin || !next) return;
    setSaving(true); setNotice(""); setError("");
    try {
      const response = await fetch(`/api/modulo?id=${encodeURIComponent(portalId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo guardar la configuración.");
      setPortal(result); setNotice("Cambios guardados para todos los usuarios del portal.");
    } catch (cause) { setError(cause.message || "No se pudo guardar la configuración."); }
    finally { setSaving(false); }
  };
  const updateContent = (patch) => setPortal((current) => ({ ...current, ...(patch.title !== undefined ? { name: patch.title, content: { ...current.content, title: patch.title } } : {}), ...(patch.description !== undefined ? { description: patch.description, content: { ...current.content, description: patch.description } } : {}), content: { ...current.content, ...patch } }));
  const updateCategory = (categoryId, patch) => updateContent({ categories: portal.content.categories.map((category) => category.id === categoryId ? { ...category, ...patch } : category) });
  const addCategory = () => updateContent({ categories: [...portal.content.categories, { id: crypto.randomUUID(), icon: "sparkles", title: "Nueva sección", description: "", documents: [] }] });
  const addDocument = (category) => {
    const draft = documentDrafts[category.id] || { title: "", url: "" };
    if (!draft.title.trim()) return;
    updateCategory(category.id, { documents: [...category.documents, { id: crypto.randomUUID(), title: draft.title.trim(), url: draft.url.trim(), icon: "document" }] });
    setDocumentDrafts((current) => ({ ...current, [category.id]: { title: "", url: "" } }));
  };
  const publishCommunication = () => {
    if (!messageDraft.trim()) return;
    const createdAt = new Date().toISOString();
    const next = { ...portal, communications: [{ id: crypto.randomUUID(), message: DOMPurify.sanitize(messageDraft.trim()), createdAt, date: new Date(createdAt).toLocaleDateString("es-PY", { timeZone: "America/Asuncion" }), time: new Date(createdAt).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit" }) }, ...portal.communications] };
    setPortal(next); setMessageDraft(""); savePortal(next);
  };
  const addLink = () => {
    if (!linkDraft.name.trim() || !/^https?:\/\//i.test(linkDraft.url.trim())) return;
    const next = { ...portal, links: [...portal.links, { ...linkDraft, id: crypto.randomUUID(), name: linkDraft.name.trim(), description: linkDraft.description.trim(), url: linkDraft.url.trim() }] };
    setPortal(next); setLinkDraft({ name: "", description: "", url: "", icon: "link" }); savePortal(next);
  };

  if (!portal) return <div className="app" style={getBrandStyles(content)}><Header content={{ ...content, headerSubtitle: "Orbital Wallet" }} /><main className="custom-portal-page"><p className="portal-empty">{error || "Cargando portal…"}</p><a className="module-switch-link" href={isAdmin ? "/admin" : "/modulos"}>Volver al selector de módulos</a></main></div>;

  const contentData = portal.content;
  const displayCommunications = portal.communications;
  const selectedCategory = contentData.categories.find((category) => category.id === selectedCategoryId);
  const selectedDocument = selectedCategory?.documents.find((document) => document.id === selectedDocumentId);
  return <div className="app custom-portal-app" style={getBrandStyles({ ...content, backgroundColor: portal.brand.backgroundColor, backgroundImage: portal.brand.backgroundImage })}>
    <Header content={{ ...content, logoUrl: portal.brand.logoUrl || content.logoUrl, headerSubtitle: portal.name }} />
    <main className="custom-portal-page">
      <nav className="pay-nav"><a className="module-switch-link" href={isAdmin ? "/admin" : "/modulos"}><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>Volver al selector de módulos</span></a><span>ORBITAL SOLUTIONS / {portal.name.toLocaleUpperCase("es")}</span></nav>
      <header className="custom-portal-heading"><span className="pay-kicker">PORTAL DE TRABAJO</span>{isAdmin && activeView === "contenido" ? <><label>Nombre del portal<input value={contentData.title} onChange={(event) => updateContent({ title: event.target.value.slice(0, 80) })} maxLength="80" /></label><label>Descripción<textarea value={contentData.description} onChange={(event) => updateContent({ description: event.target.value.slice(0, 240) })} maxLength="240" rows="2" /></label><div className="custom-portal-brand-fields"><label>Color de fondo<input type="color" value={portal.brand.backgroundColor} onChange={(event) => setPortal((current) => ({ ...current, brand: { ...current.brand, backgroundColor: event.target.value } }))} /></label><label>Imagen de fondo (URL)<input type="url" value={portal.brand.backgroundImage} onChange={(event) => setPortal((current) => ({ ...current, brand: { ...current.brand, backgroundImage: event.target.value } }))} placeholder="https://..." /></label><small>El logo de este portal se configura desde Identidad visual.</small></div></> : <><h1>{contentData.title || portal.name}</h1><p>{contentData.description || portal.description}</p></>}</header>
      <nav className="custom-portal-tabs" aria-label="Secciones del portal">{[["inicio", "Inicio", "sparkles"], ["contenido", "Contenido", "book"], ["comunicados", "Comunicados", "message"], ["accesos", "Accesos", "link"]].map(([id, label, icon]) => <button type="button" className={activeView === id ? "is-active" : ""} key={id} onClick={() => setActiveView(id)}><PortalIcon name={icon} className="custom-portal-tab-icon" />{label}</button>)}</nav>
      {notice && <p className="custom-portal-notice" role="status">{notice}</p>}{error && <p className="custom-portal-error" role="alert">{error}</p>}
      {activeView === "inicio" && <section className="custom-portal-home"><div className="custom-portal-home-heading"><span className="pay-kicker">ESPACIO DE TRABAJO</span><h2>Procesos y procedimientos</h2><p>Seleccioná una sección para consultar sus guías y documentos.</p></div>{contentData.categories.length ? <div className="custom-portal-home-categories">{contentData.categories.map((category) => <article className="custom-portal-home-card" key={category.id}><span className="custom-portal-home-icon"><PortalIcon name={category.icon} /></span><h3>{category.title}</h3><p>{category.description}</p><button type="button" onClick={() => { setSelectedCategoryId(category.id); setActiveView("detalle"); }}>Ver procesos <span aria-hidden="true">→</span></button></article>)}</div> : <p className="custom-portal-empty">Todavía no hay secciones disponibles.</p>}</section>}
      {activeView === "detalle" && selectedCategory && <section className="custom-portal-category-page"><div className="custom-portal-detail-nav"><button type="button" onClick={() => setActiveView("inicio")}>← <span>Volver atrás</span></button><button type="button" onClick={() => setActiveView("inicio")}>⌂ <span>Volver al inicio</span></button></div><header className="custom-portal-detail-heading"><span className="custom-portal-home-icon"><PortalIcon name={selectedCategory.icon} /></span><h2>{selectedCategory.title}</h2><p>{selectedCategory.description}</p></header>{selectedCategory.documents.length ? <div className="custom-portal-detail-documents">{selectedCategory.documents.map((document) => <article className="custom-portal-detail-document" key={document.id}><span><ContentIcon value={document.icon} /></span><div><strong>{document.title}</strong>{document.originalHtmlUrl || /<html\b/i.test(document.content || "") ? <button type="button" onClick={() => { setSelectedDocumentId(document.id); setActiveView("documento"); }}>Leer documento →</button> : document.url ? <a href={document.url} target="_blank" rel="noopener noreferrer">{document.content ? "Leer documento" : "Ver documento"} →</a> : document.content ? <button type="button" onClick={() => { setSelectedDocumentId(document.id); setActiveView("documento"); }}>Leer documento →</button> : <small>Documento sin enlace</small>}</div></article>)}</div> : <p className="custom-portal-empty">Todavía no hay documentos en esta sección.</p>}</section>}
      {activeView === "documento" && selectedCategory && selectedDocument && <section className="custom-portal-reader"><div className="custom-portal-detail-nav"><button type="button" onClick={() => setActiveView("detalle")}>← <span>Volver a {selectedCategory.title}</span></button><button type="button" onClick={() => setActiveView("inicio")}>⌂ <span>Volver al inicio</span></button></div><header className="custom-portal-reader-heading"><span className="pay-kicker">{selectedCategory.title}</span><h2>{selectedDocument.title}</h2></header>{selectedDocument.originalHtmlUrl || /<html\b/i.test(selectedDocument.content || "") ? <WalletHtmlDocumentFrame html={selectedDocument.content} htmlUrl={selectedDocument.originalHtmlUrl} title={selectedDocument.title} /> : selectedDocument.content ? <div className="custom-portal-document-body" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(selectedDocument.content) }} /> : <p className="custom-portal-empty">Este documento no tiene contenido disponible.</p>}{selectedDocument.url && <a className="custom-portal-document-link" href={selectedDocument.url} target="_blank" rel="noopener noreferrer">Abrir documento original ↗</a>}</section>}
      {activeView === "contenido" && <section className="custom-portal-editor"><div className="custom-portal-view-heading"><div><span className="pay-kicker">BIBLIOTECA DEL EQUIPO</span><h2>Contenido y procedimientos</h2><p>Organizá categorías, guías y documentos como en la base de Wallet.</p></div>{isAdmin && <div className="custom-portal-admin-actions"><a href={`/admin/identidad-visual/portal/${encodeURIComponent(portalId)}`}>Editar íconos e identidad →</a><button type="button" onClick={addCategory}>＋ Agregar sección</button></div>}</div>{contentData.categories.map((category) => <article className="custom-portal-category" key={category.id}>{isAdmin ? <><div className="custom-portal-category-fields"><label>Nombre de la sección<input value={category.title} onChange={(event) => updateCategory(category.id, { title: event.target.value })} maxLength="160" /></label><label>Descripción<textarea value={category.description} onChange={(event) => updateCategory(category.id, { description: event.target.value })} maxLength="500" rows="2" /></label><button className="custom-portal-remove" type="button" onClick={() => updateContent({ categories: contentData.categories.filter((item) => item.id !== category.id) })}>Eliminar sección</button></div><div className="custom-portal-doc-list">{category.documents.map((document) => <div className="custom-portal-doc-editor" key={document.id}><div className="custom-portal-doc-row"><label>Documento<input value={document.title} onChange={(event) => updateCategory(category.id, { documents: category.documents.map((item) => item.id === document.id ? { ...item, title: event.target.value } : item) })} /></label><label>URL externa<input type="url" value={document.url} onChange={(event) => updateCategory(category.id, { documents: category.documents.map((item) => item.id === document.id ? { ...item, url: event.target.value } : item) })} placeholder="https://..." /></label><button className="custom-portal-remove" type="button" onClick={() => updateCategory(category.id, { documents: category.documents.filter((item) => item.id !== document.id) })}>Quitar</button></div><label className="custom-portal-document-content-label">Contenido de la guía<textarea rows="5" value={document.content || ""} onChange={(event) => updateCategory(category.id, { documents: category.documents.map((item) => item.id === document.id ? { ...item, content: event.target.value } : item) })} placeholder="Contenido de referencia o texto de la guía" /></label>{document.originalHtmlUrl && <small>Documento HTML asociado: {document.originalHtmlUrl}</small>}</div>)}</div><div className="custom-portal-add-doc"><input aria-label="Nombre del nuevo documento" placeholder="Nombre del documento" value={(documentDrafts[category.id] || {}).title || ""} onChange={(event) => setDocumentDrafts((current) => ({ ...current, [category.id]: { ...(current[category.id] || {}), title: event.target.value } }))} /><input aria-label="URL del nuevo documento" type="url" placeholder="https://..." value={(documentDrafts[category.id] || {}).url || ""} onChange={(event) => setDocumentDrafts((current) => ({ ...current, [category.id]: { ...(current[category.id] || {}), url: event.target.value } }))} /><button type="button" onClick={() => addDocument(category)}>＋ Agregar documento</button></div></> : <><h3>{category.title}</h3><p>{category.description}</p>{category.documents.map((document) => <article className="custom-portal-document-item" key={document.id}>{document.originalHtmlUrl || /<html\b/i.test(document.content || "") || document.content ? <button className="custom-portal-document-link" type="button" onClick={() => { setSelectedCategoryId(category.id); setSelectedDocumentId(document.id); setActiveView("documento"); }}>Leer {document.title} <span>→</span></button> : null}{document.url && !document.originalHtmlUrl && <a className="custom-portal-document-link" href={document.url} target="_blank" rel="noopener noreferrer">Abrir {document.title} <span>↗</span></a>}</article>)}</>}</article>)}{!contentData.categories.length && <p className="custom-portal-empty">Todavía no hay secciones.</p>}{isAdmin && <button className="custom-portal-save" type="button" disabled={saving} onClick={() => savePortal()}>{saving ? "Guardando…" : "Guardar contenido"}</button>}</section>}
      {activeView === "comunicados" && <section className="custom-portal-editor"><div className="custom-portal-view-heading"><div><span className="pay-kicker">AVISOS DEL EQUIPO</span><h2>Comunicados</h2><p>Publicá novedades para las personas habilitadas en este portal.</p></div></div>{isAdmin && <div className="custom-portal-publish"><label>Nuevo comunicado<textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} rows="5" maxLength="20000" placeholder="Escribí el aviso para el equipo…" /></label><button type="button" disabled={!messageDraft.trim() || saving} onClick={publishCommunication}>{saving ? "Publicando…" : "Publicar comunicado"}</button></div>}<div className="custom-portal-communications">{displayCommunications.map((item) => <article className="custom-portal-communication" key={item.id}><PortalIcon name="message" className="custom-portal-communication-icon" /><p>{item.message}</p><small>{item.date} · {item.time}</small>{isAdmin && <button className="custom-portal-remove" type="button" onClick={() => savePortal({ ...portal, communications: displayCommunications.filter((entry) => entry.id !== item.id) })}>Eliminar</button>}</article>)}{!displayCommunications.length && <p className="custom-portal-empty">Todavía no hay comunicados publicados.</p>}</div></section>}
      {activeView === "accesos" && <section className="custom-portal-editor"><div className="custom-portal-view-heading"><div><span className="pay-kicker">HERRAMIENTAS DEL EQUIPO</span><h2>Accesos</h2><p>Reuní los enlaces externos que necesita el equipo.</p></div></div>{isAdmin && <div className="custom-portal-link-form"><label>Nombre<input value={linkDraft.name} onChange={(event) => setLinkDraft((current) => ({ ...current, name: event.target.value }))} maxLength="160" placeholder="Ej. Panel de operaciones" /></label><label>Descripción<input value={linkDraft.description} onChange={(event) => setLinkDraft((current) => ({ ...current, description: event.target.value }))} maxLength="500" placeholder="Opcional" /></label><label>URL<input type="url" value={linkDraft.url} onChange={(event) => setLinkDraft((current) => ({ ...current, url: event.target.value }))} placeholder="https://..." /></label><button type="button" disabled={!linkDraft.name.trim() || !/^https?:\/\//i.test(linkDraft.url) || saving} onClick={addLink}>＋ Agregar acceso</button></div>}<div className="custom-portal-links">{portal.links.map((link) => <article key={link.id}><span className="portal-card-icon"><ContentIcon value={link.icon} fallback="link" /></span><h3>{link.name}</h3><p>{link.description}</p><a href={link.url} target="_blank" rel="noopener noreferrer">Abrir acceso ↗</a>{isAdmin && <button className="custom-portal-remove" type="button" onClick={() => savePortal({ ...portal, links: portal.links.filter((item) => item.id !== link.id) })}>Eliminar acceso</button>}</article>)}{!portal.links.length && <p className="custom-portal-empty">Todavía no hay accesos agregados.</p>}</div></section>}
    </main>
  </div>;
}

function PayGuidesSection({ isAdmin }) {
  const { requestPassword, passwordDialog } = useAdminPasswordConfirm();
  const [guides, setGuides] = useState([]);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const refreshGuides = async () => {
    const response = await fetch("/api/pay/guias", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron cargar las guías de Orbital Pay.");
    const data = await response.json();
    setGuides(Array.isArray(data) ? data : []);
    setError("");
  };
  useEffect(() => { refreshGuides().catch((cause) => setError(cause.message)); }, []);
  useSharedPolling(() => refreshGuides().catch((cause) => setError(cause.message)), true, 15000);
  const deleteGuide = async (guide) => {
    if (!window.confirm(`¿Eliminar la guía “${guide.title}”? Esta acción no se puede deshacer.`)) return;
    const password = await requestPassword("Ingresá tu contraseña para confirmar la eliminación de esta guía.");
    if (password === null) return;
    setDeletingId(guide.id);
    setError("");
    try {
      const response = await fetch("/api/pay/guias", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: guide.id, password }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo eliminar la guía.");
      setGuides((current) => current.filter((item) => item.id !== guide.id));
    } catch (cause) { setError(cause.message); }
    finally { setDeletingId(""); }
  };
  const guidePath = isAdmin ? "/admin/pay/guia" : "/orbital-pay/guia";
  return <section className="pay-guides" id="documentacion">
    <div className="pay-guides-heading"><span className="pay-kicker">DOCUMENTACIÓN Y PROCESOS</span><h2>Guías de Orbital Pay</h2><p>Consultá los procesos y materiales de referencia del equipo.</p>{isAdmin && <a className="pay-guide-create-link" href="/admin/pay/guia/nueva"><span aria-hidden="true">＋</span> Crear guía</a>}</div>
    {error && <p role="alert">{error}</p>}{guides.length ? <div className="pay-guide-grid">{guides.map((guide) => <article className="pay-guide-card" key={guide.id}><a className="pay-guide-card-link" href={`${guidePath}/${encodeURIComponent(guide.id)}`}><span className="pay-guide-icon">📘</span><strong>{guide.title}</strong><small>{guide.description || "Abrir documentación y proceso"}</small><span className="pay-guide-open">Abrir guía →</span></a>{isAdmin && <div className="pay-guide-card-actions"><a href={`${guidePath}/${encodeURIComponent(guide.id)}/editar`}>Modificar e importar ↗</a><button type="button" onClick={() => deleteGuide(guide)} disabled={deletingId === guide.id}>{deletingId === guide.id ? "Eliminando…" : "Eliminar guía"}</button></div>}</article>)}</div> : !error && <p>Todavía no hay guías publicadas.</p>}{passwordDialog}
  </section>;
}

function CasinoCasesPanel({ casino, cases, loading }) {
  const [open, setOpen] = useState(false);
  const casinoCases = cases.filter((item) => String(item.casinoId || "") === String(casino.id) || (!item.casinoId && item.casino === casino.name));
  return <div className="casino-cases-panel"><button className="casino-report-toggle" type="button" onClick={() => setOpen((current) => !current)}><span className="casino-report-toggle-main"><span className="casino-report-toggle-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg></span><span>{open ? "Ocultar casos" : "Ver casos guardados"}</span></span><span className="casino-report-count">{loading ? "Cargando…" : `${casinoCases.length} ${casinoCases.length === 1 ? "caso" : "casos"}`}<svg aria-hidden="true" viewBox="0 0 24 24"><path d={open ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} /></svg></span></button>{open && <div className="casino-report-content"><h3>Casos guardados · {casino.name}</h3>{loading ? <p>Cargando casos…</p> : casinoCases.length ? <div className="casino-saved-cases">{[...casinoCases].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map((item) => <article key={item.id}><header><strong>{item.operation} · {formatoMontoCaso(item.amount, item.currency)}</strong><time>{item.createdAt ? new Date(item.createdAt).toLocaleString("es-PY", { dateStyle: "short", timeStyle: "short" }) : ""}</time></header><p><span><b>ID de jugador:</b> {item.playerId || "—"}</span><span><b>Método:</b> {item.paymentMethod || "—"}</span><span><b>Tipo:</b> {item.registrationType || "Normal"}</span></p><small>Agente: {item.agentName || item.author || "Agente"}</small></article>)}</div> : <p>Aún no hay casos guardados para este casino.</p>}</div>}</div>;
}

function formatoMontoCaso(amount, currency) {
  if (amount == null || !currency) return "—";
  try { return new Intl.NumberFormat("es", { style: "currency", currency }).format(Number(amount)); }
  catch { return `${amount} ${currency}`; }
}

function OrbitalPayPage({ content, comunicados = [] }) {
  const [casinos, setCasinos] = useState([]);
  const [savedCases, setSavedCases] = useState([]);
  const [casesLoading, setCasesLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const isAdmin = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const refreshCasinos = async () => {
    const response = await fetch("/api/pay/casinos", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron cargar los casinos de Orbital Pay.");
    const items = await response.json();
    setCasinos(Array.isArray(items) ? items : []);
    setError("");
    setLoading(false);
  };
  useEffect(() => { refreshCasinos().catch((cause) => { setError(cause.message); setLoading(false); }); }, []);
  useSharedPolling(() => refreshCasinos().catch((cause) => setError(cause.message)), true, 12000);
  const refreshCases = async () => {
    const response = await fetch("/api/pay/casos", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron cargar los casos guardados.");
    const items = await response.json();
    setSavedCases(Array.isArray(items) ? items : []);
    setCasesLoading(false);
  };
  useEffect(() => { refreshCases().catch((cause) => { setError(cause.message); setCasesLoading(false); }); }, []);
  useSharedPolling(() => refreshCases().catch((cause) => setError(cause.message)), true, 12000);
  return <div className="app pay-app" style={getPayBrandStyles(content)}><Header content={{ ...content, headerSubtitle: "Gestión de casinos · Orbital Pay" }} />
    <main className="pay-dashboard">
      <nav className="pay-nav"><a className="module-switch-link" href={isAdmin ? "/admin" : "/modulos"}><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>Volver al selector de módulos</span></a><span>ORBITAL PAY / CASINOS</span></nav>
      <PortalDirectory project="pay" />
      <section className="frequent faq-section pay-communications-section">
        <div className="section-heading"><h2>{content.communicationsTitle}</h2><p>{content.communicationsDescription}</p></div>
        <div className="communications-list">{comunicados[0] ? <CommunicationCard comunicado={comunicados[0]} /> : <div className="empty-section"><span>📢</span><p>No hay comunicados disponibles para Orbital Pay.</p></div>}{comunicados.length > 1 && <a className="category-link communication-action" href="/orbital-pay/comunicados/anteriores">Ver comunicados anteriores →</a>}</div>
      </section>
      <div className="pay-heading pay-casino-heading"><div className="pay-casino-heading-copy"><span className="pay-kicker">CENTRO DE OPERACIONES</span><h1>Gestión de casinos</h1><p>Consultá los establecimientos y los casos guardados para cada uno.</p></div><div className={isAdmin ? "pay-casino-actions pay-casino-actions-admin" : "pay-casino-actions"}>
        {isAdmin && (
          <a className="pay-casino-action" href="/admin/pay/reportes">
            <span className="pay-casino-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" /></svg>
            </span>
            <span><strong>Reportes</strong><small>Crear y consultar</small></span>
            <svg className="pay-casino-action-arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
          </a>
        )}
        {isAdmin && <a className="pay-casino-action is-secondary" href="/admin/pay/opciones"><span className="pay-casino-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.5.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.7Z" /></svg></span><span><strong>Administrar</strong><small>Casinos y métodos</small></span><svg className="pay-casino-action-arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a>}<a className="pay-casino-action" href={isAdmin ? "/admin/pay/incidentes" : "/orbital-pay/incidentes"}><span className="pay-casino-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8v5m0 3h.01"/><circle cx="12" cy="12" r="9"/></svg></span><span><strong>Reportar incidente</strong><small>Consultar y dar seguimiento</small></span><svg className="pay-casino-action-arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a><a className="pay-casino-action is-primary" href={isAdmin ? "/admin/pay/casos" : "/orbital-pay/casos"}><span className="pay-casino-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /><rect x="3" y="3" width="18" height="18" rx="5" /></svg></span><span><strong>Registrar caso</strong><small>Nuevo depósito o retiro</small></span><svg className="pay-casino-action-arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a><a className="pay-casino-action" href={isAdmin ? "/admin/pay/registros" : "/orbital-pay/registros"}><span className="pay-casino-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r=".8" /><circle cx="4" cy="12" r=".8" /><circle cx="4" cy="18" r=".8" /></svg></span><span><strong>Ver registros</strong><small>Consultar actividad</small></span><svg className="pay-casino-action-arrow" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a><div className="pay-total"><span className="pay-total-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 10h.01M15 10h.01M9 14h.01M15 14h.01M10 21v-3h4v3" /></svg></span><strong>{String(casinos.length).padStart(2, "0")}</strong><span>CASINOS REGISTRADOS</span></div></div></div>
      {error && <p className="pay-notice" role="alert">{error}</p>}
      <section className="pay-panel pay-list-panel"><div className="pay-panel-title"><span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16v14H4zM8 9h8M8 13h8M8 17h5" /></svg></span><div><small>DIRECTORIO</small><h2>Casinos registrados</h2></div></div>{loading ? <p>Cargando casinos…</p> : casinos.filter((casino) => casino.status === "Activo").length ? <div className="casino-list">{casinos.filter((casino) => casino.status === "Activo").map((casino) => <article className="casino-row casino-report-row" key={casino.id}><div className="casino-avatar">{portalIconOptions.some(([value]) => value === casino.icon) ? <PortalIcon name={casino.icon} /> : casino.name.slice(0,1).toUpperCase()}</div><div className="casino-info"><strong>{casino.name}</strong><small>{casino.contact || "Sin contacto asignado"}</small></div><span className="casino-status is-active">{casino.status}</span><CasinoCasesPanel casino={casino} cases={savedCases} loading={casesLoading} /></article>)}</div> : <div className="casino-empty"><span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16v14H4zM8 9h8M8 13h8M8 17h5" /></svg></span><strong>Aún no hay casinos activos</strong><p>Los casinos activos aparecerán aquí.</p></div>}</section>
      <PayGuidesSection isAdmin={isAdmin} />
    </main>
  </div>;
}

function AccountSecurityPage({ content, username }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState(null);
  const [qrImage, setQrImage] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const setupSeconds = setup ? Math.max(0, Math.ceil((setup.expiresAt - now) / 1000)) : 0;
  const setupExpired = Boolean(setup && setupSeconds === 0);
  const otpSeconds = 30 - (Math.floor(now / 1000) % 30);
  const provisioningUri = setup?.provisioningUri;

  useEffect(() => {
    fetch("/api/auth/session").then((r) => r.json()).then((data) => {
      setEmail(data.user?.email || "");
      setEnabled(Boolean(data.user?.totpEnabled && !localTotpExempt(data.user)));
      if (totpSetupRequired(data.user) && !data.user?.mustSetEmail) startSetup();
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!setup || setupExpired) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [setup, setupExpired]);
  useEffect(() => {
    if (!provisioningUri) return undefined;
    let cancelled = false;
    QRCode.toDataURL(provisioningUri, { errorCorrectionLevel: "M", margin: 2, width: 256 })
      .then((url) => { if (!cancelled) setQrImage(url); })
      .catch(() => { if (!cancelled) setNotice("No se pudo generar el código QR."); });
    return () => { cancelled = true; };
  }, [provisioningUri]);

  const saveEmail = async (event) => {
    event.preventDefault(); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/auth/profile-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, ...(enabled ? { code } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setEmail(result.email); setPassword(""); if (enabled) setCode(""); setNotice("Correo asociado a esta cuenta.");
    } catch (error) { setNotice(error.message || "No se pudo guardar el correo."); }
    finally { setBusy(false); }
  };
  const finishFactorChange = () => {
    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(ADMIN_SESSION_ROLE_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_EMAIL_KEY);
    localStorage.removeItem(ADMIN_MUST_SET_TOTP_KEY);
    localStorage.removeItem(ADMIN_ACTIVITY_KEY);
    window.location.assign("/");
  };
  const startSetup = async () => {
    setNotice("");
    try {
      const response = await fetch("/api/auth/totp/setup");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNow(Date.now()); setCode(""); setSetup(result); setQrImage("");
    } catch (error) { setNotice(error.message || "No se pudo iniciar la configuración."); }
  };
  const enableTotp = async (event) => {
    event.preventDefault(); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/auth/totp/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      finishFactorChange();
    } catch (error) { setNotice(error.message || "No se pudo activar OTP."); }
    finally { setBusy(false); }
  };
  const disableTotp = async (event) => {
    event.preventDefault(); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/auth/totp/disable", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, code }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      finishFactorChange();
    } catch (error) { setNotice(error.message || "No se pudo desactivar OTP."); }
    finally { setBusy(false); }
  };

  return <div className="app" style={getBrandStyles(content)}>
    <Header content={content} />
    <main className="admin-page"><NavigationLinks backHref="/modulos" />
      <section className="admin-form admin-content-form account-security-page">
        <h1>Seguridad de la cuenta</h1>
        <p>Cuenta activa: <strong>{username}</strong>. El correo y el segundo factor quedan vinculados a esta cuenta; los nombres históricos en los casos se mantienen.</p>
        <div className="account-security-grid">
          <section className="account-security-card account-email-card">
            <h2>Correo asociado</h2>
            <p>El correo se utiliza como identificador para tus próximos inicios de sesión.</p>
            <form className="visual-content-editor" onSubmit={saveEmail}>
              <label>Correo electrónico<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" /></label>
              <label>Contraseña actual para confirmar<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" /></label>
              {enabled && <label>Código de Google Authenticator<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>}
              <button type="submit" disabled={busy}>Guardar correo</button>
            </form>
          </section>
          <section className="account-security-card account-totp-card">
            <h2>Verificación en dos pasos</h2>
            {enabled ? <form className="visual-content-editor" onSubmit={disableTotp}>
              <p>Google Authenticator está activado para esta cuenta.</p>
              <label>Código actual<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
              <label>Contraseña actual<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" /></label>
              <button type="submit" disabled={busy}>Desactivar</button>
            </form> : setup && !setupExpired ? <form className="visual-content-editor" onSubmit={enableTotp}>
              <p>Escaneá este QR con Google Authenticator. La imagen queda fija durante la configuración y vence en 10 minutos.</p>
              <div className="account-totp-qr">{qrImage ? <img src={qrImage} alt="Código QR para vincular Google Authenticator" /> : <span>Generando QR…</span>}</div>
              <p className="account-totp-countdown">Esta configuración vence en {Math.floor(setupSeconds / 60)}:{String(setupSeconds % 60).padStart(2, "0")}. El código OTP de la app se renueva en {otpSeconds} s.</p>
              <details><summary>Ingresar la clave manualmente</summary><code>{setup.secret}</code></details>
              <label>Código de 6 dígitos de la app<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
              <button type="submit" disabled={busy || setupSeconds === 0}>Confirmar y activar</button>
            </form> : setup ? <div className="account-totp-expired"><p>La configuración venció. Generá un QR nuevo para continuar.</p><button type="button" onClick={startSetup}>Generar QR nuevo</button></div> : <div className="account-totp-expired"><p>Preparando la configuración de Google Authenticator…</p><button type="button" onClick={startSetup}>Configurar Google Authenticator</button></div>}
          </section>
        </div>
        {notice && <p role="status">{notice}</p>}
      </section>
    </main>
  </div>;
}

function SetAccountEmailPage({ content, username }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsOtp, setNeedsOtp] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    fetch("/api/auth/session")
      .then((response) => response.json())
      .then((result) => {
        setEmail(result.user?.email || "");
        setNeedsOtp(Boolean(result.user?.totpEnabled && !localTotpExempt(result.user)));
      })
      .catch(() => {});
  }, []);
  const saveEmail = async (event) => {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch("/api/auth/profile-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, ...(needsOtp ? { code } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      guardarSesion(result.user);
      window.location.assign(result.user?.mustSetEmail ? "/configurar-correo" : totpSetupRequired(result.user) ? "/cuenta/seguridad" : "/modulos");
    } catch (saveError) { setError(saveError.message || "No se pudo guardar el correo."); setSaving(false); }
  };
  return <div className="app" style={getBrandStyles(content)}><Header content={content} /><main className="access-page"><section className="public-login-section">
    <div className="section-heading"><h2>Asociá tu correo</h2><p>Esta cuenta usará este correo en los próximos inicios de sesión. Ingresá tu contraseña para confirmar.</p></div>
    <form className="public-login-form" onSubmit={saveEmail}>
      <label>Cuenta<input type="text" value={username} readOnly /></label>
      <label>Correo electrónico<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
      <label>Contraseña actual<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
      {needsOtp && <label>Código de Google Authenticator<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>}
      {error && <p className="public-login-error" role="alert">{error}</p>}
      <button type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar correo"}</button>
    </form>
  </section></main></div>;
}

function PasswordChangePage({ content, username }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const changePassword = async (event) => {
    event.preventDefault();
    if (newPassword.trim().length < 8) {
      setError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword.trim() }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "No se pudo guardar la nueva contraseña.");
      }

      localStorage.removeItem(ADMIN_MUST_CHANGE_PASSWORD_KEY);
      window.location.assign("/");
    } catch {
      setError("No se pudo guardar la contraseña. Intentá nuevamente.");
      setSaving(false);
    }
  };

  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} username={username} />
      <main className="access-page">
        <section className="public-login-section">
          <div className="section-heading">
            <h2>Cambiá tu contraseña</h2>
            <p>Para continuar, definí una contraseña nueva para tu usuario.</p>
          </div>
          <form className="public-login-form" onSubmit={changePassword}>
            <label>
              Nueva contraseña
              <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength="8" required />
            </label>
            <label>
              Confirmar contraseña
              <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength="8" required />
            </label>
            {error && <p className="public-login-error" role="alert">{error}</p>}
            <button type="submit" disabled={saving}>{saving ? "Guardando..." : "Guardar contraseña"}</button>
          </form>
        </section>
      </main>
    </div>
  );
}

function AdminPage({ adminSection, comunicados, content, onSave, onSaveContent, project = "wallet" }) {
  const { requestPassword, passwordDialog } = useAdminPasswordConfirm();
  const [sessionUsername, setSessionUsername] = useState(() => leerSesionAdmin());
  const [authenticated, setAuthenticated] = useState(() => Boolean(leerSesionAdmin()) && leerRolSesionAdmin() === ADMIN_ROLE);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [resetUsername, setResetUsername] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [savingPasswordReset, setSavingPasswordReset] = useState(false);
  const [passwordResetMessage, setPasswordResetMessage] = useState("");
  const [passwordResetSaved, setPasswordResetSaved] = useState(false);
  const [generatedUsername, setGeneratedUsername] = useState("");
  const [generatedRole, setGeneratedRole] = useState(AGENT_ROLE);
  const [adminUsers, setAdminUsers] = useState(() => leerUsuariosAdmin());
  const [sessionHistory, setSessionHistory] = useState([]);
  const [sessionHistoryError, setSessionHistoryError] = useState("");
  const [loginAttemptsHistory, setLoginAttemptsHistory] = useState([]);
  const [loginAttemptsError, setLoginAttemptsError] = useState("");
  const [userDeletionHistory, setUserDeletionHistory] = useState([]);
  const [userDeletionHistoryError, setUserDeletionHistoryError] = useState("");
  const [securityAudit, setSecurityAudit] = useState([]);
  const [securityAuditError, setSecurityAuditError] = useState("");
  const [totpResetReasons, setTotpResetReasons] = useState({});
  const [totpResetMessages, setTotpResetMessages] = useState({});
  const [resettingTotpUsername, setResettingTotpUsername] = useState("");
  const [deletionTarget, setDeletionTarget] = useState(null);
  const [deletionReason, setDeletionReason] = useState("");
  const [pendingUserDeletions, setPendingUserDeletions] = useState({});
  const [exportingHistory, setExportingHistory] = useState("");
  const [generatedProjects, setGeneratedProjects] = useState(["wallet", "pay"]);
  const [availablePortals, setAvailablePortals] = useState([]);
  const [savingUserChanges, setSavingUserChanges] = useState(false);
  const [userChangesPending, setUserChangesPending] = useState(false);
  const [userChangesMessage, setUserChangesMessage] = useState("");
  const [authError, setAuthError] = useState("");
  const [message, setMessage] = useState("");
  const [communicationEditorKey, setCommunicationEditorKey] = useState(0);
  const [editingCommunicationId, setEditingCommunicationId] = useState("");
    const [contentDraft, setContentDraft] = useState(content);
    const [importingDocuments, setImportingDocuments] = useState(false);
  const [activeContentView, setActiveContentView] = useState("home");
    const [documentImport, setDocumentImport] = useState({ categoryTarget: content.categories[0]?.target || "", title: "", url: "", file: null });

  useEffect(() => {
    if (authenticated) obtenerUsuariosAdmin().then(setAdminUsers).catch(() => null);
  }, [authenticated]);
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    const loadAvailablePortals = async () => {
      try {
        const response = await fetch("/api/modulos", { cache: "no-cache" });
        if (!response.ok) return;
        const items = await response.json();
        if (!cancelled) setAvailablePortals(Array.isArray(items) ? items : []);
      } catch { /* Una falla temporal mantiene disponibles los permisos cargados. */ }
    };
    loadAvailablePortals();
    const timer = window.setInterval(loadAvailablePortals, 15000);
    window.addEventListener("focus", loadAvailablePortals);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", loadAvailablePortals);
    };
  }, [authenticated]);
  useEffect(() => {
    if (!authenticated || adminSection !== "password") return undefined;
    let cancelled = false;
    const loadSecurityHistory = async () => {
      try {
        const [sessionsResponse, attemptsResponse, deletionsResponse, auditResponse] = await Promise.all([
          fetch("/api/admin/users/session-history", { cache: "no-cache" }),
          fetch("/api/admin/users/login-attempts", { cache: "no-cache" }),
          fetch("/api/admin/users/deletion-history", { cache: "no-cache" }),
          fetch("/api/admin/users/security-audit", { cache: "no-cache" }),
        ]);
        const [sessions, attempts, deletions, audit] = await Promise.all([
          parseAdminHistoryResponse(sessionsResponse, "No se pudo cargar el historial de sesiones."),
          parseAdminHistoryResponse(attemptsResponse, "No se pudo cargar el historial de intentos."),
          parseAdminHistoryResponse(deletionsResponse, "No se pudo cargar el historial de bajas."),
          parseAdminHistoryResponse(auditResponse, "No se pudo cargar la auditoría de seguridad."),
        ]);
        if (!cancelled) {
          setSessionHistory(Array.isArray(sessions) ? sessions : []);
          setSessionHistoryError("");
          setLoginAttemptsHistory(Array.isArray(attempts) ? attempts : []);
          setLoginAttemptsError("");
          setUserDeletionHistory(Array.isArray(deletions) ? deletions : []);
          setUserDeletionHistoryError("");
          setSecurityAudit(Array.isArray(audit) ? audit : []);
          setSecurityAuditError("");
        }
      } catch (error) { if (!cancelled) { setSessionHistoryError(error.message); setLoginAttemptsError(error.message); setUserDeletionHistoryError(error.message); setSecurityAuditError(error.message); } }
    };
    loadSecurityHistory();
    const timer = window.setInterval(loadSecurityHistory, 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [authenticated, adminSection]);
  useSharedPolling(() => {
    if (authenticated && !userChangesPending && !savingUserChanges && !temporaryPassword && !savingPasswordReset) return obtenerUsuariosAdmin().then(setAdminUsers);
    return undefined;
  }, authenticated && !userChangesPending && !savingUserChanges && !temporaryPassword && !savingPasswordReset, 15000);

  const exportSecurityHistory = async (kind, format) => {
    const sessions = kind === "sessions";
    const deletions = kind === "deletions";
    const columns = sessions
      ? ["Usuario", "Nombre", "Rol", "Ingreso", "Salida", "Estado"]
      : deletions ? ["Usuario eliminado", "Nombre", "Rol", "Fecha y hora", "Motivo", "Administrador"] : ["Usuario ingresado", "Fecha y hora", "Resultado", "Tipo de bloqueo", "Bloqueado hasta"];
    const data = sessions ? sessionHistory : deletions ? userDeletionHistory : loginAttemptsHistory;
    if (!data.length) return;
    const rows = sessions
      ? data.map((entry) => [entry.username, entry.displayName, entry.role === ADMIN_ROLE ? "Administrador" : "Agente", formatSessionTimestamp(entry.loginAt), formatSessionTimestamp(entry.logoutAt), entry.logoutAt ? (entry.logoutReason || "Cerrada") : "Activa"])
      : deletions ? data.map((entry) => [entry.username, entry.displayName || "—", entry.role === ADMIN_ROLE ? "Administrador" : "Agente", formatSessionTimestamp(entry.deletedAt), entry.reason, entry.deletedBy]) : data.map((entry) => [entry.username, formatSessionTimestamp(entry.attemptedAt), entry.result, entry.blockType === "permanente" ? "Permanente" : entry.blockType === "temporal" ? "Temporal" : "—", entry.blockedUntil ? formatSessionTimestamp(entry.blockedUntil) : "—"]);
    const stamp = new Date().toISOString().slice(0, 10);
    const stem = `orbital-${sessions ? "registro-sesiones" : deletions ? "registro-bajas-usuarios" : "intentos-acceso"}-${stamp}`;
    if (format === "csv") {
      downloadHistoryCsv(`${stem}.csv`, columns, rows);
      return;
    }
    setExportingHistory(kind);
    try {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Orbital Solutions";
      workbook.created = new Date();
      const worksheet = workbook.addWorksheet(sessions ? "Registro de sesiones" : deletions ? "Bajas de usuarios" : "Intentos fallidos");
      worksheet.addRow(columns);
      rows.forEach((row) => worksheet.addRow(row));
      worksheet.columns = columns.map((header, index) => ({ header, key: `column${index}`, width: Math.min(42, Math.max(16, header.length + 4)) }));
      worksheet.views = [{ state: "frozen", ySplit: 1 }];
      worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
      worksheet.getRow(1).height = 24;
      worksheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF27202B" } };
      const buffer = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${stem}.xlsx`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      window.alert("No se pudo preparar el archivo Excel.");
    } finally { setExportingHistory(""); }
  };

  const authenticate = async (event) => {
    event.preventDefault();
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password, ...(otpRequired ? { otp } : {}) }),
      });
      const result = await response.json();
      if (response.status === 401 && result.otpRequired) { setOtpRequired(true); setAuthError(result.error); return; }
      if (!response.ok) {
        setAuthError(result.error || "Usuario o contraseña incorrectos.");
        return;
      }
      const usuario = result.user;
      guardarSesion(usuario);
      setPassword("");
      if (usuario.mustChangePassword) {
        window.location.assign("/cambiar-password");
        return;
      }
      if (usuario.mustSetEmail) {
        window.location.assign("/configurar-correo");
        return;
      }
      if (totpSetupRequired(usuario)) {
        window.location.assign("/cuenta/seguridad");
        return;
      }
      if (usuario.role !== ADMIN_ROLE) {
        setAuthError("Este usuario no tiene acceso al panel de administración.");
        return;
      }
      window.location.assign(window.location.pathname === "/admin/usuarios" ? "/admin/usuarios" : "/admin");
    } catch {
      setAuthError("No se pudo conectar con el servidor de acceso.");
    }
  };

  const createUser = async (event) => {
    event.preventDefault();
    const nombre = generatedUsername.trim();
    const clave = generarPassword();
    if (nombre.length < 3) {
      window.alert("El usuario debe tener al menos 3 caracteres.");
      return;
    }
    if (generatedRole === AGENT_ROLE && generatedProjects.length === 0) {
      window.alert("Seleccioná al menos un módulo para el agente.");
      return;
    }

    const usuarios = leerUsuariosAdmin();
    if (usuarios.some((usuario) => usuario.username === nombre)) {
      window.alert("Ese nombre de usuario ya existe.");
      return;
    }

    const usuariosActualizados = [...usuarios, { username: nombre, password: clave, role: generatedRole, projects: generatedRole === AGENT_ROLE ? generatedProjects : ["wallet", "pay"], mustChangePassword: true, mustSetEmail: true }];
    try {
      const savedUsers = await guardarUsuariosAdmin(usuariosActualizados);
      setAdminUsers(savedUsers);
      setGeneratedUsername("");
      setGeneratedRole(AGENT_ROLE);
      setGeneratedProjects(["wallet", "pay"]);
      window.alert(`Usuario creado: ${nombre}\nContraseña generada: ${clave}\nEn el primer acceso deberá cambiar la contraseña, asociar su correo y configurar Google Authenticator.`);
    } catch {
      window.alert("No se pudieron guardar los usuarios en el servidor compartido.");
    }
  };

  const updateUserRole = (usernameToUpdate, role) => {
    if (role === AGENT_ROLE && adminUsers.filter((usuario) => usuario.role === ADMIN_ROLE).length <= 1) {
      window.alert("Debe existir al menos un administrador.");
      return;
    }

    setAdminUsers((current) => current.map((usuario) => usuario.username === usernameToUpdate
      ? { ...usuario, role, projects: role === AGENT_ROLE ? (usuario.projects?.length ? usuario.projects : ["wallet", "pay"]) : ["wallet", "pay"] }
      : usuario));
    setUserChangesPending(true);
    setUserChangesMessage("");
  };

  const updateUserProjects = (usernameToUpdate, project, checked) => {
    setAdminUsers((current) => current.map((usuario) => {
      if (usuario.username !== usernameToUpdate) return usuario;
      const projects = new Set(usuario.projects || ["wallet", "pay"]);
      if (checked) projects.add(project); else projects.delete(project);
      return { ...usuario, projects: [...projects] };
    }));
    setUserChangesPending(true);
    setUserChangesMessage("");
  };

  const saveUserChanges = async () => {
    if (adminUsers.some((usuario) => usuario.role === AGENT_ROLE && (!usuario.projects || usuario.projects.length === 0))) {
      setUserChangesMessage("Cada agente debe tener al menos un módulo habilitado.");
      return;
    }
    if (!adminUsers.some((usuario) => usuario.role === ADMIN_ROLE)) {
      setUserChangesMessage("Debe quedar al menos un administrador.");
      return;
    }
    setSavingUserChanges(true);
    setUserChangesMessage("");
    try {
      const response = await fetch("/api/usuarios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ users: adminUsers, deletions: pendingUserDeletions }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudieron guardar los cambios.");
      const savedUsers = result.users || adminUsers;
      setAdminUsers(savedUsers);
      localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(savedUsers));
      setUserChangesPending(false);
      setPendingUserDeletions({});
      setUserChangesMessage("Cambios de usuarios guardados.");
      if (savedUsers.find((user) => user.username === sessionUsername)?.role !== ADMIN_ROLE) {
        localStorage.removeItem(ADMIN_SESSION_KEY);
        localStorage.removeItem(ADMIN_SESSION_ROLE_KEY);
        localStorage.removeItem(ADMIN_ACTIVITY_KEY);
        window.location.assign("/");
      }
    } catch (error) {
      setUserChangesMessage(error.message || "No se pudieron guardar los cambios.");
    } finally {
      setSavingUserChanges(false);
    }
  };

  const generateTemporaryPassword = (event) => {
    event.preventDefault();
    const usernameToReset = resetUsername || adminUsers[0]?.username;
    if (!usernameToReset) return;
    setResetUsername(usernameToReset);
    setTemporaryPassword(generarPassword());
    setPasswordResetSaved(false);
    setPasswordResetMessage("Contraseña generada. Guardá los cambios para aplicarla.");
  };

  const saveTemporaryPassword = async () => {
    if (!resetUsername || !temporaryPassword) return;
    setSavingPasswordReset(true);
    setPasswordResetMessage("");
    try {
      const response = await fetch("/api/admin/users/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: resetUsername, password: temporaryPassword }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo restablecer la contraseña.");
      const updatedUser = { ...result.user, mustChangePassword: true };
      setAdminUsers((current) => current.map((user) => user.username === resetUsername ? { ...user, ...updatedUser } : user));
      const localUsers = leerUsuariosAdmin().map((user) => user.username === resetUsername ? { ...user, ...updatedUser } : user);
      localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(normalizarUsuariosAdmin(localUsers)));
      if (resetUsername === sessionUsername) {
        localStorage.setItem(ADMIN_MUST_CHANGE_PASSWORD_KEY, "true");
      }
      setPasswordResetSaved(true);
      setPasswordResetMessage("Contraseña restablecida y guardada en el servidor y en este equipo.");
    } catch (error) {
      setPasswordResetMessage(error.message || "No se pudo guardar la contraseña en el servidor.");
    } finally {
      setSavingPasswordReset(false);
    }
  };

  const resetUserTotp = async (usernameToReset) => {
    const reason = totpResetReasons[usernameToReset];
    if (!TOTP_RESET_REASONS.includes(reason)) {
      setTotpResetMessages((current) => ({ ...current, [usernameToReset]: "Seleccioná un motivo específico." }));
      return;
    }
    setResettingTotpUsername(usernameToReset);
    setTotpResetMessages((current) => ({ ...current, [usernameToReset]: "" }));
    try {
      const response = await fetch("/api/admin/users/reset-totp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: usernameToReset, reason }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo restablecer el 2FA.");
      const updatedUser = result.user;
      setAdminUsers((current) => current.map((user) => user.username === usernameToReset ? { ...user, ...updatedUser } : user));
      const localUsers = leerUsuariosAdmin().map((user) => user.username === usernameToReset ? { ...user, ...updatedUser } : user);
      localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(normalizarUsuariosAdmin(localUsers)));
      setTotpResetReasons((current) => ({ ...current, [usernameToReset]: "" }));
      setTotpResetMessages((current) => ({ ...current, [usernameToReset]: "2FA restablecido. El cambio quedó registrado en la auditoría." }));
      if (usernameToReset === sessionUsername) {
        localStorage.removeItem(ADMIN_SESSION_KEY);
        localStorage.removeItem(ADMIN_SESSION_ROLE_KEY);
        localStorage.removeItem(ADMIN_ACTIVITY_KEY);
        window.location.assign("/admin");
      }
    } catch (error) {
      setTotpResetMessages((current) => ({ ...current, [usernameToReset]: error.message || "No se pudo restablecer el 2FA." }));
    } finally { setResettingTotpUsername(""); }
  };

  const unlockRegisteredUser = async (usernameToUnlock) => {
    const password = await requestPassword("Ingresá tu contraseña para restablecer el bloqueo permanente.");
    if (!password) return;
    try {
      const response = await fetch("/api/admin/users/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": encodeURIComponent(password) },
        body: JSON.stringify({ username: usernameToUnlock }),
      });
      const result = await response.json();
      if (!response.ok) {
        window.alert(result.error || "No se pudo desbloquear el usuario.");
        return;
      }
      setAdminUsers((current) => current.map((user) => user.username === usernameToUnlock ? result.user : user));
    } catch {
      window.alert("No se pudo conectar con el servidor para desbloquear el usuario.");
    }
  };

  const deleteRegisteredUser = (usernameToDelete) => {
    const usuarios = adminUsers;
    const usuario = usuarios.find((item) => item.username === usernameToDelete);
    if (!usuario) {
      return;
    }

    if (usuario.role === ADMIN_ROLE && usuarios.filter((item) => item.role === ADMIN_ROLE).length <= 1) {
      window.alert("No se puede eliminar el último administrador.");
      return;
    }

    setDeletionTarget(usuario);
    setDeletionReason("");
  };

  const confirmDeleteRegisteredUser = (event) => {
    event.preventDefault();
    if (!deletionTarget || !USER_DELETION_REASONS.includes(deletionReason)) return;
    const usernameToDelete = deletionTarget.username;
    setAdminUsers((currentUsers) => currentUsers.filter((item) => item.username !== usernameToDelete));
    setPendingUserDeletions((current) => ({ ...current, [usernameToDelete]: deletionReason }));
    setUserChangesPending(true);
    setUserChangesMessage(`La eliminación de ${usernameToDelete} está pendiente de guardar.`);
    setDeletionTarget(null);
    setDeletionReason("");
  };

  const publish = (event) => {
    event.preventDefault();
    const safeMessage = DOMPurify.sanitize(message);
    const plainMessage = new DOMParser().parseFromString(safeMessage, "text/html").body.textContent || "";
    if (!plainMessage.trim()) {
      return;
    }

    const publishedAt = new Date();
    const nuevoComunicado = {
      message: safeMessage,
      project,
      publishedAt: publishedAt.toISOString(),
      date: publishedAt.toLocaleDateString("es-PY", { timeZone: "America/Asuncion" }),
      time: publishedAt.toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
    };
    onSave([nuevoComunicado, ...comunicados]);
    setMessage("");
    setCommunicationEditorKey((key) => key + 1);
  };

  const deleteCommunication = (index) => {
    if (!window.confirm("¿Eliminar este comunicado?")) {
      return;
    }

    onSave(comunicados.filter((_, comunicadoIndex) => comunicadoIndex !== index));
  };

  const startEditingLatestCommunication = (comunicado) => {
    setEditingCommunicationId(communicationIdentity(comunicado));
    setMessage(comunicado.message || "");
    setCommunicationEditorKey((key) => key + 1);
  };

  const cancelEditingCommunication = () => {
    setEditingCommunicationId("");
    setMessage("");
    setCommunicationEditorKey((key) => key + 1);
  };

  const saveEditedLatestCommunication = (event) => {
    event.preventDefault();
    const index = comunicados.findIndex((item) => communicationIdentity(item) === editingCommunicationId);
    if (index < 0) {
      window.alert("El comunicado ya no está disponible. Actualizá el historial e intentá de nuevo.");
      cancelEditingCommunication();
      return;
    }
    if (index !== 0) {
      window.alert("Se publicó otro comunicado. Solo se puede editar el más reciente.");
      cancelEditingCommunication();
      return;
    }
    const safeMessage = DOMPurify.sanitize(message);
    const plainMessage = new DOMParser().parseFromString(safeMessage, "text/html").body.textContent || "";
    if (!plainMessage.trim()) return;
    const updated = comunicados.map((item, comunicadoIndex) => comunicadoIndex === 0
      ? { ...item, message: safeMessage, editedAt: new Date().toISOString() }
      : item);
    onSave(updated);
    cancelEditingCommunication();
  };

  const saveContent = async (event) => {
    event.preventDefault();
    try {
      await onSaveContent(combinarConfiguracion(contentDraft));
      window.alert("Contenido actualizado correctamente para todos.");
    } catch (error) {
      window.alert(error.message || "No se pudo guardar el contenido compartido.");
    }
  };

  const updateContentField = (field, value) => {
    setContentDraft((draft) => ({ ...draft, [field]: value }));
  };

  const removeFixedLink = (kind) => {
    const fields = kind === "faq"
      ? ["faqLinkTitle", "faqLinkText", "faqUrl", "faqIcon"]
      : ["suggestionsLinkTitle", "suggestionsLinkText", "suggestionsUrl", "suggestionsIcon"];
    setContentDraft((draft) => Object.fromEntries([...Object.entries(draft), ...fields.map((field) => [field, ""])]));
  };

  const restoreFixedLink = (kind) => {
    const fields = kind === "faq"
      ? ["faqLinkTitle", "faqLinkText", "faqUrl", "faqIcon"]
      : ["suggestionsLinkTitle", "suggestionsLinkText", "suggestionsUrl", "suggestionsIcon"];
    setContentDraft((draft) => ({ ...draft, ...Object.fromEntries(fields.map((field) => [field, configuracionInicial[field]])) }));
  };

  const importDocuments = async (event) => {
    event.preventDefault();
    if (!documentImport.title.trim() || (!documentImport.url.trim() && !documentImport.file)) return;
    const password = await requestPassword("Ingresá tu contraseña para confirmar la importación del documento.");
    if (password === null) return;
    setImportingDocuments(true);
    try {
      let source = { ...documentImport, title: documentImport.title.trim(), config: contentDraft, password };
      if (documentImport.file) {
        if (!/^(text\/html|text\/plain)$/i.test(documentImport.file.type) && !/\.(html?|txt)$/i.test(documentImport.file.name)) throw new Error("Elegí un archivo HTML o TXT para importar.");
        source.content = await documentImport.file.text();
        source.fileName = documentImport.file.name;
      }
      const response = await fetch("/api/documentos/importar-individual", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(source) });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "No se pudieron importar los documentos.");
      }
      const importedContent = combinarConfiguracion(result.config);
      setContentDraft(importedContent);
      await onSaveContent(importedContent);
      setActiveContentView("home");
      setDocumentImport({ categoryTarget: documentImport.categoryTarget, title: "", url: "", file: null });
      window.alert(`Documento “${result.document.title}” importado en ${result.category}.`);
    } catch (error) {
      window.alert(error.message || "No se pudieron importar los documentos.");
    } finally {
      setImportingDocuments(false);
    }
  };

  const updateListItem = (list, index, field, value) => {
    setContentDraft((draft) => ({
      ...draft,
      [list]: draft[list].map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item),
    }));
  };

  const addCategoryDocument = (categoryIndex) => {
    setContentDraft((draft) => ({
      ...draft,
      categories: draft.categories.map((categoria, index) => index === categoryIndex
        ? { ...categoria, documents: [...categoria.documents, { icon: "document", title: "Nuevo documento", url: "https://" }] }
        : categoria),
    }));
  };


  const deleteCategoryDocument = (categoryIndex, documentIndex) => {
    setContentDraft((draft) => ({
      ...draft,
      categories: draft.categories.map((categoria, index) => index === categoryIndex
        ? { ...categoria, documents: categoria.documents.filter((_, itemIndex) => itemIndex !== documentIndex) }
        : categoria),
    }));
  };

  const addCategory = () => {
    const number = contentDraft.categories.length + 1;
    setContentDraft((draft) => ({
      ...draft,
      categories: [
        ...draft.categories,
        {
          icon: "folder",
          logo: "",
          title: `NUEVA CATEGORÍA ${number}`,
          description: "Descripción de la nueva categoría",
          content: "",
          target: `categoria-${Date.now()}`,
        },
      ],
    }));
  };

  const deleteCategory = (index) => {
    if (!window.confirm("¿Eliminar esta categoría y los documentos asociados?")) {
      return;
    }

    setContentDraft((draft) => ({
      ...draft,
      categories: draft.categories.filter((_, categoryIndex) => categoryIndex !== index),
    }));
  };

  const addProcess = () => {
    setContentDraft((draft) => ({
      ...draft,
      processes: [...(draft.processes || []), { title: "", category: "", url: "", icon: "sparkles" }],
    }));
  };

  const deleteProcess = (index) => {
    const process = contentDraft.processes[index];
    if (!window.confirm(`¿Eliminar el proceso${process?.title ? ` “${process.title}”` : ""}?`)) return;
    setContentDraft((draft) => ({
      ...draft,
      processes: draft.processes.filter((_, processIndex) => processIndex !== index),
    }));
  };

  if (!authenticated) {
    return (
      <div className="app" style={getBrandStyles(content)}>
        <Header content={adminSection === "password" ? { ...content, headerSubtitle: "Gestión de usuarios · Plataforma Orbital" } : content} />
        <main className={`admin-page ${adminSection === "password" ? "admin-users-page" : ""}`}>
          <form className="admin-form admin-login" onSubmit={authenticate}>
            <h1>{adminSection === "password" ? "Administración de usuarios" : "Admin - Orbital Wallet"}</h1>
            <p>Acceso exclusivo para el administrador.</p>
            <label>
              Usuario
              <input type="text" value={username} onChange={(event) => setUsername(event.target.value)} autoFocus autoComplete="username" placeholder="Usuario o correo asociado" required />
            </label>
            <label>
              Contraseña
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            {otpRequired && <label>Código de Google Authenticator<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>}
            {authError && <p className="public-login-error" role="alert">{authError}</p>}
            <button type="submit">Ingresar</button>
            <a className="public-otp-back" href="/">¿Olvidaste tu contraseña?</a>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={adminSection === "password" ? { ...content, headerSubtitle: "Gestión de usuarios · Plataforma Orbital" } : content} admin username={sessionUsername} />
      <main className={`admin-page ${adminSection === "password" ? "admin-users-page" : ""}`}>
        {adminSection && <NavigationLinks admin backHref={adminSection === "password" || adminSection === "portales" ? "/admin" : project === "pay" ? "/admin/pay" : "/admin/wallet"} />}
        {!adminSection ? (
          <section className="admin-menu">
            <nav className="pay-nav wallet-module-nav"><a className="module-switch-link" href="/admin"><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>Volver al selector de módulos</span></a><span>ADMINISTRACIÓN / ORBITAL WALLET</span></nav>
            <div className="admin-menu-header">
              <div>
                <span className="admin-menu-kicker">CENTRO DE CONTROL</span>
                <h1>Administración</h1>
                <p>Gestioná los avisos, accesos y contenido de Orbital Wallet.</p>
              </div>
              <span className="admin-menu-status"><span /> PANEL ACTIVO</span>
            </div>
            <div className="admin-dashboard-overview" aria-label="Resumen del panel">
              <div><span>Comunicados</span><strong>{String(comunicados.length).padStart(2, "0")}</strong></div>
              <div><span>Usuarios</span><strong>{String(adminUsers.length).padStart(2, "0")}</strong></div>
              <div><span>Categorías</span><strong>{String(content.categories.length).padStart(2, "0")}</strong></div>
            </div>
            <div className="admin-menu-grid">
              <section className="admin-menu-panel admin-communications-panel">
                <div className="admin-menu-panel-heading">
                  <span className="admin-menu-panel-icon"><PortalIcon name="megaphone" /></span>
                  <div><small>PUBLICACIONES</small><strong>Comunicados</strong></div>
                  <span className="admin-menu-panel-count">{String(comunicados.length).padStart(2, "0")}</span>
                </div>
                <div className="admin-menu-panel-links">
            <a href={project === "pay" ? "/admin/pay/comunicados/nuevo" : "/admin/nuevo"}>
                    <span className="admin-menu-action-icon">＋</span>
                    <span><strong>Nuevo comunicado</strong><small>Publicar un aviso</small></span>
                    <span className="admin-menu-arrow">↗</span>
                  </a>
                  <a href={project === "pay" ? "/admin/pay/comunicados/historial" : "/admin/historial"}>
                    <span className="admin-menu-action-icon">↺</span>
                    <span><strong>Historial</strong><small>Ver o eliminar comunicados</small></span>
                    <span className="admin-menu-arrow">↗</span>
                  </a>
                </div>
              </section>
              <a className="admin-menu-tile admin-content-tile" href="/admin/contenido">
                <span className="admin-menu-tile-icon"><PortalIcon name={content.walletModuleIcon || "book"} /></span>
                <span className="admin-menu-tile-index">02</span>
                <strong>Editar contenido</strong>
                <small>Modificar textos, enlaces y categorías</small>
                <span className="admin-menu-tile-link">Abrir editor <b>↗</b></span>
              </a>
              <a className="admin-menu-tile orbital-simulator-admin-tile" href="/admin/simulador-orbital-wallet-app">
                <span className="admin-menu-tile-icon"><PortalIcon name="wallet" /></span>
                <span className="admin-menu-tile-index">03</span>
                <strong>Simulador Orbital Wallet App</strong>
                <small>Vista de referencia para iOS y Android</small>
                <span className="admin-menu-tile-link">Abrir simulador <b>↗</b></span>
              </a>
            </div>
          </section>
        ) : null}

        {adminSection === "nuevo" && <section className="admin-form">
          <h1>Nuevo comunicado</h1>
          <form onSubmit={publish}>
            <div className="communication-editor-field">
              <span>Mensaje</span>
              <CommunicationEditor key={communicationEditorKey} initialContent="<p></p>" onChange={setMessage} />
            </div>
            <p className="communication-timestamp-note">La fecha y hora exactas de Paraguay se registran automáticamente al publicar.</p>
            <button type="submit">Publicar comunicado</button>
          </form>
        </section>}

        {adminSection === "comunicados" && <section className="admin-menu admin-comms-control">
          <div className="admin-menu-header"><div><span className="admin-menu-kicker">CENTRO DE CONTROL · ORBITAL PAY</span><h1>Comunicados</h1><p>Publicá avisos para el equipo de Orbital Pay y consultá su historial.</p></div><span className="admin-menu-status"><span /> {comunicados.length} PUBLICADOS</span></div>
          <div className="admin-menu-panel-links"><a href="/admin/pay/comunicados/nuevo"><span className="admin-menu-action-icon">＋</span><span><strong>Nuevo comunicado</strong><small>Publicar un aviso para Orbital Pay</small></span><span className="admin-menu-arrow">↗</span></a><a href="/admin/pay/comunicados/historial"><span className="admin-menu-action-icon">↺</span><span><strong>Historial</strong><small>Ver o eliminar comunicados de Pay</small></span><span className="admin-menu-arrow">↗</span></a></div>
        </section>}

        {adminSection === "portales" && <PortalDirectory manage />}

        {adminSection === "historial" && <section className="admin-history admin-form">
          <h2>Historial local</h2>
          <div className="communications-list">
            {comunicados.map((comunicado, index) => (
              editingCommunicationId === communicationIdentity(comunicado) ? (
                <form className="communication-edit-form" key={`editing-${communicationIdentity(comunicado)}`} onSubmit={saveEditedLatestCommunication}>
                  <div className="communication-editor-field"><span>Editar último comunicado</span><CommunicationEditor key={`${communicationEditorKey}-${communicationIdentity(comunicado)}`} initialContent={comunicado.message || "<p></p>"} onChange={setMessage} /></div>
                  <p className="communication-timestamp-note">La fecha de publicación original se conserva.</p>
                  <div className="communication-edit-actions"><button type="submit">Guardar cambios</button><button className="communication-edit-cancel" type="button" onClick={cancelEditingCommunication}>Cancelar</button></div>
                </form>
              ) : (
                <CommunicationCard
                  comunicado={comunicado}
                  key={communicationIdentity(comunicado)}
                  onEdit={index === 0 ? () => startEditingLatestCommunication(comunicado) : undefined}
                  onDelete={() => deleteCommunication(index)}
                />
              )
            ))}
          </div>
        </section>}

        {adminSection === "password" && <section className="admin-form admin-password-form">
          <div className="admin-access-heading">
            <div><span>ADMINISTRACIÓN · SEGURIDAD</span><h2>Usuarios y acceso</h2><p>Gestioná cuentas, permisos y métodos de acceso desde un solo lugar.</p></div>
            <span className="admin-active-user">Sesión activa <strong>{sessionUsername}</strong></span>
          </div>
          <div className="access-forms">
            <form onSubmit={generateTemporaryPassword}>
              <h3>Restablecer contraseña de un usuario</h3>
              <label>
                Elegir usuario
                <select value={resetUsername || adminUsers[0]?.username || ""} onChange={(event) => { setResetUsername(event.target.value); setTemporaryPassword(""); setPasswordResetSaved(false); setPasswordResetMessage(""); }} required>
                  {adminUsers.map((usuario) => <option key={usuario.username} value={usuario.username}>{usuario.username}</option>)}
                </select>
              </label>
              <p>Genera una contraseña temporal aleatoria y la exige al próximo inicio de sesión.</p>
              <button type="submit" disabled={!adminUsers.length}>Generar contraseña temporal</button>
              {temporaryPassword && <label className="temporary-password-result">
                Contraseña temporal
                <input type="text" value={temporaryPassword} readOnly onFocus={(event) => event.target.select()} />
              </label>}
              {passwordResetMessage && <p className="portal-message" role="status">{passwordResetMessage}</p>}
              <button type="button" onClick={saveTemporaryPassword} disabled={!temporaryPassword || savingPasswordReset}>{savingPasswordReset ? "Guardando…" : "Guardar cambios"}</button>
              {passwordResetSaved && resetUsername === sessionUsername && <button className="secondary-admin-button" type="button" onClick={() => window.location.assign("/cambiar-password")}>Continuar para cambiarla</button>}
            </form>
            <form className="create-user-form" onSubmit={createUser}>
              <h3>Crear nuevo usuario</h3>
              <div className="admin-fields">
                <label>
                  Nombre de usuario
                  <input type="text" value={generatedUsername} onChange={(event) => setGeneratedUsername(event.target.value)} minLength="3" required />
                </label>
                <label>
                  Elegir rol
                  <select className="admin-role-select" value={generatedRole} onChange={(event) => setGeneratedRole(event.target.value)}>
                    <option value={AGENT_ROLE}>Agente</option>
                    <option value={ADMIN_ROLE}>Administrador</option>
                  </select>
                </label>
              </div>
              {generatedRole === AGENT_ROLE && <fieldset className="create-user-projects"><legend>Módulos habilitados para el agente</legend><label><input type="checkbox" checked={generatedProjects.includes("wallet")} onChange={(event) => setGeneratedProjects((current) => event.target.checked ? [...new Set([...current, "wallet"])] : current.filter((project) => project !== "wallet"))} /> Orbital Wallet</label><label><input type="checkbox" checked={generatedProjects.includes("pay")} onChange={(event) => setGeneratedProjects((current) => event.target.checked ? [...new Set([...current, "pay"])] : current.filter((project) => project !== "pay"))} /> Orbital Pay</label>{availablePortals.map((portal) => <label key={portal.id}><input type="checkbox" checked={generatedProjects.includes(portal.id)} onChange={(event) => setGeneratedProjects((current) => event.target.checked ? [...new Set([...current, portal.id])] : current.filter((project) => project !== portal.id))} /> {portal.name}</label>)}</fieldset>}
              <p className="generated-password-note">La contraseña se genera automáticamente y el usuario deberá cambiarla al ingresar.</p>
              <div className="access-actions"><button type="submit">Crear usuario</button></div>
            </form>
          </div>
          <div className="admin-users-list">
            <div className="admin-users-list-heading">
              <div><h3>Usuarios registrados</h3><p>Administrá roles, accesos y estado de cada cuenta.</p></div>
              <span className="admin-users-count">{adminUsers.length} {adminUsers.length === 1 ? "usuario" : "usuarios"}</span>
            </div>
            <div className="admin-users-savebar">
              <div><strong>Guardar cambios</strong><small>{userChangesMessage || (userChangesPending ? "Hay cambios pendientes de guardar." : "Los cambios de roles y permisos se guardan en conjunto.")}</small></div>
              <button type="button" onClick={saveUserChanges} disabled={!userChangesPending || savingUserChanges}>{savingUserChanges ? "Guardando…" : "Guardar cambios"}</button>
            </div>
            {adminUsers.map((usuario) => (
              <div className="admin-user-row" key={usuario.username}>
                <div className="admin-user-card-heading">
                  <div className="admin-user-identity">
                    <strong>{usuario.username}</strong>
                    <small className={usuario.permanentLock || usuario.blockedByAdmin || usuario.locked ? "admin-user-locked" : "admin-user-unlocked"}>
                      {usuario.permanentLock || usuario.blockedByAdmin
                        ? "Bloqueo permanente · requiere restablecimiento administrativo"
                        : usuario.locked
                          ? `Bloqueo temporal hasta ${formatSessionTimestamp(usuario.lockedUntil)} · reincidencia ${usuario.lockoutLevel}/2`
                          : `Acceso activo · ${usuario.failedAttempts || 0}/3 intentos fallidos`}
                    </small>
                  </div>
                  <label className="admin-user-role-control">Rol de acceso
                    <select className="admin-role-select" value={usuario.role} onChange={(event) => updateUserRole(usuario.username, event.target.value)} aria-label={`Rol de ${usuario.username}`}>
                    <option value={ADMIN_ROLE}>Administrador</option>
                    <option value={AGENT_ROLE}>Agente</option>
                    </select>
                  </label>
                </div>
                <div className="admin-user-card-details">
                  <div className="admin-user-security-details">
                    <span className="admin-user-email"><strong>Correo</strong>{usuario.email || "Pendiente de configurar"}</span>
                    <span className={`admin-user-factor-status ${usuario.totpEnabled ? "is-enabled" : "is-disabled"}`}><span aria-hidden="true" /> 2FA {usuario.totpEnabled ? "activado" : "no configurado"}</span>
                  </div>
                  {(() => { const latestSession = sessionHistory.find((entry) => entry.username === usuario.username); return latestSession && <small className="admin-user-session-summary">Último ingreso {formatSessionTimestamp(latestSession.loginAt)} <span aria-hidden="true">·</span> Última salida {formatSessionTimestamp(latestSession.logoutAt)}</small>; })()}
                  {usuario.role === AGENT_ROLE && <fieldset className="admin-user-projects">
                    <legend>Módulos habilitados</legend>
                    <label><input type="checkbox" checked={(usuario.projects || ["wallet", "pay"]).includes("wallet")} onChange={(event) => updateUserProjects(usuario.username, "wallet", event.target.checked)} /> Orbital Wallet</label>
                    <label><input type="checkbox" checked={(usuario.projects || ["wallet", "pay"]).includes("pay")} onChange={(event) => updateUserProjects(usuario.username, "pay", event.target.checked)} /> Orbital Pay</label>
                    {availablePortals.map((portal) => <label key={portal.id}><input type="checkbox" checked={(usuario.projects || ["wallet", "pay"]).includes(portal.id)} onChange={(event) => updateUserProjects(usuario.username, portal.id, event.target.checked)} /> {portal.name}</label>)}
                  </fieldset>}
                </div>
                <div className="admin-user-card-actions">
                  <div className="admin-user-2fa-panel">
                    <div><strong>Restablecer verificación 2FA</strong><small>Elegí el motivo para quitar el vínculo actual. El usuario volverá a configurarlo al ingresar.</small></div>
                    <div className="admin-user-2fa-controls">
                      <label>Motivo<select value={totpResetReasons[usuario.username] || ""} onChange={(event) => setTotpResetReasons((current) => ({ ...current, [usuario.username]: event.target.value }))} aria-label={`Motivo para restablecer 2FA de ${usuario.username}`}><option value="">Seleccioná un motivo</option>{TOTP_RESET_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}</select></label>
                      <button className="secondary-admin-button" type="button" onClick={() => resetUserTotp(usuario.username)} disabled={!usuario.totpEnabled || !TOTP_RESET_REASONS.includes(totpResetReasons[usuario.username]) || resettingTotpUsername === usuario.username}>{resettingTotpUsername === usuario.username ? "Restableciendo…" : "Restablecer 2FA"}</button>
                    </div>
                    {!usuario.totpEnabled && <small className="admin-user-2fa-note">Esta cuenta no tiene un autenticador vinculado.</small>}
                    {totpResetMessages[usuario.username] && <small className="admin-user-action-message" role="status">{totpResetMessages[usuario.username]}</small>}
                  </div>
                  <div className="admin-user-secondary-actions">
                    {(usuario.permanentLock || usuario.blockedByAdmin) && <button className="secondary-admin-button" type="button" onClick={() => unlockRegisteredUser(usuario.username)}>Restablecer acceso</button>}
                    <button className="editor-delete-button" type="button" onClick={() => deleteRegisteredUser(usuario.username)}>Eliminar usuario</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <details className="admin-session-history">
            <summary className="admin-session-history-heading"><div><h3>Registro de sesiones</h3><p>Inicios y cierres de sesión por usuario, en horario de Paraguay.</p></div><span>{sessionHistory.length} registros</span></summary>
            <div className="admin-history-export-bar"><span>Descargá el historial completo ({sessionHistory.length} registros).</span><div><button type="button" onClick={() => exportSecurityHistory("sessions", "xlsx")} disabled={!sessionHistory.length || Boolean(exportingHistory)}>{exportingHistory === "sessions" ? "Preparando…" : "Exportar Excel"}</button><button type="button" onClick={() => exportSecurityHistory("sessions", "csv")} disabled={!sessionHistory.length || Boolean(exportingHistory)}>Exportar CSV</button></div></div>
            {sessionHistoryError && <p className="admin-session-history-error" role="alert">{sessionHistoryError}</p>}
            {sessionHistory.length ? <div className="admin-session-history-table-wrap"><table className="admin-session-history-table"><thead><tr><th>Usuario</th><th>Rol</th><th>Ingreso</th><th>Salida</th><th>Estado</th></tr></thead><tbody>{sessionHistory.slice(0, 100).map((entry) => <tr key={entry.id}><td>{entry.displayName}<small>{entry.username}</small></td><td>{entry.role === ADMIN_ROLE ? "Administrador" : "Agente"}</td><td>{formatSessionTimestamp(entry.loginAt)}</td><td>{formatSessionTimestamp(entry.logoutAt)}</td><td><span className={entry.logoutAt ? "admin-session-ended" : "admin-session-active"}>{entry.logoutAt ? (entry.logoutReason || "Cerrada") : "Activa"}</span></td></tr>)}</tbody></table></div> : !sessionHistoryError && <p className="admin-session-history-empty">Todavía no hay sesiones registradas.</p>}
          </details>
          <details className="admin-session-history admin-login-attempts-history">
            <summary className="admin-session-history-heading"><div><h3>Intentos fallidos de acceso</h3><p>Fecha y hora de credenciales rechazadas y bloqueos, en horario de Paraguay.</p></div><span>{loginAttemptsHistory.length} registros</span></summary>
            <div className="admin-history-export-bar"><span>Descargá el historial completo ({loginAttemptsHistory.length} registros).</span><div><button type="button" onClick={() => exportSecurityHistory("attempts", "xlsx")} disabled={!loginAttemptsHistory.length || Boolean(exportingHistory)}>{exportingHistory === "attempts" ? "Preparando…" : "Exportar Excel"}</button><button type="button" onClick={() => exportSecurityHistory("attempts", "csv")} disabled={!loginAttemptsHistory.length || Boolean(exportingHistory)}>Exportar CSV</button></div></div>
            {loginAttemptsError && <p className="admin-session-history-error" role="alert">{loginAttemptsError}</p>}
            {loginAttemptsHistory.length ? <div className="admin-session-history-table-wrap"><table className="admin-session-history-table"><thead><tr><th>Usuario ingresado</th><th>Fecha y hora</th><th>Resultado</th><th>Bloqueo</th></tr></thead><tbody>{loginAttemptsHistory.slice(0, 100).map((entry) => <tr key={entry.id}><td>{entry.username}</td><td>{formatSessionTimestamp(entry.attemptedAt)}</td><td>{entry.result}</td><td>{entry.blockType === "permanente" ? <span className="admin-login-lock-permanent">Permanente</span> : entry.blockType === "temporal" ? <span className="admin-login-lock-temporary">Temporal hasta {formatSessionTimestamp(entry.blockedUntil)}</span> : "—"}</td></tr>)}</tbody></table></div> : !loginAttemptsError && <p className="admin-session-history-empty">Todavía no hay intentos fallidos registrados.</p>}
          </details>
          <details className="admin-session-history admin-user-deletion-history">
            <summary className="admin-session-history-heading"><div><h3>Registro de bajas de usuarios</h3><p>Usuarios eliminados, motivo y administrador responsable, en horario de Paraguay.</p></div><span>{userDeletionHistory.length} registros</span></summary>
            <div className="admin-history-export-bar"><span>Descargá el historial completo ({userDeletionHistory.length} registros).</span><div><button type="button" onClick={() => exportSecurityHistory("deletions", "xlsx")} disabled={!userDeletionHistory.length || Boolean(exportingHistory)}>{exportingHistory === "deletions" ? "Preparando…" : "Exportar Excel"}</button><button type="button" onClick={() => exportSecurityHistory("deletions", "csv")} disabled={!userDeletionHistory.length || Boolean(exportingHistory)}>Exportar CSV</button></div></div>
            {userDeletionHistoryError && <p className="admin-session-history-error" role="alert">{userDeletionHistoryError}</p>}
            {userDeletionHistory.length ? <div className="admin-session-history-table-wrap"><table className="admin-session-history-table"><thead><tr><th>Usuario eliminado</th><th>Rol</th><th>Fecha y hora</th><th>Motivo</th><th>Administrador</th></tr></thead><tbody>{userDeletionHistory.slice(0, 100).map((entry) => <tr key={entry.id}><td>{entry.displayName || entry.username}<small>{entry.username}</small></td><td>{entry.role === ADMIN_ROLE ? "Administrador" : "Agente"}</td><td>{formatSessionTimestamp(entry.deletedAt)}</td><td>{entry.reason}</td><td>{entry.deletedBy}</td></tr>)}</tbody></table></div> : !userDeletionHistoryError && <p className="admin-session-history-empty">Todavía no hay bajas registradas.</p>}
          </details>
          <details className="admin-session-history admin-security-audit-history">
            <summary className="admin-session-history-heading"><div><h3>Auditoría de recuperación y 2FA</h3><p>Recuperaciones de contraseña y restablecimientos de 2FA con usuario responsable.</p></div><span>{securityAudit.length} registros</span></summary>
            {securityAuditError && <p className="admin-session-history-error" role="alert">{securityAuditError}</p>}
            {securityAudit.length ? <div className="admin-session-history-table-wrap"><table className="admin-session-history-table"><thead><tr><th>Acción</th><th>Cuenta afectada</th><th>Fecha y hora</th><th>Motivo</th><th>Realizado por</th></tr></thead><tbody>{securityAudit.slice(0, 100).map((entry) => <tr key={entry.id}><td>{entry.action === "password-recovery" ? "Recuperación de contraseña" : "Restablecimiento de 2FA"}</td><td>{entry.displayName || entry.username}<small>{entry.username}{entry.email ? ` · ${entry.email}` : ""}</small></td><td>{formatSessionTimestamp(entry.occurredAt)}</td><td>{entry.reason || "Correo y OTP verificados"}</td><td>{entry.performedBy}<small>{entry.performedByUsername}</small></td></tr>)}</tbody></table></div> : !securityAuditError && <p className="admin-session-history-empty">Todavía no hay acciones registradas.</p>}
          </details>
        </section>}

        {deletionTarget && <div className="pay-confirm-backdrop" role="presentation"><form className="pay-confirm-dialog" onSubmit={confirmDeleteRegisteredUser} role="dialog" aria-modal="true" aria-labelledby="delete-user-title"><span className="pay-kicker">CONFIRMACIÓN ADMINISTRATIVA</span><h2 id="delete-user-title">Eliminar usuario</h2><p>Seleccioná el motivo de baja de <strong>{deletionTarget.username}</strong>. El registro quedará en el historial de administración al guardar los cambios.</p><label>Motivo de eliminación<select value={deletionReason} onChange={(event) => setDeletionReason(event.target.value)} required autoFocus><option value="">Seleccioná un motivo</option>{USER_DELETION_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}</select></label><div className="pay-edit-request-actions"><button type="submit" disabled={!deletionReason}>Continuar con la eliminación</button><button type="button" className="is-secondary" onClick={() => setDeletionTarget(null)}>Cancelar</button></div></form></div>}

        {adminSection === "contenido" && <section className="admin-form admin-content-form">
          <div className="admin-section-title">
            <div>
              <h2>Editar contenido de toda la página</h2>
              <p>Modifica los textos, enlaces, categorías y procesos sin tocar el código. Los íconos se administran desde Identidad visual.</p>
            </div>
          </div>

          <form className="visual-content-editor" onSubmit={saveContent}>
            {activeContentView === "home" ? <div className="admin-content-hub">
              <div className="admin-content-hub-intro"><span>EDITOR DEL SITIO</span><h3>¿Qué querés actualizar?</h3><p>Elegí un área para abrir sus opciones. Los cambios quedan listos para guardar desde cada pantalla.</p></div>
              <button className="admin-content-hub-card admin-content-hub-import" type="button" onClick={() => setActiveContentView("import")}><span className="admin-content-hub-icon">＋</span><span className="admin-content-hub-copy"><strong>Importar un documento</strong><small>Elegí archivo o URL, nombre y categoría de destino.</small></span><span className="admin-content-hub-meta">NUEVO DOCUMENTO</span><span className="admin-content-hub-arrow">→</span></button>
              <div className="admin-content-hub-grid">
                <button className="admin-content-hub-card" type="button" onClick={() => setActiveContentView("texts")}><span className="admin-content-hub-icon">Aa</span><span className="admin-content-hub-copy"><strong>Textos principales</strong><small>Títulos y descripciones del sitio</small></span><span className="admin-content-hub-meta">13 campos</span><span className="admin-content-hub-arrow">→</span></button>
                <button className="admin-content-hub-card" type="button" onClick={() => setActiveContentView("links")}><span className="admin-content-hub-icon">↗</span><span className="admin-content-hub-copy"><strong>Enlaces y preguntas</strong><small>Direcciones y contenido de preguntas frecuentes</small></span><span className="admin-content-hub-meta">3 opciones</span><span className="admin-content-hub-arrow">→</span></button>
                <button className="admin-content-hub-card" type="button" onClick={() => setActiveContentView("categories")}><span className="admin-content-hub-icon">▤</span><span className="admin-content-hub-copy"><strong>Categorías y documentos</strong><small>Guías, textos, capturas e imágenes</small></span><span className="admin-content-hub-meta">{contentDraft.categories.length} categorías</span><span className="admin-content-hub-arrow">→</span></button>
                <button className="admin-content-hub-card" type="button" onClick={() => setActiveContentView("processes")}><span className="admin-content-hub-icon">⌁</span><span className="admin-content-hub-copy"><strong>Procesos más utilizados</strong><small>Accesos destacados de la página principal</small></span><span className="admin-content-hub-meta">{contentDraft.processes.length} procesos</span><span className="admin-content-hub-arrow">→</span></button>
              </div>
            </div> : <div className="admin-content-screen-head"><button type="button" onClick={() => setActiveContentView("home")}>← Volver a todas las opciones</button><span>ADMINISTRACIÓN / CONTENIDO</span></div>}
            {activeContentView === "import" && <div className="document-import-panel">
              <div><strong>Nuevo documento</strong><small>Los archivos admitidos son HTML y TXT. Las URL deben ser públicas y seguras (HTTPS).</small></div>
              <label>Nombre del documento<input value={documentImport.title} onChange={(event) => setDocumentImport((state) => ({ ...state, title: event.target.value }))} placeholder="Ej.: Guía de operaciones" required /></label>
              <label>Categoría de destino<select value={documentImport.categoryTarget} onChange={(event) => setDocumentImport((state) => ({ ...state, categoryTarget: event.target.value }))}>{contentDraft.categories.map((category) => <option key={category.target} value={category.target}>{category.title}</option>)}</select></label>
              <label>URL del documento<input type="url" value={documentImport.url} onChange={(event) => setDocumentImport((state) => ({ ...state, url: event.target.value, file: null }))} placeholder="https://..." /></label>
              <label>O elegir archivo<input type="file" accept=".html,.htm,.txt,text/html,text/plain" onChange={(event) => setDocumentImport((state) => ({ ...state, file: event.target.files?.[0] || null, url: "" }))} /><small>{documentImport.file?.name || "HTML o TXT · máximo 50 MB"}</small></label>
              <button className="editor-import-button" type="button" disabled={importingDocuments || (!documentImport.url.trim() && !documentImport.file) || !documentImport.title.trim()} onClick={importDocuments}>{importingDocuments ? "Importando…" : "Importar y guardar documento"}</button>
            </div>}
            {activeContentView !== "home" && activeContentView !== "import" && <div className="admin-content-screen-title"><span>{({ texts: "CONTENIDO DEL SITIO", links: "ENLACES Y AYUDA", categories: "BIBLIOTECA DE CONTENIDO", processes: "ACCESOS DESTACADOS" })[activeContentView]}</span><h3>{({ texts: "Textos principales", links: "Enlaces y preguntas frecuentes", categories: "Categorías y documentos", processes: "Procesos más utilizados" })[activeContentView]}</h3><p>Actualizá estas opciones y guardá para aplicar los cambios al sitio.</p></div>}
            {activeContentView !== "import" && <div className="admin-editor-savebar">
              <span>{activeContentView === "home" ? "Guardá para publicar los cambios en el sitio." : "Los cambios se publicarán en todo el sitio."}</span>
              <button type="submit">{activeContentView === "home" ? "Guardar cambios" : "Guardar esta sección"}</button>
            </div>}
            {activeContentView === "texts" && <details open className="admin-editor-section">
              <summary><span><strong>Textos principales</strong><small>Títulos y descripciones de cada sección</small></span><span className="admin-editor-section-count">13 campos</span></summary>
              <div className="admin-editor-section-body admin-editor-field-grid">
              {[
                ["headerSubtitle", "Subtítulo del encabezado"],
                ["communicationsTitle", "Título de comunicados"],
                ["communicationsDescription", "Descripción de comunicados"],
                ["introTitle", "Título de categorías"],
                ["introDescription", "Descripción de categorías"],
                ["popularTitle", "Título de procesos destacados"],
                ["popularDescription", "Descripción de procesos destacados"],
                ["faqTitle", "Título de preguntas frecuentes"],
                ["faqDescription", "Descripción de preguntas frecuentes"],
                ["suggestionsTitle", "Título de sugerencias"],
                ["suggestionsDescription", "Descripción de sugerencias"],
                ["footerBrand", "Marca del pie de página"],
                ["footerNote", "Texto del pie de página"],
              ].map(([field, label]) => (
                <label key={field}>
                  {label}
                  <input value={contentDraft[field] || ""} onChange={(event) => updateContentField(field, event.target.value)} />
                </label>
              ))}
              </div>
            </details>}

            {activeContentView === "links" && <details open className="admin-editor-section">
              <summary><span><strong>Enlaces y preguntas frecuentes</strong><small>Direcciones y contenido integrado</small></span><span className="admin-editor-section-count">{1 + Number(Boolean(contentDraft.faqLinkTitle)) + Number(Boolean(contentDraft.suggestionsLinkTitle))} opciones</span></summary>
              <div className="admin-editor-section-body">
              {contentDraft.faqLinkTitle ? <div className="admin-fixed-link-editor">
                <strong>Preguntas frecuentes</strong>
                <label>Nombre del enlace<input value={contentDraft.faqLinkTitle || ""} onChange={(event) => updateContentField("faqLinkTitle", event.target.value)} /></label>
                <label>Descripción<input value={contentDraft.faqLinkText || ""} onChange={(event) => updateContentField("faqLinkText", event.target.value)} /></label>
                <label>URL de origen<input type="url" value={contentDraft.faqUrl || ""} onChange={(event) => updateContentField("faqUrl", event.target.value)} /></label>
                                <button className="editor-delete-button" type="button" onClick={() => removeFixedLink("faq")}>Eliminar enlace</button>
              </div> : <button className="editor-add-button" type="button" onClick={() => restoreFixedLink("faq")}>+ Agregar enlace de preguntas frecuentes</button>}

              {contentDraft.suggestionsLinkTitle ? <div className="admin-fixed-link-editor">
                <strong>Formulario de sugerencias</strong>
                <label>Nombre del enlace<input value={contentDraft.suggestionsLinkTitle || ""} onChange={(event) => updateContentField("suggestionsLinkTitle", event.target.value)} /></label>
                <label>Descripción<input value={contentDraft.suggestionsLinkText || ""} onChange={(event) => updateContentField("suggestionsLinkText", event.target.value)} /></label>
                <label>URL del formulario<input type="url" value={contentDraft.suggestionsUrl || ""} onChange={(event) => updateContentField("suggestionsUrl", event.target.value)} /></label>
                                <button className="editor-delete-button" type="button" onClick={() => removeFixedLink("suggestions")}>Eliminar enlace</button>
              </div> : <button className="editor-add-button" type="button" onClick={() => restoreFixedLink("suggestions")}>+ Agregar enlace de sugerencias</button>}

              <label>
                Contenido integrado de preguntas frecuentes (Markdown)
                <textarea rows="10" value={contentDraft.faqContent || ""} onChange={(event) => updateContentField("faqContent", event.target.value)} placeholder="Pegá o editá aquí el contenido de las preguntas frecuentes" />
              </label>
              </div>
            </details>}

        {activeContentView === "categories" && <details open className="admin-editor-section">
              <summary><span><strong>Categorías y documentos</strong><small>Guías, textos y capturas organizados por categoría</small></span><span className="admin-editor-section-count">{contentDraft.categories.length} categorías</span></summary>
              <div className="admin-editor-section-body">
              {contentDraft.categories.map((categoria, index) => (
                <details className="editor-category-block" key={`${categoria.target}-${index}`}>
                  <summary className="editor-category-summary">
                    <strong><span className="editor-category-icon-preview"><PortalIcon name={portalIconOptions.some(([value]) => value === categoria.icon) ? categoria.icon : categoryIcon(categoria, index)} /></span>{categoria.title || `Categoría ${index + 1}`}</strong>
                    <span>{categoria.documents.length} documentos</span>
                  </summary>
                  <div className="editor-category-content">
                  <div className="editor-category-heading">
                    <h4>Detalles de categoría</h4>
                    <button className="editor-delete-button" type="button" onClick={() => deleteCategory(index)}>Eliminar categoría</button>
                  </div>
                  <div className="editor-category-fields">
                    
                    <label>Logo<input aria-label="URL del logo de categoría" type="url" placeholder="URL del logo" value={categoria.logo || ""} onChange={(event) => updateListItem("categories", index, "logo", event.target.value)} /></label>
                    <label>Nombre<input aria-label="Título de categoría" value={categoria.title} onChange={(event) => updateListItem("categories", index, "title", event.target.value)} /></label>
                    <label>Descripción<input aria-label="Descripción de categoría" value={categoria.description} onChange={(event) => updateListItem("categories", index, "description", event.target.value)} /></label>
                  </div>
                  <label>
                    Contenido adicional de la categoría
                    <textarea rows="3" value={categoria.content || ""} onChange={(event) => updateListItem("categories", index, "content", event.target.value)} placeholder="Texto adicional que se mostrará en la categoría" />
                  </label>
                  <div className="category-documents-editor">
                    <div className="category-documents-heading">
                      <div>
                        <h5>Documentos de {categoria.title}</h5>
                        <small>Elegí un documento para abrir directamente su editor.</small>
                      </div>
                      <button className="editor-add-button" type="button" onClick={() => addCategoryDocument(index)}>+ Agregar documento</button>
                    </div>
                    {categoria.documents.length > 0 ? (
                      <div className="editor-document-list" aria-label={`Documentos de ${categoria.title}`}>
                        {categoria.documents.map((document, documentIndex) => (
                          <div className="editor-document-row" key={`${categoria.target}-document-row-${documentIndex}`}>
                            <a className="editor-document-open" href={getAdminDocumentEditorRoute(categoria, document)}>
                              <span className="editor-document-row-icon" aria-hidden="true"><ContentIcon value={document.icon} /></span>
                              <span className="editor-document-row-title">{document.title || `Documento ${documentIndex + 1}`}</span>
                              <span className="editor-document-row-action">Abrir editor <span aria-hidden="true">→</span></span>
                            </a>
                            
                            <button
                              className="editor-document-tab-delete"
                              type="button"
                              aria-label={`Eliminar ${document.title || `documento ${documentIndex + 1}`}`}
                              onClick={() => deleteCategoryDocument(index, documentIndex)}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="editor-document-preview-empty">Todavía no hay documentos en esta categoría.</div>
                    )}
                  </div>
                  </div>
                </details>
              ))}

              <button className="editor-add-button" type="button" onClick={addCategory}>
                + Crear nueva categoría
              </button>
              </div>
            </details>}

            {activeContentView === "processes" && <details open className="admin-editor-section">
              <summary><span><strong>Procesos más utilizados</strong><small>Accesos destacados de la página principal</small></span><span className="admin-editor-section-count">{contentDraft.processes.length} procesos</span></summary>
              <div className="admin-editor-section-body">
              {contentDraft.processes.map((proceso, index) => (
                <div className="editor-row editor-process-row" key={`process-${index}`}>
                  
                  <input aria-label="Título del proceso" placeholder="Título" value={proceso.title} onChange={(event) => updateListItem("processes", index, "title", event.target.value)} />
                  <input aria-label="Categoría del proceso" placeholder="Categoría" value={proceso.category} onChange={(event) => updateListItem("processes", index, "category", event.target.value)} />
                  <input aria-label="Enlace del proceso" placeholder="https://..." type="url" value={proceso.url} onChange={(event) => updateListItem("processes", index, "url", event.target.value)} />
                  <button className="editor-delete-button" type="button" onClick={() => deleteProcess(index)}>Eliminar</button>
                </div>
              ))}
              <button className="editor-add-button" type="button" onClick={addProcess}>+ Agregar proceso</button>
              </div>
            </details>}

            {activeContentView === "home" && <div className="admin-editor-savebar admin-editor-savebar-bottom">
              <span>Los cambios se aplicarán a todo el sitio.</span>
              <button type="submit">Guardar todos los cambios</button>
            </div>}
          </form>
        </section>}
      </main>
      {passwordDialog}
    </div>
  );
}

const isBrandColor = (value) => /^#[0-9a-f]{6}$/i.test(value);

function BrandColorField({ value, onChange }) {
  return <div className="brand-color-fields">
    <label>Color de fondo<input type="color" value={isBrandColor(value) ? value : "#05050a"}
      onInput={(event) => onChange(event.currentTarget.value)}
      onChange={(event) => onChange(event.currentTarget.value)} /></label>
    <label>Color hexadecimal<input type="text" value={value} required pattern="#[0-9a-fA-F]{6}"
      title="Ingresá # seguido de seis dígitos hexadecimales." onChange={(event) => onChange(event.target.value)} maxLength={7} /></label>
  </div>;
}

function AdminPayIdentityPage({ content, onSaveContent, project = "pay" }) {
  const isPay = project === "pay";
  const isMain = project === "main";
  const fields = isPay ? { logo: "payLogoUrl", color: "payBackgroundColor", image: "payBackgroundImage", icon: "payModuleIcon" } : isMain ? { logo: "mainLogoUrl", icon: "mainModuleIcon" } : { logo: "logoUrl", color: "backgroundColor", image: "backgroundImage", icon: "walletModuleIcon" };
  const brandName = isPay ? "Orbital Pay" : isMain ? "Pantalla principal" : "Orbital Wallet";
  const [draft, setDraft] = useState({ [fields.logo]: content[fields.logo] || "", [fields.icon]: content[fields.icon] || (isPay ? "card" : isMain ? "sparkles" : "wallet"), ...(fields.color ? { [fields.color]: content[fields.color] || "#05050a", [fields.image]: content[fields.image] || "" } : {}) });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [logoError, setLogoError] = useState("");
  const [availablePortals, setAvailablePortals] = useState([]);
  const [iconDraft, setIconDraft] = useState(() => ({
    categories: content.categories.map((category, index) => ({ icon: categoryIcon(category, index), documents: (category.documents || []).map((document) => ({ icon: portalIconOptions.some(([value]) => value === document.icon) ? document.icon : "document" })) })),
    processes: content.processes.map((process) => ({ icon: portalIconOptions.some(([value]) => value === process.icon) ? process.icon : "sparkles" })),
    faqIcon: portalIconOptions.some(([value]) => value === content.faqIcon) ? content.faqIcon : "support",
    suggestionsIcon: portalIconOptions.some(([value]) => value === content.suggestionsIcon) ? content.suggestionsIcon : "sparkles",
  }));
  const [payCasinos, setPayCasinos] = useState([]);
  useEffect(() => {
    fetch("/api/modulos", { cache: "no-cache" }).then((response) => response.ok ? response.json() : []).then((items) => setAvailablePortals(Array.isArray(items) ? items : [])).catch(() => setAvailablePortals([]));
  }, []);
  useEffect(() => {
    if (!isPay) return;
    fetch("/api/pay/casinos", { cache: "no-cache" }).then(async (response) => {
      if (!response.ok) throw new Error("No se pudieron cargar los íconos de Orbital Pay.");
      const items = await response.json();
      setPayCasinos(Array.isArray(items) ? items : []);
    }).catch((error) => setNotice(error.message));
  }, [isPay]);
  const uploadLogo = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 2 * 1024 * 1024) { setLogoError("Elegí un archivo PNG o JPG de hasta 2 MB."); event.target.value = ""; return; }
    const reader = new FileReader();
    reader.onload = () => { setDraft((current) => ({ ...current, [fields.logo]: String(reader.result || "") })); setLogoError(""); };
    reader.readAsDataURL(file);
  };
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setNotice("");
    try {
      const iconContent = project === "wallet" ? {
        categories: content.categories.map((category, index) => ({ ...category, icon: iconDraft.categories[index]?.icon || category.icon, documents: (category.documents || []).map((document, documentIndex) => ({ ...document, icon: iconDraft.categories[index]?.documents[documentIndex]?.icon || document.icon })) })),
        processes: content.processes.map((process, index) => ({ ...process, icon: iconDraft.processes[index]?.icon || process.icon })),
        faqIcon: iconDraft.faqIcon,
        suggestionsIcon: iconDraft.suggestionsIcon,
      } : {};
      await onSaveContent({ ...content, ...draft, ...iconContent });
      setNotice(`Identidad visual de ${brandName} guardada.`);
    }
    catch (error) { setNotice(error.message || "No se pudo guardar la identidad visual."); }
    finally { setSaving(false); }
  };
  const savePayIcons = async () => {
    setSaving(true); setNotice("");
    try {
      const response = await fetch("/api/pay/casinos", { cache: "no-cache" });
      if (!response.ok) throw new Error("No se pudieron consultar las opciones actuales de Pay.");
      const latest = await response.json();
      const next = latest.map((casino) => ({ ...casino, icon: payCasinos.find((item) => String(item.id) === String(casino.id))?.icon || casino.icon || "building" }));
      const saved = await fetch("/api/pay/casinos", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await saved.json();
      if (!saved.ok) throw new Error(result.error || "No se pudieron guardar los íconos de Pay.");
      setPayCasinos(next); setNotice("Íconos de Orbital Pay guardados.");
    } catch (error) { setNotice(error.message || "No se pudieron guardar los íconos de Pay."); }
    finally { setSaving(false); }
  };
  const updateWalletCategoryIcon = (categoryIndex, icon) => setIconDraft((current) => ({ ...current, categories: current.categories.map((item, index) => index === categoryIndex ? { ...item, icon } : item) }));
  const updateWalletDocumentIcon = (categoryIndex, documentIndex, icon) => setIconDraft((current) => ({ ...current, categories: current.categories.map((item, index) => index === categoryIndex ? { ...item, documents: item.documents.map((document, docIndex) => docIndex === documentIndex ? { ...document, icon } : document) } : item) }));
  const updateWalletProcessIcon = (processIndex, icon) => setIconDraft((current) => ({ ...current, processes: current.processes.map((item, index) => index === processIndex ? { ...item, icon } : item) }));
  const updatePayCasinoIcon = (casinoIndex, icon) => setPayCasinos((current) => current.map((item, index) => index === casinoIndex ? { ...item, icon } : item));
  const currentLogo = draft[fields.logo] || "";
  return <div className="app" style={getBrandStyles({ ...content, ...draft })}><Header content={{ ...content, ...draft, logoUrl: currentLogo, headerSubtitle: `Identidad visual · ${brandName}` }} admin />
    <main className="admin-page"><NavigationLinks admin backHref={isPay ? "/admin/pay" : "/admin"} /><section className="admin-form admin-content-form">
      <div className="admin-section-title"><div><h2>Identidad visual · {brandName}</h2><p>{isMain ? "Configurá el logo que aparece en el selector principal de módulos." : `Configurá logo, colores e imagen de fondo exclusivos de ${brandName}.`}</p></div></div>
      <form className="visual-content-editor" onSubmit={save}>
        <div className="admin-content-screen-head"><button type="button" onClick={() => { window.location.href = isPay ? "/admin/pay" : "/admin"; }}>← Volver a administración</button><span className="admin-identity-switches"><a className="admin-identity-switch" href="/admin/identidad-visual">Wallet</a><a className="admin-identity-switch" href="/admin/identidad-visual/pay">Pay</a><a className="admin-identity-switch" href="/admin/identidad-visual/principal">Pantalla principal</a>{availablePortals.map((portal) => <a className="admin-identity-switch" href={`/admin/identidad-visual/portal/${encodeURIComponent(portal.id)}`} key={portal.id}>{portal.name}</a>)}</span></div>
        <div className="admin-content-screen-title"><span>IDENTIDAD VISUAL · {brandName.toUpperCase()}</span><h3>Identidad visual · {brandName}</h3><p>Actualizá estas opciones y guardá para aplicar los cambios a {brandName}.</p></div>
        <div className="admin-editor-savebar"><span>Los cambios se aplicarán únicamente en {brandName}.</span><button type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar esta sección"}</button></div>
        <details open className="admin-editor-section"><summary><span><strong>{isMain ? "Logo de pantalla principal" : "Identidad visual"}</strong><small>{isMain ? "Logo del selector principal de módulos" : "Logo, colores, íconos e imagen de fondo"}</small></span><span className="admin-editor-section-count">{isMain ? "3 opciones" : "5 opciones"}</span></summary><div className="admin-editor-section-body">
          <fieldset className="identity-icon-pack"><legend>Pack de íconos del módulo</legend><IconPackPicker value={draft[fields.icon] || (isPay ? "card" : isMain ? "sparkles" : "wallet")} onChange={(icon) => setDraft((current) => ({ ...current, [fields.icon]: icon }))} /></fieldset>
          <label>URL del logo<input type="url" placeholder="Dejar logo predeterminado" value={currentLogo.startsWith("data:") ? "" : currentLogo} onChange={(event) => setDraft((current) => ({ ...current, [fields.logo]: event.target.value }))} /></label>
          <label>Subir logo desde la PC<input type="file" accept="image/png,image/jpeg" onChange={uploadLogo} /><small className="editor-field-help">Formatos permitidos: PNG o JPG. Máximo 2 MB.{currentLogo.startsWith("data:") ? " Logo cargado desde archivo." : ""}</small>{logoError && <small role="alert">{logoError}</small>}</label>
          {!isMain && <><BrandColorField value={draft[fields.color]} onChange={(value) => setDraft((current) => ({ ...current, [fields.color]: value }))} />
          <label>URL de imagen de fondo<input type="url" placeholder="Opcional" value={draft[fields.image] || ""} onChange={(event) => setDraft((current) => ({ ...current, [fields.image]: event.target.value }))} /></label></>}
          <button className="editor-reset-button" type="button" onClick={() => { setDraft({ [fields.logo]: "", [fields.icon]: isPay ? "card" : isMain ? "sparkles" : "wallet", ...(fields.color ? { [fields.color]: "#05050a", [fields.image]: "" } : {}) }); setLogoError(""); }}>Restaurar {isMain ? "identidad predeterminada" : "identidad predeterminada"}</button>
        </div></details>
        {project === "wallet" && <details open className="admin-editor-section identity-managed-icons">
          <summary><span><strong>Íconos del contenido de Wallet</strong><small>Íconos de categorías, documentos, procesos y enlaces</small></span><span className="admin-editor-section-count">{iconDraft.categories.length + iconDraft.processes.length} grupos</span></summary>
          <div className="admin-editor-section-body">
            {iconDraft.categories.map((categoryIcons, categoryIndex) => {
              const category = content.categories[categoryIndex];
              return <section className="identity-icon-category" key={`${category.target}-${categoryIndex}`}>
                <h4><ContentIcon value={categoryIcons.icon} fallback="folder" />{category.title}</h4>
                <IconAssignment label="Ícono de categoría" value={categoryIcons.icon} fallback="folder" onChange={(icon) => updateWalletCategoryIcon(categoryIndex, icon)} />
                {category.documents.map((document, documentIndex) => <IconAssignment key={`${document.title}-${documentIndex}`} label={`Documento · ${document.title}`} value={categoryIcons.documents[documentIndex]?.icon} fallback="document" onChange={(icon) => updateWalletDocumentIcon(categoryIndex, documentIndex, icon)} />)}
              </section>;
            })}
            <section className="identity-icon-category"><h4>Procesos destacados</h4>
              {content.processes.map((process, index) => <IconAssignment key={`${process.title}-${index}`} label={process.title || `Proceso ${index + 1}`} value={iconDraft.processes[index]?.icon} fallback="sparkles" onChange={(icon) => updateWalletProcessIcon(index, icon)} />)}
            </section>
            <section className="identity-icon-category"><h4>Enlaces de Wallet</h4>
              <IconAssignment label="Preguntas frecuentes" value={iconDraft.faqIcon} fallback="support" onChange={(icon) => setIconDraft((current) => ({ ...current, faqIcon: icon }))} />
              <IconAssignment label="Enviar una sugerencia" value={iconDraft.suggestionsIcon} fallback="sparkles" onChange={(icon) => setIconDraft((current) => ({ ...current, suggestionsIcon: icon }))} />
            </section>
          </div>
        </details>}
        {isPay && <details open className="admin-editor-section">
          <summary><span><strong>Íconos de Orbital Pay</strong><small>Casinos que se muestran en el directorio del equipo</small></span><span className="admin-editor-section-count">{payCasinos.length} casinos</span></summary>
          <div className="admin-editor-section-body">
            {payCasinos.map((casino, index) => <IconAssignment key={casino.id} label={casino.name} value={casino.icon || "building"} fallback="building" onChange={(icon) => updatePayCasinoIcon(index, icon)} />)}
            {!payCasinos.length && <p>Todavía no hay casinos configurados.</p>}
            <button className="editor-add-button" type="button" disabled={saving || !payCasinos.length} onClick={savePayIcons}>{saving ? "Guardando…" : "Guardar íconos de Pay"}</button>
          </div>
        </details>}
        {notice && <p className="pay-notice" role="status">{notice}</p>}
      </form>
    </section></main></div>;
}

function AdminPortalIdentityPage({ content, portalId }) {
  const [portal, setPortal] = useState(null);
  const [draft, setDraft] = useState({ backgroundColor: "#05050a", backgroundImage: "", logoUrl: "", icon: "folder" });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [logoError, setLogoError] = useState("");
  const [iconDraft, setIconDraft] = useState({ categories: [], links: [] });
  useEffect(() => {
    fetch(`/api/modulo?id=${encodeURIComponent(portalId)}`, { cache: "no-cache" }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo cargar el portal.");
      const portalContent = result.content || portalBaseContent(content, result);
      setPortal({ ...result, content: portalContent, links: result.links || [] });
      setDraft({ backgroundColor: result.brand?.backgroundColor || "#05050a", backgroundImage: result.brand?.backgroundImage || "", logoUrl: result.brand?.logoUrl || "", icon: result.brand?.icon || result.icon || "folder" });
      setIconDraft({
        categories: portalContent.categories.map((category, index) => ({ icon: categoryIcon(category, index), documents: category.documents.map((document) => ({ icon: portalIconOptions.some(([value]) => value === document.icon) ? document.icon : "document" })) })),
        links: (result.links || []).map((link) => ({ icon: portalIconOptions.some(([value]) => value === link.icon) ? link.icon : "link" })),
      });
    }).catch((error) => setNotice(error.message || "No se pudo cargar el portal."));
  }, [portalId]);
  const uploadLogo = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 2 * 1024 * 1024) { setLogoError("Elegí un archivo PNG o JPG de hasta 2 MB."); event.target.value = ""; return; }
    const reader = new FileReader();
    reader.onload = () => { setDraft((current) => ({ ...current, logoUrl: String(reader.result || "") })); setLogoError(""); };
    reader.readAsDataURL(file);
  };
  const save = async (event) => {
    event.preventDefault();
    if (!portal) return;
    setSaving(true); setNotice("");
    try {
      const next = {
        ...portal,
        brand: { ...portal.brand, ...draft },
        content: { ...portal.content, categories: portal.content.categories.map((category, index) => ({ ...category, icon: iconDraft.categories[index]?.icon || category.icon, documents: category.documents.map((document, documentIndex) => ({ ...document, icon: iconDraft.categories[index]?.documents[documentIndex]?.icon || document.icon })) })) },
        links: portal.links.map((link, index) => ({ ...link, icon: iconDraft.links[index]?.icon || link.icon || "link" })),
      };
      const response = await fetch(`/api/modulo?id=${encodeURIComponent(portalId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo guardar la identidad visual.");
      setPortal(result); setNotice(`Identidad visual de ${portal.name} guardada.`);
    } catch (error) { setNotice(error.message || "No se pudo guardar la identidad visual."); }
    finally { setSaving(false); }
  };
  const brandName = portal?.name || "Portal";
  const brandContent = { ...content, logoUrl: draft.logoUrl || content.logoUrl, backgroundColor: draft.backgroundColor, backgroundImage: draft.backgroundImage, headerSubtitle: `Identidad visual · ${brandName}` };
  return <div className="app" style={getBrandStyles(brandContent)}><Header content={brandContent} admin /><main className="admin-page"><NavigationLinks admin backHref="/admin/identidad-visual" /><section className="admin-form admin-content-form"><div className="admin-section-title"><div><h2>Identidad visual · {brandName}</h2><p>Personalizá el logo, el ícono y el fondo de este portal.</p></div></div><form className="visual-content-editor" onSubmit={save}><div className="admin-content-screen-head"><button type="button" onClick={() => { window.location.href = "/admin/identidad-visual"; }}>← Volver a identidades visuales</button></div><div className="admin-content-screen-title"><span>IDENTIDAD VISUAL · PORTAL</span><h3>{brandName}</h3><p>La identidad se aplica a todas las vistas de este portal.</p></div><div className="admin-editor-savebar"><span>Los cambios se guardarán solo para {brandName}.</span><button type="submit" disabled={saving || !portal}>{saving ? "Guardando…" : "Guardar identidad"}</button></div><details open className="admin-editor-section"><summary><span><strong>Logo, ícono y fondo</strong><small>Personalización propia del portal</small></span><span className="admin-editor-section-count">4 opciones</span></summary><div className="admin-editor-section-body"><fieldset className="identity-icon-pack"><legend>Pack de íconos del portal</legend><IconPackPicker value={draft.icon} onChange={(icon) => setDraft((current) => ({ ...current, icon }))} /></fieldset><label>URL del logo<input type="url" placeholder="Usar el logo de Wallet" value={draft.logoUrl.startsWith("data:") ? "" : draft.logoUrl} onChange={(event) => setDraft((current) => ({ ...current, logoUrl: event.target.value }))} /></label><label>Subir logo desde la PC<input type="file" accept="image/png,image/jpeg" onChange={uploadLogo} /><small className="editor-field-help">PNG o JPG · máximo 2 MB{draft.logoUrl.startsWith("data:") ? " · Logo cargado desde archivo." : ""}</small>{logoError && <small role="alert">{logoError}</small>}</label><label>Color de fondo<input type="color" value={draft.backgroundColor} onChange={(event) => setDraft((current) => ({ ...current, backgroundColor: event.target.value }))} /></label><label>URL de imagen de fondo<input type="url" placeholder="Opcional" value={draft.backgroundImage} onChange={(event) => setDraft((current) => ({ ...current, backgroundImage: event.target.value }))} /></label><button className="editor-reset-button" type="button" onClick={() => { setDraft({ backgroundColor: "#05050a", backgroundImage: "", logoUrl: "", icon: portal.icon || "folder" }); setLogoError(""); }}>Restaurar identidad predeterminada</button></div></details><details open className="admin-editor-section identity-managed-icons"><summary><span><strong>Íconos del contenido de {brandName}</strong><small>Secciones, documentos y accesos de este portal</small></span><span className="admin-editor-section-count">{iconDraft.categories.length + iconDraft.links.length} grupos</span></summary><div className="admin-editor-section-body">{portal?.content?.categories?.map((category, categoryIndex) => <section className="identity-icon-category" key={`${category.id}-${categoryIndex}`}><h4><ContentIcon value={iconDraft.categories[categoryIndex]?.icon} fallback="folder" />{category.title}</h4><IconAssignment label="Ícono de sección" value={iconDraft.categories[categoryIndex]?.icon} fallback="folder" onChange={(icon) => setIconDraft((current) => ({ ...current, categories: current.categories.map((item, index) => index === categoryIndex ? { ...item, icon } : item) }))} />{category.documents.map((document, documentIndex) => <IconAssignment key={`${document.id || document.title}-${documentIndex}`} label={`Documento · ${document.title}`} value={iconDraft.categories[categoryIndex]?.documents[documentIndex]?.icon} fallback="document" onChange={(icon) => setIconDraft((current) => ({ ...current, categories: current.categories.map((item, index) => index === categoryIndex ? { ...item, documents: item.documents.map((doc, docIndex) => docIndex === documentIndex ? { ...doc, icon } : doc) } : item) }))} />)}</section>)}{portal?.links?.length > 0 && <section className="identity-icon-category"><h4>Accesos</h4>{portal.links.map((link, index) => <IconAssignment key={link.id || link.name} label={link.name} value={iconDraft.links[index]?.icon} fallback="link" onChange={(icon) => setIconDraft((current) => ({ ...current, links: current.links.map((item, itemIndex) => itemIndex === index ? { ...item, icon } : item) }))} />)}</section>}{!portal?.content?.categories?.length && !portal?.links?.length && <p>Este portal todavía no tiene secciones ni accesos para personalizar.</p>}</div></details>{notice && <p className="pay-notice" role="status">{notice}</p>}</form></section></main></div>;
}

function AdminAccessRedirect({ target = "/" }) {
  useEffect(() => {
    window.location.href = target;
  }, [target]);

  return null;
}

function AppContent() {
  useEffect(() => installAdminMutationConfirmation(), []);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const [consultas, setConsultas] = useState(() => leerConsultas());
  const [comunicados, setComunicados] = useState(() => leerComunicados());
  const [content, setContent] = useState(() => combinarConfiguracion(configuracionInicial));
  const [configLoaded, setConfigLoaded] = useState(false);
  const ruta = currentPath.replace(/^\//, "");
  const categoriaActiva = documentosPorCategoria[ruta];
  const adminSection = ruta.startsWith("admin/") ? ruta.replace("admin/", "") : "";
  const adminContentRevision = `${content.payLogoUrl || ""}:${content.payBackgroundColor || ""}:${content.payBackgroundImage || ""}:${content.mainLogoUrl || ""}:` + content.categories.map((category) => (
    `${category.target}:${category.title}:${category.description}:${category.documents?.map((document) => `${document.title}:${document.content?.length || 0}`).join(",")}`
  )).join("|") + `:${content.faqContent?.length || 0}`;
  const usuarioSesion = leerSesionAdmin();
  const cambioPasswordPendiente = localStorage.getItem(ADMIN_MUST_CHANGE_PASSWORD_KEY) === "true";
  const emailPendiente = localStorage.getItem(ADMIN_MUST_SET_EMAIL_KEY) === "true";
  const totpPendiente = localStorage.getItem(ADMIN_MUST_SET_TOTP_KEY) === "true" && !localTotpExempt();

  useEffect(() => {
    const prefetchFromLink = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a[href]");
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;

      const destination = new URL(link.href, window.location.href);
      if (destination.origin === window.location.origin) prefetchRouteModule(destination.pathname);
    };

    const navigateFromLink = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a[href]");
      if (!link || link.hasAttribute("download") || link.hasAttribute("data-no-spa") || (link.target && link.target !== "_self")) return;

      const destination = new URL(link.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.pathname.startsWith("/api/")) return;
      if (destination.pathname.startsWith("/assets/") || /\.(?:avif|bmp|css|csv|docx?|gif|ico|jpe?g|js|json|m4a|mp3|mp4|pdf|png|svg|txt|webp|woff2?|xlsx?|zip)$/i.test(destination.pathname)) return;
      if (destination.hash || destination.search !== window.location.search) return;

      event.preventDefault();
      if (destination.pathname === window.location.pathname) {
        window.scrollTo(0, 0);
        window.dispatchEvent(new Event("orbital-route-change"));
        return;
      }

      window.history.replaceState({ ...window.history.state, orbitalScrollY: window.scrollY }, "", window.location.href);
      window.history.pushState({}, "", destination.href);
      setCurrentPath(destination.pathname);
      window.dispatchEvent(new Event("orbital-route-change"));
      window.scrollTo(0, 0);
    };

    const restoreFromHistory = () => {
      setCurrentPath(window.location.pathname);
      const scrollY = window.history.state?.orbitalScrollY || 0;
      window.requestAnimationFrame(() => window.scrollTo(0, scrollY));
    };

    const previousScrollRestoration = window.history.scrollRestoration;
    if (previousScrollRestoration !== undefined) window.history.scrollRestoration = "manual";
    document.addEventListener("pointerover", prefetchFromLink, { passive: true });
    document.addEventListener("focusin", prefetchFromLink);
    document.addEventListener("click", navigateFromLink);
    window.addEventListener("popstate", restoreFromHistory);

    return () => {
      document.removeEventListener("pointerover", prefetchFromLink);
      document.removeEventListener("focusin", prefetchFromLink);
      document.removeEventListener("click", navigateFromLink);
      window.removeEventListener("popstate", restoreFromHistory);
      if (previousScrollRestoration !== undefined) window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  useLayoutEffect(() => {
    const heading = document.querySelector("main h1, main h2");
    if (!heading) return;
    const previousTabIndex = heading.getAttribute("tabindex");
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    return () => {
      if (previousTabIndex === null) heading.removeAttribute("tabindex");
      else heading.setAttribute("tabindex", previousTabIndex);
    };
  }, [currentPath]);

  const refreshComunicados = async () => {
    const response = await fetch("/api/comunicados", { cache: "no-cache" });
    if (!response.ok) throw new Error("No se pudieron actualizar los comunicados.");
    const items = await response.json();
    if (Array.isArray(items)) {
      setComunicados(items);
      localStorage.setItem(COMUNICADOS_KEY, JSON.stringify(items));
    }
  };
  const comunicadosWallet = comunicados.filter((item) => item.project !== "pay");
  const comunicadosPay = comunicados.filter((item) => item.project === "pay");
  const guardarComunicadosProyecto = async (project, nuevos) => {
    const otros = comunicados.filter((item) => project === "pay" ? item.project !== "pay" : item.project === "pay");
    const merged = project === "pay" ? [...otros, ...nuevos] : [...nuevos, ...otros];
    try {
      await guardarComunicados(merged);
      setComunicados(merged);
    } catch (error) {
      window.alert(error.message || "No se pudieron guardar los comunicados compartidos.");
    }
  };
  useSharedPolling(() => refreshComunicados().catch(() => null));

  useEffect(() => {
    let configEtag = "";
    let disposed = false;
    let loadingConfig = false;
    const loadConfig = async () => {
      if (loadingConfig || disposed) return;
      loadingConfig = true;
      try {
        const response = await fetch("/api/config", {
          cache: "no-cache",
          headers: configEtag ? { "If-None-Match": configEtag } : {},
        });
        if (response.status === 304 || !response.ok) return;
        const config = await response.json();
        configEtag = response.headers.get("ETag") || "";
        if (!disposed) setContent(combinarConfiguracion(config));
      } catch {
        // Keep the last loaded content when the server is temporarily unavailable.
      } finally {
        loadingConfig = false;
        if (!disposed) setConfigLoaded(true);
      }
    };

    loadConfig();
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadConfig();
    }, 10000);
    window.addEventListener("focus", loadConfig);

    refreshComunicados().catch(() => null);

    return () => {
      disposed = true;
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", loadConfig);
    };
  }, []);

  useEffect(() => {
    const activityEvents = ["click", "keydown", "mousemove", "scroll", "touchstart"];
    const handleActivity = () => marcarActividadSesion();
    const checkSession = () => {
      const hadSession = Boolean(localStorage.getItem(ADMIN_SESSION_KEY));
      const activeSession = leerSesionAdmin();
      if (hadSession && !activeSession) {
        window.location.reload();
      }
    };

    activityEvents.forEach((eventName) => window.addEventListener(eventName, handleActivity));
    const sessionTimer = window.setInterval(checkSession, 30 * 1000);

    return () => {
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, handleActivity));
      window.clearInterval(sessionTimer);
    };
  }, []);

  const registrarYActualizar = (titulo) => {
    setConsultas(registrarConsulta(titulo));
  };

  const guardarYActualizarContenido = async (nuevoContenido) => {
    const response = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nuevoContenido),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "No se pudo guardar la configuración compartida.");
    setContent(nuevoContenido);
  };

  if (ruta === "cambiar-password") {
    if (!usuarioSesion || !cambioPasswordPendiente) {
      return <AdminAccessRedirect />;
    }
    return <PasswordChangePage content={content} username={usuarioSesion} />;
  }

  if (usuarioSesion && cambioPasswordPendiente) return <AdminAccessRedirect target="/cambiar-password" />;
  if (usuarioSesion && emailPendiente && ruta !== "configurar-correo") return <AdminAccessRedirect target="/configurar-correo" />;
  if (usuarioSesion && !emailPendiente && totpPendiente && ruta !== "cuenta/seguridad") return <AdminAccessRedirect target="/cuenta/seguridad" />;

  if (ruta === "configurar-correo") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/" />;
    return <SetAccountEmailPage content={content} username={usuarioSesion} />;
  }

  if (ruta === "cuenta/seguridad") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/" />;
    return <AccountSecurityPage content={content} username={usuarioSesion} />;
  }

  // The initial configuration contains fallback categories and empty documents.
  // Do not route against those defaults: deep links can briefly look missing,
  // and empty categories can expose their empty-state message before the API
  // has supplied the real content.
  if (!configLoaded) {
    return <div className="app" style={getBrandStyles(content)} />;
  }

  if (ruta.startsWith("admin/documento/")) {
    if (!usuarioSesion) {
      return <AdminAccessRedirect target="/admin" />;
    }
    if (leerRolSesionAdmin() !== ADMIN_ROLE) {
      return <AdminAccessRedirect />;
    }
    const [, , categoryTarget, documentSlug] = ruta.split("/");
    const category = content.categories.find((item) => item.target === categoryTarget);
    const document = category?.documents.find((item) => slugifyDocumentTitle(item.title) === documentSlug);
    if (category && document) {
      return (
        <Suspense fallback={<div className="app" style={getBrandStyles(content)} />}>
          {document.originalHtmlUrl ? <AdminHtmlDocumentEditorPage
            document={document}
            category={category}
            content={content}
            getBrandStyles={getBrandStyles}
            getDocumentRoute={getDocumentRoute}
            Header={Header}
            NavigationLinks={NavigationLinks}
            slugifyDocumentTitle={slugifyDocumentTitle}
            onSaveContent={guardarYActualizarContenido}
          /> : <AdminDocumentEditorPage
            document={document}
            category={category}
            content={content}
            getBrandStyles={getBrandStyles}
            getDocumentRoute={getDocumentRoute}
            Header={Header}
            NavigationLinks={NavigationLinks}
            slugifyDocumentTitle={slugifyDocumentTitle}
          />}
        </Suspense>
      );
    }
    return <AdminAccessRedirect target="/admin/contenido" />;
  }

  if (ruta === "admin/studio") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <Suspense fallback={<div className="app" style={getBrandStyles(content)} />}><AdminStudioPage content={content} getBrandStyles={getBrandStyles} Header={Header} onPublishedContent={setContent} /></Suspense>;
  }

  if (ruta === "admin/usuarios") {
    if (leerSesionAdmin() && leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <AdminPage key={`${adminContentRevision}:password`} adminSection="password" comunicados={comunicadosWallet} content={content} onSave={(items) => guardarComunicadosProyecto("wallet", items)} onSaveContent={guardarYActualizarContenido} />;
  }

  if (ruta === "admin/password") return <AdminAccessRedirect target="/admin/usuarios" />;

  if (ruta === "admin") {
    if (!leerSesionAdmin()) return <AdminPage key={`${adminContentRevision}:admin`} adminSection="" comunicados={comunicadosWallet} content={content} onSave={(items) => guardarComunicadosProyecto("wallet", items)} onSaveContent={guardarYActualizarContenido} />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <AdminModulePicker content={content} />;
  }

  if (ruta.startsWith("portal/") || ruta.startsWith("admin/portal/")) {
    if (!usuarioSesion) return <AdminAccessRedirect target="/" />;
    const portalId = decodeURIComponent(ruta.startsWith("portal/") ? ruta.slice("portal/".length) : ruta.slice("admin/portal/".length));
    if (leerRolSesionAdmin() !== ADMIN_ROLE && !proyectosUsuario().includes(portalId)) return <AdminAccessRedirect target="/modulos" />;
    return <CustomPortalPage key={portalId} content={content} portalId={portalId} />;
  }

  if (ruta === "admin/wallet") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <AdminPage key={`${adminContentRevision}:wallet`} adminSection="" comunicados={comunicadosWallet} content={content} onSave={(items) => guardarComunicadosProyecto("wallet", items)} onSaveContent={guardarYActualizarContenido} />;
  }

  if (ruta === "admin/wallet/llamadas") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <WalletCallAudiosPage isAdmin content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }
  if (ruta === "wallet/llamadas") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/" />;
    const isAdmin = leerRolSesionAdmin() === ADMIN_ROLE;
    if (!isAdmin && (leerRolSesionAdmin() !== AGENT_ROLE || !proyectosUsuario().includes("wallet"))) return <AdminAccessRedirect target="/modulos" />;
    return <WalletCallAudiosPage isAdmin={isAdmin} content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta === "admin/simulador-orbital-wallet-app") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <OrbitalWalletSimulatorPage key="admin-simulator" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin />;
  }

  if (["nuevo", "historial", "password", "contenido", "portales"].includes(adminSection)) {
    if (leerSesionAdmin() && leerRolSesionAdmin() !== ADMIN_ROLE) {
      return <AdminAccessRedirect />;
    }
    return <AdminPage key={`${adminContentRevision}:${adminSection}`} adminSection={adminSection} comunicados={comunicadosWallet} content={content} onSave={(items) => guardarComunicadosProyecto("wallet", items)} onSaveContent={guardarYActualizarContenido} />;
  }

  if (["admin/pay/comunicados", "admin/pay/comunicados/nuevo", "admin/pay/comunicados/historial"].includes(ruta)) {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    const section = ruta.endsWith("/nuevo") ? "nuevo" : ruta.endsWith("/historial") ? "historial" : "comunicados";
    return <AdminPage key={`${adminContentRevision}:pay-comms:${section}`} adminSection={section} project="pay" comunicados={comunicadosPay} content={content} onSave={(items) => guardarComunicadosProyecto("pay", items)} onSaveContent={guardarYActualizarContenido} />;
  }

  if (ruta === "admin/pay/registros") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayCaseRecordsPage key="admin-records-active" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin currentUsername={usuarioSesion} />;
  }

  if (ruta === "admin/pay/registros-eliminados") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayCaseRecordsPage key="admin-records-deleted" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin deletedArchive currentUsername={usuarioSesion} />;
  }

  if (ruta === "admin/pay/solicitudes-revisadas") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayCaseChangeHistoryPage key="admin-reviewed-requests" content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta === "admin/pay/casos") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayCasesPage key="admin-cases" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin />;
  }

  if (ruta === "admin/pay/incidentes") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayIncidentsPage key="admin-pay-incidents" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin />;
  }

  if (ruta === "admin/pay/reportes") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayReportsPage key="admin-reports" content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta === "admin/pay/guia/nueva") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayGuidePage key="admin-new-guide" guideId="" edit create isAdmin content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta.startsWith("admin/pay/guia/")) {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    const [, , , guideId, action] = ruta.split("/");
    return <PayGuidePage key={`${guideId}:${action || "read"}`} guideId={decodeURIComponent(guideId || "")} edit={action === "editar"} isAdmin content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta === "admin/identidad-visual") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    if (!configLoaded) return <div className="app" style={getBrandStyles(content)} />;
    return <AdminPayIdentityPage key="identity-wallet" content={content} onSaveContent={guardarYActualizarContenido} project="wallet" />;
  }

  if (ruta === "admin/identidad-visual/principal") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    if (!configLoaded) return <div className="app" style={getBrandStyles(content)} />;
    return <AdminPayIdentityPage key="identity-main" content={content} onSaveContent={guardarYActualizarContenido} project="main" />;
  }

  if (ruta === "admin/identidad-visual/pay") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    if (!configLoaded) return <div className="app" style={getBrandStyles(content)} />;
    return <AdminPayIdentityPage key="identity-pay" content={content} onSaveContent={guardarYActualizarContenido} />;
  }

  if (ruta.startsWith("admin/identidad-visual/portal/")) {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    const portalId = decodeURIComponent(ruta.slice("admin/identidad-visual/portal/".length));
    return <AdminPortalIdentityPage key={portalId} content={content} portalId={portalId} />;
  }

  if (ruta === "admin/pay") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <OrbitalPayPage key="admin-pay" content={content} comunicados={comunicadosPay} />;
  }

  if (ruta === "admin/pay/opciones") {
    if (!usuarioSesion) return <AdminAccessRedirect target="/admin" />;
    if (leerRolSesionAdmin() !== ADMIN_ROLE) return <AdminAccessRedirect />;
    return <PayOptionsPage key="admin-pay-options" content={content} getBrandStyles={getBrandStyles} Header={Header} PortalIcon={PortalIcon} />;
  }

  if (!leerSesionAdmin()) {
    return (
      <div className="app" style={getBrandStyles(content)}>
        <Header content={content} />
        <main className="access-page">
          <PublicLoginSection redirectTo={window.location.pathname || "/"} />
        </main>
      </div>
    );
  }

  if (leerRolSesionAdmin() !== ADMIN_ROLE && ruta !== "modulos" && ruta !== "cuenta/seguridad") {
    const allowedProjects = proyectosUsuario();
    const isPayRoute = ruta === "orbital-pay" || ruta.startsWith("orbital-pay/");
    if (isPayRoute && !allowedProjects.includes("pay")) return <AdminAccessRedirect target="/modulos" />;
    if (!isPayRoute && !allowedProjects.includes("wallet")) return <AdminAccessRedirect target="/modulos" />;
  }

  if (ruta === "modulos") return <ModulePicker key="module-picker" content={content} />;
  if (ruta === "simulador-orbital-wallet-app") return <OrbitalWalletSimulatorPage key="wallet-simulator" content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  if (ruta === "orbital-pay") return <OrbitalPayPage key="user-pay" content={content} comunicados={comunicadosPay} />;
  if (ruta === "orbital-pay/comunicados") return <CommunicationsPage key="pay-comms-current" comunicados={comunicadosPay} content={content} project="pay" />;
  if (ruta === "orbital-pay/comunicados/anteriores") return <CommunicationsPage key="pay-comms-previous" comunicados={comunicadosPay} content={content} previousOnly project="pay" />;
  if (ruta === "orbital-pay/casos") return <PayCasesPage key="user-cases" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin={false} />;
  if (ruta === "orbital-pay/registros") return <PayCaseRecordsPage key="user-records" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin={false} currentUsername={usuarioSesion} />;
  if (ruta === "orbital-pay/incidentes") return <PayIncidentsPage key="user-pay-incidents" content={content} getBrandStyles={getBrandStyles} Header={Header} isAdmin={false} />;
  if (ruta.startsWith("orbital-pay/guia/")) {
    const [, , guideId, action] = ruta.split("/");
    if (action === "editar") return <AdminAccessRedirect target="/orbital-pay" />;
    return <PayGuidePage key={`user:${guideId}`} guideId={decodeURIComponent(guideId || "")} edit={false} isAdmin={false} content={content} getBrandStyles={getBrandStyles} Header={Header} />;
  }

  if (ruta === "documentos/preguntas-frecuentes") {
    return <DocumentPage key="document-faq" document={{ icon: "❓", title: content.faqLinkTitle, content: content.faqContent, url: content.faqUrl }} category={{ title: content.faqTitle }} content={content} />;
  }

  if (ruta.startsWith("documentos/")) {
    const [, categoryTarget, documentSlug] = ruta.split("/");
    const category = content.categories.find((item) => item.target === categoryTarget);
    const document = category?.documents.find((item) => slugifyDocumentTitle(item.title) === documentSlug);
    if (category && document) {
      return <DocumentPage key={ruta} document={document} category={category} content={content} />;
    }
  }

  if (ruta === "comunicados") {
    return <CommunicationsPage key="wallet-comms-current" comunicados={comunicadosWallet} content={content} />;
  }

  if (ruta === "comunicados/anteriores") {
    return <CommunicationsPage key="wallet-comms-previous" comunicados={comunicadosWallet} content={content} previousOnly />;
  }

  const categoryContent = content.categories.find((categoria) => categoria.target === ruta);

  if (categoryContent) {
    const category = {
      ...(categoriaActiva || { icon: categoryContent.icon, title: categoryContent.title, description: categoryContent.description, documents: [] }),
      title: categoryContent.title,
      description: categoryContent.description,
      documents: categoryContent.documents || [],
    };
    return <CategoryPage key={ruta} category={category} categoryContent={categoryContent} content={content} onConsultation={registrarYActualizar} />;
  }

  if (ruta) {
    return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main className="access-page">
        <section className="section-heading" role="status">
          <h2>No encontramos esta página</h2>
          <p>La dirección puede haber cambiado o no estar disponible para tu usuario.</p>
          <a className="category-link" href="/modulos">Volver al selector de módulos →</a>
        </section>
      </main>
        <Footer content={content} />
      </div>
    );
  }

  const procesosOrdenados = [...content.processes].sort(
    (a, b) => (consultas[b.title] || 0) - (consultas[a.title] || 0),
  );

  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main>
        <nav className="pay-nav wallet-module-nav"><a className="module-switch-link" href="/modulos"><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>Volver al selector de módulos</span></a><span>ORBITAL WALLET / PORTALES</span></nav>
        <a className="wallet-audio-entry" href="/wallet/llamadas"><span><PortalIcon name="headphones" /></span><div><strong>Grabaciones de llamadas</strong><small>Guardar audios WAV y datos de clientes</small></div><b>→</b></a>
        <PortalDirectory project="wallet" />
        <section className="frequent faq-section">
          <div className="section-heading">
            <h2>{content.communicationsTitle}</h2>
            <p>{content.communicationsDescription}</p>
          </div>

          <div className="communications-list">
            {comunicadosWallet[0] ? <CommunicationCard comunicado={comunicadosWallet[0]} /> : <div className="empty-section"><span>📢</span><p>No hay comunicados disponibles.</p></div>}
            <a className="category-link communication-action" href="/comunicados/anteriores">
              Ver comunicados anteriores →
            </a>
          </div>
        </section>

        <section className="intro">
          <h2>{content.introTitle}</h2>
          <p>{content.introDescription}</p>
        </section>

        <a className="orbital-simulator-entry" href="/simulador-orbital-wallet-app">
          <span className="orbital-simulator-entry-icon">▣</span><span><small>EXPLORÁ LA APLICACIÓN</small><strong>Simulador Orbital Wallet App</strong><em>Vista interactiva de referencia para iOS y Android</em></span><b>↗</b>
        </a>

        {content.categories.length > 0 && <section className="categories">
          {content.categories.map((categoria) => (
            <article className="category-card" key={categoria.title}>
              <div className="category-icon">
                {categoria.logo ? <img src={categoria.logo} alt="" /> : <ContentIcon value={categoria.icon} fallback="folder" />}
              </div>
              <h3>{categoria.title}</h3>
              <p>{categoria.description}</p>
              {categoria.content && <div className="category-extra-content">{categoria.content}</div>}
              <a className="category-link process-action" href={`/${categoria.target}`}><span>Ver procesos</span><b aria-hidden="true">→</b></a>
            </article>
          ))}
        </section>}

        {content.processes.length > 0 && <section className="frequent">
          <div className="section-heading">
            <h2>{content.popularTitle}</h2>
            <p>{content.popularDescription}</p>
          </div>

          <div className="process-grid">
            {procesosOrdenados.map((proceso) => {
              const matchingDocument = findDocumentForProcess(content, proceso);
              return (
                <a
                  className="process-button"
                  key={proceso.title}
                  href={matchingDocument ? getDocumentRoute(matchingDocument.category, matchingDocument.document) : proceso.url}
                  target={matchingDocument ? undefined : "_blank"}
                  rel={matchingDocument ? undefined : "noopener noreferrer"}
                  onClick={() => registrarYActualizar(proceso.title)}
                >
                  <span className="process-button-icon" aria-hidden="true"><ContentIcon value={proceso.icon} fallback="sparkles" /></span>
                  <div>
                    <strong>{proceso.title}</strong>
                    <small>{proceso.category}</small>
                  </div>
                  <span>↗</span>
                </a>
              );
            })}
          </div>
        </section>}

        {content.faqLinkTitle && <section className="frequent faq-section">
          <div className="section-heading">
            <h2>{content.faqTitle}</h2>
            <p>{content.faqDescription}</p>
          </div>

          <div className="document-list">
            <a
              className="document-link"
              href="/documentos/preguntas-frecuentes"
            >
              <span><ContentIcon value={content.faqIcon} fallback="support" /></span>
              <div>
                <strong>{content.faqLinkTitle}</strong>
                <small>{content.faqLinkText}</small>
              </div>
            </a>
          </div>
        </section>}

        {content.suggestionsLinkTitle && content.suggestionsUrl && <section className="frequent faq-section">
          <div className="section-heading">
            <h2>{content.suggestionsTitle}</h2>
            <p>{content.suggestionsDescription}</p>
          </div>

          <div className="document-list">
            <a
              className="document-link suggestion-link"
              href={content.suggestionsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span><ContentIcon value={content.suggestionsIcon} fallback="sparkles" /></span>
              <div>
                <strong>{content.suggestionsLinkTitle}</strong>
                <small>{content.suggestionsLinkText}</small>
              </div>
            </a>
          </div>
        </section>}

      </main>
      <Footer content={content} />
    </div>
  );
}

function App() {
  const [routeRevision, setRouteRevision] = useState(0);

  useEffect(() => {
    const refreshRoute = () => setRouteRevision((revision) => revision + 1);
    window.addEventListener("orbital-route-change", refreshRoute);
    window.addEventListener("popstate", refreshRoute);
    return () => {
      window.removeEventListener("orbital-route-change", refreshRoute);
      window.removeEventListener("popstate", refreshRoute);
    };
  }, []);

  return <Suspense fallback={<div className="app" role="status" aria-label="Cargando módulo" />}><AppContent key={routeRevision} /></Suspense>;
}

export default App;

const PERIODS = ["1h", "12h", "1 día", "3 días", "1 semana", "Personalizado"];

const SUMMARY_METRICS = [
  { label: "Conversaciones", hint: "Conversaciones del periodo" },
  { label: "Recibidos", hint: "Mensajes del cliente" },
  { label: "Enviados", hint: "Mensajes de agentes" },
  { label: "Primera respuesta", hint: "Promedio del periodo" },
  { label: "Resoluciones", hint: "Conversaciones cerradas" },
  { label: "En espera", hint: "Esperando atención" },
];

const REPORT_SECTIONS = [
  { title: "Embudo operativo", description: "Creadas, atención inicial y resoluciones del periodo", fields: ["Creadas", "Asignadas", "Con respuesta", "Resueltas"] },
  { title: "Estado de conversaciones", description: "Distribución actual por estado operativo", fields: ["Abiertas", "Asignadas", "En espera", "Cerradas"] },
  { title: "Carga pendiente", description: "Lectura rápida de cola y avance operativo", fields: ["Activas", "Esperando", "Pendiente neto", "Resueltas"] },
  { title: "Tipo de mensajes", description: "Distribución de mensajes en el periodo", fields: ["Mensajes del cliente", "Mensajes de agentes", "Mensajes automáticos"] },
  { title: "Conversaciones por canal", description: "Canales con mayor carga operativa", fields: ["Canal", "Conversaciones", "Mensajes"] },
];

function EmptyReportSection({ title, description, fields }) {
  return (
    <section className="chat-report-schema-panel">
      <header className="chat-report-schema-panel-head">
        <div><h2>{title}</h2><p>{description}</p></div>
        <span className="chat-report-schema-badge">ESQUEMA</span>
      </header>
      <div className="chat-report-schema-fields" aria-label={`Campos de ${title}`}>
        {fields.map((field) => <span key={field}>{field}</span>)}
      </div>
      <p className="chat-report-schema-empty">Los datos aparecerán al conectar la fuente de Orbital Chat.</p>
    </section>
  );
}

export default function ChatReportsSchemaPage({ content, getBrandStyles, Header }) {
  return (
    <div className="app pay-app chat-report-schema" style={getBrandStyles(content)}>
      <Header content={{ ...content, headerSubtitle: "Esquema de reportes · Orbital Chat" }} />
      <main className="pay-dashboard chat-report-schema-main">
        <nav className="pay-nav">
          <a className="module-switch-link" href="/admin">Volver al selector de módulos</a>
          <span>ORBITAL SOLUTIONS / ORBITAL CHAT</span>
        </nav>

        <div className="pay-heading chat-report-schema-heading">
          <div><span className="pay-kicker">REPORTES OPERATIVOS</span><h1>Conversaciones</h1><p>Seguimiento de atención, conversación y productividad de agentes.</p></div>
          <a className="chat-report-schema-source-link" href="https://backoffice.orbitalchat.dev/reports/conversations" target="_blank" rel="noreferrer">Abrir reporte de Orbital Chat ↗</a>
        </div>

        <aside className="chat-report-schema-notice" role="note">
          <strong>Esquema visual</strong>
          <span>Esta vista replica la estructura del reporte. Las métricas y exportaciones se habilitan al conectar los datos de Orbital Chat.</span>
        </aside>

        <section className="chat-report-schema-filter-panel" aria-labelledby="chat-report-schema-filters">
          <header className="chat-report-schema-panel-head">
            <div><h2 id="chat-report-schema-filters">Filtros del reporte</h2><p>Se aplican a todas las métricas, gráficos y tablas.</p></div>
          </header>
          <div className="chat-report-schema-periods" aria-label="Periodo del reporte">
            {PERIODS.map((period) => <button type="button" key={period} disabled>{period}</button>)}
          </div>
          <div className="chat-report-schema-filter-grid">
            <label>Canal / bandeja<select disabled defaultValue="all"><option value="all">Todos los canales</option></select></label>
            <label>Agente asignado<select disabled defaultValue="all"><option value="all">Todos los agentes</option></select></label>
            <label>Estado del ticket<select disabled defaultValue="all"><option value="all">Todos los estados</option><option>Abiertas</option><option>Asignadas</option><option>En espera</option><option>Cerradas</option></select></label>
            <label>Primera respuesta<select disabled defaultValue="all"><option value="all">Cualquier tiempo</option></select></label>
          </div>
          <div className="chat-report-schema-custom-range"><label>Desde<input type="date" disabled /></label><label>Hasta<input type="date" disabled /></label></div>
        </section>

        <section className="chat-report-schema-downloads" aria-label="Descargas del reporte">
          <div><strong>Descargas</strong><span>Datos y gráficos del periodo filtrado</span><small>El PDF conserva los principales gráficos del reporte.</small></div>
          <div className="chat-report-schema-download-buttons">
            <button type="button" disabled>CSV</button><button type="button" disabled>Excel</button><button type="button" disabled>PDF con gráficos</button>
          </div>
        </section>

        <section className="chat-report-schema-summary" aria-label="Indicadores de conversaciones">
          {SUMMARY_METRICS.map((metric) => <article className="chat-report-schema-metric" key={metric.label}><span>{metric.label}</span><strong>—</strong><small>{metric.hint}</small></article>)}
        </section>

        <section className="chat-report-schema-time-metrics" aria-label="Tiempos operativos">
          <article className="chat-report-schema-metric"><span>Primera respuesta</span><strong>—</strong><small>Promedio hasta primera atención</small></article>
          <article className="chat-report-schema-metric"><span>Resolución</span><strong>—</strong><small>Promedio de conversaciones cerradas</small></article>
        </section>

        <div className="chat-report-schema-grid">
          {REPORT_SECTIONS.map((section) => <EmptyReportSection key={section.title} {...section} />)}
        </div>
        <div className="chat-report-schema-grid chat-report-schema-details">
          <EmptyReportSection title="Detalle por canal" description="Conversaciones y mensajes por canal" fields={["Canal", "Conversaciones", "Mensajes", "Activas", "Cerradas"]} />
          <EmptyReportSection title="Detalle por equipo" description="Conversaciones y mensajes por equipo" fields={["Equipo", "Conversaciones", "Mensajes", "Activas", "Cerradas"]} />
        </div>
      </main>
    </div>
  );
}

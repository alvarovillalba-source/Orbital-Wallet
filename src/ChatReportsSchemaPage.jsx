import { useMemo, useRef, useState } from "react";
import { analyzeChatDatasets, parseChatReportFiles } from "./chatReportsImport.js";

const SUMMARY_METRICS = [
  { label: "Conversaciones", key: "conversations", hint: "IDs únicos, o filas cuando no hay ID" },
  { label: "Recibidos", key: "incoming", hint: "Mensajes del cliente detectados" },
  { label: "Enviados", key: "outgoing", hint: "Mensajes de agentes detectados" },
  { label: "Primera respuesta", key: "firstResponse", hint: "Promedio según el campo importado" },
  { label: "Resoluciones", key: "resolved", hint: "Estados cerrados o resueltos" },
  { label: "En espera", key: "waiting", hint: "Estados pendientes o en espera" },
];

const MESSAGE_AND_STATUS_METRICS = [
  { label: "Recibidos", key: "incoming", field: "incoming" },
  { label: "Enviados", key: "outgoing", field: "outgoing" },
  { label: "Automáticos", key: "automated", field: "automated" },
  { label: "Resoluciones", key: "resolved", field: "status" },
  { label: "En espera", key: "waiting", field: "status" },
  { label: "Activas", key: "active", field: "status" },
];

const REPORT_SECTIONS = [
  { title: "Estado de conversaciones", key: "status", description: "Distribución calculada desde los estados importados" },
  { title: "Conversaciones por canal", key: "channel", description: "Volumen de filas por canal o bandeja" },
  { title: "Carga por agente o equipo", key: "agent", description: "Volumen de filas por agente o equipo" },
];

function formatMetric(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Sin campo";
  return new Intl.NumberFormat("es-PY", { maximumFractionDigits: 1 }).format(value);
}

function formatDuration(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Sin campo";
  const seconds = Math.round(value);
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}

function quoteCsv(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function EmptyReportSection({ title, description, rows }) {
  return (
    <section className="chat-report-schema-panel">
      <header className="chat-report-schema-panel-head"><div><h2>{title}</h2><p>{description}</p></div></header>
      {rows.length ? <div className="chat-report-schema-breakdown">{rows.slice(0, 12).map(({ label, count }) => <div key={label}><span>{label}</span><strong>{formatMetric(count)}</strong></div>)}</div> : <p className="chat-report-schema-empty">Importá datos con este campo para calcular la distribución.</p>}
    </section>
  );
}

export default function ChatReportsSchemaPage({ content, getBrandStyles, Header }) {
  const inputRef = useRef(null);
  const [datasets, setDatasets] = useState([]);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const analysis = useMemo(() => datasets.length ? analyzeChatDatasets(datasets) : null, [datasets]);

  const importFiles = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) return;
    setImporting(true);
    setNotice("");
    setError("");
    try {
      const result = await parseChatReportFiles(files);
      if (result.datasets.length) {
        setDatasets((current) => [...current, ...result.datasets]);
        const rowCount = result.datasets.reduce((sum, file) => sum + file.sheets.reduce((sheetSum, sheet) => sheetSum + sheet.rows.length, 0), 0);
        setNotice(`Análisis completado: ${result.datasets.length} archivo(s), ${formatMetric(rowCount)} filas procesadas.`);
      }
      if (result.errors.length) setError(result.errors.join(" "));
      if (!result.datasets.length && !result.errors.length) setError("No se encontraron archivos compatibles.");
    } catch (importError) {
      setError(importError.message || "No se pudieron analizar los archivos.");
    } finally {
      setImporting(false);
    }
  };

  const exportCsv = () => {
    if (!analysis) return;
    const headers = analysis.headers;
    const rows = [headers, ...analysis.rows.map((row) => headers.map((header) => row[header] ?? ""))];
    downloadBlob(new Blob([`\uFEFF${rows.map((row) => row.map(quoteCsv).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" }), "orbital-chat-datos-analizados.csv");
  };

  const exportExcel = async () => {
    if (!analysis) return;
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Orbital Solutions";
    const summary = workbook.addWorksheet("Resumen del análisis");
    summary.addRows([
      ["Indicador", "Resultado"],
      ["Archivos analizados", analysis.overview.files],
      ["Filas analizadas", analysis.overview.rows],
      ["Columnas detectadas", analysis.overview.columns],
      ["Celdas vacías", analysis.overview.missingCells],
      ["Filas duplicadas", analysis.overview.duplicateRows],
      ...SUMMARY_METRICS.map((metric) => [metric.label, analysis.metrics[metric.key] ?? "Sin campo reconocido"]),
      ["Mensajes automáticos", analysis.metrics.automated ?? "Sin campo reconocido"],
      ["Conversaciones activas", analysis.metrics.active ?? "Sin estado reconocido"],
      ["Resolución promedio (segundos)", analysis.metrics.resolution ?? "Sin campo reconocido"],
      ["Rango de fechas", analysis.dateRange ? `${analysis.dateRange.from.toISOString()} — ${analysis.dateRange.to.toISOString()}` : "Sin fecha reconocida"],
    ]);
    summary.getRow(1).font = { bold: true };
    const columns = workbook.addWorksheet("Columnas");
    columns.addRow(["Columna", "Tipo", "Con dato", "Vacías", "Valores distintos", "Promedio numérico", "Valores frecuentes"]);
    analysis.profiles.forEach((profile) => columns.addRow([profile.header, profile.type, profile.filled, profile.empty, profile.distinct, profile.numericAverage ?? "", profile.mostCommon.join("; ")]));
    columns.getRow(1).font = { bold: true };
    const imported = workbook.addWorksheet("Datos importados");
    imported.addRow(["Archivo", "Hoja", ...analysis.headers]);
    analysis.rows.forEach((row) => imported.addRow([row.__archivo, row.__hoja, ...analysis.headers.map((header) => row[header] ?? "")]));
    imported.getRow(1).font = { bold: true };
    imported.views = [{ state: "frozen", ySplit: 1 }];
    const buffer = await workbook.xlsx.writeBuffer();
    downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "orbital-chat-analisis.xlsx");
  };

  return (
    <div className="app pay-app chat-report-schema" style={getBrandStyles(content)}>
      <Header content={{ ...content, headerSubtitle: "Esquema de reportes · Orbital Chat" }} />
      <main className="pay-dashboard chat-report-schema-main">
        <nav className="pay-nav"><a className="module-switch-link" href="/admin">Volver al selector de módulos</a><span>ORBITAL SOLUTIONS / ORBITAL CHAT</span></nav>

        <div className="pay-heading chat-report-schema-heading">
          <div><span className="pay-kicker">REPORTES OPERATIVOS</span><h1>Conversaciones</h1><p>Importá reportes para analizarlos y exportá los resultados procesados.</p></div>
          <a className="chat-report-schema-source-link" href="https://backoffice.orbitalchat.dev/reports/conversations" target="_blank" rel="noreferrer">Abrir reporte de Orbital Chat ↗</a>
        </div>

        <aside className="chat-report-schema-notice" role="note">
          <strong>Análisis local de archivos</strong>
          <span>Se procesan todas las filas y hojas compatibles del archivo en tu navegador. Los archivos no se suben al servidor ni se guardan al cerrar esta página. Formatos admitidos: CSV, XLS, XLSX y JSON estructurado, hasta 20 MB por archivo.</span>
        </aside>

        <section className="chat-report-schema-import-panel" aria-label="Importar datos de reportes">
          <div><strong>Importar archivos</strong><span>Se agregan al conjunto actual y se vuelven a analizar en conjunto.</span></div>
          <input ref={inputRef} className="chat-report-schema-file-input" type="file" accept=".csv,.tsv,.xls,.xlsx,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple onChange={importFiles} />
          <button type="button" className="chat-report-schema-primary-button" onClick={() => inputRef.current?.click()} disabled={importing}>{importing ? "Analizando…" : "Importar y analizar"}</button>
          {datasets.length > 0 && <button type="button" className="chat-report-schema-secondary-button" onClick={() => { setDatasets([]); setNotice("Se vació el análisis actual."); setError(""); }}>Limpiar análisis</button>}
          {notice && <p className="chat-report-schema-feedback" role="status">{notice}</p>}
          {error && <p className="chat-report-schema-feedback chat-report-schema-error" role="alert">{error}</p>}
        </section>

        <section className="chat-report-schema-downloads" aria-label="Exportar el análisis">
          <div><strong>Exportar análisis</strong><span>{analysis ? `${analysis.overview.rows} filas analizadas` : "Primero importá archivos para habilitar la exportación"}</span><small>Excel incluye resumen, perfil de columnas y todos los datos importados. PDF abre la vista de impresión.</small></div>
          <div className="chat-report-schema-download-buttons">
            <button type="button" onClick={exportCsv} disabled={!analysis}>CSV</button>
            <button type="button" onClick={() => exportExcel().catch((exportError) => setError(exportError.message || "No se pudo crear el Excel."))} disabled={!analysis}>Excel</button>
            <button type="button" onClick={() => window.print()} disabled={!analysis}>PDF / Imprimir</button>
          </div>
        </section>

        {!analysis ? <section className="chat-report-schema-empty-state"><strong>Todavía no hay datos para analizar</strong><span>Importá uno o más archivos y acá aparecerán el resumen, la calidad de los datos y las distribuciones detectadas.</span></section> : <>
          <section className="chat-report-schema-summary" aria-label="Calidad y volumen de datos">
            {[
              ["Archivos", analysis.overview.files, "Incluye cada importación aceptada"],
              ["Filas analizadas", analysis.overview.rows, "Todos los registros de los archivos"],
              ["Columnas", analysis.overview.columns, "Campos únicos detectados"],
              ["Celdas vacías", analysis.overview.missingCells, "Valores ausentes en las filas"],
              ["Duplicados", analysis.overview.duplicateRows, "Filas idénticas detectadas"],
              ["Conversaciones", analysis.metrics.conversations, analysis.fields.id ? `Identificadas por ${analysis.fields.id}` : "Contadas por fila, sin ID reconocido"],
            ].map(([label, value, hint]) => <article className="chat-report-schema-metric" key={label}><span>{label}</span><strong>{formatMetric(value)}</strong><small>{hint}</small></article>)}
          </section>

          <section className="chat-report-schema-summary" aria-label="Mensajes y estado de conversaciones importados">
            {MESSAGE_AND_STATUS_METRICS.map((metric) => <article className="chat-report-schema-metric" key={metric.key}><span>{metric.label}</span><strong>{formatMetric(analysis.metrics[metric.key])}</strong><small>{analysis.fields[metric.field] ? (metric.key === "incoming" ? "Mensajes del cliente" : metric.key === "outgoing" ? "Mensajes de agentes" : metric.key === "automated" ? "Mensajes automáticos" : "Calculado desde el estado") : "No se encontró una columna equivalente"}</small></article>)}
          </section>

          <section className="chat-report-schema-time-metrics" aria-label="Tiempos de atención importados">
            <article className="chat-report-schema-metric"><span>Primera respuesta</span><strong>{formatDuration(analysis.metrics.firstResponse)}</strong><small>{analysis.fields.firstResponse ? `Promedio de ${analysis.fields.firstResponse}` : "No se encontró una columna equivalente"}</small></article>
            <article className="chat-report-schema-metric"><span>Resolución</span><strong>{formatDuration(analysis.metrics.resolution)}</strong><small>{analysis.fields.resolution ? `Promedio de ${analysis.fields.resolution}` : "No se encontró una columna equivalente"}</small></article>
          </section>

          <div className="chat-report-schema-grid">
            {REPORT_SECTIONS.map((section) => <EmptyReportSection key={section.key} {...section} rows={analysis.breakdowns[section.key]} />)}
          </div>

          <section className="chat-report-schema-panel chat-report-schema-data-analysis">
            <header className="chat-report-schema-panel-head"><div><h2>Análisis de columnas</h2><p>Perfil calculado sobre todos los registros importados.</p></div><span className="chat-report-schema-badge">{analysis.profiles.length} CAMPOS</span></header>
            <div className="chat-report-schema-table-wrap"><table><thead><tr><th>Columna</th><th>Tipo</th><th>Con dato</th><th>Vacías</th><th>Distintos</th><th>Promedio</th><th>Valores frecuentes</th></tr></thead><tbody>{analysis.profiles.map((profile) => <tr key={profile.header}><th scope="row">{profile.header}</th><td>{profile.type}</td><td>{profile.filled}</td><td>{profile.empty}</td><td>{profile.distinct}</td><td>{profile.numericAverage === null ? "—" : formatMetric(profile.numericAverage)}</td><td>{profile.mostCommon.join(", ") || "—"}</td></tr>)}</tbody></table></div>
          </section>

          <section className="chat-report-schema-panel chat-report-schema-data-analysis">
            <header className="chat-report-schema-panel-head"><div><h2>Archivos procesados</h2><p>Importaciones aceptadas en este análisis.</p></div></header>
            <div className="chat-report-schema-file-list">{analysis.files.map((file) => <article key={`${file.name}:${file.sheets.map((sheet) => sheet.name).join(",")}`}><strong>{file.name}</strong><span>{file.sheets.map((sheet) => `${sheet.name}: ${sheet.rows} filas · ${sheet.columns} columnas`).join(" / ")}</span></article>)}</div>
          </section>
        </>}
      </main>
    </div>
  );
}

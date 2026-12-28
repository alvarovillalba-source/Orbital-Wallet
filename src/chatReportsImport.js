const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 100_000;

const FIELD_ALIASES = {
  id: ["conversation id", "conversation_id", "chat id", "chat_id", "ticket id", "ticket_id", "id conversacion", "id conversación", "id ticket", "id"],
  status: ["status", "state", "ticket status", "conversation status", "estado", "estado del ticket", "estado conversacion", "estado conversación"],
  channel: ["channel", "inbox", "canal", "bandeja"],
  agent: ["agent", "assignee", "assigned agent", "team", "agente", "agente asignado", "equipo"],
  incoming: ["incoming messages", "received messages", "customer messages", "messages received", "mensajes recibidos", "mensajes del cliente", "recibidos"],
  outgoing: ["outgoing messages", "sent messages", "agent messages", "messages sent", "mensajes enviados", "mensajes de agentes", "enviados"],
  automated: ["automated messages", "bot messages", "mensajes automaticos", "mensajes automáticos"],
  firstResponse: ["first response time", "first response", "response time", "primera respuesta", "tiempo de primera respuesta", "tiempo respuesta"],
  resolution: ["resolution time", "time to resolution", "resolucion", "resolución", "tiempo de resolucion", "tiempo de resolución"],
  createdAt: ["created at", "created", "created date", "fecha de creacion", "fecha de creación", "creada", "fecha"],
};

function normalizedHeader(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function parseCsv(text) {
  const source = text.replace(/^\uFEFF/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] || "";
  const delimiter = [",", ";", "\t"].sort((left, right) => firstLine.split(right).length - firstLine.split(left).length)[0];
  const matrix = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted && char === '"' && source[index + 1] === '"') { cell += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === delimiter) { row.push(cell); cell = ""; }
    else if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell); matrix.push(row); row = []; cell = "";
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) matrix.push(row);
  const headers = uniqueHeaders(matrix.shift() || []);
  return { headers, rows: matrix.filter((values) => values.some((value) => value.trim())).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]))) };
}

function uniqueHeaders(values) {
  const seen = new Map();
  return values.map((value, index) => {
    const base = String(value ?? "").trim() || `Columna ${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count ? `${base} (${count + 1})` : base;
  });
}

function jsonRows(value) {
  const candidate = Array.isArray(value) ? value : value?.rows || value?.data || value?.conversations || value?.messages || value?.results;
  if (Array.isArray(candidate)) return candidate.map((item) => item && typeof item === "object" ? item : { valor: item });
  if (value && typeof value === "object") return [value];
  throw new Error("El JSON debe contener un arreglo de registros o un objeto con rows/data/conversations/messages.");
}

function toMatrixRows(matrix) {
  const clean = matrix.filter((row) => row.some((value) => value !== null && value !== undefined && String(value).trim() !== ""));
  if (!clean.length) return [];
  const headers = uniqueHeaders(clean[0]);
  return clean.slice(1).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

async function parseWorkbook(file) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheets = [];
  workbook.eachSheet((worksheet) => {
    const matrix = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => matrix.push(row.values.slice(1).map((value) => value?.text ?? value?.result ?? value ?? "")));
    const rows = toMatrixRows(matrix);
    if (rows.length) sheets.push({ sheet: worksheet.name, rows });
  });
  return sheets;
}

export async function parseChatReportFiles(files) {
  const parsed = [];
  const errors = [];
  for (const file of files) {
    try {
      if (!file.size || file.size > MAX_FILE_BYTES) throw new Error("El archivo está vacío o supera el límite de 20 MB.");
      const extension = file.name.split(".").pop().toLowerCase();
      let sheets;
      if (extension === "csv" || extension === "tsv") {
        const { rows } = parseCsv(await file.text());
        sheets = [{ sheet: "Datos", rows }];
      } else if (extension === "json") {
        sheets = [{ sheet: "Datos", rows: jsonRows(JSON.parse(await file.text())) }];
      } else if (["xlsx", "xls"].includes(extension)) sheets = await parseWorkbook(file);
      else throw new Error("Formato no admitido. Importá CSV, XLSX, XLS o JSON estructurado.");

      const rowCount = sheets.reduce((sum, item) => sum + item.rows.length, 0);
      if (!rowCount) throw new Error("No se encontraron registros debajo de los encabezados.");
      if (rowCount > MAX_ROWS) throw new Error("El archivo supera el límite de 100.000 filas.");
      parsed.push({ name: file.name, sheets, importedAt: new Date().toISOString() });
    } catch (error) {
      errors.push(`${file.name}: ${error.message || "No se pudo leer el archivo."}`);
    }
  }
  return { datasets: parsed, errors };
}

function findField(headers, aliases) {
  const normalizedAliases = aliases.map(normalizedHeader);
  return headers.find((header) => normalizedAliases.includes(normalizedHeader(header))) || null;
}

function numberValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text) return null;
  const duration = text.match(/^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/);
  if (duration) return duration[3] === undefined ? Number(duration[1]) * 60 + Number(duration[2]) : Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  const normalized = text.replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const valueNumber = Number(normalized);
  return Number.isFinite(valueNumber) ? valueNumber : null;
}

function distinctCount(rows, key) {
  return new Set(rows.map((row) => String(row[key] ?? "").trim()).filter(Boolean)).size;
}

function countMatching(rows, key, values) {
  if (!key) return null;
  const needles = values.map(normalizedHeader);
  return rows.filter((row) => needles.includes(normalizedHeader(row[key]))).length;
}

function averageField(rows, key) {
  if (!key) return null;
  const values = rows.map((row) => numberValue(row[key])).filter((value) => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function collectRows(datasets) {
  return datasets.flatMap((dataset) => dataset.sheets.flatMap((sheet) => sheet.rows.map((row) => ({ ...row, __archivo: dataset.name, __hoja: sheet.sheet }))));
}

export function analyzeChatDatasets(datasets) {
  const rows = collectRows(datasets);
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => !key.startsWith("__"))))];
  const missingCells = rows.reduce((sum, row) => sum + headers.filter((header) => row[header] === undefined || row[header] === null || String(row[header]).trim() === "").length, 0);
  const duplicateRows = rows.length - new Set(rows.map((row) => JSON.stringify(Object.keys(row).filter((key) => !key.startsWith("__")).sort().map((key) => row[key] ?? "")))).size;
  const fields = Object.fromEntries(Object.entries(FIELD_ALIASES).map(([name, aliases]) => [name, findField(headers, aliases)]));
  const statusKey = fields.status;
  const channelKey = fields.channel;
  const agentKey = fields.agent;
  const numericKeys = headers.filter((header) => rows.some((row) => row[header] !== "" && numberValue(row[header]) !== null));
  const categorical = [channelKey, agentKey, statusKey].filter(Boolean);
  const breakdown = (key) => {
    if (!key) return [];
    const counts = new Map();
    rows.forEach((row) => {
      const label = String(row[key] ?? "").trim() || "Sin dato";
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    return [...counts].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
  };
  const idKey = fields.id;
  const createdKey = fields.createdAt;
  const dates = createdKey ? rows.map((row) => new Date(row[createdKey])).filter((date) => !Number.isNaN(date.valueOf())).sort((a, b) => a - b) : [];
  const statusCount = (terms) => countMatching(rows, statusKey, terms);
  const incoming = averageField(rows, fields.incoming);
  const outgoing = averageField(rows, fields.outgoing);
  const automated = averageField(rows, fields.automated);
  const numericTotal = (key) => key ? rows.reduce((sum, row) => sum + (numberValue(row[key]) || 0), 0) : null;
  const resolved = statusCount(["closed", "resolved", "done", "cerrada", "cerrado", "resuelta", "resuelto"]);
  const waiting = statusCount(["waiting", "pending", "snoozed", "en espera", "pendiente"]);

  return {
    rows,
    headers,
    files: datasets.map((dataset) => ({ name: dataset.name, sheets: dataset.sheets.map((sheet) => ({ name: sheet.sheet, rows: sheet.rows.length, columns: Object.keys(sheet.rows[0] || {}).length })) })),
    overview: { files: datasets.length, rows: rows.length, columns: headers.length, missingCells, duplicateRows },
    fields,
    numericKeys,
    categorical,
    breakdown,
    dateRange: dates.length ? { from: dates[0], to: dates.at(-1) } : null,
    metrics: {
      conversations: idKey ? distinctCount(rows, idKey) : rows.length,
      incoming: incoming === null ? null : numericTotal(fields.incoming),
      outgoing: outgoing === null ? null : numericTotal(fields.outgoing),
      automated: automated === null ? null : numericTotal(fields.automated),
      resolved,
      waiting,
      active: statusKey ? rows.length - (resolved || 0) : null,
      firstResponse: averageField(rows, fields.firstResponse),
      resolution: averageField(rows, fields.resolution),
    },
    profiles: headers.map((header) => {
      const values = rows.map((row) => String(row[header] ?? "").trim()).filter(Boolean);
      const numbers = values.map(numberValue).filter((value) => value !== null);
      const frequencies = new Map();
      values.forEach((value) => frequencies.set(value, (frequencies.get(value) || 0) + 1));
      const mostCommon = [...frequencies].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([value, count]) => `${value} (${count})`);
      return { header, filled: values.length, empty: rows.length - values.length, distinct: new Set(values).size, type: numbers.length === values.length && values.length ? "Numérico" : "Texto/categoría", numericAverage: numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null, mostCommon };
    }),
    breakdowns: { status: breakdown(statusKey), channel: breakdown(channelKey), agent: breakdown(agentKey) },
  };
}

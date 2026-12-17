export function normalizeWordDefinitionTables(document) {
  if (!document?.querySelectorAll) return;
  document.querySelectorAll("table").forEach((table) => {
    if (table.dataset.orbitalDefinitionLayout === "true") return;
    const rows = Array.from(table.rows)
      .map((row) => Array.from(row.cells).filter((cell) => cell.textContent.trim() || cell.querySelector("img")))
      .filter((cells) => cells.length >= 2);
    const headerLabels = /^(tipo|tipos|descripci[oó]n|detalle|escenario|observaci[oó]n|modalidad|fraude)$/i;
    if (rows[0]?.every((cell) => cell.tagName === "TH" || headerLabels.test(cell.textContent.trim()))) rows.shift();
    const definitionLike = rows.length >= 2
      && rows.every((cells) => cells.length <= 6 && cells[0].textContent.trim().length > 0 && cells[0].textContent.trim().length <= 100)
      && rows.some((cells) => cells.slice(1).some((cell) => cell.textContent.trim().length >= 85));
    if (!definitionLike) return;

    const list = document.createElement("div");
    list.className = "docx-definition-list";
    rows.forEach((cells) => {
      const item = document.createElement("article");
      item.className = "docx-definition-item";
      const term = document.createElement("div");
      term.className = "docx-definition-term";
      term.textContent = cells[0].textContent.trim();
      const description = document.createElement("div");
      description.className = "docx-definition-description";
      cells.slice(1).forEach((cell) => {
        Array.from(cell.childNodes).forEach((node) => {
          if (node.nodeType !== 1 || node.textContent.trim() || node.querySelector("img")) description.appendChild(node.cloneNode(true));
        });
      });
      item.append(term, description);
      list.appendChild(item);
    });
    table.dataset.orbitalDefinitionLayout = "true";
    table.replaceWith(list);
  });
}

export const DOCX_LAYOUT_STYLES = `
.docx-definition-list{display:grid;gap:10px;margin:14px 0 18px}
.docx-definition-item{display:grid;grid-template-columns:minmax(min(34%,170px),.33fr) minmax(0,1fr);align-items:start;gap:14px;padding:12px 14px;border:1px solid #49303f;border-radius:10px;background:#211822}
.docx-definition-term{min-width:0;color:#f0b1c4;font-weight:750;line-height:1.5;overflow-wrap:anywhere}
.docx-definition-description{min-width:0;color:#e5d8df;line-height:1.65;overflow-wrap:anywhere}
.docx-definition-description p{margin:0 0 7px!important}
.docx-definition-description p:last-child{margin-bottom:0!important}
:root[data-orbital-theme="light"] .docx-definition-item{border-color:#d8d1c7;background:#fff}
:root[data-orbital-theme="light"] .docx-definition-term{color:#8d2034}
:root[data-orbital-theme="light"] .docx-definition-description{color:#42546b}
@media(max-width:600px){.docx-definition-item{grid-template-columns:minmax(0,1fr);gap:5px;padding:11px}}
`;

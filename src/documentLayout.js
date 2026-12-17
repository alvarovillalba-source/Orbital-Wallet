export function restoreImportedDocumentMain(document) {
  const body = document?.body;
  if (!body || body.querySelector(":scope > main")) return;
  const sidebar = body.querySelector(":scope > aside.sidebar");
  const nav = sidebar?.querySelector(":scope > nav");
  if (!nav || nav.querySelector('a[href^="#"]')) return;

  const contentNodes = Array.from(nav.childNodes).filter((node) => {
    if (node.nodeType === 3) return /[\p{L}\p{N}]/u.test(node.textContent);
    if (node.nodeType !== 1 || ["SCRIPT", "STYLE", "FOOTER"].includes(node.tagName) || node.id === "zoom") return false;
    return Boolean(node.textContent.trim() || node.querySelector("img"));
  });
  if (!contentNodes.some((node) => node.nodeType === 1 && node.tagName === "P")) return;

  const title = sidebar.querySelector(".nav-label")?.textContent.trim() || "Documento";
  const main = document.createElement("main");
  const wrap = document.createElement("div");
  wrap.className = "wrap";
  const section = document.createElement("section");
  section.className = "topic";
  const heading = document.createElement("h1");
  heading.textContent = title;
  section.appendChild(heading);
  contentNodes.forEach((node) => section.appendChild(node));
  wrap.appendChild(section);
  main.appendChild(wrap);
  nav.remove();
  body.appendChild(main);
}

export function normalizeWordDefinitionTables(document) {
  if (!document?.querySelectorAll) return;
  const recommendationTables = new Set();
  document.querySelectorAll("h1,h2,h3,h4").forEach((heading) => {
    if (!/cómo sugerimos al cliente evitar caer en estos escenarios/i.test(heading.textContent)) return;
    const section = heading.closest("section,article,.topic,.card") || heading.parentElement;
    section?.querySelectorAll("table").forEach((table) => recommendationTables.add(table));
  });
  document.querySelectorAll(".docx-definition-list:not(ul)").forEach((legacyList) => {
    const list = document.createElement("ul");
    list.className = "docx-definition-list";
    Array.from(legacyList.querySelectorAll(".docx-definition-item")).forEach((legacyItem) => {
      const term = legacyItem.querySelector(".docx-definition-term");
      const description = legacyItem.querySelector(".docx-definition-description");
      if (!term || !description) return;
      const item = document.createElement("li");
      const label = document.createElement("strong");
      label.textContent = `${term.textContent.trim()}: `;
      item.appendChild(label);
      Array.from(description.childNodes).forEach((node) => {
        if (node.nodeType === 3 && !node.textContent.trim()) return;
        if (node.nodeType === 1 && node.tagName === "P") {
          Array.from(node.childNodes).forEach((child) => item.appendChild(child.cloneNode(true)));
          item.appendChild(document.createTextNode(" "));
          return;
        }
        if (node.nodeType !== 1 || node.textContent.trim() || node.querySelector("img")) item.appendChild(node.cloneNode(true));
      });
      list.appendChild(item);
    });
    if (list.children.length) legacyList.replaceWith(list);
  });
  document.querySelectorAll("table").forEach((table) => {
    if (table.dataset.orbitalDefinitionLayout === "true") return;
    const rows = Array.from(table.rows)
      .map((row) => Array.from(row.cells).filter((cell) => cell.textContent.trim() || cell.querySelector("img")))
      .filter((cells) => cells.length >= 2);
    const headerLabels = /^(tipo|tipos|descripci[oó]n|detalle|escenario|observaci[oó]n|modalidad|fraude)$/i;
    if (rows[0]?.every((cell) => cell.tagName === "TH" || headerLabels.test(cell.textContent.trim()))) rows.shift();
    const validRows = rows.length >= 2
      && rows.every((cells) => cells.length <= 6 && cells[0].textContent.trim().length > 0 && cells[0].textContent.trim().length <= 100)
      && rows.every((cells) => cells.slice(1).some((cell) => cell.textContent.trim() || cell.querySelector("img")));
    const definitionLike = validRows && (recommendationTables.has(table)
      || rows.some((cells) => cells.slice(1).some((cell) => cell.textContent.trim().length >= 85)));
    if (!definitionLike) return;

    const list = document.createElement("ul");
    list.className = "docx-definition-list";
    rows.forEach((cells) => {
      const item = document.createElement("li");
      const term = document.createElement("strong");
      term.textContent = `${cells[0].textContent.trim()}: `;
      item.appendChild(term);
      cells.slice(1).forEach((cell) => {
        Array.from(cell.childNodes).forEach((node) => {
          if (node.nodeType === 3 && !node.textContent.trim()) return;
          if (node.nodeType === 1 && node.tagName === "P") {
            Array.from(node.childNodes).forEach((child) => item.appendChild(child.cloneNode(true)));
            item.appendChild(document.createTextNode(" "));
            return;
          }
          if (node.nodeType !== 1 || node.textContent.trim() || node.querySelector("img")) item.appendChild(node.cloneNode(true));
        });
      });
      list.appendChild(item);
    });
    table.dataset.orbitalDefinitionLayout = "true";
    table.replaceWith(list);
  });
}

export const DOCX_LAYOUT_STYLES = `
.list-item{display:block!important;position:relative;padding-left:1.55em!important;margin:9px 0!important;overflow-wrap:anywhere}
.list-item::before{content:"•";position:absolute;left:.3em;top:0;color:#e05276;font-weight:800}
.docx-definition-list{display:block;margin:8px 0 14px;padding-left:26px;list-style:disc}
.docx-definition-list li{display:list-item;margin:0 0 7px;padding:0;color:#e5d8df;line-height:1.65;overflow-wrap:anywhere}
.docx-definition-list li strong{color:#f0b1c4;font-weight:750}
:root[data-orbital-theme="light"] .docx-definition-list li{color:#42546b}
:root[data-orbital-theme="light"] .docx-definition-list li strong{color:#8d2034}
`;

import { useEffect, useMemo, useRef, useState } from "react";
import { editorFrameScript } from "./html-document-editor-script.js";

function editableHtml(source) {
  let cleaned = String(source || "")
    .replace(/<a\b(?=[^>]*>)[^>]*>[\s\S]*?\b(?:editar|edit)\b[\s\S]*?<\/a\s*>/gi, "")
    .replace(/<(button|input|textarea|select)\b[^>]*>[\s\S]*?\b(?:editar|edit)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<button\b[^>]*>(?:(?!<\/button>)[\s\S]){0,1000}?(?:guardar(?:\s+una)?\s+copia|imprimir(?:\s*\/\s*pdf)?|save\s+copy|print)(?:(?!<\/button>)[\s\S]){0,1000}?<\/button>/gi, "")
    .replace(/\scontenteditable(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "")
    .replace(/Podés editar los textos directamente desde el navegador\./gi, "Podés editar el contenido desde este panel.");
  if (!/<html\b/i.test(cleaned)) cleaned = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:Arial,sans-serif;line-height:1.6;padding:24px;max-width:1200px;margin:auto}img{max-width:100%;height:auto}</style></head><body>${cleaned}</body></html>`;
  const editorScript = `<script id="orbital-admin-editor">${editorFrameScript}</script>`;
  if (/<\/body\s*>/i.test(cleaned)) return cleaned.replace(/<\/body\s*>/i, () => `${editorScript}</body>`);
  return `${cleaned}${editorScript}`;
}

function htmlWithoutEditorTools(html) {
  return String(html || "")
    .replace(/<script\s+id=["']orbital-admin-editor["'][^>]*>[\s\S]*?<\/script>/i, "")
    .replace(/<style\s+id=["']orbital-admin-editor-style["'][^>]*>[\s\S]*?<\/style>/i, "")
    .replace(/<style\s+id=["']orbital-admin-theme-style["'][^>]*>[\s\S]*?<\/style>/i, "")
    .replace(/<button\b[^>]*>(?:(?!<\/button>)[\s\S]){0,1000}?(?:guardar(?:\s+una)?\s+copia|imprimir(?:\s*\/\s*pdf)?|save\s+copy|print)(?:(?!<\/button>)[\s\S]){0,1000}?<\/button>/gi, "")
    .replace(/\scontenteditable(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "");
}

async function uploadImage(file) {
  if (file.size > 12 * 1024 * 1024) throw new Error("La imagen no puede superar los 12 MB.");
  const response = await fetch("/api/documentos/imagen", { method: "POST", headers: { "Content-Type": file.type }, body: file });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudo guardar la imagen.");
  return result.url;
}

export default function HtmlDocumentEditor({ document, category, content, getBrandStyles, getDocumentRoute, Header, NavigationLinks, slugifyDocumentTitle, onSaveContent }) {
  const [draft, setDraft] = useState(() => ({ ...document }));
  const [sourceHtml, setSourceHtml] = useState(document.content || "");
  const [htmlDraft, setHtmlDraft] = useState(document.content || "");
  const [selectedImage, setSelectedImage] = useState({ src: "", alt: "" });
  const [imageWidth, setImageWidth] = useState(100);
  const [imageLayout, setImageLayout] = useState("center");
  const [imageXOffset, setImageXOffset] = useState(0);
  const [imageYOffset, setImageYOffset] = useState(0);
  const [imageUrl, setImageUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(!/<html\b/i.test(document.content || "") && Boolean(document.originalHtmlUrl));
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [status, setStatus] = useState("");
  const [imageUploadMode, setImageUploadMode] = useState("add");
  const frameRef = useRef(null);
  const fileRef = useRef(null);
  const sourceFileRef = useRef(null);
  const htmlRef = useRef(document.content || "");
  const preview = useMemo(() => editableHtml(sourceHtml), [sourceHtml]);

  useEffect(() => {
    if (/<html\b/i.test(document.content || "") || !document.originalHtmlUrl) return;
    let active = true;
    fetch(document.originalHtmlUrl).then(async (response) => {
      if (!response.ok) throw new Error("No se pudo cargar la vista original del documento.");
      return response.text();
    }).then((html) => {
      if (!active) return;
      setSourceHtml(html);
      setHtmlDraft(html);
      htmlRef.current = html;
      setSourceLoading(false);
    }).catch((error) => { setStatus(error.message); setSourceLoading(false); });
    return () => { active = false; };
  }, [document.content, document.originalHtmlUrl]);

  useEffect(() => {
    const sendTheme = () => frameRef.current?.contentWindow?.postMessage({ type: "orbital-editor-theme", theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" }, "*");
    const receive = (event) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === "orbital-html-changed") {
        htmlRef.current = event.data.html;
        setHtmlDraft(event.data.html);
      }
      if (event.data?.type === "orbital-image-selected") {
        setSelectedImage({ src: event.data.src, alt: event.data.alt });
        setImageUrl(event.data.src);
        if (event.data.width) setImageWidth(event.data.width);
        if (event.data.layout) setImageLayout(event.data.layout);
        setImageXOffset(event.data.xOffset || 0);
        setImageYOffset(event.data.yOffset || 0);
      }
    };
    window.addEventListener("message", receive);
    const observer = new MutationObserver(sendTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { window.removeEventListener("message", receive); observer.disconnect(); };
  }, []);

  const sendToFrame = (message) => frameRef.current?.contentWindow?.postMessage(message, "*");
  const formatText = (command, value) => sendToFrame({ type: "orbital-format-text", command, value });

  const uploadAndApplyImage = async (file, insert = false) => {
    if (!file) return;
    try {
      setStatus("Subiendo imagen…");
      const src = await uploadImage(file);
      if (insert) sendToFrame({ type: "orbital-insert-image", src, alt: file.name.replace(/\.[^.]+$/, "") });
      else {
        setSelectedImage((current) => ({ ...current, src }));
        setImageUrl(src);
        sendToFrame({ type: "orbital-replace-image", src, alt: selectedImage.alt });
      }
      setStatus("Imagen lista. Guardá el documento para publicar los cambios.");
    } catch (error) {
      setStatus(error.message || "No se pudo cargar la imagen.");
    }
  };

  const saveDocument = async (event) => {
    event.preventDefault();
    setSaving(true);
    setStatus("");
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 550));
      const html = htmlWithoutEditorTools(htmlRef.current || htmlDraft || document.content);
      const uploaded = await fetch("/api/documentos/guardar-html", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryTarget: category.target, title: draft.title, html }),
      });
      const result = await uploaded.json();
      if (!uploaded.ok) throw new Error(result.error || "No se pudo guardar el HTML.");
      const updatedContent = {
        ...content,
        categories: content.categories.map((item) => item.target !== category.target ? item : {
          ...item,
          documents: item.documents.map((itemDocument) => slugifyDocumentTitle(itemDocument.title) === slugifyDocumentTitle(document.title)
            ? { ...draft, content: html, originalHtmlUrl: result.originalHtmlUrl }
            : itemDocument),
        }),
      };
      await onSaveContent(updatedContent);
      setDraft((current) => ({ ...current, content: html, originalHtmlUrl: result.originalHtmlUrl }));
      setSourceHtml(html);
      htmlRef.current = html;
      setHtmlDraft(html);
      setStatus("Documento guardado y publicado.");
    } catch (error) {
      setStatus(error.message || "No se pudo guardar el documento.");
    } finally {
      setSaving(false);
    }
  };

  const applyImageUrl = () => {
    if (!/^(https:\/\/|\/document-assets\/)/i.test(imageUrl)) {
      setStatus("Usá una URL HTTPS o una imagen cargada en el sitio.");
      return;
    }
    setSelectedImage((current) => ({ ...current, src: imageUrl }));
    sendToFrame({ type: "orbital-replace-image", src: imageUrl, alt: selectedImage.alt });
  };

  const loadSourceUrl = async () => {
    const url = String(draft.url || "").trim();
    if (!url) { setStatus("Ingresá un enlace web para cargar el documento."); return; }
    if (/^file:\/\//i.test(url)) { setStatus("Para cargar un archivo local, usá el botón ‘Abrir archivo local’."); return; }
    setLoadingUrl(true);
    setSourceLoading(true);
    setStatus("Cargando documento desde el enlace…");
    try {
      const response = await fetch("/api/documentos/cargar-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo cargar el documento.");
      const html = /<html\b/i.test(result.html) ? result.html : `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${result.html}</body></html>`;
      setSourceHtml(html); setHtmlDraft(html); htmlRef.current = html;
      setStatus("Documento cargado. Guardá para publicar los cambios.");
    } catch (error) { setStatus(error.message || "No se pudo cargar el enlace."); }
    finally { setLoadingUrl(false); setSourceLoading(false); }
  };

  const loadLocalFile = (file) => {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) { setStatus("El archivo no puede superar los 50 MB."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const html = /<html\b/i.test(raw) ? raw : `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("")}</body></html>`;
      setSourceHtml(html); setHtmlDraft(html); htmlRef.current = html;
      setDraft((current) => ({ ...current, url: file.name }));
      setStatus("Archivo cargado. Guardá para publicar los cambios.");
    };
    reader.onerror = () => setStatus("No se pudo leer el archivo local.");
    reader.readAsText(file);
  };

  return (
    <div className="app" style={getBrandStyles(content)}>
      <Header content={content} />
      <main className="admin-page html-admin-page">
        <div className="admin-form admin-document-editor-page html-document-editor-page">
          <NavigationLinks admin backHref="/admin/contenido" />
          <div className="admin-document-editor-heading">
            <div><small>{category.title}</small><h1>Editar {draft.title}</h1><p>Esta es la vista del agente. Seleccioná un texto para editarlo o una imagen para reemplazarla.</p></div>
            <a className="document-preview-return" href={getDocumentRoute(category, draft)} target="_blank" rel="noopener noreferrer">Vista de agente ↗</a>
          </div>
          <form className="admin-document-editor-form" onSubmit={saveDocument}>
            <div className="admin-document-editor-actions html-document-actions">
              {status && <p role="status">{status}</p>}
              <button type="submit" disabled={saving || sourceLoading}>{sourceLoading ? "Cargando documento…" : saving ? "Guardando…" : "Guardar documento"}</button>
            </div>
            <div className="admin-document-metadata">
              <label>Icono<input value={draft.icon || ""} onChange={(event) => setDraft((current) => ({ ...current, icon: event.target.value }))} /></label>
              <label>Título<input value={draft.title || ""} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} required /></label>
              <label>Enlace original<input type="text" value={draft.url || ""} onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))} placeholder="https://…" /></label>
              <div className="html-source-controls"><button type="button" disabled={loadingUrl || sourceLoading} onClick={loadSourceUrl}>{loadingUrl ? "Cargando…" : "Cargar enlace"}</button><button type="button" disabled={loadingUrl || sourceLoading} onClick={() => sourceFileRef.current?.click()}>Abrir archivo local</button></div>
              <input ref={sourceFileRef} className="html-image-file" type="file" accept=".html,.htm,.txt,text/html,text/plain" onChange={(event) => { loadLocalFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            {selectedImage.src ? (
              <section className="html-editor-toolbar html-editor-image-toolbar" aria-label="Formato de imagen">
                <strong>Imagen seleccionada</strong>
                <label className="html-toolbar-size">Tamaño <input type="range" min="5" max="100" value={imageWidth} onChange={(event) => { const width = Number(event.target.value); setImageWidth(width); sendToFrame({ type: "orbital-image-style", width }); }} /><output>{imageWidth}%</output></label>
                <label>Posición <select value={imageLayout} onChange={(event) => { setImageLayout(event.target.value); sendToFrame({ type: "orbital-image-style", layout: event.target.value }); }}><option value="inline">En línea con el texto</option><option value="left">Ajustar a la izquierda</option><option value="center">Centrada</option><option value="right">Ajustar a la derecha</option></select></label>
                <span className="html-image-position-hint">Arrastrá la imagen en la vista o ajustá sus coordenadas:</span>
                <label>Horizontal <input type="number" min="-10000" max="10000" step="1" value={imageXOffset} onChange={(event) => { const xOffset = Number(event.target.value); setImageXOffset(xOffset); sendToFrame({ type: "orbital-image-style", xOffset }); }} /> px</label>
                <label>Vertical <input type="number" min="-10000" max="10000" step="1" value={imageYOffset} onChange={(event) => { const yOffset = Number(event.target.value); setImageYOffset(yOffset); sendToFrame({ type: "orbital-image-style", yOffset }); }} /> px</label>
                <button type="button" onClick={() => sendToFrame({ type: "orbital-image-move", direction: -1 })}>↑ Mover antes</button>
                <button type="button" onClick={() => sendToFrame({ type: "orbital-image-move", direction: 1 })}>↓ Mover después</button>
              </section>
            ) : (
              <section className="html-editor-toolbar html-editor-text-toolbar" aria-label="Formato de texto">
                <button type="button" title="Deshacer" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("undo")}>↶</button>
                <button type="button" title="Rehacer" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("redo")}>↷</button>
                <span className="html-toolbar-divider" />
                <label>Estilo <select defaultValue="p" onChange={(event) => formatText("formatBlock", event.target.value)}><option value="p">Texto normal</option><option value="h1">Título 1</option><option value="h2">Título 2</option><option value="h3">Título 3</option><option value="blockquote">Cita</option></select></label>
                <label>Fuente <select defaultValue="Arial" onChange={(event) => formatText("fontName", event.target.value)}><option>Arial</option><option>Georgia</option><option>Verdana</option><option>Tahoma</option><option>Trebuchet MS</option><option>Courier New</option><option>Times New Roman</option></select></label>
                <label>Tamaño <select defaultValue="3" onChange={(event) => formatText("fontSize", event.target.value)}><option value="1">8 pt</option><option value="2">10 pt</option><option value="3">12 pt</option><option value="4">14 pt</option><option value="5">18 pt</option><option value="6">24 pt</option><option value="7">36 pt</option></select></label>
                <button type="button" title="Negrita" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("bold")}><b>B</b></button>
                <button type="button" title="Cursiva" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("italic")}><i>I</i></button>
                <button type="button" title="Subrayado" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("underline")}><u>U</u></button>
                <button type="button" title="Tachado" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("strikeThrough")}><s>S</s></button>
                <button type="button" title="Superíndice" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("superscript")}>x²</button>
                <button type="button" title="Subíndice" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("subscript")}>x₂</button>
                <label className="html-toolbar-color" title="Color de texto">A <input type="color" defaultValue="#172b4d" onChange={(event) => formatText("foreColor", event.target.value)} /></label>
                <label className="html-toolbar-color" title="Resaltar texto">▰ <input type="color" defaultValue="#fff176" onChange={(event) => formatText("hiliteColor", event.target.value)} /></label>
                <span className="html-toolbar-divider" />
                <button type="button" title="Alinear a la izquierda" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("justifyLeft")}>☰←</button>
                <button type="button" title="Centrar" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("justifyCenter")}>☰</button>
                <button type="button" title="Alinear a la derecha" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("justifyRight")}>→☰</button>
                <button type="button" title="Lista con viñetas" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("insertUnorderedList")}>• Lista</button>
                <button type="button" title="Lista numerada" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("insertOrderedList")}>1. Lista</button>
                <button type="button" title="Aumentar sangría" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("indent")}>→│</button>
                <button type="button" title="Reducir sangría" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("outdent")}>←│</button>
                <label>Espaciado <select defaultValue="1.5" onChange={(event) => formatText("lineHeight", event.target.value)}><option value="1">Sencillo</option><option value="1.15">1,15</option><option value="1.5">1,5</option><option value="2">Doble</option></select></label>
                <button type="button" title="Insertar enlace" onMouseDown={(event) => event.preventDefault()} onClick={() => { const url = window.prompt("URL del enlace:", "https://"); if (url) formatText("createLink", url); }}>🔗</button>
                <button type="button" title="Quitar formato" onMouseDown={(event) => event.preventDefault()} onClick={() => formatText("removeFormat")}>Tx</button>
              </section>
            )}
            <section className="html-image-tools" aria-label="Editar imágenes del documento">
              <div><strong>{selectedImage.src ? "Imagen seleccionada" : "Imágenes"}</strong><small>{selectedImage.src ? selectedImage.alt || selectedImage.src : "Seleccioná una imagen en la página o agregá una nueva."}</small></div>
              <button type="button" onClick={() => { if (selectedImage.src) { setImageUploadMode("replace"); fileRef.current?.click(); } else setStatus("Primero seleccioná una imagen en la vista."); }}>Reemplazar imagen</button>
              <button type="button" onClick={() => { setImageUploadMode("add"); fileRef.current?.click(); }}>＋ Agregar imagen</button>
              {selectedImage.src && <button className="html-image-delete" type="button" onClick={() => sendToFrame({ type: "orbital-delete-image" })}>Eliminar imagen</button>}
              <input ref={fileRef} className="html-image-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { const file = event.target.files?.[0]; void uploadAndApplyImage(file, imageUploadMode === "add"); event.target.value = ""; }} />
              {selectedImage.src && <label>URL de imagen<input value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="https://… o /document-assets/…" /></label>}
              {selectedImage.src && <label>Texto alternativo<input value={selectedImage.alt} onChange={(event) => setSelectedImage((current) => ({ ...current, alt: event.target.value }))} /></label>}
              {selectedImage.src && <button type="button" onClick={applyImageUrl}>Aplicar URL y texto alternativo</button>}
            </section>
            <div className="html-document-preview-heading"><strong>Vista editable de la página</strong><small>Los cambios se publican al guardar el documento.</small></div>
            <iframe ref={frameRef} className="html-document-edit-frame" title={`Vista editable: ${draft.title}`} srcDoc={preview} sandbox="allow-scripts allow-forms allow-downloads allow-modals" onLoad={() => frameRef.current?.contentWindow?.postMessage({ type: "orbital-editor-theme", theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" }, "*")} />
          </form>
        </div>
      </main>
    </div>
  );
}

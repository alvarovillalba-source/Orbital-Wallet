import { useEffect, useRef, useState } from "react";
import { useAdminPasswordConfirm } from "./useAdminPasswordConfirm";

export default function AdminStudioPage({ content, getBrandStyles, Header, onPublishedContent }) {
  const { requestPassword, passwordDialog } = useAdminPasswordConfirm();
  const frameRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [portals, setPortals] = useState([]);

  useEffect(() => {
    fetch("/api/modulos", { cache: "no-cache" }).then((response) => response.ok ? response.json() : []).then((items) => setPortals(Array.isArray(items) ? items : [])).catch(() => setPortals([]));
  }, []);

  const portalCategories = (portal) => (portal.content?.categories || content.categories || []).map((category) => ({
    target: category.id || category.target,
    title: category.title,
  }));
  const sendOptions = () => frameRef.current?.contentWindow?.postMessage({
    type: "orbital-studio-options",
    categories: (content.categories || []).map(({ target, title }) => ({ target, title })),
    portals: portals.map((portal) => ({ id: portal.id, name: portal.name, categories: portalCategories(portal) })),
  }, "*");
  useEffect(() => { sendOptions(); }, [portals, content.categories]);

  useEffect(() => {
    const sendTheme = () => frameRef.current?.contentWindow?.postMessage({
      type: "orbital-studio-theme",
      theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
    }, "*");
    const receive = async (event) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data || {};
      if (data.type === "orbital-studio-ready" || data.type === "orbital-studio-request-options") {
        sendOptions();
        return;
      }
      if (data.type === "orbital-studio-import-url") {
        if (busy) return;
        const password = await requestPassword("Ingresá tu contraseña para confirmar la importación.");
        if (password === null) return;
        setBusy(true);
        try {
          const response = await fetch("/api/pay/guia-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: data.url, password }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "No se pudo importar esa URL.");
          frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-url-result", ok: true, ...result }, "*");
        } catch (error) {
          frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-url-result", ok: false, message: error.message || "No se pudo importar esa URL." }, "*");
        } finally { setBusy(false); }
        return;
      }
      if (data.type !== "orbital-studio-publish" || busy) return;
      const password = await requestPassword("Ingresá tu contraseña para confirmar y publicar el documento.");
      if (password === null) return;
      setBusy(true);
      try {
        const html = await uploadInlineImages(String(data.html || ""), false, password);
        const contentHtml = await uploadInlineImages(String(data.content || ""), true, password);
        if (!String(data.title || "").trim()) throw new Error("Ingresá el nombre del documento.");
        if (data.destination === "wallet") {
          const imported = await fetch("/api/documentos/importar-individual", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: data.title, categoryTarget: data.categoryTarget, fileName: "orbital-studio.html", content: html, preserveHtml: Boolean(data.preserveHtml), config: content, password }),
          });
          const result = await imported.json();
          if (!imported.ok) throw new Error(result.error || "No se pudo publicar el documento en Wallet.");
          onPublishedContent(result.config);
          frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-publish-result", ok: true, message: `“${data.title}” se agregó a Wallet · ${result.category}.` }, "*");
        } else if (data.destination === "pay") {
          const listed = await fetch("/api/pay/guias", { cache: "no-cache" });
          if (!listed.ok) throw new Error("No se pudo cargar la lista de guías de Pay.");
          const guides = await listed.json();
          const guide = { id: crypto.randomUUID(), title: String(data.title).trim(), kind: String(data.kind || "Documentación"), description: String(data.description || ""), steps: [], content: contentHtml, ...(data.preserveHtml ? { htmlDocument: html } : {}), updatedAt: new Date().toISOString() };
          const saved = await fetch("/api/pay/guias", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guides: [...guides, guide], password }) });
          const result = await saved.json();
          if (!saved.ok) throw new Error(result.error || "No se pudo publicar la guía en Pay.");
          frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-publish-result", ok: true, message: `“${data.title}” se agregó a Orbital Pay.` }, "*");
        } else {
          const portal = portals.find((item) => item.id === data.destination);
          if (!portal) throw new Error("Elegí un portal disponible como destino.");
          const category = portalCategories(portal).find((item) => item.target === data.categoryTarget);
          if (!category) throw new Error(`Elegí una sección de ${portal.name}.`);
          const response = await fetch(`/api/modulo?id=${encodeURIComponent(portal.id)}`, { cache: "no-cache" });
          const savedPortal = await response.json();
          if (!response.ok) throw new Error(savedPortal.error || `No se pudo abrir ${portal.name}.`);
          const portalContent = savedPortal.content || {
            title: savedPortal.name,
            description: savedPortal.description || "Organizá la información y los procesos de este equipo.",
            categories: (content.categories || []).map((item) => ({ id: item.target, title: item.title, description: item.description || "", documents: (item.documents || []).map((document) => ({ ...document, id: crypto.randomUUID(), url: document.url || "", content: document.content || "" })) })),
          };
          const targetCategory = portalContent.categories.find((item) => item.id === data.categoryTarget);
          if (!targetCategory) throw new Error(`La sección elegida ya no está disponible en ${portal.name}. Actualizá Orbital Studio e intentá de nuevo.`);
          const htmlResponse = await fetch("/api/documentos/guardar-html", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryTarget: data.categoryTarget, title: String(data.title).trim(), html, preserveHtml: Boolean(data.preserveHtml) }) });
          const htmlResult = await htmlResponse.json();
          if (!htmlResponse.ok) throw new Error(htmlResult.error || `No se pudo preparar el HTML para ${portal.name}.`);
          const updatedPortal = { ...savedPortal, content: { ...portalContent, categories: portalContent.categories.map((item) => item.id === data.categoryTarget ? { ...item, documents: [...item.documents, { id: crypto.randomUUID(), title: String(data.title).trim(), url: "", content: contentHtml, originalHtmlUrl: htmlResult.originalHtmlUrl }] } : item) } };
          const saved = await fetch(`/api/modulo?id=${encodeURIComponent(portal.id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(updatedPortal) });
          const result = await saved.json();
          if (!saved.ok) throw new Error(result.error || `No se pudo publicar el documento en ${portal.name}.`);
          setPortals((current) => current.map((item) => item.id === result.id ? result : item));
          frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-publish-result", ok: true, message: `“${data.title}” se agregó a ${portal.name} · ${category.title}.` }, "*");
        }
      } catch (error) {
        frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-publish-result", ok: false, message: error.message || "No se pudo publicar el documento." }, "*");
      } finally { setBusy(false); }
    };
    window.addEventListener("message", receive);
    const themeObserver = new MutationObserver(sendTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { window.removeEventListener("message", receive); themeObserver.disconnect(); };
  }, [content, onPublishedContent, busy, requestPassword, portals]);

  return (
    <div className="app admin-studio-app" style={getBrandStyles(content)}>
      <Header content={{ ...content, headerSubtitle: "Orbital Studio · Constructor de guías" }} />
      <main className="admin-studio-page">
        <nav className="pay-nav wallet-module-nav">
          <a className="module-switch-link" href="/admin">
            <span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span>
            <span>Volver al selector de módulos</span>
          </a>
          <span>ADMINISTRACIÓN / ORBITAL STUDIO</span>
        </nav>
        <iframe
          ref={frameRef}
          className="admin-studio-frame"
          title="Orbital Studio · Constructor de guías"
          src="/orbital-studio.html"
          onLoad={() => {
            sendOptions();
            frameRef.current?.contentWindow?.postMessage({ type: "orbital-studio-theme", theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" }, "*");
          }}
          sandbox="allow-scripts allow-forms allow-downloads allow-modals"
        />
        {busy && <div className="admin-studio-saving" role="status">Publicando documento en el módulo elegido…</div>}
      </main>
      {passwordDialog}
    </div>
  );
}

async function uploadInlineImages(html, fragment = false, adminPassword = "") {
  if (!/\bsrc\s*=["']data:image\//i.test(html)) return html;
  const inlineImageToBlob = (dataUrl) => {
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]*)$/i.exec(dataUrl);
    if (!match) throw new Error("Una imagen integrada tiene un formato no compatible.");
    const encoded = match[2].replace(/\s/g, "");
    if (encoded.length > 4 * Math.ceil((12 * 1024 * 1024) / 3)) throw new Error("Una imagen integrada supera los 12 MB.");
    let binary;
    try { binary = atob(encoded); }
    catch { throw new Error("Una imagen integrada está dañada y no se pudo preparar."); }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: match[1].toLowerCase() });
  };
  const inlineSources = [...html.matchAll(/(\bsrc\s*=\s*)(["'])(data:image\/(?:png|jpeg|webp|gif);base64,[\s\S]*?)\2/gi)];
  if (inlineSources.length) {
    let preservedHtml = html;
    for (const match of inlineSources) {
      const file = inlineImageToBlob(match[3]);
      if (file.size > 12 * 1024 * 1024) throw new Error("Una imagen integrada supera los 12 MB.");
      const uploaded = await fetch("/api/documentos/imagen", { method: "POST", headers: { "Content-Type": file.type, ...(adminPassword ? { "X-Admin-Password": encodeURIComponent(adminPassword) } : {}) }, body: file });
      const result = await uploaded.json();
      if (!uploaded.ok) throw new Error(result.error || "No se pudo guardar una imagen.");
      preservedHtml = preservedHtml.replace(match[0], `${match[1]}${match[2]}${result.url}${match[2]}`);
    }
    return preservedHtml;
  }
  const parsed = new DOMParser().parseFromString(html, "text/html");
  for (const image of parsed.querySelectorAll("img[src^='data:image/']")) {
    const file = inlineImageToBlob(image.src);
    if (file.size > 12 * 1024 * 1024) throw new Error(`La imagen ${image.alt || "sin nombre"} supera 12 MB.`);
    const uploaded = await fetch("/api/documentos/imagen", { method: "POST", headers: { "Content-Type": file.type, ...(adminPassword ? { "X-Admin-Password": encodeURIComponent(adminPassword) } : {}) }, body: file });
    const result = await uploaded.json();
    if (!uploaded.ok) throw new Error(result.error || "No se pudo guardar una imagen.");
    image.src = result.url;
  }
  return fragment ? parsed.body.innerHTML : `<!doctype html>\n${parsed.documentElement.outerHTML}`;
}

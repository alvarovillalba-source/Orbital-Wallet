import { useEffect, useRef, useState } from "react";
import { getClipboardImageFiles } from "./payImageClipboard";

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export default function PayImageAttachmentPicker({ files = [], onFiles, onRemove, multiple = false, maxFiles = 1, inputId }) {
  const dropZoneRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const pasteOverDropZone = (event) => {
      const dropZone = dropZoneRef.current;
      if (!dropZone || (!dropZone.matches(":hover") && !dropZone.contains(document.activeElement))) return;
      const images = getClipboardImageFiles(event);
      if (!images.length) return;
      event.preventDefault();
      onFiles(images);
    };
    window.addEventListener("paste", pasteOverDropZone);
    return () => window.removeEventListener("paste", pasteOverDropZone);
  }, [onFiles]);

  const addFiles = (incoming) => {
    const images = Array.from(incoming || []).filter((file) => ACCEPTED_TYPES.includes(file.type));
    if (images.length) onFiles(images);
  };

  return <div className="pay-image-picker">
    <div className="pay-image-picker-panels"><section className="pay-image-picker-panel pay-image-browse-panel">
      <div><strong>Buscar imagen</strong><small>Elegí un archivo desde tu equipo.</small></div>
      <label htmlFor={inputId}>Examinar<input id={inputId} type="file" accept={ACCEPTED_TYPES.join(",")} multiple={multiple} onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} /></label>
    </section>
    <section ref={dropZoneRef} className={`pay-image-picker-panel pay-image-drop-panel${dragging ? " is-dragging" : ""}`} tabIndex={0} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
      <span className="pay-image-drop-icon" aria-hidden="true">＋</span><div><strong>{dragging ? "Soltá la imagen aquí" : "Arrastrar o pegar"}</strong><small>Arrastrá una imagen o pasá el cursor por este panel y usá Ctrl+V / ⌘V.</small></div>
    </section></div>
    {files.length > 0 && <ul className="pay-image-picker-files">{files.map((file, index) => <li key={`${file.name}-${index}`}><span>{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</span>{onRemove && <button type="button" onClick={() => onRemove(index)} aria-label={`Quitar ${file.name}`}>Quitar</button>}</li>)}</ul>}
    <small className="pay-image-picker-hint">PNG, JPG, WEBP o GIF · máximo 12 MB por imagen · hasta {maxFiles} {maxFiles === 1 ? "imagen" : "imágenes"}.</small>
  </div>;
}

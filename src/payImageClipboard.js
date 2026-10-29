const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export function getClipboardImageFiles(event) {
  const items = Array.from(event.clipboardData?.items || []);
  const images = items
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file) => file && IMAGE_TYPES.has(file.type));
  if (images.length) return images;

  const files = Array.from(event.clipboardData?.files || []).filter((file) => IMAGE_TYPES.has(file.type));
  if (files.length) return files;

  const html = event.clipboardData?.getData("text/html") || "";
  const dataImage = html.match(/<img\b[^>]*\bsrc=["'](data:image\/(?:png|jpeg|webp|gif);base64,[^"']+)["']/i)?.[1];
  if (!dataImage) return [];
  try {
    const [, mimeType, encoded] = dataImage.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/i) || [];
    if (!mimeType || !encoded || !IMAGE_TYPES.has(mimeType.toLowerCase())) return [];
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const extension = mimeType.split("/")[1].replace("jpeg", "jpg");
    return [new File([bytes], `captura-portapapeles.${extension}`, { type: mimeType.toLowerCase() })];
  } catch {
    return [];
  }
}

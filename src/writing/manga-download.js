import { el, popover, closePopover } from "./writing-dom.js";
import { mangaExportPages, mangaHTML } from "./manga-export.js";

/** File names stay readable and cannot introduce paths or platform control names. */
export function mangaFilename(title) {
  const clean = String(title || "Untitled story").normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim()
    .slice(0, 100).replace(/[. ]+$/g, "").trim();
  return !clean || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(clean) ? "Mangamation" : clean;
}

/** A page number is the same bookmark used by the pane and fullscreen reader. */
export function mangaDownloadSnapshot(project, { art = true, page = 0 } = {}) {
  const pages = mangaExportPages(project, { art });
  const index = Math.max(0, Math.min(pages.length - 1, Number.isFinite(page) ? Math.floor(page) : 0));
  return { title: project.title, pages, page: index, svg: pages[index],
    label: index ? `Page ${index}` : "Cover", filename: mangaFilename(project.title),
    pageFilename: `${mangaFilename(project.title)}-${index ? `page-${String(index).padStart(2, "0")}` : "cover"}` };
}

/** Give an SVG explicit intrinsic dimensions before browser rasterization. */
export function mangaRasterSource(svg, scale = 2) {
  const root = /^<svg\b([^>]*)>/i.exec(svg);
  const dimensions = root?.[1].match(/\bviewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*"/i);
  const width = Number(dimensions?.[1]), height = Number(dimensions?.[2]);
  if (!width || !height || !Number.isFinite(width + height) || width > 10000 || height > 10000)
    throw new Error("This page has no usable size. Download the book as HTML instead.");
  const factor = Number.isFinite(scale) ? Math.max(1, Math.min(3, scale)) : 2;
  const attrs = root[1].replace(/\s(?:width|height)="[^"]*"/gi, "");
  return { width: Math.round(width * factor), height: Math.round(height * factor),
    svg: svg.replace(root[0], `<svg width="${width}" height="${height}"${attrs}>`) };
}

/** Rasterize the shared SVG, including saved artwork and lettering, locally. */
export async function mangaPagePNG(svg, { scale = 2 } = {}) {
  const source = mangaRasterSource(svg, scale);
  await document.fonts?.ready;
  const url = URL.createObjectURL(new Blob([source.svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = source.width; canvas.height = source.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG encoding failed.");
    return blob;
  } catch {
    throw new Error("This browser could not make a PNG. Download the page as SVG instead.");
  } finally { URL.revokeObjectURL(url); }
}

export function saveMangaDownload(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  try {
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click();
  } finally {
    link.remove();
    // Give the browser time to consume the download before releasing its bytes.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

/** Visible in both book toolbars; opening it captures the displayed book state. */
export function openMangaDownload({ project, art = true, page = 0, trigger, notify = () => {} }) {
  let snapshot;
  try { snapshot = mangaDownloadSnapshot(project, { art, page }); }
  catch (error) { notify(error.message); return null; }
  const error = el("p", { class: "w-error", role: "alert", hidden: true });
  const busy = el("p", { class: "w-hint", role: "status", hidden: true }, "Preparing PNG…");
  const controls = [];
  let pop;
  const action = (label, fn) => {
    const button = el("button", { type: "button", class: "w-menu-item", role: "menuitem", onclick: async () => {
      error.hidden = true;
      controls.forEach(control => { control.disabled = true; });
      try { await fn(); if (pop?.isConnected) closePopover(); notify("Your download is ready."); }
      catch (err) { error.textContent = err.message; error.hidden = false; if (!pop?.isConnected) notify(err.message); }
      finally { controls.forEach(control => { control.disabled = false; }); busy.hidden = true; }
    } }, label);
    controls.push(button); return button;
  };
  const content = el("div", { class: "w-manga-menu", role: "menu", "aria-label": "Download manga" },
    el("div", { class: "w-pop-title", role: "presentation" }, "Download manga"),
    action("Whole book · HTML", () => saveMangaDownload(`${snapshot.filename}-manga.html`, mangaHTML({ title: snapshot.title }, { pages: snapshot.pages }), "text/html;charset=utf-8")),
    action(`${snapshot.label} · SVG`, () => saveMangaDownload(`${snapshot.pageFilename}.svg`, snapshot.svg, "image/svg+xml;charset=utf-8")),
    action(`${snapshot.label} · PNG`, async () => {
      busy.hidden = false;
      const png = await mangaPagePNG(snapshot.svg);
      saveMangaDownload(`${snapshot.pageFilename}.png`, png);
    }),
    busy, error,
    el("p", { class: "w-hint", role: "presentation" }, "The HTML book includes the cover and every page. Open it to print or save as PDF."));
  content.addEventListener("keydown", event => {
    const items = controls.filter(control => !control.disabled);
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined || !items.length) return;
    event.preventDefault(); items[(next + items.length) % items.length].focus();
  });
  const bounds = trigger?.getBoundingClientRect();
  pop = popover(bounds ? bounds.left + bounds.width / 2 : window.innerWidth / 2, bounds?.bottom ?? 80, content, { trigger });
  return pop;
}

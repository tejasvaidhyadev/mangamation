import { jsPDF } from "jspdf";
import { orderedScenes } from "./model.js";
import { panelSVG } from "./art.js";

async function loadFont() {
  const response = await fetch(
    new URL("fonts/DejaVuSans.ttf", document.baseURI),
  );
  if (!response.ok)
    throw new Error(
      "The PDF font could not load. Try the offline reader’s Print / Save PDF option.",
    );
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export async function rasterizePanel(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 960;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 1600, 960);
    ctx.drawImage(image, 0, 0, 1600, 960);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** jsPDF handles fonts, text wrapping, pagination primitives, images, and serialization. */
export async function createStoryboardPDF(
  project,
  { fontData, rasterize = rasterizePanel } = {},
) {
  if (!project.scenes.some((s) => s.panels.length))
    throw new Error("Add a panel before exporting.");
  const pdf = new jsPDF({
    unit: "mm",
    format: "a4",
    compress: true,
    putOnlyUsedFonts: true,
  });
  pdf.addFileToVFS("DejaVuSans.ttf", fontData || (await loadFont()));
  pdf.addFont("DejaVuSans.ttf", "DejaVu", "normal");
  pdf.setFont("DejaVu");
  pdf.setProperties({
    title: project.title,
    subject: "Storyboard",
    creator: "Mangamation",
  });
  const margin = 18,
    width = 174,
    bottom = 278;
  let y = 20;
  const page = () => {
    pdf.addPage();
    y = 20;
  };
  function text(value, size = 10) {
    if (!value) return;
    pdf.setFontSize(size);
    for (const ch of value)
      if (
        !/\s/.test(ch) &&
        !pdf.getFont().metadata.characterToGlyph(ch.codePointAt(0))
      )
        throw new Error(
          "Some characters need a different PDF font. Export the offline reader and use its Print / Save PDF button to preserve them.",
        );
    const lines = pdf.splitTextToSize(value, width),
      height = size * 0.46;
    for (const line of lines) {
      if (y + height > bottom) page();
      pdf.text(line, margin, y);
      y += height;
    }
    y += 3;
  }
  let panelCount = 0;
  for (const scene of orderedScenes(project)) {
    for (const [index, panel] of scene.panels.entries()) {
      if (panelCount++) page();
      text(project.title, panelCount === 1 ? 22 : 12);
      if (panelCount === 1) text(project.subtitle, 11);
      y += 3;
      text(scene.title, 15);
      text(
        `Panel ${index + 1} · ${panel.status === "ready" ? "Ready" : "Draft"} · ${panel.duration}s`,
        9,
      );
      pdf.addImage(
        await rasterize(panelSVG(project, scene, panel, index)),
        "JPEG",
        margin,
        y,
        width,
        104.4,
        undefined,
        "FAST",
      );
      y += 111;
      text(panel.caption, 10);
      text(panel.dialogue, 10);
    }
  }
  const total = pdf.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    pdf.setPage(i);
    pdf.setFontSize(8);
    pdf.setTextColor(100);
    pdf.text(`Mangamation · ${i} / ${total}`, margin, 290);
  }
  return pdf;
}

import { esc } from "../art.js";
import { renderPages, renderCover } from "./manga-render.js";

/** Export the same pages shown in the Writing workspace, including approved artwork. */
export function mangaHTML(project) {
  const pages = renderPages(project, { rtl: false });
  if (!pages.length)
    throw new Error(project.scenes.length ? "Restore hidden panels before exporting manga pages." : "Add a scene before exporting manga pages.");
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(project.title)} — Manga</title>
<style>
body{margin:0;background:#e7ece9;color:#233b35;font:16px system-ui,sans-serif}
header{padding:16px;text-align:center}h1{font-size:20px;margin:0 0 8px}
main{max-width:640px;margin:auto}article{background:white;margin-bottom:24px;break-after:page}
svg{display:block;width:100%;height:auto}button{font:inherit;padding:8px 16px;cursor:pointer}
@page{size:A4;margin:0} @media print{body{background:white}header{display:none}main{max-width:none}article{margin:0;height:297mm}svg{height:100%;width:100%;object-fit:contain}}
</style></head><body><header><h1>${esc(project.title)}</h1>
<button onclick="window.print()">Print / Save as PDF</button></header>
<main>${[renderCover(project), ...pages].map((page) => `<article>${page}</article>`).join("")}</main></body></html>`;
}

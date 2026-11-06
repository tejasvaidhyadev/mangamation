import { orderedScenes } from "./model.js";
// Original SVG artwork: stable persona designs shared by graph, stager, and panels.
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function portrait(persona, { full = false, mono = false } = {}) {
  const ink = "#24262a",
    color = mono ? "#787c7b" : persona.color,
    silver = persona.hair === "long";
  const back =
    persona.hair === "long"
      ? '<path d="M27 54Q14 12 52 12Q91 12 84 70L96 117 13 117Z" fill="#c8c9c7"/>'
      : persona.hair === "bob"
        ? '<path d="M22 46Q17 13 53 12Q89 14 84 53L91 84 70 92 26 82Z" fill="#30343a"/>'
        : '<path d="M23 44L19 30 29 32 27 18 40 23 43 10 53 18 68 10 68 23 84 19 80 32 90 36 82 54Z" fill="#30343a"/>';
  return `<svg viewBox="0 0 110 ${full ? 180 : 120}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(persona.name)}"><g stroke="${ink}" stroke-width="1.5" stroke-linejoin="round">${back}<path d="M44 77L43 92 32 99 54 113 77 99 64 91 64 75" fill="#f0e5d7"/><path d="M30 92Q12 97 9 120L6 180H103L99 119Q97 98 77 92L55 104Z" fill="${color}"/><path d="M30 94L42 120 54 105 68 121 80 93" fill="${mono ? "#ccc" : "#e8e4d9"}"/><path d="M54 107V177M20 122L15 177M88 122L95 177" fill="none"/><path d="M27 47Q24 78 52 87Q80 80 81 48L73 29 38 28Z" fill="#f4ede3"/><path d="M30 55Q37 50 46 55M60 55Q68 50 75 54" fill="none" stroke-width="2"/><path d="M33 58Q39 66 44 58M62 58Q68 66 73 57" fill="#fff"/><ellipse cx="39" cy="59" rx="2.4" ry="4"/><ellipse cx="67" cy="59" rx="2.4" ry="4"/><path d="M53 59L50 69 54 70M46 76Q53 79 60 75" fill="none" stroke-width="1"/>${silver ? '<path d="M25 51Q22 18 52 17Q80 15 82 49L64 31 55 52 49 30 33 54Z" fill="#d3d4d0"/><path d="M32 34L26 94M75 34L83 102" stroke="#858980"/>' : persona.hair === "bob" ? '<path d="M25 53Q19 21 50 17Q82 14 83 51L73 43 67 30 63 49 53 31 47 51 40 35 33 55Z" fill="#30343a"/><path d="M28 27Q41 17 55 20M67 23L74 33" stroke="#777b80"/>' : '<path d="M24 48L26 30 42 21 61 23 77 28 84 43 71 39 66 52 57 35 43 50 41 37 30 53Z" fill="#30343a"/><path d="M35 27L43 24M57 26L67 31" stroke="#777b80"/>'}${persona.hair === "bob" ? `<path d="M34 88Q53 98 74 89L77 99Q55 111 32 100Z" fill="${mono ? "#4f5358" : "#b65b49"}"/><path d="M70 100L83 144 68 140 62 104" fill="${mono ? "#4f5358" : "#b65b49"}"/>` : ""}<path d="M15 137L34 141M78 141L96 136M44 126L44 146 25 143M60 126L63 145 82 143" fill="none" opacity=".5"/></g></svg>`;
}
export function scenery(type = "village") {
  const sky =
    '<path d="M0 0H800V480H0Z" fill="#eef0ec"/><path d="M0 145Q180 100 400 150T800 120V270H0Z" fill="#d4d8d1"/><path d="M0 195L120 131 265 206 390 142 520 216 680 133 800 192V370H0Z" fill="#b7bdb4" stroke="#5a635b" stroke-width="2"/>';
  if (type === "blank")
    return '<rect width="800" height="480" fill="#f7f7f0"/>';
  if (type === "forest")
    return `${sky}<path d="M0 300Q240 220 400 292T800 270V480H0" fill="#d9dccf"/><path d="M470 265L330 480H700L501 265" fill="#f5f2e6" stroke="#6b7266" stroke-width="2"/>${[20, 110, 210, 660, 740, 790].map((x, i) => `<g transform="translate(${x} ${(i % 2) * 28})"><path d="M-10 365L-5 30H13L28 370" fill="#6d7669" stroke="#29392e" stroke-width="3"/><path d="M-82 170L0 5 85 164 38 152 98 235 23 221 91 293-66 287-18 223-80 233-33 168Z" fill="${i % 2 ? "#7b8879" : "#a3ad9a"}" stroke="#394c3d" stroke-width="2"/><path d="M0 90V300M-32 160L0 179 41 153M-40 221L0 242 56 213" fill="none" stroke="#53644f"/></g>`).join("")}<path d="M0 390L55 370 115 402 170 372M620 398L680 379 750 405 800 380" fill="none" stroke="#626f58" stroke-width="3"/>`;
  if (type === "station")
    return `<rect width="800" height="480" fill="#e1e4df"/><path d="M0 0L800 0 630 150 170 150Z" fill="#717873" stroke="#292f2c" stroke-width="4"/><path d="M0 125L800 125M170 0V320M630 0V320M0 310H800" stroke="#323a34" stroke-width="9"/><path d="M0 340H800V480H0" fill="#a6aca3"/><path d="M340 320L130 480M440 320L640 480M0 380H800M0 419H800" stroke="#39423a" stroke-width="5"/><rect x="290" y="125" width="220" height="54" fill="#fff" stroke="#303b31" stroke-width="4"/><text x="400" y="160" text-anchor="middle" fill="#28382c" font-size="24" font-family="serif">STATION</text>`;
  if (type === "rooftop" || type === "city")
    return `<rect width="800" height="480" fill="#e0e4df"/><circle cx="640" cy="87" r="42" fill="#fff"/>${Array.from({ length: 13 }, (_, i) => `<path d="M${i * 68} 380V${130 + ((i * 53) % 170)}h60V380" fill="${i % 2 ? "#9ca59a" : "#c0c6bc"}" stroke="#505e52" stroke-width="2"/>${Array.from({ length: 6 }, (_, j) => `<rect x="${i * 68 + 13 + (j % 2) * 24}" y="${170 + ((i * 53) % 170) + Math.floor(j / 2) * 27}" width="10" height="13" fill="#f4f4dc"/>`).join("")}`).join("")}<path d="M0 380H800V480H0" fill="#b7bdb4"/><path d="M0 360H800M0 315H800${Array.from({ length: 14 }, (_, i) => `M${i * 64} 315V406`).join("")}" fill="none" stroke="#3b4a40" stroke-width="4"/>`;
  return `${sky}<path d="M0 321H800V480H0" fill="#d9d7c9"/><path d="M360 240L240 480H650L465 240" fill="#f4efdf" stroke="#85877a" stroke-width="2"/><path d="M0 80L303 105V327H0ZM518 105L800 76V329H518Z" fill="#c4c6ba" stroke="#3b453d" stroke-width="4"/><path d="M270 332V153Q400-30 550 150V332H500V161Q405 53 320 162V332Z" fill="#d4d3c4" stroke="#414b40" stroke-width="4"/><path d="M272 121L549 118M287 96L535 95M305 70L513 69M286 168H320M500 168H548M272 210H320M500 210H548M272 255H320M500 255H548M272 300H320M500 300H548" stroke="#6f7768" stroke-width="2"/>${[50, 110, 170, 230].map((y, i) => `<path d="M0 ${y + 70}H270M550 ${y + 70}H800M${(i % 2) * 50 + 40} ${y + 70}V${y + 130}M${(i % 2) * 50 + 140} ${y + 70}V${y + 130}M${(i % 2) * 50 + 600} ${y + 70}V${y + 130}M${(i % 2) * 50 + 710} ${y + 70}V${y + 130}" stroke="#969c8b" fill="none"/>`).join("")}<path d="M0 355L30 332 38 355 70 321 75 355M660 365L680 345 695 366 713 337 735 369" stroke="#667553" stroke-width="3" fill="none"/>`;
}
export function backgroundSVG(type) {
  return `<svg viewBox="0 0 800 480" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(type)} background">${scenery(type)}</svg>`;
}
export function wrapText(text, width = 42, maximum = 4) {
  const words = String(text).split(/\s+/),
    lines = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > width && line) {
      lines.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maximum) {
    lines.length = maximum;
    lines[maximum - 1] = lines[maximum - 1].slice(0, width - 1) + "…";
  }
  return lines;
}
function panelLettering(panel) {
  const speech = wrapText(panel.dialogue, 31, 3);
  const caption = wrapText(panel.caption, 83, 2);
  return `${speech.length ? `<path d="M450 24H760V${50 + speech.length * 29}H560L527 ${80 + speech.length * 29} 536 ${50 + speech.length * 29}H450Z" fill="white" stroke="#222" stroke-width="3"/>${speech.map((l, i) => `<text x="605" y="${56 + i * 29}" text-anchor="middle" font-family="Georgia,serif" font-size="23" fill="#222">${esc(l)}</text>`).join("")}` : ""}${caption.length ? `<rect x="20" y="${452 - caption.length * 25}" width="760" height="${15 + caption.length * 25}" fill="#fffdf1" stroke="#333" stroke-width="2"/>${caption.map((l, i) => `<text x="34" y="${477 - caption.length * 25 + i * 25}" font-family="Georgia,serif" font-size="19" fill="#222">${esc(l)}</text>`).join("")}` : ""}`;
}
export function panelSVG(project, scene, panel, index = 0) {
  const asset = project.assets?.[panel.artwork];
  if (asset || panel.illustration === false) {
    return `<svg class="manga-art" viewBox="0 0 800 480" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(scene.title)} — panel ${index + 1}"><rect width="800" height="480" fill="#edece5"/>${asset ? `<image href="${esc(asset.data)}" x="0" y="0" width="800" height="480" preserveAspectRatio="xMidYMid meet"/>` : `<path d="M360 190h80v64h-80zM360 242l24-24 18 18 14-12 24 22" fill="none" stroke="#a4aaa0" stroke-width="3"/><text x="400" y="290" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#6b756d">Artwork to come</text>`}${panelLettering(panel)}</svg>`;
  }
  const people = (panel.cast || scene.cast)
    .map((id) => project.personas.find((p) => p.id === id))
    .filter(Boolean);
  const focus = people.find((p) => p.id === panel.focus) || people[0];
  const visible = panel.shot === "close" ? [focus].filter(Boolean) : people;
  const characters = visible
    .map((p, i) => {
      const placement = scene.placements.find((v) => v.id === p.id) || {
        x: 20 + i * 27,
        y: 30,
        scale: 1,
      };
      const w =
        panel.shot === "close"
          ? 380
          : panel.shot === "wide"
            ? 145 * placement.scale
            : 230 * placement.scale;
      const x =
        panel.shot === "close"
          ? 220
          : panel.shot === "wide"
            ? placement.x * 6.3
            : 80 + i * 250;
      const y =
        panel.shot === "close"
          ? 70
          : panel.shot === "wide"
            ? 150 + placement.y
            : 120;
      return `<g transform="translate(${x} ${y}) scale(${w / 110})">${portrait(
        p,
        { full: true, mono: true },
      )
        .replace(/<svg[^>]*>/, "")
        .replace("</svg>", "")}</g>`;
    })
    .join("");
  const drawing = scene.strokes
    .map(
      (st) =>
        `<polyline points="${st.map(([x, y]) => `${x * 8},${y * 4.8}`).join(" ")}" fill="none" stroke="#383c34" stroke-width="2" stroke-linecap="round"/>`,
    )
    .join("");
  return `<svg class="manga-art" viewBox="0 0 800 480" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(scene.title)} — ${esc(panel.shot)} panel ${index + 1}"><defs><pattern id="tone-${esc(panel.id)}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".65" fill="#000" opacity=".16"/></pattern><filter id="mono-${esc(panel.id)}"><feColorMatrix type="saturate" values="0"/></filter></defs><g filter="url(#mono-${esc(panel.id)})">${scenery(scene.background)}${characters}${drawing}<rect width="800" height="480" fill="url(#tone-${esc(panel.id)})"/></g>${panelLettering(panel)}<rect x="2" y="2" width="796" height="476" fill="none" stroke="#252525" stroke-width="5"/></svg>`;
}
export function readerHTML(project) {
  const panels = orderedScenes(project).flatMap((s) =>
    s.panels.map((p, i) => ({ scene: s, panel: p, index: i })),
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><title>${esc(project.title)} — Mangamation</title><style>body{margin:0;background:#edece6;color:#242725;font:16px system-ui}header{padding:30px;text-align:center}h1{font:40px Georgia;margin:0 0 10px}main{max-width:850px;margin:auto;padding:0 20px 80px}article{background:white;padding:12px;margin-bottom:25px;break-inside:avoid;overflow:hidden}svg{display:block;width:100%;height:auto}h2{font-size:15px;margin:0 0 10px}p{white-space:pre-wrap;font:17px/1.6 Georgia}nav{display:flex;justify-content:center;gap:12px;padding:15px}button{border:1px solid #abb7ad;background:white;border-radius:8px;padding:10px 20px;cursor:pointer}body.playing article{display:none}body.playing article.active{display:block}body.playing article.active svg{animation-duration:var(--duration);animation-timing-function:linear;animation-fill-mode:forwards}body.playing .push-in svg{animation-name:push}body.playing .pan-left svg{animation-name:left}body.playing .pan-right svg{animation-name:right}@keyframes push{to{transform:scale(1.12)}}@keyframes left{from{transform:scale(1.12) translateX(3%)}to{transform:scale(1.12) translateX(-3%)}}@keyframes right{from{transform:scale(1.12) translateX(-3%)}to{transform:scale(1.12) translateX(3%)}}@media print{nav{display:none}article{display:block!important}}@media(prefers-reduced-motion:reduce){svg{animation:none!important}}</style></head><body><header><h1>${esc(project.title)}</h1><div>${esc(project.subtitle)}</div><nav><button id="play">Play animation</button><button id="stop">Read all panels</button><button id="print">Print / Save PDF</button></nav><small id="status" aria-live="polite">Created with Mangamation · Scenes</small></header><main>${panels.map(({ scene: s, panel: p, index: i }) => `<article class="${esc(p.motion)}" data-duration="${p.duration}" style="--duration:${p.duration}s"><h2>${esc(s.title)} · Panel ${i + 1} · Track ${s.track + 1}</h2>${panelSVG(project, s, p, i)}${p.dialogue ? `<p>${esc(p.dialogue)}</p>` : ""}${p.caption ? `<p>${esc(p.caption)}</p>` : ""}</article>`).join("")}</main><script>const items=[...document.querySelectorAll('article')];let timer,index=0;function stop(){clearTimeout(timer);document.body.classList.remove('playing');document.getElementById('play').textContent='Play animation';document.getElementById('status').textContent='Created with Mangamation · Scenes';}function show(){items.forEach((e,i)=>e.classList.toggle('active',i===index));document.getElementById('status').textContent='Panel '+(index+1)+' of '+items.length;timer=setTimeout(()=>{index++;if(index>=items.length)stop();else show();},Number(items[index].dataset.duration)*1000);}document.getElementById('play').onclick=()=>{if(!items.length)return;if(document.body.classList.contains('playing')){stop();return;}index=0;document.body.classList.add('playing');document.getElementById('play').textContent='Stop animation';show();};document.getElementById('stop').onclick=stop;document.getElementById('print').onclick=()=>window.print();</script></body></html>`;
}

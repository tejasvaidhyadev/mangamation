import { esc } from "../art.js";
import { sketchLabels, strokeBounds } from "./sketch-labels.js";
import { imageUseValue } from "./board-image-roles.js";

export const boardOnlyImage = (scene, image) => imageUseValue(scene, image) === "reference";

const clean = value => String(value || "").normalize("NFKC").replace(/[_-]+/g, " ").trim();
const filename = asset => clean(asset?.name?.replace(/\.[a-z0-9]{2,5}$/i, ""));
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function namesPerson(label, name) {
  const text = clean(label).toLocaleLowerCase(), person = clean(name).toLocaleLowerCase();
  if (!person) return false;
  if (person.length === 1) return text === person || new RegExp(`(?:persona|character)\\s+${escaped(person)}(?:$|[^\\p{L}\\p{N}])|(?:^|[^\\p{L}\\p{N}])${escaped(person)}\\s+(?:portrait|drawing|reference)`, "u").test(text);
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped(person)}(?:$|[^\\p{L}\\p{N}])`, "u").test(text);
}

/** One source of truth for the portraits shown on the board and sent to Build. */
export function resolveSceneReferences(project, scene) {
  const cast = (scene?.cast || []).map(id => project.personas.find(p => p.id === id)).filter(Boolean);
  const assignments = (scene?.board?.images || []).map(image => {
    const asset = project.assets?.[image.asset];
    const base = { imageId: image.id, assetId: image.asset, data: asset?.data, source: "auto" };
    if (boardOnlyImage(scene, image)) return { ...base, kind: "reference", source: "explicit", reason: "Board only; not sent to Build manga." };
    if (!asset?.data) return { ...base, kind: "unassigned", reason: "Image is missing." };
    if (image.id === scene?.backgroundImage) return { ...base, kind: "setting", source: "explicit", reason: "Assigned setting image." };
    if (image.link?.kind === "persona") return cast.some(p => p.id === image.link.id)
      ? { ...base, kind: "persona", personaId: image.link.id, source: "explicit", reason: "Assigned character drawing." }
      : { ...base, kind: "unassigned", source: "explicit", reason: "This character is not in this scene." };
    if (image.link?.kind === "card" && image.link.id === "background") return { ...base, kind: "setting", source: "explicit", reason: "Assigned setting image." };
    if (image.link) return { ...base, kind: "reference", source: "explicit", reason: "Pinned elsewhere; not used as a character or setting." };
    const labels = [image.caption, filename(asset)];
    const matched = cast.filter(p => labels.some(label => namesPerson(label, p.name)));
    if (matched.length > 1) return { ...base, kind: "ambiguous", personaIds: matched.map(person => person.id), reason: "Names more than one character. Choose who this drawing is for." };
    if (matched.length === 1) return { ...base, kind: "persona", personaId: matched[0].id, reason: `Matched ${matched[0].name} by name.` };
    if (labels.some(label => /\b(background|setting|location|environment|backdrop|scenery)\b/i.test(clean(label)))) return { ...base, kind: "setting", reason: "Matched a setting label." };
    const absent = project.personas.filter(person => !cast.some(selected => selected.id === person.id) && labels.some(label => namesPerson(label, person.name)));
    if (absent.length > 1) return { ...base, kind: "ambiguous", personaIds: absent.map(person => person.id), reason: "Names characters not selected for this scene." };
    if (absent.length === 1) return { ...base, kind: "reference", personaId: absent[0].id, reason: "This character is not selected for this scene; not sent to Build manga." };
    return { ...base, kind: "unassigned", reason: "Choose a character or Setting to use this image." };
  });
  const characters = [];
  const choose = candidates => {
    const explicit = candidates.filter(item => item.source === "explicit");
    const pool = explicit.length ? explicit : candidates;
    const unique = [...new Map(pool.map(item => [item.data || item.assetId, item])).values()];
    if (unique.length > 1) {
      for (const item of pool) { item.subjectKind = item.kind; item.kind = "ambiguous"; item.reason = "Several drawings match. Choose which one to use."; }
      return null;
    }
    const chosen = unique[0];
    for (const item of candidates) if (item !== chosen) {
      item.subjectKind = item.kind; item.kind = "reference";
      item.reason = "Another drawing is assigned to this subject.";
    }
    return chosen || null;
  };
  for (const person of cast) {
    const selected = choose(assignments.filter(item => item.kind === "persona" && item.personaId === person.id));
    if (selected) characters.push({ ...selected });
  }
  let setting = null;
  const background = scene?.board?.images?.find(image => image.id === scene.backgroundImage && image.referenceOnly !== true);
  const locationId = background?.asset || scene?.settingImage;
  const location = project.assets?.[locationId];
  if (location?.data) {
    setting = { assetId: locationId, data: location.data, source: "explicit", ...(background ? { imageId: background.id } : {}) };
    for (const item of assignments.filter(item => item.kind === "setting" && item.imageId !== background?.id)) { item.subjectKind = "setting"; item.kind = "reference"; item.reason = "The Setting card supplies this scene’s location."; }
  } else setting = choose(assignments.filter(item => item.kind === "setting"));
  const notes = (scene?.board?.notes || []).filter(note => ["note", "prop", "outfit", "place"].includes(note.kind || "note") &&
      (note.link?.kind !== "persona" || cast.some(person => person.id === note.link.id)))
    .map(note => {
      const text = String(note.text || "").trim();
      if (!text) return "";
      const person = note.link?.kind === "persona" && cast.find(p => p.id === note.link.id);
      const label = note.kind === "prop" ? "Prop" : note.kind === "outfit" ? "Outfit" : note.kind === "place" ? "Place detail" : "Scene note";
      return `${label}${person ? ` for ${person.name}` : ""}: ${text}`;
    }).filter(Boolean);
  return { characters, setting, assignments, unassigned: assignments.filter(item => ["unassigned", "ambiguous"].includes(item.kind)), notes };
}

/** Only authored references relevant to this shot may block its request. */
export function sceneReferenceIssues(project, scene, personaIds = scene?.cast || []) {
  const resolved = resolveSceneReferences(project, scene), issues = [];
  for (const image of scene?.board?.images || []) {
    if (boardOnlyImage(scene, image)) continue;
    const assignment = resolved.assignments.find(entry => entry.imageId === image.id);
    const setting = image.id === scene.backgroundImage || image.link?.kind === "card" && image.link.id === "background";
    const people = setting ? [] : image.link?.kind === "persona" ? [image.link.id] :
      assignment?.personaIds || (assignment?.personaId ? [assignment.personaId] : project.personas
        .filter(person => [image.caption, filename(project.assets?.[image.asset])].some(label => namesPerson(label, person.name))).map(person => person.id));
    if (people.length && !people.some(id => personaIds.includes(id))) continue;
    const label = setting || assignment?.subjectKind === "setting" ? "Setting image" : people.length
      ? `Drawing for ${people.map(id => project.personas.find(person => person.id === id)?.name || id).join(" / ")}` : "Scene reference";
    const address = { imageId: image.id, label, ...(people.length ? { personaIds: people } : {}) };
    if (!project.assets?.[image.asset]?.data) issues.push({ ...address, reason: "The image is missing. Upload it again or remove its card." });
    else if (assignment?.kind === "ambiguous") issues.push({ ...address, reason: assignment.reason });
  }
  if (scene?.settingImage && !project.assets?.[scene.settingImage]?.data && !resolved.setting)
    issues.push({ label: "Setting image", reason: "The assigned image is missing. Upload it again or clear the setting image." });
  return issues;
}

/** A compact, deterministic guide: staging on the left, the author's sketch on the right. */
export function renderStagingGuide(project, scene) {
  if (!scene) return null;
  const cast = (scene.cast || []).map(id => project.personas.find(p => p.id === id)).filter(Boolean);
  const strokes = (scene.strokes || []).filter(line => line.length > 1);
  if (!cast.length && !strokes.length) return null;
  const width = strokes.length ? 1024 : 512, height = 560;
  const people = cast.map((person, i) => {
    const place = scene.placements?.find(v => v.id === person.id) || { x: 20 + i * 20, y: 50 };
    const x = 45 + Math.max(0, Math.min(100, place.x)) * 4.2;
    const y = 100 + Math.max(0, Math.min(100, place.y)) * 3.5;
    const face = scene.expressions?.[person.id];
    return `<g><circle cx="${x}" cy="${y}" r="${14 * Math.max(0.3, Math.min(3, place.scale || 1))}" fill="#c9dfd8" stroke="#263e37" stroke-width="2"/><text x="${x}" y="${y + 34}" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#182e27">${esc(person.name.slice(0, 40))}</text>${face ? `<text x="${x}" y="${y + 53}" text-anchor="middle" font-family="sans-serif" font-size="13">${esc(face)}</text>` : ""}</g>`;
  }).join("");
  let sketch = "";
  if (strokes.length) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sourceHash = 2166136261;
    for (const line of strokes) {
      sourceHash = Math.imul(sourceHash ^ line.length, 16777619);
      for (const [x,y] of line) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        for (const char of `${x},${y};`) sourceHash = Math.imul(sourceHash ^ char.charCodeAt(0), 16777619);
      }
    }
    const scale = Math.min(420 / Math.max(1, maxX - minX), 390 / Math.max(1, maxY - minY));
    const px = x => (558 + (420 - (maxX - minX) * scale) / 2 + (x - minX) * scale).toFixed(2);
    const py = y => (100 + (390 - (maxY - minY) * scale) / 2 + (y - minY) * scale).toFixed(2);
    const perLine = Math.max(2, Math.floor(6000 / strokes.length));
    const sampled = line => line.length <= perLine ? line : Array.from({length:perLine}, (_,i) => line[Math.round(i * (line.length - 1) / (perLine - 1))]);
    const labels = sketchLabels(scene).map((label, i) => {
      const bounds = strokeBounds(scene, label.strokes);
      if (!bounds) return "";
      const x = px(bounds.left), y = Math.max(75, Number(py(bounds.top)) - 12);
      return `<g><rect x="${Number(x)-14}" y="${y-12}" width="28" height="24" fill="#eef4ed" stroke="#25594d"/><text x="${x}" y="${y+6}" text-anchor="middle" font-family="sans-serif" font-size="17">${i+1}</text></g>`;
    }).join("");
    sketch = `<metadata>sketch-${(sourceHash >>> 0).toString(16)}</metadata><path d="M512 25V535" stroke="#aaa"/><text x="768" y="48" text-anchor="middle" font-family="sans-serif" font-size="22">Author’s action sketch</text>` + strokes.map(line => `<polyline points="${sampled(line).map(([x,y]) => `${px(x)},${py(y)}`).join(" ")}" fill="none" stroke="#1e342d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("") + labels;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="white"/><text x="256" y="48" text-anchor="middle" font-family="sans-serif" font-size="22">Scene staging — not character appearance</text><text x="256" y="78" text-anchor="middle" font-family="sans-serif" font-size="15">Top: farther away · Bottom: nearer the camera</text><rect x="24" y="90" width="464" height="420" rx="4" fill="#f4f7f5" stroke="#ccc"/>${people}${sketch}<text x="24" y="543" font-family="sans-serif" font-size="14">Use character reference drawings for appearance. Do not copy these labels into the manga.</text></svg>`;
}

/** Rasterize only the generated guide; user-supplied image bytes remain unchanged. */
export async function rasterizeStagingGuide(svg) {
  if (!svg) return null;
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = picture.naturalWidth; canvas.height = picture.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The staging guide could not be prepared. Try building again.");
    context.drawImage(picture, 0, 0);
    return canvas.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}

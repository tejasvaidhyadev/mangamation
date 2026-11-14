// Black-and-white manga drawing primitives for the Writing view's manga preview:
// characters (bust, full figure, back view, silhouette) with expressions, hands,
// screentones, focus and speed lines, settings, captions and speech balloons.
// Every persona is drawn from its single definition (hair, description, order),
// so A looks like A in every panel.

const INK = "#161618";
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Deterministic pseudo-random numbers from a string seed. */
export function rng(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Screentone patterns shared by a page. */
export function toneDefs(id) {
  return `<pattern id="${id}-dots" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#fff"/><circle cx="3.5" cy="3.5" r="1.45" fill="${INK}"/></pattern>
<pattern id="${id}-dots-light" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#fff"/><circle cx="3.5" cy="3.5" r=".9" fill="${INK}"/></pattern>
<pattern id="${id}-dots-dark" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${INK}"/><circle cx="3" cy="3" r="1.3" fill="#fff"/></pattern>
<pattern id="${id}-lines" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><rect width="6" height="6" fill="#fff"/><path d="M0 3H6" stroke="${INK}" stroke-width="1.6"/></pattern>
<pattern id="${id}-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><rect width="5" height="5" fill="#fff"/><path d="M0 2.5H5" stroke="${INK}" stroke-width=".9"/></pattern>
<linearGradient id="${id}-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient>
<linearGradient id="${id}-gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
<linearGradient id="${id}-gu" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
<radialGradient id="${id}-gr" cx=".5" cy=".5" r=".6"><stop offset=".25" stop-color="#000"/><stop offset="1" stop-color="#fff"/></radialGradient>
<mask id="${id}-fade-down" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#${id}-gd)"/></mask>
<mask id="${id}-fade-up" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#${id}-gu)"/></mask>
<mask id="${id}-vignette" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#${id}-gr)"/></mask>
<filter id="${id}-gray"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope="1.08" intercept=".04"/><feFuncG type="linear" slope="1.08" intercept=".04"/><feFuncB type="linear" slope="1.08" intercept=".04"/></feComponentTransfer></filter>`;
}

// ------------------------------------------------------------------ looks
/** A persona's look, derived once from its definition. */
export function lookOf(persona, index) {
  const d = `${persona.description || ""} ${persona.role || ""}`.toLowerCase();
  const hairTone = /\b(silver|white|blond|blonde|pale|grey|gray|light)[- ]?hair/.test(d) || /\bsilver\b/.test(d)
    ? "white"
    : /\b(dark|black)\b/.test(d) ? "black" : ["black", "tone", "black", "white", "tone"][index % 5];
  return {
    hair: ["short", "bob", "long"].includes(persona.hair) ? persona.hair : "short",
    hairTone,
    clothes: ["dots", "dark", "lines", "white", "dots"][index % 5],
    scarf: /scarf/.test(d),
    coat: /\b(coat|cloak|jacket)\b/.test(d),
    glasses: /glasses/.test(d),
  };
}
export const palette = (id) => ({ id, ...fills(id) });
const fills = (id) => ({
  dots: `url(#${id}-dots)`, light: `url(#${id}-dots-light)`, darkdots: `url(#${id}-dots-dark)`,
  lines: `url(#${id}-lines)`, hatch: `url(#${id}-hatch)`, dark: "#3b3b3e", black: INK, white: "#fff",
});
function hairFill(look, f) {
  return look.hairTone === "black" ? f.black : look.hairTone === "tone" ? f.dots : f.white;
}
function clothesFill(look, f) {
  return { dots: f.dots, dark: f.dark, lines: f.lines, white: f.white }[look.clothes] || f.white;
}

// ------------------------------------------------------------------ people
// Drawn in the three-quarter view manga uses for most shots, facing right (flip
// for left): contour lines heavier than inner lines, hair in clumps with a shine
// band, large eyes with two highlights, a toned shadow under the hair and jaw.
// Local box 240 × 300 for a bust; the head sits around (124, 110).
const K = (w) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const FACE = "M72 112C68 70 94 40 128 38C164 36 192 62 192 100C192 112 190 120 188 127C192 136 190 147 183 155C173 172 161 186 147 194C137 198 126 196 116 188C99 176 85 158 79 140C75 130 73 122 72 112Z";
const EAR = `<path d="M82 122C66 113 58 136 69 149C73 155 81 155 85 150" fill="#fff" ${K(2.6)}/><path d="M76 129C69 133 71 143 77 145" fill="none" ${K(1.4)}/>`;

function hairShapes(look) {
  // [back mass drawn behind the face, front mass drawn over it, strand lines]
  if (look.hair === "bob")
    return [
      "M58 178C36 128 50 46 124 34C190 26 214 76 204 126L200 156C196 166 186 164 184 152L186 116Z",
      "M54 150C46 96 74 42 128 38C176 34 204 64 204 108L198 132L188 108L178 118L170 100L160 114L150 98L140 112L130 96L118 110L108 96L98 112L90 100L86 132C86 156 80 172 66 180C58 168 54 160 54 150Z",
      "M96 52Q118 44 142 48M150 50Q172 58 184 76M74 92Q70 120 74 150M190 112Q196 128 194 146M110 60Q104 80 106 96M132 52Q130 76 128 94M160 58Q164 76 160 96",
    ];
  if (look.hair === "long")
    return [
      "M60 120C32 190 40 250 22 300H124C110 252 98 206 96 164ZM186 128C200 180 196 232 210 280L190 282C182 236 180 186 174 140Z",
      "M58 128C50 76 82 38 130 36C178 34 206 68 200 116L194 104L186 120L178 98L166 116L158 94L146 112L136 92L124 110L112 94L100 112L92 98L84 122L76 150C70 146 62 140 58 128Z",
      "M92 56Q120 44 150 50M158 54Q182 64 192 92M66 140Q56 200 44 280M188 140Q192 200 200 270M112 60Q106 80 108 96M138 54Q136 76 134 92M80 160Q72 220 66 290",
    ];
  return [
    "M62 132L46 116L60 108L44 90L62 84L54 62L78 64L78 42Z",
    "M72 120Q52 114 40 96Q56 96 60 90Q42 76 34 56Q56 62 66 64Q58 44 62 24Q80 38 90 44Q94 22 110 10Q118 28 124 34Q140 16 164 12Q156 28 158 38Q180 30 202 38Q188 50 186 58Q204 64 214 80Q196 82 192 88Q202 102 200 120Q188 106 182 100Q180 114 172 124Q168 108 160 98Q156 112 146 120Q142 104 136 96Q128 108 118 114Q116 100 110 92Q102 104 92 110Q92 98 88 90Q82 104 80 118Z",
    "M70 66Q84 76 92 90M96 46Q104 64 108 82M128 34Q132 54 130 76M158 32Q154 50 150 70M186 56Q176 66 170 84M58 92Q72 98 80 106M196 88Q190 98 186 108",
  ];
}

function eyes(emotion, f, look) {
  const out = [];
  const fem = look.hair !== "short";
  const one = (cx, cy, s) => {
    // s: horizontal squeeze (the far eye is narrower in a three-quarter view)
    const X = (dx) => (cx + dx * s).toFixed(1);
    if (emotion === "grin")
      return `<path d="M${X(-17)} ${cy + 4}Q${cx} ${cy - 14} ${X(17)} ${cy + 4}" fill="none" ${K(5)}/>`;
    if (emotion === "smile" && s < 1 && false) return "";
    const lid = (top) => `<path d="M${X(-19)} ${cy - 2}C${X(-13)} ${cy - top} ${X(8)} ${cy - top - 3} ${X(20)} ${cy - 11}L${X(23)} ${cy - 15}L${X(21)} ${cy - 6}C${X(10)} ${cy - top + 4} ${X(-9)} ${cy - top + 6} ${X(-17)} ${cy + 1}Z" fill="${INK}"/>${fem ? `<path d="M${X(20)} ${cy - 11}L${X(28)} ${cy - 13}M${X(19)} ${cy - 7}L${X(26)} ${cy - 5}" ${K(2.4)}/>` : ""}`;
    const lower = `<path d="M${X(-11)} ${cy + 19}Q${cx} ${cy + 22} ${X(13)} ${cy + 17}" fill="none" ${K(1.6)}/>`;
    if (emotion === "angry" || emotion === "menace") {
      const flat = `<path d="M${X(-20)} ${cy - 2}L${X(22)} ${cy - 8}L${X(22)} ${cy - 3}L${X(-18)} ${cy + 3}Z" fill="${INK}"/>`;
      const iris = `<ellipse cx="${X(2)}" cy="${cy + 8}" rx="${(7 * s).toFixed(1)}" ry="8" fill="${INK}"/><circle cx="${X(4)}" cy="${cy + 6}" r="2" fill="#fff"/>`;
      return iris + flat + `<path d="M${X(-10)} ${cy + 17}Q${cx} ${cy + 19} ${X(12)} ${cy + 15}" fill="none" ${K(1.6)}/>`;
    }
    if (emotion === "shock") {
      return `<ellipse cx="${X(1)}" cy="${cy + 5}" rx="${(15 * s).toFixed(1)}" ry="17" fill="#fff" ${K(1.8)}/><ellipse cx="${X(1)}" cy="${cy + 6}" rx="${(4.5 * s).toFixed(1)}" ry="5.5" fill="${INK}"/>${lid(18)}`;
    }
    const tall = emotion === "sad" ? 14 : 16;
    const iris = `<ellipse cx="${X(1)}" cy="${cy + 5}" rx="${(11.5 * s).toFixed(1)}" ry="${tall}" fill="${INK}"/><ellipse cx="${X(1)}" cy="${cy + 13}" rx="${(8 * s).toFixed(1)}" ry="6" fill="url(#${f.id}-dots-dark)"/>`;
    const shine = `<circle cx="${X(5)}" cy="${cy - 1}" r="${emotion === "sad" ? 5 : 4.4}" fill="#fff"/><circle cx="${X(-4)}" cy="${cy + 12}" r="2" fill="#fff"/>${emotion === "sad" ? `<circle cx="${X(-2)}" cy="${cy + 4}" r="1.6" fill="#fff"/>` : ""}`;
    const top = emotion === "determined" ? 14 : emotion === "sad" ? 18 : 20;
    return iris + shine + lid(top) + lower;
  };
  out.push(one(120, 127, 1), one(163, 125, 0.64));
  return out.join("");
}
function brows(emotion, halo) {
  const b = (pts, w = 3.2) => (halo ? `<path d="${pts}" fill="none" stroke="#fff" stroke-width="${w + 4}" stroke-linecap="round"/>` : "") + `<path d="${pts}" fill="none" ${K(w)}/>`;
  if (emotion === "angry" || emotion === "menace") return b("M102 96Q120 100 134 110") + b("M152 108Q162 100 172 98", 2.8);
  if (emotion === "determined") return b("M102 100Q118 100 134 106") + b("M152 104Q162 99 172 99", 2.8);
  if (emotion === "sad") return b("M104 104Q118 96 134 94") + b("M152 94Q160 96 170 102", 2.8);
  if (emotion === "shock") return b("M102 96Q118 86 134 92") + b("M152 90Q162 86 172 92", 2.8);
  return b("M102 102Q118 94 134 98") + b("M152 96Q162 92 172 96", 2.8);
}
function mouth(emotion, f) {
  const m = {
    neutral: `<path d="M150 172Q158 174 166 171" fill="none" ${K(2.2)}/>`,
    smile: `<path d="M146 168Q157 180 168 167" fill="none" ${K(2.4)}/>`,
    grin: `<path d="M144 166Q158 186 170 164Z" fill="${INK}" ${K(2)}/><path d="M150 176Q158 182 165 174" fill="#fff"/>`,
    angry: `<path d="M146 176Q156 168 168 174" fill="none" ${K(2.6)}/><path d="M150 174L166 172" stroke="#fff" stroke-width="0"/>`,
    menace: `<path d="M146 174Q158 178 168 166" fill="none" ${K(2.6)}/><path d="M164 168l4 -4" ${K(1.6)}/>`,
    shock: `<ellipse cx="158" cy="176" rx="6" ry="9" fill="${INK}"/>`,
    determined: `<path d="M148 174H168" fill="none" ${K(2.8)}/>`,
    sad: `<path d="M148 178Q158 170 168 177" fill="none" ${K(2.2)}/>`,
  };
  return m[emotion] || m.neutral;
}

export function bust(look, f, { emotion = "neutral", silhouette = false, headOnly = false } = {}) {
  const hf = silhouette ? INK : hairFill(look, f);
  const sk = silhouette ? INK : "#fff";
  const cf = silhouette ? INK : clothesFill(look, f);
  const [backHair, frontHair, strands] = hairShapes(look);
  const parts = [];
  // hair behind the head and shoulders
  if (look.hair === "long" && !headOnly) parts.push(`<path d="${backHair}" fill="${hf}" ${K(2.8)}/>`);
  if (look.hair === "long" && headOnly) parts.push(`<path d="M60 120C40 170 44 210 40 240H130C118 210 104 190 100 164Z" fill="${hf}" ${K(2.8)}/>`);
  if (look.hair === "bob") parts.push(`<path d="${backHair}" fill="${hf}" ${K(2.8)}/>`);
  // shoulders and clothes, turned with the head
  if (!headOnly) {
    parts.push(`<path d="M6 300C12 262 42 238 94 225L106 222C122 233 142 233 156 224L168 227C206 238 228 264 234 300Z" fill="${cf}" ${K(3)}/>`);
    if (!silhouette) {
      parts.push(`<path d="M6 300C12 266 36 244 70 232C60 256 56 280 58 300Z" fill="url(#${f.id}-hatch)" opacity=".75"/>`);
      parts.push(`<path d="M106 222L130 256L156 224" fill="#fff" ${K(2.4)}/><path d="M118 238L130 256L142 238" fill="none" ${K(1.4)}/>`);
      if (look.coat) parts.push(`<path d="M100 224L86 282L120 252ZM160 226L176 284L142 252Z" fill="#fff" ${K(2.4)}/><path d="M130 258V300" fill="none" ${K(2)}/>`);
      parts.push(`<path d="M60 262Q72 276 70 296M196 258Q186 274 190 296" fill="none" ${K(1.4)}/>`);
    }
  }
  // neck with the shadow under the jaw
  parts.push(`<path d="M104 166L99 226C116 238 140 238 156 226L151 182Z" fill="${sk}" ${K(2.6)}/>`);
  if (!silhouette) parts.push(`<path d="M104 176C118 194 136 198 151 188L152 204C134 212 116 206 103 194Z" fill="url(#${f.id}-dots)" opacity=".9"/>`);
  if (look.scarf && !headOnly)
    parts.push(`<path d="M92 214C114 232 146 234 168 214L174 236C150 256 108 254 86 234Z" fill="${silhouette ? INK : f.dark}" ${K(2.6)}/><path d="M150 240L166 296L146 300L136 246Z" fill="${silhouette ? INK : f.dark}" ${K(2.4)}/>${silhouette ? "" : `<path d="M100 226Q128 242 160 226" fill="none" stroke="#fff" stroke-width="1.6" opacity=".6"/>`}`);
  // face and ear
  parts.push(`<path d="${FACE}" fill="${sk}" ${K(3)}/>`);
  if (!silhouette) parts.push(EAR);
  if (silhouette) {
    parts.push(`<path d="M110 124L138 128L112 133Z M160 126L180 122L178 131Z" fill="#fff"/>`);
  } else {
    // toned shadow where the hair overhangs the face
    parts.push(`<path d="M80 104C110 118 160 116 190 106L190 114C160 126 108 128 78 114Z" fill="url(#${f.id}-dots-light)" opacity=".9"/>`);
    if (emotion === "menace") parts.push(`<path d="M76 100C110 116 166 114 192 102L190 138C160 146 104 146 78 136Z" fill="url(#${f.id}-dots)" opacity=".85"/>`);
    parts.push(eyes(emotion, f, look));
    parts.push(brows(emotion, false));
    parts.push(`<path d="M183 136L188 150L179 152" fill="none" ${K(2)}/>`); // nose
    parts.push(mouth(emotion, f));
    if (emotion === "smile" || emotion === "grin") parts.push(`<path d="M100 150l7-8M108 152l7-8M116 153l7-8M174 150l5-7" ${K(1.5)}/>`);
    if (emotion === "shock") parts.push(`<path d="M196 70C190 84 190 94 198 96C206 94 204 82 196 70Z" fill="#fff" ${K(2)}/><path d="M86 150l-10 4M88 160l-10 6" ${K(1.6)}/>`);
    if (emotion === "angry") parts.push(`<path d="M196 54l10 10M206 54l-10 10M201 50v18M192 59h18" ${K(2.4)}/>`);
    if (emotion === "sad") parts.push(`<path d="M114 146Q112 160 116 168" fill="none" ${K(1.4)}/>`);
  }
  // front hair: clumps, strand lines, a shine band on dark hair
  parts.push(`<path d="${frontHair}" fill="${hf}" ${K(3)}/>`);
  if (!silhouette) {
    if (look.hairTone === "black") {
      // the "angel ring": a band of light with a toothed lower edge, plus a few lit strands
      parts.push(`<path d="M88 66Q128 44 178 62L176 69L169 65L163 72L156 66L149 73L141 67L133 74L125 68L117 75L109 69L101 76L94 71Z" fill="#fff"/>`);
      parts.push(`<path d="${strands}" fill="none" stroke="#fff" stroke-width="1.2" opacity=".85"/>`);
    } else parts.push(`<path d="${strands}" fill="none" ${K(1.5)}/>`);
  }
  if (look.glasses && !silhouette) parts.push(`<g fill="none" ${K(2.2)}><path d="M102 116h40v24h-40z"/><path d="M156 114h26v24h-26z"/><path d="M142 124h14M102 122L84 118"/></g>`);
  return `<g>${parts.join("")}</g>`;
}

/** Head and shoulders from behind (over-the-shoulder shots, someone walking off). */
export function backBust(look, f, { silhouette = false, headOnly = false } = {}) {
  const hf = silhouette ? INK : hairFill(look, f);
  const cf = silhouette ? INK : clothesFill(look, f);
  const len = look.hair === "long" ? 300 : look.hair === "bob" ? 196 : 168;
  const parts = [
    headOnly ? "" : `<path d="M6 300C12 260 44 236 96 226H156C208 236 228 262 234 300Z" fill="${cf}" ${K(3)}/>`,
    silhouette || headOnly ? "" : `<path d="M150 230C190 240 222 262 232 300H170C176 270 170 246 150 230Z" fill="url(#${f.id}-hatch)" opacity=".7"/>`,
    `<path d="M104 160L100 230H152L148 160Z" fill="${silhouette ? INK : "#fff"}" ${K(2.6)}/>`,
    look.scarf && !headOnly ? `<path d="M90 216C114 234 142 234 164 216L170 238C144 256 110 256 84 236Z" fill="${silhouette ? INK : f.dark}" ${K(2.6)}/>` : "",
    `<path d="M58 110C54 54 92 28 126 28C164 28 198 56 194 110C194 ${len - 30} 180 ${len} 126 ${len}C72 ${len} 58 ${len - 30} 58 110Z" fill="${hf}" ${K(3)}/>`,
    look.hair === "short" ? `<path d="M66 150L58 176L80 162L88 186L104 166L124 190L142 166L160 186L166 160L190 172L184 148" fill="${hf}" ${K(3)}/>` : "",
    !silhouette && look.hairTone === "black" ? `<path d="M80 70Q126 46 172 70" fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="13 6" stroke-linecap="round"/>` : "",
    !silhouette && look.hairTone !== "black" ? `<path d="M100 48Q90 100 96 150M126 40V160M152 48Q162 100 156 150" fill="none" ${K(1.5)}/>` : "",
  ];
  return `<g>${parts.join("")}</g>`;
}

// ------------------------------------------------------------------ full figure
// Local box 160 × 420, standing, three-quarter view facing right.
// pose: stand | walk | reach (an arm held out, offering a hand); back: seen from behind.
export function figure(look, f, { emotion = "neutral", back = false, walk = false, silhouette = false, pose = null } = {}) {
  const p = pose || (walk ? "walk" : "stand");
  const cf = silhouette ? INK : clothesFill(look, f);
  const dark = silhouette ? INK : f.dark;
  const k = K(2.6);
  const legs = p === "walk"
    ? `<path d="M64 236L50 330L40 404H62L70 332L82 252ZM92 236L104 320L118 402H96L86 326L80 252Z" fill="${dark}" ${k}/>`
    : `<path d="M60 236L56 320L54 406H76L80 322L82 250ZM100 236L104 320L108 406H86L82 322L80 250Z" fill="${dark}" ${k}/>`;
  const shoes = p === "walk"
    ? `<path d="M36 402H66V414H30ZM94 400H122L128 412H94Z" fill="${INK}"/>`
    : `<path d="M50 404H80V414H44ZM84 404H112L118 414H84Z" fill="${INK}"/>`;
  const torso = `<path d="M46 122C54 110 68 106 82 106C98 106 112 112 118 124L116 244H48Z" fill="${cf}" ${k}/>`;
  const shade = silhouette ? "" : back
    ? `<path d="M84 110C102 112 114 120 117 132L116 244H96C100 200 98 150 84 110Z" fill="url(#${f.id}-hatch)" opacity=".75"/>`
    : `<path d="M48 124C52 116 60 110 68 108C60 150 60 200 64 244H48Z" fill="url(#${f.id}-hatch)" opacity=".75"/>`;
  const coat = look.coat && !back ? `<path d="M48 236L44 290H70L76 244ZM116 236L120 288H94L88 244Z" fill="${cf}" ${k}/><path d="M82 128V244" fill="none" ${K(1.6)}/>` : "";
  const handR = (x, y) => `<path d="M${x - 7} ${y}C${x - 9} ${y + 12} ${x - 4} ${y + 20} ${x + 2} ${y + 20}C${x + 9} ${y + 18} ${x + 9} ${y + 8} ${x + 7} ${y}Z" fill="${silhouette ? INK : "#fff"}" ${K(2)}/>`;
  let arms;
  if (p === "reach")
    arms = `<path d="M50 124L36 214L50 220L62 140Z" fill="${cf}" ${k}/>${handR(43, 216)}<path d="M108 120L156 150L150 164L104 144Z" fill="${cf}" ${k}/><path d="M152 148C164 146 174 150 176 156C170 158 166 160 160 166C156 166 150 162 150 158Z" fill="${silhouette ? INK : "#fff"}" ${K(2)}/>`;
  else if (p === "walk")
    arms = `<path d="M50 124L28 206L42 214L62 142Z" fill="${cf}" ${k}/>${handR(35, 208)}<path d="M110 122L134 200L120 208L102 140Z" fill="${cf}" ${k}/>${handR(127, 202)}`;
  else arms = `<path d="M50 124L40 220L54 224L62 140Z" fill="${cf}" ${k}/>${handR(47, 220)}<path d="M110 122L120 220L106 224L100 140Z" fill="${cf}" ${k}/>${handR(113, 220)}`;
  const scarf = look.scarf ? `<path d="M60 112C74 126 94 126 108 112L110 128C94 142 72 142 58 128Z" fill="${dark}" ${k}/>${back ? "" : `<path d="M92 128L102 176L90 180L84 132Z" fill="${dark}" ${k}/>`}` : "";
  const head = back
    ? `<g transform="translate(12 -8) scale(.56)">${backBust(look, f, { silhouette, headOnly: true })}</g>`
    : `<g transform="translate(12 -8) scale(.56)">${bust(look, f, { emotion, silhouette, headOnly: true })}</g>`;
  const order = p === "reach" ? [legs, shoes, torso, shade, coat, scarf, head, arms] : [legs, shoes, arms, torso, shade, coat, scarf, head];
  return `<g>${order.join("")}</g>`;
}

// ------------------------------------------------------------------ hands
// Two hands meeting: one reaches down from the upper right, one up from the lower left.
function hand(sleeve, f) {
  const k = K(3);
  const thin = K(1.6);
  return `<path d="M-40 10H40L46 190H-46Z" fill="${sleeve}" ${k}/><path d="M-42 26H42" ${thin}/>
<path d="M-30 12C-38 -10 -38 -40 -30 -58C-20 -70 20 -70 30 -58C38 -40 38 -12 30 12Z" fill="#fff" ${k}/>
<path d="M-28 -50C-30 -72 -30 -96 -24 -112C-20 -120 -12 -120 -10 -112C-8 -96 -10 -72 -12 -56" fill="#fff" ${k}/>
<path d="M-12 -58C-12 -86 -10 -114 -4 -128C0 -136 8 -134 10 -126C12 -110 10 -84 6 -60" fill="#fff" ${k}/>
<path d="M6 -60C8 -86 12 -112 18 -122C22 -130 30 -126 30 -118C30 -100 26 -80 22 -58" fill="#fff" ${k}/>
<path d="M22 -56C26 -74 32 -92 38 -98C44 -104 50 -98 48 -90C44 -76 38 -60 32 -44" fill="#fff" ${k}/>
<path d="M-30 -16C-48 -22 -62 -42 -60 -58C-58 -68 -48 -66 -44 -56C-40 -46 -34 -38 -26 -34" fill="#fff" ${k}/>
<path d="M-18 -30Q0 -24 18 -32M-22 -100l5 2M-6 -112l5 2M14 -106l5 2" fill="none" ${thin}/>
<path d="M30 -40C34 -20 34 0 30 12H18C24 -6 26 -24 24 -42Z" fill="url(#${f.id}-dots-light)"/>`;
}
export function hands(lookA, lookB, f, w, h) {
  const A = { x: w * 0.3, y: h * 1.02 }, B = { x: w * 0.7, y: -h * 0.02 };
  const dist = Math.hypot(B.x - A.x, B.y - A.y);
  const s = Math.min(1.25, (dist * 0.46) / 130);
  const ang = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI + 90;
  return `<g transform="translate(${B.x} ${B.y}) rotate(${ang + 180}) scale(${s})">${hand(clothesFill(lookB, f), f)}</g>
<g transform="translate(${A.x} ${A.y}) rotate(${ang}) scale(${s})">${hand(clothesFill(lookA, f), f)}</g>
<g stroke="${INK}" stroke-width="2.2" stroke-linecap="round"><path d="M${w / 2 - 40} ${h / 2 - 34}l-14 -14M${w / 2 + 46} ${h / 2 + 28}l14 14M${w / 2 + 50} ${h / 2 - 20}l18 -5M${w / 2 - 52} ${h / 2 + 18}l-18 5"/></g>`;
}

// ------------------------------------------------------------------ effects
export function focusLines(w, h, seed, { inner = 0.34, dense = 1 } = {}) {
  const r = rng(seed);
  const cx = w / 2, cy = h / 2, R = Math.hypot(w, h);
  let d = "";
  const n = Math.round(160 * dense);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.04;
    const r1 = Math.min(w, h) * (inner + r() * 0.18);
    const spread = 0.0025 + r() * 0.006;
    const p = (rad, ang) => `${(cx + Math.cos(ang) * rad).toFixed(1)} ${(cy + Math.sin(ang) * rad).toFixed(1)}`;
    d += `M${p(r1, a)}L${p(R, a - spread)}L${p(R, a + spread)}Z`;
  }
  return `<path d="${d}" fill="${INK}"/>`;
}
export function speedLines(w, h, seed, { angle = -8 } = {}) {
  const r = rng(seed);
  let d = "";
  for (let i = 0; i < 46; i++) {
    const y = r() * h * 1.4 - h * 0.2;
    const len = w * (0.25 + r() * 0.55);
    const x = r() * (w - len * 0.5);
    const t = 0.8 + r() * 2.4;
    d += `M${x.toFixed(1)} ${y.toFixed(1)}h${len.toFixed(1)}v${t.toFixed(1)}h${(-len).toFixed(1)}Z`;
  }
  return `<g transform="rotate(${angle} ${w / 2} ${h / 2})"><path d="${d}" fill="${INK}" opacity=".85"/></g>`;
}
export function sparkles(w, h, seed) {
  const r = rng(seed);
  let out = "";
  for (let i = 0; i < 9; i++) {
    const x = r() * w, y = r() * h * 0.6, s = 6 + r() * 10;
    out += `<path d="M${x} ${y - s}L${x + s * 0.25} ${y - s * 0.25}L${x + s} ${y}L${x + s * 0.25} ${y + s * 0.25}L${x} ${y + s}L${x - s * 0.25} ${y + s * 0.25}L${x - s} ${y}L${x - s * 0.25} ${y - s * 0.25}Z" fill="#fff" stroke="${INK}" stroke-width="1.4"/>`;
  }
  return out;
}

// ------------------------------------------------------------------ settings
// Backgrounds in one-point perspective with a toned sky and outlined clouds:
// road (fence posts, a tree), gate (a village street with houses and the stone
// arch), forest (trunks with bark, canopy, light through the leaves), interior.
const lerp = (a, b, t) => a + (b - a) * t;
function cloud(x0, y, cw) {
  const ch = cw * 0.34;
  const P = (fx, fy) => `${(x0 + cw * fx).toFixed(1)} ${(y - ch * fy).toFixed(1)}`;
  return `<path d="M${P(0, 0)}C${P(-0.04, 0.55)} ${P(0.12, 0.95)} ${P(0.26, 0.72)}C${P(0.3, 1.35)} ${P(0.6, 1.4)} ${P(0.64, 0.85)}C${P(0.8, 1.05)} ${P(1.02, 0.7)} ${P(1, 0)}Z" fill="#fff" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/><path d="M${P(0.3, 0.45)}Q${P(0.42, 0.7)} ${P(0.5, 0.5)}M${P(0.66, 0.4)}Q${P(0.76, 0.6)} ${P(0.84, 0.42)}" fill="none" stroke="${INK}" stroke-width="1"/>`;
}
function sky(w, hz, f, r) {
  let out = `<rect width="${w}" height="${hz}" fill="#fff"/><rect width="${w}" height="${hz}" fill="url(#${f.id}-dots)" mask="url(#${f.id}-fade-down)" opacity=".8"/>`;
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const cw = w * (0.14 + r() * 0.12);
    out += cloud(w * (i / n) + r() * w * 0.12, hz * (0.3 + r() * 0.42), cw);
  }
  return out;
}
function foliage(cx, cy, rw, rh, f, r, fill = "dots") {
  // a canopy of scalloped clumps, toned underneath
  let d = "";
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI + (i / n) * Math.PI;
    const x = cx + Math.cos(a) * rw, y = cy + Math.sin(a) * rh * (0.9 + r() * 0.2);
    d += i ? `Q${(x + Math.cos(a - 0.2) * rw * 0.25).toFixed(1)} ${(y - rh * 0.28).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}` : `M${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  d += `Q${cx + rw * 0.6} ${cy + rh * 0.7} ${cx} ${cy + rh * 0.55}Q${cx - rw * 0.6} ${cy + rh * 0.7} ${cx - rw} ${cy}Z`;
  return `<path d="${d}" fill="url(#${f.id}-${fill})" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/><path d="M${cx - rw * 0.6} ${cy + rh * 0.2}Q${cx} ${cy + rh * 0.62} ${cx + rw * 0.6} ${cy + rh * 0.2}" fill="none" stroke="${INK}" stroke-width="1.2"/>`;
}
function tree(x, base, th, f, r) {
  const tw = th * 0.07;
  let bark = "";
  for (let i = 0; i < 5; i++) { const y = base - th * (0.08 + r() * 0.5); bark += `M${x - tw * 0.6 + r() * tw * 0.4} ${y}q${tw * 0.3} ${th * 0.05} ${tw * 0.1} ${th * 0.1}`; }
  return `<path d="M${x - tw} ${base}C${x - tw * 0.8} ${base - th * 0.3} ${x - tw * 0.5} ${base - th * 0.6} ${x - tw * 0.4} ${base - th * 0.66}H${x + tw * 0.4}C${x + tw * 0.5} ${base - th * 0.6} ${x + tw * 0.8} ${base - th * 0.3} ${x + tw} ${base}Z" fill="#fff" stroke="${INK}" stroke-width="2.2"/><path d="${bark}" fill="none" stroke="${INK}" stroke-width="1.2"/><path d="M${x + tw * 0.2} ${base}C${x + tw * 0.4} ${base - th * 0.3} ${x + tw * 0.3} ${base - th * 0.5} ${x + tw * 0.3} ${base - th * 0.66}H${x + tw * 0.4}C${x + tw * 0.5} ${base - th * 0.6} ${x + tw * 0.8} ${base - th * 0.3} ${x + tw} ${base}Z" fill="url(#${f.id}-hatch)"/>${foliage(x, base - th * 0.7, th * 0.32, th * 0.3, f, r)}`;
}
export function setting(kind, w, h, f, seed) {
  const r = rng(seed);
  const hz = h * (kind === "interior" ? 0.5 : 0.44);
  const vx = w * (0.44 + r() * 0.12);
  const line = (wd) => `stroke="${INK}" stroke-width="${wd}" stroke-linejoin="round" stroke-linecap="round"`;
  if (kind === "road") {
    const hills = `<path d="M0 ${hz}L${w * 0.16} ${hz - h * 0.09}L${w * 0.3} ${hz - h * 0.03}L${w * 0.5} ${hz - h * 0.12}L${w * 0.72} ${hz - h * 0.04}L${w} ${hz - h * 0.1}V${hz}Z" fill="url(#${f.id}-lines)" ${line(1.8)}/>`;
    const ground = `<rect y="${hz}" width="${w}" height="${h - hz}" fill="#fff"/><rect y="${hz}" width="${w}" height="${h - hz}" fill="url(#${f.id}-dots-light)" mask="url(#${f.id}-fade-up)" opacity=".7"/>`;
    const road = `<path d="M${vx - 5} ${hz}L${-w * 0.05} ${h}H${w * 1.05}L${vx + 5} ${hz}Z" fill="#fff" ${line(2.4)}/><path d="M${vx - 5} ${hz}L${w * 0.2} ${h}H${w * 0.8}L${vx + 5} ${hz}Z" fill="url(#${f.id}-dots-light)" opacity=".55"/><path d="M${vx} ${hz + 4}L${vx + (w * 0.5 - vx) * 0.98} ${h}" fill="none" ${line(1.6)} stroke-dasharray="16 14"/>`;
    // fence posts receding along the left edge of the road
    let fence = "", wire = "M";
    for (let i = 0; i < 8; i++) {
      const t = Math.pow(i / 8, 0.62);
      const x = lerp(w * 0.04, vx - w * 0.06, t), yb = lerp(h * 0.96, hz + 3, t), ph = lerp(h * 0.24, h * 0.012, t);
      fence += `<path d="M${x} ${yb}V${yb - ph}" ${line(Math.max(1.2, 5 * (1 - t)))}/>`;
      wire += `${i ? "L" : ""}${x} ${yb - ph * 0.85}`;
    }
    let grass = "";
    for (let i = 0; i < 30; i++) { const x = r() * w, y = hz + 6 + r() * (h - hz - 8); const s = 0.4 + ((y - hz) / (h - hz)) * 1.2; if (Math.abs(x - vx) > (y - hz) * 0.95 + 14) grass += `M${x} ${y}l${3 * s} ${-9 * s}l${2 * s} ${8 * s}l${4 * s} ${-7 * s}`; }
    const side = r() < 0.5;
    return `${sky(w, hz, f, r)}${hills}${ground}${road}<path d="${wire}" fill="none" ${line(1.2)}/>${fence}<path d="${grass}" fill="none" ${line(1.3)}/>${tree(side ? w * 0.9 : w * 0.84, hz + h * 0.1, Math.min(h * 0.5, w * 0.7), f, r)}`;
  }
  if (kind === "gate") {
    // a village street: houses on both sides recede to the stone arch
    const gx = vx, gw = Math.min(w * 0.2, h * 0.36), gh = h * 0.3, gb = hz + h * 0.06;
    const ground = `<rect y="${hz}" width="${w}" height="${h - hz}" fill="#fff"/>`;
    let cobbles = "";
    for (let i = 1; i < 7; i++) { const t = Math.pow(i / 7, 1.8); const y = lerp(gb, h, t); cobbles += `M${lerp(gx - gw * 0.5, -w * 0.1, t)} ${y}H${lerp(gx + gw * 0.5, w * 1.1, t)}`; }
    for (let i = -3; i <= 3; i++) cobbles += `M${gx + i * gw * 0.16} ${gb}L${gx + i * w * 0.24} ${h}`;
    const houses = (sideX, nearX, sgn) => {
      // wall from the panel edge toward the gate; roof eave above it
      const farX = gx - sgn * gw * 0.75;
      const t0 = h * 0.06, t1 = gb - gh * 1.15, b0 = h * 1.02, b1 = gb;
      let out = `<path d="M${nearX} ${t0}L${farX} ${t1}L${farX} ${b1}L${nearX} ${b0}Z" fill="#fff" ${line(2.4)}/>`;
      out += `<path d="M${nearX} ${t0 - h * 0.06}L${farX} ${t1 - h * 0.03}L${farX} ${t1}L${nearX} ${t0}Z" fill="url(#${f.id}-lines)" ${line(2.2)}/>`;
      for (let i = 0; i < 4; i++) {
        const ta = 0.08 + i * 0.22, tb = ta + 0.1;
        const xa = lerp(nearX, farX, ta), xb = lerp(nearX, farX, tb);
        const top = (t) => lerp(t0, t1, t) + (lerp(b0, b1, t) - lerp(t0, t1, t)) * 0.18;
        const bot = (t) => lerp(t0, t1, t) + (lerp(b0, b1, t) - lerp(t0, t1, t)) * 0.42;
        out += `<path d="M${xa} ${top(ta)}L${xb} ${top(tb)}L${xb} ${bot(tb)}L${xa} ${bot(ta)}Z" fill="url(#${f.id}-dots)" ${line(1.8)}/><path d="M${(xa + xb) / 2} ${(top(ta) + top(tb)) / 2}V${(bot(ta) + bot(tb)) / 2}" ${line(1.2)}/>`;
        if (i % 2) {
          const da = 0.3 + i * 0.15, db = da + 0.07;
          const dx = (t) => lerp(nearX, farX, t), dyT = (t) => lerp(t0, t1, t) + (lerp(b0, b1, t) - lerp(t0, t1, t)) * 0.55;
          out += `<path d="M${dx(da)} ${lerp(b0, b1, da)}L${dx(da)} ${dyT(da)}L${dx(db)} ${dyT(db)}L${dx(db)} ${lerp(b0, b1, db)}Z" fill="url(#${f.id}-hatch)" ${line(1.8)}/>`;
        }
      }
      return out;
    };
    const arch = `<path d="M${gx - gw} ${gb}V${gb - gh * 0.62}Q${gx} ${gb - gh * 1.25} ${gx + gw} ${gb - gh * 0.62}V${gb}H${gx + gw * 0.62}V${gb - gh * 0.5}Q${gx} ${gb - gh * 0.98} ${gx - gw * 0.62} ${gb - gh * 0.5}V${gb}Z" fill="#fff" ${line(2.2)}/><path d="M${gx - gw * 0.62} ${gb}V${gb - gh * 0.5}Q${gx} ${gb - gh * 0.98} ${gx + gw * 0.62} ${gb - gh * 0.5}V${gb}Z" fill="url(#${f.id}-dots-light)"/><path d="M${gx - gw} ${gb - gh * 0.3}h${gw * 0.38}M${gx + gw * 0.62} ${gb - gh * 0.3}h${gw * 0.38}M${gx - gw * 0.8} ${gb - gh * 0.62}v${gh * 0.32}M${gx + gw * 0.8} ${gb - gh * 0.62}v${gh * 0.32}" ${line(1.2)}/>`;
    return `${sky(w, hz, f, r)}<path d="M0 ${hz}L${w * 0.2} ${hz - h * 0.06}L${w * 0.45} ${hz - h * 0.02}L${w * 0.7} ${hz - h * 0.08}L${w} ${hz - h * 0.03}V${hz}Z" fill="url(#${f.id}-lines)" ${line(1.6)}/>${ground}<path d="${cobbles}" fill="none" ${line(1)} opacity=".7"/>${arch}${houses(0, -w * 0.02, 1)}${houses(w, w * 1.02, -1)}`;
  }
  if (kind === "forest") {
    let back = "", front = "", rays = "";
    for (let i = 0; i < 9; i++) {
      const x = (i / 8) * w + (r() - 0.5) * w * 0.06, tw = w * (0.012 + r() * 0.01);
      back += `<path d="M${x - tw} ${hz + h * 0.1}V${-4}M${x + tw} ${hz + h * 0.1}V-4" ${line(1.4)}/><rect x="${x - tw}" y="-4" width="${tw * 0.9}" height="${hz + h * 0.1}" fill="url(#${f.id}-dots-light)"/>`;
    }
    const canopy = [0.1, 0.36, 0.62, 0.9].map((fx) => foliage(w * fx, h * 0.12, w * 0.2, h * 0.16, f, r, "dots")).join("");
    for (let i = 0; i < 3; i++) { const x = w * (0.25 + i * 0.22 + r() * 0.05); rays += `<path d="M${x} 0L${x + w * 0.05} 0L${x + w * 0.2} ${h}L${x + w * 0.11} ${h}Z" fill="#fff" opacity=".55"/>`; }
    const path = `<path d="M${vx - w * 0.03} ${hz + h * 0.1}L${w * 0.15} ${h}H${w * 0.85}L${vx + w * 0.03} ${hz + h * 0.1}Z" fill="#fff" ${line(1.8)}/>`;
    for (const [fx, sgn] of [[0.04, 1], [0.95, -1]]) {
      const x = w * fx, tw = w * 0.06;
      let bark = "";
      for (let i = 0; i < 9; i++) { const y = r() * h; bark += `M${x - tw * 0.6 + r() * tw} ${y}q${sgn * 4} 14 0 28`; }
      front += `<path d="M${x - tw} ${h}C${x - tw * 0.8} ${h * 0.6} ${x - tw * 0.7} ${h * 0.3} ${x - tw * 0.7} -4H${x + tw * 0.7}C${x + tw * 0.7} ${h * 0.3} ${x + tw * 0.8} ${h * 0.6} ${x + tw} ${h}Z" fill="#fff" ${line(2.6)}/><path d="${bark}" fill="none" ${line(1.3)}/><rect x="${sgn > 0 ? x : x - tw}" y="-4" width="${tw}" height="${h + 8}" fill="url(#${f.id}-hatch)" opacity=".8"/>`;
    }
    const ground = `<rect y="${hz + h * 0.1}" width="${w}" height="${h}" fill="url(#${f.id}-dots-light)"/>`;
    return `<rect width="${w}" height="${h}" fill="#fff"/><rect width="${w}" height="${h}" fill="url(#${f.id}-dots)" mask="url(#${f.id}-fade-up)" opacity=".5"/>${back}${ground}${path}${canopy}${rays}${front}`;
  }
  if (kind === "interior") {
    // a room in one-point perspective: back wall with a window, floor boards, a shelf
    const bw = w * 0.5, bh = h * 0.46, bx = vx - bw / 2, by = hz - bh * 0.62;
    let boards = "";
    for (let i = -6; i <= 6; i++) boards += `M${vx + (i * bw) / 12} ${by + bh}L${vx + i * w * 0.2} ${h}`;
    const shelf = `<path d="M${w * 0.02} ${h * 0.3}L${bx} ${by + bh * 0.3}M${w * 0.02} ${h * 0.44}L${bx} ${by + bh * 0.44}" ${line(1.8)}/>${[0.05, 0.09, 0.12, 0.17].map((t, i) => `<path d="M${lerp(w * 0.02, bx, t * 3)} ${lerp(h * 0.3, by + bh * 0.3, t * 3)}v${-h * (0.06 + (i % 2) * 0.02)}h${w * 0.018}v${h * (0.06 + (i % 2) * 0.02)}" fill="url(#${f.id}-lines)" ${line(1.2)}/>`).join("")}`;
    const win = `<path d="M${bx + bw * 0.55} ${by + bh * 0.16}h${bw * 0.34}v${bh * 0.46}h${-bw * 0.34}Z" fill="#fff" ${line(2)}/><path d="M${bx + bw * 0.72} ${by + bh * 0.16}v${bh * 0.46}M${bx + bw * 0.55} ${by + bh * 0.39}h${bw * 0.34}" ${line(1.4)}/><path d="M${bx + bw * 0.55} ${by + bh * 0.62}L${bx + bw * 0.3} ${h}H${bx + bw * 1.2}L${bx + bw * 0.89} ${by + bh * 0.62}Z" fill="#fff" opacity=".6"/>`;
    return `<rect width="${w}" height="${h}" fill="url(#${f.id}-dots-light)"/><path d="M${bx} ${by}h${bw}v${bh}h${-bw}Z" fill="#fff" ${line(2.2)}/><path d="M0 0L${bx} ${by}M${w} 0L${bx + bw} ${by}M0 ${h}L${bx} ${by + bh}M${w} ${h}L${bx + bw} ${by + bh}" ${line(2.2)}/><path d="M0 ${h}L${bx} ${by + bh}H${bx + bw}L${w} ${h}Z" fill="#fff"/><path d="${boards}" fill="none" ${line(1)}/>${win}${shelf}`;
  }
  return `${sky(w, hz, f, r)}<path d="M0 ${hz}L${w * 0.18} ${hz - h * 0.1}L${w * 0.34} ${hz - h * 0.03}L${w * 0.55} ${hz - h * 0.14}L${w * 0.75} ${hz - h * 0.05}L${w} ${hz - h * 0.1}V${hz}Z" fill="url(#${f.id}-lines)" ${line(1.8)}/><rect y="${hz}" width="${w}" height="${h - hz}" fill="#fff" ${line(2)}/>`;
}

// ------------------------------------------------------------------ lettering
export function wrap(text, width, max) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    if (line && (line + " " + word).length > width) { lines.push(line); line = word; } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  if (lines.length > max) { lines.length = max; lines[max - 1] = lines[max - 1].replace(/\s*\S*$/, "") + "…"; }
  return lines;
}
export const FONT = "'Anime Ace','Comic Neue','Comic Sans MS','Chalkboard SE','Marker Felt',ui-rounded,sans-serif";
export const SERIF = "Georgia,'Times New Roman',serif";

/** Narration box at (x, y). Returns { svg, w, h }. */
export function caption(text, x, y, maxW, { size = 21, align = "left", maxLines = 5 } = {}) {
  const chars = Math.max(10, Math.floor((maxW - 24) / (size * 0.5)));
  const lines = wrap(text, chars, maxLines);
  const tw = Math.min(maxW, Math.max(...lines.map((l) => l.length)) * size * 0.5 + 24);
  const th = lines.length * size * 1.25 + 14;
  const bx = align === "right" ? x - tw : x;
  return { w: tw, h: th, svg: `<g><rect x="${bx}" y="${y}" width="${tw}" height="${th}" fill="#fff" stroke="${INK}" stroke-width="2"/>${lines.map((l, i) => `<text x="${bx + 11}" y="${y + 7 + size * 0.95 + i * size * 1.25}" font-family="${SERIF}" font-size="${size}" fill="${INK}">${esc(l)}</text>`).join("")}</g>` };
}

/** Speech balloon centred at (cx, cy) with a tail toward (tx, ty). */
export function balloon(text, cx, cy, tx, ty, { size = 21, maxChars = 16, shout = false, maxLines = 5 } = {}) {
  const lines = wrap(text.toUpperCase(), maxChars, maxLines);
  const lw = Math.max(...lines.map((l) => l.length)) * size * 0.68;
  // taller than wide, like a manga balloon
  const rx = lw / 2 + size * 1.05, ry = (lines.length * size * 1.18) / 2 + size * 1.1;
  const ang = Math.atan2(ty - cy, tx - cx);
  const bx = cx + Math.cos(ang) * rx * 0.82, by = cy + Math.sin(ang) * ry * 0.82;
  const perp = ang + Math.PI / 2;
  const b1 = `${bx + Math.cos(perp) * 12} ${by + Math.sin(perp) * 12}`, b2 = `${bx - Math.cos(perp) * 12} ${by - Math.sin(perp) * 12}`;
  const dist = Math.min(Math.hypot(tx - cx, ty - cy) - Math.max(rx, ry) * 0.8, 70);
  const tip = `${bx + Math.cos(ang) * Math.max(24, dist)} ${by + Math.sin(ang) * Math.max(24, dist)}`;
  const shape = shout
    ? spiky(cx, cy, rx * 1.12, ry * 1.18)
    : `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#fff" stroke="${INK}" stroke-width="2.6"/>`;
  const tail = `<path d="M${b1}L${tip}L${b2}" fill="#fff" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/><path d="M${b1}L${b2}" stroke="#fff" stroke-width="5"/>`;
  const text0 = cy - ((lines.length - 1) * size * 1.18) / 2 + size * 0.36;
  return { svg: `<g>${tail}${shape}${lines.map((l, i) => `<text x="${cx}" y="${text0 + i * size * 1.18}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${size}" fill="${INK}">${esc(l)}</text>`).join("")}</g>`, rx, ry };
}
function spiky(cx, cy, rx, ry) {
  let d = "";
  const n = 22;
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const k = i % 2 ? 1 : 0.8;
    d += `${i ? "L" : "M"}${(cx + Math.cos(a) * rx * k).toFixed(1)} ${(cy + Math.sin(a) * ry * k).toFixed(1)}`;
  }
  return `<path d="${d}Z" fill="#fff" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>`;
}
export function sfx(text, x, y, size, rot = -10) {
  return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" text-anchor="middle" font-family="Impact,'Arial Black',${FONT}" font-weight="900" font-size="${size}" fill="${INK}" stroke="#fff" stroke-width="${size / 7}" paint-order="stroke" letter-spacing="2">${esc(text)}</text>`;
}

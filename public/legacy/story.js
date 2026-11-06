/** The portable story format shared by the editor, text export, and player. */
export const seedProject = {
  version: 1,
  title: 'The last train',
  subtitle: 'A small story about a very big goodbye',
  characters: [
    { id: 'mika', name: 'Mika', role: 'A collector of small moments', color: '#e9967a', initials: 'M' },
    { id: 'ren', name: 'Ren', role: 'Leaving the city. Almost.', color: '#a28bc8', initials: 'R' },
  ],
  relationships: [{ id: 'mika-ren', source: 'mika', target: 'ren', label: 'Childhood friends' }],
  scenes: [
    {
      id: 'arrival', title: 'The platform', type: 'scene', x: 0, y: 160,
      location: 'Hoshikawa Station · 11:42 PM', mood: 'Quiet anticipation', duration: 8,
      background: 'station', speaker: 'mika',
      dialogue: 'You picked a strange place to say goodbye.',
      action: 'The station clock keeps a different kind of time tonight. Mika finds Ren beneath the last working light, holding two paper cups.',
      choices: [{ id: 'arrival-next', label: 'Meet Ren', target: 'encounter' }],
    },
    {
      id: 'encounter', title: 'Two warm coffees', type: 'scene', x: 300, y: 160,
      location: 'Platform 3', mood: 'Something left unsaid', duration: 10,
      background: 'station', speaker: 'ren',
      dialogue: 'I thought, if I bought two, it would feel less like leaving.',
      action: 'Ren offers the warmer cup. Somewhere beyond the glass, a train becomes a thin ribbon of light.',
      choices: [{ id: 'encounter-next', label: 'Stay a little longer', target: 'choice' }],
    },
    {
      id: 'choice', title: 'A little more time', type: 'choice', x: 600, y: 160,
      location: 'The station stairwell', mood: 'A turning point', duration: 7,
      background: 'station', speaker: 'mika',
      dialogue: 'We have twelve minutes. Tell me how you want to remember them.',
      action: 'Above them, a door leads to the old rooftop. Below, the last train opens its doors.',
      choices: [
        { id: 'choice-rooftop', label: 'One more story', target: 'rooftop' },
        { id: 'choice-train', label: 'Catch the last train', target: 'train' },
      ],
    },
    {
      id: 'rooftop', title: 'Above the city', type: 'scene', x: 900, y: 0,
      location: 'The station rooftop', mood: 'Bittersweet wonder', duration: 12,
      background: 'rooftop', speaker: 'ren',
      dialogue: 'When we were little, you said every light was someone staying awake for us. I still think about that.',
      action: 'They climb the stairs. The city stretches out like a page neither of them has finished reading. Ren lets the train leave without him. There will be another in the morning.',
      choices: [{ id: 'rooftop-next', label: 'Watch the lights', target: 'ending' }],
    },
    {
      id: 'train', title: 'The open door', type: 'scene', x: 900, y: 320,
      location: 'Beside the last carriage', mood: 'Courage in a small gesture', duration: 10,
      background: 'station', speaker: 'mika',
      dialogue: 'Go. Then tell me about everything. Even the ordinary things.',
      action: 'Mika slips a folded drawing into Ren’s coat pocket: two tiny figures under a very large sky. The doors close, but neither of them looks away.',
      choices: [{ id: 'train-next', label: 'Let the night unfold', target: 'ending' }],
    },
    {
      id: 'ending', title: 'Some things stay', type: 'ending', x: 1200, y: 160,
      location: 'Hoshikawa · a little after midnight', mood: 'A hopeful beginning', duration: 8,
      background: 'city', speaker: '',
      dialogue: 'A goodbye is only the edge of the page. There is still room for another story.',
      action: 'Beyond the station, the city keeps its lights on.',
      choices: [],
    },
  ],
  audio: { ambient: 48, music: 32, voice: 82, muted: false },
};

export function cloneProject(project = seedProject) {
  return JSON.parse(JSON.stringify(project));
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new Error(`Invalid story: ${message}`); };

function record(value, path) {
  if (!isRecord(value)) fail(`${path} must be an object.`);
  return value;
}

function string(value, path, maximum, allowEmpty = true) {
  if (typeof value !== 'string') fail(`${path} must be text.`);
  if (value.length > maximum) fail(`${path} must be ${maximum} characters or fewer.`);
  if (!allowEmpty && !value.trim()) fail(`${path} cannot be empty.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail(`${path} contains unsupported control characters.`);
  return value;
}

function identifier(value, path) {
  string(value, path, 64, false);
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value)) fail(`${path} must start with a letter and contain only letters, numbers, underscores, or hyphens.`);
  return value;
}

function number(value, path, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(`${path} must be a number between ${minimum} and ${maximum}.`);
  }
  return value;
}

function array(value, path, minimum, maximum) {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    fail(`${path} must contain ${minimum}–${maximum} items.`);
  }
  return value;
}

function unique(items, path) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) fail(`${path} contains duplicate id “${item.id}”.`);
    seen.add(item.id);
  }
  return seen;
}

/** Validate imports and return only the supported, normalized data fields. */
export function validateProject(input) {
  const source = record(input, 'project');
  if (source.version !== 1) fail('version must be 1.');
  const title = string(source.title, 'title', 160, false);
  const subtitle = string(source.subtitle, 'subtitle', 400);
  const characters = array(source.characters, 'characters', 0, 40).map((value, index) => {
    const path = `characters[${index}]`;
    const character = record(value, path);
    const color = string(character.color, `${path}.color`, 7, false);
    if (!/^#[0-9a-f]{6}$/i.test(color)) fail(`${path}.color must be a six-digit hex color.`);
    return {
      id: identifier(character.id, `${path}.id`),
      name: string(character.name, `${path}.name`, 80, false),
      role: string(character.role, `${path}.role`, 400),
      color,
      initials: string(character.initials, `${path}.initials`, 8, false),
    };
  });
  const characterIds = unique(characters, 'characters');
  const relationships = array(source.relationships ?? [], 'relationships', 0, 200).map((value, index) => {
    const path = `relationships[${index}]`;
    const relationship = record(value, path);
    const from = identifier(relationship.source, `${path}.source`);
    const to = identifier(relationship.target, `${path}.target`);
    if (!characterIds.has(from) || !characterIds.has(to)) fail(`${path} refers to an unknown character.`);
    if (from === to) fail(`${path} must connect two different characters.`);
    return {
      id: identifier(relationship.id, `${path}.id`), source: from, target: to,
      label: string(relationship.label, `${path}.label`, 200, false),
    };
  });
  unique(relationships, 'relationships');
  const scenes = array(source.scenes, 'scenes', 1, 200).map((value, index) => {
    const path = `scenes[${index}]`;
    const scene = record(value, path);
    if (!['scene', 'choice', 'ending'].includes(scene.type)) fail(`${path}.type must be scene, choice, or ending.`);
    if (!['station', 'rooftop', 'city'].includes(scene.background)) fail(`${path}.background must be station, rooftop, or city.`);
    const speaker = string(scene.speaker, `${path}.speaker`, 64);
    if (speaker && !characterIds.has(speaker)) fail(`${path}.speaker refers to an unknown character “${speaker}”.`);
    const choices = array(scene.choices, `${path}.choices`, 0, 12).map((value, choiceIndex) => {
      const choicePath = `${path}.choices[${choiceIndex}]`;
      const choice = record(value, choicePath);
      return {
        id: identifier(choice.id, `${choicePath}.id`),
        label: string(choice.label, `${choicePath}.label`, 200, false),
        target: identifier(choice.target, `${choicePath}.target`),
      };
    });
    unique(choices, `${path}.choices`);
    return {
      id: identifier(scene.id, `${path}.id`),
      title: string(scene.title, `${path}.title`, 160, false),
      type: scene.type,
      x: number(scene.x, `${path}.x`, -10000, 10000),
      y: number(scene.y, `${path}.y`, -10000, 10000),
      location: string(scene.location, `${path}.location`, 400),
      mood: string(scene.mood, `${path}.mood`, 200),
      duration: number(scene.duration, `${path}.duration`, 1, 600),
      background: scene.background,
      speaker,
      dialogue: string(scene.dialogue, `${path}.dialogue`, 12000),
      action: string(scene.action, `${path}.action`, 12000),
      choices,
    };
  });
  const sceneIds = unique(scenes, 'scenes');
  for (const scene of scenes) {
    for (const choice of scene.choices) {
      if (!sceneIds.has(choice.target)) fail(`choice “${choice.id}” refers to missing scene “${choice.target}”.`);
    }
  }
  const audio = record(source.audio, 'audio');
  if (typeof audio.muted !== 'boolean') fail('audio.muted must be true or false.');
  return {
    version: 1, title, subtitle, characters, relationships, scenes,
    audio: {
      ambient: number(audio.ambient, 'audio.ambient', 0, 100),
      music: number(audio.music, 'audio.music', 0, 100),
      voice: number(audio.voice, 'audio.voice', 0, 100),
      muted: audio.muted,
    },
  };
}

/** A deterministic screenplay export of the authored content and graph links. */
export function buildScript(project) {
  const story = validateProject(project);
  const characters = new Map(story.characters.map(character => [character.id, character]));
  const scenes = new Map(story.scenes.map(scene => [scene.id, scene]));
  const lines = [story.title.toUpperCase(), story.subtitle, '', 'CAST', ''];
  lines.push(...story.characters.map(character => `${character.name} — ${character.role || 'Character'}`));
  if (!story.characters.length) lines.push('Narrator');
  if (story.relationships.length) {
    lines.push('', 'RELATIONSHIPS', '');
    for (const relationship of story.relationships) {
      lines.push(`${characters.get(relationship.source).name} → ${characters.get(relationship.target).name}: ${relationship.label}`);
    }
  }
  lines.push('', 'STORY', 'The reading begins with the first scene. Choices point to their destination scenes.', '');
  story.scenes.forEach((scene, index) => {
    lines.push(`${String(index + 1).padStart(2, '0')}. ${scene.title.toUpperCase()} [${scene.id}]`,
      `${scene.type.toUpperCase()} · ${scene.location || 'Unspecified location'} · ${scene.duration}s`,
      `Mood: ${scene.mood || 'Unspecified'}`, '');
    if (scene.action) lines.push(scene.action, '');
    if (scene.dialogue) lines.push((characters.get(scene.speaker)?.name || 'Narrator').toUpperCase(), scene.dialogue, '');
    if (scene.choices.length) {
      lines.push(scene.choices.length > 1 ? 'CHOICES' : 'CONTINUE');
      for (const choice of scene.choices) lines.push(`→ ${choice.label} → ${scenes.get(choice.target).title} [${choice.target}]`);
    } else lines.push('END');
    lines.push('', '—'.repeat(48), '');
  });
  return lines.join('\n').trimEnd() + '\n';
}

const escapeHTML = text => String(text).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const serializeForHTML = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Self-contained reader. Images are optional base64 data URLs; no network is used. */
export function exportPlayerHTML(project, assetMap = {}) {
  const story = validateProject(project);
  const assets = {};
  for (const key of ['station', 'rooftop', 'city']) {
    const candidate = assetMap[key] || assetMap[`assets/${key}.png`];
    if (typeof candidate === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/.test(candidate)) {
      assets[key] = candidate.replace(/[\r\n]/g, '');
    }
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHTML(story.title)} · Mangamation</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f3ed;color:#262923;font-family:Arial,Helvetica,sans-serif}button{font:inherit;cursor:pointer}button:focus-visible{outline:3px solid #4f7554;outline-offset:4px}header{max-width:1120px;margin:auto;padding:30px 32px;display:flex;align-items:center;justify-content:space-between;gap:24px}.brand{font-weight:700;letter-spacing:-.6px;font-size:21px}.brand span{color:#728565;font-weight:400}.restart,.back{border:1px solid #d3d4c9;background:transparent;border-radius:7px;padding:9px 14px;color:#52604d}.back:disabled{opacity:.35;cursor:default}main{max-width:1056px;margin:auto;padding:0 24px 40px}.title{text-align:center;margin:13px 0 27px}h1{font-family:Georgia,serif;font-weight:400;font-size:40px;margin:0 0 8px}.subtitle{color:#777d70;font-size:14px;margin:0}.stage{position:relative;min-height:530px;background:linear-gradient(130deg,#232e39,#455463 50%,#cd9b86);border-radius:14px;overflow:hidden;color:#fff;box-shadow:0 20px 60px #363e2720;display:flex;flex-direction:column;justify-content:flex-end}.background{position:absolute;width:100%;height:100%;object-fit:cover;inset:0}.background[hidden]{display:none}.shade{position:absolute;inset:0;background:linear-gradient(transparent 15%,#111a2560 50%,#101b2ce8)}.location{position:absolute;left:28px;top:26px;font-size:10px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;color:#fffde6}.content{position:relative;padding:40px;z-index:1}.eyebrow{display:flex;align-items:center;gap:10px;margin-bottom:13px;font-size:12px;letter-spacing:1px}.avatar{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid #ffffff50;border-radius:50%;font-size:11px;font-weight:700;background:#87927f}.dialogue{font:27px/1.48 Georgia,serif;white-space:pre-line;margin:0 0 15px;max-width:850px}.action{max-width:780px;color:#d0d5db;font-size:13px;line-height:1.7;margin:0;white-space:pre-line}.choices{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}.choice{background:#f2f0e9;color:#2e382b;border:1px solid #f2f0e9;border-radius:7px;padding:13px 18px;text-align:left;font-size:13px;transition:transform .15s,background .15s}.choice:hover{background:#fff;transform:translateY(-2px)}.choice.secondary{background:#ffffff12;color:#fff;border-color:#ffffff50}.footer{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:18px 2px}.counter{font-size:12px;color:#707868}.hint{font-size:11px;color:#8b9285;text-align:center;margin-top:8px}.ending{color:#d9d4ad;font-size:12px;letter-spacing:2px;text-transform:uppercase;margin-bottom:16px}@media(max-width:600px){header{padding:22px}main{padding:0 14px 30px}h1{font-size:31px}.stage{min-height:570px}.content{padding:25px}.dialogue{font-size:24px}.choices{flex-direction:column}.choice{width:100%}.location{left:25px}.brand{font-size:18px}.subtitle{line-height:1.6}.footer{gap:8px}.counter{font-size:11px}}@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body>
<header><div class="brand">mangamation<span> / story player</span></div><button class="restart" id="restart">Start over ↺</button></header>
<main><div class="title"><h1>${escapeHTML(story.title)}</h1><p class="subtitle">${escapeHTML(story.subtitle)}</p></div>
<section class="stage" aria-label="Story scene"><img class="background" id="background" alt="" hidden><div class="shade"></div><div class="location" id="location"></div><div class="content" aria-live="polite"><div class="ending" id="ending" hidden>The end · A new beginning</div><div class="eyebrow"><span class="avatar" id="avatar"></span><span id="speaker"></span></div><p class="dialogue" id="dialogue"></p><p class="action" id="action"></p><div class="choices" id="choices"></div></div></section>
<div class="footer"><button class="back" id="back">← Previous scene</button><span class="counter" id="counter"></span></div><p class="hint">Choose your path. Use number keys for choices, or Enter to continue.</p></main>
<script id="story-data" type="application/json">${serializeForHTML({ story, assets })}</script>
<script>
(() => {
  'use strict';
  const { story, assets } = JSON.parse(document.getElementById('story-data').textContent);
  const byId = new Map(story.scenes.map(scene => [scene.id, scene]));
  const people = new Map(story.characters.map(character => [character.id, character]));
  const el = id => document.getElementById(id);
  let current = story.scenes[0].id;
  let history = [];
  function reset() { current = story.scenes[0].id; history = []; render(); }
  function go(id) { if (!byId.has(id)) return; history.push(current); current = id; render(); }
  function render() {
    const scene = byId.get(current);
    const person = people.get(scene.speaker);
    el('location').textContent = scene.location;
    el('speaker').textContent = person ? person.name : 'Narrator';
    el('avatar').textContent = person ? person.initials : 'N';
    el('avatar').style.backgroundColor = person ? person.color : '#87927f';
    el('dialogue').textContent = scene.dialogue;
    el('dialogue').hidden = !scene.dialogue;
    el('action').textContent = scene.action;
    el('action').hidden = !scene.action;
    el('ending').hidden = scene.choices.length !== 0;
    const image = assets[scene.background];
    el('background').hidden = !image;
    if (image) el('background').src = image;
    else el('background').removeAttribute('src');
    el('counter').textContent = scene.title + ' · ' + (history.length + 1) + ' scene' + (history.length ? 's' : '') + ' visited';
    el('back').disabled = history.length === 0;
    el('choices').replaceChildren();
    if (scene.choices.length) {
      scene.choices.forEach((choice, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice' + (index ? ' secondary' : '');
        button.textContent = (scene.choices.length > 1 ? (index + 1) + '. ' : '') + choice.label + ' →';
        button.addEventListener('click', () => go(choice.target));
        el('choices').append(button);
      });
    } else {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'choice'; button.textContent = 'Read again ↺';
      button.addEventListener('click', reset); el('choices').append(button);
    }
  }
  el('restart').addEventListener('click', reset);
  el('back').addEventListener('click', () => { if (history.length) { current = history.pop(); render(); } });
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.target?.tagName === 'BUTTON') return;
    const scene = byId.get(current);
    const index = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
    if (index >= 0 && scene.choices[index]) { event.preventDefault(); go(scene.choices[index].target); }
    else if (event.key === 'Enter' && scene.choices.length === 1) { event.preventDefault(); go(scene.choices[0].target); }
  });
  render();
})();
</script></body></html>`;
}

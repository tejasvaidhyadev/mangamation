import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { browserAI } from "../src/ai/connection.js";
import { createArtTools } from "../src/writing/manga-ai-art.js";
import { mangaArtworkStatus } from "../src/writing/manga-status.js";
import { mangaBuildPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob, saveArtworkJob } from "../src/writing/art-job.js";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { makePNG } from "../scripts/png.mjs";
import { ArtworkCapacityError } from "../src/media.js";
import { MAX_PROJECT_ARTWORK_FILES } from "../src/project-limits.js";

// A deliberately small DOM for exercising the actual build-dialog lifecycle.
// No browser, network, image decoder or paid model is used in this test.
function installDOM(t, image, raster = null) {
  class Node {
    constructor(tag = "", text = "") { this.tagName = tag; this.text = text; this.children = []; this.attrs = {}; this.listeners = {}; this.style = {}; }
    setAttribute(key, value) { this.attrs[key] = String(value); if (key === "value") this.value = String(value); if (key === "checked" || key === "selected") this[key] = true; }
    appendChild(child) { child.parent = this; this.children.push(child); if (this.tagName === "select" && (this.value === undefined || child.selected)) this.value = child.value; return child; }
    replaceChildren(...children) { this.children = []; this.text = ""; for (const child of children) this.appendChild(typeof child === "string" ? new Node("", child) : child); }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    removeEventListener() {}
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    focus() { document.activeElement = this; }
    get firstChild() { return this.children[0]; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
    set textContent(text) { this.text = String(text); this.children = []; }
    querySelectorAll(selector) {
      const matches = node => selector === "input:checked" ? node.tagName === "input" && node.checked :
        selector.startsWith(".") ? node.className?.split(" ").includes(selector.slice(1)) : node.tagName === selector;
      return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  const previous = Object.fromEntries(["document", "requestAnimationFrame", "createImageBitmap", "Image"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const document = { body: new Node("body"), activeElement: null, addEventListener() {}, removeEventListener() {},
    createTextNode: text => new Node("", text),
    createElement(tag) {
      const node = new Node(tag);
      if (tag === "canvas") {
        node.getContext = () => ({ drawImage() {}, clearRect() {} });
        node.toDataURL = () => raster ? png(node.width, node.height) : image;
      }
      return node;
    },
  };
  Object.assign(globalThis, { document, requestAnimationFrame: fn => fn(), createImageBitmap: async () => ({ width: 4, height: 4, close() {} }) });
  if (raster) {
    globalThis.createImageBitmap = async file => {
      const bytes = Buffer.from(await file.arrayBuffer());
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), close() {} };
    };
    globalThis.Image = class {
      set src(data) {
        this.data = data;
        if (!data) return;
        const bytes = Buffer.from(data.split(",")[1], "base64");
        this.naturalWidth = bytes.readUInt32BE(16); this.naturalHeight = bytes.readUInt32BE(20);
        const ready = () => queueMicrotask(() => this.onload?.());
        if (raster.load) raster.load(this, ready); else ready();
      }
      get src() { return this.data; }
    };
  }
  t.after(() => {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return document;
}

test("a partial build keeps saved images and its error across reopen, then resumes only missing work", async t => {
  let art;
  t.after(() => art?.destroy());
  const data = "data:image/png;base64," + makePNG(4, 4, () => [80, 100, 120]).toString("base64");
  const document = installDOM(t, data);
  t.mock.method(browserAI, "status", () => ({ configured: true, models: [{ id: "test", name: "Test" }], busy: false }));
  let requests = 0;
  t.mock.method(browserAI, "generate", async () => {
    requests++;
    if (requests === 2) throw new Error("Mock provider failed");
    return { data, model: "test" };
  });
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; Object.assign(scene, { cast: [], duration: 2, draft: "Rain fills the empty square.", dialogue: "", notes: "", placements: [] });
  const history = [], notices = [], states = [];
  let finish;
  const completed = () => new Promise(resolve => { finish = resolve; });
  const api = { project: p, projectId: "ui-test", commit(fn) { history.push(copy(p)); fn(); return true; },
    notify(message) { notices.push(message); finish?.(); }, setMangaBuildState(state) { states.push(state); } };
  art = createArtTools({ api, st: {}, currentScene: () => scene, rightScene: () => scene, refresh() {} });
  await art.open();
  const firstDone = completed();
  document.body.querySelectorAll("button").find(button => button.textContent === "Generate images").click();
  await firstDone;
  assert.equal(requests, 2, "the failure stops further paid work");
  assert.equal(history.length, 1);
  const saved = { ...scene.mangaArt };
  assert.equal(mangaArtworkStatus(p).generated, 1);
  assert.match(document.body.textContent, /Whole-book build stopped after 1 of 3 images/);
  assert.match(document.body.textContent, /Village encounter.*Mock provider failed/);
  assert.match(states.at(-1).message, /Mock provider failed/);
  assert.match(art.button().textContent, /Build stopped/);
  await art.open();
  assert.match(document.body.textContent, /Mock provider failed/, "closing/reopening does not lose the error");
  const retried = completed();
  document.body.querySelectorAll("button").find(button => button.textContent === "Continue building").click();
  await retried;
  assert.equal(requests, 4, "retry sends only the remaining panel and cover");
  for (const [key, value] of Object.entries(saved)) assert.equal(scene.mangaArt[key], value);
  assert.equal(mangaArtworkStatus(p).missing, 0);
  assert.equal(mangaArtworkStatus(p).outdated, 0);
  assert.doesNotMatch(art.button().textContent, /Build stopped/);
  await art.open();
  assert.doesNotMatch(document.body.textContent, /Mock provider failed/);
  assert.match(notices.at(-1), /2 images generated and saved/);
  assert.ok(states.some(state => state.phase === "preparing"));
  assert.ok(states.some(state => state.phase === "generating"));
  assert.ok(states.some(state => state.phase === "saving"));
});

const png = (width, height, color = 80) => "data:image/png;base64," + makePNG(width, height, () => [color, 100, 120]).toString("base64");
const fittingRequest = request => request.prompt.startsWith("Extend only the background");
const clickButton = (document, label) => {
  const button = document.body.querySelectorAll("button").find(node => node.textContent === label);
  assert.ok(button, `the dialog offers ${label}`); assert.ok(!button.disabled); button.click();
};

function fitFixture(t, { saved = false, raster = {}, duration = 2 } = {}) {
  const data = png(4, 4), document = installDOM(t, data, raster);
  t.mock.method(browserAI, "status", () => ({ configured: true, models: [{ id: "test", name: "Test" }], busy: false }));
  const p = figureOneProject(), scene = p.scenes[0]; p.scenes = [scene];
  Object.assign(scene, { cast: [], duration, draft: "Rain fills the empty square.", dialogue: "", notes: "", placements: [] });
  assert.ok(fitMangaPages(p));
  const history = [], states = [], notices = [], st = {};
  let finish;
  const completed = () => new Promise(resolve => { finish = resolve; });
  const api = { project: p, projectId: "fit-test", commit(fn) { history.push(copy(p)); fn(); return true; },
    notify(message) { notices.push(message); finish?.(message); }, setMangaBuildState(state) { states.push(state); } };
  if (saved) for (const target of mangaBuildPlan(p, { rtl: false })) {
    const plan = mangaBuildPlan(p, { rtl: false }), item = plan.find(item => item.key === target.key);
    saveArtworkJob(api, api.projectId, captureArtworkJob(p, plan, item), { name: "Original.png", data });
  }
  history.length = 0;
  const art = createArtTools({ api, st, currentScene: () => scene, rightScene: () => scene, refresh() {} });
  t.after(() => art.destroy());
  return { p, scene, data, document, api, st, art, history, states, notices, completed };
}

test("fitting-only retry extends only the unfinished saved picture and retains its original", { timeout: 10000 }, async t => {
  const f = fitFixture(t, { saved: true }), requests = [], originals = { ...f.scene.mangaArt }, cover = f.p.mangaCover;
  t.mock.method(browserAI, "generate", async request => {
    requests.push(request);
    assert.ok(fittingRequest(request), "fitting never requests a replacement drawing");
    assert.equal(request.references.length, 2);
    assert.equal(request.references[0], f.data, "the untouched drawing is the first model reference");
    if (requests.length === 2) throw new Error("Mock fitting failed");
    return { data: png(...request.size.split("x").map(Number)), model: "test" };
  });
  await f.art.fit();
  let done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests.length, 2); assert.equal(f.history.length, 1);
  assert.match(f.document.body.textContent, /Picture fitting stopped after 1 of 2 images/);
  const finishedKey = Object.keys(originals).find(key => f.scene.mangaArt[key] !== originals[key]);
  assert.ok(finishedKey); const fitted = f.scene.mangaArt[finishedKey];
  await f.art.fit();
  done = f.completed(); clickButton(f.document, "Continue building"); await done;
  assert.equal(requests.length, 3, "retry sends only the remaining fit");
  assert.equal(f.scene.mangaArt[finishedKey], fitted, "the completed fit is not requested again");
  assert.equal(f.p.mangaCover, cover, "fitting-only scope leaves the cover alone");
  for (const [key, source] of Object.entries(originals)) {
    assert.equal(f.scene.mangaArtFits[key].sourceAsset, source);
    assert.equal(f.p.assets[source].data, f.data);
  }
  assert.ok(mangaArtworkStatus(f.p).items.every(item => !item.needsFit && !item.outdated));
  assert.match(f.notices.at(-1), /1 image fitted and saved/);
});

for (const interruption of ["owner change", "Stop"]) test(`${interruption} while preparing a fit guide prevents a paid request`, { timeout: 10000 }, async t => {
  let ready, entered;
  const loading = new Promise(resolve => { entered = resolve; });
  const f = fitFixture(t, { saved: true, raster: { load(_image, resolve) { ready = resolve; entered(); } } });
  let requests = 0;
  t.mock.method(browserAI, "generate", async () => { requests++; return { data: f.data, model: "test" }; });
  const before = copy(f.p);
  await f.art.fit();
  const done = f.completed(); clickButton(f.document, "Generate images"); await loading;
  if (interruption === "owner change") f.api.projectId = "different-book";
  else clickButton(f.document, "Stop");
  ready();
  assert.match(await done, /Stopped\. 0 images saved/);
  assert.equal(requests, 0); assert.equal(f.history.length, 0);
  assert.deepEqual(f.p, before); assert.equal(f.art.isRunning(), false);
});

test("a saved normal drawing survives failed automatic fitting and Continue fits it before other work", { timeout: 10000 }, async t => {
  const f = fitFixture(t), requests = [];
  t.mock.method(browserAI, "generate", async request => {
    requests.push(request);
    if (requests.length === 2) {
      assert.ok(fittingRequest(request));
      throw new Error("Mock automatic fit failed");
    }
    return { data: requests.length === 1 ? f.data : png(...request.size.split("x").map(Number)), model: "test" };
  });
  await f.art.open();
  let done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests.length, 2); assert.equal(f.history.length, 1);
  assert.match(f.document.body.textContent, /Whole-book build stopped after 1 of 3 images/);
  assert.match(f.notices.at(-1), /1 image saved/);
  const savedKey = Object.keys(f.scene.mangaArt)[0], savedAsset = f.scene.mangaArt[savedKey];
  assert.equal(f.p.assets[savedAsset].data, f.data);
  await f.art.open();
  done = f.completed(); clickButton(f.document, "Continue building"); await done;
  assert.deepEqual(requests.map(fittingRequest), [false, true, true, false, true, false],
    "Continue fits the saved original first, then builds the remaining panel and cover");
  assert.equal(requests[2].references[0], f.data);
  assert.equal(f.scene.mangaArtFits[savedKey].sourceAsset, savedAsset);
  assert.equal(f.p.assets[savedAsset].data, f.data);
  const status = mangaArtworkStatus(f.p);
  assert.equal(status.missing, 0); assert.equal(status.outdated, 0);
  assert.ok(status.items.every(item => !item.needsFit));
});

test("a completed background extension retries its save without another paid request", { timeout: 10000 }, async t => {
  const f = fitFixture(t, { saved: true, duration: 1 }), requests = [];
  t.mock.method(browserAI, "generate", async request => {
    requests.push(request);
    return { data: png(...request.size.split("x").map(Number)), model: "test" };
  });
  const commit = f.api.commit;
  let reject = true;
  f.api.commit = fn => {
    if (reject) { reject = false; throw new ArtworkCapacityError("Mock full artwork storage"); }
    return commit(fn);
  };
  await f.art.fit();
  let done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests.length, 1); assert.equal(f.history.length, 0);
  assert.match(f.document.body.textContent, /completed image is kept in this tab/);
  clickButton(f.document, "Close");
  await f.art.fit();
  assert.match(f.document.body.textContent, /completed image is kept in this tab/, "dismissal keeps the completed result while storage is freed");
  done = f.completed(); clickButton(f.document, "Continue building"); await done;
  assert.equal(requests.length, 1, "the completed response is saved locally without any second paid request");
  assert.equal(f.history.length, 1);
  assert.equal(mangaArtworkStatus(f.p).fitting, 0);
  assert.match(f.notices.at(-1), /1 image fitted and saved/);
});

test("a completed drawing retries its save before automatic fitting and later panels", { timeout: 10000 }, async t => {
  const f = fitFixture(t), requests = [];
  t.mock.method(browserAI, "generate", async request => {
    requests.push(request);
    return { data: fittingRequest(request) ? png(...request.size.split("x").map(Number)) : f.data, model: "test" };
  });
  const commit = f.api.commit;
  let reject = true;
  f.api.commit = fn => {
    if (reject) { reject = false; throw new ArtworkCapacityError("Mock full artwork storage"); }
    return commit(fn);
  };
  await f.art.open();
  let done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests.length, 1); assert.equal(f.history.length, 0);
  done = f.completed(); clickButton(f.document, "Continue building"); await done;
  assert.deepEqual(requests.map(fittingRequest), [false, true, false, true, false], "no second request for the completed first drawing");
  assert.equal(mangaArtworkStatus(f.p).missing, 0);
  assert.equal(mangaArtworkStatus(f.p).fitting, 0);
});

test("an explicit panel redraw discards a pending fit instead of silently saving the extension", { timeout: 10000 }, async t => {
  const f = fitFixture(t, { saved: true, duration: 1 }), requests = [];
  t.mock.method(browserAI, "generate", async request => {
    requests.push(request);
    return { data: fittingRequest(request) ? png(...request.size.split("x").map(Number)) : f.data, model: "test" };
  });
  const commit = f.api.commit;
  let reject = true;
  f.api.commit = fn => {
    if (reject) { reject = false; throw new ArtworkCapacityError("Mock full artwork storage"); }
    return commit(fn);
  };
  await f.art.fit();
  let done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests.length, 1); assert.equal(f.history.length, 0);
  clickButton(f.document, "Close");
  const target = mangaBuildPlan(f.p, { rtl: false }).find(item => item.sceneId);
  await f.art.open([{ sceneId: target.sceneId, key: target.key }]);
  assert.doesNotMatch(f.document.body.textContent, /completed image is kept in this tab/);
  done = f.completed(); clickButton(f.document, "Continue building"); await done;
  assert.deepEqual(requests.map(fittingRequest), [true, false, true], "Rebuild draws a new panel, then fits that new drawing");
  assert.equal(f.history.length, 2);
});

for (const change of ["story", "project"]) test(`${change} discards a completed but unsaved fitting result`, { timeout: 10000 }, async t => {
  const f = fitFixture(t, { saved: true });
  t.mock.method(browserAI, "generate", async request => ({ data: png(...request.size.split("x").map(Number)), model: "test" }));
  const commit = f.api.commit;
  let reject = true;
  f.api.commit = fn => {
    if (reject) { reject = false; throw new ArtworkCapacityError("Mock full artwork storage"); }
    return commit(fn);
  };
  await f.art.fit();
  const done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.match(f.document.body.textContent, /completed image is kept in this tab/);
  if (change === "story") f.scene.notes = "Now a snowy mountain, not a square.";
  else if (change === "project") f.api.projectId = "other-book";
  await f.art.open();
  assert.doesNotMatch(f.document.body.textContent, /completed image is kept in this tab/);
  assert.equal(f.history.length, 0, "stale or cancelled responses never save");
  // The existing transaction checks remain authoritative even if pending edits
  // flush during a later save; a buffer must never bypass those checks.
  f.art.destroy();
});

test("a full referenced asset store blocks fitting before any paid request", { timeout: 10000 }, async t => {
  const f = fitFixture(t, { saved: true });
  f.scene.mangaThoughtImages = { storage: {} };
  for (let index = Object.keys(f.p.assets).length; index < MAX_PROJECT_ARTWORK_FILES; index++) {
    const id = `storage-${index}`;
    f.p.assets[id] = { name: id, data: `data:image/png;base64,${"A".repeat(index * 4 + 4)}` };
    f.scene.mangaThoughtImages.storage[id] = id;
  }
  let requests = 0;
  t.mock.method(browserAI, "generate", async () => { requests++; return { data: f.data, model: "test" }; });
  const before = copy(f.p);
  await f.art.fit();
  const done = f.completed(); clickButton(f.document, "Generate images"); await done;
  assert.equal(requests, 0); assert.equal(f.history.length, 0);
  assert.match(f.document.body.textContent, /artwork files/);
  assert.deepEqual(f.p, before, "preflight does not prune references or alter the book");
  f.art.destroy();
});

for (const pause of ["preparing", "generating", "saving"]) test(`Stop during ${pause} returns promptly and a late result never saves or advances the queue`, async t => {
  let art;
  t.after(() => art?.destroy());
  const data = "data:image/png;base64," + makePNG(4, 4, () => [90, 100, 110]).toString("base64");
  const document = installDOM(t, data);
  t.mock.method(browserAI, "status", () => ({ configured: true, models: [{ id: "test", name: "Test" }] }));
  let release, entered, notified, calls = 0, commits = 0, signal;
  const pending = new Promise(resolve => { release = resolve; });
  const phaseEntered = new Promise(resolve => { entered = resolve; });
  const finished = new Promise(resolve => { notified = resolve; });
  t.mock.method(browserAI, "generate", async (_request, requestSignal) => {
    calls++; signal = requestSignal;
    if (pause === "generating") { entered(); return pending; }
    return { data, model: "test" };
  });
  if (pause === "saving") globalThis.createImageBitmap = async () => { entered(); return pending; };
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; Object.assign(scene, { cast: [], duration: 2, draft: "Rain fills the empty square.", dialogue: "", notes: "", placements: [] });
  const states = [];
  art = createArtTools({ api: { project: p, projectId: "cancel-test", commit() { commits++; return true; },
    notify: notified, setMangaBuildState: state => states.push(state) }, st: {}, currentScene: () => scene, rightScene: () => scene, refresh() {} });
  await art.open();
  document.body.querySelectorAll("button").find(button => button.textContent === "Generate images").click();
  if (pause !== "preparing") await phaseEntered;
  assert.match(document.body.textContent, new RegExp(pause === "preparing" ? "Preparing references" : pause === "generating" ? "Generating" : "Saving"));
  assert.match(document.body.textContent, /0 of 3 saved/);
  const stop = document.body.querySelectorAll("button").find(button => button.textContent === "Stop");
  stop.click();
  assert.equal(stop.disabled, true); assert.equal(stop.textContent, "Stopping…");
  assert.match(await finished, /Stopped\. 0 images saved/);
  assert.equal(art.isRunning(), false);
  assert.ok(states.some(state => state.phase === "stopping"));
  assert.equal(commits, 0);
  if (signal) assert.equal(signal.aborted, true);
  release(pause === "saving" ? { width: 4, height: 4, close() {} } : { data, model: "test" });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(commits, 0, "late results cannot enter a transaction");
  assert.equal(calls, pause === "preparing" ? 0 : 1, "no next image is requested");
});

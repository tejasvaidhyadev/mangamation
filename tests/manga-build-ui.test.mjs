import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { browserAI } from "../src/ai/connection.js";
import { createArtTools } from "../src/writing/manga-ai-art.js";
import { mangaArtworkStatus } from "../src/writing/manga-status.js";
import { makePNG } from "../scripts/png.mjs";

// A deliberately small DOM for exercising the actual build-dialog lifecycle.
// No browser, network, image decoder or paid model is used in this test.
function installDOM(t, image) {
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
  const previous = Object.fromEntries(["document", "requestAnimationFrame", "createImageBitmap"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const document = { body: new Node("body"), activeElement: null, addEventListener() {}, removeEventListener() {},
    createTextNode: text => new Node("", text),
    createElement(tag) {
      const node = new Node(tag);
      if (tag === "canvas") { node.getContext = () => ({ drawImage() {} }); node.toDataURL = () => image; }
      return node;
    },
  };
  Object.assign(globalThis, { document, requestAnimationFrame: fn => fn(), createImageBitmap: async () => ({ width: 4, height: 4, close() {} }) });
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
});

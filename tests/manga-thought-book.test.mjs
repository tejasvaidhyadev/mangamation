import test from "node:test";
import assert from "node:assert/strict";
import { createBook } from "../src/writing/manga-book.js";

// Minimal DOM with capture/bubble propagation: these tests exercise the real
// reader handlers, not a second implementation of its gesture decisions.
function installDOM(t) {
  let doc;
  const camel = value => value.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
  class Element {
    constructor(tag = "", text = "") {
      this.tagName = tag; this.text = text; this.children = []; this.attrs = {}; this.dataset = {}; this.style = {};
      this.className = ""; this.listeners = new Map(); this.parentElement = null; this.ownerDocument = doc;
      this.clientWidth = 1000; this.clientHeight = 800; this.offsetWidth = 600; this.offsetHeight = 40; this.scrollTop = 0;
      this.captured = new Set();
      this.classList = { contains: value => this.className.split(" ").includes(value),
        add: value => { if (!this.classList.contains(value)) this.className += ` ${value}`; },
        remove: value => { this.className = this.className.split(" ").filter(part => part !== value).join(" "); },
        toggle: (value, on) => (on ?? !this.classList.contains(value)) ? this.classList.add(value) : this.classList.remove(value) };
    }
    setAttribute(name, value) {
      this.attrs[name] = String(value);
      if (name === "class") this.className = String(value);
      if (name === "disabled") this.disabled = true;
      if (name.startsWith("data-")) this.dataset[camel(name.slice(5))] = String(value);
    }
    getAttribute(name) { return this.attrs[name] ?? null; }
    removeAttribute(name) { delete this.attrs[name]; }
    appendChild(child) { child.remove(); child.parentElement = this; this.children.push(child); return child; }
    remove() {
      if (!this.parentElement) return;
      if (this.contains(doc.activeElement)) doc.activeElement = doc.body;
      this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null;
    }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); for (const child of children) this.appendChild(child); }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    get isConnected() { return doc.body.contains(this); }
    matches(selector) {
      return selector.split(",").some(part => {
        part = part.trim();
        if (part.includes(":not(") && this.disabled) return false;
        part = part.replace(/:not\([^)]*\)/g, "");
        const attrs = [...part.matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]+)['"]?)?\]/g)];
        if (!attrs.every(([, name, value]) => name.startsWith("data-") ?
          this.dataset[camel(name.slice(5))] !== undefined && (value === undefined || this.dataset[camel(name.slice(5))] === value) :
          (name === "hidden" && this.hidden || this.attrs[name] !== undefined) && (value === undefined || this.attrs[name] === value))) return false;
        part = part.replace(/\[[^\]]+\]/g, "");
        const [tag, ...classes] = part.split(".");
        return (!tag || tag === this.tagName) && classes.every(value => this.classList.contains(value));
      });
    }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, fn, options = false) {
      const list = this.listeners.get(type) || [];
      list.push({ fn, capture: options === true || options?.capture === true }); this.listeners.set(type, list);
    }
    removeEventListener(type, fn, options = false) {
      const capture = options === true || options?.capture === true;
      this.listeners.set(type, (this.listeners.get(type) || []).filter(value => value.fn !== fn || value.capture !== capture));
    }
    fire(type, values = {}) {
      const event = { type, target: this, defaultPrevented: false, stopped: false, ...values,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
      const path = [];
      for (let node = this; node; node = node.parentElement) path.push(node);
      if (!path.includes(doc)) path.push(doc);
      for (const capture of [true, false]) for (const node of capture ? [...path].reverse() : path) {
        for (const item of [...(node.listeners.get(type) || [])]) if (item.capture === capture) item.fn(event);
        if (event.stopped) return event;
      }
      return event;
    }
    focus() { doc.activeElement = this; }
    select() {}
    get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
    set textContent(value) { this.text = String(value); this.replaceChildren(); }
    get value() { return this._value ?? this.attrs.value ?? this.textContent; }
    set value(value) { this._value = value; }
    set innerHTML(value) { this.html = value; this.replaceChildren(); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 700, right: 1000, bottom: 700 }; }
    getScreenCTM() { return { inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) }; }
    setPointerCapture(id) { this.captured.add(id); }
    hasPointerCapture(id) { return this.captured.has(id); }
    releasePointerCapture(id) { this.captured.delete(id); this.fire("lostpointercapture", { pointerId: id }); }
  }
  doc = new Element("document"); doc.ownerDocument = doc;
  doc.body = new Element("body"); doc.activeElement = doc.body;
  doc.createElement = tag => new Element(tag); doc.createTextNode = text => new Element("", text);
  doc.querySelector = selector => doc.body.querySelector(selector);
  doc.defaultView = new Element("window");
  const previous = Object.fromEntries(["document", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  globalThis.document = doc;
  globalThis.window = Object.assign(doc.defaultView, { innerWidth: 1200, innerHeight: 900, matchMedia: () => ({ matches: true }) });
  const restore = () => { for (const [key, descriptor] of Object.entries(previous)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  } };
  return { doc, Element, restore };
}

function setup(t, mode = "pane", kind = "thought") {
  const dom = installDOM(t), moves = [], edited = [], turns = [], state = { page: 1, index: 0 };
  let builds = 0, pages = ["one", "two", "three", "four"];
  const book = createBook({ mode, state,
    getPages() { builds++; return { cover: "cover", pages }; },
    editInfo(data) { edited.push(data); return { kind: "para", label: "Thought", text: "Mia thinks of the garden.", removable: true }; },
    onSave() {}, [kind === "speech" ? "onSpeechMove" : "onThoughtMove"]: (data, position) => { moves.push({ data, position }); }, onTurn: page => turns.push(page),
  });
  dom.doc.body.appendChild(book.el);
  t.after(() => { try { book.destroy(); } finally { dom.restore(); } });
  book.render();
  const stage = book.el.querySelector(".w-book-stage"), parent = new dom.Element("g"), thought = new dom.Element("g");
  thought.className = "m-edit";
  thought.dataset = { scene: "s1", panel: "p1", speaker: "mia", thoughtIndex: "0", edit: "para", index: "0", thought: "true",
    dragX: "130", dragY: "150", dragWidth: "60", dragHeight: "40", dragBoundX: "100", dragBoundY: "100", dragBoundWidth: "250", dragBoundHeight: "180" };
  if (kind === "speech") { delete thought.dataset.thoughtIndex; delete thought.dataset.thought; thought.dataset.speechIndex = "0"; }
  parent.appendChild(thought); book.el.querySelector(".w-leaf").appendChild(parent);
  return { ...dom, book, stage, thought, state, moves, edited, turns, builds: () => builds, setPages: value => { pages = value; } };
}
const pointer = (x, y, pointerId = 1) => ({ clientX: x, clientY: y, pointerId, button: 0 });

test("createBook constructs and renders with thought controls, and tapping a thought opens its editor", t => {
  const g = setup(t);
  assert.equal(g.builds(), 1); assert.match(g.book.el.textContent, /1–2 \/ 4/);
  const page = g.state.page;
  assert.ok(g.thought.fire("pointerdown", pointer(140, 160)).defaultPrevented);
  assert.ok(g.book.isEditing(), "pending thought gestures hold the reader's live refresh");
  g.thought.fire("pointerup", pointer(141, 160));
  assert.equal(g.edited.length, 1); assert.equal(g.edited[0].thoughtIndex, "0");
  assert.ok(g.book.el.querySelector(".w-medit")); assert.deepEqual(g.moves, []);
  assert.equal(g.state.page, page); assert.deepEqual(g.turns, []);
});

test("real reader drag saves once without turning pages and flushes a deferred artwork refresh", async t => {
  const g = setup(t, "reader"), page = g.state.page;
  g.thought.fire("pointerdown", pointer(140, 160));
  assert.equal(g.book.refresh(), false); assert.equal(g.builds(), 1);
  g.thought.fire("pointermove", pointer(300, 200));
  assert.equal(g.thought.getAttribute("transform"), "translate(160 40)");
  g.thought.fire("pointerup", pointer(300, 200));
  assert.equal(g.moves.length, 1); assert.deepEqual(g.moves[0].position, { x: 1, y: 90 / 140 });
  assert.deepEqual(g.edited, []); assert.equal(g.state.page, page); assert.deepEqual(g.turns, []);
  assert.equal(g.thought.getAttribute("transform"), null);
  await Promise.resolve();
  assert.equal(g.builds(), 2, "queued art rerenders after the thought gesture ends");
  assert.equal(g.thought.isConnected, false, "the old page was replaced safely");
});

test("a second touch on the background cannot turn or pan the book during a thought drag", t => {
  const g = setup(t, "reader"), page = g.state.page, spread = g.book.el.querySelector(".w-spread");
  g.thought.fire("pointerdown", pointer(140, 160));
  g.thought.fire("pointermove", pointer(170, 160));
  g.stage.fire("pointerdown", pointer(900, 300, 2));
  g.stage.fire("pointermove", pointer(100, 300, 2));
  g.stage.fire("pointerup", pointer(100, 300, 2));
  assert.equal(g.state.page, page); assert.deepEqual(g.turns, []); assert.equal(spread.style.transform, "");
  assert.ok(g.book.isEditing());
  g.thought.fire("pointerup", pointer(170, 160));
  assert.equal(g.moves.length, 1); assert.deepEqual(g.edited, []);
});

test("cancelGesture reports a pending drag, restores the thought, and prevents a later save", t => {
  const g = setup(t);
  assert.equal(g.book.cancelGesture(), false);
  g.thought.fire("pointerdown", pointer(140, 160));
  g.thought.fire("pointermove", pointer(200, 180));
  assert.equal(g.book.cancelGesture(), true);
  assert.equal(g.thought.getAttribute("transform"), null);
  assert.equal(g.book.cancelGesture(), false); assert.equal(g.book.isEditing(), false);
  g.thought.fire("pointerup", pointer(200, 180));
  assert.deepEqual(g.moves, []); assert.deepEqual(g.edited, []); assert.deepEqual(g.turns, []);
});

test("focused thought arrow keys nudge it rather than navigating the real book", t => {
  const g = setup(t), page = g.state.page; g.thought.focus();
  const event = g.thought.fire("keydown", { key: "ArrowRight" });
  assert.ok(event.defaultPrevented); assert.equal(g.moves.length, 1);
  assert.equal(g.state.page, page); assert.deepEqual(g.turns, []);
  g.thought.fire("keydown", { key: "Home" });
  assert.equal(g.moves[1].position, null); assert.equal(g.state.page, page);
});


for (const mode of ["pane", "reader"]) test(`speech movement dispatches once without turning the ${mode} book`, t => {
    const g = setup(t, mode, "speech"), page = g.state.page;
    assert.ok(g.thought.fire("pointerdown", pointer(140, 160)).defaultPrevented);
    g.thought.fire("pointermove", pointer(250, 210));
    assert.equal(g.moves.length, 0);
    g.thought.fire("pointerup", pointer(250, 210));
    assert.equal(g.moves.length, 1);
    assert.equal(g.moves[0].data.speechIndex, "0");
    assert.equal(g.moves[0].data.thoughtIndex, undefined);
    assert.equal(g.state.page, page); assert.deepEqual(g.turns, []);
});

test("speech keyboard movement, edit and reset use the speech callback and wording", t => {
  const g = setup(t, "reader", "speech"), page = g.state.page;
  assert.ok(g.thought.fire("keydown", { key: "ArrowUp" }).defaultPrevented);
  assert.equal(g.moves.length, 1); assert.equal(g.state.page, page);
  g.thought.fire("keydown", { key: "Home" });
  assert.equal(g.moves.at(-1).position, null);
  g.thought.fire("keydown", { key: "Enter" });
  assert.match(g.book.el.textContent, /Drag the speech bubble over the picture/);
  const reset = g.book.el.querySelectorAll("button").find(button => button.textContent === "Reset position");
  assert.ok(reset); reset.fire("click");
  assert.equal(g.moves.length, 3); assert.equal(g.moves.at(-1).position, null);
  assert.equal(g.book.el.querySelector(".w-medit"), null);
});


test("reader refresh follows the authored panel when compact pages change, and explicit turns still win", t => {
  const g = setup(t, "reader");
  const a = { sceneId: "s1", key: "a" }, b = { sceneId: "s1", key: "b" }, c = { sceneId: "s2", key: "c" }, d = { sceneId: "s2", key: "d" };
  const original = ["one", "two", "three", "four"]; original.panels = [[a], [b], [c], [d]];
  g.setPages(original); g.state.page = 3; g.book.render();
  const compact = ["first", "second"]; compact.panels = [[a, b], [c, d]];
  g.setPages(compact); g.book.refresh();
  assert.equal(g.state.page, 2);
  g.state.page = 1; g.book.render();
  assert.equal(g.state.page, 1, "explicit navigation is not pulled back to the old anchor");
});

test("the focused bubble's panel stays selected when its old page splits", t => {
  const g = setup(t, "reader", "speech");
  const a = { sceneId: "s1", key: "a" }, b = { sceneId: "s1", key: "p1" };
  const original = ["both"]; original.panels = [[a, b]];
  g.setPages(original); g.book.render();
  g.book.el.querySelector(".w-leaf").appendChild(g.thought); g.thought.focus();
  const split = ["first", "second"]; split.panels = [[a], [b]];
  g.setPages(split); g.book.refresh();
  assert.equal(g.state.page, 2);
});

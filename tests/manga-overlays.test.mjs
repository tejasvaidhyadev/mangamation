import test from 'node:test';
import assert from 'node:assert/strict';
import { el, modal, popover, closePopover } from '../src/writing/writing-dom.js';
import { createBook, attachEditor } from '../src/writing/manga-book.js';

// Exercise the actual reader and overlay handlers without a browser or a model.
function installDOM(t) {
  const listeners = [];
  class Element {
    constructor(tag = '', text = '') {
      this.tagName = tag; this.text = text; this.children = []; this.attrs = {}; this.style = {};
      this.className = ''; this.listeners = new Map(); this.clientWidth = 1000; this.clientHeight = 800; this.offsetHeight = 40; this.scrollTop = 0;
      this.classList = { contains: value => this.className.split(' ').includes(value),
        add: value => { if (!this.classList.contains(value)) this.className += ` ${value}`; },
        remove: value => { this.className = this.className.split(' ').filter(part => part !== value).join(' '); },
        toggle: (value, on) => (on ?? !this.classList.contains(value)) ? this.classList.add(value) : this.classList.remove(value) };
    }
    setAttribute(name, value) { this.attrs[name] = String(value); if (name === 'class') this.className = String(value); if (name === 'disabled') this.disabled = true; }
    appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
    replaceChildren(...children) { for (const child of this.children) child.parentNode = null; this.children = []; for (const child of children) this.appendChild(child); }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    get isConnected() { return document.body.contains(this); }
    get parentElement() { return this.parentNode; }
    matches(selector) {
      if (selector.includes(':not(') && this.disabled) return false;
      selector = selector.replace(/:not\([^)]*\)/g, '');
      if (selector.startsWith('.')) return selector.slice(1).split('.').every(value => this.classList.contains(value));
      if (selector === '[hidden]') return this.hidden || 'hidden' in this.attrs;
      if (selector === "[tabindex='0']") return this.tabIndex === 0 || this.attrs.tabindex === '0';
      return this.tagName === selector;
    }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(selector.split(',').some(part => child.matches(part.trim())) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    closest(selector) { return selector.split(',').some(part => this.matches(part.trim())) ? this : this.parentNode?.closest(selector) || null; }
    addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
    removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) || []).filter(value => value !== fn)); }
    focus() { document.activeElement = this; }
    select() {}
    get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this.text = value; this.replaceChildren(); }
    get value() { return this._value ?? (this.tagName === 'select' ? this.children.find(child => 'selected' in child.attrs)?.attrs.value || this.children[0]?.attrs.value : this.attrs.value ?? this.textContent); }
    set value(value) { this._value = value; }
    getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 }; }
  }
  const previous = Object.fromEntries(['document', 'window'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const document = { body: new Element('body'), activeElement: null,
    createElement: tag => new Element(tag), createTextNode: text => new Element('', text),
    querySelector: selector => document.body.querySelector(selector),
    addEventListener: (type, fn, capture = false) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn) => { const index = listeners.findIndex(item => item.type === type && item.fn === fn); if (index >= 0) listeners.splice(index, 1); },
  };
  document.activeElement = document.body;
  globalThis.document = document;
  globalThis.window = { innerWidth: 1200, innerHeight: 900, matchMedia: () => ({ matches: true }) };
  t.after(() => { closePopover(); for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { document, listeners, key(key, shiftKey = false) {
    const event = { key, shiftKey, target: document.activeElement, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    for (const capture of [true, false]) for (const item of [...listeners]) {
      if (!event.stopped && item.type === 'keydown' && item.capture === capture) item.fn(event);
    }
    return event;
  } };
}

test('bubble side editor saves only positioning and keeps the complete original source', t => {
  const dom = installDOM(t), host = el('div'), lettering = el('g', { class: 'm-panel-lettering' });
  lettering.dataset = { panel: 'panelkey' };
  const bubble = el('g', { class: 'm-edit' }, el('rect', { class: 'm-speech-body' }));
  bubble.dataset = { edit: 'para', from: 'speech', scene: 'scene1', index: '0', sentence: '2', speaker: 'person1' };
  host.appendChild(lettering); lettering.appendChild(bubble); dom.document.body.appendChild(host);
  const original = 'Complete original '.repeat(400) + 'ENDING.';
  let saved;
  const editor = attachEditor(host, { editInfo(data) {
    assert.equal(data.panel, 'panelkey'); assert.equal(data.bubble, 'true');
    return { kind: 'para', label: 'Speech in draft', text: original, removable: true, bubbleSide: 'auto' };
  }, onSave(data, value) { saved = { data, value }; } });
  editor.open(bubble);
  const select = host.querySelector('select'), text = host.querySelector('textarea');
  assert.equal(select.attrs['aria-label'], 'Character side in this picture');
  assert.equal(text.value, original);
  select.value = 'right';
  host.querySelectorAll('button').find(button => button.textContent === 'Save').listeners.get('click')[0]();
  assert.equal(saved.value.text, original); assert.equal(saved.value.textChanged, false);
  assert.equal(saved.value.bubbleSide, 'right'); assert.equal(saved.value.speakerId, 'person1');
  assert.equal(saved.data.panel, 'panelkey'); assert.equal(editor.isOpen(), false);

  editor.open(bubble);
  const wording = host.querySelector('textarea'), side = host.querySelector('select');
  wording.value = 'Changed source.';
  wording.listeners.get('input')[0]();
  assert.equal(side.disabled, true, 'a new source will have a new picture key');
  host.querySelectorAll('button').find(button => button.textContent === 'Save').listeners.get('click')[0]();
  assert.equal(saved.value.textChanged, true); assert.equal(saved.value.bubbleSide, undefined);
});

test('thought image editor chooses and removes a library picture without changing the full source', t => {
  const dom = installDOM(t), host = el('div'); dom.document.body.appendChild(host);
  const bubble = el('g', { class: 'm-edit' }, el('rect', { class: 'm-thought-body' }));
  bubble.dataset = { edit: 'para', from: 'speech', scene: 'scene1', panel: 'thought1', speaker: 'person1', index: '0', sentence: '0' };
  host.appendChild(bubble);
  const original = '“' + 'Complete remembered detail '.repeat(100) + 'ENDING,” Edda thinks.';
  let saved;
  const editor = attachEditor(host, { editInfo(data) {
    assert.equal(data.thought, 'true');
    return { kind: 'para', label: 'Thought in draft', text: original, removable: true, thoughtImage: null,
      thoughtImages: [{ id: 'garden', label: 'Rooftop garden.png', data: 'data:image/png;base64,AAAA' }] };
  }, onSave(data, value) { saved = { data, value }; } });
  editor.open(bubble);
  const picture = host.querySelector('select');
  assert.equal(picture.attrs['aria-label'], 'Thought picture');
  assert.equal(picture.value, '');
  picture.value = 'garden'; picture.listeners.get('change')[0]();
  assert.equal(host.querySelector('img').src, 'data:image/png;base64,AAAA');
  host.querySelectorAll('button').find(button => button.textContent === 'Save').listeners.get('click')[0]();
  assert.equal(saved.value.thoughtImage, 'garden'); assert.equal(saved.value.textChanged, false);
  assert.equal(saved.value.text, original); assert.equal(saved.data.speaker, 'person1');
  assert.equal(editor.isOpen(), false);

  editor.open(bubble);
  host.querySelectorAll('button').find(button => button.textContent === 'Save').listeners.get('click')[0]();
  assert.equal(saved.value.thoughtImage, null, 'Text only removes the image assignment');
});

test('changing thought wording disables picture assignment until the new source is saved', t => {
  const dom = installDOM(t), host = el('div'); dom.document.body.appendChild(host);
  const bubble = el('g', { class: 'm-edit' });
  bubble.dataset = { edit: 'para', scene: 's', panel: 'p', speaker: 'a', thought: 'true' }; host.appendChild(bubble);
  let saved;
  const editor = attachEditor(host, { editInfo: () => ({ kind: 'para', label: 'Thought', text: 'A thinks of the garden.',
    thoughtImage: null, thoughtImages: [] }), onSave: (data, value) => { saved = value; } });
  editor.open(bubble);
  const text = host.querySelector('textarea'); text.value = 'A remembers the train.'; text.listeners.get('input')[0]();
  assert.equal(host.querySelector('select').disabled, true);
  assert.equal(host.querySelectorAll('button').find(button => button.textContent === 'Upload thought image').disabled, true);
  host.querySelectorAll('button').find(button => button.textContent === 'Save').listeners.get('click')[0]();
  assert.equal(saved.textChanged, true); assert.equal(saved.thoughtImage, undefined);
});

test('thought upload waits for saving, prevents duplicate submits, and cancels safely', async t => {
  const dom = installDOM(t), host = el('div'); dom.document.body.appendChild(host);
  const bubble = el('g', { class: 'm-edit' });
  bubble.dataset = { edit: 'para', scene: 's', panel: 'p', speaker: 'a', thought: 'true' }; host.appendChild(bubble);
  let saved, finish, calls = 0;
  const editor = attachEditor(host, { editInfo: () => ({ kind: 'para', label: 'Thought', text: 'A thinks of the garden.', thoughtImage: null, thoughtImages: [], bubbleSide: 'auto' }),
    onSave(data, value) { saved = value; calls++; return new Promise(resolve => { finish = resolve; }); } });
  editor.open(bubble);
  const upload = host.querySelector('input'), file = { name: 'Garden drawing.png', type: 'image/png' };
  upload.files = [file]; upload.listeners.get('change')[0]();
  const save = host.querySelectorAll('button').find(button => button.textContent === 'Save');
  save.listeners.get('click')[0](); save.listeners.get('click')[0]();
  assert.equal(calls, 1); assert.equal(saved.thoughtImageFile, file); assert.equal(saved.textChanged, false);
  assert.equal(saved.bubbleSide, undefined, 'upload does not silently ignore a simultaneously selected side');
  assert.equal(editor.isOpen(), true); assert.equal(host.querySelector('textarea').disabled, true);
  host.querySelectorAll('button').find(button => button.textContent === 'Cancel').listeners.get('click')[0]();
  assert.equal(saved.signal.aborted, true); assert.equal(editor.isOpen(), false);
  finish(false); await Promise.resolve(); await Promise.resolve();
  assert.equal(editor.isOpen(), false);
});

test('fullscreen menus and dialogs sit above the reader, own keys, and restore usable focus', async t => {
  let book; t.after(() => book?.destroy());
  const dom = installDOM(t), reader = el('div', { class: 'w-reader' }); dom.document.body.appendChild(reader);
  const state = { page: 1, index: 0 }; let closedReader = 0;
  book = createBook({ getPages: () => ({ cover: 'cover', pages: ['one', 'two', 'three'] }), state, mode: 'reader', editInfo: () => null, onSave() {}, onClose() { closedReader++; } });
  reader.appendChild(book.el); book.render(); book.el.focus();
  const action = el('button', {}, 'Build manga');
  const menu = popover(100, 100, action);
  await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(menu.parentNode, reader, 'menus share the reader stacking context above the book');
  assert.equal(dom.document.activeElement, action);
  dom.key('ArrowRight'); assert.equal(state.page, 1, 'menu interaction cannot turn the book');
  dom.key('Escape'); assert.equal(closedReader, 0); assert.equal(menu.isConnected, false); assert.equal(dom.document.activeElement, book.el);

  const detachedAction = el('button', {}, 'Rebuild');
  popover(100, 100, detachedAction); await Promise.resolve(); detachedAction.focus();
  const first = el('button', {}, 'Cancel'), last = el('button', {}, 'Generate');
  let closeCount = 0;
  const dialog = modal(el('div', {}, first, last), { onClose() { closeCount++; } });
  closePopover(); await Promise.resolve();
  assert.equal(dialog.box.parentNode.parentNode, reader, 'the Build dialog is also above the reader');
  first.focus(); dom.key('Tab', true); assert.equal(dom.document.activeElement, last);
  dom.key('Tab'); assert.equal(dom.document.activeElement, first, 'Tab wraps within the dialog, not reader controls');
  dom.key('ArrowRight'); assert.equal(state.page, 1);
  dom.key('Escape'); assert.equal(closeCount, 1); assert.equal(closedReader, 0);
  assert.equal(dom.document.activeElement, book.el, 'a detached panel-menu button falls back to the visible reader');
  dialog.close(); assert.equal(closeCount, 1, 'close is idempotent');
  dom.key('ArrowRight'); assert.equal(state.page, 3, 'book navigation resumes after the dialog closes');
  book.destroy(); assert.equal(dom.listeners.length, 0, 'reader and overlay handlers are removed');
});

test('a running non-dismissible dialog still owns Escape and traps focus when empty', async t => {
  const dom = installDOM(t), trigger = el('button', {}, 'Build manga'); dom.document.body.appendChild(trigger); trigger.focus();
  const dialog = modal(el('div'), { canClose: () => false }); await Promise.resolve();
  assert.equal(dialog.box.parentNode.parentNode, dom.document.body, 'ordinary workspace dialogs retain their body host');
  assert.equal(dom.document.activeElement, dialog.box);
  const event = dom.key('Escape'); assert.equal(event.defaultPrevented, true); assert.equal(dialog.box.isConnected, true);
  assert.equal(dom.key('Tab').defaultPrevented, true);
  dialog.close(); assert.equal(dom.document.activeElement, trigger); assert.equal(dom.listeners.length, 0);
});

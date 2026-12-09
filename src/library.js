import { createStore, get, getMany, set, update, entries, promisifyRequest } from "idb-keyval";
import { copy, uid, validateProject } from "./model.js";

const PROJECT_PREFIX = "project:";
const ASSET_STORAGE_VERSION = 1;
const revisionError = () => new Error(
  "This story changed in another tab. Save a copy from the project library to keep your edits.",
);

/**
 * Project metadata and immutable artwork use separate rows in the same store.
 * Saving a paragraph writes only metadata. A revision check and any new artwork
 * commit in one transaction, so another tab cannot overwrite or mix snapshots.
 * Legacy records stay readable and are migrated only on their next valid save.
 */
export class ProjectLibrary {
  constructor(store = createStore("mangamation-library", "projects")) {
    this.store = store;
    this.memory = null;
    // Only retain the last opened/saved story's bytes. Strings are immutable;
    // comparing them here also catches replacement artwork under an existing ID.
    this.assetCache = new Map();
  }
  get sessionOnly() {
    return this.memory !== null;
  }
  useMemory() {
    this.memory = new Map();
    this.assetCache.clear();
  }
  async read(key) {
    return this.memory ? copy(this.memory.get(key)) : get(key, this.store);
  }
  async write(key, value) {
    if (this.memory) this.memory.set(key, copy(value));
    else await set(key, value, this.store);
  }
  async change(key, updater) {
    if (this.memory) this.memory.set(key, copy(updater(copy(this.memory.get(key)))));
    else await update(key, updater, this.store);
  }
  async all() {
    return this.memory ? copy([...this.memory.entries()]) : entries(this.store);
  }
  async current() {
    const id = await this.read("active");
    return id ? this.open(id) : null;
  }
  async open(id) {
    const record = await this.read(`${PROJECT_PREFIX}${id}`);
    if (!record || record.archived) return null;
    let project = record.project;
    const cache = new Map();
    if (record.assetStorage !== undefined) {
      if (record.assetStorage !== ASSET_STORAGE_VERSION)
        throw new Error("This story uses a newer artwork storage format.");
      const assets = Object.entries(project.assets || {});
      const keys = assets.map(([assetId]) => record.assetKeys?.[assetId]);
      if (keys.some((key) => typeof key !== "string" || !key.startsWith("artwork:")))
        throw new Error("Saved artwork references are incomplete. This story has not been changed.");
      // Asset rows never change or disappear. Even if a different tab saves
      // between these reads, these keys still describe exactly this revision.
      const data = this.memory
        ? keys.map((key) => this.memory.get(key))
        : await getMany(keys, this.store);
      project = { ...project, assets: {} };
      assets.forEach(([assetId, asset], i) => {
        if (typeof data[i] !== "string")
          throw new Error("Saved artwork is missing. This story has not been changed.");
        project.assets[assetId] = { ...asset, data: data[i] };
        cache.set(assetId, { data: data[i], key: keys[i] });
      });
    }
    const validated = validateProject(project, { restoreSuggestions: true });
    this.assetCache = cache;
    return { ...record, project: validated };
  }
  async activate(id) {
    await this.write("active", id);
  }
  async create(project) {
    const id = uid("project");
    const record = await this.save(id, project, 0);
    await this.activate(id);
    return record;
  }
  async save(id, project, expectedRevision) {
    const snapshot = validateProject(project, { restoreSuggestions: true });
    const assets = {}, assetKeys = {}, writes = [], cache = new Map();
    for (const [assetId, asset] of Object.entries(snapshot.assets)) {
      const { data, ...metadata } = asset;
      const previous = this.assetCache.get(assetId);
      const unchanged = previous && previous.data === data;
      const key = unchanged ? previous.key : `artwork:${uid("image")}`;
      assets[assetId] = metadata;
      assetKeys[assetId] = key;
      cache.set(assetId, { data, key });
      if (!unchanged) writes.push([key, data]);
    }
    const saved = {
      id,
      revision: expectedRevision + 1,
      updatedAt: new Date().toISOString(),
      archived: false,
      assetStorage: ASSET_STORAGE_VERSION,
      assetKeys,
      project: { ...snapshot, assets },
    };
    const projectKey = `${PROJECT_PREFIX}${id}`;
    if (this.memory) {
      if ((this.memory.get(projectKey)?.revision || 0) !== expectedRevision) throw revisionError();
      // Prepare every value before mutating memory, matching the transaction's
      // all-or-nothing behavior if a value cannot be cloned.
      const prepared = writes.map(([key, data]) => [key, copy(data)]);
      const record = copy(saved);
      for (const [key, data] of prepared) this.memory.set(key, data);
      this.memory.set(projectKey, record);
    } else {
      await this.store("readwrite", (store) => new Promise((resolve, reject) => {
        const tx = store.transaction;
        let failure;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure || tx.error || new Error("The story could not be saved."));
        const request = store.get(projectKey);
        request.onsuccess = () => {
          try {
            if ((request.result?.revision || 0) !== expectedRevision) throw revisionError();
            for (const [key, data] of writes) store.add(data, key);
            store.put(saved, projectKey);
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      }));
    }
    // Never cache keys from a failed transaction. Keep old image rows so a
    // concurrent reader or an Undo snapshot can still recover its artwork.
    this.assetCache = cache;
    return { ...saved, project: snapshot };
  }
  async list({ archived = false } = {}) {
    // Do not read artwork rows just to populate the project chooser.
    const records = this.memory
      ? [...this.memory.entries()].filter(([key]) => String(key).startsWith(PROJECT_PREFIX)).map(([, value]) => value)
      : await this.store("readonly", (store) => promisifyRequest(store.getAll(
        IDBKeyRange.bound(PROJECT_PREFIX, `${PROJECT_PREFIX}\uffff`),
      )));
    return records
      .filter((record) => !!record.archived === archived)
      .map((r) => ({
        id: r.id,
        title: r.project.title,
        subtitle: r.project.subtitle,
        updatedAt: r.updatedAt,
        revision: r.revision,
        scenes: r.project.scenes.length,
        panels: r.project.scenes.reduce((n, s) => n + s.panels.length, 0),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async archive(id, archived = true) {
    await this.change(`${PROJECT_PREFIX}${id}`, (r) => {
      if (!r) throw new Error("Project not found.");
      return { ...r, archived, revision: r.revision + 1 };
    });
  }
}

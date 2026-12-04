import { createStore, get, set, update, entries } from "idb-keyval";
import { uid, validateProject } from "./model.js";

/** Small adapter around idb-keyval; optimistic revisions prevent silent cross-tab overwrites. */
export class ProjectLibrary {
  constructor(store = createStore("mangamation-library", "projects")) {
    this.store = store;
    this.memory = null;
  }
  get sessionOnly() {
    return this.memory !== null;
  }
  useMemory() {
    this.memory = new Map();
  }
  async read(key) {
    return this.memory
      ? structuredClone(this.memory.get(key))
      : get(key, this.store);
  }
  async write(key, value) {
    if (this.memory) this.memory.set(key, structuredClone(value));
    else await set(key, value, this.store);
  }
  async change(key, updater) {
    if (this.memory)
      this.memory.set(
        key,
        structuredClone(updater(structuredClone(this.memory.get(key)))),
      );
    else await update(key, updater, this.store);
  }
  async all() {
    return this.memory
      ? structuredClone([...this.memory.entries()])
      : entries(this.store);
  }
  async current() {
    const id = await this.read("active");
    return id ? this.open(id) : null;
  }
  async open(id) {
    const record = await this.read(`project:${id}`);
    if (!record || record.archived) return null;
    return {
      ...record,
      project: validateProject(record.project, { restoreSuggestions: true }),
    };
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
    let saved;
    await this.change(`project:${id}`, (previous) => {
      if ((previous?.revision || 0) !== expectedRevision)
        throw new Error(
          "This story changed in another tab. Save a copy from the project library to keep your edits.",
        );
      saved = {
        id,
        revision: expectedRevision + 1,
        updatedAt: new Date().toISOString(),
        archived: false,
        project: snapshot,
      };
      return saved;
    });
    return saved;
  }
  async list({ archived = false } = {}) {
    return (await this.all())
      .filter(
        ([key, value]) =>
          String(key).startsWith("project:") && !!value.archived === archived,
      )
      .map(([, r]) => ({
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
    await this.change(`project:${id}`, (r) => {
      if (!r) throw new Error("Project not found.");
      return { ...r, archived, revision: r.revision + 1 };
    });
  }
}

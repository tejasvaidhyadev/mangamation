import { createStore, get, set, update, entries } from "idb-keyval";
import { uid, validateProject } from "./model.js";

/** Small adapter around idb-keyval; optimistic revisions prevent silent cross-tab overwrites. */
export class ProjectLibrary {
  constructor(store = createStore("mangamation-library", "projects")) {
    this.store = store;
  }
  async current() {
    const id = await get("active", this.store);
    return id ? this.open(id) : null;
  }
  async open(id) {
    const record = await get(`project:${id}`, this.store);
    if (!record || record.archived) return null;
    return {
      ...record,
      project: validateProject(record.project, { restoreSuggestions: true }),
    };
  }
  async activate(id) {
    await set("active", id, this.store);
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
    await update(
      `project:${id}`,
      (previous) => {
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
      },
      this.store,
    );
    return saved;
  }
  async list({ archived = false } = {}) {
    return (await entries(this.store))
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
    await update(
      `project:${id}`,
      (r) => {
        if (!r) throw new Error("Project not found.");
        return { ...r, archived, revision: r.revision + 1 };
      },
      this.store,
    );
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import { bookLayout, bookPosition, bookTurnIndex, BOOK_ASPECT, bookPanelPage } from "../src/writing/book-navigation.js";
import { figureOneProject, copy } from "../src/model.js";
import { chapterBeats, layoutPages, renderPages } from "../src/writing/manga-render.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { deleteMangaPanel } from "../src/writing/manga-panels.js";

test("single pages and facing pages traverse every page once with no synthetic blank end page", () => {
  for (const total of [0, 1, 2, 3, 10, 101]) {
    const pages = Array.from({ length: total }, (_, i) => `page-${i + 1}`);
    for (const width of [220, 600, 1400]) {
      const { views } = bookLayout({ cover: "cover", pages }, { width, height: 900 });
      const visited = [];
      for (let index = 0; ;) {
        visited.push(...views[index].pages);
        const next = bookTurnIndex(views, index, 1);
        if (next === index) break;
        index = next;
      }
      assert.deepEqual(visited, ["cover", ...pages]);
      assert.ok(views.every(view => view.pages.length >= 1 && view.pages.length <= 2));
      const reversed = [];
      for (let index = views.length - 1; ;) {
        reversed.push(...[...views[index].pages].reverse());
        const prev = bookTurnIndex(views, index, -1);
        if (prev === index) break;
        index = prev;
      }
      assert.deepEqual(reversed, ["cover", ...pages].reverse());
      assert.equal(bookTurnIndex(views, 0, -1), 0);
      assert.equal(bookTurnIndex(views, views.length - 1, 1), views.length - 1);
    }
  }
});

test("resizing keeps the actual page selected, and deleting later pages clamps the bookmark", () => {
  const pages = Array.from({ length: 7 }, (_, i) => `page-${i + 1}`);
  const wide = bookLayout({ cover: "cover", pages }, { width: 1400, height: 900 });
  const narrow = bookLayout({ cover: "cover", pages }, { width: 300, height: 900 });
  assert.equal(wide.spread, true); assert.equal(narrow.spread, false);
  for (let page = 0; page <= pages.length; page++) {
    for (const book of [wide, narrow, wide]) {
      const position = bookPosition(book.views, page, book.total);
      assert.equal(position.page, page);
      assert.ok(book.views[position.index].pages.includes(page ? `page-${page}` : "cover"));
    }
  }
  const shorter = bookLayout({ cover: "cover", pages: pages.slice(0, 2) }, { width: 1400, height: 900 });
  assert.deepEqual(bookPosition(shorter.views, 7, shorter.total), { page: 2, index: 1 });
  assert.deepEqual(bookPosition(shorter.views, -3, shorter.total), { page: 0, index: 0 });
});

test("transient empty books and books without a cover resolve page zero safely", () => {
  const withoutCover = bookLayout({ cover: "", pages: ["one", "two", "three"] }, { width: 300, height: 900 });
  assert.deepEqual(bookPosition(withoutCover.views, 0, withoutCover.total), { page: 1, index: 0 });
  const empty = bookLayout({ cover: "", pages: [] }, { width: 300, height: 900 });
  assert.deepEqual(empty.views, []);
  assert.deepEqual(bookPosition(empty.views, 10, empty.total), { page: 0, index: 0 });
  assert.equal(bookTurnIndex(empty.views, 0, 1), -1);
});

test("book geometry fits narrow or short available space and never creates negative page sizes", () => {
  for (const width of [1, 80, 250, 500, 1500]) for (const height of [2, 100, 300, 1000]) {
    const book = bookLayout({ cover: "cover", pages: ["one", "two", "three"] }, { width, height, reader: true });
    assert.ok(book.pageW > 0 && book.pageW * (book.spread ? 2 : 1) <= width);
    assert.ok(book.pageW * BOOK_ASPECT <= height);
  }
});

test("all scenes paginate in source order with duration counts, including the last panel and deletions", () => {
  const project = figureOneProject();
  const template = copy(project.scenes[0]);
  project.scenes = [10, 2.5, 1, 100].map((duration, index) => ({ ...copy(template), id: `scene-${index}`, title: `Scene ${index}`, start: index * 110, duration,
    draft: `A walks through place${index}.\n\nB replies at place${index}.`, notes: "", dialogue: "" }));
  const before = copy(project);
  const all = chapterBeats(project);
  assert.equal(all.length, 114);
  const identity = beat => `${beat.sceneId}:${beat.key}`;
  const laidOut = layoutPages(all, { rtl: false });
  assert.ok(laidOut.every(page => page.cells.length > 0));
  assert.deepEqual(laidOut.flatMap(page => page.cells.map(cell => identity(cell.beat))), all.map(identity));
  const pages = renderPages(project, { rtl: false });
  assert.equal(pages.length, laidOut.length);
  assert.equal(pages.flatMap(page => [...page.matchAll(/data-beat="([^"]+)"/g)]).length, 114);
  for (const page of pages) assert.ok(mangaHTML(project).includes(page));
  assert.deepEqual(project, before, "reading and exporting do not alter the story or saved art");
  deleteMangaPanel(project, all.at(-1));
  const after = chapterBeats(project);
  assert.equal(after.length, 113);
  assert.deepEqual(layoutPages(after, { rtl: false }).flatMap(page => page.cells.map(cell => identity(cell.beat))), after.map(identity));
});


test("compaction bookmarks a panel rather than an obsolete page number", () => {
  const a = { sceneId: "one", key: "a" }, b = { sceneId: "one", key: "b" }, c = { sceneId: "two", key: "c" };
  const before = [[a], [b], [c]], after = [[a, b], [c]];
  assert.equal(bookPanelPage(before, after, 3), 2);
  assert.equal(bookPanelPage(before, after, 2), 1);
  assert.equal(bookPanelPage([[a, b, c]], [[a], [b], [c]], 1, c), 3, "the actively edited panel wins over first panel");
  assert.equal(bookPanelPage(before, after, 0, c), 0, "a cover remains selected");
  assert.equal(bookPanelPage(before, [[a], [c]], 2, b), 2, "removed panels leave ordinary clamping to the reader");
  assert.equal(bookPanelPage(undefined, after, 3), 3, "older callers without panel metadata remain supported");
  assert.equal(bookPanelPage([[a, b]], [[a]], 1, b), 1, "a surviving neighbor is the fallback");
});

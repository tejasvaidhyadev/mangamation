export const BOOK_ASPECT = 905 / 640;

/** Keep each real page exactly once, in reading order, at any viewport width. */
export function bookLayout({ cover, pages }, { width, height, reader = false }) {
  const W = Math.max(1, Number.isFinite(width) ? width : 1);
  const H = Math.max(1, Number.isFinite(height) ? height : 1);
  const singleW = Math.min(W, H / BOOK_ASPECT);
  const spreadW = Math.min(W / 2, H / BOOK_ASPECT);
  const spread = spreadW >= (reader ? 300 : 230) && spreadW >= singleW * 0.6;
  const views = cover ? [{ pages: [cover], cover: true, first: 0 }] : [];
  const step = spread ? 2 : 1;
  for (let i = 0; i < pages.length; i += step) views.push({ pages: pages.slice(i, i + step), first: i + 1 });
  return { views, pageW: Math.max(1, Math.floor(spread ? spreadW : singleW)), spread, total: pages.length };
}

/** Store an actual page number, so resizing never skips the page being read. */
export function bookPosition(views, requestedPage, total) {
  const page = Math.max(0, Math.min(Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 0, total));
  const found = views.findIndex(view => view.cover ? page === 0 : page >= view.first && page < view.first + view.pages.length);
  const index = found >= 0 ? found : page === 0 ? 0 : Math.max(0, views.length - 1);
  return { page: page === 0 && views[0] && !views[0].cover ? views[0].first : page, index };
}

export function bookTurnIndex(views, index, direction) {
  if (!views.length) return -1;
  return Math.max(0, Math.min(views.length - 1, index + Math.sign(direction)));
}


/** Keep the same authored panel in view when page packing changes. Numbers
 * alone are not bookmarks: a previously third page can become page two. */
export function bookPanelPage(previous, next, page, anchor = null) {
  if (page === 0 || !Array.isArray(previous) || !Array.isArray(next)) return page;
  const oldPage = previous[page - 1];
  if (!Array.isArray(oldPage)) return page;
  const matches = (a, b) => a && b && a.sceneId === b.sceneId && a.key === b.key;
  const candidates = [anchor, ...oldPage].filter(Boolean);
  for (const panel of candidates) {
    const index = next.findIndex(items => Array.isArray(items) && items.some(item => matches(item, panel)));
    if (index >= 0) return index + 1;
  }
  return page;
}

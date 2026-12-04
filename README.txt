MANGAMATION — WRITING WORKSPACE (6.8)

One green Writing workspace: relation graph, scene stager, timeline, chapter draft
and manga preview. Studio and the alternate demo/chat apps have been removed.
Existing version-2 projects and the browser's saved story library remain readable.

OPEN THE APP — NO INSTALL OR LOCAL BACKEND
Open the built dist/index.html in a modern browser. It includes all the JavaScript,
styles, libraries and license notices in one file. No CDN or local server is needed.
Writing, graph editing, offline-rule Sync, staging, manga previews, undo/redo and
project import/export work without an account or internet connection.

OPENAI (OPTIONAL)
Choose Add OpenAI key beside Sync, paste your own key, then choose Use key.
The same connection powers writing Sync and AI artwork. Requests go directly from
the browser to OpenAI through the official SDK. Internet and a billed API account
with model access are required. A key is checked by OpenAI on the first request.
The key lives only in this tab's memory. Reload or Forget key clears it. It is never
written to browser storage, exported projects, source files or the built HTML.
The page can access the key; only enter your own key in a trusted copy of the app.
Without a key, or after a model failure, Sync offers offline rules. All writing
changes still wait for review. Artwork is generated only on an explicit Draw action.

SAVING AND MOVING EXISTING STORIES
Projects normally save in IndexedDB in this browser and location. File storage
behavior differs between browsers; if storage is blocked the app labels itself
Session only and still supports editing, multiple stories, import and export.
Always Export a project before closing a session-only tab. Moving or renaming the
HTML, switching browser, or switching from localhost may use a separate library.
To move an existing story from localhost: Export project there, then Projects >
Import project in the standalone file. Exported projects include story and artwork,
not credentials. The app cannot automatically access another location's library.

WORKFLOW
- Edit the writing, the graph, or both, then press Sync. One review combines the
  graph updates and writing changes; Apply sync applies them together.
- If both sides changed a relationship differently, choose Use writing or Use
  graph. Cancel keeps your original edits. Undo restores the whole sync at once.
- Matching relationship sentences are replaced instead of duplicated. Separate
  scenes keep their story times. Repeating Sync does not echo changes back.
- The timeline maps each scene to the relation net active at its start. Select a
  scene to arrange its cast, action, dialogue, references and notes in the Stager.
- Build manga uses the draft, graph and scene notes. Review unresolved changes
  first. AI artwork is optional and only runs when explicitly requested.
- Export an editable project, a written draft, or standalone manga pages. Manga
  pages use the same renderer as the preview and print to PDF from the browser.

The app fits the browser window. Panes scroll internally; on small screens use
Graph & scenes / Writing & manga to switch panes. There is no second app mode.
Projects save on this device, in this browser and origin. Use the same hostname
and port to access existing stories; use project export/import to move them.

DEVELOPMENT
src/app.js: startup, autosave, project library, undo/redo and export actions.
src/app-ui.js + src/app.css: the shared header, dialogs and page styles.
src/writing/: graph, timeline, stager, draft, manga rendering and model clients.
src/model.js, sync.js, library.js, media.js: shared data and saved-project support.
src/ai/: browser OpenAI connection, validated writing and image services.

Build from source (Node.js 22.12+):
  npm ci
  npm run check
  npm test
  npm run build

Open dist/index.html after building. For source development use npm run dev.
For the existing localhost preview use npm start; it only serves static files.

Only one self-contained HTML file is built. Generated builds, dependencies, credentials and
local hosting settings are excluded from Git. Tests for the retained features
include graph–text review, storage conflicts, imports, model validation, image
requests, session-only storage, key lifecycle and manga export. Provider calls in tests are mocked.

MANGAMATION — WRITING VIEW, RELATION NETS AND SCENES (6.6)

WHAT'S NEW IN 6.6
The app now opens on the Writing view from the proposal's Figure 1: relation net and
story timeline on the left, the chapter draft and notes on the right.
- Edit the graph, then "Suggest writing update": sentences appear in the draft in teal
  with Accept / Reject / Regenerate (Figure 1b).
- Write in the draft (yellow = not yet in the graph), then "Update graph from text":
  dashed personas and relationships appear on the net and a dashed "G?" on the
  timeline; accept items one by one, or Confirm all / Discard (Figure 1d).
- The stager (Figure 1c) is a collage board shown in place of the relation net: tap a
  scene on the timeline, "+ Scene", or drag a range. Stick on it the scene's personas
  (only those of the net in force), their staging, setting, what happens, dialogue,
  visual note, sticky notes, reference images and a sketch; pin notes to a persona or
  card. "Write into draft" and "Read into graph" connect it to the draft and the net.
- Build manga draws the chapter as a black-and-white manga book: a cover, a title
  splash, then facing pages read right to left, cut like printed manga (tiers of
  different heights, slanted gutters for action, tall and inset panels, bleeds),
  one panel per sentence, people drawn in the three-quarter manga view, quoted
  speech from the draft in balloons. Pages turn like paper; the full-screen reader
  zooms. "✦ AI artwork" draws the panels with your OpenAI key (npm start) (full-screen reader, swipe or tap to turn; a scroll strip
  for phones). Shots follow the text and each scene's visual note, dialogue becomes
  balloons, and every persona keeps one look. Tap any caption, balloon or title to
  edit it in place; the draft and dialogue change with it. "Studio" opens the 6.5 workspace (scene
  boards, Sync, AI artwork, playback, PDF) on the same project.
- The → and ← between the panes show the scene selected on one side on the other side.
  Drag the pane borders (or the bars above the timeline and the Notes) to resize; double-
  click a border to reset.
- Projects → story title → "Open Figure 1 example" loads the proposal's running example.
- Study support: interaction log export ("⋯" in the Writing view) and the chat baseline
  at /baseline.html. See docs/WRITING-VIEW.txt and docs/STUDY-PROTOCOL.txt.
Without an OpenAI key the Writing view uses offline rules (explicit names and a few
relationship verbs). With a key, the same buttons use the writing model through
/api/writing/*; results are validated and still wait for you.

----------------------------------------------------------------------------------
MANGAMATION — SCENES AND RELATION NETS (6.5, now the Studio)

A local authoring app based on the proposal's Relation net, Scene stager and shared
Timeline. Text and Manga preview belong to the selected scene. No separate
storyboard workspace is introduced.

RUN
Node.js 22.12+ is required.
  npm ci
  npm run build
  npm start
Open http://127.0.0.1:4178. The GitHub version includes source and a dependency
lockfile; npm run build creates dist/ locally. Generated builds, installed
dependencies, credentials and local hosting settings are excluded from Git.
Use the same browser, hostname and port for saved stories.
For development: npm run dev.

THE WORKFLOW
1. Write a scene, or create personas and relationships in its active relation net.
2. Click Sync. The dialog detects which side changed and offers:
   Story -> graph + manga: interpret the story and propose evidenced relationships
   and explicitly named new personas. Your draft stays exactly as written unless
   you supply direction asking for a rewrite or clarification.
   Graph -> story + manga: keep graph edits authoritative and revise affected prose.
   Both: merge independent edits and ask about conflicts.
3. Connect your OpenAI API key once, add optional direction, then Review with AI.
   An empty scene can start from its populated graph. The model may ask for a
   missing premise or clarification. Questions block Apply until answered.
4. Review the graph changes and source evidence, before/after story, and manga plan.
   Apply commits the agreed scene, relationships, scope and panels in one Undo step.
5. In Manga, review the visual beats and Generate artwork for each panel. The plan
   supplies the action, framing, visible cast, setting and dialogue. Use a previous
   panel as an image reference to help maintain character design. Review each image
   before applying it. The app adds the approved lettering over the image.

Sync replaces the separate Improve action. It does not rewrite anything as you
merely type or inspect a graph. A paid request only starts when you explicitly
choose Review with AI or Generate image. There is no automatic paid retry.

BASIC SYNC WITHOUT AN API KEY
Use basic Sync within the Sync dialog. It matches explicit known names and a small
set of relationship phrases; ambiguous wording asks for manual clarification.
It can update a graph edge from 'Mika and Ren are rivals' and revise an explicit
relationship sentence after a graph edit. It creates paragraph-based layout guides.
It does not understand arbitrary prose, create natural dramatic rewrites, or draw
new artwork. These limitations are now stated in the app. Newly edited graph edges
include their personas even if those personas were absent from the old scene cast.

MANGA PLANNING AND CONTINUITY
AI Sync plans usually 3-8 drawable moments, at most 12, rather than assigning a panel
to each paragraph. Each panel has an exact source passage, action/composition,
framing, cast and verbatim lettering. New panels show their plan first, not generic
character drawings masquerading as finished artwork. Basic layout guides remain
available. A generated or uploaded image replaces the plan preview in that panel.

Image prompts use the specific planned setting and visible cast; other graph
personas are context only. A setting-only panel does not request characters.
Artwork generation is blocked while the scene needs Sync. A result cannot be
applied after its story, graph or image prompt changed. Previous-panel references
help continuity but do not guarantee it; image quality still needs author review.
Long lettering is abbreviated in the panel; complete wording remains below it in
previews and exports. Existing artwork remains saved even when a new plan cannot
safely match the old panels. Identical planned panels retain images and timing.

GRAPH AND TIMELINE
Click nodes/edges to select; double-click or Enter edits. Drag nodes or use arrows
(Shift moves farther). Connect starts from a selected persona; click another, label
and save. Arrange uses Cytoscape CoSE and is undoable. Fit is explicit. Each net's
camera is remembered during the session. Editing text does not refit the graph.

A scene uses the net active at its start, even if it extends into another interval.
Net diamonds start intervals; the zero-time baseline remains. Selecting a net opens
a matching scene or offers Create scene here. A story-induced graph change creates
a net at the scene start when needed, preserving earlier story time. The review
names other scenes affected by a shared net; those scenes can be synced separately.
Drag timeline bars to change start/track and their right edges to resize. Tracks
permit overlap. The workspace stays within the window; panes scroll internally.

MODELS AND PRIVACY
The server uses the official OpenAI SDK. Writing defaults to gpt-5.4-mini through
Responses with strict structured output, store:false and no automatic retries.
Set OPENAI_STORY_MODEL in .env to use another compatible writing model. Image models
are selected within Artwork. Both services share the same server-side connection.

Enter a key in Sync or Artwork settings, or copy .env.example to .env and configure
OPENAI_API_KEY before restart. Session keys live in local server memory, not browser
storage or project exports. The server binds to loopback and checks Host/Origin.

AI Sync sends selected scene text, bounded staging notes, known persona descriptions,
current graph, last synced draft/relationships and short adjacent-scene excerpts.
Image generation sends the planned panel, scene/graph context, persona appearance,
optional direction and selected reference image. API charges apply. Closing a request
aborts it; provider work already performed may still be billed.

SAVING, EXPORT AND LIMITS
Projects autosave in this browser's IndexedDB. Export JSON backups before clearing
browser data. Imports create separate stories; archive/restore is reversible. Stale
tabs cannot silently overwrite newer revisions. Session Undo resets on reload.
Previously saved writing, nets, panels, art and compatibility fields remain readable.
The original editor remains at /legacy/. PDF and offline-reader exports retain
artwork, full lettering and panel order. Animation is panel camera motion, not
synthesized character animation. Pause/Resume and Replay are distinct.

Per project: 200 scenes, 60 personas, 100 nets, 30 panels/scene, 120 artwork files,
30 MB embedded artwork. AI-generated plans are capped at 12 panels per review.
PNG/JPEG/WebP uploads up to 15 MB normalize to a 1,600-pixel maximum edge. PDFs use
DejaVu Sans; unsupported scripts can use the offline reader's browser print output.
No cloud sync, collaboration, trained visual consistency or formal HCI study is claimed.

VALIDATION
  npm test          126 automated tests
  npm run check     Syntax checks
  npm run build     Production build
The automated model transport is simulated. Separate live GPT-5.4-mini checks on
2026-11-04 verified story-to-graph and graph-to-story Sync on a disposable scene.
They exposed and fixed invalid focus IDs, quoted evidence, old-prose restoration,
and an unchanged sentence contradicting a graph edit. No live image generation or
broad creative-quality evaluation was performed. These are focused workflow checks.
See docs/QA.txt for precise browser checks and remaining limits.

IMPLEMENTATION AND SOURCES
Existing Cytoscape, Morphdom, Split.js, idb-keyval, jsPDF, Express, OpenAI SDK and Vite
are reused. No new dependency was added. Graph/PDF code remain lazy-loaded. The main
client is about 37 KB gzip plus 10 KB CSS. No external fonts or analytics.
Official API reference: https://developers.openai.com/api/docs/guides/structured-outputs
Graph layout: https://js.cytoscape.org/#layouts/cose
Third-party notices: public/THIRD-PARTY-LICENSES.txt and public/fonts/LICENSE.txt.

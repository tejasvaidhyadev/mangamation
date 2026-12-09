# Mangamation

Write a story, edit the relationships between your characters, and turn your scenes into a manga preview. Everything runs in your browser. OpenAI is optional.

## Already have the ready-to-open HTML file?

Open **Mangamation.html** in your browser. If your file is called **index.html** inside a **dist** folder, open that file instead.

You do not need Node.js, a terminal, or a local server to use the built file. Writing, graph editing, staging, and built-in manga drawings work without an internet connection. Sync uses AI to revise complete scenes and needs a connected key. OpenAI features need internet access.

**Downloaded the source code from GitHub?** Follow the steps below first. The repository does not include a built `dist` folder. The `index.html` at the top of the source folder is not the ready-to-open app.

## Build the app from source

You only need to do this to create the HTML file, or after changing the code.

1. Install a supported LTS release of [Node.js](https://nodejs.org/en/download). The app requires Node.js **22.12 or newer**; npm comes with it.
2. Open Terminal on macOS/Linux, or PowerShell on Windows.
3. Download the project and build it:

```sh
git clone --branch main https://github.com/tejasvaidhyadev/mangamation.git
cd mangamation
npm ci
npm run build
```

If you already have the project, skip the first two commands and open your terminal in its folder. If Git is not installed, use **Code → Download ZIP** on GitHub, extract the ZIP, and open your terminal in the extracted folder. Run `npm ci` and `npm run build` there—the folder should contain `package.json`.

`npm ci` downloads the project's libraries. `npm run build` creates the finished app.

4. Open the project folder in Finder or File Explorer.
5. Open **dist**, then open **index.html** in your browser.

That one HTML file contains the app and its libraries. You can copy or rename it to `Mangamation.html` and keep using it without the source folder or Node.js. Your saved stories are separate from the HTML file; export them before moving to another browser or location.

## Prefer the usual local browser address?

After building, run this in the project folder:

```sh
npm start
```

Open **[http://127.0.0.1:4178/](http://127.0.0.1:4178/)**. Keep the terminal open while using this address. Press **Ctrl+C** in the terminal to stop it.

This is an optional way to serve the same built HTML file. It is useful if your existing stories were saved at this address, or your browser has trouble opening local files. There is no separate backend for Sync or OpenAI.

## Add your OpenAI key, if you want AI help

1. Click **AI settings** in the same row as **Sync**.
2. Paste your own API key and click **Use key**.
3. Use **Sync** for AI-assisted writing and relationship updates, or **Build manga** in the header to open **Draw with AI** and choose which scenes to draw.

The same key works for both features. You need an OpenAI API account with billing and access to the models used by the app. OpenAI checks the key on the first request; clicking **Use key** does not validate it or generate anything.

**Connect automatically on your own computer (optional).** Keep your key in a text file outside the project, then start the development server with `MANGAMATION_OPENAI_KEY_FILE` set to that file's path and `npm run dev`. The development server gives the key only to the page it serves at `http://127.0.0.1`; other websites are refused, and the key is never written into the HTML file, your projects or browser storage. The built app (`npm start`, or opening the HTML file directly) never receives it: there you paste the key as before.

Your key stays in the current tab's memory. Reloading the page or clicking **Forget key** clears it. It is never included in saved projects. The page can access the key, so only enter your own key in a copy of the app you trust. AI requests send the relevant story or images directly to OpenAI and are billed to your API account.

Sync uses the selected direction as the source of truth and revises complete scenes and dialogue with surrounding story context. Character definitions and authored Stager guidance, including connected notes and selected expressions, also trigger graph-to-writing updates for affected scenes. Choose an expression on a staged character, then use **→** or graph-to-writing **Sync** to weave it into the scene’s prose and dialogue. Auto lets the writing determine expressions. Changes wait for Sync; editing the board does not start a paid request. If inference or rewriting fails, the update stops without applying partial changes. A result is also rejected if the story changed while it was being prepared. You can keep editing and use the built-in manga preview without a key.

## Hosted demo

Open [Mangamation](https://tejasvaidhyadev.github.io/mangamation-demo/). The public `tejasvaidhyadev/mangamation-demo` repository contains only the built app, published from `main` at `/` through GitHub Pages. The source repository remains private. The hosted app loads about 1.1 MB of HTML, JavaScript and styles. A fresh browser then downloads the illustrated default separately (about 60.5 MB of original images), with visible progress. Reopening a saved project skips that example download. Reading and editing need no key. New AI requests use the visitor's own OpenAI account and billing.

Projects save separately for each browser and site address. Export a project file on localhost and import it on the hosted site to transfer later edits. Publishing an updated build does not replace a visitor's existing saved story; the story title menu can open a fresh default copy.

Use `npm run build:hosted` to create `dist-hosted/`, then publish that entire folder. `npm run preview:hosted` previews this edition locally. `npm run build` still creates the single-file offline edition. Hosted image files have content-based names so browsers can cache them independently. No image resizing or compression is applied to the saved book.

The browser library stores artwork separately from editable story data. Ordinary text and layout edits save metadata without rewriting every image. Older projects migrate on their next successful save; revision checks still prevent another tab from silently overwriting changes. Undo snapshots share immutable image strings, and page layout reuses unchanged geometry. Superseded artwork rows are retained for recovery, so repeated replacement of images can still grow browser storage.

## Try your first story

A fresh browser starts with **Mind the Gulf (of Execution)**: the saved five-scene book starring Khayri, Tejas, Professor Masson and Promptzilla, including the cover, generated artwork, references, fitted page layout and bubble positions. Existing saved projects and legacy projects reopen first. To open a separate fresh copy of the starter, click the story title → **Open default manga**. No key is needed to read or edit the included book.

1. Click **More → Projects → New story**, or click the story title and choose **Open relationship example** to explore a sample.
2. Edit the writing or a relationship in the graph.
3. Hover over **Sync** (or focus it, or long-press it on a tablet) to preview which complete scenes it may revise and which writing changes it will read. The ✎ and ◆ badges on scene bars show where writing and graph disagree; tap one to jump to it. Click **Sync**, review the proposed changes, then click **Apply sync**. If both sides disagree, the chosen Sync direction takes priority; review the combined result before applying it. **Undo** restores the previous state.

   For one direction at once, use the arrows between the two panes: **→** writes your graph and Stager changes into the draft, and **←** reads your draft changes into the graph. They apply right away; **Undo** takes them back. If both sides changed the same relationship, the arrow opens a review of the result, with the arrow’s direction taking priority. It navigates after you apply the update.

   **Point at something to see it everywhere.** Hover or focus a character in the graph and the sentences that name them, the scenes they appear in and their relationships light up while the rest steps back. A relationship shows only the paragraphs that name both people; a scene on the timeline shows its cast and its paragraphs; the paragraph you are typing shows who it names in the graph. When the playhead crosses a ◆ into the next net, the relationships that changed pulse for a moment.
4. Select a scene on the timeline to open its **Stager**. Move characters, place sticky notes and reference images, and draw anywhere on the board. The **scene panel** has tabs for **Cast**, **Dialogue**, **Details**, and **Library**. On a narrow window, use **Scene panel** to open it and **Esc** to hide it. Use **‹ ›** in the header (or **Alt+←/→**) to step through scenes in story order.

   Notes and image captions are included as scene context when you use AI-assisted writing. **Draw with AI** also sends up to four author references, which can include a background photo and character designs. Panels additionally send a combined guide containing the labelled sketch plus character positions and depth; that automatic guide does not displace an author reference. Upload a drawing directly from Cast or add an image to the board. Its **Use for** control can assign it to a character, the setting, or **Board only**. Auto matches an unambiguous character name in its caption or filename; explicit assignments take priority. Only characters in the scene’s active graph are offered. Open **What was sent to AI** from a manga panel’s menu to inspect the next request. Required references that exceed the four-author-image limit and prompts over 8,000 characters stop generation before a paid request; the inspector explains what to adjust.

   Choose **Sketch** and draw anywhere on the board. Click **+ Label** beside the new ink, type a name, and press Enter. Expand **Direction for AI** if you want to guide the panel. To pick a different group of strokes, use **Label by area**. The numbered label matches the number in the AI reference. Click it to edit or delete the drawing, or right-click for the same actions.

   The **Story timeline** runs along the bottom of the whole window, under both panes and under the Stager. Drag its top edge to resize it, click its title to collapse it, and use **‹ ›** to step between scenes.

The icon rail keeps **Move**, **Sketch**, **Sticky note**, **Add image**, and **Materials** within reach. **Erase strokes** (E) appears when there’s ink. Tap or drag across lines to erase them, with one Undo per gesture. **Label by area** (L) appears for unlabelled ink. Hover or focus an icon to see its name and shortcut. Materials also contains **Choose characters**, **Sticky note**, and **Add image**, alongside props, outfits, and other scene details. Tap a material to add it, or drag it into place. Drag the connection handle on a note to a character, or from a character to a note. You can also click one handle and then the other; matching targets light up and a thread shows the connection. The existing Pin controls remain available. The target list stays hidden for pointer connections and opens automatically for keyboard connections; press Down Arrow on an active handle to show it. Drop a note, prop, outfit, or image onto a character to pin it beside them. You can also drag a card already on the board onto a different character to hand it over. The canvas grows as you pan beyond its edges. Pinch or Ctrl-scroll to zoom under the pointer, scroll or middle-drag to move the canvas, click the percentage to reset, or choose **Fit** to see all cards and sketches. Drag a corner handle to resize a note, image, character, or the stage; the stage also has a move handle. Arrow keys work on the handles, and Undo restores a complete drag. Existing content stays in place when the canvas grows. Select a note or image to see its **Edit**, **More**, and **Delete** controls. Press **Ctrl+Enter** or **⌘+Return** while typing a note to save it and start another. Open **Scene options** to hide or show the stage, clear the sketch, or preview the first panel’s AI prompt.

Right-click a card or character for its actions, or right-click the canvas to add a note at that spot. Select a card and press **F2** to edit it or **Delete** to remove it. **Shift+F10** opens the same menu from the keyboard.
5. Open the **Manga** tab. It always opens as a left-to-right book, at the cover or the page of the scene you have selected. Use the arrows, page edges, or slider to turn pages. The book shows facing pages when there is room and a single page in a narrow pane; every page stays reachable in either view. Its layout follows your draft as you write. **Generated** shows saved illustrations and clearly labels unfinished images; **Drawings** shows the immediate built-in preview. **Build manga** opens generation settings for this scene, the cover, the whole book, or missing/outdated images. Whole-book builds generate scene panels first and then the cover, reusing character references. The cover is separate from scene panel counts. Right-click it to generate it alone or inspect its request; its title and chapter remain editable. Existing generated drawings stay visible and are marked when they need updating. Generated images fit in their frames without cropping faces; the cover title stays above the illustration. Character drawings assigned in another scene are reused when the assignment is unambiguous, and a drawing assigned in the current scene takes priority. If a build fails, its error stays visible and **Continue building** retries unfinished or outdated images. Finished images are kept. Panel menus include Delete and Restore; deleting a panel does not remove its writing. Right-click a scene and choose **Change duration**, or drag its timeline edge. Scene duration sets the starting number of panels: 10 time units start with 10 panels; 2.5 units start with 3. Crowded passages add panels to keep lettering short. Timeline and Stager counts include these extra panels. The writing and staging supply their content. Shortening a scene groups adjacent passages; lengthening it adds silent visual moments without repeating dialogue. Explicitly deleted panels are excluded until restored. Rebuilding a scene leaves the other scenes’ artwork unchanged.

Page composition follows the shot and the available lettering space. Openings, wide shots and reveals receive more room; short reactions can share a row with unequal widths. A crowded balloon expands its row instead of forcing every panel into a full-width stack. Saved illustration proportions guide the fit without cropping faces. The layout tries consecutive page breaks, avoids leaving an ordinary reply alone when it can share a page, and keeps every panel in the original reading order. Changing the layout does not change the timeline, writing, panel keys or saved artwork.

Visual notes can also direct the treatment: `Mood: quiet`, `Romantic tone`, `Mood: tense`, `Style: dreamlike`, or `Mood: dynamic`. Clear, unambiguous directions change frame weight and pacing and supply matching ink/composition guidance to the image model. The Stager shows the recognized style. Other prose and mixed or negated directions remain in the complete image prompt without being forced into a style tag. Borders update immediately; applying the direction inside existing artwork requires rebuilding. Words and panel identities stay intact.

Build manga shows reference preparation, generation and saving separately, with elapsed time and saved-image counts. Stop cancels waiting and prevents late results from being applied. Exact staging guides are cached within a small memory limit. Builds remain sequential so later images can reuse earlier character identities; provider generation time is not under the app’s control.

Each project can hold up to 1,024 artwork files and 120 MB of embedded artwork, including originals retained when fitting pictures to pages. Project imports accept files up to 150 MB, leaving room for the story, staging and sketches. The file count allows original/fitted pairs across a whole book; the byte budget still bounds storage. A failed save keeps earlier artwork intact; after resolving the limit, **Continue building** fills only unfinished, outdated, or unfitted images.

Background fitting can replace an old fitted copy without requiring room for both versions, while retaining its original drawing and any image used elsewhere. Known capacity failures stop before a new image request. If a completed image exceeds the remaining capacity, the app keeps one unsaved result in the current tab: close the build window to free space, then reopen and choose **Continue building** to retry its save. Reloading, changing that panel or selecting a different build discards that temporary result. An explicit **Rebuild this panel** always starts a new drawing.

Manga keeps the full draft for editing and image context while adapting its lettering. Recognizable visible actions do not need another caption; unseen facts and clues remain. Each panel has at most three short sentences. Longer passages continue in extra panels instead of being cut off. Speech uses speech balloons, explicit thoughts use thought bubbles, and written clues remain captions. Plain captions and bubbles occupy measured top or bottom lanes outside the illustration, which stays uncropped. Scene names remain in Stager and the timeline. Click a caption or bubble to edit its original text. New continuation panels have their own artwork; Build manga fills unfinished images. Scenes with more than 400 panels must be divided before generating, so saved artwork cannot exceed the per-scene storage limit. **Download** is available below the book in both preview and full screen: save the whole book as HTML, or the current page/cover as PNG or SVG. Open the HTML book to print or save as PDF.

Choose **Book options → Fit pages** to arrange the chapter into complete comic pages with fixed-size lettering and narrow gutters. The shared page plan fills the usable area, balances neighboring pages, and preserves every panel once in reading order. It also captures moved bubbles so their old text margins can be reused. The layout is saved in one Undo step and stays stable as replacement images arrive. Preview, Stager panels, image requests, and downloads use the same frames.

If a saved picture has different proportions, **Fit saved pictures to pages** in Build manga extends its surrounding scenery through the connected image model. This is a paid image request: the complete original drawing and a placement guide are sent, and the original is composited back over the result so generated faces cannot replace it. The original asset is retained for later fits. Each fitted image is separately undoable. Stop keeps finished pictures, and Continue includes saved pictures still awaiting fitting. A full redraw replaces that panel’s old fitting source. Moving bubbles afterward leaves the shared frame unchanged; use Fit pages again to reclaim newly vacated lettering lanes. Images remain fully visible while fitting is pending; the status reports how many need fitting.

Speech and text thought bubbles show their speaker’s name. Drag a bubble over the artwork to place it yourself; its complete shape stays inside its panel. Arrow keys move a focused bubble (Shift moves farther), and **Home** or the editor’s **Reset position** restores automatic placement. One drag is one Undo step. Positions persist in the project and downloads without changing your writing or rebuilding the artwork. Bubbles start in protected margins; manual placement lets you choose open space around faces. Captions stay fixed at the top or bottom.

For a picture inside a thought cloud, click a thought bubble and choose **Thought picture** or **Upload thought image**. The picture initially fills a cloud beside the illustration and can also be dragged over the artwork. The full thought remains in your draft; **Text only** restores its lettering. Pictures are chosen or uploaded, not automatically generated from the thought. Open the story title menu and select **Thought cloud examples** to try a memory, a clue, and an imagined destination in a separate saved story.

Open the story title menu → **Mind the Gulf** for the classroom comedy example. It opens as a separate saved story with Kai, Mia, Professor Masson and Promptzilla; eight scenes and five relationship snapshots track rivals becoming friends and strangers becoming mentors. Twelve timeline units expand to sixteen readable panels across five storyboard pages. The metro, platform and classroom have detailed staging and visual notes. The portable source is `docs/test-stories/mind-the-gulf.mangamation.json`. No generated artwork is bundled: Drawings is schematic; Build manga uses the authored identities, settings and nonhuman body instructions, and includes a separate cover.

**Reference demo**, in the same menu, opens the five-scene version from `Mangamation-references.zip` as a separate story. Its seven supplied images are embedded in `docs/test-stories/mind-the-gulf-reference-demo.mangamation.json`: Promptzilla is pinned to the monster in every scene; location photos and the sign remain board-only references, with location details carried by the Place cards. Four relation nets cover story time 0–5. The full script expands to 41 readable panels; five scenes do not imply five pages. Source-photo credits are retained in private Link cards. Generated illustrations are not bundled.

The left pane switches between **Relationships** and **Stager**; the right pane between **Writing** and **Manga**. The Stager opens beside the draft, so you can stage a scene and read or write it at the same time; both sides keep your selected scene. Select **Scene panel** to open Cast, Dialogue, Details and Library. To give the board the whole window, right-click a scene and choose **Expand canvas**; **Esc** returns to the split view. On larger screens, Manga opens in Focus mode. Choose **Split view** or press **Esc** to show the graph and timeline. Select **Notes** below the draft to edit the selected scene’s dialogue and visual notes.

## Generate a story with AI

Mangamation can draft a whole new story for you to edit. It uses your own OpenAI key and never changes the story you have open.

1. Click the story title at the top, or **More → Projects**, then **Generate a story with AI**.
2. Write a premise of a few sentences. Choose how many characters (2–6) and scenes (3–10), a tone, and optional constraints such as "set in a mountain village" or "include a betrayal".
3. The sheet says what it will cost before anything is sent, for example "About 1 + 6 = 7 text requests to OpenAI with your key · no images": one request for the outline and one per scene. Regenerating the outline or retrying a scene adds one each. If no key is connected yet, paste it in the same sheet.
4. Click **Generate outline**. Check the characters, the relationships over story time and the scenes. Rename, rewrite, reorder, add or remove anything, or use **Regenerate outline** with a note on what to change.
5. Click **Write the story**. Scenes are written one at a time ("Writing scene 3 of 6…"). **Stop** keeps what is done. If a scene fails twice, choose **Retry scene**, **Skip it** or **Stop**.
6. The result opens as a new story in your library, with the graph and draft in sync and the Manga tab drawn. Generated illustrations are optional; use **Build manga** to open their settings.

After **Stop**, **Save as a new story** keeps every scene: the unwritten ones keep their title and summary in **What happens** with an empty draft. Write them yourself, or click the story title and **Continue generating**, which writes only the empty scenes. Undo takes them back.

## Save, back up, and move stories

The app normally saves stories in the browser you are using. They are not uploaded to an account or written back into the HTML file.

- Use **More → Export** to download an editable project file as a backup.
- Use **More → Projects → Import project** to open that backup in another browser or copy of the app.
- If you see **Session only — export to keep**, export your project before closing the tab. Browser saving is unavailable in that session.
- Moving or renaming the HTML file, changing browser, or switching between a local file and `http://127.0.0.1:4178/` can open a different story library. Export from the old location, then import into the new one.

The Export menu also offers the written draft and manga pages. To make a PDF, open the exported manga pages and use your browser's **Print → Save as PDF**.

## Common starting problems

| What you see                                           | What to do                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm` or `node` is not recognized                      | Install Node.js, close the terminal, then open a new terminal in the project folder.                                            |
| A message about a missing `package.json`               | Change into the project folder before running the commands.                                                                     |
| `npm start` says the build or `dist` folder is missing | Run `npm run build` first.                                                                                                      |
| The browser still shows old code                       | Run `npm run build` again, then reload. If you copied the HTML elsewhere, replace that copy too.                                |
| Port 4178 is already in use                            | The app may already be running. Open the address above, or stop the earlier terminal session with Ctrl+C before starting again. |
| OpenAI reports an invalid key or billing problem       | Open the OpenAI settings beside Sync and replace the key, or check your API account. You can keep writing without AI.           |

## Working on the code

After installing the libraries with `npm ci`, use:

```sh
npm run dev
```

Open the same local address above. Changes to the source update automatically during development. Stop an existing `npm start` session first, since both commands use port 4178.

Before sharing changes, check the code and create a fresh HTML file:

```sh
npm run check
npm test
npm run build
```

| Folder or file   | What it contains                                                                   |
| ---------------- | ---------------------------------------------------------------------------------- |
| `src/app.js`     | Opening stories, saving, undo/redo, and export actions.                            |
| `src/writing/`   | The graph, timeline, scene editor, writing, Sync, and manga preview.               |
| `src/ai/`        | The optional browser connection to OpenAI and request validation.                  |
| `src/library.js` | The browser's saved-story library.                                                 |
| `tests/`         | Automated checks. OpenAI responses are simulated; tests do not make paid requests. |
| `docs/QA.txt`    | What has been tested and the remaining verification limits.                        |

The current authoring version is available on **main** and **feature/combined-authoring**. The earlier version is preserved on **axiv**.

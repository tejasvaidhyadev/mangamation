# Mangamation

Write a story, edit the relationships between your characters, and turn your scenes into a manga preview. Everything runs in your browser. OpenAI is optional.

## Already have the ready-to-open HTML file?

Open **Mangamation.html** in your browser. If your file is called **index.html** inside a **dist** folder, open that file instead.

You do not need Node.js, a terminal, or a local server to use the built file. Writing, graph editing, basic Sync, and manga preview work without an internet connection. OpenAI features need internet access.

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
3. Use **Sync** for AI-assisted writing and relationship updates, or **✦ Draw with AI** in the Manga tab to draw panels.

The same key works for both features. You need an OpenAI API account with billing and access to the models used by the app. OpenAI checks the key on the first request; clicking **Use key** does not validate it or generate anything.

**Connect automatically on your own computer (optional).** Keep your key in a text file outside the project, then start the development server with `MANGAMATION_OPENAI_KEY_FILE` set to that file's path and `npm run dev`. The development server gives the key only to the page it serves at `http://127.0.0.1`; other websites are refused, and the key is never written into the HTML file, your projects or browser storage. The built app (`npm start`, or opening the HTML file directly) never receives it: there you paste the key as before.

Your key stays in the current tab's memory. Reloading the page or clicking **Forget key** clears it. It is never included in saved projects. The page can access the key, so only enter your own key in a copy of the app you trust. AI requests send the relevant story or images directly to OpenAI and are billed to your API account.

Without a key, Sync uses simple rules for explicit character names and relationships. If an AI writing request fails, Sync can fall back to those rules. You review proposed changes before applying them.

## Try your first story

1. Click **Projects → New story**, or click the story title and choose **Open relationship example** to explore a sample.
2. Edit the writing or a relationship in the graph.
3. Hover over **Sync** (or focus it, or long-press it on a tablet) to preview what it will rewrite, add and read. The ✎ and ◆ badges on scene bars show where writing and graph disagree; tap one to jump to it. Click **Sync**, review the proposed changes, then click **Apply sync**. If both sides disagree, choose which version to keep. **Undo** restores the previous state.

   For one direction at once, use the arrows between the two panes: **→** writes your graph and Stager changes into the draft, and **←** reads your draft changes into the graph. They apply right away; **Undo** takes them back. If both sides changed the same relationship, the arrow opens the Sync review so you can choose.

   **Point at something to see it everywhere.** Hover or focus a character in the graph and the sentences that name them, the scenes they appear in and their relationships light up while the rest steps back. A relationship shows only the paragraphs that name both people; a scene on the timeline shows its cast and its paragraphs; the paragraph you are typing shows who it names in the graph. When the playhead crosses a ◆ into the next net, the relationships that changed pulse for a moment.
4. Select a scene on the timeline to open its **Stager**. Move characters, place sticky notes and reference images, and draw anywhere on the board. The **scene panel** has tabs for **Cast**, **Dialogue**, **Details**, and **Library**. On a narrow window, use **Scene panel** to open it and **Esc** to hide it. Use **‹ ›** in the header (or **Alt+←/→**) to step through scenes in story order.

   Notes and image captions are included as scene context when you use AI-assisted writing. **Draw with AI** also sends up to four visual references, which can include a background photo, character design, freehand sketch, and board images. A pin tells the model which character a reference belongs to. Open **What was sent to AI** from a manga panel’s menu to inspect the next request.

   Choose **Sketch** and draw anywhere on the board. Click **+ Label** beside the new ink, type a name, and press Enter. Expand **Direction for AI** if you want to guide the panel. To pick a different group of strokes, use **Label by area**. The numbered label matches the number in the AI reference. Click it to edit or delete the drawing, or right-click for the same actions.

   The **Story timeline** runs along the bottom of the whole window, under both panes and under the Stager. Drag its top edge to resize it, click its title to collapse it, and use **‹ ›** to step between scenes.

The icon rail keeps **Move**, **Sketch**, **Sticky note**, **Add image**, and **Materials** within reach. **Erase strokes** (E) appears when there’s ink. Tap or drag across lines to erase them, with one Undo per gesture. **Label by area** (L) appears for unlabelled ink. Hover or focus an icon to see its name and shortcut. Tap a material to add it, or drag it into place. Drop a note, prop, outfit, or image onto a character to pin it beside them. You can also drag a card already on the board onto a different character to hand it over. Select a note or image to see its **Edit**, **More**, and **Delete** controls. Press **Ctrl+Enter** or **⌘+Return** while typing a note to save it and start another. Open **Scene options** to hide or show the stage, clear the sketch, or preview the first panel’s AI prompt.

Right-click a card or character for its actions, or right-click the canvas to add a note at that spot. Select a card and press **F2** to edit it or **Delete** to remove it. **Shift+F10** opens the same menu from the keyboard.
5. Open the **Manga** tab. It opens at the cover, or at the page of the scene you have selected, and reads left to right (**⋯ → Right to left** switches to manga order). It is drawn from your draft as you write, so there is nothing to build; a line at the top says if Sync has anything left to reconcile. AI artwork is optional.

The left pane switches between **Relationships** and **Stager**; the right pane between **Writing** and **Manga**. The Stager opens beside the draft, so you can stage a scene and read or write it at the same time; both sides keep your selected scene. Select **Scene panel** to open Cast, Dialogue, Details and Library. To give the board the whole window, right-click a scene and choose **Expand canvas**; **Esc** returns to the split view. On larger screens, Manga opens in Focus mode. Choose **Split view** or press **Esc** to show the graph and timeline. Select **Notes** below the draft to edit the selected scene’s dialogue and visual notes.

## Generate a story with AI

Mangamation can draft a whole new story for you to edit. It uses your own OpenAI key and never changes the story you have open.

1. Click the story title at the top, or **Projects**, then **Generate a story with AI**.
2. Write a premise of a few sentences. Choose how many characters (2–6) and scenes (3–10), a tone, and optional constraints such as "set in a mountain village" or "include a betrayal".
3. The sheet says what it will cost before anything is sent, for example "About 1 + 6 = 7 text requests to OpenAI with your key · no images": one request for the outline and one per scene. Regenerating the outline or retrying a scene adds one each. If no key is connected yet, paste it in the same sheet.
4. Click **Generate outline**. Check the characters, the relationships over story time and the scenes. Rename, rewrite, reorder, add or remove anything, or use **Regenerate outline** with a note on what to change.
5. Click **Write the story**. Scenes are written one at a time ("Writing scene 3 of 6…"). **Stop** keeps what is done. If a scene fails twice, choose **Retry scene**, **Skip it** or **Stop**.
6. The result opens as a new story in your library, with the graph and draft in sync and the Manga tab drawn. AI artwork is not drawn; use **✦ Draw with AI** in the Manga tab for that.

After **Stop**, **Save as a new story** keeps every scene: the unwritten ones keep their title and summary in **What happens** with an empty draft. Write them yourself, or click the story title and **Continue generating**, which writes only the empty scenes. Undo takes them back.

## Save, back up, and move stories

The app normally saves stories in the browser you are using. They are not uploaded to an account or written back into the HTML file.

- Use **Export** to download an editable project file as a backup.
- Use **Projects → Import project** to open that backup in another browser or copy of the app.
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

The current browser-only app is on **main**. The earlier version is preserved on **axiv**.

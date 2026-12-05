TEST STORY — "The Night Train Letter"

An original six-scene chapter that exercises everything the manga can draw. Use it
to try the app, to check a change by eye, or to test AI drawing with a photo.

OPEN IT
- In the app: click the story title (top bar) → Open test story. It is bundled
  into the app, so it works offline.
- Or: Projects → Import project → choose test-story.mangamation.json (this folder).
Either way it opens as a new story in your library; your other stories are kept.

WHAT IS IN IT
- 4 characters: Hina (courier), Toma (forest guard), Mei (stationmaster's
  daughter) and Sora (a rival courier), each with a description, hair and colour.
- 4 relation nets: G1 strangers (t 0), G2 allies after the ambush (t 4), G3 Mei
  betrays Hina (t 8), G4 friends again (t 10).
- 6 scenes, 7 manga pages, 26 panels: a village at dawn, a forest road, an ambush
  in the woods, the mountain station, a teahouse in the city (indoors), a rooftop.
- Every shot: establishing, two-shot, over-the-shoulder, close-up, hands, setting
  only, walking away, action and a reveal; Sora appears as a silhouette in the
  shadows; a drawn blade, a strike and a fall give sound effects (ZAK!, SHHK!,
  SHING, THUD); Mei's face is set to "sad" in the teahouse (an expression override).
- Draft and graph are in sync: the Manga tab says "Up to date with your draft".

THE STATION'S BACKGROUND PHOTO
The station scene's board has a placeholder "photo" (a small drawn picture of a
platform) already chosen as its background, so its four panels are sent to the
image model with that picture as the setting. To use your own photo instead:
1. Select the station scene: tap "The mountain station" on the story timeline,
   then the Stager tab.
2. Put your photo on the board: paste it (Ctrl+V with the board selected), drop
   the file on the board, or + Add → Image. PNG, JPEG or WebP; it is resized to
   at most 1600 px and kept inside the project.
3. On your photo's card press "Use as background". The Setting card and the stage
   now show it, and the card says it is sent to OpenAI with the scene's panels.
   (Only one photo per scene is the background; choosing yours replaces the
   placeholder's role.)
4. Optional: remove the placeholder card with ×.
Only a photo chosen with "Use as background" is ever sent as the setting; an image
merely pinned to the Setting card is not.

REGENERATE THE FILE
The file is written by scripts/make-test-story.mjs (fixed ids, a generated
placeholder PNG). After changing the story there, run:
  node scripts/make-test-story.mjs
tests/test-story.test.mjs checks that the file matches the script, validates,
renders 6–10 pages, uses every shot kind and is in sync.

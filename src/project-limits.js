// Embedded raster data URLs are ASCII, so their string lengths are byte counts.
// Keep the saved-project validator and image insertion budget in agreement.
// Page fitting retains the complete original alongside each extended picture.
// A chapter may need two files per panel, plus its cover and photo references.
// Bound the record count separately; the unchanged byte budget limits memory.
export const MAX_PROJECT_ARTWORK_FILES = 1024;
export const MAX_PROJECT_ARTWORK_BYTES = 120_000_000;
// Leave room for writing, staging, sketches and project metadata in an export.
export const MAX_PROJECT_FILE_BYTES = 150_000_000;

/** Explicit image roles use the existing board links and background image ID. */
export function assignImageUse(scene, image, value) {
  if (!image || !(scene.board?.images || []).includes(image)) return false;
  if (value.startsWith("persona:") && !scene.cast.includes(value.slice(8))) return false;
  if (!["auto", "setting", "reference"].includes(value) && !value.startsWith("persona:")) return false;
  if (scene.backgroundImage === image.id) delete scene.backgroundImage;
  if (scene.settingImage === image.asset) delete scene.settingImage;
  image.link = null;
  delete image.referenceOnly;
  if (value === "reference") image.referenceOnly = true;
  if (value === "setting") {
    delete scene.settingImage;
    // The old choice stays on the board without becoming a second setting.
    for (const old of scene.board.images) if (old !== image && (old.id === scene.backgroundImage || old.link?.kind === "card" && old.link.id === "background")) {
      old.link = null; old.referenceOnly = true;
    }
    scene.backgroundImage = image.id;
  }
  if (value.startsWith("persona:")) {
    image.link = { kind: "persona", id: value.slice(8) };
    for (const other of scene.board.images) if (other !== image && other.link?.kind === "persona" && other.link.id === image.link.id) {
      other.link = null;
      other.referenceOnly = true;
    }
  }
  return true;
}

export function imageUseValue(scene, image) {
  if (image.referenceOnly) return "reference";
  if (scene.backgroundImage === image.id || image.link?.kind === "card" && image.link.id === "background") return "setting";
  if (image.link?.kind === "persona") return `persona:${image.link.id}`;
  return image.link ? "reference" : "auto";
}

import { assignImageUse } from "./board-image-roles.js";

export const boardMaterial = (scene, key) => key?.startsWith("note:")
  ? scene?.board?.notes?.find(item => item.id === key.slice(5))
  : key?.startsWith("img:") ? scene?.board?.images?.find(item => item.id === key.slice(4)) : null;

/** Both drag directions store the association on the material, never the character. */
export function boardConnection(scene, fromKey, target) {
  if (!scene || !target) return null;
  if (fromKey?.startsWith("persona:")) {
    const personaId = fromKey.slice(8);
    const key = target.kind === "note" ? `note:${target.id}` : target.kind === "card" ? target.id : null;
    return scene.cast.includes(personaId) && boardMaterial(scene, key)
      ? { key, link: { kind: "persona", id: personaId } } : null;
  }
  if (!boardMaterial(scene, fromKey)) return null;
  const valid = target.kind === "persona" ? scene.cast.includes(target.id)
    : target.kind === "note" ? fromKey !== `note:${target.id}` && !!boardMaterial(scene, `note:${target.id}`)
    : target.kind === "card" && fromKey !== target.id && (target.id === "stage" || !!boardMaterial(scene, target.id));
  return valid ? { key: fromKey, link: { kind: target.kind, id: target.id } } : null;
}

/** Called inside the board's ordinary commit, so connect/reconnect is one Undo step. */
export function connectBoardMaterial(scene, fromKey, target) {
  const connection = boardConnection(scene, fromKey, target);
  if (!connection) return false;
  const item = boardMaterial(scene, connection.key), { link } = connection;
  if (item.link?.kind === link.kind && item.link.id === link.id) return false;
  if (connection.key.startsWith("img:")) assignImageUse(scene, item, link.kind === "persona" ? `persona:${link.id}` : "auto");
  item.link = link;
  return true;
}

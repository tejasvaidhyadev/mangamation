import { activeNet, mentions } from "../model.js";
import { scenesByTime, netsByTime } from "./writing-model.js";
import { sceneActionChanged } from "./sync-direction.js";
import { sceneBoardText, sceneSettingText } from "./scene-board-context.js";
import { sceneExpressions, syncContextChanges } from "./sync-context.js";

// Revise complete scenes in order, with neighboring prose for transitions.
// Never send embedded artwork or the project library to the writing model.
export async function reviseStory(project, { direction, changes = [], sceneIds }, call, signal) {
  const changedContext = new Set(syncContextChanges(project));
  const ordered = scenesByTime(project).map(scene => {
    const { id, title, start, duration, draft, dialogue, notes, action = "" } = scene;
    const setting = sceneSettingText(project, scene);
    const boardContext = [setting && `Setting: ${setting}`, sceneBoardText(project, scene)].filter(Boolean).join("\n");
    return { id, title, start, duration, cast: [...(scene.cast || [])], draft, dialogue, notes, boardContext,
      expressions: sceneExpressions(project, scene),
      contextChanged: changedContext.has(id), action, actionChanged: sceneActionChanged(scene) };
  });
  const targets = new Set(sceneIds);
  if (targets.size !== sceneIds.length || sceneIds.some(id => !ordered.some(s => s.id === id)))
    throw new Error("The story revision contains an unknown or repeated scene.");
  const result = [];
  for (let index = 0; index < ordered.length; index++) {
    const scene = ordered[index];
    if (!targets.has(scene.id)) continue;
    if (signal?.aborted) throw new Error("Sync cancelled.");
    const scenes = ordered.slice(Math.max(0, index - 1), index + 2);
    const start = Math.min(...scenes.map(s => s.start));
    const end = Math.max(...scenes.map(s => s.start + s.duration));
    const baseline = activeNet(project, start);
    const allNets = netsByTime(project);
    const following = allNets.find(n => n.time >= end);
    const nets = allNets.filter(n => n.id === baseline.id || n.id === following?.id || (n.time >= start && n.time < end))
      .map(({ id, label, time, personaIds, relations }) => ({ id, label, time, personaIds: [...personaIds],
        relations: relations.map(({ from, to, label }) => ({ from, to, label })) }));
    const relevantChanges = changes.filter(c => nets.some(n => n.id === c.netId)).map(c => ({
      type: c.type, from: c.from ?? null, to: c.to ?? null, personaId: c.personaId ?? null,
      label: c.label ?? null, previous: c.previous ?? null, netId: c.netId,
      ...(scenes.some(s => s.id === c.sceneId) ? { sceneId: c.sceneId } : {}),
      time: project.nets.find(n => n.id === c.netId).time,
    }));
    const personaIds = new Set([...nets.flatMap(n => n.personaIds), ...scenes.flatMap(s => s.cast),
      ...relevantChanges.flatMap(c => [c.from, c.to, c.personaId]).filter(Boolean)]);
    const context = scenes.map(s => [s.draft, s.dialogue, s.action, s.notes, s.boardContext].join("\n")).join("\n");
    const personas = project.personas.filter(p => personaIds.has(p.id) || mentions(context, p.name))
      .map(({ id, name, role, description }) => ({ id, name, role, description: description || "" }));
    const response = await call({ direction, personas, nets, scenes, targetSceneIds: [scene.id], changes: relevantChanges }, signal);
    if (signal?.aborted) throw new Error("Sync cancelled.");
    const replacement = response.scenes?.find(s => s.id === scene.id);
    if (response.scenes?.length !== 1 || !replacement)
      throw new Error("The writing model skipped a scene. Nothing was changed.");
    result.push({ ...replacement });
    Object.assign(scene, replacement);
  }
  return { scenes: result };
}

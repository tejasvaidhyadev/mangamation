import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  seedProject,
  cloneProject,
  validateProject,
  buildScript,
  exportPlayerHTML,
} from "../public/legacy/story.js";

test("seed contains two complete branches that converge on the ending", () => {
  const project = validateProject(seedProject);
  const byId = new Map(project.scenes.map((scene) => [scene.id, scene]));
  assert.equal(project.scenes[0].id, "arrival");
  assert.equal(byId.get("arrival").choices[0].target, "encounter");
  assert.equal(byId.get("encounter").choices[0].target, "choice");
  assert.deepEqual(
    byId.get("choice").choices.map((choice) => choice.target),
    ["rooftop", "train"],
  );
  for (const branch of ["rooftop", "train"])
    assert.equal(byId.get(branch).choices[0].target, "ending");
  assert.deepEqual(byId.get("ending").choices, []);
});

test("cloning and validating do not retain mutable references or extra fields", () => {
  const original = cloneProject();
  original.unknown = { ignored: true };
  original.scenes[0].unknown = "ignored";
  const safe = validateProject(original);
  safe.scenes[0].choices[0].label = "Changed";
  assert.equal(seedProject.scenes[0].choices[0].label, "Meet Ren");
  assert.equal(original.scenes[0].choices[0].label, "Meet Ren");
  assert.equal("unknown" in safe, false);
  assert.equal("unknown" in safe.scenes[0], false);
});

test("malformed imports are rejected with descriptive errors", () => {
  const cases = [
    [
      (project) => {
        project.version = 2;
      },
      /version must be 1/,
    ],
    [
      (project) => {
        project.scenes = [];
      },
      /scenes must contain/,
    ],
    [
      (project) => {
        project.scenes[1].id = project.scenes[0].id;
      },
      /duplicate id/,
    ],
    [
      (project) => {
        project.characters[1].id = project.characters[0].id;
      },
      /duplicate id/,
    ],
    [
      (project) => {
        project.relationships[0].target = "absent";
      },
      /unknown character/,
    ],
    [
      (project) => {
        project.relationships[0].target = "mika";
      },
      /different characters/,
    ],
    [
      (project) => {
        project.relationships.push({ ...project.relationships[0] });
      },
      /duplicate id/,
    ],
    [
      (project) => {
        project.scenes[2].choices[1].id = project.scenes[2].choices[0].id;
      },
      /duplicate id/,
    ],
    [
      (project) => {
        project.scenes[0].choices[0].target = "absent";
      },
      /missing scene/,
    ],
    [
      (project) => {
        project.scenes[0].speaker = "absent";
      },
      /unknown character/,
    ],
    [
      (project) => {
        project.scenes[0].x = Infinity;
      },
      /must be a number/,
    ],
    [
      (project) => {
        project.scenes[0].y = -10001;
      },
      /must be a number/,
    ],
    [
      (project) => {
        project.scenes[0].duration = 0;
      },
      /duration must be a number/,
    ],
    [
      (project) => {
        project.audio.ambient = 101;
      },
      /audio.ambient/,
    ],
    [
      (project) => {
        project.audio.muted = "false";
      },
      /must be true or false/,
    ],
    [
      (project) => {
        project.characters[0].color = "red";
      },
      /hex color/,
    ],
    [
      (project) => {
        project.scenes[0].background = "https://example.test/track";
      },
      /background must be/,
    ],
    [
      (project) => {
        project.scenes[0].dialogue = "a".repeat(12001);
      },
      /12000 characters or fewer/,
    ],
    [
      (project) => {
        project.scenes[0].choices[0].label = "";
      },
      /cannot be empty/,
    ],
    [
      (project) => {
        project.title = "\u0000";
      },
      /control characters/,
    ],
  ];
  for (const [mutate, expected] of cases) {
    const project = cloneProject();
    mutate(project);
    assert.throws(() => validateProject(project), expected);
  }
  for (const input of [null, [], "story", 3])
    assert.throws(() => validateProject(input), /project must be an object/);
});

test("script faithfully exports all branches, speakers, and text without generation claims", () => {
  const script = buildScript(seedProject);
  assert.ok(script.startsWith("THE LAST TRAIN\n"));
  assert.ok(
    script.includes("MIKA\nYou picked a strange place to say goodbye."),
  );
  assert.ok(script.includes("→ One more story → Above the city [rooftop]"));
  assert.ok(script.includes("→ Catch the last train → The open door [train]"));
  assert.ok(
    script.includes("NARRATOR\nA goodbye is only the edge of the page."),
  );
  assert.ok(script.includes("Mika → Ren: Childhood friends"));
  assert.equal(script, buildScript(cloneProject()));
});

test("relationships are optional for older version-one stories", () => {
  const project = cloneProject();
  delete project.relationships;
  assert.deepEqual(validateProject(project).relationships, []);
});

test("player HTML safely contains hostile text and allows only embedded image data", () => {
  const project = cloneProject();
  const hostile =
    '</script><img src=x onerror="globalThis.pwned=1">&\u2028\u2029';
  project.title = hostile;
  project.scenes[0].dialogue = hostile;
  const safeImage = "data:image/png;base64,aGVsbG8=";
  const html = exportPlayerHTML(project, {
    station: safeImage,
    rooftop: "javascript:alert(1)",
    city: "https://example.test/image.png",
  });
  assert.equal((html.match(/<script\b/g) || []).length, 2);
  assert.equal((html.match(/<\/script>/g) || []).length, 2);
  assert.equal(html.includes(hostile), false);
  assert.ok(html.includes("&lt;/script&gt;&lt;img"));
  const data = JSON.parse(
    html.match(
      /<script id="story-data" type="application\/json">([\s\S]*?)<\/script>/,
    )[1],
  );
  assert.equal(data.story.scenes[0].dialogue, hostile);
  assert.deepEqual(data.assets, { station: safeImage });
  assert.ok(html.includes("img-src data:"));
});

function loadPlayer(project = seedProject) {
  const html = exportPlayerHTML(project);
  const data = html.match(
    /<script id="story-data" type="application\/json">([\s\S]*?)<\/script>/,
  )[1];
  const javascript = html.match(/<script>\n([\s\S]*?)<\/script>/)[1];
  class Element {
    constructor() {
      this.style = {};
      this.children = [];
      this.listeners = {};
      this.hidden = false;
      this.textContent = "";
    }
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    }
    append(child) {
      this.children.push(child);
    }
    replaceChildren() {
      this.children = [];
    }
    removeAttribute(name) {
      delete this[name];
    }
    click() {
      this.listeners.click?.();
    }
  }
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement() {
      return new Element();
    },
    addEventListener() {},
  };
  document.getElementById("story-data").textContent = data;
  vm.runInNewContext(javascript, { document });
  return (id) => elements.get(id);
}

test("standalone player follows each branch, supports back, and resets history", () => {
  const el = loadPlayer();
  assert.equal(el("dialogue").textContent, seedProject.scenes[0].dialogue);
  assert.equal(el("back").disabled, true);
  el("choices").children[0].click();
  el("choices").children[0].click();
  assert.equal(el("choices").children.length, 2);
  el("choices").children[0].click();
  assert.equal(el("location").textContent, "The station rooftop");
  el("back").click();
  assert.equal(el("choices").children.length, 2);
  el("choices").children[1].click();
  assert.equal(el("location").textContent, "Beside the last carriage");
  el("choices").children[0].click();
  assert.equal(el("ending").hidden, false);
  assert.equal(el("choices").children[0].textContent, "Read again ↺");
  el("choices").children[0].click();
  assert.equal(el("dialogue").textContent, seedProject.scenes[0].dialogue);
  assert.equal(el("back").disabled, true);
  assert.equal(el("counter").textContent, "The platform · 1 scene visited");
});

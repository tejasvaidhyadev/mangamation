import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const hostedExampleSources = {
  default: "docs/default-project.mangamation.json",
  "test-story": "docs/test-stories/test-story.mangamation.json",
  "gulf-example": "docs/test-stories/mind-the-gulf.mangamation.json",
  "gulf-reference-demo": "docs/test-stories/mind-the-gulf-reference-demo.mangamation.json",
  "thought-assets": "docs/test-stories/thought-cloud-assets.json",
};

/** Move image bytes into cacheable files without resizing or re-encoding them. */
export function externalizeExample(source) {
  const files = new Map();
  const images = new Map();
  function visit(value, path) {
    if (typeof value === "string") {
      const match = /^(data:image\/([a-z0-9.+-]+);base64,)([A-Za-z0-9+/]*={0,2})$/i.exec(value);
      if (!match) return value;
      const bytes = Buffer.from(match[3], "base64");
      // Noncanonical input is kept verbatim, so reconstruction is always exact.
      if (bytes.toString("base64") !== match[3]) return value;
      const hash = createHash("sha256").update(bytes).digest("hex");
      const extension = ({ jpeg: "jpg", png: "png", webp: "webp", gif: "gif", "svg+xml": "svg" })[match[2].toLowerCase()] || "bin";
      const fileName = `assets/example-${hash}.${extension}`;
      files.set(fileName, bytes);
      const image = images.get(fileName) || { url: `../${fileName}`, bytes: bytes.length, bindings: [] };
      image.bindings.push({ path, prefix: match[1] });
      images.set(fileName, image);
      return null;
    }
    if (Array.isArray(value)) return value.map((item, index) => visit(item, [...path, index]));
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, [...path, key])]));
    return value;
  }
  const data = visit(source, []);
  return { manifest: { format: "mangamation-hosted-example", version: 1, data, images: [...images.values()] }, files };
}

export function hostedExamplesPlugin() {
  return {
    name: "hosted-examples",
    async generateBundle() {
      const emitted = new Set();
      for (const [name, path] of Object.entries(hostedExampleSources)) {
        const source = JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8"));
        const { manifest, files } = externalizeExample(source);
        this.emitFile({ type: "asset", fileName: `examples/${name}.json`, source: JSON.stringify(manifest) });
        for (const [fileName, bytes] of files) {
          if (emitted.has(fileName)) continue;
          this.emitFile({ type: "asset", fileName, source: bytes });
          emitted.add(fileName);
        }
      }
    },
  };
}

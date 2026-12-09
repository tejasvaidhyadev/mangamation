function base64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 0x8000)
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)));
  return btoa(chunks.join(""));
}

function attach(data, binding, encoded) {
  if (!Array.isArray(binding.path) || !binding.path.length || !/^data:image\/[a-z0-9.+-]+;base64,$/i.test(binding.prefix))
    throw new Error("The example contains an invalid image reference.");
  let parent = data;
  for (const key of binding.path.slice(0, -1)) {
    if (!parent || typeof parent !== "object" || !Object.hasOwn(parent, key))
      throw new Error("An example image is missing its destination.");
    parent = parent[key];
  }
  const key = binding.path.at(-1);
  if (!parent || typeof parent !== "object" || !Object.hasOwn(parent, key) || parent[key] !== null)
    throw new Error("An example image has an invalid destination.");
  Object.defineProperty(parent, key, { value: binding.prefix + encoded, enumerable: true, writable: true, configurable: true });
}

/** Reassemble the original document from metadata and exact, cached image bytes. */
export async function loadHostedExample(url, { onProgress, signal, fetchImpl = globalThis.fetch } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  let completed = 0, loadedBytes = 0, totalBytes = 0, total = 0;
  const progress = stage => onProgress?.({ stage, completed, total, loadedBytes, totalBytes });
  try {
    progress("metadata");
    const response = await fetchImpl(url, { signal: controller.signal, cache: "no-cache" });
    if (!response.ok) throw new Error(`Could not load the example (${response.status}). Please try again.`);
    const manifest = await response.json();
    if (manifest?.format !== "mangamation-hosted-example" || manifest.version !== 1 || !Array.isArray(manifest.images) || manifest.images.length > 8192)
      throw new Error("The example file is incomplete or unsupported. Please reload and try again.");
    total = manifest.images.length;
    for (const image of manifest.images) {
      if (!Number.isSafeInteger(image.bytes) || image.bytes < 0 || !Array.isArray(image.bindings) || !/^\.\.\/assets\/example-[a-f0-9]{64}\.[a-z]+$/.test(image.url))
        throw new Error("The example contains an invalid image file.");
      totalBytes += image.bytes;
    }
    if (totalBytes > 512 * 1024 * 1024) throw new Error("The example is too large to load safely.");
    progress("images");
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, total) }, async () => {
      while (next < total) {
        const image = manifest.images[next++];
        const imageResponse = await fetchImpl(new URL(image.url, url), { signal: controller.signal, cache: "force-cache" });
        if (!imageResponse.ok) throw new Error(`An example image could not be loaded (${imageResponse.status}). Please try again.`);
        const bytes = new Uint8Array(await imageResponse.arrayBuffer());
        if (bytes.byteLength !== image.bytes) throw new Error("An example image was incomplete. Please try again.");
        controller.signal.throwIfAborted();
        const encoded = base64(bytes);
        for (const binding of image.bindings) attach(manifest.data, binding, encoded);
        completed++;
        loadedBytes += bytes.byteLength;
        progress("images");
      }
    }));
    controller.signal.throwIfAborted();
    progress("ready");
    return manifest.data;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

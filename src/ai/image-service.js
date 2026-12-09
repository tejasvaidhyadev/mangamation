import OpenAI, { toFile } from "openai";
import { MAX_REQUEST_IMAGES } from "./image-limits.js";

export const IMAGE_MODELS = [
  { id: "gpt-image-2.5-flare", name: "GPT Image 2.5 · Flare" },
  { id: "gpt-image-2.5-sunburst", name: "GPT Image 2.5 · Sunburst" },
];
/** Four author references plus one automatic guide (the API takes up to 16). */
export const MAX_REFERENCES = MAX_REQUEST_IMAGES;
const IMAGE_DATA = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const okImage = (v) => typeof v === "string" && v.length <= 4_000_000 && IMAGE_DATA.test(v);
export class ImageError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function validateImageRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ImageError("Choose a prompt and image settings.");
  const {
    prompt,
    model = IMAGE_MODELS[0].id,
    size = "1536x1024",
    quality = "medium",
    reference,
    references,
  } = body;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000)
    throw new ImageError("Enter a prompt between 1 and 8,000 characters.");
  if (!IMAGE_MODELS.some((m) => m.id === model))
    throw new ImageError("Choose a supported image model.");
  if (!["1536x1024", "1024x1024", "1024x1536"].includes(size))
    throw new ImageError("Choose a supported image size.");
  if (!["low", "medium", "high"].includes(quality))
    throw new ImageError("Choose a supported image quality.");
  if (reference !== undefined && !okImage(reference))
    throw new ImageError(
      "The reference must be a PNG, JPEG, or WebP image under 3 MB.",
    );
  // several reference images (a background photo, a character's design), in order
  if (references !== undefined) {
    if (reference !== undefined)
      throw new ImageError("Send either one reference or a list of references.");
    if (
      !Array.isArray(references) ||
      !references.length ||
      references.length > MAX_REFERENCES ||
      !references.every(okImage)
    )
      throw new ImageError(
        `References must be 1 to ${MAX_REFERENCES} PNG, JPEG, or WebP images, each under 3 MB.`,
      );
  }
  const out = { prompt: prompt.trim(), model, size, quality, reference };
  if (references !== undefined) out.references = [...references];
  return out;
}
export function createImageService({
  clientFactory = (key) =>
    new OpenAI({
      apiKey: key,
      dangerouslyAllowBrowser: true,
      timeout: 180_000,
      maxRetries: 0,
    }),
} = {}) {
  let sessionClient = null,
    busy = false;
  return {
    client: () => sessionClient,
    status: () => ({
      configured: !!sessionClient,
      source: sessionClient ? "tab" : null,
      models: IMAGE_MODELS,
      busy,
    }),
    connect(key) {
      if (busy)
        throw new ImageError("Wait for the current image to finish.", 409);
      if (
        typeof key !== "string" ||
        key.length < 16 ||
        key.length > 512 ||
        /\s/.test(key)
      )
        throw new ImageError("Enter a valid API key.");
      sessionClient = clientFactory(key);
    },
    disconnect() {
      if (busy)
        throw new ImageError("Wait for the current image to finish.", 409);
      sessionClient = null;
    },
    async generate(body, signal) {
      const request = validateImageRequest(body);
      const client = sessionClient;
      if (!client)
        throw new ImageError(
          "Connect an OpenAI API key in Image model settings first.",
          503,
        );
      if (busy)
        throw new ImageError(
          "An image is already being generated. Please wait.",
          409,
        );
      if (signal?.aborted)
        throw new ImageError("Image request cancelled.", 499);
      busy = true;
      try {
        const { reference, references, ...params } = request;
        Object.assign(params, { n: 1, output_format: "webp" });
        const file = (data, name) =>
          toFile(
            Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0)),
            name + "." + data.split(";")[0].split("/")[1],
            { type: data.split(";")[0].slice(5) },
          );
        // one reference: a single file, as before; several: a list, in order
        const result = references
          ? await client.images.edit(
              {
                ...params,
                image: await Promise.all(
                  references.map((data, i) => file(data, `reference-${i + 1}`)),
                ),
              },
              { signal },
            )
          : reference
            ? await client.images.edit(
                { ...params, image: await file(reference, "reference") },
                { signal },
              )
            : await client.images.generate(params, { signal });
        const data = result.data?.[0]?.b64_json;
        if (
          typeof data !== "string" ||
          !data ||
          data.length > 20_000_000 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
        )
          throw new ImageError(
            "The model returned no usable image. Try a different prompt.",
            502,
          );
        return { data: `data:image/webp;base64,${data}`, model: params.model };
      } catch (error) {
        if (error instanceof ImageError) throw error;
        // Never relay provider bodies or headers: they can include private request data.
        const status = error.status;
        if (signal?.aborted)
          throw new ImageError("Image request cancelled.", 499);
        if (status === 401)
          throw new ImageError(
            "The API key was not accepted. Update it in Image model settings.",
            401,
          );
        if (status === 403 || status === 404)
          throw new ImageError(
            "This model is unavailable for your API account. Check model access or try the other model.",
            403,
          );
        if (status === 429)
          throw new ImageError(
            "The image provider reached a usage or billing limit. Check your account and try again later.",
            429,
          );
        if (status === 400)
          throw new ImageError(
            "The provider could not use this prompt or reference. Adjust it and try again.",
            400,
          );
        throw new ImageError(
          "The image provider did not finish the request. Check your connection and try again. Requests are not retried automatically.",
          502,
        );
      } finally {
        busy = false;
      }
    },
  };
}

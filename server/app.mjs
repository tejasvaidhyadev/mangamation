import express from "express";
import { createImageService } from "./image-service.mjs";
import { createStoryService } from "./story-service.mjs";
import { createWritingService } from "./writing-service.mjs";

export function createApp({
  service = createImageService(),
  port = 4178,
  storyService,
  writingService,
} = {}) {
  storyService ??= createStoryService({
    getClient: service.client,
    connectionStatus: service.status,
  });
  writingService ??= createWritingService({ getClient: service.client });
  const app = express();
  app.disable("x-powered-by");
  const origins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ]);
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    const host = req.headers.host;
    if (!origins.has(`http://${host}`))
      return res
        .status(403)
        .json({ error: "Open this app from its local address." });
    const origin = req.headers.origin;
    if (
      (origin && !origins.has(origin)) ||
      (req.headers["sec-fetch-site"] &&
        !["same-origin", "none"].includes(req.headers["sec-fetch-site"]))
    )
      return res
        .status(403)
        .json({ error: "Only this local app can use the model services." });
    if (!["GET", "HEAD"].includes(req.method) && !req.is("application/json"))
      return res
        .status(415)
        .json({ error: "Send an application/json request." });
    next();
  });
  app.use("/api", express.json({ limit: "5mb", strict: true }));
  app.get("/api/image-models/status", (req, res) => res.json(service.status()));
  app.post("/api/image-models/connect", (req, res) => {
    service.connect(req.body.apiKey);
    res.json(service.status());
  });
  app.post("/api/image-models/disconnect", (req, res) => {
    service.disconnect();
    res.json(service.status());
  });
  app.get("/api/story/status", (req, res) => res.json(storyService.status()));
  app.post(
    ["/api/story/improve", "/api/story/sync"],
    async (req, res, next) => {
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abort.abort();
      };
      res.on("close", onClose);
      try {
        res.json(
          await (req.path.endsWith("/sync")
            ? storyService.synchronize(req.body, abort.signal)
            : storyService.improve(req.body, abort.signal)),
        );
      } catch (error) {
        next(error);
      } finally {
        res.off("close", onClose);
      }
    },
  );
  // Writing view (graph ↔ draft suggestions) and the study's chat baseline.
  app.post(
    ["/api/writing/suggest", "/api/writing/infer", "/api/writing/chat"],
    async (req, res, next) => {
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abort.abort();
      };
      res.on("close", onClose);
      try {
        const route = req.path.split("/").at(-1);
        res.json(await writingService[route](req.body, abort.signal));
      } catch (error) {
        next(error);
      } finally {
        res.off("close", onClose);
      }
    },
  );
  app.post("/api/images/generate", async (req, res, next) => {
    const abort = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on("close", onClose);
    try {
      res.json(await service.generate(req.body, abort.signal));
    } catch (error) {
      next(error);
    } finally {
      res.off("close", onClose);
    }
  });
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "This API route does not exist." }),
  );
  app.use((error, req, res, next) => {
    if (!req.path.startsWith("/api/")) return next(error);
    if (res.destroyed) return;
    const status =
      error.type === "entity.too.large"
        ? 413
        : error.type === "entity.parse.failed"
          ? 400
          : error.status || 500;
    res.status(status).json({
      error:
        status === 413
          ? "This request is too large."
          : error.type === "entity.parse.failed"
            ? "Invalid request."
            : status >= 500 && !error.status
              ? "The model service could not complete this request."
              : error.message,
    });
  });
  return app;
}

import express from "express";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.mjs";
import { createImageService } from "./image-service.mjs";
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const port = Number(process.env.PORT || 4178);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("PORT must be between 1024 and 65535.");
const app = createApp({
  port,
  service: createImageService({ apiKey: process.env.OPENAI_API_KEY }),
});
const dev = process.argv.includes("--dev");
let vite;
if (dev) {
  const { createServer } = await import("vite");
  vite = await createServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
} else {
  app.use(
    express.static(fileURLToPath(new URL("../dist", import.meta.url)), {
      index: "index.html",
    }),
  );
}
const server = app.listen(port, "127.0.0.1", () =>
  console.log(`Mangamation is ready at http://127.0.0.1:${port}`),
);
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? `Port ${port} is already in use.`
      : error.message,
  );
  process.exitCode = 1;
});
async function shutdown() {
  server.close();
  server.closeAllConnections();
  await vite?.close();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hostedExamplesPlugin } from "./scripts/hosted-examples.mjs";

// Optional, local only: when MANGAMATION_OPENAI_KEY_FILE names a text file holding
// an OpenAI key, the dev server (npm run dev, on 127.0.0.1) hands it to the page at
// /__local/openai-key so the app connects without pasting. The key is read on
// each request; it is never written into the build, the project or browser storage,
// and the built app (npm start / vite preview, or the HTML file) never gets it.
const KEY_ROUTE = "/__local/openai-key";
const isLocalHost = (host) => /^(127\.0\.0\.1|localhost):\d+$/.test(host || "");
function localKey(req, res, next) {
  if (req.url !== KEY_ROUTE) return next();
  const file = process.env.MANGAMATION_OPENAI_KEY_FILE;
  const host = req.headers.host;
  const origin = req.headers.origin;
  const site = req.headers["sec-fetch-site"];
  // Refuse other websites (and DNS-rebinding hosts): only this page may ask.
  const sameMachine = isLocalHost(host) &&
    (!origin || origin.replace(/^https?:\/\//, "") === host) && (!site || site === "same-origin");
  let key = null;
  if (file && sameMachine && req.method === "GET") {
    try { key = readFileSync(file, "utf8").match(/sk-[A-Za-z0-9_-]{20,}/)?.[0] || null; } catch { key = null; }
  }
  res.setHeader("Cache-Control", "no-store");
  if (!key) { res.statusCode = 404; res.end(); return; }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end(key);
}

export default defineConfig(({ mode }) => {
  const hosted = mode === "hosted";
  return {
  publicDir: false,
  resolve: {
    alias: hosted ? [
      { find: /^\.\/default-project\.js$/, replacement: fileURLToPath(new URL("./src/hosted/default-project.js", import.meta.url)) },
      { find: /^\.\/example-projects\.js$/, replacement: fileURLToPath(new URL("./src/hosted/example-projects.js", import.meta.url)) },
    ] : [],
  },
  plugins: [
    {
      name: "local-openai-key",
      // dev server only: never the preview of the built app
      configureServer: (server) => { server.middlewares.use(localKey); },
    },
    {
      name: "bundled-notices",
      transformIndexHtml: (html) =>
        html.replace(
          "</head>",
          `<!--\n${readFileSync(new URL("./public/THIRD-PARTY-LICENSES.txt", import.meta.url), "utf8").replaceAll("-->", "-- >")}\n-->\n</head>`,
        ),
    },
    hosted ? hostedExamplesPlugin() : viteSingleFile({ removeViteModuleLoader: true }),
  ],
  base: "./",
  server: { host: "127.0.0.1", port: 4178, strictPort: true },
  preview: { host: "127.0.0.1", port: 4178, strictPort: true },
  build: { outDir: hosted ? "dist-hosted" : "dist", target: "es2022" },
  };
});

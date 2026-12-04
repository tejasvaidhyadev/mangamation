import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { readFileSync } from "node:fs";
export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: "bundled-notices",
      transformIndexHtml: (html) =>
        html.replace(
          "</head>",
          `<!--\n${readFileSync(new URL("./public/THIRD-PARTY-LICENSES.txt", import.meta.url), "utf8").replaceAll("-->", "-- >")}\n-->\n</head>`,
        ),
    },
    viteSingleFile({ removeViteModuleLoader: true }),
  ],
  base: "./",
  server: { host: "127.0.0.1", port: 4178, strictPort: true },
  preview: { host: "127.0.0.1", port: 4178, strictPort: true },
  build: { outDir: "dist", target: "es2022" },
});

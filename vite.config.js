import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  server: { host: "127.0.0.1", port: 4178, strictPort: true },
  preview: { host: "127.0.0.1", port: 4178, strictPort: true },
  build: {
    outDir: "dist",
    target: "es2022",
    chunkSizeWarningLimit: 550,
    // Writing view + Studio, the chat baseline (study comparison condition) and a
    // static Writing view demo that needs no server.
    rollupOptions: { input: { main: "index.html", baseline: "baseline.html", demo: "writing-demo.html" } },
  },
});

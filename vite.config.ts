import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The AI models (180 MB) stay out of the normal bundle: the desktop app ships
 * them as separate resource files. The dev server serves them from /models, and
 * `npm run build:web` copies them next to the page.
 */
const models = (web: boolean, outDir = "dist"): Plugin => ({
  name: "models",
  configResolved(config) {
    outDir = config.build.outDir;
  },
  configureServer(server) {
    server.middlewares.use("/models", (req, res) => {
      const file = `models/${(req.url ?? "").split("?")[0].replace(/^\/+/, "")}`;
      if (!/^models\/[\w.-]+$/.test(file) || !existsSync(file)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("Content-Length", statSync(file).size);
      res.setHeader("Content-Type", "application/octet-stream");
      createReadStream(file).pipe(res);
    });
  },
  closeBundle() {
    if (web) cpSync("models", `${outDir}/models`, { recursive: true });
  },
});

// These two headers let the AI use several CPU cores.
const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// Relative base so the web build can also be hosted in a sub-folder.
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react(), models(mode === "web")],
  clearScreen: false,
  worker: { format: "es" as const },
  // Keep the copied runtime as the only copy of the 28 MB WebAssembly file.
  resolve: { conditions: ["onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"] },
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  server: { port: 1430, strictPort: true, headers, watch: { ignored: ["**/src-tauri/**", "**/models/**"] } },
  preview: { headers },
}));

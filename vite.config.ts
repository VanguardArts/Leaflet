/// <reference types="vitest" />
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/** What PDF.js loads for some PDFs: character tables, fonts, image decoders. */
function pdfAssets(): Plugin {
  const from = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
  const files = ["cmaps", "standard_fonts", "wasm"].flatMap((d) =>
    readdirSync(from + d)
      .filter((f) => d !== "wasm" || /nowasm|^LICENSE_.*(JBIG2|OPENJPEG)$/.test(f))
      .map((f) => `${d}/${f}`),
  );
  return {
    name: "pdf-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "").slice(1).split("?")[0]);
        if (!files.includes(name) || !existsSync(from + name)) return next();
        if (name.endsWith(".js")) res.setHeader("Content-Type", "text/javascript");
        createReadStream(from + name).pipe(res);
      });
    },
    generateBundle() {
      for (const f of files) this.emitFile({ type: "asset", fileName: `pdfjs/${f}`, source: readFileSync(from + f) });
    },
  };
}

// Tauri-friendly Vite config.
export default defineConfig({
  clearScreen: false,
  plugins: [pdfAssets()],
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    target: "es2021",
  },
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});

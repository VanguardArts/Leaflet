// Leaflet — opening PDF files with PDF.js. Loaded only when one is needed.

import "./older-webviews";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";

export { pdfjs };

const inTests = typeof Worker === "undefined";

/** Open a PDF. Every document has its own worker, which `close` ends. */
export async function openPdf(bytes: Uint8Array): Promise<{ doc: PDFDocumentProxy; close: () => Promise<void> }> {
  const port = inTests ? null : new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  if (inTests) pdfjs.GlobalWorkerOptions.workerSrc = "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
  const assets = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;
  const task = pdfjs.getDocument({
    data: bytes,
    verbosity: 0,
    ...(port
      ? {
          worker: pdfjs.PDFWorker.create({ port }),
          // Files for PDFs that do not bring their own fonts, character
          // tables or image decoders (see vite.config.ts). The security
          // policy allows no WebAssembly, so plain scripts decode images.
          cMapUrl: assets("cmaps"),
          standardFontDataUrl: assets("standard_fonts"),
          wasmUrl: assets("wasm"),
          useWasm: false,
          useWorkerFetch: false,
        }
      : {}),
  });
  const close = async () => {
    await task.destroy().catch(() => {});
    port?.terminate();
  };
  try {
    return { doc: await task.promise, close };
  } catch (e) {
    await close();
    throw e;
  }
}

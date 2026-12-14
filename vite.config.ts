import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  build: {
    emptyOutDir: !existsSync(resolve(rootDir, "dist/.nobackup")),
    sourcemap: true,
    rollupOptions: {
      input: {
        "service-worker": resolve(rootDir, "src/background/service-worker.ts"),
        options: resolve(rootDir, "options.html")
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name][extname]"
      }
    }
  },
  test: {
    environment: "jsdom"
  }
});

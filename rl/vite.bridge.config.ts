import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "rl/bridge.ts",
    outDir: "rl/dist",
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { output: { entryFileNames: "bridge.mjs" } },
  },
});

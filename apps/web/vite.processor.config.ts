import { defineConfig } from "vite-plus";

export default defineConfig({
  build: {
    target: "node24",
    ssr: "src/server/processor-node.ts",
    rollupOptions: {
      output: {
        entryFileNames: "processor.js",
      },
    },
  },
});

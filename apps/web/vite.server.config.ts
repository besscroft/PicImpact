import { defineConfig } from "vite-plus";

export default defineConfig({
  build: {
    target: "es2022",
    ssr: true,
    rollupOptions: {
      input: {
        server: "src/server/node.ts",
        migrate: "src/server/db/migrate.ts",
      },
      output: {
        entryFileNames: "[name].js",
      },
    },
  },
});

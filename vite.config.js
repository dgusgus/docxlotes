import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// El frontend vive en web/. En desarrollo, Vite (5173) reenvía /api al servidor Express (3000).
export default defineConfig({
  root: "web",
  plugins: [vue()],
  build: { outDir: "dist", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": "http://localhost:3000" } },
});

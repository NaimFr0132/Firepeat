import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// Port API diambil dari API_PORT di .env root, sama dengan docker-compose.yml.
const { API_PORT = "8000" } = loadEnv("", "..", "API_");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { "/api": { target: `http://127.0.0.1:${API_PORT}`, ws: true } } },
  build: { chunkSizeWarningLimit: 1200 },
});

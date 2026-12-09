import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

// In development the Python server (uv run mocap-studio) runs on :8000; proxy its endpoints.
const backend = process.env.MOCAP_BACKEND ?? "http://localhost:8000";

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    proxy: {
      "/api": { target: backend, changeOrigin: true },
      "/stream.mjpg": { target: backend, changeOrigin: true },
      "/snapshot.jpg": { target: backend, changeOrigin: true },
    },
  },
});

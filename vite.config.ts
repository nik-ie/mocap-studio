import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [sveltekit()],
  // The solver worker imports modules, so it's built as an ES module.
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts"] },
});

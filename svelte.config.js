import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
export default {
  preprocess: vitePreprocess(),
  kit: {
    // A single-page app with no server: any static host serves build/, falling back to
    // index.html for client routes (see nginx.conf).
    adapter: adapter({ fallback: "index.html" }),
    alias: { $components: "src/lib/components" },
  },
};

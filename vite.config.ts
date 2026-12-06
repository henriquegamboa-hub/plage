import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Production builds are prerendered HTML. There is no server deploy.
export default defineConfig(({ command }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    tanstackStart(
      command === "build"
        ? {
            prerender: {
              enabled: true,
              crawlLinks: false,
              autoStaticPathsDiscovery: true,
            },
          }
        : {},
    ),
    viteReact(),
  ],
}));

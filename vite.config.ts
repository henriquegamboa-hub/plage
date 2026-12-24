import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Version choisie dans package.json, affichée dans « À propos ». */
const appVersion: string = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
).version;

/** Hash court du dernier commit : GITHUB_SHA en CI, sinon git, sinon "dev". */
function gitCommit(): string {
  const fromEnv = process.env.GITHUB_SHA?.slice(0, 7);
  if (fromEnv) return fromEnv;
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim() || "dev";
  } catch {
    return "dev";
  }
}

// Production builds are prerendered HTML. There is no server deploy.
export default defineConfig(({ command }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __GIT_COMMIT__: JSON.stringify(gitCommit()),
  },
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

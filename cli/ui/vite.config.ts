/// <reference types="vitest/config" />
import { defineConfig, type PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(async ({ mode }) => {
  // `pnpm dev:demo`: /api/* answered from demo/roba.json instead of the Python
  // server, so the UI runs with no keyboard plugged in. Never part of a build.
  const demo = mode === "demo";
  const plugins: PluginOption[] = [react(), tailwindcss()];
  if (demo) plugins.push((await import("./demo/mock")).demoApi());
  return {
    base: "./",
    plugins,
    build: { outDir: "../zmk_runtime_cli/ui/static", emptyOutDir: true },
    server: demo ? {} : { proxy: { "/api": "http://127.0.0.1:8760" } },
    test: { environment: "jsdom" },
  };
});

/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

// React + Vite build of the Mixel UI. The existing components (copied from the
// Next.js app) keep their `next/link` / `next/navigation` / `@/app/actions/*`
// imports; the aliases below point them at react-router shims and at
// API-calling action adapters. No server code or secret reaches this bundle.
const src = path.resolve(__dirname, "src");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: path.join(src, "shims/next-link.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(src, "shims/next-navigation.ts") },
      { find: /^@\//, replacement: src + "/" },
    ],
  },
  // Only VITE_ variables reach the browser; none are needed (the VAPID public
  // key comes from the API at runtime).
  envPrefix: "VITE_PUBLIC_",
  server: {
    port: 5173,
    proxy: {
      // Local PHP backend: php -S 127.0.0.1:8000 -t ../backend/public ../backend/public/router-dev.php
      "/api": { target: "http://127.0.0.1:8000", changeOrigin: false },
      "/n/": { target: "http://127.0.0.1:8000", changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});

/// <reference types="vite/client" />

// Vite statically replaces process.env.NODE_ENV in client code; the copied
// components (sw-register) use it.
declare const process: { env: { NODE_ENV: "development" | "production" | "test" } };

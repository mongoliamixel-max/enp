// Capacitor wrapper for Android / iOS.
//
// Mixel To-Do uses server-side rendering and server actions (all security
// checks run on the server), so it cannot be exported as static files. The
// native app is a thin shell that loads the deployed HTTPS site; no business
// data is bundled into or stored by the app.
//
// Set CAP_SERVER_URL (or APP_URL) to the public https:// address before
// `npx cap sync`. See README section "Android / iOS".
import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAP_SERVER_URL || process.env.APP_URL || "https://todo.example.mn";

const config: CapacitorConfig = {
  appId: "mn.mixel.todo",
  appName: "Mixel To-Do",
  webDir: "mobile-shell",
  server: {
    url: serverUrl,
    cleartext: false,
    androidScheme: "https",
  },
  android: { allowMixedContent: false },
  ios: { contentInset: "automatic" },
};

export default config;

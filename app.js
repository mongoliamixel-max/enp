// Production startup file for cPanel Application Manager (Phusion Passenger).
//
// Passenger starts this file with Node.js and passes requests to the HTTP
// server it creates. Passenger intercepts listen(), so the port below is only
// used when you run `npm start` yourself (local test: PORT or 3000). We never
// bind to a fixed host name, and we never hard-code a public port.
//
// Requirements: `npm run build` has produced .next/ in this folder, and the
// environment (DATABASE_URL, APP_SECRET, APP_URL, TIMELY_*) is available —
// either set in Application Manager or in the .env file next to this file
// (Next.js loads .env automatically). This is the full Next.js server: API
// routes, server actions, authentication and server-side rendering all work.
// Static export is NOT used.
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS startup file loaded directly by Passenger */

process.env.NODE_ENV = "production";
if (!process.env.TZ) process.env.TZ = "Asia/Ulaanbaatar";

const http = require("http");
const path = require("path");
const next = require("next");

const dir = __dirname;
const port = Number(process.env.PORT) || 3000;

const app = next({ dev: false, dir: path.resolve(dir) });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    const server = http.createServer((req, res) => {
      handle(req, res).catch((err) => {
        console.error("[app] request failed:", err && err.message ? err.message : err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end("Internal Server Error");
        }
      });
    });
    server.listen(port, () => {
      console.log(`[app] Mixel To-Do ready (Passenger/Node ${process.version}, port ${port})`);
    });
    const shutdown = () => server.close(() => process.exit(0));
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  })
  .catch((err) => {
    console.error("[app] startup failed:", err && err.message ? err.message : err);
    process.exit(1);
  });

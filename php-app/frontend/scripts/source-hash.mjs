// Fingerprint of everything that goes into cpanel/build. The build stores it, so
// `npm run check:cpanel` (and the tests) can tell when a rebuild was forgotten.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const INPUTS = [
  "php-app/backend/app", "php-app/backend/config", "php-app/backend/cron", "php-app/backend/database", "php-app/backend/routes",
  "php-app/backend/public/index.php", "php-app/backend/bootstrap.php", "php-app/backend/composer.json", "php-app/backend/composer.lock",
  "php-app/frontend/src", "php-app/frontend/public", "php-app/frontend/index.html", "php-app/frontend/vite.config.ts", "php-app/frontend/package-lock.json",
  "php-app/deploy", "database/database.sql", "docs/CPANEL_DEPLOYMENT_MN.md",
];

export function sourceHash() {
  const h = crypto.createHash("sha256");
  const add = (rel) => {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) for (const n of fs.readdirSync(p).sort()) add(`${rel}/${n}`);
    else h.update(rel + "\0").update(fs.readFileSync(p)).update("\0");
  };
  INPUTS.forEach(add);
  return h.digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f = path.join(ROOT, "cpanel/build/source.sha256");
  const ok = fs.existsSync(f) && fs.readFileSync(f, "utf8").trim() === sourceHash();
  console.log(ok ? "✓ cpanel/build шинэ байна" : "✘ cpanel/build хуучирсан: npm run package:cpanel ажиллуулж commit хийнэ үү");
  process.exit(ok ? 0 : 1);
}

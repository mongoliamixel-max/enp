// Loads KEY=value lines from the application's .env file into process.env for
// command-line scripts (cron jobs, admin tools). Variables that are already
// set (e.g. by cPanel or the shell) always win. Values are never printed.
import fs from "fs";
import path from "path";

const file = path.resolve(process.env.MIXEL_ENV_FILE || path.join(__dirname, "..", ".env"));
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}
if (!process.env.TZ) process.env.TZ = "Asia/Ulaanbaatar";

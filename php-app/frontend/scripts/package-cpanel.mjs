#!/usr/bin/env node
// npm run package:cpanel
// Builds the production application for Datacom WebHost Pro (cPanel, no Node/SSH):
//   cpanel/build/                       committed to Git; .cpanel.yml installs it
//   php-app/release/enp-php-production.zip   the same files for a manual upload
// Contents:
//   public/   → document root ($HOME/enp.mn): compiled React, icons, manifest,
//               sw.js, .htaccess, api/index.php, enp-check.php
//   private/  → $HOME/enp-private: backend (app, routes, cron, SQL
//               migrations, production vendor/), .env.example, docs
// Refuses to finish if the package would contain a real .env, credentials,
// secret values from the local .env files, dev dependencies, node_modules,
// .git, database dumps or the original Next.js source.
// Options: --skip-build (reuse frontend/dist), --keep-stage
import { execFileSync, execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { sourceHash } from "./source-hash.mjs";

const args = new Set(process.argv.slice(2));
const FRONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = path.resolve(FRONT, "..");
const ROOT = path.resolve(APP, "..");
const BACK = path.join(APP, "backend");
const DEPLOY = path.join(APP, "deploy");
const OUT_DIR = path.join(APP, "release");
const STAGE = path.join(OUT_DIR, "stage");
const ZIP = path.join(OUT_DIR, "enp-php-production.zip");
const GIT_BUILD = path.join(ROOT, "cpanel", "build");

const step = (m) => console.log(`\n▶ ${m}`);
const fail = (m) => {
  console.error(`\n✘ ${m}`);
  process.exit(1);
};

function copy(src, dest, filter = () => true) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(src)) {
      const s = path.join(src, name);
      if (filter(s)) copy(s, path.join(dest, name), filter);
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, base, out);
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

// ---------------------------------------------------------------- 1. build
if (!args.has("--skip-build")) {
  step("React build (tsc + vite)");
  execSync("npm run build", { cwd: FRONT, stdio: "inherit" });
}
if (!fs.existsSync(path.join(FRONT, "dist", "index.html"))) fail("frontend/dist/index.html алга — эхлээд npm run build");

// ---------------------------------------------------------------- 2. stage
step("Багцлах хавтас бэлтгэж байна");
fs.rmSync(STAGE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
const PUB = path.join(STAGE, "public");
const PRIV = path.join(STAGE, "private");
const PB = path.join(PRIV, "backend");

copy(path.join(FRONT, "dist"), PUB);
copy(path.join(DEPLOY, "public", ".htaccess"), path.join(PUB, ".htaccess"));
copy(path.join(DEPLOY, "public", "enp-check.php"), path.join(PUB, "enp-check.php"));
copy(path.join(BACK, "public", "index.php"), path.join(PUB, "api", "index.php"));

for (const d of ["app", "config", "cron", "database", "routes"]) {
  if (fs.existsSync(path.join(BACK, d))) copy(path.join(BACK, d), path.join(PB, d));
}
for (const f of ["bootstrap.php", "composer.json", "composer.lock"]) copy(path.join(BACK, f), path.join(PB, f));
fs.mkdirSync(path.join(PB, "storage"), { recursive: true });
fs.writeFileSync(path.join(PB, "storage", ".htaccess"), "Require all denied\n");
fs.writeFileSync(path.join(PB, "storage", ".gitkeep"), "");
fs.mkdirSync(path.join(PB, "storage", "logs"), { recursive: true });
fs.writeFileSync(path.join(PB, "storage", "logs", ".gitkeep"), "");
// Reference SQL (never applied automatically):
//  - schema/database.sql: full schema for a NEW, EMPTY database only
//  - prisma/*.sql: the additive Prisma migrations after the baseline, for an
//    older database that lacks them (see the deployment guide, section 13)
copy(path.join(ROOT, "database", "database.sql"), path.join(PB, "database", "schema", "database.sql"));
for (const m of ["20261223120000_btgt_sales", "20261224120000_pwa_push_inbox"]) {
  copy(path.join(ROOT, "prisma", "migrations", m, "migration.sql"), path.join(PB, "database", "prisma", `${m}.sql`));
}
copy(path.join(DEPLOY, "private", ".htaccess"), path.join(PRIV, ".htaccess"));
copy(path.join(DEPLOY, "private", ".env.example"), path.join(PRIV, ".env.example"));
copy(path.join(ROOT, "docs", "CPANEL_DEPLOYMENT_MN.md"), path.join(PRIV, "docs", "CPANEL_DEPLOYMENT_MN.md"));

// ---------------------------------------------------------------- 3. composer --no-dev
step("Composer production сангууд (--no-dev)");
const phpBin = process.env.PHP_BIN || execFileSync("php", ["-r", "echo PHP_BINARY;"], { encoding: "utf8" }).trim();
const phar = process.env.COMPOSER_PHAR || path.join(path.dirname(phpBin), "composer.phar");
if (!fs.existsSync(phar)) fail("composer.phar олдсонгүй (COMPOSER_PHAR=... тохируулна уу)");
const composer = (...a) => execFileSync(phpBin, [phar, ...a, `--working-dir=${PB}`, "--no-interaction", "--ansi"], {
    stdio: "inherit",
    env: { ...process.env, COMPOSER_ROOT_VERSION: "2.0.0" }, // no Git commit id inside vendor/: identical input → identical build
  });
composer("install", "--no-dev", "--optimize-autoloader", "--no-progress", "--prefer-dist");
step("PHP 8.3 платформын шаардлага (нуулгүйгээр)");
composer("check-platform-reqs", "--no-dev");
fs.rmSync(path.join(PB, "composer.phar"), { force: true });
// Git control files of the libraries would change how this repository stores the build.
for (const f of walk(PB)) if (/(^|\/)\.git(ignore|attributes|keep)$/.test(f) && f.startsWith("vendor/")) fs.rmSync(path.join(PB, f));

// ---------------------------------------------------------------- 4. safety scan
step("Аюулгүй байдлын шалгалт");
const files = walk(STAGE);
const problems = [];
const forbidden = [
  [/(^|\/)\.env$/, "жинхэнэ .env"],
  [/(^|\/)\.env\.(?!example$)[^/]*$/, ".env.* файл"],
  [/(^|\/)(node_modules|\.git|\.next|\.next-dev)\//, "node_modules/.git/.next"],
  [/(^|\/)timely\.local\.json$/, "timely.local.json"],
  [/\.(pem|key|p12|pfx|sqlite|db|bak|dump|gz)$/i, "түлхүүр/мэдээллийн сангийн файл"],
  [/^private\/backend\/tests\//, "тестүүд"],
  [/^private\/backend\/vendor\/(phpunit|sebastian|phar-io|theseer|myclabs\/deep-copy|nikic\/php-parser)\//, "dev хамаарал"],
  [/^private\/backend\/(phpunit\.xml|\.phpunit)/, "phpunit тохиргоо"],
  [/^public\/(src|app|prisma)\//, "эх код нийтийн хавтаст"],
  [/(^|\/)(next\.config|prisma\/schema)/, "Next.js эх код"],
];
for (const f of files) {
  for (const [re, why] of forbidden) if (re.test(f)) problems.push(`${why}: ${f}`);
  if (/\.sql$/i.test(f)) {
    if (!f.startsWith("private/backend/database/")) problems.push(`SQL файл database/-аас гадна: ${f}`);
    else if (/^\s*(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+\S+\s+SET|CREATE\s+DATABASE|CREATE\s+USER|GRANT)\b/im.test(fs.readFileSync(path.join(STAGE, f), "utf8"))) problems.push(`устгах/өөрчлөх SQL: ${f}`);
  }
  if (f.startsWith("public/") && /\.php$/.test(f) && !["public/api/index.php", "public/enp-check.php"].includes(f)) problems.push(`нийтийн хавтаст илүү PHP: ${f}`);
}
for (const must of ["public/index.html", "public/.htaccess", "public/sw.js", "public/manifest.webmanifest", "public/api/index.php", "private/backend/vendor/autoload.php", "private/backend/cron/jobs.php", "private/backend/cron/migrate.php", "private/.env.example"]) {
  if (!files.includes(must)) problems.push(`дутуу: ${must}`);
}
if (!files.some((f) => f.startsWith("private/backend/database/migrations/") && f.endsWith(".sql"))) problems.push("дутуу: SQL migration");

// Secret VALUES from the local env files must not appear anywhere (values are never printed).
const secrets = new Set();
const SECRET_KEY = /SECRET|PASSWORD|PRIVATE|API_KEY|TOKEN|ENCRYPTION_KEY|DATABASE_URL/;
for (const f of fs.existsSync(ROOT) ? fs.readdirSync(ROOT).filter((n) => /^\.env(\..+)?$/.test(n) && n !== ".env.example") : []) {
  for (const line of fs.readFileSync(path.join(ROOT, f), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m || !SECRET_KEY.test(m[1])) continue;
    const v = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    if (v.length >= 8) secrets.add(v);
  }
}
const tl = path.join(ROOT, "timely.local.json");
if (fs.existsSync(tl)) {
  try {
    JSON.stringify(JSON.parse(fs.readFileSync(tl, "utf8")), (_, v) => (typeof v === "string" && v.length >= 12 && secrets.add(v), v));
  } catch {}
}
const needles = [...secrets].map((s) => Buffer.from(s));
// A real key = PEM header followed by a base64 body (libraries contain the bare header as a constant).
const PEM_KEY = /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s*(?:\\n|\\r|\s)*[A-Za-z0-9+/=]{40,}/;
// Upstream web-token/jwt-library: an all-zero ML-DSA PROBE_KEY constant used for feature detection (public package, not a secret).
const PEM_ALLOW = new Set(["private/backend/vendor/web-token/jwt-library/Core/Util/AKPKey.php"]);
for (const f of files) {
  const buf = fs.readFileSync(path.join(STAGE, f));
  if (needles.some((n) => buf.includes(n))) {
    problems.push(`локал .env-ийн нууц утга олдсон: ${f}`);
  }
  if (!PEM_ALLOW.has(f) && buf.includes("PRIVATE KEY-----") && PEM_KEY.test(buf.toString("latin1"))) problems.push(`хувийн түлхүүр (PEM): ${f}`);
}
if (problems.length) fail("Багц аюулгүй биш:\n  - " + problems.join("\n  - "));
console.log(`  ✓ ${files.length} файл шалгасан, ${secrets.size} нууц утгыг хайсан — олдсонгүй`);

// ---------------------------------------------------------------- 5. zip
step("ZIP үүсгэж байна");
function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
const { time, date } = dosTime(new Date());
const locals = [];
const centrals = [];
let offset = 0;
for (const f of files) {
  const data = fs.readFileSync(path.join(STAGE, f));
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const name = Buffer.from(f, "utf8");
  const crc = zlib.crc32(data) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, name, body);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix → permissions honoured
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(useDeflate ? 8 : 0, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(((0o100644 << 16) >>> 0), 38); // -rw-r--r--
  central.writeUInt32LE(offset, 42);
  centrals.push(central, name);
  offset += local.length + name.length + body.length;
}
const cdSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cdSize, 12);
end.writeUInt32LE(offset, 16);
if (files.length > 0xffff || offset > 0xffffffff) fail("ZIP хэт том (zip64 шаардлагатай)");
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(ZIP, Buffer.concat([...locals, ...centrals, end]));
const sha = crypto.createHash("sha256").update(fs.readFileSync(ZIP)).digest("hex");
fs.writeFileSync(path.join(OUT_DIR, "enp-php-production.files.txt"), files.join("\n") + "\n");
fs.writeFileSync(path.join(OUT_DIR, "enp-php-production.sha256"), `${sha}  enp-php-production.zip\n`);

// ---------------------------------------------------------------- 6. committed build for .cpanel.yml
step("cpanel/build шинэчилж байна");
fs.rmSync(GIT_BUILD, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
copy(STAGE, GIT_BUILD);
fs.writeFileSync(path.join(GIT_BUILD, "files.txt"), files.filter((f) => f.startsWith("public/")).map((f) => f.slice(7)).join("\n") + "\n");
fs.writeFileSync(path.join(GIT_BUILD, "source.sha256"), sourceHash() + "\n");
if (!args.has("--keep-stage")) fs.rmSync(STAGE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

const size = (fs.statSync(ZIP).size / 1024 / 1024).toFixed(2);
console.log(`\n✔ ${ZIP}\n  ${files.length} файл, ${size} MB, SHA-256 ${sha}`);
console.log(`  public: ${files.filter((f) => f.startsWith("public/")).length}, private: ${files.filter((f) => f.startsWith("private/")).length}`);

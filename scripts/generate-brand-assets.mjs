// Generates web/PWA brand assets from the ORIGINAL Mixel logo without
// redrawing or distorting it: the logo is only trimmed of its white margin
// and scaled proportionally onto a white square canvas.
// Usage: node scripts/generate-brand-assets.mjs
import sharp from "sharp";
import fs from "fs";

const SRC = "assets/brand/mixel-logo-original.png";
fs.mkdirSync("public/icons", { recursive: true });
fs.mkdirSync("public/brand", { recursive: true });

const trimmed = await sharp(SRC).trim({ background: "#ffffff", threshold: 10 }).png().toBuffer();
const meta = await sharp(trimmed).metadata();
console.log("logo", meta.width, "x", meta.height);

// Header logo (3x for ~40px display height)
await sharp(trimmed).resize({ height: 120, fit: "inside" }).png({ compressionLevel: 9 }).toFile("public/brand/mixel-logo.png");

async function icon(size, file, logoRatio) {
  const w = Math.round(size * logoRatio);
  const logo = await sharp(trimmed).resize({ width: w, fit: "inside" }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: "#ffffff" } })
    .composite([{ input: logo, gravity: "center" }])
    .png({ compressionLevel: 9 })
    .toFile(`public/icons/${file}`);
}
await icon(192, "icon-192.png", 0.84);
await icon(512, "icon-512.png", 0.84);
await icon(512, "icon-maskable-512.png", 0.62); // inside the 80% safe zone
await icon(180, "apple-touch-icon.png", 0.8);
await icon(48, "favicon-48.png", 0.92);
await icon(32, "favicon-32.png", 0.94);
console.log("done");
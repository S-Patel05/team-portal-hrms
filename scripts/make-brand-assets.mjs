#!/usr/bin/env node
/**
 * PNG renders of the neutral default brand SVGs (run scripts/make-brand-assets.py first).
 * Usage: node scripts/make-brand-assets.mjs
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// sharp is installed as Next.js's image dependency, not a direct one: resolve it through Next.
const require = createRequire(import.meta.url);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const brand = path.join(root, "public", "brand");

async function render(svgName, outName, { height, width }) {
  const svg = await readFile(path.join(brand, svgName));
  const out = path.join(outName.startsWith("/") ? "" : brand, outName);
  await sharp(svg, { density: 600 })
    .resize(width ?? null, height ?? null, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(`wrote ${path.relative(root, out)}`);
}

// Horizontal wordmarks: 600 px high (email header source; rendered at 25 px high).
for (const name of ["logo-horizontal-light", "logo-horizontal-dark"]) await render(`${name}.svg`, `${name}.png`, { height: 600 });
for (const name of ["logo-horizontal-light-bg", "logo-horizontal-dark-bg"]) await render(`${name}.svg`, `${name}.png`, { height: 800 });
for (const name of ["logo-mark-light", "logo-mark-dark"]) await render(`${name}.svg`, `${name}.png`, { width: 1024, height: 1024 });
for (const size of [16, 32, 48, 180, 192, 512]) await render("favicon.svg", `favicon-${size}.png`, { width: size, height: size });
await render("favicon.svg", path.join(root, "public", "apple-touch-icon.png"), { width: 180, height: 180 });

// App Router icons (these take precedence over public/): apple-icon.png and a 16/32/48 favicon.ico.
await render("favicon.svg", path.join(root, "src", "app", "apple-icon.png"), { width: 180, height: 180 });
{
  const sizes = [16, 32, 48];
  const svg = await readFile(path.join(brand, "favicon.svg"));
  const pngs = await Promise.all(sizes.map((s) => sharp(svg, { density: 600 }).resize(s, s).png({ compressionLevel: 9 }).toBuffer()));
  // ICO container with PNG-encoded entries (supported by every current browser).
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(s, e);
    header.writeUInt8(s, e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(pngs[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += pngs[i].length;
  });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path.join(root, "src", "app", "favicon.ico"), Buffer.concat([header, ...pngs]));
  console.log("wrote src/app/favicon.ico");
}

// Demo brand-kit seal (src/modules/brandkit/seed-assets): fictional "Example Co" sample.
{
  const seal = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <circle cx="200" cy="200" r="186" fill="none" stroke="#B3261E" stroke-width="10"/>
  <circle cx="200" cy="200" r="142" fill="none" stroke="#B3261E" stroke-width="4"/>
  <g fill="#B3261E" font-family="Helvetica, Arial, sans-serif" text-anchor="middle">
    <text x="200" y="192" font-size="34" font-weight="700">EXAMPLE CO</text>
    <text x="200" y="262" font-size="20">SAMPLE SEAL</text>
  </g>
</svg>`;
  const out = path.join(root, "src", "modules", "brandkit", "seed-assets", "sample-seal.png");
  await sharp(Buffer.from(seal)).png({ compressionLevel: 9 }).toFile(out);
  console.log(`wrote ${path.relative(root, out)}`);
}

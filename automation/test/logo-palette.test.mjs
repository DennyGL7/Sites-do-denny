import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { contrastRatio } from "../src/brand-assets.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { initDb, upsertLead } from "../src/db.mjs";
import {
  extractPaletteFromLogoBuffer,
  isBlockedRemoteHost,
  loadValidatedLogoBuffer,
  MAX_LOGO_BYTES,
  NEUTRAL_EDITORIAL_PALETTE,
  resolveAllowedLocalLogoPath,
} from "../src/logo-palette.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-logo-palette-"));
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function hexToRgbObj(hex) {
  const clean = String(hex).replace("#", "");
  const n = Number.parseInt(clean, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

async function makeSyntheticLogoPng({ bg = "#FFFFFF", fg = "#F2B705", fg2 = null }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <rect width="128" height="128" fill="${bg}"/>
    <circle cx="64" cy="64" r="34" fill="${fg}"/>
    ${fg2 ? `<rect x="44" y="54" width="40" height="20" fill="${fg2}"/>` : ""}
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

let db;
try {
  // 1. Dark logo with dark navy emblem -> must lift accessible accent to >= 4.5:1 while keeping raw
  const darkLogo = await makeSyntheticLogoPng({ bg: "#0E0F12", fg: "#1E3A8A" });
  const darkPal = await extractPaletteFromLogoBuffer(darkLogo);
  assert.equal(darkPal.source, "logo_chromatic");
  assert.equal(darkPal.isMonochrome, false);
  assert.ok(darkPal.accentRaw, "Must preserve raw accent");
  const darkRatio = contrastRatio(hexToRgbObj(darkPal.accentAccessible), hexToRgbObj(darkPal.surfaceDark));
  assert.ok(darkRatio >= 4.5, `Expected dark logo accessible contrast >= 4.5, got ${darkRatio.toFixed(2)}`);
  const darkBtnRatio = contrastRatio(hexToRgbObj(darkPal.accentAccessible), hexToRgbObj(darkPal.onAccent));
  assert.ok(darkBtnRatio >= 4.5, `Expected button text contrast >= 4.5, got ${darkBtnRatio.toFixed(2)}`);

  // 2. Light logo with white cutout border + copper-orange strokes
  const lightLogo = await makeSyntheticLogoPng({ bg: "#FFFFFF", fg: "#D94E28" });
  const lightPal = await extractPaletteFromLogoBuffer(lightLogo);
  assert.equal(lightPal.source, "logo_chromatic");
  assert.equal(lightPal.isMonochrome, false);
  assert.ok(contrastRatio(hexToRgbObj(lightPal.accentAccessible), hexToRgbObj(lightPal.surfaceDark)) >= 4.5);

  // 3. Colorful logos: Yellow/Black & Crimson/White
  const voltzStyleLogo = await makeSyntheticLogoPng({ bg: "#141518", fg: "#F2B705" });
  const voltzPal = await extractPaletteFromLogoBuffer(voltzStyleLogo);
  assert.equal(voltzPal.source, "logo_chromatic");
  assert.equal(voltzPal.onAccent, "#0A0A0B");

  const redLogo = await makeSyntheticLogoPng({ bg: "#FFFFFF", fg: "#DC2626" });
  const redPal = await extractPaletteFromLogoBuffer(redLogo);
  assert.equal(redPal.source, "logo_chromatic");
  assert.ok(contrastRatio(hexToRgbObj(redPal.accentAccessible), hexToRgbObj(redPal.onAccent)) >= 4.5);

  // 4. Monochrome logo (black + white + grey) -> must stay monochrome, NEVER invent bright color
  const monoLogo = await makeSyntheticLogoPng({ bg: "#FFFFFF", fg: "#1A1B1E", fg2: "#7A7D85" });
  const monoPal = await extractPaletteFromLogoBuffer(monoLogo);
  assert.equal(monoPal.source, "logo_monochrome");
  assert.equal(monoPal.isMonochrome, true);
  assert.ok(contrastRatio(hexToRgbObj(monoPal.accentAccessible), hexToRgbObj(monoPal.surfaceDark)) >= 4.5);
  assert.ok(contrastRatio(hexToRgbObj(monoPal.accentAccessible), hexToRgbObj(monoPal.onAccent)) >= 4.5);

  // 5. Missing / corrupted logo -> neutral editorial fallback
  const badPal = await extractPaletteFromLogoBuffer(Buffer.from("not-an-image-at-all"));
  assert.equal(badPal.source, "neutral_fallback");
  assert.equal(badPal.accent, NEUTRAL_EDITORIAL_PALETTE.accent);

  // 6. Security: path traversal, SSRF, unsafe SVG, > 5MB
  const trav = resolveAllowedLocalLogoPath("../../etc/passwd", { workspaceRoot: TMP });
  assert.equal(trav.ok, false);
  assert.equal(trav.error, "forbidden_logo_path");

  assert.equal(isBlockedRemoteHost("http://127.0.0.1:8790/logo.png"), true);
  assert.equal(isBlockedRemoteHost("http://169.254.169.254/latest/meta-data/"), true);
  assert.equal(isBlockedRemoteHost("https://cdn.example.com/logo.png"), false);

  const wsRoot = path.join(TMP, "ws");
  fs.mkdirSync(path.join(wsRoot, "sites", "demo-sec-test", "assets"), { recursive: true });
  fs.mkdirSync(path.join(wsRoot, "templates", "barbearia-padrao"), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, "templates/barbearia-padrao/styles.css"), path.join(wsRoot, "templates/barbearia-padrao/styles.css"));
  fs.copyFileSync(path.join(REPO_ROOT, "templates/barbearia-padrao/script.js"), path.join(wsRoot, "templates/barbearia-padrao/script.js"));

  const unsafeSvgPath = path.join(wsRoot, "sites", "demo-sec-test", "assets", "evil.svg");
  fs.writeFileSync(unsafeSvgPath, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script></svg>');
  const unsafeRes = await loadValidatedLogoBuffer({ logoPath: unsafeSvgPath, workspaceRoot: wsRoot });
  assert.equal(unsafeRes.ok, false);
  assert.equal(unsafeRes.error, "unsafe_svg");

  const hugeRes = await loadValidatedLogoBuffer({
    logoUrl: "https://cdn.example.com/huge.png",
    fetchFn: async () => new Response(Buffer.alloc(MAX_LOGO_BYTES + 100), { status: 200 }),
  });
  assert.equal(hugeRes.ok, false);

  // 7. Integration: Maps blue photo must NEVER colorize Barbearia V3 when logo is absent; logo wins when present
  db = initDb(path.join(TMP, "test.db"));
  const brightBlueMapsPhoto = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 20, g: 120, b: 245 } },
  }).jpeg().toBuffer();

  const leadNoLogoWithBluePhoto = {
    id: "barber-no-logo",
    nome: "Barbearia Sem Logo",
    niche: "barbearia",
    subnicho: "Barbearia",
    photo_urls: JSON.stringify(["https://maps.example.com/blue-sky.jpg"]),
  };
  upsertLead(db, leadNoLogoWithBluePhoto);
  const resNoLogo = await buildBarbeariaDemoForLead({
    db,
    workspaceRoot: wsRoot,
    lead: leadNoLogoWithBluePhoto,
    fetchFn: async () => new Response(brightBlueMapsPhoto, { status: 200 }),
  });
  assert.equal(resNoLogo.ok, true);
  assert.equal(resNoLogo.palette.source, "neutral_fallback", "Maps photo must NOT influence Barbearia V3 palette");

  // 8. Integration: Logo present + manual override precedence
  const logoFile = path.join(wsRoot, "sites", "demo-com-logo", "assets", "logo-input.png");
  fs.mkdirSync(path.dirname(logoFile), { recursive: true });
  fs.writeFileSync(logoFile, voltzStyleLogo);

  const leadWithLogo = {
    id: "barber-com-logo",
    demo_folder: "demo-com-logo",
    nome: "Barbearia Com Logo",
    niche: "barbearia",
    subnicho: "Barbearia",
    logoPath: logoFile,
    photo_urls: JSON.stringify(["https://maps.example.com/blue-sky.jpg"]),
  };
  upsertLead(db, leadWithLogo);
  const resWithLogo = await buildBarbeariaDemoForLead({
    db,
    workspaceRoot: wsRoot,
    lead: leadWithLogo,
    fetchFn: async () => new Response(brightBlueMapsPhoto, { status: 200 }),
  });
  assert.equal(resWithLogo.ok, true);
  assert.equal(resWithLogo.palette.source, "logo_chromatic");
  const themeCss = fs.readFileSync(path.join(resWithLogo.dir, "brand-theme.css"), "utf8");
  assert.match(themeCss, /--b-brand-raw:/);
  assert.match(themeCss, /--b-accent-raw:/);
  assert.match(themeCss, /--b-accent-accessible:/);
  assert.match(themeCss, /--b-ink-on-accent:/);

  const leadManual = {
    id: "barber-manual",
    nome: "Barbearia Manual",
    niche: "barbearia",
    subnicho: "Barbearia",
    logoPath: logoFile,
    palette_mode: "manual",
    brand_accent: "#8B5CF6",
  };
  upsertLead(db, leadManual);
  const resManual = await buildBarbeariaDemoForLead({ db, workspaceRoot: wsRoot, lead: leadManual });
  assert.equal(resManual.palette.source, "manual_hex");

  console.log(JSON.stringify({
    samples: {
      darkLogo: { brandRaw: darkPal.brandRaw, accentRaw: darkPal.accentRaw, accentAccessible: darkPal.accentAccessible, surfaceDark: darkPal.surfaceDark, onAccent: darkPal.onAccent },
      lightLogo: { brandRaw: lightPal.brandRaw, accentRaw: lightPal.accentRaw, accentAccessible: lightPal.accentAccessible, surfaceDark: lightPal.surfaceDark, onAccent: lightPal.onAccent },
      voltzStyleLogo: { brandRaw: voltzPal.brandRaw, accentRaw: voltzPal.accentRaw, accentAccessible: voltzPal.accentAccessible, surfaceDark: voltzPal.surfaceDark, onAccent: voltzPal.onAccent },
      redLogo: { brandRaw: redPal.brandRaw, accentRaw: redPal.accentRaw, accentAccessible: redPal.accentAccessible, surfaceDark: redPal.surfaceDark, onAccent: redPal.onAccent },
      monoLogo: { brandRaw: monoPal.brandRaw, accentRaw: monoPal.accentRaw, accentAccessible: monoPal.accentAccessible, surfaceDark: monoPal.surfaceDark, onAccent: monoPal.onAccent },
      fallback: { brandRaw: badPal.brandRaw, accentRaw: badPal.accentRaw, accentAccessible: badPal.accentAccessible, surfaceDark: badPal.surfaceDark, onAccent: badPal.onAccent },
    },
  }, null, 2));
  console.log("ALL LOGO PALETTE TESTS PASSED");
} finally {
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

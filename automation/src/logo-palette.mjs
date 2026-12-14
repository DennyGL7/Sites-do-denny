import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { buildAccentPaletteFromHex, contrastRatio, pickAccessibleButtonText } from "./brand-assets.mjs";

export const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 MB
const REMOTE_TIMEOUT_MS = 5000;
const ALLOWED_FORMATS = new Set(["png", "jpeg", "webp", "svg"]);

export const NEUTRAL_EDITORIAL_PALETTE = {
  name: "Editorial Neutro",
  source: "neutral_fallback",
  isMonochrome: true,
  brandRaw: "#16171A",
  accentRaw: "#C8A46B",
  accent: "#C8A46B",
  accentAccessible: "#D4B37E",
  hover: "#DFC393",
  soft: "#9C7E4D",
  light: "#EFECE6",
  rgb: "200, 164, 107",
  accentInk: "#7A5D31",
  accentOnLight: "#7A5D31",
  onAccentOnLight: "#F4F1EA",
  onAccent: "#0A0A0B",
  surfaceDark: "#16171A",
  surfaceCard: "#1F2126",
  surfaceLight: "#EFECE6",
  surfaceStone: "#E2DDD4",
  inkDark: "#141518",
  inkLight: "#F4F1EA",
};

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function hexToRgb(hex) {
  const m = String(hex || "").trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const int = Number.parseInt(m[1], 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

function hslToRgb(h, s, l) {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hn < 60) [rn, gn, bn] = [c, x, 0];
  else if (hn < 120) [rn, gn, bn] = [x, c, 0];
  else if (hn < 180) [rn, gn, bn] = [0, c, x];
  else if (hn < 240) [rn, gn, bn] = [0, x, c];
  else if (hn < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

function colorDist(a, b) {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function isBlockedRemoteHost(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== "https:" && u.protocol !== "http:") return true;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return true;
    }
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
      return true;
    }
    const m172 = host.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function resolveAllowedLocalLogoPath(rawPath, { workspaceRoot, demoAssetsDir = "" } = {}) {
  const input = String(rawPath || "").trim();
  if (!input || /^https?:\/\//i.test(input) || /^data:/i.test(input)) return null;

  const baseRoots = [];
  if (workspaceRoot) {
    baseRoots.push(
      path.resolve(workspaceRoot, "sites"),
      path.resolve(workspaceRoot, "templates"),
      path.resolve(workspaceRoot, "prospects")
    );
  }
  if (demoAssetsDir) {
    baseRoots.push(path.resolve(demoAssetsDir));
  }

  const candidate = path.isAbsolute(input)
    ? path.resolve(input)
    : path.resolve(workspaceRoot || process.cwd(), input);

  const isAllowed = baseRoots.some((root) => {
    const rel = path.relative(root, candidate);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  });

  if (!isAllowed) {
    return { ok: false, error: "forbidden_logo_path" };
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    return { ok: false, error: "logo_not_found" };
  }
  return { ok: true, filePath: candidate };
}

function isSafeSvgBuffer(buf) {
  const head = buf.subarray(0, Math.min(buf.length, 65536)).toString("utf8");
  if (!/<svg[\s>]/i.test(head)) return false;
  if (/<script\b|on[a-z]+\s*=|javascript:|<foreignObject\b/i.test(head)) return false;
  return true;
}

export async function loadValidatedLogoBuffer({
  logoUrl = "",
  logoPath = "",
  workspaceRoot = "",
  demoAssetsDir = "",
  fetchFn = fetch,
  allowPrivateRemoteInTest = false,
} = {}) {
  if (logoPath) {
    const resolved = resolveAllowedLocalLogoPath(logoPath, { workspaceRoot, demoAssetsDir });
    if (!resolved || !resolved.ok) {
      return { ok: false, error: resolved?.error || "invalid_logo_path" };
    }
    const stat = fs.statSync(resolved.filePath);
    if (stat.size <= 0 || stat.size > MAX_LOGO_BYTES) {
      return { ok: false, error: "logo_size_invalid" };
    }
    const buf = fs.readFileSync(resolved.filePath);
    return validateRasterOrSvgBuffer(buf);
  }

  if (logoUrl && /^https?:\/\//i.test(logoUrl)) {
    if (!allowPrivateRemoteInTest && isBlockedRemoteHost(logoUrl)) {
      return { ok: false, error: "blocked_remote_host" };
    }
    try {
      const res = await fetchFn(logoUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, error: `remote_http_${res.status}` };
      const lenHdr = Number(res.headers?.get?.("content-length") || 0);
      if (lenHdr > MAX_LOGO_BYTES) return { ok: false, error: "logo_too_large" };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= 0 || buf.length > MAX_LOGO_BYTES) {
        return { ok: false, error: "logo_size_invalid" };
      }
      return validateRasterOrSvgBuffer(buf);
    } catch {
      return { ok: false, error: "remote_fetch_failed" };
    }
  }

  return { ok: false, error: "no_logo_source" };
}

async function validateRasterOrSvgBuffer(buf) {
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
      return { ok: false, error: "unsupported_logo_format" };
    }
    if (meta.format === "svg" && !isSafeSvgBuffer(buf)) {
      return { ok: false, error: "unsafe_svg" };
    }
    if (!meta.width || !meta.height || meta.width < 16 || meta.height < 16) {
      return { ok: false, error: "logo_dimensions_too_small" };
    }
    return { ok: true, buffer: buf, format: meta.format, width: meta.width, height: meta.height };
  } catch {
    return { ok: false, error: "corrupted_logo" };
  }
}

function detectUniformBorderBg(data, width, height) {
  const borderPixels = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x > 1 && x < width - 2 && y > 1 && y < height - 2) continue;
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 128) continue;
      borderPixels.push({ r: data[idx], g: data[idx + 1], b: data[idx + 2] });
    }
  }
  if (borderPixels.length < 8) return null;

  const first = borderPixels[0];
  let closeCount = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (const p of borderPixels) {
    if (colorDist(p, first) < 28) {
      closeCount += 1;
      rSum += p.r;
      gSum += p.g;
      bSum += p.b;
    }
  }
  if (closeCount / borderPixels.length >= 0.6) {
    return {
      r: Math.round(rSum / closeCount),
      g: Math.round(gSum / closeCount),
      b: Math.round(bSum / closeCount),
    };
  }
  return null;
}

/**
 * Extracts raw brand + accent colors strictly from a validated logo buffer,
 * ignores transparent and uniform border background pixels,
 * preserves monochrome identity when no chromatic hue exists,
 * and computes WCAG AA compliant accessible tokens.
 */
export async function extractPaletteFromLogoBuffer(buffer) {
  if (!buffer || buffer.length < 16) {
    return { ...NEUTRAL_EDITORIAL_PALETTE };
  }

  try {
    const { data, info } = await sharp(buffer)
      .ensureAlpha()
      .resize(64, 64, { fit: "inside" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const borderBg = detectUniformBorderBg(data, info.width, info.height);
    const hueBuckets = Array.from({ length: 36 }, () => ({ weight: 0, rSum: 0, gSum: 0, bSum: 0 }));
    const monoDark = { weight: 0, rSum: 0, gSum: 0, bSum: 0 };
    const monoLight = { weight: 0, rSum: 0, gSum: 0, bSum: 0 };
    let totalForegroundWeight = 0;
    let totalChromaticWeight = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const px = { r: data[i], g: data[i + 1], b: data[i + 2] };
      if (borderBg && colorDist(px, borderBg) < 28) continue;

      const { h, s, l } = rgbToHsl(px.r, px.g, px.b);
      totalForegroundWeight += 1;

      if (s >= 0.22 && l >= 0.08 && l <= 0.92) {
        const bIdx = Math.floor(h / 10) % 36;
        const w = 0.5 + s * 1.5;
        hueBuckets[bIdx].weight += w;
        hueBuckets[bIdx].rSum += px.r * w;
        hueBuckets[bIdx].gSum += px.g * w;
        hueBuckets[bIdx].bSum += px.b * w;
        totalChromaticWeight += 1;
      } else if (l < 0.45) {
        monoDark.weight += 1;
        monoDark.rSum += px.r;
        monoDark.gSum += px.g;
        monoDark.bSum += px.b;
      } else {
        monoLight.weight += 1;
        monoLight.rSum += px.r;
        monoLight.gSum += px.g;
        monoLight.bSum += px.b;
      }
    }

    if (totalForegroundWeight < 5) {
      return { ...NEUTRAL_EDITORIAL_PALETTE };
    }

    const chromaticRatio = totalChromaticWeight / totalForegroundWeight;
    let bestBucket = null;
    for (const b of hueBuckets) {
      if (b.weight > 0 && (!bestBucket || b.weight > bestBucket.weight)) {
        bestBucket = b;
      }
    }

    // Monochrome logo (black / white / greyscale): preserve monochrome identity, never invent vibrant hue
    if (!bestBucket || chromaticRatio < 0.05) {
      const hasDark = monoDark.weight > 0;
      const rawBrandRgb = hasDark
        ? {
            r: Math.round(monoDark.rSum / monoDark.weight),
            g: Math.round(monoDark.gSum / monoDark.weight),
            b: Math.round(monoDark.bSum / monoDark.weight),
          }
        : { r: 22, g: 23, b: 26 };
      const brandRaw = rgbToHex(rawBrandRgb.r, rawBrandRgb.g, rawBrandRgb.b);

      return {
        name: "Monocromática Editorial",
        source: "logo_monochrome",
        isMonochrome: true,
        brandRaw,
        accentRaw: "#E8E4DC",
        accent: "#E8E4DC",
        accentAccessible: "#F4F1EA",
        hover: "#FFFFFF",
        soft: "#B8B3A8",
        light: "#F4F1EA",
        rgb: "232, 228, 220",
        accentInk: "#141518",
        accentOnLight: "#141518",
        onAccentOnLight: "#F4F1EA",
        onAccent: "#141518",
        surfaceDark: "#141517",
        surfaceCard: "#1D1F23",
        surfaceLight: "#F2EFE9",
        surfaceStone: "#E4E0D8",
        inkDark: "#141518",
        inkLight: "#F4F1EA",
      };
    }

    const accentRawRgb = {
      r: Math.round(bestBucket.rSum / bestBucket.weight),
      g: Math.round(bestBucket.gSum / bestBucket.weight),
      b: Math.round(bestBucket.bSum / bestBucket.weight),
    };
    const accentRaw = rgbToHex(accentRawRgb.r, accentRawRgb.g, accentRawRgb.b);

    // Optional secondary/primary dark surface tint from darkest brand cluster or deep charcoal
    let brandRaw = accentRaw;
    let surfaceDarkRgb = { r: 22, g: 23, b: 26 };
    if (monoDark.weight >= 10) {
      const darkRgb = {
        r: Math.round(monoDark.rSum / monoDark.weight),
        g: Math.round(monoDark.gSum / monoDark.weight),
        b: Math.round(monoDark.bSum / monoDark.weight),
      };
      brandRaw = rgbToHex(darkRgb.r, darkRgb.g, darkRgb.b);
      if (contrastRatio(darkRgb, { r: 244, g: 241, b: 234 }) >= 9.0) {
        surfaceDarkRgb = darkRgb;
      }
    }

    const { h, s, l } = rgbToHsl(accentRawRgb.r, accentRawRgb.g, accentRawRgb.b);
    let accS = clamp(s, 0.35, 0.92);
    let accL = clamp(l, 0.44, 0.72);
    let accRgb = hslToRgb(h, accS, accL);

    // Guarantee WCAG AA >= 4.5:1 against dark surface
    while (contrastRatio(accRgb, surfaceDarkRgb) < 4.6 && accL < 0.9) {
      accL = Math.min(0.9, accL + 0.03);
      accRgb = hslToRgb(h, accS, accL);
    }

    const accentAccessible = rgbToHex(accRgb.r, accRgb.g, accRgb.b);
    const hoverRgb = hslToRgb(h, clamp(accS + 0.04, 0.35, 0.96), clamp(accL + 0.06, 0.5, 0.94));
    const softRgb = hslToRgb(h, clamp(accS - 0.08, 0.25, 0.85), clamp(accL - 0.14, 0.28, 0.62));
    const lightRgb = hslToRgb(h, clamp(accS, 0.3, 0.88), clamp(accL + 0.18, 0.78, 0.93));

    const whiteRgb = { r: 255, g: 255, b: 255 };
    let inkL = accL;
    let accentInkRgb = hslToRgb(h, accS, inkL);
    while (contrastRatio(accentInkRgb, whiteRgb) < 4.7 && inkL > 0.12) {
      inkL = Math.max(0.12, inkL - 0.03);
      accentInkRgb = hslToRgb(h, accS, inkL);
    }

    const onAccent = pickAccessibleButtonText(accRgb);

    const surfaceLightRgb = { r: 239, g: 236, b: 230 };
    let accentOnLightRgb = { ...accentRawRgb };
    let { h: lightH, s: lightS, l: lightL } = rgbToHsl(accentRawRgb.r, accentRawRgb.g, accentRawRgb.b);
    while (contrastRatio(accentOnLightRgb, surfaceLightRgb) < 4.5 && lightL > 0.1) {
      lightL = Math.max(0.1, lightL - 0.03);
      accentOnLightRgb = hslToRgb(lightH, lightS, lightL);
    }
    const accentOnLight =
      contrastRatio(accentRawRgb, surfaceLightRgb) >= 4.5
        ? accentRaw
        : rgbToHex(accentOnLightRgb.r, accentOnLightRgb.g, accentOnLightRgb.b);
    const onAccentOnLight = pickAccessibleButtonText(
      contrastRatio(accentRawRgb, surfaceLightRgb) >= 4.5 ? accentRawRgb : accentOnLightRgb
    );

    return {
      name: "Paleta da Logomarca",
      source: "logo_chromatic",
      isMonochrome: false,
      brandRaw,
      accentRaw,
      accent: accentAccessible,
      accentAccessible,
      accentOnLight,
      onAccentOnLight,
      hover: rgbToHex(hoverRgb.r, hoverRgb.g, hoverRgb.b),
      soft: rgbToHex(softRgb.r, softRgb.g, softRgb.b),
      light: rgbToHex(lightRgb.r, lightRgb.g, lightRgb.b),
      rgb: `${accRgb.r}, ${accRgb.g}, ${accRgb.b}`,
      accentInk: rgbToHex(accentInkRgb.r, accentInkRgb.g, accentInkRgb.b),
      onAccent,
      surfaceDark: rgbToHex(surfaceDarkRgb.r, surfaceDarkRgb.g, surfaceDarkRgb.b),
      surfaceCard: "#1F2126",
      surfaceLight: "#EFECE6",
      surfaceStone: "#E2DDD4",
      inkDark: "#141518",
      inkLight: "#F4F1EA",
    };
  } catch {
    return { ...NEUTRAL_EDITORIAL_PALETTE };
  }
}

export async function resolveBarbeariaLogoPalette({
  lead,
  workspaceRoot,
  demoAssetsDir,
  fetchFn = fetch,
  allowPrivateRemoteInTest = false,
} = {}) {
  // 1. Explicit manual palette override always wins
  if (lead?.palette && typeof lead.palette === "object" && lead.palette.accent) {
    const base = buildAccentPaletteFromHex(lead.palette.accent, lead.palette.name || "Paleta Manual", { theme: "dark" });
    return {
      palette: {
        ...NEUTRAL_EDITORIAL_PALETTE,
        ...base,
        ...lead.palette,
        source: "manual_palette",
        brandRaw: lead.palette.brandRaw || lead.palette.accent,
        accentRaw: lead.palette.accentRaw || lead.palette.accent,
        accentAccessible: base.accent,
      },
      logoBuffer: null,
      logoAssetFile: null,
    };
  }

  if (lead?.palette_mode === "manual" && lead?.brand_accent && /^#[0-9a-f]{6}$/i.test(lead.brand_accent)) {
    const base = buildAccentPaletteFromHex(lead.brand_accent, "Paleta Manual", { theme: "dark" });
    return {
      palette: {
        ...NEUTRAL_EDITORIAL_PALETTE,
        ...base,
        source: "manual_hex",
        brandRaw: lead.brand_accent.toUpperCase(),
        accentRaw: lead.brand_accent.toUpperCase(),
        accentAccessible: base.accent,
      },
      logoBuffer: null,
      logoAssetFile: null,
    };
  }

  // 2. Exclusive chromatic source: Logo (local path -> remote URL -> existing assets/brand-logo.*)
  const localCandidates = [
    lead?.logoPath,
    lead?.logo_path,
  ].filter(Boolean);

  if (demoAssetsDir && fs.existsSync(demoAssetsDir)) {
    for (const name of ["brand-logo.png", "brand-logo.jpg", "brand-logo.webp", "brand-logo.svg", "logo.png", "logo.jpg", "logo.webp", "logo.svg"]) {
      const p = path.join(demoAssetsDir, name);
      if (fs.existsSync(p)) localCandidates.push(p);
    }
  }

  let loadedLogo = null;
  for (const candidatePath of localCandidates) {
    const res = await loadValidatedLogoBuffer({
      logoPath: candidatePath,
      workspaceRoot,
      demoAssetsDir,
    });
    if (res.ok) {
      loadedLogo = res;
      break;
    }
  }

  const remoteLogoUrl = String(lead?.logoUrl || lead?.logo_url || "").trim();
  if (!loadedLogo && remoteLogoUrl) {
    const res = await loadValidatedLogoBuffer({
      logoUrl: remoteLogoUrl,
      fetchFn,
      allowPrivateRemoteInTest,
    });
    if (res.ok) {
      loadedLogo = res;
    }
  }

  if (loadedLogo?.buffer) {
    const palette = await extractPaletteFromLogoBuffer(loadedLogo.buffer);
    let logoAssetFile = null;
    if (demoAssetsDir) {
      fs.mkdirSync(demoAssetsDir, { recursive: true });
      const ext = loadedLogo.format === "jpeg" ? "jpg" : loadedLogo.format;
      const outName = `brand-logo.${ext}`;
      fs.writeFileSync(path.join(demoAssetsDir, outName), loadedLogo.buffer);
      logoAssetFile = `./assets/${outName}`;
    }
    return { palette, logoBuffer: loadedLogo.buffer, logoAssetFile };
  }

  // 3. Explicit brand_accent fallback only when no logo is available (never Maps photos!)
  if (lead?.brand_accent && /^#[0-9a-f]{6}$/i.test(lead.brand_accent)) {
    const base = buildAccentPaletteFromHex(lead.brand_accent, "Paleta Salva", { theme: "dark" });
    return {
      palette: {
        ...NEUTRAL_EDITORIAL_PALETTE,
        ...base,
        source: "explicit_hex_fallback",
        brandRaw: lead.brand_accent.toUpperCase(),
        accentRaw: lead.brand_accent.toUpperCase(),
        accentAccessible: base.accent,
      },
      logoBuffer: null,
      logoAssetFile: null,
    };
  }

  // 4. Deterministic neutral editorial fallback
  return {
    palette: { ...NEUTRAL_EDITORIAL_PALETTE },
    logoBuffer: null,
    logoAssetFile: null,
  };
}

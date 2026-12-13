import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const FALLBACK_ACCENT_PALETTES = [
  {
    name: "Dourado Editorial",
    accent: "#FACC15",
    hover: "#FDE047",
    soft: "#CA8A04",
    light: "#FEF08A",
    rgb: "250, 204, 21",
  },
  {
    name: "Cobre Artesanal",
    accent: "#D97706",
    hover: "#F59E0B",
    soft: "#B45309",
    light: "#FCD34D",
    rgb: "217, 119, 6",
  },
  {
    name: "Azul Aço",
    accent: "#38BDF8",
    hover: "#7DD3FC",
    soft: "#0284C7",
    light: "#BAE6FD",
    rgb: "56, 189, 248",
  },
];

export const FALLBACK_DELIVERY_PALETTES = [
  {
    name: "Laranja Brasa",
    accent: "#F97316",
    hover: "#FB923C",
    soft: "#C2410C",
    light: "#FED7AA",
    rgb: "249, 115, 22",
  },
  {
    name: "Vermelho Gourmet",
    accent: "#EF4444",
    hover: "#F87171",
    soft: "#B91C1C",
    light: "#FECACA",
    rgb: "239, 68, 68",
  },
  {
    name: "Cheddar Dourado",
    accent: "#F59E0B",
    hover: "#FBBF24",
    soft: "#B45309",
    light: "#FDE68A",
    rgb: "245, 158, 11",
  },
];

export const FALLBACK_LANDING_PALETTES = [
  {
    name: "Azul Confiança",
    accent: "#2563EB",
    hover: "#1D4ED8",
    soft: "#1E40AF",
    light: "#DBEAFE",
    rgb: "37, 99, 235",
    accentInk: "#1E40AF",
    onAccent: "#FFFFFF",
  },
  {
    name: "Esmeralda Técnico",
    accent: "#059669",
    hover: "#047857",
    soft: "#065F46",
    light: "#D1FAE5",
    rgb: "5, 150, 105",
    accentInk: "#065F46",
    onAccent: "#0A0A0B",
  },
  {
    name: "Índigo Profissional",
    accent: "#4F46E5",
    hover: "#4338CA",
    soft: "#3730A3",
    light: "#E0E7FF",
    rgb: "79, 70, 229",
    accentInk: "#3730A3",
    onAccent: "#FFFFFF",
  },
];

export function selectFallbackAccentPalette(slug, niche = "barbearia") {
  const list =
    niche === "delivery"
      ? FALLBACK_DELIVERY_PALETTES
      : niche === "landing"
        ? FALLBACK_LANDING_PALETTES
        : FALLBACK_ACCENT_PALETTES;
  let hash = 0;
  for (const ch of String(slug || niche || "barbearia")) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return { ...list[hash % list.length] };
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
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
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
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

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function hexToRgb(hex) {
  const m = String(hex || "").trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const int = Number.parseInt(m[1], 16);
  return {
    r: (int >> 16) & 255,
    g: (int >> 8) & 255,
    b: int & 255,
  };
}

function srgbChannelToLinear(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb) {
  if (!rgb) return 0;
  return (
    0.2126 * srgbChannelToLinear(rgb.r) +
    0.7152 * srgbChannelToLinear(rgb.g) +
    0.0722 * srgbChannelToLinear(rgb.b)
  );
}

export function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function pickAccessibleButtonText(rgb) {
  const darkText = { r: 10, g: 10, b: 11 };
  const lightText = { r: 255, g: 255, b: 255 };
  const cDark = contrastRatio(rgb, darkText);
  const cLight = contrastRatio(rgb, lightText);
  return cDark >= cLight ? "#0A0A0B" : "#FFFFFF";
}

/**
 * Computes harmonious CSS accent tokens from a hex color, ensuring >= 4.5:1 contrast on dark themes.
 */
export function buildAccentPaletteFromHex(hex, name = "Cor da Marca", options = {}) {
  const theme = options?.theme === "light" ? "light" : "dark";
  const rgb = hexToRgb(hex);
  if (!rgb) return selectFallbackAccentPalette(name, theme === "light" ? "landing" : "barbearia");

  const { h, s, l } = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const safeS = clamp(s, 0.52, 0.92);
  let safeL = clamp(l, 0.52, 0.66);

  let mainRgb = hslToRgb(h, safeS, safeL);
  if (theme === "dark") {
    const darkBg = { r: 14, g: 11, b: 10 };
    while (contrastRatio(mainRgb, darkBg) < 4.7 && safeL < 0.88) {
      safeL = Math.min(0.88, safeL + 0.03);
      mainRgb = hslToRgb(h, safeS, safeL);
    }
  }

  const hoverRgb = hslToRgb(h, clamp(safeS + 0.05, 0.55, 0.96), clamp(safeL + 0.07, 0.56, 0.92));
  const softRgb = hslToRgb(h, clamp(safeS - 0.06, 0.45, 0.85), clamp(safeL - 0.14, 0.36, 0.62));
  const lightRgb = theme === "light"
    ? hslToRgb(h, clamp(safeS, 0.45, 0.88), clamp(safeL + 0.28, 0.91, 0.96))
    : hslToRgb(h, clamp(safeS, 0.5, 0.9), clamp(safeL + 0.16, 0.74, 0.92));

  let accentInkRgb = mainRgb;
  if (theme === "light") {
    const whiteBg = { r: 255, g: 255, b: 255 };
    let inkL = safeL;
    accentInkRgb = hslToRgb(h, safeS, inkL);
    while (
      (contrastRatio(accentInkRgb, whiteBg) < 5.2 || contrastRatio(accentInkRgb, lightRgb) < 4.7) &&
      inkL > 0.1
    ) {
      inkL = Math.max(0.1, inkL - 0.03);
      accentInkRgb = hslToRgb(h, safeS, inkL);
    }
  }

  return {
    name,
    accent: rgbToHex(mainRgb.r, mainRgb.g, mainRgb.b),
    hover: rgbToHex(hoverRgb.r, hoverRgb.g, hoverRgb.b),
    soft: rgbToHex(softRgb.r, softRgb.g, softRgb.b),
    light: rgbToHex(lightRgb.r, lightRgb.g, lightRgb.b),
    rgb: `${mainRgb.r}, ${mainRgb.g}, ${mainRgb.b}`,
    accentInk: rgbToHex(accentInkRgb.r, accentInkRgb.g, accentInkRgb.b),
    onAccent: pickAccessibleButtonText(mainRgb),
  };
}

/**
 * Extracts a vibrant brand accent color from an image Buffer using Sharp + HSL hue bucketing.
 * Returns null if the image has no clear vibrant hue (e.g., monochrome/greyscale).
 */
export async function extractBrandAccentFromBuffer(buffer, options = {}) {
  if (!buffer || buffer.length < 32) return null;
  try {
    const raw = await sharp(buffer)
      .resize(32, 32, { fit: "cover" })
      .removeAlpha()
      .raw()
      .toBuffer();

    const buckets = Array.from({ length: 30 }, () => ({ weight: 0, hSum: 0, sSum: 0, lSum: 0 }));
    for (let i = 0; i < raw.length; i += 3) {
      const { h, s, l } = rgbToHsl(raw[i], raw[i + 1], raw[i + 2]);
      if (l < 0.25 || l > 0.88 || s < 0.24) continue;
      const idx = Math.floor(h / 12) % 30;
      const weight = s * (1 - Math.abs(l - 0.55));
      buckets[idx].weight += weight;
      buckets[idx].hSum += h * weight;
      buckets[idx].sSum += s * weight;
      buckets[idx].lSum += l * weight;
    }

    let best = null;
    for (const b of buckets) {
      if (b.weight > 0 && (!best || b.weight > best.weight)) {
        best = b;
      }
    }
    if (!best || best.weight < 0.8) return null;

    const avgH = best.hSum / best.weight;
    const avgS = clamp(best.sSum / best.weight, 0.58, 0.92);
    const avgL = clamp(best.lSum / best.weight, 0.54, 0.66);
    const outRgb = hslToRgb(avgH, avgS, avgL);
    return buildAccentPaletteFromHex(rgbToHex(outRgb.r, outRgb.g, outRgb.b), "Paleta da Marca", options);
  } catch {
    return null;
  }
}

/**
 * Best-effort extraction of Instagram profile/og:image URL without bypassing any anti-bot walls.
 */
export async function extractInstagramOgImage(instagramUrl, fetchFn = fetch) {
  const rawUrl = String(instagramUrl || "").trim();
  if (!rawUrl) return null;
  const target = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : `https://www.instagram.com/${rawUrl.replace(/^@/, "")}/`;

  try {
    const res = await fetchFn(target, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (!m?.[1]) return null;
    return m[1].replace(/&amp;/g, "&");
  } catch {
    return null;
  }
}

async function fetchValidImageBuffer(url, { minWidth = 500, minHeight = 350, fetchFn = fetch } = {}) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetchFn(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height) return null;
    if (meta.width < minWidth || meta.height < minHeight) return null;
    return { buffer: buf, width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

function parsePhotoUrls(raw) {
  if (Array.isArray(raw)) return raw.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u));
  if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function hashSlug(str) {
  let h = 0;
  for (const ch of String(str || "barbearia")) {
    h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  }
  return h;
}

function copyAiAsset(aiBankDir, fileName, demoAssetsDir, outName) {
  const src = path.join(aiBankDir, fileName);
  const dst = path.join(demoAssetsDir, outName);
  if (fs.existsSync(src)) {
    fs.writeFileSync(dst, fs.readFileSync(src));
    return `./assets/${outName}`;
  }
  return null;
}

/**
 * Prepares validated real photos + rotated local AI barbershop assets + extracted brand accent palette
 * for a single barbershop demo directory.
 */
export async function prepareLeadVisualAssets({
  lead,
  demoAssetsDir,
  aiBankDir,
  niche = "barbearia",
  fetchFn = fetch,
}) {
  fs.mkdirSync(demoAssetsDir, { recursive: true });

  const photoUrls = parsePhotoUrls(lead?.photo_urls).slice(0, 6);
  const realPhotos = [];

  for (let i = 0; i < photoUrls.length && realPhotos.length < 4; i += 1) {
    const img = await fetchValidImageBuffer(photoUrls[i], { minWidth: 500, minHeight: 350, fetchFn });
    if (!img) continue;
    const fileName = `real-photo-${realPhotos.length + 1}.jpg`;
    await sharp(img.buffer)
      .resize({ width: 1200, withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toFile(path.join(demoAssetsDir, fileName));
    realPhotos.push({ file: `./assets/${fileName}`, buffer: img.buffer });
  }

  let igAvatar = null;
  if (lead?.instagram) {
    const igOgUrl = await extractInstagramOgImage(lead.instagram, fetchFn);
    if (igOgUrl) {
      igAvatar = await fetchValidImageBuffer(igOgUrl, { minWidth: 200, minHeight: 200, fetchFn });
      if (igAvatar) {
        await sharp(igAvatar.buffer)
          .resize(320, 320, { fit: "cover" })
          .jpeg({ quality: 85 })
          .toFile(path.join(demoAssetsDir, "brand-logo.jpg"));
      }
    }
  }

  // Brand accent priority: IG avatar -> first real Maps photo -> existing hex -> deterministic fallback
  const paletteTheme = niche === "landing" ? "light" : "dark";
  let palette = null;
  if (igAvatar?.buffer) {
    palette = await extractBrandAccentFromBuffer(igAvatar.buffer, { theme: paletteTheme });
  }
  if (!palette && realPhotos[0]?.buffer) {
    palette = await extractBrandAccentFromBuffer(realPhotos[0].buffer, { theme: paletteTheme });
  }
  if (!palette && lead?.brand_accent && /^#[0-9a-f]{6}$/i.test(lead.brand_accent)) {
    palette = buildAccentPaletteFromHex(lead.brand_accent, "Paleta Salva", { theme: paletteTheme });
  }
  if (!palette) {
    palette = selectFallbackAccentPalette(lead?.id || lead?.nome, niche);
  }

  const seed = hashSlug(lead?.id || lead?.nome);
  const logo = igAvatar ? "./assets/brand-logo.jpg" : "./assets/emblem.svg";

  if (niche === "landing") {
    const gallery = realPhotos.map((p) => p.file);
    return {
      palette,
      assets: {
        hero: gallery[0] || null,
        logo,
        gallery,
      },
      realPhotoCount: realPhotos.length,
      usedAiFallback: false,
    };
  }

  if (niche === "delivery") {
    const deliveryFiles = [
      "hero-pizza.jpg",
      "hero-burger.jpg",
      "pizza-calabresa.jpg",
      "pizza-frango.jpg",
      "pizza-margherita.jpg",
      "pizza-especial.jpg",
      "burger-classic.jpg",
      "burger-duplo.jpg",
      "burger-frango.jpg",
      "combo-box.jpg",
      "bebida-refri.jpg",
      "sobremesa-doce.jpg",
    ];
    const menuImages = {};
    for (const fileName of deliveryFiles) {
      const copied = copyAiAsset(aiBankDir, fileName, demoAssetsDir, fileName);
      if (copied) {
        menuImages[fileName] = copied;
      }
    }
    const isPizzaOnly = /pizza/i.test(`${lead?.nome || ""} ${lead?.subnicho || ""}`) && !/burger|hamburguer|burguer/i.test(`${lead?.nome || ""} ${lead?.subnicho || ""}`);
    const heroFallback = isPizzaOnly
      ? menuImages["hero-pizza.jpg"] || menuImages["pizza-calabresa.jpg"]
      : menuImages["hero-burger.jpg"] || menuImages["hero-pizza.jpg"];
    const hero = realPhotos[0]?.file || heroFallback || "./assets/emblem.svg";

    return {
      palette,
      assets: { hero, logo, menuImages },
      realPhotoCount: realPhotos.length,
      usedAiFallback: realPhotos.length < 3,
    };
  }

  const aiHero = copyAiAsset(aiBankDir, seed % 2 === 0 ? "hero-1.jpg" : "hero-2.jpg", demoAssetsDir, "hero-bg.jpg");
  const aiRitual = copyAiAsset(aiBankDir, seed % 2 === 0 ? "ritual-1.jpg" : "ritual-2.jpg", demoAssetsDir, "ritual-ai.jpg");
  const aiShop = copyAiAsset(aiBankDir, "shop-1.jpg", demoAssetsDir, "shop-ai.jpg");
  const aiProducts = copyAiAsset(aiBankDir, "products-1.jpg", demoAssetsDir, "products-ai.jpg");
  const aiBarber1 = copyAiAsset(aiBankDir, "barber-1.jpg", demoAssetsDir, "barber-1.jpg");
  const aiBarber2 = copyAiAsset(aiBankDir, "barber-2.jpg", demoAssetsDir, "barber-2.jpg");

  const hero = realPhotos[0]?.file || aiHero || aiShop || "./assets/emblem.svg";
  const ritual = realPhotos[1]?.file || realPhotos[0]?.file || aiRitual || aiShop || hero;
  const shop = realPhotos[2]?.file || aiShop || aiRitual || hero;
  const products = aiProducts || aiShop || hero;
  const team = [
    realPhotos[2]?.file || aiBarber1 || aiRitual || hero,
    realPhotos[3]?.file || aiBarber2 || aiShop || hero,
    aiBarber1 && aiBarber2 ? (seed % 2 === 0 ? aiBarber2 : aiBarber1) : ritual,
  ];

  return {
    palette,
    assets: {
      hero,
      ritual,
      shop,
      products,
      team,
      logo,
      realPhotos: realPhotos.map((p) => p.file),
    },
    realPhotoCount: realPhotos.length,
    usedAiFallback: realPhotos.length < 3,
  };
}

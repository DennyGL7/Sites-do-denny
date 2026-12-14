/**
 * Deterministic 4-Direction Art Direction Engine for Barbearia V3.
 * Supports manual override (`lead.art_direction`) and multi-signal automatic selection.
 */

export const ART_DIRECTIONS = {
  heritage: {
    key: "heritage",
    label: "Editorial Clássico (Heritage)",
    fontPreset: "classic",
    description: "Composição editorial em papel quente, serifas clássicas, hero split com moldura e menu em carta.",
  },
  "street-dark": {
    key: "street-dark",
    label: "Urbano Contemporâneo (Street Dark)",
    fontPreset: "modern",
    description: "Estética cinematográfica escura de alto contraste, hero full-bleed e lookbook assimétrico.",
  },
  "grooming-minimal": {
    key: "grooming-minimal",
    label: "Minimalista de Conversão (Grooming Minimal)",
    fontPreset: "modern",
    description: "Superfície limpa e arejada, hero tipográfico objetivo, tabela escaneável de preços e fluxo direto.",
  },
  "industrial-craft": {
    key: "industrial-craft",
    label: "Autoral Industrial (Industrial Craft)",
    fontPreset: "editorial",
    description: "Arquitetura modular brutalista inspirada na Voltz, linhas estruturais explícitas e indexação técnica.",
  },
};

export const VALID_ART_DIRECTION_KEYS = Object.keys(ART_DIRECTIONS);

export function normalizeArtDirection(value) {
  const key = String(value || "").trim().toLowerCase();
  return VALID_ART_DIRECTION_KEYS.includes(key) ? key : null;
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: Math.round(h * 60), s, l };
}

/**
 * Selects one of the 4 structural Barbearia V3 art directions.
 * Respects `lead.art_direction` when valid; otherwise scores real brand, palette, logo & photo signals.
 */
export function selectBarbeariaArtDirection(leadOrOptions, maybeExtra = {}) {
  const isOptsObj =
    leadOrOptions &&
    typeof leadOrOptions === "object" &&
    ("lead" in leadOrOptions || "palette" in leadOrOptions || "approvedSlots" in leadOrOptions);
  const lead = isOptsObj ? leadOrOptions.lead || {} : leadOrOptions || {};
  const palette = isOptsObj ? leadOrOptions.palette : maybeExtra.palette;
  const logoVariants = isOptsObj ? leadOrOptions.logoVariants : maybeExtra.logoVariants;
  const approvedSlots = isOptsObj ? leadOrOptions.approvedSlots : maybeExtra.approvedSlots;
  const dossier = isOptsObj ? leadOrOptions.dossier : maybeExtra.dossier;

  const manualKey = normalizeArtDirection(lead?.art_direction);
  if (manualKey) {
    const def = ART_DIRECTIONS[manualKey];
    return {
      ...def,
      mode: "manual",
      criteria: [`manual_override:${manualKey}`],
      scores: null,
    };
  }

  const scores = {
    heritage: 0,
    "street-dark": 0,
    "grooming-minimal": 0,
    "industrial-craft": 0,
  };
  const criteria = [];

  // 1. Semantic positioning signals from name, subnicho and Instagram bio
  const semanticText = [
    lead?.nome,
    lead?.subnicho,
    lead?.motivo_selecao,
    dossier?.instagram?.bio,
  ]
    .filter(Boolean)
    .join(" ");

  if (/\b(cl[áa]ssic[ao]?|imperador|imperial|rei|nobre|senhor|bar[ãa]o|tradicional|vintage|monsieur|dom|don|heritage|cavalheiro)\b/i.test(semanticText)) {
    scores.heritage += 4;
    criteria.push("semantic:heritage_keywords");
  }
  if (/\b(voltz|garage|oficina|ferro|craft|ink|brutal|factory|metal|autoral|house)\b/i.test(semanticText)) {
    scores["industrial-craft"] += 4;
    criteria.push("semantic:industrial_keywords");
  }
  if (/\b(street|fade|urbana?|club|navalha|black|night|underground|freestyle)\b/i.test(semanticText)) {
    scores["street-dark"] += 4;
    criteria.push("semantic:street_dark_keywords");
  }
  if (/\b(grooming|concept|prime|minimal|studio|clean|atelier|assinatura|clube\s+meu|patr[ãa]o|express|barber\s*shop)\b/i.test(semanticText)) {
    scores["grooming-minimal"] += 4;
    criteria.push("semantic:grooming_minimal_keywords");
  }

  // 2. Extracted logo palette signals (luminance, saturation & hue family)
  const rawHex = palette?.accentRaw || palette?.brandRaw || "";
  const rgb = hexToRgb(rawHex);
  if (palette?.source === "logo_monochrome") {
    scores["grooming-minimal"] += 2;
    scores["industrial-craft"] += 2;
    criteria.push("palette:monochrome");
  } else if (rgb) {
    const hsl = rgbToHsl(rgb);
    if (hsl.s >= 0.55 && ((hsl.h >= 38 && hsl.h <= 75) || (hsl.h >= 175 && hsl.h <= 235))) {
      scores["industrial-craft"] += 3;
      scores["street-dark"] += 2;
      criteria.push(`palette:high_contrast_accent(${rawHex})`);
    } else if (hsl.h <= 45 || hsl.h >= 320) {
      scores.heritage += 3;
      criteria.push(`palette:warm_earthy_or_burgundy(${rawHex})`);
    } else if (hsl.s < 0.28) {
      scores["grooming-minimal"] += 3;
      criteria.push(`palette:restrained_neutral(${rawHex})`);
    } else {
      scores["street-dark"] += 2;
      criteria.push(`palette:saturated(${rawHex})`);
    }
  }

  // 3. Logo geometry & approved real photos orientation
  const logoFmt = logoVariants?.format || "fallback";
  if (logoFmt === "vertical" || logoFmt === "square") {
    scores.heritage += 1;
    scores["industrial-craft"] += 1;
    criteria.push(`logo_format:${logoFmt}`);
  } else if (logoFmt === "horizontal") {
    scores["grooming-minimal"] += 1;
    scores["street-dark"] += 1;
    criteria.push("logo_format:horizontal");
  }

  const realHero = approvedSlots?.hero?.photo;
  const realGalleryCount = approvedSlots?.gallery?.length || 0;
  const totalRealPhotos = (realHero ? 1 : 0) + realGalleryCount;

  if (realHero && realHero.width && realHero.height) {
    if (realHero.width <= realHero.height * 1.1) {
      scores.heritage += 2;
      criteria.push("hero_photo:portrait_or_square");
    } else {
      scores["street-dark"] += 2;
      criteria.push("hero_photo:wide_landscape");
    }
  } else if (totalRealPhotos === 0) {
    scores["grooming-minimal"] += 2;
    scores["industrial-craft"] += 1;
    criteria.push("photos:none_approved_typographic_priority");
  }

  const priorityOrder = ["heritage", "industrial-craft", "street-dark", "grooming-minimal"];
  let chosenKey = priorityOrder[0];
  let bestScore = -1;
  for (const key of priorityOrder) {
    if (scores[key] > bestScore) {
      bestScore = scores[key];
      chosenKey = key;
    }
  }

  const def = ART_DIRECTIONS[chosenKey];
  return {
    ...def,
    mode: "auto",
    criteria,
    scores,
  };
}

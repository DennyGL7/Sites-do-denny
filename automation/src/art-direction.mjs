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

/**
 * 4-Direction Art Direction & Color Palette Engine for Culinária (`comida`).
 * Keys: obsidian-amber, coastal-sand, forno-terracota, sumi-laca.
 */
export const FOOD_ART_DIRECTIONS = {
  "obsidian-amber": {
    key: "obsidian-amber",
    label: "Brasa & Âmbar (Hamburgueria Escura)",
    fontPreset: "condensed-sans",
    description: "Fundo escuro esfumaçado com destaque âmbar, hero full-bleed e cards modernos de alta conversão.",
    palette: {
      bg: "#0B0A08",
      surface: "#14120F",
      surface2: "#1C1915",
      ink: "#F7F1E3",
      muted: "#A9A092",
      accent: "#F59E0B",
      accentDark: "#D97706",
      support: "#22C55E",
      line: "rgba(247, 241, 227, 0.08)",
    },
  },
  "coastal-sand": {
    key: "coastal-sand",
    label: "Areia & Coral (Praia / Artesanal Claro)",
    fontPreset: "condensed-sans",
    description: "Clima leve e solar em areia quente, texto maré profunda, acento coral e cards limpos.",
    palette: {
      bg: "#F6EFE2",
      surface: "#FFFBF4",
      surface2: "#EFE6D5",
      ink: "#0E2A32",
      muted: "#435D65",
      accent: "#E4572E",
      accentDark: "#C7441F",
      support: "#1D7874",
      line: "rgba(14, 42, 50, 0.11)",
    },
  },
  "forno-terracota": {
    key: "forno-terracota",
    label: "Forno & Terracota (Pizzaria / Trattoria)",
    fontPreset: "editorial-serif",
    description: "Pergaminho italiano quente, serifa editorial, terracota forno a lenha e verde manjericão.",
    palette: {
      bg: "#FAF4E9",
      surface: "#FFFDF8",
      surface2: "#F2E9D9",
      ink: "#1D1613",
      muted: "#5A4E46",
      accent: "#B83B24",
      accentDark: "#962E1B",
      support: "#24543B",
      line: "rgba(29, 22, 19, 0.12)",
    },
  },
  "sumi-laca": {
    key: "sumi-laca",
    label: "Sumi & Laca (Japonês / Omakase)",
    fontPreset: "omakase-serif",
    description: "Minimalismo japonês contemporâneo em sumi fosco, papel arroz e selo vermelho laca.",
    palette: {
      bg: "#0E0F12",
      surface: "#15171B",
      surface2: "#1C1F25",
      ink: "#F4F0E8",
      muted: "#9CA0A8",
      accent: "#C9382B",
      accentDark: "#A62B20",
      support: "#E2B89B",
      line: "rgba(244, 240, 232, 0.12)",
    },
  },
};

export const VALID_FOOD_ART_DIRECTION_KEYS = Object.keys(FOOD_ART_DIRECTIONS);

export function normalizeFoodArtDirection(value) {
  const key = String(value || "").trim().toLowerCase();
  return VALID_FOOD_ART_DIRECTION_KEYS.includes(key) ? key : null;
}

export function selectFoodArtDirection(lead = {}) {
  const manualKey = normalizeFoodArtDirection(lead?.art_direction || lead?.subTheme);
  if (manualKey) {
    return { ...FOOD_ART_DIRECTIONS[manualKey], mode: "manual" };
  }
  const text = [lead?.nome, lead?.subnicho, lead?.motivo_selecao, lead?.slug]
    .filter(Boolean)
    .join(" ");

  if (/\b(sushi|temaki|temakeria|japon[eê]s|yakisoba|oriental|omakase|izakaya|inari|kurenai|nozomi|william|lyu)\b/i.test(text)) {
    return { ...FOOD_ART_DIRECTIONS["sumi-laca"], mode: "auto" };
  }
  if (/\b(pizza|pizzaria|forno|trattoria|massa|calzone|salvatore|oda)\b/i.test(text)) {
    return { ...FOOD_ART_DIRECTIONS["forno-terracota"], mode: "auto" };
  }
  if (/\b(praia|beach|surf|litoral|tropical|sol|leve|natural|poke|a[cç]a[ií]|caf[eé]|padaria|doceria|confeitaria)\b/i.test(text)) {
    return { ...FOOD_ART_DIRECTIONS["coastal-sand"], mode: "auto" };
  }
  return { ...FOOD_ART_DIRECTIONS["obsidian-amber"], mode: "auto" };
}

const FOOD_THEME_STYLES = {
  "obsidian-amber": {
    fonts: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    css: `
      :root {
        --bg: #0B0A08 !important;
        --paper: #0B0A08 !important;
        --paper-2: #14120F !important;
        --ticket: #14120F !important;
        --ink: #F7F1E3 !important;
        --ink-soft: #C9C0B2 !important;
        --muted: #9D9486 !important;
        --red: #F59E0B !important;
        --red-dark: #D97706 !important;
        --mustard: #F59E0B !important;
        --green: #22C55E !important;
        --line: rgba(247, 241, 227, 0.10) !important;
        --line-strong: rgba(245, 158, 11, 0.35) !important;
        --font-display: 'Barlow Condensed', Impact, sans-serif !important;
        --font-body: 'Plus Jakarta Sans', -apple-system, sans-serif !important;
      }
      html, body { background: #0B0A08 !important; color: #F7F1E3 !important; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .site-header { background: rgba(11, 10, 8, 0.90) !important; backdrop-filter: blur(14px); border-bottom: 1px solid rgba(247,241,227,0.09) !important; }
      .btn, a.btn, button.btn { text-decoration: none !important; border-radius: 12px !important; min-height: 44px; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .btn-red, .btn-primary { background: linear-gradient(135deg, #F59E0B 0%, #D97706 100%) !important; border-color: transparent !important; color: #0B0A08 !important; font-weight: 800 !important; box-shadow: 0 10px 24px -10px rgba(245, 158, 11, 0.55); }
      .btn-sm { min-height: 44px !important; padding: 10px 16px !important; font-size: 0.78rem !important; border-radius: 10px !important; }
      input, textarea, select { font-size: 16px !important; }
    `,
  },
  "coastal-sand": {
    fonts: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    css: `
      :root {
        --bg: #F6EFE2 !important;
        --paper: #F6EFE2 !important;
        --paper-2: #EFE6D5 !important;
        --ticket: #FFFBF4 !important;
        --ink: #0E2A32 !important;
        --ink-soft: #435D65 !important;
        --muted: #5F767D !important;
        --red: #E4572E !important;
        --red-dark: #C7441F !important;
        --mustard: #E4572E !important;
        --green: #1D7874 !important;
        --line: rgba(14, 42, 50, 0.11) !important;
        --line-strong: rgba(14, 42, 50, 0.24) !important;
        --font-display: 'Barlow Condensed', Impact, sans-serif !important;
        --font-body: 'Plus Jakarta Sans', -apple-system, sans-serif !important;
      }
      html, body { background: #F6EFE2 !important; color: #0E2A32 !important; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .site-header { background: rgba(246, 239, 226, 0.94) !important; backdrop-filter: blur(12px); border-bottom: 1px solid rgba(14, 42, 50, 0.11) !important; }
      .site-header button:not(.btn-red), .menu-toggle { color: #0E2A32 !important; border-color: rgba(14, 42, 50, 0.25) !important; }
      .site-header svg { stroke: #0E2A32 !important; }
      .brand-name, header h1, header h2 { color: #0E2A32 !important; }
      .btn, a.btn, button.btn { text-decoration: none !important; border-radius: 13px !important; min-height: 44px; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .btn-red, .btn-primary { background: #E4572E !important; border-color: #E4572E !important; color: #FFFBF4 !important; font-weight: 800 !important; box-shadow: 0 12px 24px -10px rgba(228, 87, 46, 0.50); }
      .btn-outline { border-color: rgba(14, 42, 50, 0.25) !important; color: #0E2A32 !important; background: #FFFBF4 !important; }
      .btn-sm { min-height: 44px !important; padding: 10px 16px !important; border-radius: 10px !important; }
      .brand-dot, h1 span { color: #E4572E !important; }
      input, textarea, select { font-size: 16px !important; }
    `,
  },
  "forno-terracota": {
    fonts: "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;0,800;1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    css: `
      :root {
        --bg: #FAF4E9 !important;
        --paper: #FAF4E9 !important;
        --paper-2: #F2E9D9 !important;
        --ticket: #FFFDF8 !important;
        --ink: #1D1613 !important;
        --ink-soft: #5A4E46 !important;
        --muted: #76675D !important;
        --red: #B83B24 !important;
        --red-dark: #962E1B !important;
        --mustard: #24543B !important;
        --green: #24543B !important;
        --line: rgba(29, 22, 19, 0.12) !important;
        --line-strong: rgba(29, 22, 19, 0.26) !important;
        --font-display: 'Playfair Display', Georgia, serif !important;
        --font-body: 'Plus Jakarta Sans', -apple-system, sans-serif !important;
      }
      html, body { background: #FAF4E9 !important; color: #1D1613 !important; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .site-header { background: #FAF4E9 !important; border-bottom: 1.5px solid #1D1613 !important; }
      .site-header .brand-name { font-family: 'Playfair Display', Georgia, serif !important; color: #1D1613 !important; }
      .btn, a.btn, button.btn { text-decoration: none !important; border-radius: 8px !important; min-height: 44px; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .btn-red, .btn-primary { background: #B83B24 !important; border-color: #B83B24 !important; color: #FFFDF8 !important; font-weight: 700 !important; }
      .btn-outline { border-color: rgba(250, 244, 233, 0.42) !important; color: #FAF4E9 !important; background: rgba(255, 255, 255, 0.06) !important; }
      .btn-sm { min-height: 44px !important; padding: 10px 16px !important; border-radius: 8px !important; }
      .brand-dot, h1 span { color: #B83B24 !important; }
      input, textarea, select { font-size: 16px !important; }
    `,
  },
  "sumi-laca": {
    fonts: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,600;0,700;1,500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
    css: `
      :root {
        --bg: #0E0F12 !important;
        --surface: #15171B !important;
        --surface-soft: #1C1F25 !important;
        --ink: #F4F0E8 !important;
        --ink-soft: #B5B0A6 !important;
        --muted: #8E929B !important;
        --vermilion: #C9382B !important;
        --vermilion-hover: #A62B20 !important;
        --green: #22C55E !important;
        --line: rgba(244, 240, 232, 0.12) !important;
        --line-strong: rgba(244, 240, 232, 0.24) !important;
        --font-display: 'Cormorant Garamond', Georgia, serif !important;
        --font-body: 'Plus Jakarta Sans', -apple-system, sans-serif !important;
      }
      html, body { background: #0E0F12 !important; color: #F4F0E8 !important; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .site-header, header { background: rgba(14, 15, 18, 0.94) !important; backdrop-filter: blur(12px); border-bottom: 1px solid rgba(244, 240, 232, 0.12) !important; }
      .site-header button, header button, .bag-btn, .cart-btn { background: #1C1F25 !important; color: #F4F0E8 !important; border: 1px solid rgba(201, 56, 43, 0.55) !important; }
      .site-header button span, header button span { color: #F4F0E8 !important; }
      h1, h2, h3 { font-family: 'Cormorant Garamond', Georgia, serif !important; color: #F4F0E8 !important; }
      .btn, a.btn, button.btn { text-decoration: none !important; border-radius: 4px !important; min-height: 44px; font-family: 'Plus Jakarta Sans', sans-serif !important; }
      .btn-primary, .btn-vermilion { background: #C9382B !important; border-color: #C9382B !important; color: #F4F0E8 !important; }
      input, textarea, select { font-size: 16px !important; background: #15171B !important; color: #F4F0E8 !important; border-color: rgba(244,240,232,0.16) !important; }
    `,
  },
};

/**
 * Injects the approved food theme CSS layer + Google Fonts + data-art-direction + JSON-LD fixes
 * WITHOUT altering any image src or menu item/price.
 */
export function injectFoodThemeLayer(rawHtml, lead = {}) {
  const htmlInput = String(rawHtml || "");
  if (!htmlInput || !htmlInput.includes("</head>")) return htmlInput;

  const chosen = selectFoodArtDirection({
    nome: lead?.nome,
    subnicho: lead?.subnicho || lead?.subcategoria,
    motivo_selecao: lead?.motivo_selecao,
    slug: lead?.slug,
    art_direction: lead?.appearance?.artDirection || lead?.art_direction,
    subTheme: lead?.subTheme,
  });
  const styleCfg = FOOD_THEME_STYLES[chosen.key] || FOOD_THEME_STYLES["obsidian-amber"];

  let html = htmlInput.replace(
    /\s*<!-- culinaria-cro-cardapio theme -->[\s\S]*?<!-- \/culinaria-cro-cardapio theme -->/g,
    ""
  );

  if (/data-art-direction="[^"]*"/.test(html)) {
    html = html.replace(/data-art-direction="[^"]*"/, `data-art-direction="${chosen.key}"`);
  } else {
    html = html.replace(/<html\b/, `<html data-art-direction="${chosen.key}"`);
  }

  const cepMatch = html.match(/\b(\d{5}-\d{3})\b/);
  if (cepMatch && html.includes('"postalCode": ""')) {
    html = html.replace('"postalCode": ""', `"postalCode": "${cepMatch[1]}"`);
  }
  html = html.replace(
    /"telephone": "\((\d{2})\)\s*(\d{4,5})-(\d{4})"/,
    '"telephone": "+55-$1-$2-$3"'
  );

  const block = `
  <!-- culinaria-cro-cardapio theme -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${styleCfg.fonts}" rel="stylesheet">
  <style id="culinaria-theme-v2">
${styleCfg.css}
  </style>
  <!-- /culinaria-cro-cardapio theme -->
`;
  return html.replace("</head>", `${block}</head>`);
}

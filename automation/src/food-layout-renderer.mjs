import { selectFoodArtDirection } from "./art-direction.mjs";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJsonScript(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function formatBrl(price) {
  const num = Number(price);
  if (!Number.isFinite(num) || num <= 0) return "";
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function extractPostalCode(endereco) {
  const m = String(endereco || "").match(/\b(\d{5}-\d{3})\b/);
  return m ? m[1] : "";
}

function normalizePhoneE164(phone, digits) {
  const cleanDigits = String(digits || phone || "").replace(/\D/g, "");
  if (!cleanDigits) return "";
  const withCountry = cleanDigits.startsWith("55") ? cleanDigits : `55${cleanDigits}`;
  return `+${withCountry}`;
}

function cleanDisplayBrand(nome) {
  const raw = String(nome || "Estabelecimento").trim();
  const short = raw.split(/\s+-\s+/)[0].trim();
  return short.length >= 3 ? short : raw;
}

const THEME_SPECS = {
  "obsidian-amber": {
    fonts: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    displayFont: "'Barlow Condensed', Impact, sans-serif",
    bg: "#0B0A08",
    surface: "#14120F",
    surface2: "#1D1A15",
    ink: "#F7F1E3",
    muted: "#A9A092",
    accent: "#F59E0B",
    accentHover: "#D97706",
    accentInk: "#0B0A08",
    support: "#22C55E",
    line: "rgba(247, 241, 227, 0.09)",
    lineAccent: "rgba(245, 158, 11, 0.28)",
    headerBg: "rgba(11, 10, 8, 0.88)",
    radius: "16px",
    btnRadius: "12px",
    imgRadius: "24px",
    isDark: true,
    schemaType: "FastFoodRestaurant",
    cuisine: "Hamburgueria Artesanal",
    headline: ["BRASA, SMASH", "E <em>ZERO TAXA.</em>"],
    lead: "Blend prensado na chapa, queijo derretido e pão tostado na hora. Monte seu pedido direto no WhatsApp.",
    ctaPrimary: "Montar pedido →",
    ctaSecondary: "Ver cardápio",
  },
  "coastal-sand": {
    fonts: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    displayFont: "'Barlow Condensed', Impact, sans-serif",
    bg: "#F6EFE2",
    surface: "#FFFBF4",
    surface2: "#EFE6D5",
    ink: "#0E2A32",
    muted: "#435D65",
    accent: "#E4572E",
    accentHover: "#C7441F",
    accentInk: "#FFFFFF",
    support: "#1D7874",
    line: "rgba(14, 42, 50, 0.11)",
    lineAccent: "rgba(228, 87, 46, 0.28)",
    headerBg: "rgba(246, 239, 226, 0.92)",
    radius: "18px",
    btnRadius: "13px",
    imgRadius: "24px",
    isDark: false,
    schemaType: "Restaurant",
    cuisine: "Hamburgueria Artesanal",
    headline: ["CLIMA LEVE.", "<em>SABOR</em> DE VERDADE."],
    lead: "Preparado na hora com ingredientes frescos e pedido direto pelo WhatsApp — sem taxa de aplicativo.",
    ctaPrimary: "Pedir agora →",
    ctaSecondary: "Ver cardápio",
  },
  "forno-terracota": {
    fonts: "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;0,800;1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    displayFont: "'Playfair Display', Georgia, serif",
    bg: "#FAF4E9",
    surface: "#FFFDF8",
    surface2: "#F2E9D9",
    ink: "#1D1613",
    muted: "#5A4E46",
    accent: "#B83B24",
    accentHover: "#962E1B",
    accentInk: "#FFFDF8",
    support: "#24543B",
    line: "rgba(29, 22, 19, 0.12)",
    lineAccent: "rgba(184, 59, 36, 0.28)",
    headerBg: "rgba(250, 244, 233, 0.94)",
    radius: "12px",
    btnRadius: "8px",
    imgRadius: "16px",
    isDark: false,
    schemaType: "Restaurant",
    cuisine: "Pizzaria Artesanal",
    headline: ["Massa leve,", "borda <em>alta</em> e forno."],
    lead: "Pizzas artesanais assadas na hora e entregues direto do forno pelo WhatsApp — sem taxa de aplicativo.",
    ctaPrimary: "Montar pizza →",
    ctaSecondary: "Ver sabores",
  },
  "sumi-laca": {
    fonts: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,600;0,700;1,500&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    displayFont: "'Cormorant Garamond', Georgia, serif",
    bg: "#0E0F12",
    surface: "#15171B",
    surface2: "#1C1F25",
    ink: "#F4F0E8",
    muted: "#9CA0A8",
    accent: "#C9382B",
    accentHover: "#A62B20",
    accentInk: "#F4F0E8",
    support: "#E2B89B",
    line: "rgba(244, 240, 232, 0.12)",
    lineAccent: "rgba(201, 56, 43, 0.35)",
    headerBg: "rgba(14, 15, 18, 0.92)",
    radius: "8px",
    btnRadius: "4px",
    imgRadius: "6px",
    isDark: true,
    schemaType: "Restaurant",
    cuisine: "Culinária Japonesa",
    headline: ["Corte preciso,", "salmão <em>fresco.</em>"],
    lead: "Combinados, uramakis e pratos montados na hora para retirada ou entrega direta pelo WhatsApp.",
    ctaPrimary: "Pedir agora",
    ctaSecondary: "Ver combinados",
  },
};

function sanitizeTitle(text) {
  return String(text || "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildJsonLd(leadPayload, spec, brandName) {
  const postalCode = extractPostalCode(leadPayload.endereco);
  const tel = normalizePhoneE164(leadPayload.whatsapp, leadPayload.whatsappDigits);
  const schema = {
    "@context": "https://schema.org",
    "@type": spec.schemaType,
    name: brandName,
    servesCuisine: leadPayload.subcategoria || spec.cuisine,
    priceRange: "$$",
    address: {
      "@type": "PostalAddress",
      streetAddress: leadPayload.endereco || `${leadPayload.bairro || ""}, ${leadPayload.cidade || ""}`.trim(),
      addressLocality: leadPayload.cidade || "",
      addressRegion: leadPayload.estado || "SP",
      ...(postalCode ? { postalCode } : {}),
      addressCountry: "BR",
    },
    ...(tel ? { telephone: tel } : {}),
  };
  return escapeJsonScript(schema);
}

/**
 * Extracts real embedded menu items and hero/logo from an existing generated HTML
 * as a safety fallback when `leadPayload.services` is empty.
 */
export function extractLeadDataFromExistingHtml(html) {
  const raw = String(html || "");
  if (!raw) return null;
  const m = raw.match(/<script[^>]*id="lead-data"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function mapTemplateIdToFoodArtDirection(templateId) {
  const id = String(templateId || "").trim().toLowerCase();
  if (id === "food-f2") return "forno-terracota";
  if (id === "food-f3") return "sumi-laca";
  return "";
}

function mapRadiusPreset(radiusKey, fallback) {
  const r = String(radiusKey || "").trim().toLowerCase();
  if (r === "sharp") return { radius: "4px", btnRadius: "4px", imgRadius: "6px" };
  if (r === "rounded") return { radius: "18px", btnRadius: "14px", imgRadius: "24px" };
  if (r === "pill") return { radius: "22px", btnRadius: "999px", imgRadius: "26px" };
  if (r === "soft") return { radius: "14px", btnRadius: "10px", imgRadius: "18px" };
  return fallback;
}

function isValidHexColor(hex) {
  return /^#[0-9a-f]{6}$/i.test(String(hex || "").trim());
}

/**
 * Renders the full responsive restaurant site HTML (Mobile 390×844 + Desktop 1440×900)
 * using the 4 approved visual directions (`obsidian-amber`, `coastal-sand`, `forno-terracota`, `sumi-laca`),
 * strictly preserving every original photo (`logoUrl`, `heroImageUrl`, every `service.imageUrl`)
 * and every real menu item/price.
 */
const FLAGSHIP_FOOD_TEMPLATE_IDS = new Set(["food-f4", "food-f5", "food-f6"]);

function extractSdTemplateMeta(html) {
  const m = String(html || "").match(/<meta[^>]+name=["']sd-template["'][^>]+content=["']([^"']+)["']/i);
  return m ? m[1].trim().toLowerCase() : "";
}

function applyFlagshipPreservation(html, templateId, appearanceOverride = {}) {
  let out = String(html || "");
  const metaTag = `<meta name="sd-template" content="${templateId}" />`;
  if (!/<meta[^>]+name=["']sd-template["']/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1>\n  ${metaTag}`);
  } else {
    out = out.replace(/<meta[^>]+name=["']sd-template["'][^>]*>/i, metaTag);
  }
  const accent = String(appearanceOverride?.brandAccent || "").trim();
  if (isValidHexColor(accent)) {
    const styleId = "sd-studio-accent-override";
    const block = `<style id="${styleId}">:root{--accent:${accent};--brand:${accent};--gold:${accent};}</style>`;
    if (out.includes(`id="${styleId}"`)) {
      out = out.replace(new RegExp(`<style id="${styleId}">[\\s\\S]*?</style>`), block);
    } else {
      out = out.replace(/<\/head>/i, `  ${block}\n</head>`);
    }
  }
  return out;
}

export function renderFoodLayoutHtml({
  leadPayload = {},
  existingHtml = "",
  rawHtml = "",
  templateId = "",
  isOfficial = false,
  artDirectionOverride = "",
  appearanceOverride = {},
}) {
  const requestedTplId = String(templateId || leadPayload.templateId || "").trim().toLowerCase();
  const existingTplId = extractSdTemplateMeta(existingHtml);

  // Protect flagship bespoke layouts (food-f4 / food-f5 / food-f6) on Save & Regenerate / Studio preview.
  if (FLAGSHIP_FOOD_TEMPLATE_IDS.has(requestedTplId)) {
    if (existingHtml && existingTplId === requestedTplId) {
      return applyFlagshipPreservation(existingHtml, requestedTplId, appearanceOverride);
    }
    if (rawHtml && extractSdTemplateMeta(rawHtml) === requestedTplId) {
      return applyFlagshipPreservation(rawHtml, requestedTplId, appearanceOverride);
    }
  } else if (!requestedTplId && FLAGSHIP_FOOD_TEMPLATE_IDS.has(existingTplId)) {
    return applyFlagshipPreservation(existingHtml, existingTplId, appearanceOverride);
  }

  const fallbackData = existingHtml ? extractLeadDataFromExistingHtml(existingHtml) : null;

  const servicesRaw =
    Array.isArray(leadPayload.services) && leadPayload.services.length > 0
      ? leadPayload.services
      : Array.isArray(fallbackData?.services)
        ? fallbackData.services
        : [];

  const visibleServices = servicesRaw
    .filter((s) => s && !s.hidden && String(s.name || "").trim())
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

  const nonDrinkHero = visibleServices.find((s) => {
    if (!s?.imageUrl) return false;
    const hay = `${s.categoryLabel || s.category || ""} ${s.name || ""}`.toLowerCase();
    return !/\b(entrada|batata|fritas|nugget|bebida|refri|refrigerante|coca|guarana|suco|agua|cerveja|sobremesa|adicional|molho)\b/.test(hay);
  });
  const heroImageUrl = String(
    leadPayload.heroImageUrl ||
      fallbackData?.heroImageUrl ||
      nonDrinkHero?.imageUrl ||
      visibleServices.find((s) => s.imageUrl)?.imageUrl ||
      ""
  ).trim();

  const logoUrl = String(leadPayload.logoUrl || fallbackData?.logoUrl || "").trim();

  const tplMappedDir = mapTemplateIdToFoodArtDirection(leadPayload.templateId);
  const chosen = selectFoodArtDirection({
    nome: leadPayload.nome || fallbackData?.nome,
    subnicho: leadPayload.subcategoria || leadPayload.categoria || fallbackData?.subcategoria,
    slug: leadPayload.id || fallbackData?.id,
    art_direction:
      artDirectionOverride ||
      leadPayload.appearance?.artDirection ||
      leadPayload.art_direction ||
      tplMappedDir,
    subTheme: leadPayload.subTheme,
  });

  const baseSpec = THEME_SPECS[chosen.key] || THEME_SPECS["obsidian-amber"];
  const effAppearance = { ...(fallbackData?.appearance || {}), ...(leadPayload.appearance || {}), ...(appearanceOverride || {}) };
  const radiusOverride = mapRadiusPreset(effAppearance.radius, {
    radius: baseSpec.radius,
    btnRadius: baseSpec.btnRadius,
    imgRadius: baseSpec.imgRadius,
  });
  const accentOverride = isValidHexColor(effAppearance.brandAccent) ? effAppearance.brandAccent.trim() : "";
  const spec = {
    ...baseSpec,
    ...radiusOverride,
    accent: accentOverride || baseSpec.accent,
    accentHover: accentOverride || baseSpec.accentHover,
  };

  const identity = { ...(fallbackData?.identity || {}), ...(leadPayload.identity || {}) };
  const brandName = String(identity.brandName || "").trim() || cleanDisplayBrand(leadPayload.nome || fallbackData?.nome);
  const customHeroTitle = String(identity.heroTitle || "").trim();
  const customHeroSubtitle = String(identity.heroSubtitle || "").trim();
  const customPrimaryCta = String(identity.primaryCtaText || "").trim();
  const customSecondaryCta = String(identity.secondaryCtaText || "").trim();
  const heroHeadingHtml = customHeroTitle ? escapeHtml(customHeroTitle) : `${spec.headline[0]}<br />${spec.headline[1]}`;
  const heroLeadText = customHeroSubtitle || spec.lead;
  const ctaPrimaryText = customPrimaryCta || spec.ctaPrimary;
  const ctaSecondaryText = customSecondaryCta || spec.ctaSecondary;
  const bairro = leadPayload.bairro || fallbackData?.bairro || "";
  const cidade = leadPayload.cidade || fallbackData?.cidade || "";
  const estado = leadPayload.estado || fallbackData?.estado || "SP";
  const endereco = leadPayload.endereco || fallbackData?.endereco || "";
  const whatsappDigits = String(leadPayload.whatsappDigits || fallbackData?.whatsappDigits || "").replace(/\D/g, "");
  const orderUrl = String(leadPayload.orderUrl || fallbackData?.orderUrl || "").trim();
  const hoursSummary = String(leadPayload.hoursSummary || fallbackData?.hoursSummary || "").trim();
  const instagram = String(leadPayload.instagram || fallbackData?.instagram || "").trim();

  const mergedPayload = {
    ...(fallbackData || {}),
    ...leadPayload,
    logoUrl,
    heroImageUrl,
    services: servicesRaw,
  };

  // Build unique categories preserving order
  const catMap = new Map();
  for (const item of visibleServices) {
    const label = sanitizeTitle(item.categoryLabel || item.category || "Cardápio") || "Cardápio";
    const key = String(item.category || label).toLowerCase().replace(/[^a-z0-9]+/g, "-") || "cardapio";
    if (!catMap.has(key)) catMap.set(key, { key, label, items: [] });
    catMap.get(key).items.push(item);
  }
  const categories = [...catMap.values()];
  const featuredItems = visibleServices.filter((s) => s.featured).slice(0, 6);
  const topSectionItems = featuredItems.length > 0 ? featuredItems : visibleServices.slice(0, 6);

  const clientItemsJson = escapeJsonScript(
    visibleServices.map((s) => ({
      id: String(s.id || s.name),
      name: String(s.name || ""),
      displayName: sanitizeTitle(s.name || ""),
      desc: String(s.description || s.desc || "").trim(),
      price: Number(s.price) || 0,
      priceText: s.priceText || formatBrl(s.price),
      img: String(s.imageUrl || s.img || "").trim(),
      catKey:
        String(s.category || s.categoryLabel || "cardapio")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-") || "cardapio",
      catLabel: sanitizeTitle(s.categoryLabel || s.category || "Cardápio") || "Cardápio",
      featured: Boolean(s.featured),
    }))
  );

  const locationLabel = [bairro, cidade].filter(Boolean).join(" · ");
  const heroKicker = locationLabel || `${cidade || "Atendimento local"} · Pedido direto`;
  const robots = isOfficial ? "index, follow" : "noindex, nofollow";

  const logoHtml = logoUrl
    ? `<img class="brand-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(brandName)}" />`
    : `<span class="brand-seal">${chosen.key === "sumi-laca" ? "印" : escapeHtml(brandName.slice(0, 2).toUpperCase())}</span>`;

  const heroMediaHtml = heroImageUrl
    ? `<div class="hero-media">
         <span class="hero-badge"><span class="live-dot"></span> Pedido direto · sem taxa</span>
         <img src="${escapeHtml(heroImageUrl)}" alt="${escapeHtml(brandName)}" fetchpriority="high" />
       </div>`
    : "";

  const featuredCardsHtml = topSectionItems
    .slice(0, 3)
    .map(
      (item) => `
      <article class="card" data-id="${escapeHtml(item.id || item.name)}" data-cat="${escapeHtml(
        String(item.category || item.categoryLabel || "cardapio")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-") || "cardapio"
      )}">
        <div class="card-body">
          <h3>${escapeHtml(sanitizeTitle(item.name))}</h3>
          ${item.description ? `<p>${escapeHtml(String(item.description).slice(0, 120))}</p>` : ""}
          <div class="card-foot">
            <strong class="price">${escapeHtml(item.priceText || formatBrl(item.price) || "Consulte")}</strong>
            <button type="button" class="btn-plus" data-add="${escapeHtml(item.id || item.name)}" aria-label="Adicionar ${escapeHtml(
              sanitizeTitle(item.name)
            )}">+</button>
          </div>
        </div>
        ${
          item.imageUrl
            ? `<div class="card-media"><img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(
                sanitizeTitle(item.name)
              )}" loading="lazy" /></div>`
            : ""
        }
      </article>`
    )
    .join("");

  const tabsHtml = [
    `<button type="button" class="tab active" data-tab="all">Destaques</button>`,
    ...categories.map(
      (c) => `<button type="button" class="tab" data-tab="${escapeHtml(c.key)}">${escapeHtml(c.label)}</button>`
    ),
  ].join("");

  const fullListHtml = categories
    .map(
      (c) => `
      <section class="cat-block" data-cat-block="${escapeHtml(c.key)}">
        <div class="sec-head">
          <h2>${escapeHtml(c.label)}</h2>
          <span>${c.items.length} ${c.items.length === 1 ? "item" : "itens"}</span>
        </div>
        <div class="menu-grid">
          ${c.items
            .map(
              (item) => `
            <article class="card" data-search="${escapeHtml(
              `${item.name} ${item.description || ""} ${c.label}`.toLowerCase()
            )}">
              <div class="card-body">
                <h3>${escapeHtml(sanitizeTitle(item.name))}</h3>
                ${item.description ? `<p>${escapeHtml(String(item.description))}</p>` : ""}
                <div class="card-foot">
                  <strong class="price">${escapeHtml(item.priceText || formatBrl(item.price) || "Consulte")}</strong>
                  <button type="button" class="btn-plus" data-add="${escapeHtml(item.id || item.name)}" aria-label="Adicionar ${escapeHtml(
                    sanitizeTitle(item.name)
                  )}">+</button>
                </div>
              </div>
              ${
                item.imageUrl
                  ? `<div class="card-media"><img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(
                      sanitizeTitle(item.name)
                    )}" loading="lazy" /></div>`
                  : ""
              }
            </article>`
            )
            .join("")}
        </div>
      </section>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="pt-BR" data-art-direction="${escapeHtml(chosen.key)}" data-food-v2="true">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="${robots}" />
  <title>${escapeHtml(brandName)}${cidade ? ` · ${escapeHtml(cidade)}` : ""}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="${spec.fonts}" rel="stylesheet" />
  <script type="application/ld+json">${buildJsonLd(mergedPayload, spec, brandName)}</script>
  <style>
    :root {
      --bg: ${spec.bg};
      --surface: ${spec.surface};
      --surface-2: ${spec.surface2};
      --ink: ${spec.ink};
      --muted: ${spec.muted};
      --accent: ${spec.accent};
      --accent-hover: ${spec.accentHover};
      --accent-ink: ${spec.accentInk};
      --support: ${spec.support};
      --line: ${spec.line};
      --line-accent: ${spec.lineAccent};
      --header-bg: ${spec.headerBg};
      --radius: ${spec.radius};
      --btn-radius: ${spec.btnRadius};
      --img-radius: ${spec.imgRadius};
      --font-display: ${spec.displayFont};
      --font-body: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { scroll-behavior: smooth; background: var(--bg); color: var(--ink); font-family: var(--font-body); -webkit-font-smoothing: antialiased; }
    body { background: var(--bg); color: var(--ink); overflow-x: hidden; padding-bottom: 84px; }
    a { color: inherit; text-decoration: none; }
    button, input, textarea, select { font-family: inherit; color: inherit; }
    button { cursor: pointer; }
    img { display: block; max-width: 100%; }

    .container { width: 100%; max-width: 1280px; margin: 0 auto; padding: 0 20px; }

    /* Header */
    .hdr {
      position: sticky; top: 0; z-index: 60;
      height: 68px; background: var(--header-bg);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--line);
    }
    .hdr-inner { height: 100%; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .brand-logo { width: 38px; height: 38px; border-radius: 999px; object-fit: cover; border: 1.5px solid var(--accent); flex-shrink: 0; }
    .brand-seal {
      width: 34px; height: 34px; border-radius: 6px; flex-shrink: 0;
      background: var(--accent); color: var(--accent-ink);
      font-family: var(--font-display); font-weight: 800; font-size: 16px;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .brand-name { font-family: var(--font-display); font-size: 22px; font-weight: 800; line-height: 1; letter-spacing: 0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .brand-sub { font-size: 10.5px; color: var(--support); font-weight: 700; margin-top: 2px; display: flex; align-items: center; gap: 5px; }
    .nav { display: none; align-items: center; gap: 28px; font-size: 13.5px; font-weight: 600; color: var(--muted); }
    .nav a:hover { color: var(--ink); }
    .cart-pill {
      height: 40px; padding: 0 15px; border-radius: 999px;
      background: var(--surface); border: 1px solid var(--line-accent);
      color: var(--ink); font-size: 12.5px; font-weight: 800;
      display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0;
    }
    .cart-pill b {
      min-width: 20px; height: 20px; padding: 0 5px; border-radius: 999px;
      background: var(--accent); color: var(--accent-ink); font-size: 11px; font-weight: 800;
      display: inline-flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums;
    }

    /* Hero */
    .hero { padding: 26px 0 34px; }
    .hero-grid { display: grid; grid-template-columns: 1fr; gap: 26px; align-items: center; }
    .hero-kicker {
      display: inline-flex; align-items: center; gap: 7px;
      font-size: 11px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase;
      color: var(--accent); margin-bottom: 12px;
    }
    .hero h1 {
      font-family: var(--font-display); font-size: clamp(44px, 11vw, 76px);
      font-weight: 800; line-height: 0.94; letter-spacing: -0.02em; margin-bottom: 14px;
    }
    .hero h1 em { font-style: ${spec.displayFont.includes("Playfair") || spec.displayFont.includes("Cormorant") ? "italic" : "normal"}; color: var(--accent); }
    .hero-lead { font-size: 15.5px; line-height: 1.55; color: var(--muted); max-width: 44ch; margin-bottom: 22px; }
    .hero-ctas { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 22px; }
    .btn-primary {
      height: 50px; padding: 0 26px; border-radius: var(--btn-radius); border: none;
      background: var(--accent); color: var(--accent-ink);
      font-size: 14px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center;
      transition: background 0.15s ease, transform 0.15s ease;
    }
    .btn-primary:hover { background: var(--accent-hover); transform: translateY(-1px); }
    .btn-ghost {
      height: 50px; padding: 0 22px; border-radius: var(--btn-radius);
      border: 1px solid var(--line-accent); background: transparent; color: var(--ink);
      font-size: 13.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center;
    }
    .meta-strip {
      display: flex; flex-wrap: wrap; gap: 20px 28px;
      padding-top: 16px; border-top: 1px solid var(--line);
      font-size: 12.5px; color: var(--muted);
    }
    .meta-strip strong { display: block; color: var(--ink); font-size: 13px; margin-bottom: 1px; }

    .hero-media {
      position: relative; border-radius: var(--img-radius); overflow: hidden;
      aspect-ratio: 16 / 11; border: 1px solid var(--line); background: var(--surface);
      box-shadow: 0 24px 54px -26px rgba(0, 0, 0, ${spec.isDark ? "0.75" : "0.28"});
    }
    .hero-media img { width: 100%; height: 100%; object-fit: cover; }
    .hero-badge {
      position: absolute; top: 14px; left: 14px; z-index: 2;
      display: inline-flex; align-items: center; gap: 7px;
      padding: 6px 12px; border-radius: 999px;
      background: ${spec.isDark ? "rgba(14,15,18,0.82)" : "rgba(255,253,248,0.94)"};
      border: 1px solid var(--line); color: var(--ink);
      font-size: 11px; font-weight: 800; backdrop-filter: blur(8px);
    }
    .live-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--support); box-shadow: 0 0 8px var(--support); }

    /* Controls */
    .controls {
      position: sticky; top: 68px; z-index: 40;
      background: var(--bg); padding: 14px 0 12px; border-bottom: 1px solid var(--line); margin-bottom: 24px;
    }
    .tabs { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; padding-bottom: 10px; }
    .tabs::-webkit-scrollbar { display: none; }
    .tab {
      flex: 0 0 auto; height: 38px; padding: 0 16px; border-radius: 999px;
      border: 1px solid var(--line); background: var(--surface); color: var(--muted);
      font-size: 12.5px; font-weight: 700; white-space: nowrap;
    }
    .tab.active { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
    .search {
      width: 100%; height: 46px; padding: 0 16px; border-radius: 12px;
      border: 1px solid var(--line); background: var(--surface); color: var(--ink); font-size: 16px;
    }
    .search::placeholder { color: var(--muted); font-size: 14px; }

    /* Sections & Menu Cards */
    .sec-head {
      display: flex; align-items: baseline; justify-content: space-between;
      margin: 28px 0 14px; padding-bottom: 8px; border-bottom: 1px solid var(--line);
    }
    .sec-head h2 { font-family: var(--font-display); font-size: 28px; font-weight: 800; line-height: 1; }
    .sec-head span { font-size: 12px; font-weight: 700; color: var(--muted); }
    .menu-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
    .card {
      display: flex; gap: 14px; align-items: center; justify-content: space-between;
      padding: 14px; border-radius: var(--radius);
      background: var(--surface); border: 1px solid var(--line);
    }
    .card-body { flex: 1; min-width: 0; }
    .card h3 { font-size: 15.5px; font-weight: 800; line-height: 1.25; margin-bottom: 4px; letter-spacing: -0.015em; }
    .card p { font-size: 12.5px; line-height: 1.42; color: var(--muted); margin-bottom: 10px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .card-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .price { font-size: 16px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .btn-plus {
      min-width: 44px; height: 44px; border-radius: var(--btn-radius);
      border: 1px solid var(--line-accent); background: var(--surface-2); color: var(--accent);
      font-size: 20px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center;
    }
    .btn-plus:hover { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
    .card-media { width: 96px; height: 96px; border-radius: 12px; overflow: hidden; flex-shrink: 0; background: var(--surface-2); }
    .card-media img { width: 100%; height: 100%; object-fit: cover; }

    /* Footer info */
    .footer-info {
      margin-top: 44px; padding: 26px 20px; border-radius: var(--radius);
      background: var(--surface); border: 1px solid var(--line);
      display: grid; grid-template-columns: 1fr; gap: 14px; font-size: 13.5px; color: var(--muted);
    }
    .footer-info strong { color: var(--ink); display: block; margin-bottom: 3px; }

    /* Mobile Dock */
    .dock {
      position: fixed; left: 12px; right: 12px; bottom: 12px; z-index: 70;
      height: 58px; padding: 0 10px 0 18px; border-radius: 16px;
      background: var(--surface); border: 1px solid var(--line-accent);
      box-shadow: 0 18px 40px -14px rgba(0,0,0,0.65);
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .dock-text { font-size: 12px; color: var(--muted); line-height: 1.25; }
    .dock-text strong { display: block; color: var(--ink); font-size: 13.5px; font-variant-numeric: tabular-nums; }
    .dock-btn {
      height: 42px; padding: 0 18px; border-radius: 11px; border: none;
      background: var(--accent); color: var(--accent-ink); font-size: 13px; font-weight: 800;
    }

    /* Cart Drawer */
    .drawer-bg { position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 90; display: none; justify-content: flex-end; }
    .drawer-bg.open { display: flex; }
    .drawer {
      width: 100%; max-width: 420px; height: 100%; background: var(--surface);
      border-left: 1px solid var(--line); display: flex; flex-direction: column; padding: 20px;
    }
    .drawer-head { display: flex; align-items: center; justify-content: space-between; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
    .drawer-head h3 { font-family: var(--font-display); font-size: 26px; font-weight: 800; }
    .drawer-close { width: 40px; height: 40px; border-radius: 999px; border: 1px solid var(--line); background: transparent; font-size: 20px; }
    .drawer-items { flex: 1; overflow-y: auto; padding: 14px 0; display: flex; flex-direction: column; gap: 10px; }
    .cart-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px; border-radius: 12px; background: var(--surface-2); border: 1px solid var(--line); }
    .cart-row-title { font-size: 13.5px; font-weight: 700; }
    .cart-row-price { font-size: 12.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
    .qty-ctrl { display: inline-flex; align-items: center; gap: 8px; }
    .qty-btn { width: 34px; height: 34px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); font-weight: 800; }
    .drawer-foot { padding-top: 14px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 10px; }
    .drawer-input { width: 100%; padding: 11px 12px; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); font-size: 16px; }
    .drawer-total { display: flex; justify-content: space-between; font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .btn-order-app {
      height: 50px; border-radius: 12px; border: none; background: var(--accent); color: var(--accent-ink);
      font-size: 14px; font-weight: 800; display: flex; align-items: center; justify-content: center;
      text-decoration: none;
    }
    .btn-order-app:hover { background: var(--accent-hover); }
    .btn-wa {
      height: 46px; border-radius: 12px; border: 1px solid rgba(31, 157, 85, 0.45); background: #1F9D55; color: #fff;
      font-size: 13.5px; font-weight: 800; display: flex; align-items: center; justify-content: center;
    }
    .copy-toast {
      font-size: 12px; font-weight: 700; color: var(--support); text-align: center; min-height: 16px;
    }

    @media (min-width: 900px) {
      .container { padding: 0 48px; }
      .nav { display: flex; }
      .hero { padding: 48px 0 44px; }
      .hero-grid { grid-template-columns: 1.02fr 1.08fr; gap: 52px; }
      .menu-grid { grid-template-columns: repeat(2, 1fr); gap: 16px; }
      .footer-info { grid-template-columns: repeat(3, 1fr); }
      .dock { display: none; }
      body { padding-bottom: 48px; }
    }
    @media (min-width: 1200px) {
      .menu-grid { grid-template-columns: repeat(3, 1fr); }
    }
  </style>
</head>
<body>
  <header class="hdr">
    <div class="container hdr-inner">
      <a class="brand" href="#topo">
        ${logoHtml}
        <div>
          <div class="brand-name">${escapeHtml(brandName)}</div>
          <div class="brand-sub"><span class="live-dot"></span> ${escapeHtml(locationLabel || "Aberto para pedidos")}</div>
        </div>
      </a>
      <nav class="nav">
        <a href="#destaques">Destaques</a>
        <a href="#cardapio">Cardápio</a>
        <a href="#info">Horários e local</a>
        ${orderUrl ? `<a href="${escapeHtml(orderUrl)}" target="_blank" rel="noopener noreferrer">Cardápio externo</a>` : ""}
      </nav>
      <button type="button" class="cart-pill" id="open-cart">Comanda <b id="cart-count">0</b></button>
    </div>
  </header>

  <main id="topo" class="container">
    <section class="hero">
      <div class="hero-grid">
        <div>
          <div class="hero-kicker">${escapeHtml(heroKicker)}</div>
          <h1>${heroHeadingHtml}</h1>
          <p class="hero-lead">${escapeHtml(heroLeadText)}</p>
          <div class="hero-ctas">
            <a class="btn-primary" href="#cardapio">${escapeHtml(ctaPrimaryText)}</a>
            <a class="btn-ghost" href="#destaques">${escapeHtml(ctaSecondaryText)}</a>
          </div>
          <div class="meta-strip">
            <div><strong>WhatsApp direto</strong>Sem taxa de app</div>
            ${hoursSummary ? `<div><strong>Horários</strong>${escapeHtml(hoursSummary.slice(0, 42))}</div>` : `<div><strong>Retirada</strong>ou entrega rápida</div>`}
            ${cidade ? `<div><strong>Localização</strong>${escapeHtml(locationLabel || cidade)}</div>` : ""}
          </div>
        </div>
        ${heroMediaHtml}
      </div>
    </section>

    <div class="controls">
      <div class="tabs" id="tabs">${tabsHtml}</div>
      <input id="search" class="search" type="search" placeholder="Buscar no cardápio..." />
    </div>

    <section id="destaques">
      <div class="sec-head">
        <h2>Mais pedidos</h2>
        <span>Sem taxa de aplicativo</span>
      </div>
      <div class="menu-grid">${featuredCardsHtml}</div>
    </section>

    <div id="cardapio">${fullListHtml}</div>

    <section id="info" class="footer-info">
      <div><strong>Endereço</strong>${escapeHtml(endereco || `${bairro} - ${cidade}/${estado}`)}</div>
      <div><strong>WhatsApp</strong>${escapeHtml(leadPayload.whatsapp || fallbackData?.whatsapp || "Atendimento direto")}</div>
      <div><strong>Instagram</strong>${escapeHtml(instagram || brandName)}</div>
    </section>
  </main>

  <div class="dock" id="dock">
    <div class="dock-text"><strong id="dock-total">0 itens · R$ 0,00</strong>Toque para finalizar no WhatsApp</div>
    <button type="button" class="dock-btn" id="dock-open">Ver comanda</button>
  </div>

  <div class="drawer-bg" id="drawer-bg">
    <div class="drawer">
      <div class="drawer-head">
        <h3>Sua comanda</h3>
        <button type="button" class="drawer-close" id="close-cart" aria-label="Fechar">×</button>
      </div>
      <div class="drawer-items" id="cart-items"></div>
      <div class="drawer-foot">
        <select id="delivery-mode" class="drawer-input">
          <option value="Entrega">Entrega</option>
          <option value="Retirada no local">Retirada no local</option>
        </select>
        <input id="order-notes" class="drawer-input" type="text" placeholder="Observação (ex.: sem cebola, troco)" />
        <div class="drawer-total"><span>Total</span><span id="cart-total">R$ 0,00</span></div>
        <div class="copy-toast" id="copy-toast"></div>
        ${
          orderUrl
            ? `<button type="button" class="btn-order-app" id="send-app">Copiar comanda e abrir cardápio oficial →</button>`
            : `<button type="button" class="btn-wa" id="send-wa">Enviar pedido no WhatsApp →</button>`
        }
      </div>
    </div>
  </div>

  <script id="lead-data" type="application/json">${escapeJsonScript(mergedPayload)}</script>
  <script>
    (function () {
      const ITEMS = ${clientItemsJson};
      const WA = ${JSON.stringify(whatsappDigits)};
      const ORDER_URL = ${JSON.stringify(orderUrl)};
      const BRAND = ${JSON.stringify(brandName)};
      const cart = new Map();

      const fmt = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const byId = (id) => ITEMS.find((i) => i.id === id);

      function renderCart() {
        let count = 0, total = 0;
        const listEl = document.getElementById('cart-items');
        listEl.innerHTML = '';
        if (cart.size === 0) {
          listEl.innerHTML = '<p style="color:var(--muted);font-size:14px;">Sua comanda está vazia. Toque em + para adicionar itens.</p>';
        } else {
          for (const [id, qty] of cart.entries()) {
            const item = byId(id);
            if (!item) continue;
            count += qty;
            total += item.price * qty;
            const row = document.createElement('div');
            row.className = 'cart-row';
            row.innerHTML = '<div><div class="cart-row-title">' + item.displayName + '</div><div class="cart-row-price">' + fmt(item.price * qty) + '</div></div>' +
              '<div class="qty-ctrl"><button type="button" class="qty-btn" data-dec="' + id + '">−</button><span>' + qty + '</span><button type="button" class="qty-btn" data-inc="' + id + '">+</button></div>';
            listEl.appendChild(row);
          }
        }
        document.getElementById('cart-count').textContent = String(count);
        document.getElementById('cart-total').textContent = fmt(total);
        document.getElementById('dock-total').textContent = count + (count === 1 ? ' item · ' : ' itens · ') + fmt(total);
      }

      document.addEventListener('click', (e) => {
        const add = e.target.closest('[data-add]');
        if (add) {
          const id = add.getAttribute('data-add');
          cart.set(id, (cart.get(id) || 0) + 1);
          renderCart();
          return;
        }
        const inc = e.target.closest('[data-inc]');
        if (inc) {
          const id = inc.getAttribute('data-inc');
          cart.set(id, (cart.get(id) || 0) + 1);
          renderCart();
          return;
        }
        const dec = e.target.closest('[data-dec]');
        if (dec) {
          const id = dec.getAttribute('data-dec');
          const next = (cart.get(id) || 0) - 1;
          if (next <= 0) cart.delete(id); else cart.set(id, next);
          renderCart();
          return;
        }
        const tab = e.target.closest('.tab');
        if (tab) {
          document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
          tab.classList.add('active');
          const key = tab.getAttribute('data-tab');
          document.querySelectorAll('.cat-block').forEach((sec) => {
            sec.style.display = (key === 'all' || sec.getAttribute('data-cat-block') === key) ? '' : 'none';
          });
          document.getElementById('destaques').style.display = key === 'all' ? '' : 'none';
        }
      });

      document.getElementById('search').addEventListener('input', (e) => {
        const q = String(e.target.value || '').trim().toLowerCase();
        document.querySelectorAll('#cardapio .card').forEach((c) => {
          const hay = c.getAttribute('data-search') || '';
          c.style.display = (!q || hay.includes(q)) ? '' : 'none';
        });
      });

      const bg = document.getElementById('drawer-bg');
      const openCart = () => bg.classList.add('open');
      document.getElementById('open-cart').addEventListener('click', openCart);
      document.getElementById('dock-open').addEventListener('click', openCart);
      document.getElementById('close-cart').addEventListener('click', () => bg.classList.remove('open'));
      bg.addEventListener('click', (e) => { if (e.target === bg) bg.classList.remove('open'); });

      function buildOrderSummary() {
        const lines = ['Olá, ' + BRAND + '! Gostaria de fazer meu pedido:'];
        let total = 0;
        for (const [id, qty] of cart.entries()) {
          const item = byId(id);
          if (!item) continue;
          total += item.price * qty;
          lines.push(qty + 'x ' + item.displayName + (item.price ? ' — ' + fmt(item.price * qty) : ''));
        }
        const mode = document.getElementById('delivery-mode').value;
        const notes = document.getElementById('order-notes').value.trim();
        lines.push('Modalidade: ' + mode);
        if (total > 0) lines.push('Total: ' + fmt(total));
        if (notes) lines.push('Observação: ' + notes);
        return lines.join('\\n');
      }

      const sendAppBtn = document.getElementById('send-app');
      if (sendAppBtn && ORDER_URL) {
        sendAppBtn.addEventListener('click', () => {
          const summary = buildOrderSummary();
          const toast = document.getElementById('copy-toast');
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(summary).catch(() => {});
          }
          if (toast) toast.textContent = 'Comanda copiada! Finalize no cardápio oficial.';
          window.open(ORDER_URL, '_blank', 'noopener,noreferrer');
        });
      }

      const sendWaBtn = document.getElementById('send-wa');
      if (sendWaBtn) {
        sendWaBtn.addEventListener('click', () => {
          if (!WA) { alert('WhatsApp não configurado para este estabelecimento.'); return; }
          const url = 'https://wa.me/' + WA + '?text=' + encodeURIComponent(buildOrderSummary());
          window.open(url, '_blank', 'noopener,noreferrer');
        });
      }

      renderCart();
    })();
  </script>
</body>
</html>`;
}

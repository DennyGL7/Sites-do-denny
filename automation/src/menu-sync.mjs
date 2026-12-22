import { createHash } from "node:crypto";

/**
 * Sincronizador de cardápios digitais para o nicho `food`.
 * Suporta:
 *  - Goomer (*.goomer.app) — via API pública oficial (rápido, 100% dos itens, fotos em alta, logo, horários e entrega)
 *  - InstaDelivery (*.instadelivery.com.br) — via API pública oficial (rápido, 100% dos itens, fotos em alta, logo, horários e entrega)
 *  - Brendi (pedido.brendi.com.br / *.brendi.com.br) — via SSR JSON-LD oficial (rápido, itens, fotos, logo, endereço e horários)
 *  - Anota AI (pedido.anota.ai/*) — via interceptação de JSON de rede + fallback DOM
 *  - Cardápio Web (app.cardapioweb.com/* ou *.cardapioweb.com) — via interceptação de JSON de rede + fallback DOM
 *  - OlaClick (*.olaclick.com / pedir.to/*) — via interceptação de JSON de rede + fallback DOM
 *  - Yooga (delivery.yooga.app/*) — via API pública oficial (rápido, itens, fotos em alta, logo e endereço)
 *  - Saipos (*.saipos.com), Menudino (*.menudino.com), Neemo (*.neemo.com.br) e iFood público — via Playwright + DOM
 */

const PLATFORM_LABELS = {
  goomer: "Goomer",
  instadelivery: "InstaDelivery",
  brendi: "Brendi",
  yooga: "Yooga",
  "anota-ai": "Anota AI",
  "cardapio-web": "Cardápio Web",
  olaclick: "OlaClick",
  saipos: "Saipos",
  menudino: "Menudino",
  neemo: "Neemo",
  ifood: "iFood",
};

export function detectFoodMenuPlatform(rawUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase();

  if (host === "goomer.app" || host.endsWith(".goomer.app")) {
    return { platform: "goomer", label: PLATFORM_LABELS.goomer, url: u.toString() };
  }
  if (host === "instadelivery.com.br" || host.endsWith(".instadelivery.com.br")) {
    return { platform: "instadelivery", label: PLATFORM_LABELS.instadelivery, url: u.toString() };
  }
  if (host === "brendi.com.br" || host.endsWith(".brendi.com.br")) {
    return { platform: "brendi", label: PLATFORM_LABELS.brendi, url: u.toString() };
  }
  if (host === "pedido.anota.ai" || host.endsWith(".anota.ai") || host === "anota.ai") {
    return { platform: "anota-ai", label: PLATFORM_LABELS["anota-ai"], url: u.toString() };
  }
  if (host === "app.cardapioweb.com" || host.endsWith(".cardapioweb.com") || host === "cardapioweb.com") {
    return { platform: "cardapio-web", label: PLATFORM_LABELS["cardapio-web"], url: u.toString() };
  }
  if (host.endsWith(".olaclick.com") || host === "olaclick.com" || host === "pedir.to" || host.endsWith(".pedir.to")) {
    return { platform: "olaclick", label: PLATFORM_LABELS.olaclick, url: u.toString() };
  }
  if (host === "delivery.yooga.app" || host.endsWith(".yooga.app") || host === "yooga.app" || host.endsWith(".yooga.com.br")) {
    return { platform: "yooga", label: PLATFORM_LABELS.yooga, url: u.toString() };
  }
  if (host === "saipos.com" || host.endsWith(".saipos.com")) {
    return { platform: "saipos", label: PLATFORM_LABELS.saipos, url: u.toString() };
  }
  if (host === "menudino.com" || host.endsWith(".menudino.com")) {
    return { platform: "menudino", label: PLATFORM_LABELS.menudino, url: u.toString() };
  }
  if (host === "neemo.com.br" || host.endsWith(".neemo.com.br")) {
    return { platform: "neemo", label: PLATFORM_LABELS.neemo, url: u.toString() };
  }
  if (host === "ifood.com.br" || host.endsWith(".ifood.com.br")) {
    return { platform: "ifood", label: PLATFORM_LABELS.ifood, url: u.toString() };
  }
  return null;
}

export function validateFoodMenuUrl(rawUrl = "", { allowPrivateRemoteInTest = false } = {}) {
  const detected = detectFoodMenuPlatform(rawUrl);
  if (!detected) {
    return {
      ok: false,
      error: "unsupported_menu_platform",
      message: "URL não reconhecida. Informe um link público do Goomer, InstaDelivery, Brendi, Yooga, Anota AI, Cardápio Web, OlaClick, Saipos, Menudino, Neemo ou iFood.",
    };
  }
  if (!allowPrivateRemoteInTest) {
    const u = new URL(detected.url);
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h === "127.0.0.1" || h.startsWith("10.") || h.startsWith("192.168.")) {
      return {
        ok: false,
        error: "invalid_menu_host",
        message: "URL local/privada não é permitida.",
      };
    }
  }
  return { ok: true, ...detected };
}

function parsePriceBRL(text = "") {
  const s = String(text || "").replace(/\s+/g, " ");
  const m = s.match(/R\$\s*(\d{1,4}(?:\.\d{3})*(?:,\d{2})|\d{1,4}(?:\.\d{2})?)/i);
  if (!m) return { price: 0, priceText: "" };
  const raw = m[1];
  const num = Number(raw.replace(/\./g, "").replace(",", "."));
  const price = Number.isFinite(num) && num > 0 ? num : 0;
  const priceText = price > 0 ? `R$ ${price.toFixed(2).replace(".", ",")}` : `R$ ${raw}`;
  return { price, priceText };
}

function slugCategory(cat = "") {
  return String(cat || "cardapio")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "cardapio";
}

function makeItemId(platform, name, idx) {
  const hash = createHash("sha1").update(`${platform}:${name}:${idx}`).digest("hex").slice(0, 8);
  return `menu-${hash}`;
}

function normalizeExtractedItems(rawItems = [], platform = "food-menu") {
  const seen = new Set();
  const categoriesSet = new Set();
  const items = [];
  const featuredRe = /(mais\s*pedid|destaqu|combo|favorit|queridinh|promo|top\s*\d|especial\s+da\s+casa)/i;

  for (let i = 0; i < rawItems.length && items.length < 500; i++) {
    const it = rawItems[i] || {};
    const name = String(it.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name || name.length < 2) continue;

    const categoryLabel = String(it.category || "Cardápio").replace(/\s+/g, " ").trim().slice(0, 60) || "Cardápio";
    const dedupeKey = `${slugCategory(categoryLabel)}::${name.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    categoriesSet.add(categoryLabel);

    const parsed = Number(it.price) > 0
      ? { price: Number(it.price), priceText: `R$ ${Number(it.price).toFixed(2).replace(".", ",")}` }
      : parsePriceBRL(it.priceText || it.rawPrice || "");

    const description = String(it.description || "").replace(/\s+/g, " ").trim().slice(0, 260);
    const imageUrl = /^https?:\/\//i.test(String(it.imageUrl || "").trim()) ? String(it.imageUrl).trim() : "";
    const isFeatured = Boolean(it.featured) || featuredRe.test(categoryLabel) || featuredRe.test(name);

    items.push({
      id: makeItemId(platform, name, items.length),
      name,
      description,
      category: slugCategory(categoryLabel),
      categoryLabel,
      price: parsed.price,
      priceText: parsed.priceText,
      duration: 0,
      imageUrl,
      bookingUrl: "",
      featured: isFeatured,
      hidden: false,
      order: items.length,
      source: platform,
      confirmed: true,
    });
  }

  if (items.length > 0 && !items.some((x) => x.featured)) {
    for (let j = 0; j < Math.min(6, items.length); j++) items[j].featured = true;
  }

  return { items, categories: [...categoriesSet] };
}

function extractGoomerSlug(rawUrl = "") {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    // Ex.: https://burger-land-1.goomer.app/menu
    if (host.endsWith(".goomer.app") && host !== "www.goomer.app" && host !== "api-go.goomer.app") {
      return host.replace(/\.goomer\.app$/, "");
    }
    // Ex.: https://www.goomer.app/webmenu/burger-land-1/menu
    const m = u.pathname.match(/\/(?:webmenu|stores)\/([^/]+)/i);
    if (m?.[1]) return m[1];
    const p = u.pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
    return p || "";
  } catch {
    return "";
  }
}

async function fetchGoomerApi(url, fetchFn = fetch, timeoutMs = 15000) {
  const slug = extractGoomerSlug(url);
  if (!slug) return null;

  const infoUrl = `https://api-go.goomer.app/v2/establishments/${encodeURIComponent(slug)}/info?mode=slug&provider=ggo`;
  const infoRes = await fetchFn(infoUrl, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!infoRes.ok) return null;
  const infoJson = await infoRes.json();
  const info = infoJson?.info || infoJson || {};
  const menuUrl = String(info.menu || "").trim();
  if (!menuUrl || !/^https?:\/\//i.test(menuUrl)) return null;

  const sep = menuUrl.includes("?") ? "&" : "?";
  const menuRes = await fetchFn(`${menuUrl}${sep}provider=ggo`, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!menuRes.ok) return null;
  const menuJson = await menuRes.json();
  const products = Array.isArray(menuJson?.products) ? menuJson.products : [];

  const rawItems = products.map((p) => {
    const imgObj = p?.images || {};
    const imageUrl = imgObj.large || imgObj.medium || imgObj.small || p?.image || "";
    const priceNum = Number(p?.price_tag ?? p?.prices?.[0]?.price ?? 0) || 0;
    return {
      category: p?.group_name || "Cardápio",
      name: p?.name || "",
      description: p?.description || "",
      price: priceNum,
      imageUrl,
    };
  });

  const hoursText = Array.isArray(info.hours)
    ? info.hours.map((h) => `${h.from || ""}${h.to ? ` a ${h.to}` : ""}: ${h.open || ""} às ${h.close || ""}`).join(" · ")
    : "";

  const rawWa = String(info.order_whatsapp || info.order_phone || "").replace(/\D/g, "");
  const storeInfo = {
    name: String(info.name || "").trim(),
    address: String(info.address || "").trim(),
    logoUrl: /^https?:\/\//i.test(String(info.logo || "")) ? String(info.logo).trim() : "",
    whatsapp: rawWa.length >= 10 ? rawWa : "",
    hoursSummary: hoursText,
    hoursRaw: Array.isArray(info.hours) ? info.hours : [],
    deliveryFee: info.delivery_fee != null && Number(info.delivery_fee) > 0 ? String(info.delivery_fee) : "",
    deliveryEta: info.delivery_waiting_time ? String(info.delivery_waiting_time) : "",
    brandAccent: /^#[0-9a-f]{6}$/i.test(String(info.color_1 || "")) ? String(info.color_1).trim() : "",
  };

  return { rawItems, storeInfo, extractedBy: "goomer-official-api" };
}

function extractInstaDeliverySlug(rawUrl = "") {
  try {
    const u = new URL(rawUrl);
    const segments = u.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
    if (segments.length === 0) return "";
    // Ignora rotas internas do app (ex.: /store/slug -> slug)
    if (segments[0].toLowerCase() === "store" && segments[1]) return segments[1];
    return segments[0];
  } catch {
    return "";
  }
}

const PT_BR_DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function formatInstaDeliveryHours(timesObj) {
  const list = Array.isArray(timesObj) ? timesObj : (Array.isArray(timesObj?.["1"]) ? timesObj["1"] : []);
  if (list.length === 0) return "";
  const sorted = [...list]
    .filter((h) => h && h.time_open && h.time_close && h.day != null)
    .sort((a, b) => {
      const da = Number(a.day);
      const db = Number(b.day);
      // Coloca Seg (1) -> Sáb (6) -> Dom (0)
      const wa = da === 0 ? 7 : da;
      const wb = db === 0 ? 7 : db;
      return wa - wb || String(a.time_open).localeCompare(String(b.time_open));
    });
  if (sorted.length === 0) return "";

  // Agrupa dias com o mesmo horário
  const groups = [];
  for (const h of sorted) {
    const range = `${String(h.time_open).slice(0, 5)} às ${String(h.time_close).slice(0, 5)}`;
    const dayIdx = Number(h.day);
    const dayLabel = PT_BR_DAYS[dayIdx] || `Dia ${h.day}`;
    const last = groups[groups.length - 1];
    if (last && last.range === range && last.endDayOrder + 1 === (dayIdx === 0 ? 7 : dayIdx)) {
      last.endLabel = dayLabel;
      last.endDayOrder = dayIdx === 0 ? 7 : dayIdx;
    } else {
      groups.push({
        startLabel: dayLabel,
        endLabel: dayLabel,
        endDayOrder: dayIdx === 0 ? 7 : dayIdx,
        range,
      });
    }
  }
  return groups
    .map((g) => (g.startLabel === g.endLabel ? `${g.startLabel}: ${g.range}` : `${g.startLabel}–${g.endLabel}: ${g.range}`))
    .join(" · ");
}

async function fetchInstaDeliveryApi(url, fetchFn = fetch, timeoutMs = 15000) {
  const slug = extractInstaDeliverySlug(url);
  if (!slug) return null;

  const apiUrl = `https://app.instadelivery.com.br/api/stores/by-slug/${encodeURIComponent(slug)}`;
  const res = await fetchFn(apiUrl, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const info = await res.json();
  if (!info || !Array.isArray(info.groups)) return null;

  const groupsSorted = [...info.groups]
    .filter((g) => g && !g.deleted_at && !g.is_invisible)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

  const rawItems = [];
  for (const g of groupsSorted) {
    const groupName = String(g.name || "Cardápio").trim() || "Cardápio";
    const items = Array.isArray(g.itens) ? g.itens : (Array.isArray(g.items) ? g.items : []);
    const itemsSorted = [...items]
      .filter((it) => it && !it.deleted_at && !it.is_invisible)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

    for (const it of itemsSorted) {
      const priceNum = Number(it.price1 ?? it.price ?? it.price2 ?? it.from_price ?? 0) || 0;
      const imageUrl = typeof it.image === "string" ? it.image.trim() : "";
      rawItems.push({
        category: groupName,
        name: it.name || "",
        description: it.description || "",
        price: priceNum,
        imageUrl,
        featured: Boolean(it.is_highlight || it.is_best_seller || it.has_promotion),
      });
    }
  }

  const design = info.design || {};
  const rawWa = String(info.whatsapp || info.phone || "").replace(/\D/g, "");
  const addrParts = [String(info.address || "").trim()].filter(Boolean);
  const cityState = [String(info.city || "").trim(), String(info.state || "").trim()].filter(Boolean).join(" - ");
  if (cityState && !addrParts.join(" ").toLowerCase().includes(String(info.city || "").trim().toLowerCase())) {
    addrParts.push(cityState);
  }
  const firstFee =
    (Array.isArray(info.feesKm) && info.feesKm[0]?.price != null ? Number(info.feesKm[0].price) : 0) ||
    (Array.isArray(info.fees) && info.fees[0]?.price != null ? Number(info.fees[0].price) : 0);
  const accentCandidate = [design.groups_header_color, design.welcome_background_color, design.buttons_color]
    .map((c) => String(c || "").trim())
    .find((c) => /^#[0-9a-f]{6}$/i.test(c));

  const storeInfo = {
    name: String(info.name || "").trim(),
    address: addrParts.join(" · "),
    logoUrl: /^https?:\/\//i.test(String(design.logo || "")) ? String(design.logo).trim() : "",
    whatsapp: rawWa.length >= 10 ? rawWa : "",
    hoursSummary: formatInstaDeliveryHours(info.times),
    hoursRaw: Array.isArray(info.times?.["1"]) ? info.times["1"] : [],
    deliveryFee: firstFee > 0 ? String(firstFee) : "",
    deliveryEta: info.wait_time ? `${info.wait_time} min` : "",
    brandAccent: accentCandidate || "",
  };

  return { rawItems, storeInfo, extractedBy: "instadelivery-official-api" };
}

const SCHEMA_DOW_MAP = {
  sunday: { order: 7, label: "Dom" },
  monday: { order: 1, label: "Seg" },
  tuesday: { order: 2, label: "Ter" },
  wednesday: { order: 3, label: "Qua" },
  thursday: { order: 4, label: "Qui" },
  friday: { order: 5, label: "Sex" },
  saturday: { order: 6, label: "Sáb" },
};

function formatSchemaOpeningHours(specs = []) {
  if (!Array.isArray(specs) || specs.length === 0) return "";
  const entries = [];
  for (const s of specs) {
    if (!s || !s.opens || !s.closes) continue;
    const rawDays = Array.isArray(s.dayOfWeek) ? s.dayOfWeek : [s.dayOfWeek];
    for (const d of rawDays) {
      const key = String(d || "").split("/").pop().toLowerCase();
      const info = SCHEMA_DOW_MAP[key];
      if (!info) continue;
      entries.push({
        order: info.order,
        label: info.label,
        range: `${String(s.opens).slice(0, 5)} às ${String(s.closes).slice(0, 5)}`,
      });
    }
  }
  entries.sort((a, b) => a.order - b.order);
  const groups = [];
  for (const e of entries) {
    const last = groups[groups.length - 1];
    if (last && last.range === e.range && last.endOrder + 1 === e.order) {
      last.endLabel = e.label;
      last.endOrder = e.order;
    } else {
      groups.push({ startLabel: e.label, endLabel: e.label, endOrder: e.order, range: e.range });
    }
  }
  return groups
    .map((g) => (g.startLabel === g.endLabel ? `${g.startLabel}: ${g.range}` : `${g.startLabel}–${g.endLabel}: ${g.range}`))
    .join(" · ");
}

async function fetchBrendiJsonLd(url, fetchFn = fetch, timeoutMs = 15000) {
  const res = await fetchFn(url, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const html = await res.text();
  const scripts = [...String(html || "").matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  let restaurant = null;
  for (const m of scripts) {
    try {
      const data = JSON.parse(m[1].trim());
      const queue = Array.isArray(data) ? [...data] : [data];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== "object") continue;
        if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
        if (node["@type"] === "Restaurant" || node.hasMenu?.hasMenuSection || node.hasMenuSection) {
          restaurant = node;
          break;
        }
      }
      if (restaurant) break;
    } catch {}
  }
  if (!restaurant) return null;

  const rawItems = extractFromJsonLdHtml(html);
  const addr = restaurant.address || {};
  const addrParts = [String(addr.streetAddress || "").trim()].filter(Boolean);
  const cityState = [String(addr.addressLocality || "").trim(), String(addr.addressRegion || "").trim()].filter(Boolean).join(" - ");
  if (cityState) addrParts.push(cityState);

  const logoCandidate = typeof restaurant.image === "string"
    ? restaurant.image.trim()
    : (Array.isArray(restaurant.image) ? String(restaurant.image[0] || "").trim() : "");
  const rawWa = String(restaurant.telephone || "").replace(/\D/g, "");

  const storeInfo = {
    name: String(restaurant.name || "").trim(),
    address: addrParts.join(" · "),
    logoUrl: /^https?:\/\//i.test(logoCandidate) ? logoCandidate : "",
    whatsapp: rawWa.length >= 10 ? rawWa : "",
    hoursSummary: formatSchemaOpeningHours(restaurant.openingHoursSpecification),
    hoursRaw: Array.isArray(restaurant.openingHoursSpecification) ? restaurant.openingHoursSpecification : [],
    deliveryFee: "",
    deliveryEta: "",
    brandAccent: "",
  };

  return { rawItems, storeInfo, extractedBy: "brendi-json-ld" };
}

/**
 * Tenta extrair itens de qualquer JSON genérico de API de delivery (Anota AI, Cardápio Web, OlaClick).
 */
function extractItemsFromGenericJson(data) {
  const found = [];
  const walk = (node, currentCat = "Cardápio", depth = 0) => {
    if (!node || depth > 6) return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el, currentCat, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const catName =
      typeof node.name === "string" && (Array.isArray(node.products) || Array.isArray(node.items) || Array.isArray(node.itens))
        ? node.name
        : typeof node.title === "string" && (Array.isArray(node.products) || Array.isArray(node.items))
          ? node.title
          : currentCat;

    const looksLikeProduct =
      typeof node.name === "string" &&
      node.name.length >= 2 &&
      node.name.length <= 120 &&
      (node.price != null || node.unit_price != null || node.price_tag != null || node.base_price != null);
    if (looksLikeProduct && !Array.isArray(node.products) && !Array.isArray(node.items)) {
      const priceVal = Number(node.price ?? node.unit_price ?? node.price_tag ?? node.base_price ?? 0) || 0;
      const imgObj = node.images || {};
      const img =
        (typeof node.imageUrl === "string" && node.imageUrl) ||
        (typeof node.image_url === "string" && node.image_url) ||
        (typeof node.image === "string" && node.image) ||
        (typeof node.photo === "string" && node.photo) ||
        imgObj.large ||
        imgObj.medium ||
        imgObj.small ||
        "";
      found.push({
        category: node.group_name || node.category_name || currentCat,
        name: node.name,
        description: String(node.description || node.details || "").trim(),
        price: priceVal,
        imageUrl: /^https?:\/\//i.test(img) ? img : "",
      });
    }

    for (const key of Object.keys(node)) {
      if (key === "suggestions" || key === "addons" || key === "options") continue;
      walk(node[key], catName, depth + 1);
    }
  };
  walk(data);
  return found;
}

function extractFromJsonLdHtml(html = "") {
  const found = [];
  const scripts = [...String(html || "").matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of scripts) {
    try {
      const data = JSON.parse(m[1].trim());
      const queue = Array.isArray(data) ? [...data] : [data];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== "object") continue;
        if (node["@graph"] && Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
        const menuSections = Array.isArray(node.hasMenuSection)
          ? node.hasMenuSection
          : (Array.isArray(node.hasMenu?.hasMenuSection) ? node.hasMenu.hasMenuSection : []);
        if (menuSections.length > 0) {
          for (const sec of menuSections) {
            const cat = sec?.name || "Cardápio";
            for (const mi of Array.isArray(sec?.hasMenuItem) ? sec.hasMenuItem : []) {
              found.push({
                category: cat,
                name: mi?.name || "",
                description: mi?.description || "",
                price: Number(mi?.offers?.price || 0) || 0,
                imageUrl: typeof mi?.image === "string" ? mi.image : (Array.isArray(mi?.image) ? mi.image[0] : ""),
              });
            }
          }
        }
      }
    } catch {}
  }
  return found;
}

function extractYoogaSlug(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split("/").filter(Boolean);
    if (!parts.length) return "";
    // Ex.: https://delivery.yooga.app/salvatorepizza/tabs/home
    return String(parts[0] || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

async function fetchYoogaApi(rawUrl, fetchFn = fetch, timeoutMs = 15000) {
  const slug = extractYoogaSlug(rawUrl);
  if (!slug) return null;
  const headers = { Accept: "application/json", "User-Agent": "Mozilla/5.0" };
  const [storeRes, menuRes] = await Promise.all([
    fetchFn(`https://delivery2.yooga.com.br/v2/stores/${encodeURIComponent(slug)}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    }),
    fetchFn(`https://delivery2.yooga.com.br/v2/stores/${encodeURIComponent(slug)}/menu?type_query=null`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    }),
  ]);
  if (!menuRes.ok) {
    throw new Error(`Yooga menu HTTP ${menuRes.status}`);
  }
  const store = storeRes.ok ? await storeRes.json().catch(() => null) : null;
  const menu = await menuRes.json();
  const categories = Array.isArray(menu) ? menu : menu?.categories || menu?.data || [];
  const rawItems = [];

  for (const cat of categories) {
    const categoryLabel = String(cat?.name || cat?.title || "Cardápio").trim();
    const items = Array.isArray(cat?.items) ? cat.items : [];
    for (const item of items) {
      const name = String(item?.name || "").trim();
      if (!name) continue;
      const rawPrice =
        Number(item?.promotional_price) > 0
          ? Number(item.promotional_price)
          : Number(item?.price) > 0
            ? Number(item.price)
            : Number(item?.min_value) > 0
              ? Number(item.min_value)
              : 0;
      const description = String(item?.description || "").trim();
      const imageUrl = String(item?.img || item?.image || "").trim();
      rawItems.push({
        name,
        description,
        price: rawPrice,
        priceText: rawPrice > 0 ? `R$ ${rawPrice.toFixed(2).replace(".", ",")}` : "",
        category: slugCategory(categoryLabel),
        categoryLabel,
        imageUrl,
      });
    }
  }

  const addr = store?.address || {};
  const addressParts = [addr.address, addr.number, addr.neighbourhood].filter(Boolean).join(", ");
  const storeInfo = store
    ? {
        name: String(store.name || "").trim(),
        logoUrl: String(store.img || "").trim(),
        whatsapp: String(store.whatsappPhone || "").trim(),
        address: [addressParts, addr.city, addr.state].filter(Boolean).join(" - "),
        deliveryEta:
          store.min_delivery_time && store.max_delivery_time
            ? `${store.min_delivery_time}-${store.max_delivery_time} min`
            : "",
        deliveryFee:
          Number(store.delivery_fee) > 0
            ? `R$ ${Number(store.delivery_fee).toFixed(2).replace(".", ",")}`
            : "",
      }
    : null;

  return { rawItems, storeInfo, extractedBy: "yooga-api" };
}

/**
 * Extrai categorias, itens, descrições, preços, fotos e dados da loja de um cardápio público.
 */
export async function syncFoodMenuFromUrl({
  url,
  timeoutMs = 25000,
  allowPrivateRemoteInTest = false,
  htmlFetcher = null,
  fetchFn = fetch,
} = {}) {
  const valid = validateFoodMenuUrl(url, { allowPrivateRemoteInTest });
  if (!valid.ok) return valid;

  const warnings = [];
  let rawItems = [];
  let storeInfo = null;
  let extractedBy = "";

  // 1) Fast path oficial para Goomer (sem precisar de browser)
  if (valid.platform === "goomer" && !htmlFetcher) {
    try {
      const goomerRes = await fetchGoomerApi(valid.url, fetchFn, Math.min(timeoutMs, 15000));
      if (goomerRes && goomerRes.rawItems.length > 0) {
        rawItems = goomerRes.rawItems;
        storeInfo = goomerRes.storeInfo;
        extractedBy = goomerRes.extractedBy;
      }
    } catch (err) {
      warnings.push(`API Goomer falhou (${err.message}); tentando Playwright.`);
    }
  }

  // 1b) Fast path oficial para InstaDelivery (sem precisar de browser)
  if (valid.platform === "instadelivery" && !htmlFetcher) {
    try {
      const instaRes = await fetchInstaDeliveryApi(valid.url, fetchFn, Math.min(timeoutMs, 15000));
      if (instaRes && instaRes.rawItems.length > 0) {
        rawItems = instaRes.rawItems;
        storeInfo = instaRes.storeInfo;
        extractedBy = instaRes.extractedBy;
      }
    } catch (err) {
      warnings.push(`API InstaDelivery falhou (${err.message}); tentando Playwright.`);
    }
  }

  // 1c) Fast path oficial para Brendi via SSR JSON-LD (sem precisar de browser)
  if (valid.platform === "brendi" && !htmlFetcher) {
    try {
      const brendiRes = await fetchBrendiJsonLd(valid.url, fetchFn, Math.min(timeoutMs, 15000));
      if (brendiRes && brendiRes.rawItems.length > 0) {
        rawItems = brendiRes.rawItems;
        storeInfo = brendiRes.storeInfo;
        extractedBy = brendiRes.extractedBy;
      }
    } catch (err) {
      warnings.push(`JSON-LD Brendi falhou (${err.message}); tentando Playwright.`);
    }
  }

  // 1d) Fast path oficial para Yooga (API pública v2)
  if (valid.platform === "yooga" && !htmlFetcher) {
    try {
      const yoogaRes = await fetchYoogaApi(valid.url, fetchFn, Math.min(timeoutMs, 15000));
      if (yoogaRes && yoogaRes.rawItems.length > 0) {
        rawItems = yoogaRes.rawItems;
        storeInfo = yoogaRes.storeInfo;
        extractedBy = yoogaRes.extractedBy;
      }
    } catch (err) {
      warnings.push(`API Yooga falhou (${err.message}); tentando Playwright.`);
    }
  }

  // 2) Se htmlFetcher foi injetado (testes)
  if (rawItems.length === 0 && typeof htmlFetcher === "function") {
    try {
      const html = await htmlFetcher(valid.url);
      rawItems = extractFromJsonLdHtml(html);
      if (rawItems.length > 0) extractedBy = "json-ld";
    } catch (err) {
      warnings.push(`Falha no fetcher HTML: ${err.message}`);
    }
  }

  // 3) Playwright com interceptação de JSON de rede + fallback DOM
  if (rawItems.length === 0) {
    let browser = null;
    try {
      const pw = await import("playwright-core");
      const chromium = pw.chromium || pw.default?.chromium;
      const launchOpts = {
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      };
      if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
        launchOpts.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
      }
      browser = await chromium.launch(launchOpts);
      const context = await browser.newContext({
        locale: "pt-BR",
        timezoneId: "America/Sao_Paulo",
        viewport: { width: 1280, height: 900 },
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);

      const networkItems = [];
      page.on("response", async (res) => {
        const ct = String(res.headers()["content-type"] || "");
        const rUrl = res.url();
        if (!ct.includes("json") || /rudderstack|mercadopago|google|facebook|analytics|sentry/i.test(rUrl)) return;
        try {
          const json = await res.json();
          const extracted = extractItemsFromGenericJson(json);
          if (extracted.length > networkItems.length) {
            networkItems.length = 0;
            networkItems.push(...extracted);
          }
        } catch {}
      });

      await page.goto(valid.url, { waitUntil: "networkidle", timeout: timeoutMs }).catch(() => {});
      await page.waitForTimeout(2500);

      if (networkItems.length > 0) {
        rawItems = networkItems;
        extractedBy = "playwright-network-json";
      } else {
        for (let i = 0; i < 4; i++) {
          await page.evaluate(() => window.scrollBy(0, 900));
          await page.waitForTimeout(450);
        }
        rawItems = await page.evaluate((platform) => {
          const results = [];
          const priceRe = /R\$\s*\d{1,4}(?:\.\d{3})*(?:,\d{2})?/i;
          const findCategoryForEl = (el) => {
            let cur = el.parentElement;
            for (let depth = 0; depth < 6 && cur; depth++) {
              const heading = cur.querySelector("h2, h3, [class*='category-title'], [class*='CategoryTitle'], [class*='section-title']");
              if (heading && !el.contains(heading)) {
                const t = (heading.textContent || "").replace(/\s+/g, " ").trim();
                if (t && t.length <= 60 && !priceRe.test(t)) return t;
              }
              cur = cur.parentElement;
            }
            return "Cardápio";
          };
          const seen = new Set();
          document.querySelectorAll("[data-testid*='product'], .product-card, .item-card, .product-item, [class*='product-card'], [class*='ProductCard'], [class*='menu-item'], [class*='MenuItem'], article, li").forEach((el) => {
            if (seen.has(el)) return;
            seen.add(el);
            const text = (el.innerText || "").trim();
            if (!text || text.length < 6 || text.length > 700) return;
            const pm = text.match(priceRe);
            if (!pm || (text.match(/R\$/gi) || []).length > 3) return;
            const lines = text.split(/\n+/).map((l) => l.trim()).filter((l) => l && l.length > 1);
            const nameLine = lines.find((l) => !priceRe.test(l) && l.length >= 2 && l.length <= 100) || "";
            if (!nameLine) return;
            const descLine = lines.find((l) => l !== nameLine && !priceRe.test(l) && l.length >= 8 && l.length <= 260) || "";
            const img = el.querySelector("img");
            const imgSrc = img ? (img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "") : "";
            results.push({
              category: findCategoryForEl(el),
              name: nameLine,
              description: descLine,
              rawPrice: pm[0],
              imageUrl: /^https?:\/\//i.test(imgSrc) ? imgSrc : "",
              platform,
            });
          });
          return results;
        }, valid.platform);
        extractedBy = rawItems.length > 0 ? "playwright-dom" : "";
      }
    } catch (err) {
      warnings.push(`Playwright indisponível ou bloqueado: ${err.message}`);
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  }

  const normalized = normalizeExtractedItems(rawItems, valid.platform);
  if (normalized.items.length === 0) {
    return {
      ok: false,
      error: "menu_items_not_found",
      platform: valid.platform,
      platformLabel: valid.label,
      orderUrl: valid.url,
      storeInfo,
      warnings,
      message: `Não foi possível extrair itens automaticamente do ${valid.label}. O link foi salvo em orderUrl — você pode usar o Importador Mágico (texto bruto) como fallback.`,
    };
  }

  return {
    ok: true,
    platform: valid.platform,
    platformLabel: valid.label,
    orderUrl: valid.url,
    extractedBy,
    storeInfo,
    categories: normalized.categories,
    items: normalized.items,
    totalItems: normalized.items.length,
    warnings,
  };
}

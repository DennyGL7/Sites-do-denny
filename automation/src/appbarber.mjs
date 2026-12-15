import fs from "node:fs";
import path from "node:path";
import { isBlockedRemoteHost } from "./logo-palette.mjs";
import { resolveChromiumExecutablePath } from "./maps-scraper.mjs";
import { analyzeImageMetrics, sha256Buffer } from "./photo-enhancer.mjs";
import { classifyPhotoCategory, loadIntelDossier, saveIntelDossier } from "./barbearia-intel.mjs";

const APPBARBER_UI_ICON_RE = /(favicon|apple-touch-icon|sprite|logo-appbarber|appbarber-logo|placeholder|spinner|loading|\.svg(\?|$))/i;

function isValidPublicMediaUrl(rawUrl, { allowPrivateRemoteInTest = false } = {}) {
  const clean = String(rawUrl || "").trim().replace(/&amp;/g, "&");
  if (!/^https?:\/\//i.test(clean)) return false;
  if (APPBARBER_UI_ICON_RE.test(clean)) return false;
  if (!allowPrivateRemoteInTest && isBlockedRemoteHost(clean)) return false;
  return true;
}

function normalizeTokens(text = "") {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !["barbearia", "barber", "shop", "club", "studio", "ltda"].includes(w));
}

const LOWER_CONNECTORS = new Set(["e", "de", "da", "do", "das", "dos", "com", "em", "para", "a", "o", "no", "na"]);

export function normalizeAppBarberServiceName(raw = "") {
  const cleaned = decodeHtmlEntities(String(raw || ""))
    .replace(/^\d+\s*[-–—:.]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const isAllCapsOrLower = cleaned === cleaned.toUpperCase() || cleaned === cleaned.toLowerCase();
  if (!isAllCapsOrLower) return cleaned;
  return cleaned
    .toLowerCase()
    .split(" ")
    .map((word, idx) => {
      if (!word || /^[+&/\-]$/.test(word)) return word;
      if (idx > 0 && LOWER_CONNECTORS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

const VIP_PLAN_RE = /\b(plano|mensal|assinatura|clube)\b/i;

export function selectTopAppBarberServices(services = [], maxCount = 10) {
  const limit = Number.isFinite(Number(maxCount)) && Number(maxCount) > 0 ? Math.trunc(Number(maxCount)) : 10;
  const list = Array.isArray(services) ? services : [];
  const seen = new Set();
  const regular = [];
  const vipPlans = [];

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const rawName = String(raw.name || "").trim();
    if (!rawName) continue;
    const key = normalizeComparableServiceText(rawName);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const probeText = `${rawName} ${raw.category || ""} ${raw.categoryLabel || ""}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    if (VIP_PLAN_RE.test(probeText)) {
      vipPlans.push(raw);
    } else {
      regular.push(raw);
    }
  }

  // Prioritize featured items and items with numeric prices while preserving relative order
  const ranked = regular
    .map((svc, idx) => ({
      svc,
      idx,
      score: (svc.featured ? 4 : 0) + (Number(svc.price) > 0 ? 2 : 0) + (Number(svc.duration) > 0 ? 1 : 0),
    }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .map((entry) => entry.svc);

  return {
    services: ranked.slice(0, limit),
    vipPlan: vipPlans[0] || null,
    vipPlans,
    totalCount: regular.length + vipPlans.length,
  };
}

export function inferAppBarberServiceCategory(name = "") {
  const norm = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const hasBarba = /\b(barba|barboterapia|navalha|bigode)\b/.test(norm);
  const hasCorte = /\b(corte|cabelo|combo|degrade|fade|social|maquina|tesoura)\b/.test(norm);
  if (hasBarba && hasCorte) return { category: "combo", categoryLabel: "Combo Completo" };
  if (hasBarba) return { category: "barba", categoryLabel: "Barba & Combo" };
  if (/\b(sobrancelha|pezinho|acabamento|contorno|perfil)\b/.test(norm)) {
    return { category: "acabamento", categoryLabel: "Acabamento" };
  }
  if (/\b(selagem|progressiva|hidratacao|luzes|platinado|pigmentacao|limpeza|estetica|massagem|relaxamento|tratamento|botox)\b/.test(norm)) {
    return { category: "estetica", categoryLabel: "Estética & Cuidados" };
  }
  return { category: "cabelo", categoryLabel: "Cabelo" };
}

function normalizeComparableServiceText(text = "") {
  return decodeHtmlEntities(String(text || ""))
    .replace(/^\d+\s*[-–—:.]\s*/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

export function isServiceThumbnailCandidate({
  alt = "",
  caption = "",
  url = "",
  width = 0,
  height = 0,
  knownServiceNames = [],
} = {}) {
  const texts = [String(alt || "").trim(), String(caption || "").trim()].filter(Boolean);
  for (const t of texts) {
    if (/^\d+\s*-\s*\S+/i.test(t)) return true;
  }

  const normalizedKnown = new Set(
    (Array.isArray(knownServiceNames) ? knownServiceNames : [])
      .map((n) => normalizeComparableServiceText(n))
      .filter((n) => n.length >= 3)
  );
  if (normalizedKnown.size > 0) {
    for (const t of texts) {
      const comp = normalizeComparableServiceText(t);
      if (comp && normalizedKnown.has(comp)) return true;
    }
  }

  const cleanUrl = String(url || "").toLowerCase();
  if (/(\/servicos?\/|\/services?\/|service[-_]?thumb|catalogo[-_]?item)/i.test(cleanUrl)) {
    return true;
  }

  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w > 0 && h > 0 && w <= 220 && h <= 220 && Math.abs(w - h) <= 16) {
    return true;
  }
  return false;
}

function decodeHtmlEntities(str = "") {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#x2019;|&#8217;/g, "’")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateAppBarberUrl(rawUrl, { allowPrivateRemoteInTest = false } = {}) {
  const raw = String(rawUrl || "").trim();
  if (!raw) {
    return { ok: false, error: "empty_url", message: "Informe a URL pública do AppBarber (ex.: https://sites.appbarber.com.br/suabarbearia)." };
  }
  const withScheme = /^appbarber\.com\.br|^sites\.appbarber\.com\.br/i.test(raw) ? `https://${raw}` : raw;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: "invalid_url", message: "URL do AppBarber inválida." };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false, error: "invalid_protocol", message: "A URL do AppBarber deve usar http:// ou https://." };
  }
  const host = parsed.hostname.toLowerCase();
  const isAppBarberHost = /(^|\.)appbarber\.com\.br$/i.test(host);
  if (!isAppBarberHost && !allowPrivateRemoteInTest) {
    return {
      ok: false,
      error: "invalid_domain",
      message: "A URL precisa pertencer ao domínio oficial appbarber.com.br (ex.: https://sites.appbarber.com.br/<slug>).",
    };
  }
  if (!allowPrivateRemoteInTest && isBlockedRemoteHost(parsed.toString())) {
    return { ok: false, error: "blocked_host", message: "Host não permitido por política de segurança." };
  }
  const slug = parsed.pathname.split("/").filter(Boolean)[0] || "";
  if (!slug && isAppBarberHost) {
    return { ok: false, error: "missing_slug", message: "Informe o link específico da barbearia no AppBarber (com o identificador após /)." };
  }
  parsed.search = "";
  parsed.hash = "";
  if (isAppBarberHost && slug) {
    parsed.pathname = `/${slug}`;
  } else if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  }
  return {
    ok: true,
    url: parsed.toString(),
    slug,
    host,
  };
}

export function parseAppBarberPublicHtml(html = "", sourceUrl = "", { allowPrivateRemoteInTest = false } = {}) {
  const result = {
    source: "appbarber",
    status: "collected",
    url: sourceUrl,
    bookingUrl: sourceUrl,
    businessName: "",
    address: "",
    phone: "",
    hoursSummary: "",
    hours: null,
    rating: null,
    reviewsCount: null,
    logoUrl: "",
    coverUrl: "",
    galleryPhotos: [],
    reviews: [],
    services: [],
    professionals: [],
  };
  const gallerySet = new Set();
  const pushGalleryPhoto = (u, caption = "", category = "cortes") => {
    const clean = String(u || "").trim().replace(/&amp;/g, "&");
    if (!isValidPublicMediaUrl(clean, { allowPrivateRemoteInTest })) return;
    if (gallerySet.has(clean)) return;
    gallerySet.add(clean);
    result.galleryPhotos.push({ imageUrl: clean, caption: decodeHtmlEntities(caption), category });
  };

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ||
    "";
  const ogImage =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1] ||
    "";
  if (isValidPublicMediaUrl(ogImage, { allowPrivateRemoteInTest })) {
    result.logoUrl = ogImage.replace(/&amp;/g, "&");
  }
  result.businessName = decodeHtmlEntities((ogTitle || titleMatch?.[1] || "").replace(/\s*[-|•]\s*AppBarber.*$/i, ""));

  // 1. Parse JSON-LD blocks when present
  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRegex.exec(html)) !== null) {
    try {
      const obj = JSON.parse(m[1].trim());
      const items = Array.isArray(obj) ? obj : [obj];
      for (const item of items) {
        if (item?.name && !result.businessName) result.businessName = decodeHtmlEntities(item.name);
        if (item?.telephone && !result.phone) result.phone = String(item.telephone).trim();
        if (item?.address) {
          if (typeof item.address === "string") {
            result.address = item.address.trim();
          } else if (typeof item.address === "object") {
            result.address = [
              item.address.streetAddress,
              item.address.addressLocality,
              item.address.addressRegion,
              item.address.postalCode,
            ]
              .filter(Boolean)
              .join(", ");
          }
        }
        if (item?.aggregateRating?.ratingValue) {
          result.rating = Number(item.aggregateRating.ratingValue) || null;
          result.reviewsCount = Number(item.aggregateRating.reviewCount || 0) || null;
        }
        if (Array.isArray(item?.review)) {
          for (const rv of item.review.slice(0, 6)) {
            const text = decodeHtmlEntities(rv?.reviewBody || rv?.description || "");
            if (!text) continue;
            result.reviews.push({
              author: decodeHtmlEntities(rv?.author?.name || rv?.author || "Cliente AppBarber"),
              text,
              rating: Number(rv?.reviewRating?.ratingValue || 5),
              source: "appbarber",
              status: "collected",
            });
          }
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }

  // 2. Parse embedded JSON payload (__NEXT_DATA__ or window.__APPBARBER_DATA__)
  const embeddedMatch =
    html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i) ||
    html.match(/window\.__APPBARBER_DATA__\s*=\s*(\{[\s\S]*?\});/i);
  if (embeddedMatch?.[1]) {
    try {
      const data = JSON.parse(embeddedMatch[1]);
      const root = data?.props?.pageProps?.shop || data?.props?.pageProps || data;
      if (root?.name && !result.businessName) result.businessName = decodeHtmlEntities(root.name);
      if (root?.address && !result.address) result.address = decodeHtmlEntities(root.address);
      if (root?.phone && !result.phone) result.phone = String(root.phone).trim();
      if (root?.hoursSummary) result.hoursSummary = decodeHtmlEntities(root.hoursSummary);
      const rawLogo = root?.logoUrl || root?.logo || root?.avatarUrl || "";
      if (isValidPublicMediaUrl(rawLogo, { allowPrivateRemoteInTest })) {
        result.logoUrl = String(rawLogo).trim();
      }
      const rawCover = root?.coverUrl || root?.cover || root?.bannerUrl || root?.banner || "";
      if (isValidPublicMediaUrl(rawCover, { allowPrivateRemoteInTest })) {
        result.coverUrl = String(rawCover).trim();
        pushGalleryPhoto(result.coverUrl, result.businessName || "Ambiente", "ambiente");
      }
      const embeddedPhotos = root?.gallery || root?.photos || root?.images || [];
      if (Array.isArray(embeddedPhotos)) {
        for (const item of embeddedPhotos) {
          const u = typeof item === "string" ? item : (item?.url || item?.imageUrl || item?.src || "");
          const cap = typeof item === "object" ? (item?.caption || item?.title || item?.alt || "") : "";
          pushGalleryPhoto(u, cap, "cortes");
        }
      }
      if (Array.isArray(root?.services)) {
        for (const s of root.services) {
          const name = decodeHtmlEntities(s?.name || s?.title || "");
          if (!name) continue;
          const price = Number(s?.price ?? s?.value ?? 0);
          const duration = Number(s?.duration ?? s?.durationMinutes ?? 0);
          result.services.push({
            id: `ab-svc-${result.services.length + 1}`,
            name,
            description: decodeHtmlEntities(s?.description || ""),
            category: decodeHtmlEntities(s?.category || "cabelo").toLowerCase(),
            price: Number.isFinite(price) && price > 0 ? price : 0,
            duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
            bookingUrl: s?.bookingUrl || sourceUrl,
            source: "appbarber",
            status: "collected",
          });
        }
      }
      if (Array.isArray(root?.professionals || root?.barbers || root?.team)) {
        const list = root.professionals || root.barbers || root.team;
        for (const p of list) {
          const name = decodeHtmlEntities(p?.name || "");
          if (!name) continue;
          const pUrl = typeof p?.photoUrl === "string" && isValidPublicMediaUrl(p.photoUrl, { allowPrivateRemoteInTest })
            ? p.photoUrl.trim()
            : "";
          result.professionals.push({
            id: `ab-pro-${result.professionals.length + 1}`,
            name,
            role: decodeHtmlEntities(p?.role || p?.specialty || "Barbeiro"),
            bio: decodeHtmlEntities(p?.bio || ""),
            photoUrl: pUrl,
            source: "appbarber",
            status: "collected",
          });
        }
      }
    } catch {
      // Ignore malformed embedded payloads
    }
  }

  // 3. Fallback declarative HTML data attributes (e.g., data-appbarber-service / data-appbarber-pro)
  if (result.services.length === 0) {
    const svcRe = /data-service-name=["']([^"']+)["'][^>]*?(?:data-service-price=["']([^"']*)["'])?[^>]*?(?:data-service-duration=["']([^"']*)["'])?/gi;
    let sm;
    while ((sm = svcRe.exec(html)) !== null) {
      const name = decodeHtmlEntities(sm[1]);
      const price = Number(String(sm[2] || "").replace(",", "."));
      const duration = Number(sm[3] || 0);
      if (name) {
        result.services.push({
          id: `ab-svc-${result.services.length + 1}`,
          name,
          description: "",
          category: "cabelo",
          price: Number.isFinite(price) && price > 0 ? price : 0,
          duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
          bookingUrl: sourceUrl,
          source: "appbarber",
          status: "collected",
        });
      }
    }
  }

  // 4. Structural service cards fallback from HTML (price R$ / Consultar / img alt "0 - ...")
  const pushParsedService = (rawName, priceVal, priceTextStr, durMin) => {
    const name = normalizeAppBarberServiceName(rawName);
    if (!name) return;
    const normKey = normalizeComparableServiceText(name);
    if (result.services.some((s) => normalizeComparableServiceText(s.name) === normKey)) return;
    const catInfo = inferAppBarberServiceCategory(name);
    result.services.push({
      id: `ab-svc-${result.services.length + 1}`,
      name,
      description: "",
      category: catInfo.category,
      categoryLabel: catInfo.categoryLabel,
      price: Number(priceVal) || 0,
      priceText: priceTextStr || (Number(priceVal) > 0 ? `R$ ${Number(priceVal).toFixed(2).replace(".", ",")}` : "Consultar"),
      duration: Number(durMin) || 0,
      bookingUrl: sourceUrl,
      source: "appbarber",
      status: "collected",
    });
  };

  const cardBlockRe = /<(li|article|div)[^>]*>([\s\S]{10,950}?)<\/\1>/gi;
  let cm;
  while ((cm = cardBlockRe.exec(html)) !== null && result.services.length < 40) {
    const inner = cm[2];
    const priceMatches = inner.match(/R\$\s*\d{1,4}(?:[.,]\d{2})?|\bConsultar\b/gi) || [];
    if (priceMatches.length !== 1) continue;
    const plain = decodeHtmlEntities(inner.replace(/<[^>]+>/g, " "));
    if (!plain || plain.length > 260) continue;
    const altInCard = inner.match(/<img[^>]+alt=["']([^"']+)["']/i)?.[1] || "";
    const headingInCard = inner.match(/<(?:h[2-5]|strong)[^>]*>([\s\S]*?)<\/(?:h[2-5]|strong)>/i)?.[1]?.replace(/<[^>]+>/g, " ") || "";
    const rawName = /^\d+\s*-\s*\S+/.test(altInCard)
      ? altInCard
      : headingInCard || plain.replace(/R\$\s*\d{1,4}(?:[.,]\d{2})?|\bConsultar\b|\d+\s*min(?:utos?)?/gi, "").trim();
    if (!rawName || rawName.length < 2) continue;
    const rawPriceStr = priceMatches[0];
    const isConsult = /consultar/i.test(rawPriceStr);
    const numPrice = isConsult ? 0 : Number(rawPriceStr.replace(/[^\d.,]/g, "").replace(",", ".")) || 0;
    const durMatch = plain.match(/(\d{1,3})\s*min/i);
    pushParsedService(rawName, numPrice, isConsult ? "Consultar" : `R$ ${numPrice.toFixed(2).replace(".", ",")}`, durMatch ? Number(durMatch[1]) : 0);
  }

  const knownServiceNames = result.services.map((s) => s.name);

  // 5. Extract relevant public <img> tags from HTML (excluding service thumbnails)
  const imgTagRe = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let im;
  while ((im = imgTagRe.exec(html)) !== null && result.galleryPhotos.length < 16) {
    const tag = im[0];
    const src = im[1];
    const alt = decodeHtmlEntities(tag.match(/alt=["']([^"']*)["']/i)?.[1] || "");
    if (!isValidPublicMediaUrl(src, { allowPrivateRemoteInTest })) continue;
    if (/logo/i.test(alt) && !result.logoUrl) {
      result.logoUrl = src.replace(/&amp;/g, "&");
      continue;
    }
    if (isServiceThumbnailCandidate({ alt, caption: alt, url: src, knownServiceNames })) continue;
    pushGalleryPhoto(src, alt, classifyPhotoCategory(alt) || "cortes");
  }

  result.galleryPhotos = result.galleryPhotos.filter(
    (gp) => !isServiceThumbnailCandidate({ alt: gp.caption, caption: gp.caption, url: gp.imageUrl, knownServiceNames })
  );

  return result;
}

/**
 * Headless Playwright SPA fallback for AppBarber public pages when static HTML
 * returns 0 services and 0 professionals. Respects login/CAPTCHA walls.
 */
export async function collectAppBarberSpaWithPlaywright(targetUrl, { timeoutMs = 12000 } = {}) {
  const execPath = resolveChromiumExecutablePath();
  if (!execPath) return null;

  let browser = null;
  try {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({
      headless: true,
      executablePath: execPath,
      timeout: timeoutMs,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
    const context = await browser.newContext({
      locale: "pt-BR",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    if (response && [401, 403, 429].includes(response.status())) {
      return null;
    }
    await page.waitForLoadState("networkidle", { timeout: Math.min(5000, timeoutMs) }).catch(() => {});
    await page.waitForFunction(
      () =>
        /R\$\s*\d+[.,]\d{2}|Consultar/i.test(document.body?.innerText || "") ||
        document.querySelectorAll("[data-service-name], .service-item, .servico-item").length > 0,
      { timeout: Math.min(10000, timeoutMs) }
    ).catch(() => {});

    const extracted = await page.evaluate((srcUrl) => {
      const bodyText = String(document.body?.innerText || "");
      const blocked = /captcha|cf-chl|acesso negado|login obrigat[óo]rio|too many requests/i.test(bodyText.slice(0, 4000));
      if (blocked) return { blocked: true };

      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
      const title = document.querySelector('meta[property="og:title"]')?.getAttribute("content") || document.title || "";
      const services = [];
      const professionals = [];
      const galleryPhotos = [];
      const seenImgs = new Set();
      const serviceImgUrls = new Set();

      const lowerConnectors = new Set(["e", "de", "da", "do", "das", "dos", "com", "em", "para", "a", "o", "no", "na"]);
      const normSvcName = (raw) => {
        const cleaned = String(raw || "").replace(/^\d+\s*[-–—:.]\s*/, "").replace(/\s+/g, " ").trim();
        if (!cleaned) return "";
        if (cleaned !== cleaned.toUpperCase() && cleaned !== cleaned.toLowerCase()) return cleaned;
        return cleaned
          .toLowerCase()
          .split(" ")
          .map((w, i) => (w && !/^[+&/-]$/.test(w) && !(i > 0 && lowerConnectors.has(w)) ? w.charAt(0).toUpperCase() + w.slice(1) : w))
          .join(" ");
      };
      const inferSvcCat = (name) => {
        const n = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        const hasBarba = /\b(barba|barboterapia|navalha|bigode)\b/.test(n);
        const hasCorte = /\b(corte|cabelo|combo|degrade|fade|social|maquina|tesoura)\b/.test(n);
        if (hasBarba && hasCorte) return { category: "combo", categoryLabel: "Combo Completo" };
        if (hasBarba) return { category: "barba", categoryLabel: "Barba & Combo" };
        if (/\b(sobrancelha|pezinho|acabamento|contorno|perfil)\b/.test(n)) return { category: "acabamento", categoryLabel: "Acabamento" };
        if (/\b(selagem|progressiva|hidratacao|luzes|platinado|pigmentacao|limpeza|estetica|massagem|relaxamento|tratamento|botox)\b/.test(n)) {
          return { category: "estetica", categoryLabel: "Estética & Cuidados" };
        }
        return { category: "cabelo", categoryLabel: "Cabelo" };
      };
      const addService = (rawName, priceNum, priceTextStr, durNum) => {
        const name = normSvcName(rawName);
        if (!name) return;
        const key = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        if (services.some((s) => s.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === key)) return;
        const cat = inferSvcCat(name);
        services.push({
          id: `ab-svc-${services.length + 1}`,
          name,
          description: "",
          category: cat.category,
          categoryLabel: cat.categoryLabel,
          price: Number(priceNum) || 0,
          priceText: priceTextStr || (Number(priceNum) > 0 ? `R$ ${Number(priceNum).toFixed(2).replace(".", ",")}` : "Consultar"),
          duration: Number(durNum) || 0,
          bookingUrl: srcUrl,
          source: "appbarber",
          status: "collected",
        });
      };

      document.querySelectorAll("[data-service-name], .service-item, .servico-item").forEach((el) => {
        const name = (el.getAttribute("data-service-name") || el.querySelector("h3, h4, .service-name, .nome")?.textContent || "").trim();
        if (!name) return;
        const rawPrice = (el.getAttribute("data-service-price") || el.querySelector(".price, .valor")?.textContent || "").replace(/[^\d.,]/g, "").replace(",", ".");
        const rawDur = (el.getAttribute("data-service-duration") || el.querySelector(".duration, .duracao")?.textContent || "").replace(/[^\d]/g, "");
        const numPrice = Number(rawPrice) || 0;
        addService(name, numPrice, numPrice > 0 ? `R$ ${numPrice.toFixed(2).replace(".", ",")}` : "Consultar", Number(rawDur) || 0);
        const imgSrc = el.querySelector("img")?.getAttribute("src");
        if (imgSrc) serviceImgUrls.add(imgSrc);
      });

      // Structural price-ancestor & numbered-alt extraction (up to 4 parentElement levels)
      const priceRe = /R\$\s*\d{1,4}(?:[.,]\d{2})?|\bConsultar\b/i;
      const priceGlobalRe = /R\$\s*\d{1,4}(?:[.,]\d{2})?|\bConsultar\b/gi;
      const anchors = new Set();
      document.querySelectorAll("*").forEach((el) => {
        if (el.children.length === 0 && priceRe.test(el.textContent || "")) {
          anchors.add(el);
        }
      });
      document.querySelectorAll("img[alt]").forEach((img) => {
        if (/^\d+\s*-\s*\S+/.test(img.getAttribute("alt") || "")) {
          anchors.add(img);
        }
      });

      anchors.forEach((anchor) => {
        let card = anchor;
        for (let up = 0; up < 4 && card?.parentElement; up += 1) {
          const parent = card.parentElement;
          const tag = parent.tagName;
          if (!parent || tag === "BODY" || tag === "MAIN" || tag === "UL" || tag === "SECTION") break;
          const pMatches = (parent.innerText || "").match(priceGlobalRe) || [];
          if (pMatches.length > 1) break;
          card = parent;
        }
        const text = String(card?.innerText || "").trim();
        if (!text || text.length > 350) return;
        const pMatches = text.match(priceGlobalRe) || [];
        if (pMatches.length > 1) return;
        const imgEl = card.querySelector("img");
        const imgAlt = String(imgEl?.getAttribute("alt") || "").trim();
        const imgSrc = String(imgEl?.getAttribute("src") || imgEl?.currentSrc || "").trim();
        const heading = String(card.querySelector("h2, h3, h4, h5, strong")?.textContent || "").trim();
        const firstLine = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !priceRe.test(l) && !/^\d+\s*min/i.test(l) && !/^agendar$/i.test(l)) || "";
        const rawName = /^\d+\s*-\s*\S+/.test(imgAlt) ? imgAlt : (heading || firstLine);
        if (!rawName || rawName.length < 2) return;
        const rawPrice = pMatches[0] || "";
        const isConsult = !rawPrice || /consultar/i.test(rawPrice);
        const numPrice = isConsult ? 0 : Number(rawPrice.replace(/[^\d.,]/g, "").replace(",", ".")) || 0;
        const durM = text.match(/(\d{1,3})\s*min/i);
        addService(rawName, numPrice, isConsult ? "Consultar" : `R$ ${numPrice.toFixed(2).replace(".", ",")}`, durM ? Number(durM[1]) : 0);
        if (imgSrc) serviceImgUrls.add(imgSrc);
      });

      document.querySelectorAll("[data-pro-name], .professional-item, .barber-item, .equipe-item").forEach((el, idx) => {
        const name = (el.getAttribute("data-pro-name") || el.querySelector("h3, h4, .name, .nome")?.textContent || "").trim();
        if (!name) return;
        const role = (el.getAttribute("data-pro-role") || el.querySelector(".role, .cargo")?.textContent || "Barbeiro").trim();
        const photoUrl = el.querySelector("img")?.getAttribute("src") || "";
        professionals.push({
          id: `ab-pro-${idx + 1}`,
          name,
          role,
          bio: "",
          photoUrl: /^https?:\/\//i.test(photoUrl) ? photoUrl : "",
          source: "appbarber",
          status: "collected",
        });
      });

      const knownSet = new Set(services.map((s) => s.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()));
      document.querySelectorAll("img").forEach((img) => {
        const src = String(img.getAttribute("src") || img.currentSrc || "").trim();
        if (!/^https?:\/\//i.test(src) || seenImgs.has(src) || serviceImgUrls.has(src)) return;
        const alt = String(img.getAttribute("alt") || "").trim();
        if (/^\d+\s*-\s*\S+/.test(alt)) return;
        const normAlt = alt.replace(/^\d+\s*-\s*/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        if (normAlt && knownSet.has(normAlt)) return;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if ((w > 0 && w < 160) || (h > 0 && h < 160)) return;
        if (w > 0 && h > 0 && w <= 220 && h <= 220 && Math.abs(w - h) <= 16) return;
        seenImgs.add(src);
        galleryPhotos.push({ imageUrl: src, caption: alt, category: "cortes" });
      });

      const hoursEl = document.querySelector("[data-hours-summary], .hours, .horarios");
      const hoursSummary = hoursEl ? String(hoursEl.textContent || "").trim() : "";

      return { blocked: false, businessName: title, ogImage, hoursSummary, services, professionals, galleryPhotos };
    }, targetUrl);

    if (!extracted || extracted.blocked) return null;
    return extracted;
  } catch {
    return null;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export async function collectAppBarberData({
  lead = {},
  url,
  fetchFn = fetch,
  spaCollector = null,
  allowPrivateRemoteInTest = false,
} = {}) {
  const valid = validateAppBarberUrl(url, { allowPrivateRemoteInTest });
  if (!valid.ok) {
    return {
      ok: false,
      status: "invalid_url",
      error: valid.error,
      reason: valid.message,
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
    };
  }

  try {
    const res = await fetchFn(valid.url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      signal: AbortSignal.timeout(8000),
    });

    const html = await res.text();
    const isHardBlock = [401, 403].includes(res.status) || /captcha|cf-chl|acesso negado|login obrigatório/i.test(html.slice(0, 6000));
    if (isHardBlock) {
      return {
        ok: false,
        status: "blocked",
        httpStatus: res.status,
        reason: `AppBarber retornou restrição/bloqueio público (HTTP ${res.status}). Preencha manualmente no editor.`,
        url: valid.url,
        source: "appbarber",
        fetchedAt: new Date().toISOString(),
      };
    }

    const canUseSpaFallback = typeof spaCollector === "function" || fetchFn === fetch;
    let parsed;
    let collectionStatus = "collected";

    const mergeSpaIntoParsed = (target, spaData) => {
      if (!spaData) return false;
      if (!target.businessName && spaData.businessName) target.businessName = decodeHtmlEntities(spaData.businessName);
      if (!target.hoursSummary && spaData.hoursSummary) target.hoursSummary = decodeHtmlEntities(spaData.hoursSummary);
      if (!target.logoUrl && isValidPublicMediaUrl(spaData.ogImage, { allowPrivateRemoteInTest })) {
        target.logoUrl = spaData.ogImage;
      }
      if (Array.isArray(spaData.services) && spaData.services.length > 0) {
        target.services = spaData.services;
      }
      if (Array.isArray(spaData.professionals) && spaData.professionals.length > 0) {
        target.professionals = spaData.professionals;
      }
      if (Array.isArray(spaData.galleryPhotos)) {
        const knownNames = target.services.map((s) => s.name);
        for (const gp of spaData.galleryPhotos) {
          if (
            isValidPublicMediaUrl(gp?.imageUrl, { allowPrivateRemoteInTest }) &&
            !isServiceThumbnailCandidate({ alt: gp?.caption, caption: gp?.caption, url: gp?.imageUrl, knownServiceNames: knownNames }) &&
            !target.galleryPhotos.some((x) => x.imageUrl === gp.imageUrl)
          ) {
            target.galleryPhotos.push({
              imageUrl: gp.imageUrl,
              caption: decodeHtmlEntities(gp.caption || ""),
              category: gp.category || classifyPhotoCategory(gp.caption || "") || "cortes",
            });
          }
        }
      }
      return Boolean(
        target.services.length > 0 ||
        target.professionals.length > 0 ||
        target.galleryPhotos.length > 0 ||
        target.businessName
      );
    };

    if (res.status === 429) {
      if (canUseSpaFallback) {
        const spaFn = typeof spaCollector === "function" ? spaCollector : collectAppBarberSpaWithPlaywright;
        const spaData = await spaFn(valid.url, { timeoutMs: 12000 }).catch(() => null);
        parsed = parseAppBarberPublicHtml("", valid.url, { allowPrivateRemoteInTest });
        const hasSpaContent = mergeSpaIntoParsed(parsed, spaData);
        if (hasSpaContent) {
          collectionStatus = parsed.services.length > 0 || parsed.professionals.length > 0 ? "collected" : "partial";
          parsed.status = collectionStatus;
        } else {
          return {
            ok: false,
            status: "blocked",
            httpStatus: 429,
            reason: "AppBarber retornou HTTP 429 / bloqueio público mesmo no navegador. Preencha manualmente no Estúdio Visual.",
            url: valid.url,
            source: "appbarber",
            fetchedAt: new Date().toISOString(),
          };
        }
      } else {
        return {
          ok: false,
          status: "blocked",
          httpStatus: 429,
          reason: "AppBarber retornou restrição/bloqueio público (HTTP 429). Preencha manualmente no Estúdio Visual.",
          url: valid.url,
          source: "appbarber",
          fetchedAt: new Date().toISOString(),
        };
      }
    } else if (!res.ok) {
      return {
        ok: false,
        status: "unavailable",
        httpStatus: res.status,
        reason: `Página pública do AppBarber indisponível (HTTP ${res.status}). Você pode manter o link e preencher os serviços manualmente.`,
        url: valid.url,
        source: "appbarber",
        fetchedAt: new Date().toISOString(),
      };
    } else {
      parsed = parseAppBarberPublicHtml(html, valid.url, { allowPrivateRemoteInTest });
      // SPA fallback when static HTML returned 200 OK but 0 services & 0 professionals
      if (parsed.services.length === 0 && parsed.professionals.length === 0 && canUseSpaFallback) {
        const spaFn = typeof spaCollector === "function" ? spaCollector : collectAppBarberSpaWithPlaywright;
        const spaData = await spaFn(valid.url, { timeoutMs: 12000 }).catch(() => null);
        mergeSpaIntoParsed(parsed, spaData);
      }
    }

    // Check brand correspondence without auto-confirming
    const leadTokens = normalizeTokens(lead?.nome || "");
    const remoteText = `${parsed.businessName} ${valid.slug} ${parsed.address}`.toLowerCase();
    const matchedTokens = leadTokens.filter((t) => remoteText.includes(t));
    const matchStatus = leadTokens.length === 0 || matchedTokens.length > 0 ? "matched" : "warning";
    const matchNote =
      matchStatus === "matched"
        ? "Correspondência validada com o nome/slug do estabelecimento."
        : `Atenção: o nome público retornado ("${parsed.businessName || valid.slug}") não coincidiu claramente com "${lead?.nome || ""}". Confirme antes de aplicar.`;

    return {
      ok: true,
      status: collectionStatus,
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
      matchStatus,
      matchNote,
      data: parsed,
    };
  } catch (err) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || ""));
    return {
      ok: false,
      status: isTimeout ? "network_timeout" : "unavailable",
      reason: isTimeout
        ? "Timeout ao consultar a página pública do AppBarber. Preencha manualmente ou tente novamente."
        : `Falha de rede ao consultar AppBarber (${err.message}).`,
      url: valid.url,
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
    };
  }
}

/**
 * Downloads valid AppBarber images (>= 360x360, logo >= 160x160), deduplicates by SHA-256,
 * persists to `<demoDir>/intel-raw/ab-<hash12>.jpg` and auto-approves into `intel-dossier.json`.
 */
export async function syncAppBarberAssetsToDossier({
  lead = {},
  demoDir,
  appbarberData = null,
  fetchFn = fetch,
  allowPrivateRemoteInTest = false,
} = {}) {
  if (!demoDir || !appbarberData) {
    return { ok: false, downloadedCount: 0, dossier: null, localPhotoMap: {} };
  }

  const rawDir = path.join(demoDir, "intel-raw");
  fs.mkdirSync(rawDir, { recursive: true });
  const existing = loadIntelDossier(demoDir) || {
    leadId: lead?.id || "",
    nome: lead?.nome || "",
    updatedAt: new Date().toISOString(),
    photos: [],
    commercial: { services: [], plans: [], products: [], promotions: [] },
  };
  const photos = Array.isArray(existing.photos) ? [...existing.photos] : [];
  const knownServiceNames = [
    ...(appbarberData.services || []).map((s) => s?.name || ""),
    ...(existing.commercial?.services || []).map((s) => s?.name || ""),
  ].filter(Boolean);

  for (const p of photos) {
    if (p && p.category !== "logo" && isServiceThumbnailCandidate({
      alt: p.caption,
      caption: p.caption,
      url: p.imageUrl || p.rawFile,
      width: p.width,
      height: p.height,
      knownServiceNames,
    })) {
      p.approved = false;
      p.rejected = true;
    }
  }

  const byHash = new Map(photos.filter((p) => p.sha256).map((p) => [p.sha256, p]));
  const byUrl = new Map(photos.filter((p) => p.imageUrl).map((p) => [p.imageUrl, p]));

  const candidates = [];
  if (appbarberData.logoUrl) {
    candidates.push({ imageUrl: appbarberData.logoUrl, category: "logo", caption: `${lead?.nome || "Barbearia"} Logo`, minDim: 160 });
  }
  if (appbarberData.coverUrl) {
    candidates.push({ imageUrl: appbarberData.coverUrl, category: "ambiente", caption: "Ambiente da barbearia", minDim: 360, slot: "hero" });
  }
  for (const pro of appbarberData.professionals || []) {
    if (pro?.photoUrl) {
      candidates.push({ imageUrl: pro.photoUrl, category: "equipe", caption: pro.name || "Barbeiro", minDim: 360, proId: pro.id });
    }
  }
  for (const gp of appbarberData.galleryPhotos || []) {
    if (gp?.imageUrl && !isServiceThumbnailCandidate({
      alt: gp.caption,
      caption: gp.caption,
      url: gp.imageUrl,
      knownServiceNames,
    })) {
      candidates.push({
        imageUrl: gp.imageUrl,
        category: gp.category || classifyPhotoCategory(gp.caption || "") || "cortes",
        caption: gp.caption || "",
        minDim: 360,
      });
    }
  }

  let downloadedCount = 0;
  const localPhotoMap = {};

  for (const cand of candidates) {
    if (!isValidPublicMediaUrl(cand.imageUrl, { allowPrivateRemoteInTest })) continue;
    if (byUrl.has(cand.imageUrl)) {
      const prev = byUrl.get(cand.imageUrl);
      if (cand.proId) localPhotoMap[cand.proId] = prev;
      continue;
    }
    try {
      const res = await fetchFn(cand.imageUrl, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= 0 || buf.length > 5 * 1024 * 1024) continue;
      const hash = sha256Buffer(buf);
      if (byHash.has(hash)) {
        const prev = byHash.get(hash);
        if (cand.proId) localPhotoMap[cand.proId] = prev;
        continue;
      }
      const metrics = await analyzeImageMetrics(buf);
      if (metrics.width < cand.minDim || metrics.height < cand.minDim) continue;

      const fileName = `ab-${hash.slice(0, 12)}.jpg`;
      const relPath = `intel-raw/${fileName}`;
      fs.writeFileSync(path.join(rawDir, fileName), buf);

      const entry = {
        id: `ab-${hash.slice(0, 10)}`,
        category: cand.category,
        origin: "appbarber",
        caption: cand.caption || "",
        sourceUrl: appbarberData.url || "",
        imageUrl: cand.imageUrl,
        rawFile: relPath,
        localPath: relPath,
        sha256: hash,
        width: metrics.width,
        height: metrics.height,
        format: metrics.format || "jpeg",
        capturedAt: new Date().toISOString(),
        qualityMetrics: metrics,
        ...(cand.slot ? { slot: cand.slot } : {}),
        approved: true,
        autoApproved: true,
        rejected: false,
      };
      photos.push(entry);
      byHash.set(hash, entry);
      byUrl.set(cand.imageUrl, entry);
      if (cand.proId) localPhotoMap[cand.proId] = entry;
      if (cand.category === "logo" && !existing.logo?.rawFile) {
        existing.logo = {
          sourceUrl: cand.imageUrl,
          rawFile: relPath,
          localPath: relPath,
          origin: "appbarber",
          sha256: hash,
          width: metrics.width,
          height: metrics.height,
          format: metrics.format || "jpeg",
          capturedAt: entry.capturedAt,
        };
      }
      downloadedCount += 1;
    } catch {
      // Ignore individual image download/parse failures cleanly
    }
  }

  existing.photos = photos;
  existing.updatedAt = new Date().toISOString();
  saveIntelDossier(demoDir, existing);
  return { ok: true, downloadedCount, dossier: existing, localPhotoMap };
}

export function computeSourceDivergences({ appbarberSource = null, editableContent = null } = {}) {
  const divergences = [];
  const ab = appbarberSource?.payload?.data || appbarberSource?.payload || null;
  if (!ab || typeof ab !== "object") return divergences;
  const ed = editableContent && typeof editableContent === "object" ? editableContent : {};

  if (ab.bookingUrl && ed.booking?.appbarberUrl && ab.bookingUrl !== ed.booking.appbarberUrl) {
    divergences.push({
      field: "booking.appbarberUrl",
      label: "URL do AppBarber",
      sourceValue: ab.bookingUrl,
      manualValue: ed.booking.appbarberUrl,
      source: "appbarber",
    });
  }
  if (ab.address && ed.location?.address && ab.address !== ed.location.address) {
    divergences.push({
      field: "location.address",
      label: "Endereço",
      sourceValue: ab.address,
      manualValue: ed.location.address,
      source: "appbarber",
    });
  }
  if (Array.isArray(ab.services) && ab.services.length > 0 && Array.isArray(ed.services) && ed.services.length > 0) {
    if (ab.services.length !== ed.services.length) {
      divergences.push({
        field: "services",
        label: "Catálogo de serviços",
        sourceValue: `${ab.services.length} serviço(s) coletado(s) no AppBarber`,
        manualValue: `${ed.services.length} serviço(s) personalizado(s) manualmente`,
        source: "appbarber",
      });
    }
  }
  if (Array.isArray(ab.professionals) && ab.professionals.length > 0 && Array.isArray(ed.team) && ed.team.length > 0) {
    if (ab.professionals.length !== ed.team.length) {
      divergences.push({
        field: "team",
        label: "Profissionais",
        sourceValue: `${ab.professionals.length} profissional(is) no AppBarber`,
        manualValue: `${ed.team.length} profissional(is) no editor`,
        source: "appbarber",
      });
    }
  }
  return divergences;
}

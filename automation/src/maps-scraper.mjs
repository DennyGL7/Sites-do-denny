import fs from "node:fs";
import { chromium } from "playwright-core";

const DEFAULT_CHROMIUM_PATHS = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

/**
 * Resolves a local or containerized Chromium/Chrome/Edge executable path without downloading bundled browsers.
 */
export function resolveChromiumExecutablePath(env = process.env, existsFn = fs.existsSync) {
  const configured = String(env?.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "").trim();
  if (configured && existsFn(configured)) {
    return configured;
  }
  for (const candidate of DEFAULT_CHROMIUM_PATHS) {
    if (existsFn(candidate)) {
      return candidate;
    }
  }
  return configured || "";
}

/**
 * Detects CAPTCHA, Google /sorry/ gates, or anti-bot walls so the scraper stops cleanly without bypassing.
 */
export function detectCaptchaOrBlock({ url = "", title = "", bodyText = "", hasRecaptchaFrame = false } = {}) {
  const u = String(url || "").toLowerCase();
  const t = String(title || "").toLowerCase();
  const b = String(bodyText || "").toLowerCase();

  if (hasRecaptchaFrame) return true;
  if (u.includes("/sorry/") || u.includes("consent.google.com/ml")) return true;

  const combined = `${t}\n${b}`;
  return /unusual traffic|tr[áa]fego incomum|n[ãa]o sou um rob[ôo]|recaptcha|verify you are human|detected unusual/i.test(
    combined
  );
}

/**
 * Parses common Google Maps Brazil address strings into bairro, cidade, and estado.
 */
export function parseBrazilAddress(address, fallbackCity = "") {
  const raw = String(address || "").replace(/^Endereço:\s*/i, "").trim();
  if (!raw) {
    return { bairro: null, cidade: fallbackCity || null, estado: "SP" };
  }

  // Pattern: "Rua X, 123 - Bairro, Cidade - SP, 13000-000"
  const stateMatch = raw.match(/,\s*([^,-]+?)\s*-\s*([A-Z]{2})(?:\s*,|\s*$)/);
  const cidade = stateMatch ? stateMatch[1].trim() : fallbackCity || null;
  const estado = stateMatch ? stateMatch[2].trim() : "SP";

  let bairro = null;
  const partsBeforeCity = stateMatch ? raw.slice(0, stateMatch.index) : raw;
  const dashIdx = partsBeforeCity.lastIndexOf(" - ");
  if (dashIdx !== -1) {
    const candidateBairro = partsBeforeCity.slice(dashIdx + 3).trim();
    if (candidateBairro && candidateBairro.length <= 60) {
      bairro = candidateBairro;
    }
  }

  return { bairro, cidade, estado };
}

/**
 * Extracts a deterministic place identifier from a Google Maps place URL.
 */
export function extractPlaceIdFromUrl(url) {
  const raw = String(url || "");
  const chijMatch = raw.match(/!(?:1s|16s)(ChIJ[a-zA-Z0-9_-]+)/);
  if (chijMatch) return chijMatch[1];

  const hexMatch = raw.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i);
  if (hexMatch) return `gmaps-${hexMatch[1].toLowerCase()}`;

  const pathMatch = raw.match(/\/maps\/place\/([^/?]+)/);
  if (pathMatch) {
    return `gmaps-${decodeURIComponent(pathMatch[1])
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)}`;
  }

  return "";
}

/**
 * Maps Portuguese/English Google Maps closure labels into business_status.
 */
export function isClosedStatusText(text) {
  const s = String(text || "");
  if (/permanentemente fechado|permanently closed/i.test(s)) {
    return "CLOSED_PERMANENTLY";
  }
  if (/fechado temporariamente|temporarily closed/i.test(s)) {
    return "CLOSED_TEMPORARILY";
  }
  return "OPERATIONAL";
}

/**
 * Parses rating and review count from Google Maps text (e.g., "4,8 (64)" or "4,9 estrelas 120 avaliações").
 */
export function parseRatingAndReviews(text) {
  const raw = String(text || "").replace(/\u00a0/g, " ").trim();
  if (!raw) return { rating: null, review_count: 0 };

  let rating = null;
  let reviewCount = 0;

  const ratingMatch = raw.match(/([1-5][.,][0-9])\s*(?:estrelas?|stars?|\(|$)/i);
  if (ratingMatch) {
    rating = Number.parseFloat(ratingMatch[1].replace(",", "."));
  }

  const parenCountMatch = raw.match(/\(([0-9][0-9.]*)\)/);
  if (parenCountMatch) {
    reviewCount = Number.parseInt(parenCountMatch[1].replace(/\./g, ""), 10) || 0;
  } else {
    const revMatch = raw.match(/([0-9][0-9.]*)\s*(?:avalia[çc][õo]es|reviews?|coment[áa]rios)/i);
    if (revMatch) {
      reviewCount = Number.parseInt(revMatch[1].replace(/\./g, ""), 10) || 0;
    }
  }

  return {
    rating: Number.isFinite(rating) ? rating : null,
    review_count: Number.isFinite(reviewCount) ? reviewCount : 0,
  };
}

/** Default strategic SP cities (interior / polo). */
export const DEFAULT_TARGET_CITIES = ["Indaiatuba, SP", "Campinas, SP", "Jundiaí, SP", "São José dos Campos, SP", "Ribeirão Preto, SP", "Sorocaba, SP"];

/** Ensures "City, UF" format; defaults to SP when no state is given. */
function withState(city) {
  const c = String(city || "").trim();
  return /,\s*[A-Za-z]{2}$/.test(c) ? c : `${c}, SP`;
}

/**
 * Builds Google Maps search queries for target SP cities and niche ('barbearia' | 'delivery').
 */
export function buildMapsQueries({ cities = [], query = "", niche = "barbearia", segment = "", subcategoria = "", termosBusca = [] } = {}) {
  const list = Array.isArray(cities) && cities.length > 0 ? cities : DEFAULT_TARGET_CITIES;
  const trimmedQuery = String(query || "").trim();
  if (trimmedQuery) {
    // Se a query já especifica cidade ("em ..."), respeita; caso contrário, ancora nas cidades ativas de SP.
    if (/\bem\s+\S+/i.test(trimmedQuery)) return [trimmedQuery];
    return list.map((city) => `${trimmedQuery} em ${withState(String(city || "").trim())}`);
  }
  const normalizedNiche = String(niche || "").toLowerCase().trim();
  const normalizedSub = String(subcategoria || segment || "").toLowerCase().trim();

  // Quando há subcategoria específica (ex.: sushi) ou termosBusca explícitos, NUNCA cair no genérico pizzaria/hamburgueria
  if (Array.isArray(termosBusca) && termosBusca.length > 0) {
    const queries = [];
    for (const city of list) {
      const loc = withState(String(city || "").trim());
      for (const term of termosBusca.slice(0, 3)) {
        const cleanTerm = String(term || "").trim();
        if (cleanTerm) queries.push(`${cleanTerm} em ${loc}`);
      }
    }
    if (queries.length > 0) return queries;
  }

  if (normalizedSub === "sushi") {
    const queries = [];
    for (const city of list) {
      const loc = withState(String(city || "").trim());
      queries.push(`sushi em ${loc}`);
      queries.push(`restaurante japonês em ${loc}`);
      queries.push(`temakeria em ${loc}`);
    }
    return queries;
  }

  if (normalizedNiche === "delivery") {
    const queries = [];
    for (const city of list) {
      const c = String(city || "").trim();
      const loc = withState(c);
      queries.push(`pizzaria em ${loc}`);
      queries.push(`hamburgueria em ${loc}`);
    }
    return queries;
  }

  if (normalizedNiche === "landing") {
    const segmentMap = {
      eletricista: "eletricista",
      encanador: "encanador",
      assistencia: "assistência técnica",
      oficina: "oficina mecânica",
      limpeza: "serviço de limpeza",
    };
    const segKey = String(segment || "")
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();
    const terms = segmentMap[segKey] ? [segmentMap[segKey]] : Object.values(segmentMap);
    const queries = [];
    for (const city of list) {
      const c = String(city || "").trim();
      const loc = withState(c);
      for (const term of terms) {
        queries.push(`${term} em ${loc}`);
      }
    }
    return queries;
  }

  return list.map((city) => `barbearia em ${withState(String(city || "").trim())}`);
}

function slugifyLocal(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkPageForCaptcha(page) {
  const hasRecaptchaFrame = await page
    .locator('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]')
    .count()
    .catch(() => 0);
  const title = await page.title().catch(() => "");
  const bodyText = await page
    .evaluate(() => (document.body ? document.body.innerText.slice(0, 2500) : ""))
    .catch(() => "");
  return detectCaptchaOrBlock({
    url: page.url(),
    title,
    bodyText,
    hasRecaptchaFrame: hasRecaptchaFrame > 0,
  });
}

async function extractPlaceDetailsFromPage(page, fallbackCity = "", niche = "barbearia") {
  const data = await page.evaluate(() => {
    const mainPane = document.querySelector('div[role="main"]');
    if (!mainPane) return null;

    const h1 = mainPane.querySelector("h1.DUwDvf") || mainPane.querySelector("h1");
    const nome = h1 ? h1.textContent.trim() : "";

    const catBtn = mainPane.querySelector("button.DkEaL") || mainPane.querySelector('button[jsaction*="category"]');
    const category = catBtn ? catBtn.textContent.trim() : "";

    const addrBtn = mainPane.querySelector('button[data-item-id="address"]');
    const enderecoRaw = addrBtn
      ? addrBtn.getAttribute("aria-label") || addrBtn.textContent || ""
      : "";

    // Strictly capture phone from the main establishment info card, never from reviews or free text
    const phoneBtn = mainPane.querySelector('button[data-item-id^="phone:tel:"]');
    const phoneDataId = phoneBtn ? phoneBtn.getAttribute("data-item-id") || "" : "";
    const phoneLabel = phoneBtn ? phoneBtn.getAttribute("aria-label") || phoneBtn.textContent || "" : "";

    const siteEl =
      mainPane.querySelector('a[data-item-id="authority"]') ||
      mainPane.querySelector('button[data-item-id="authority"]');
    let websiteUri = "";
    if (siteEl) {
      websiteUri = siteEl.getAttribute("href") || siteEl.getAttribute("aria-label") || siteEl.textContent || "";
    }

    const mainText = mainPane.innerText.slice(0, 3000);

    const ratingSpan = mainPane.querySelector('div.F7nice');
    const ratingText = ratingSpan ? ratingSpan.textContent.trim() : "";

    const igLinkEl = mainPane.querySelector('a[href*="instagram.com"]');
    const instagramHref = igLinkEl ? igLinkEl.getAttribute("href") || "" : "";

    const imgEls = Array.from(
      mainPane.querySelectorAll('button[jsaction*="heroHeaderImage"] img, img[src*="googleusercontent.com"]')
    );
    const photoUrls = [];
    for (const img of imgEls) {
      let src = img.getAttribute("src") || "";
      if (!src || !src.includes("googleusercontent.com")) continue;
      if (/streetviewpixels|maps\.gstatic|favicon/i.test(src)) continue;
      src = src.replace(/=[ws]\d+[^"'\s]*/i, "=w1200-h800-k-no");
      if (!photoUrls.includes(src)) {
        photoUrls.push(src);
      }
      if (photoUrls.length >= 6) break;
    }

    return {
      nome,
      category,
      enderecoRaw,
      phoneDataId,
      phoneLabel,
      websiteUri,
      mainText,
      ratingText,
      instagramHref,
      photoUrls,
    };
  });

  if (!data || !data.nome) return null;

  const endereco = data.enderecoRaw.replace(/^Endereço:\s*/i, "").trim() || null;
  const { bairro, cidade, estado } = parseBrazilAddress(endereco, fallbackCity);

  let rawPhone = data.phoneDataId.replace(/^phone:tel:/i, "").trim();
  if (!rawPhone) {
    rawPhone = data.phoneLabel.replace(/^Telefone:\s*/i, "").trim();
  }
  const whatsappFormatado = data.phoneLabel.replace(/^Telefone:\s*/i, "").trim() || rawPhone;

  let websiteUri = String(data.websiteUri || "").replace(/^Website:\s*/i, "").trim();
  if (websiteUri && !/^https?:\/\//i.test(websiteUri) && websiteUri.includes(".")) {
    websiteUri = `https://${websiteUri}`;
  }
  if (!websiteUri) websiteUri = null;

  const businessStatus = isClosedStatusText(data.mainText);
  const { rating, review_count } = parseRatingAndReviews(data.ratingText || data.mainText);
  const placeId = extractPlaceIdFromUrl(page.url()) || `gmaps-${slugifyLocal(data.nome)}`;

  const isDelivery = String(niche || "").toLowerCase() === "delivery";
  return {
    id: slugifyLocal(data.nome) || placeId,
    place_id: placeId,
    nome: data.nome,
    cidade: cidade || fallbackCity || null,
    bairro,
    estado,
    endereco,
    nicho: isDelivery ? "Alimentacao" : "Beleza",
    subnicho: data.category || (isDelivery ? "Pizzaria / Hamburgueria" : "Barbearia"),
    niche: isDelivery ? "delivery" : "barbearia",
    primaryType: data.category || (isDelivery ? "restaurant" : "barber_shop"),
    whatsapp: rawPhone,
    whatsapp_formatado: whatsappFormatado,
    phone_source: rawPhone ? "Google Maps (cartão principal)" : null,
    websiteUri,
    instagram:
      data.instagramHref ||
      (websiteUri && websiteUri.includes("instagram.com") ? websiteUri : null),
    photo_urls: Array.isArray(data.photoUrls) ? data.photoUrls : [],
    reviews_text: data.mainText ? data.mainText.slice(0, 1800) : null,
    business_status: businessStatus,
    rating,
    review_count,
    fonte_dados: "Google Maps Web (Playwright)",
    is_simulated: 0,
  };
}

function inferCityFromQuery(q, cities = []) {
  const qNorm = String(q || "").toLowerCase();
  for (const c of cities) {
    if (c && qNorm.includes(String(c).toLowerCase())) {
      return String(c).replace(/,\s*[A-Za-z]{2}$/, "");
    }
  }
  return Array.isArray(cities) && cities.length === 1 ? String(cities[0]).replace(/,\s*[A-Za-z]{2}$/, "") : "";
}

/**
 * Scrapes Google Maps Web directly using Playwright (100% free, zero API keys/billing)
 * until `targetCount` qualified leads are collected or queries are exhausted.
 */
export async function scrapeGoogleMapsLeads({
  cities = DEFAULT_TARGET_CITIES,
  query = "",
  niche = "barbearia",
  targetCount = 10,
  shouldAcceptCandidate = null,
  headless = true,
  maxLinksPerQuery = 35,
  executablePath = "",
} = {}) {
  const execPath = executablePath || resolveChromiumExecutablePath();
  if (!execPath) {
    return {
      ok: false,
      blockedByCaptcha: false,
      error: "chromium_not_found",
      message: "Nenhum executável do Chromium/Chrome/Edge foi encontrado para rodar o Playwright.",
      candidates: [],
      queriesRun: [],
    };
  }

  const queries = buildMapsQueries({ cities, query, niche });
  const candidates = [];
  const seenPlaceUrls = new Set();
  const queriesRun = [];
  let acceptedCount = 0;

  let browser;
  try {
    browser = await chromium.launch({
      executablePath: execPath,
      headless,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--lang=pt-BR",
      ],
    });

    const context = await browser.newContext({
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      viewport: { width: 1366, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    });

    const page = await context.newPage();

    for (let qi = 0; qi < queries.length; qi += 1) {
      if (acceptedCount >= targetCount) break;

      const q = queries[qi];
      const fallbackCity = inferCityFromQuery(q, cities);
      queriesRun.push(q);

      const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(q)}?hl=pt-BR`;
      await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await sleep(1800);

      if (await checkPageForCaptcha(page)) {
        return {
          ok: false,
          blockedByCaptcha: true,
          error: "captcha_detected",
          message: "Google Maps apresentou verificação anti-robô (CAPTCHA). Execução interrompida sem burlar.",
          candidates,
          queriesRun,
        };
      }

      // Handle Google consent button if shown on EU/clean IP (not a CAPTCHA)
      const consentBtn = page.locator('button:has-text("Aceitar tudo"), button:has-text("Accept all")').first();
      if ((await consentBtn.count().catch(() => 0)) > 0) {
        await consentBtn.click().catch(() => {});
        await sleep(1200);
      }

      // Scroll results feed to collect place URLs
      const feed = page.locator('div[role="feed"]').first();
      await page.waitForSelector('a[href*="/maps/place/"]', { timeout: 12000 }).catch(() => {});

      for (let s = 0; s < 6; s += 1) {
        const countNow = await page.locator('a[href*="/maps/place/"]').count().catch(() => 0);
        if (countNow >= maxLinksPerQuery) break;
        if ((await feed.count().catch(() => 0)) > 0) {
          await feed.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          }).catch(() => {});
          await sleep(1000);
        } else {
          break;
        }
      }

      const hrefs = await page
        .locator('a[href*="/maps/place/"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute("href")).filter(Boolean))
        .catch(() => []);

      const uniqueLinks = [];
      for (const h of hrefs) {
        const cleanUrl = h.startsWith("http") ? h : `https://www.google.com${h}`;
        const key = cleanUrl.split("?")[0];
        if (!seenPlaceUrls.has(key)) {
          seenPlaceUrls.add(key);
          uniqueLinks.push(cleanUrl);
        }
        if (uniqueLinks.length >= maxLinksPerQuery) break;
      }

      for (const placeUrl of uniqueLinks) {
        if (acceptedCount >= targetCount) break;

        await page.goto(placeUrl, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
        await sleep(1000);

        if (await checkPageForCaptcha(page)) {
          return {
            ok: false,
            blockedByCaptcha: true,
            error: "captcha_detected",
            message: "Google Maps apresentou verificação anti-robô (CAPTCHA). Execução interrompida sem burlar.",
            candidates,
            queriesRun,
          };
        }

        await page.waitForSelector("h1", { timeout: 8000 }).catch(() => {});
        const cand = await extractPlaceDetailsFromPage(page, fallbackCity, niche);
        if (!cand) continue;

        candidates.push(cand);
        if (typeof shouldAcceptCandidate === "function") {
          if (await shouldAcceptCandidate(cand)) {
            acceptedCount += 1;
          }
        } else {
          acceptedCount += 1;
        }
      }
    }

    return {
      ok: true,
      blockedByCaptcha: false,
      candidates,
      queriesRun,
    };
  } catch (err) {
    return {
      ok: false,
      blockedByCaptcha: false,
      error: "scraper_error",
      message: err.message,
      candidates,
      queriesRun,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

export async function scrapeGoogleMapsBarbershops(opts = {}) {
  return scrapeGoogleMapsLeads({ ...opts, niche: opts?.niche || "barbearia" });
}

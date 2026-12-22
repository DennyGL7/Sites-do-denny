import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { isBlockedRemoteHost } from "./logo-palette.mjs";
import { analyzeImageMetrics, enhanceAndBuildResponsiveAssets, sha256Buffer } from "./photo-enhancer.mjs";
import { resolveChromiumExecutablePath } from "./maps-scraper.mjs";
import { isServiceThumbnailCandidate } from "./appbarber.mjs";

export const INTEL_CATEGORIES = [
  "cortes",
  "equipe",
  "produtos",
  "ambiente",
  "atendimento",
  "flyer",
  "horarios",
  "informativo",
  "logo",
  "outros",
  "barbas",
  "transformacoes",
  "experiencia",
];

export const ALLOWED_UPLOAD_ORIGINS = [
  "clipboard",
  "file_upload",
  "drag_drop",
  "instagram",
  "instagram_clipboard",
  "client_upload",
  "manual_import",
];

function sanitizeMediaCategory(rawCategory, fallback = "outros") {
  const clean = String(rawCategory || "").trim().toLowerCase();
  if (!clean || ["clipboard", "file_upload", "drag_drop", "instagram_clipboard", "client_upload", "manual_import"].includes(clean)) {
    return INTEL_CATEGORIES.includes(fallback) ? fallback : "outros";
  }
  if (clean === "produto" || clean === "product") return "produtos";
  if (clean === "barbeiro" || clean === "team") return "equipe";
  return INTEL_CATEGORIES.includes(clean) ? clean : (INTEL_CATEGORIES.includes(fallback) ? fallback : "outros");
}
export const ALLOWED_IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
export const MAX_UPLOAD_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;

export function normalizeInstagramProfile(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw || raw === "-") return null;

  if (/^@[a-z0-9._]{2,35}$/i.test(raw) && !raw.includes("..")) {
    const handle = raw.slice(1).toLowerCase();
    return { handle: `@${handle}`, url: `https://www.instagram.com/${handle}/` };
  }
  if (/^[a-z0-9._]{2,35}$/i.test(raw) && !raw.includes("..") && !/^(www\.)?instagram\.com$/i.test(raw)) {
    const handle = raw.toLowerCase();
    return { handle: `@${handle}`, url: `https://www.instagram.com/${handle}/` };
  }

  try {
    const withScheme = /^(www\.)?instagram\.com\//i.test(raw) ? `https://${raw}` : raw;
    const u = new URL(withScheme);
    const host = u.hostname.toLowerCase();
    if (!/(^|\.)instagram\.com$/i.test(host)) return null;
    const seg = u.pathname.split("/").filter(Boolean)[0] || "";
    if (!seg || /^(p|reel|reels|tv|stories|explore|accounts|direct|share)$/i.test(seg)) return null;
    if (!/^[a-z0-9._]{2,35}$/i.test(seg) || seg.includes("..")) return null;
    const cleanHandle = seg.toLowerCase();
    return { handle: `@${cleanHandle}`, url: `https://www.instagram.com/${cleanHandle}/` };
  } catch {
    return null;
  }
}

export function validateAndNormalizeInstagramInput(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) {
    return { ok: false, error: "empty_instagram_input", message: "Informe um @usuário ou URL de perfil do Instagram." };
  }
  try {
    const withScheme = /^(www\.)?instagram\.com\//i.test(raw) ? `https://${raw}` : raw;
    if (/^https?:\/\//i.test(withScheme)) {
      const u = new URL(withScheme);
      if (!/(^|\.)instagram\.com$/i.test(u.hostname.toLowerCase())) {
        return { ok: false, error: "invalid_instagram_domain", message: "O link informado não pertence ao domínio instagram.com." };
      }
      const seg = u.pathname.split("/").filter(Boolean)[0] || "";
      if (/^(p|reel|reels|tv|stories|explore|accounts|direct|share)$/i.test(seg)) {
        return { ok: false, error: "invalid_instagram_route", message: `Links de /${seg}/ não são perfis. Informe a URL do perfil (ex.: instagram.com/suabarbearia).` };
      }
    }
  } catch {
    // Fall through to normalizeInstagramProfile
  }
  const prof = normalizeInstagramProfile(raw);
  if (!prof) {
    return {
      ok: false,
      error: "invalid_instagram_input",
      message: "Formato inválido. Use @usuario, usuario ou https://www.instagram.com/usuario/.",
    };
  }
  return { ok: true, handle: prof.handle, url: prof.url };
}

export function classifyPhotoCategory(text = "") {
  const t = String(text || "").toLowerCase();
  if (/hor[áa]rio\s+de\s+funcionamento|seg\s*(?:a|à)\s*s[áa]b|domingo\s+\d{1,2}h|\d{1,2}h\s*[àa]s\s*\d{1,2}h/.test(t)) return "horarios";
  if (/promo[çc][ãa]o|tabela\s+de\s+pre[çc]o|agende\s+j[áa]|desconto|combo\s+especial/.test(t)) return "flyer";
  if (/nosso\s+contato|aviso|whatsapp|endere[çc]o|pix\b/.test(t)) return "informativo";
  if (/antes\s*e\s*depois|transforma[çc][ãa]o|mudan[çc]a|antes\/depois/.test(t)) return "transformacoes";
  if (/barba|barboterapia|navalha|bigode|toalha\s*quente/.test(t)) return "barbas";
  if (/pomada|pasta\s+black|pasta\s+premium|balm|[óo]leo|shampoo|minoxidil|t[ôo]nico\s+capilar|produto|150g|120ml/.test(t)) return "produtos";
  if (/barbeiro|equipe|time|profissional|staff|fundador/.test(t)) return "equipe";
  if (/espa[çc]o|ambiente|cadeiras|bancada|fachada|loja|sal[ãa]o/.test(t)) return "ambiente";
  if (/atendimento|experi[êe]ncia|atendendo|cliente\s+na\s+cadeira/.test(t)) return "atendimento";
  if (/corte|degrad[êe]|fade|tesoura|pezinho/.test(t)) return "cortes";
  return "outros";
}

export function extractEntitiesFromText(text = "") {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) {
    return { foundedYear: "", hoursText: "", barberNames: [], productNames: [] };
  }

  const yearMatch = raw.match(/\bdesde\s+(19\d{2}|20[0-2]\d)\b/i);
  const foundedYear = yearMatch ? yearMatch[1] : "";

  const hoursMatches = raw.match(/(?:seg(?:unda)?(?:\s*(?:a|à|-)\s*s[áa]b(?:ado)?)?|domingo|s[áa]bado|ter[çc]a|quarta|quinta|sexta)[^.;\n]{0,45}\d{1,2}\s*h(?:\d{2})?\s*(?:[àa]s|-|a)\s*\d{1,2}\s*h(?:\d{2})?/gi) || [];
  const hoursText = Array.from(new Set(hoursMatches.map((h) => h.trim()))).join(" · ");

  const barberNames = [];
  const barberRe = /\bbarbeiro\s+([A-ZÀ-Ú][a-zà-ú]{2,24}(?:\s+[A-ZÀ-Ú][a-zà-ú]{2,20})?)/gi;
  let bm;
  while ((bm = barberRe.exec(raw)) !== null) {
    const candidate = bm[1].trim();
    if (candidate && !/^(da|do|de|e|profissional)$/i.test(candidate) && !barberNames.includes(candidate)) {
      barberNames.push(candidate);
    }
  }

  const productNames = [];
  const prodRe = /\b(?:pomada\s+modeladora|pasta\s+black\s+premium|pasta\s+premium|kit\s+minoxidil|minoxidil|t[ôo]nico\s+capilar|balm\s+para\s+barba|[óo]leo\s+para\s+barba)[^.!?\n]{0,45}/gi;
  let pm;
  while ((pm = prodRe.exec(raw)) !== null) {
    const cleanProd = pm[0].replace(/\s+(?:oferece|proporciona|é\s+uma|auxilia)\b.*$/i, "").trim();
    if (cleanProd.length >= 5 && !productNames.includes(cleanProd)) {
      productNames.push(cleanProd);
    }
  }

  return { foundedYear, hoursText, barberNames, productNames };
}

/**
 * Analyzes local pixel/band/entropy signals via Sharp to distinguish real photography
 * from graphic flyers, text-heavy Story cards, and logos without external dependencies.
 */
export async function analyzeImageVisualSignals(bufferOrPath) {
  try {
    const input = Buffer.isBuffer(bufferOrPath) ? bufferOrPath : fs.readFileSync(bufferOrPath);
    const meta = await sharp(input).metadata();
    const width = Math.max(1, Number(meta.width || 1));
    const height = Math.max(1, Number(meta.height || 1));
    const aspectRatio = Number((width / height).toFixed(3));
    const stats = await sharp(input).stats();
    const entropy = Number((stats.entropy || 0).toFixed(3));

    const chStds = (stats.channels || []).slice(0, 3).map((c) => Number(c.stdev || 0));
    const avgStd = chStds.length ? chStds.reduce((a, b) => a + b, 0) / chStds.length : 0;

    // Sample top 22% and bottom 28% bands to detect flat graphic banners / Story text boxes
    const topH = Math.max(10, Math.round(height * 0.22));
    const botTop = Math.max(0, Math.round(height * 0.72));
    const botH = Math.max(10, height - botTop);

    const [topStats, botStats] = await Promise.all([
      sharp(input).extract({ left: 0, top: 0, width, height: topH }).stats(),
      sharp(input).extract({ left: 0, top: botTop, width, height: botH }).stats(),
    ]);
    const bandStd = (st) => {
      const ch = (st.channels || []).slice(0, 3);
      return ch.length ? Number((ch.reduce((a, c) => a + Number(c.stdev || 0), 0) / ch.length).toFixed(2)) : 99;
    };
    const topBandStd = bandStd(topStats);
    const bottomBandStd = bandStd(botStats);

    const isGraphicArt = Boolean(
      entropy < 5.3 ||
      (topBandStd < 22 && bottomBandStd < 38) ||
      (meta.hasAlpha && avgStd < 75)
    );

    return {
      ok: true,
      width,
      height,
      aspectRatio,
      hasAlpha: Boolean(meta.hasAlpha),
      entropy,
      avgStd: Number(avgStd.toFixed(2)),
      topBandStd,
      bottomBandStd,
      isGraphicArt,
    };
  } catch {
    return {
      ok: false,
      width: 0,
      height: 0,
      aspectRatio: 1,
      hasAlpha: false,
      entropy: 0,
      avgStd: 0,
      topBandStd: 0,
      bottomBandStd: 0,
      isGraphicArt: false,
    };
  }
}

/**
 * Classifies an image semantically using Sharp visual signals + optional OCR/multimodal text extraction.
 * Never invents text, names or categories when content is illegible.
 */
export async function classifyImageWithSemantics({
  bufferOrPath,
  caption = "",
  filename = "",
  hintCategory = "",
  ocrResult = null,
  geminiApiKey = "",
  geminiModel = "gemini-2.5-flash",
  fetchFn = fetch,
} = {}) {
  const visualSignals = await analyzeImageVisualSignals(bufferOrPath);
  let extractedText = String(ocrResult?.extractedText || "").trim();
  let ocrCategory = String(ocrResult?.category || "").trim().toLowerCase();
  let ocrDescription = String(ocrResult?.description || "").trim();
  let ocrGraphic = typeof ocrResult?.isGraphicArt === "boolean" ? ocrResult.isGraphicArt : null;

  if (!extractedText && geminiApiKey && bufferOrPath) {
    try {
      const buf = Buffer.isBuffer(bufferOrPath) ? bufferOrPath : fs.readFileSync(bufferOrPath);
      const mime = buf[0] === 0x89 ? "image/png" : "image/jpeg";
      const b64 = buf.toString("base64");
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiApiKey },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts: [
              {
                text: "Analise esta imagem de barbearia. Responda apenas JSON com: category (uma de: cortes, equipe, produtos, ambiente, atendimento, flyer, horarios, informativo, logo, outros), isGraphicArt (boolean), extractedText (texto visível exato na imagem ou vazio), description (descrição curta e fiel em português). Nunca invente texto ou nomes.",
              },
              { inlineData: { mimeType: mime, data: b64 } },
            ],
          }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const json = await res.json();
        const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = JSON.parse(rawText);
        if (parsed?.extractedText) extractedText = String(parsed.extractedText).trim();
        if (parsed?.category) ocrCategory = String(parsed.category).trim().toLowerCase();
        if (parsed?.description) ocrDescription = String(parsed.description).trim();
        if (typeof parsed?.isGraphicArt === "boolean") ocrGraphic = parsed.isGraphicArt;
      }
    } catch {
      // Fallback cleanly to local Sharp + caption analysis
    }
  }

  const combinedText = [caption, filename, extractedText].filter(Boolean).join(" ").trim();
  const isGenericCaption = /^(image|img|photo|foto|clipboard|screenshot)$/i.test(String(caption || "").trim());
  const textSignals = isGenericCaption ? extractedText : combinedText;
  const detectedEntities = extractEntitiesFromText(extractedText || textSignals);
  const isGraphicArt = ocrGraphic !== null ? ocrGraphic : visualSignals.isGraphicArt;

  let category = "outros";
  let confidence = "baixa";
  let source = extractedText ? "ocr+visual" : "visual_signals";

  if (hintCategory === "logo") {
    category = "logo";
    confidence = "alta";
    source = "hint+visual";
  } else if (INTEL_CATEGORIES.includes(ocrCategory) && ocrCategory !== "outros") {
    category = ocrCategory;
    confidence = "alta";
  } else if (textSignals) {
    const byText = classifyPhotoCategory(textSignals);
    if (byText !== "outros") {
      category = byText;
      confidence = extractedText ? "alta" : "media";
      source = extractedText ? "ocr+text" : "caption_text";
    }
  }

  // Visual guardrails when text is absent or ambiguous
  if (category === "outros" && visualSignals.ok) {
    if (isGraphicArt) {
      category = visualSignals.aspectRatio > 1.25 && visualSignals.entropy < 4.5 ? "logo" : "flyer";
      confidence = "media";
    } else if (hintCategory && INTEL_CATEGORIES.includes(hintCategory) && hintCategory !== "outros") {
      category = hintCategory;
      confidence = "media";
      source = "hint+photo";
    }
  }

  // Prevent real flyer/schedule graphics from leaking into `cortes`
  if (category === "cortes" && isGraphicArt && !/antes\s*e\s*depois/i.test(textSignals)) {
    category = detectedEntities.hoursText ? "horarios" : "flyer";
    confidence = "media";
  }

  const description = ocrDescription || (
    category === "horarios" && detectedEntities.hoursText
      ? `Horário de funcionamento: ${detectedEntities.hoursText}`
      : category === "equipe" && detectedEntities.barberNames.length > 0
        ? `Profissional: ${detectedEntities.barberNames.join(", ")}`
        : category === "produtos" && detectedEntities.productNames.length > 0
          ? `Produto: ${detectedEntities.productNames[0]}`
          : ""
  );

  return {
    category,
    isGraphicArt,
    description,
    extractedText,
    detectedEntities,
    confidence,
    source,
    visualSignals,
  };
}

function isDateRecent(publishedAt, maxDays = 180) {
  if (!publishedAt) return false;
  const ts = Date.parse(publishedAt);
  if (!Number.isFinite(ts)) return false;
  const diffDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= maxDays;
}

function parsePriceValue(text) {
  const m = String(text || "").match(/R\$\s*(\d+(?:[.,]\d{1,2})?)/i);
  if (!m) return { price: null, priceText: "" };
  const num = Number(m[1].replace(",", "."));
  return {
    price: Number.isFinite(num) ? num : null,
    priceText: `R$ ${m[1].replace(".", ",")}`,
  };
}

const IRRELEVANT_COMMERCIAL_RE =
  /sele[çc][ãa]o|copa\b|palpite|bol[ãa]o|placar|oitavas|quartas|semifinal|sorteio|ganhador|acertador|pr[êe]mio\s+final|ranking|encerramos\s+por\s+aqui|campanha|feriado|recesso|voltamos\s+em|n[ãa]o\s+abriremos|seguidores,\s+seguindo|veja\s+as\s+fotos\s+e\s+v[íi]deos|onde\s+.{3,40}\s+encontra|bem[\s-]vindo|link\s+na\s+bio|clique\s+no\s+link|experi[êe]ncia\s+[úu]nica/i;

export function isRelevantCommercialText(line = "") {
  const raw = String(line || "").trim();
  if (raw.length < 4) return false;
  if (/^[#@]/.test(raw)) return false;
  const hashCount = (raw.match(/#[a-z0-9_]+/gi) || []).length;
  if (hashCount >= 2) return false;
  if (IRRELEVANT_COMMERCIAL_RE.test(raw)) return false;
  const hasPrice = /R\$\s*\d+/i.test(raw);
  if (!hasPrice && /!\s*$/.test(raw)) return false;
  if (!hasPrice && raw.length > 125) return false;
  return true;
}

/**
 * Extracts services, prices, plans/subscriptions, products and promotions strictly from real text.
 * Never invents prices; marks undated or old prices/promos with needsConfirmation: true.
 * Filters out sports pools, giveaways, hashtags, holiday notices and generic non-commercial captions.
 */
export function extractCommercialFromText({ text = "", sourceUrl = "", publishedAt = null } = {}) {
  const result = {
    services: [],
    plans: [],
    products: [],
    promotions: [],
  };
  const lines = String(text || "")
    .split(/\r?\n|[|•·]/)
    .map((s) => s.replace(/\s+#[a-z0-9_]+/gi, "").trim())
    .filter((s) => isRelevantCommercialText(s));

  const recent = isDateRecent(publishedAt);

  for (const line of lines) {
    const { price, priceText } = parsePriceValue(line);
    const hasPrice = price !== null;

    if (/plano|assinatura|clube|mensal|ilimitad/i.test(line)) {
      result.plans.push({
        content: line,
        price,
        priceText: priceText || "Consulte valores",
        category: "planos",
        sourceUrl,
        publishedAt,
        confidence: hasPrice && recent ? "high" : "medium",
        needsConfirmation: !recent || !hasPrice,
        confirmed: false,
      });
      continue;
    }

    if (/promo[çc][ãa]o|desconto|combo\s+especial|ter[çc]a|quarta|quinta|off\b|%/i.test(line)) {
      result.promotions.push({
        content: line,
        price,
        priceText: priceText || "Consulte condições",
        category: "promocoes",
        sourceUrl,
        publishedAt,
        confidence: recent ? "medium" : "low",
        needsConfirmation: !recent,
        confirmed: false,
      });
      continue;
    }

    if (/pomada|balm|[óo]leo\s+para\s+barba|shampoo|gel\b|cera\b|kit\b|produto/i.test(line)) {
      result.products.push({
        content: line,
        price,
        priceText: priceText || "Consulte valores",
        category: "produtos",
        sourceUrl,
        publishedAt,
        confidence: hasPrice ? "medium" : "low",
        needsConfirmation: !recent || !hasPrice,
        confirmed: false,
      });
      continue;
    }

    if (/corte|degrad[êe]|fade|barba|barboterapia|pezinho|sobrancelha|selagem|platinado|luzes|combo/i.test(line)) {
      result.services.push({
        content: line,
        price,
        priceText: priceText || "Consulte valores",
        category: "servicos",
        sourceUrl,
        publishedAt,
        confidence: hasPrice && recent ? "high" : hasPrice ? "medium" : "low",
        needsConfirmation: !recent || !hasPrice,
        confirmed: false,
      });
    }
  }

  return result;
}

function emptyDossier(lead, profile = null) {
  const prof = profile || {
    handle: "",
    url: "",
    accessible: false,
    accessStatus: "not_configured",
    accessNote: "Perfil do Instagram ainda não informado ou coletado.",
    bio: "",
  };
  return {
    leadId: lead?.id || "",
    nome: lead?.nome || "",
    updatedAt: new Date().toISOString(),
    access_status: prof.accessStatus || "not_configured",
    limitation_reason: prof.accessible ? "" : (prof.accessNote || ""),
    profile: prof,
    logo: null,
    photos: [],
    commercial: {
      services: [],
      plans: [],
      products: [],
      promotions: [],
    },
  };
}

export function loadIntelDossier(demoDir) {
  if (!demoDir) return null;
  const p = path.join(demoDir, "intel-dossier.json");
  if (!fs.existsSync(p)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    if (parsed?.commercial && typeof parsed.commercial === "object") {
      for (const k of ["services", "plans", "products", "promotions"]) {
        if (Array.isArray(parsed.commercial[k])) {
          parsed.commercial[k] = parsed.commercial[k].filter(
            (item) => item?.confirmed === true || isRelevantCommercialText(item?.content || "")
          );
        }
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveIntelDossier(demoDir, dossier) {
  fs.mkdirSync(demoDir, { recursive: true });
  const p = path.join(demoDir, "intel-dossier.json");
  fs.writeFileSync(p, `${JSON.stringify(dossier, null, 2)}\n`, "utf8");
  return p;
}

function parseInstagramPublicHtml(html, profileUrl) {
  const titleMatch = html.match(/<title>(.*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : "";
  const ogTitleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const ogImgMatch =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const ogDescMatch =
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i);

  const decodeEntities = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&#064;|&#64;/g, "@").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const ogTitle = decodeEntities(ogTitleMatch?.[1] || "");
  const ogImage = ogImgMatch?.[1]?.replace(/&amp;/g, "&") || "";
  const ogDesc = decodeEntities(ogDescMatch?.[1] || "");

  const hasProfileOg = Boolean(ogTitle && !/^instagram$/i.test(ogTitle)) || Boolean(ogDesc);
  const isLoginWall =
    (!hasProfileOg && /\/accounts\/login|login\s*•\s*instagram/i.test(html)) ||
    (!ogDesc && !ogImage && /^instagram$/i.test(title));
  const isPrivate = /this account is private|esta conta é privada/i.test(html);

  const posts = [];
  const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = imgRegex.exec(html)) !== null) {
    const tag = m[0];
    const src = m[1].replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(src)) continue;
    const altMatch = tag.match(/alt=["']([^"']*)["']/i);
    const alt = altMatch?.[1] || "";
    const dateMatch = tag.match(/data-published=["']([^"']+)["']/i);
    posts.push({
      imageUrl: src,
      caption: alt,
      sourceUrl: profileUrl,
      publishedAt: dateMatch?.[1] || null,
    });
  }

  return {
    title,
    ogTitle,
    bio: ogDesc,
    ogImage,
    isLoginWall,
    isPrivate,
    posts,
  };
}

const AUTO_APPROVE_BLOCKED_CATEGORIES = new Set(["flyer", "horarios", "informativo"]);

function isEligibleForAutoApproval(metrics, semantic) {
  if (!metrics || metrics.tooSmall || metrics.width < 360 || metrics.height < 360) return false;
  const cat = String(semantic?.category || "outros").toLowerCase();
  if (AUTO_APPROVE_BLOCKED_CATEGORIES.has(cat)) return false;
  if (cat === "outros" && semantic?.confidence === "baixa") return false;
  return true;
}

/**
 * Optional headless Playwright fallback for public Instagram SPA profiles when
 * simple HTTP fetch returns accessible HTML without rendered post thumbnails.
 * Never bypasses login walls, CAPTCHAs or private accounts.
 */
async function collectInstagramSpaWithPlaywright(profileUrl, { timeoutMs = 12000 } = {}) {
  const execPath = resolveChromiumExecutablePath();
  if (!execPath) return { posts: [], ogImage: "", bio: "", isLoginWall: false, isPrivate: false };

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
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.waitForSelector("article img, main img", { timeout: Math.min(5000, timeoutMs) }).catch(() => {});

    const currentUrl = page.url();
    const extracted = await page.evaluate((srcProfileUrl) => {
      const bodyText = String(document.body?.innerText || "");
      const isPrivate = /this account is private|esta conta é privada/i.test(bodyText);
      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
      const bio = document.querySelector('meta[property="og:description"]')?.getAttribute("content") || "";
      const imgs = Array.from(document.querySelectorAll("article img, main img"));
      const seen = new Set();
      const posts = [];
      for (const img of imgs) {
        if (posts.length >= 8) break;
        const src = String(img.getAttribute("src") || img.currentSrc || "").trim();
        if (!/^https?:\/\//i.test(src) || seen.has(src)) continue;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if ((w > 0 && w < 160) || (h > 0 && h < 160)) continue;
        seen.add(src);
        posts.push({
          imageUrl: src,
          caption: String(img.getAttribute("alt") || "").trim(),
          sourceUrl: srcProfileUrl,
          publishedAt: null,
        });
      }
      return { isPrivate, ogImage, bio, posts };
    }, profileUrl);

    const isLoginWall = /\/accounts\/login/i.test(currentUrl) && extracted.posts.length === 0;
    return {
      isLoginWall,
      isPrivate: Boolean(extracted.isPrivate),
      ogImage: extracted.ogImage || "",
      bio: extracted.bio || "",
      posts: isLoginWall || extracted.isPrivate ? [] : extracted.posts,
    };
  } catch {
    return { posts: [], ogImage: "", bio: "", isLoginWall: false, isPrivate: false };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

/**
 * Collects public Instagram intelligence without bypassing login walls, CAPTCHAs or private accounts.
 * Persists og:image locally, uses optional Playwright SPA fallback for public profiles,
 * runs semantic classification + smart auto-approval, and preserves existing human edits/rejections.
 */
export async function collectInstagramIntel({
  lead,
  instagramInput = "",
  demoDir,
  fetchFn = fetch,
  htmlFetcher = null,
  playwrightCollector = null,
  allowPrivateRemoteInTest = false,
} = {}) {
  const existing = loadIntelDossier(demoDir) || emptyDossier(lead);
  const profileInfo = normalizeInstagramProfile(instagramInput || lead?.instagram || existing.profile?.url);

  if (!profileInfo) {
    const prof = {
      handle: "",
      url: "",
      accessible: false,
      accessStatus: "missing_profile",
      accessNote: "Nenhum perfil oficial do Instagram informado. Informe a URL ou @handle no painel ou importe fotos manualmente.",
      bio: existing.profile?.bio || "",
    };
    const out = {
      ...existing,
      updatedAt: new Date().toISOString(),
      access_status: prof.accessStatus,
      limitation_reason: prof.accessNote,
      profile: prof,
    };
    if (demoDir) saveIntelDossier(demoDir, out);
    return out;
  }

  let html = "";
  let accessStatus = "accessible";
  let accessNote = "Perfil público consultado dentro dos limites permitidos.";
  let accessible = true;

  try {
    if (typeof htmlFetcher === "function") {
      const custom = await htmlFetcher(profileInfo.url);
      html = custom?.html || "";
      if (custom?.status && custom.status >= 400) {
        accessible = false;
        accessStatus = `http_${custom.status}`;
        accessNote = `Acesso limitado ao Instagram (HTTP ${custom.status}). Preencha ou edite os dados manualmente no painel.`;
      }
    } else {
      const res = await fetchFn(profileInfo.url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        accessible = false;
        accessStatus = `http_${res.status}`;
        accessNote = `Instagram retornou HTTP ${res.status}. Sem contorno de bloqueio; edição manual habilitada.`;
      } else {
        html = await res.text();
      }
    }
  } catch (err) {
    accessible = false;
    accessStatus = "network_error";
    accessNote = `Não foi possível consultar o perfil público (${err.message}). Edição manual disponível no painel.`;
  }

  const parsed = html ? parseInstagramPublicHtml(html, profileInfo.url) : { title: "", bio: "", ogImage: "", isLoginWall: false, isPrivate: false, posts: [] };

  if (accessible && parsed.isPrivate) {
    accessible = false;
    accessStatus = "private_profile";
    accessNote = "Perfil privado no Instagram. Coleta bloqueada por respeito à privacidade.";
  } else if (accessible && parsed.isLoginWall && parsed.posts.length === 0) {
    accessible = false;
    accessStatus = "login_wall";
    accessNote = "Instagram exigiu login para exibir publicações. Sem contorno de login wall; utilize revisão/edição manual.";
  }

  const prevPhotoByHash = new Map();
  const prevPhotoByUrl = new Map();
  for (const p of existing.photos || []) {
    if (p.sha256) prevPhotoByHash.set(p.sha256, p);
    if (p.imageUrl) prevPhotoByUrl.set(p.imageUrl, p);
    else if (p.sourceUrl) prevPhotoByUrl.set(p.sourceUrl, p);
  }

  const seenUrls = new Set();
  const seenHashes = new Set();
  const collectedPhotos = [];

  if (demoDir) {
    fs.mkdirSync(path.join(demoDir, "intel-raw"), { recursive: true });
  }

  const processCandidatePosts = async (postsList, maxPhotos = 16) => {
    for (let i = 0; i < postsList.length && collectedPhotos.length < maxPhotos; i += 1) {
      const post = postsList[i];
      if (!post.imageUrl || seenUrls.has(post.imageUrl)) continue;
      if (!allowPrivateRemoteInTest && isBlockedRemoteHost(post.imageUrl)) continue;
      seenUrls.add(post.imageUrl);

      try {
        const imgRes = await fetchFn(post.imageUrl, { signal: AbortSignal.timeout(6000) });
        if (!imgRes.ok) continue;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length <= 0 || buf.length > 5 * 1024 * 1024) continue;
        const hash = sha256Buffer(buf);
        if (seenHashes.has(hash)) continue;
        seenHashes.add(hash);

        const metrics = await analyzeImageMetrics(buf);
        if (metrics.width < 360 || metrics.height < 360) continue;

        const rawFileName = `ig-${hash.slice(0, 12)}.jpg`;
        if (demoDir) {
          fs.writeFileSync(path.join(demoDir, "intel-raw", rawFileName), buf);
        }

        const semantic = await classifyImageWithSemantics({
          bufferOrPath: buf,
          caption: post.caption || "",
          filename: rawFileName,
        });

        const prev = prevPhotoByHash.get(hash) || prevPhotoByUrl.get(post.imageUrl) || null;
        const category = prev?.manuallyReviewed && prev?.category
          ? sanitizeMediaCategory(prev.category, semantic.category)
          : sanitizeMediaCategory(semantic.category, classifyPhotoCategory(post.caption));

        let approved;
        let autoApproved;
        let rejected;
        if (prev) {
          rejected = Boolean(prev.rejected);
          approved = rejected ? false : Boolean(prev.approved);
          autoApproved = Boolean(prev.autoApproved);
        } else {
          rejected = false;
          autoApproved = isEligibleForAutoApproval(metrics, { ...semantic, category });
          approved = autoApproved;
        }

        collectedPhotos.push({
          id: prev?.id || `photo-${hash.slice(0, 10)}`,
          category,
          origin: "instagram",
          caption: prev?.manuallyReviewed && prev?.caption ? prev.caption : (post.caption || ""),
          description: semantic.description || prev?.description || "",
          extractedText: semantic.extractedText || prev?.extractedText || "",
          detectedEntities: semantic.detectedEntities || prev?.detectedEntities || null,
          isGraphicArt: Boolean(semantic.isGraphicArt),
          classificationConfidence: semantic.confidence || "baixa",
          classificationSource: semantic.source || "visual_signals",
          sourceUrl: post.sourceUrl,
          imageUrl: post.imageUrl,
          rawFile: demoDir ? `intel-raw/${rawFileName}` : "",
          localPath: demoDir ? `intel-raw/${rawFileName}` : "",
          sha256: hash,
          width: metrics.width,
          height: metrics.height,
          format: metrics.format || "jpeg",
          capturedAt: prev?.capturedAt || new Date().toISOString(),
          publishedAt: post.publishedAt,
          qualityMetrics: metrics,
          slot: prev?.slot || undefined,
          approved,
          autoApproved,
          manuallyReviewed: Boolean(prev?.manuallyReviewed),
          rejected,
        });
      } catch {
        // Ignore individual image fetch/parse errors cleanly
      }
    }
  };

  await processCandidatePosts(parsed.posts, 16);

  // Playwright SPA fallback for public profiles when simple HTTP fetch returned 0 photos
  if (accessible && collectedPhotos.length === 0 && (typeof playwrightCollector === "function" || typeof htmlFetcher !== "function")) {
    const spaCollector = typeof playwrightCollector === "function"
      ? playwrightCollector
      : collectInstagramSpaWithPlaywright;
    const spaResult = await spaCollector(profileInfo.url, { timeoutMs: 12000 }).catch(() => null);
    if (spaResult) {
      if (spaResult.isPrivate) {
        accessible = false;
        accessStatus = "private_profile";
        accessNote = "Perfil privado no Instagram. Coleta bloqueada por respeito à privacidade.";
      } else if (spaResult.isLoginWall && (!spaResult.posts || spaResult.posts.length === 0)) {
        accessible = false;
        accessStatus = "login_wall";
        accessNote = "Instagram exigiu login para exibir publicações. Sem contorno de login wall; utilize revisão/edição manual.";
      } else {
        if (!parsed.ogImage && spaResult.ogImage) parsed.ogImage = spaResult.ogImage;
        if (!parsed.bio && spaResult.bio) parsed.bio = spaResult.bio;
        if (Array.isArray(spaResult.posts) && spaResult.posts.length > 0) {
          parsed.posts.push(...spaResult.posts.slice(0, 8));
          await processCandidatePosts(spaResult.posts.slice(0, 8), 8);
        }
      }
    }
  }

  // Physical persistence of og:image logo (>= 160x160 via Sharp)
  let persistedLogo = existing.logo || null;
  let autoLogoPhoto = null;
  if (parsed.ogImage) {
    persistedLogo = {
      sourceUrl: parsed.ogImage,
      origin: "instagram",
      capturedAt: new Date().toISOString(),
    };
    const canFetchLogo = allowPrivateRemoteInTest || !isBlockedRemoteHost(parsed.ogImage);
    if (canFetchLogo) {
      try {
        const logoRes = await fetchFn(parsed.ogImage, { signal: AbortSignal.timeout(6000) });
        if (logoRes.ok) {
          const logoBuf = Buffer.from(await logoRes.arrayBuffer());
          if (logoBuf.length > 0 && logoBuf.length <= 5 * 1024 * 1024) {
            const logoMetrics = await analyzeImageMetrics(logoBuf);
            if (logoMetrics.width >= 160 && logoMetrics.height >= 160) {
              const logoHash = sha256Buffer(logoBuf);
              const logoFileName = `ig-logo-${logoHash.slice(0, 12)}.jpg`;
              const logoRel = demoDir ? `intel-raw/${logoFileName}` : "";
              if (demoDir) {
                fs.writeFileSync(path.join(demoDir, "intel-raw", logoFileName), logoBuf);
              }
              persistedLogo = {
                sourceUrl: parsed.ogImage,
                rawFile: logoRel,
                localPath: logoRel,
                origin: "instagram",
                sha256: logoHash,
                width: logoMetrics.width,
                height: logoMetrics.height,
                format: logoMetrics.format || "jpeg",
                capturedAt: new Date().toISOString(),
              };

              const hasManualApprovedLogo = (existing.photos || []).some(
                (p) => p.category === "logo" && p.approved === true && !p.autoApproved && p.sha256 !== logoHash
              );
              const prevLogoPhoto = prevPhotoByHash.get(logoHash) || null;
              if (!hasManualApprovedLogo && !seenHashes.has(logoHash)) {
                seenHashes.add(logoHash);
                autoLogoPhoto = {
                  id: prevLogoPhoto?.id || `logo-${logoHash.slice(0, 10)}`,
                  category: prevLogoPhoto?.manuallyReviewed && prevLogoPhoto?.category ? prevLogoPhoto.category : "logo",
                  origin: "instagram",
                  caption: prevLogoPhoto?.caption || "Logomarca oficial do perfil Instagram",
                  sourceUrl: profileInfo.url,
                  imageUrl: parsed.ogImage,
                  rawFile: logoRel,
                  localPath: logoRel,
                  sha256: logoHash,
                  width: logoMetrics.width,
                  height: logoMetrics.height,
                  format: logoMetrics.format || "jpeg",
                  capturedAt: prevLogoPhoto?.capturedAt || new Date().toISOString(),
                  publishedAt: null,
                  qualityMetrics: logoMetrics,
                  approved: prevLogoPhoto ? (!prevLogoPhoto.rejected && Boolean(prevLogoPhoto.approved)) : true,
                  autoApproved: prevLogoPhoto ? Boolean(prevLogoPhoto.autoApproved) : true,
                  manuallyReviewed: Boolean(prevLogoPhoto?.manuallyReviewed),
                  rejected: prevLogoPhoto ? Boolean(prevLogoPhoto.rejected) : false,
                };
              }
            }
          }
        }
      } catch {
        // Keep metadata-only logo if download/Sharp validation fails
      }
    }
  }

  // Merge commercial extractions while preserving confirmed items
  const commercialSources = [
    { text: parsed.bio, sourceUrl: profileInfo.url, publishedAt: null },
    ...parsed.posts.map((p) => ({ text: p.caption, sourceUrl: p.sourceUrl, publishedAt: p.publishedAt })),
  ];

  const extractedCommercial = { services: [], plans: [], products: [], promotions: [] };
  for (const src of commercialSources) {
    if (!src.text) continue;
    const chunk = extractCommercialFromText(src);
    extractedCommercial.services.push(...chunk.services);
    extractedCommercial.plans.push(...chunk.plans);
    extractedCommercial.products.push(...chunk.products);
    extractedCommercial.promotions.push(...chunk.promotions);
  }

  const mergeList = (prevList = [], nextList = []) => {
    const confirmedPrev = prevList.filter((item) => item.confirmed);
    const seen = new Set(confirmedPrev.map((i) => i.content));
    const merged = [...confirmedPrev];
    for (const item of nextList) {
      if (!seen.has(item.content)) {
        seen.add(item.content);
        merged.push(item);
      }
    }
    return merged;
  };

  const allCollected = autoLogoPhoto ? [autoLogoPhoto, ...collectedPhotos] : collectedPhotos;
  const manualExisting = (existing.photos || []).filter(
    (p) => (p.origin === "client_upload" || p.origin === "manual_import" || p.origin === "clipboard" || p.origin === "file_upload" || p.origin === "drag_drop") && !allCollected.some((c) => c.sha256 && c.sha256 === p.sha256)
  );
  const priorIgRemaining = allCollected.length > 0
    ? []
    : (existing.photos || []).filter((p) => !["client_upload", "manual_import", "clipboard", "file_upload", "drag_drop"].includes(p.origin));
  const mergedPhotos = [...manualExisting, ...(allCollected.length > 0 ? allCollected : priorIgRemaining)];

  const limitationReason = !accessible
    ? accessNote
    : collectedPhotos.length === 0
      ? "Perfil público acessado, mas o Instagram não expôs miniaturas de postagens no HTML inicial. Utilize a importação manual no painel."
      : "";

  const dossier = {
    leadId: lead?.id || existing.leadId || "",
    nome: lead?.nome || existing.nome || "",
    updatedAt: new Date().toISOString(),
    access_status: accessStatus,
    limitation_reason: limitationReason,
    profile: {
      handle: profileInfo.handle,
      url: profileInfo.url,
      accessible,
      accessStatus,
      accessNote,
      bio: parsed.bio || existing.profile?.bio || "",
    },
    logo: persistedLogo,
    photos: mergedPhotos,
    commercial: {
      services: mergeList(existing.commercial?.services, extractedCommercial.services),
      plans: mergeList(existing.commercial?.plans, extractedCommercial.plans),
      products: mergeList(existing.commercial?.products, extractedCommercial.products),
      promotions: mergeList(existing.commercial?.promotions, extractedCommercial.promotions),
    },
  };

  if (demoDir) saveIntelDossier(demoDir, dossier);
  return dossier;
}

/**
 * Validates and imports manual/client images into <demoDir>/intel-raw/ and records them in intel-dossier.json.
 * Rejects invalid formats, path traversal, oversized files (> 8 MB), > 10 files, and corrupted/fake images.
 */
export async function importManualIntelMedia({
  lead,
  demoDir,
  files = [],
  defaultCategory = "cortes",
  defaultOrigin = "manual_import",
} = {}) {
  if (!demoDir) {
    return { ok: false, error: "missing_demo_dir", message: "Diretório da demonstração não informado." };
  }
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, error: "no_files", message: "Nenhum arquivo enviado para importação." };
  }
  if (files.length > MAX_UPLOAD_FILES) {
    return {
      ok: false,
      error: "too_many_files",
      message: `Máximo de ${MAX_UPLOAD_FILES} arquivos por requisição.`,
    };
  }

  const existing = loadIntelDossier(demoDir) || emptyDossier(lead);
  const intelRawDir = path.resolve(demoDir, "intel-raw");
  fs.mkdirSync(intelRawDir, { recursive: true });

  const existingHashes = new Set((existing.photos || []).map((p) => p.sha256).filter(Boolean));
  const imported = [];
  const duplicates = [];
  const rejectedFiles = [];

  for (const file of files) {
    const rawName = String(file?.filename || "").trim();
    if (!rawName || rawName.includes("..") || rawName.includes("/") || rawName.includes("\\")) {
      rejectedFiles.push({ filename: rawName || "(vazio)", error: "invalid_filename" });
      continue;
    }

    const ext = path.extname(rawName).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
      rejectedFiles.push({ filename: rawName, error: "unsupported_extension" });
      continue;
    }

    const buf = Buffer.isBuffer(file?.buffer) ? file.buffer : Buffer.alloc(0);
    if (buf.length <= 0 || buf.length > MAX_UPLOAD_FILE_BYTES) {
      rejectedFiles.push({
        filename: rawName,
        error: buf.length > MAX_UPLOAD_FILE_BYTES ? "file_too_large" : "empty_file",
      });
      continue;
    }

    let meta;
    try {
      meta = await sharp(buf).metadata();
      await sharp(buf).stats();
    } catch {
      rejectedFiles.push({ filename: rawName, error: "invalid_or_corrupted_image" });
      continue;
    }

    if (!["jpeg", "png", "webp"].includes(String(meta?.format || "").toLowerCase()) || !meta?.width || !meta?.height) {
      rejectedFiles.push({ filename: rawName, error: "invalid_image_metadata" });
      continue;
    }

    const sha256 = sha256Buffer(buf);
    if (existingHashes.has(sha256)) {
      duplicates.push({ filename: rawName, sha256 });
      continue;
    }
    existingHashes.add(sha256);

    const safeDefaultCat = sanitizeMediaCategory(defaultCategory, "outros");
    const category = sanitizeMediaCategory(file?.category, safeDefaultCat);
    const origin = ALLOWED_UPLOAD_ORIGINS.includes(file?.origin)
      ? file.origin
      : ALLOWED_UPLOAD_ORIGINS.includes(defaultOrigin)
        ? defaultOrigin
        : "file_upload";

    const safeExt = meta.format === "png" ? ".png" : meta.format === "webp" ? ".webp" : ".jpg";
    const storedFileName = `${origin}-${sha256.slice(0, 12)}${safeExt}`;
    const absTarget = path.resolve(intelRawDir, storedFileName);
    if (!absTarget.startsWith(intelRawDir + path.sep)) {
      rejectedFiles.push({ filename: rawName, error: "invalid_target_path" });
      continue;
    }

    fs.writeFileSync(absTarget, buf);
    const metrics = await analyzeImageMetrics(buf);
    const relPath = `intel-raw/${storedFileName}`;

    const entry = {
      id: `photo-${sha256.slice(0, 10)}`,
      category,
      origin,
      filename: path.basename(rawName),
      caption: path.basename(rawName, ext),
      sourceUrl: "",
      imageUrl: "",
      rawFile: relPath,
      localPath: relPath,
      sha256,
      width: metrics.width,
      height: metrics.height,
      format: meta.format,
      capturedAt: new Date().toISOString(),
      publishedAt: null,
      qualityMetrics: metrics,
      approved: false,
      rejected: false,
    };

    existing.photos.push(entry);
    imported.push(entry);

    if (category === "logo") {
      existing.logo = {
        sourceUrl: absTarget,
        rawFile: relPath,
        localPath: relPath,
        origin,
        sha256,
        width: metrics.width,
        height: metrics.height,
        format: meta.format,
        capturedAt: entry.capturedAt,
      };
    }
  }

  if (imported.length === 0 && rejectedFiles.length > 0 && duplicates.length === 0) {
    return {
      ok: false,
      error: rejectedFiles[0].error,
      message: `Nenhum arquivo válido importado (${rejectedFiles[0].error}).`,
      rejectedFiles,
      dossier: existing,
    };
  }

  existing.leadId = lead?.id || existing.leadId || "";
  existing.nome = lead?.nome || existing.nome || "";
  existing.updatedAt = new Date().toISOString();
  saveIntelDossier(demoDir, existing);

  return {
    ok: true,
    importedCount: imported.length,
    duplicateCount: duplicates.length,
    imported,
    duplicates,
    rejectedFiles,
    dossier: existing,
  };
}

/**
 * Applies human curation updates (photo approvals + confirmed commercial items) to intel-dossier.json.
 * Refuses to approve a photo if the underlying file is missing on disk or fails Sharp integrity validation.
 */
export async function applyIntelReview({ demoDir, photoUpdates = [], commercialUpdates = null } = {}) {
  const dossier = loadIntelDossier(demoDir);
  if (!dossier) return null;

  const intelRawDir = path.resolve(demoDir, "intel-raw");

  if (Array.isArray(photoUpdates) && photoUpdates.length > 0) {
    const byId = new Map(photoUpdates.map((u) => [u.id, u]));
    const nextPhotos = [];
    for (const p of dossier.photos || []) {
      const upd = byId.get(p.id);
      if (!upd) {
        nextPhotos.push(p);
        continue;
      }

      const wantsApprove = upd.approved === true;
      const wantsReject = upd.rejected === true || upd.approved === false;

      if (wantsApprove) {
        const rel = p.rawFile || p.localPath || "";
        const absFile = rel ? path.resolve(demoDir, rel) : "";
        if (!absFile || !absFile.startsWith(intelRawDir + path.sep) || !fs.existsSync(absFile)) {
          throw Object.assign(new Error(`Arquivo da mídia "${p.id}" não encontrado em disco para aprovação.`), {
            code: "media_file_missing_or_invalid",
          });
        }
        try {
          const meta = await sharp(absFile).metadata();
          if (!meta?.width || !meta?.height) {
            throw new Error("empty_dimensions");
          }
        } catch {
          throw Object.assign(new Error(`Arquivo da mídia "${p.id}" falhou na validação de integridade.`), {
            code: "media_file_missing_or_invalid",
          });
        }
      }

      const nextCategory = upd.category ? sanitizeMediaCategory(upd.category, p.category || "outros") : sanitizeMediaCategory(p.category, "outros");
      const updatedPhoto = {
        ...p,
        approved: typeof upd.approved === "boolean" ? upd.approved : wantsReject ? false : p.approved,
        autoApproved: false,
        manuallyReviewed: true,
        rejected: typeof upd.rejected === "boolean" ? upd.rejected : upd.approved === false ? true : upd.approved === true ? false : Boolean(p.rejected),
        category: nextCategory,
        ...(upd.slot !== undefined ? { slot: String(upd.slot || "").trim() || undefined } : {}),
      };
      nextPhotos.push(updatedPhoto);

      if (updatedPhoto.approved && updatedPhoto.category === "logo" && (updatedPhoto.rawFile || updatedPhoto.localPath)) {
        const absLogo = path.resolve(demoDir, updatedPhoto.rawFile || updatedPhoto.localPath);
        dossier.logo = {
          sourceUrl: absLogo,
          rawFile: updatedPhoto.rawFile || updatedPhoto.localPath,
          localPath: updatedPhoto.localPath || updatedPhoto.rawFile,
          origin: updatedPhoto.origin || "manual_import",
          sha256: updatedPhoto.sha256,
          width: updatedPhoto.width,
          height: updatedPhoto.height,
          format: updatedPhoto.format,
          capturedAt: updatedPhoto.capturedAt || new Date().toISOString(),
        };
      }
    }
    dossier.photos = nextPhotos;
  }

  if (commercialUpdates && typeof commercialUpdates === "object") {
    for (const key of ["services", "plans", "products", "promotions"]) {
      if (Array.isArray(commercialUpdates[key])) {
        dossier.commercial[key] = commercialUpdates[key].map((item) => ({
          content: String(item.content || "").trim(),
          price: item.price !== undefined && item.price !== null && item.price !== "" ? Number(item.price) : null,
          priceText: String(item.priceText || (item.price ? `R$ ${Number(item.price).toFixed(2).replace(".", ",")}` : "Consulte valores")).trim(),
          category: key,
          sourceUrl: item.sourceUrl || dossier.profile?.url || "",
          publishedAt: item.publishedAt || null,
          confidence: item.confidence || "high",
          needsConfirmation: Boolean(item.needsConfirmation && !item.confirmed),
          confirmed: Boolean(item.confirmed),
        })).filter((i) => i.content);
      }
    }
  }

  dossier.updatedAt = new Date().toISOString();
  saveIntelDossier(demoDir, dossier);
  return dossier;
}

export function deleteIntelAssets({
  demoDir,
  assetIds = [],
  pruneUnapproved = false,
  protectedPhotoIds = [],
} = {}) {
  const dossier = loadIntelDossier(demoDir);
  if (!dossier) {
    return { ok: false, error: "dossier_not_found", deletedCount: 0, deletedIds: [], dossier: null };
  }
  const intelRawDir = path.resolve(demoDir, "intel-raw");
  const idSet = new Set((Array.isArray(assetIds) ? assetIds : []).map((x) => String(x || "").trim()).filter(Boolean));
  const protectedSet = new Set((Array.isArray(protectedPhotoIds) ? protectedPhotoIds : []).map((x) => String(x || "").trim()).filter(Boolean));

  const kept = [];
  const removed = [];
  const skippedProtectedIds = [];

  for (const p of dossier.photos || []) {
    const shouldTarget = pruneUnapproved ? p.approved !== true : idSet.has(p.id);
    if (!shouldTarget) {
      kept.push(p);
      continue;
    }
    if (protectedSet.has(p.id)) {
      kept.push(p);
      skippedProtectedIds.push(p.id);
      continue;
    }
    removed.push(p);
  }

  dossier.photos = kept;
  const stillReferencedFiles = new Set(
    kept.map((p) => p.rawFile || p.localPath).filter(Boolean).map((rel) => path.resolve(demoDir, rel))
  );
  if (dossier.logo?.rawFile || dossier.logo?.localPath) {
    stillReferencedFiles.add(path.resolve(demoDir, dossier.logo.rawFile || dossier.logo.localPath));
  }

  for (const p of removed) {
    const rel = p.rawFile || p.localPath || "";
    if (!rel) continue;
    const absFile = path.resolve(demoDir, rel);
    if (
      absFile.startsWith(intelRawDir + path.sep) &&
      !stillReferencedFiles.has(absFile) &&
      fs.existsSync(absFile)
    ) {
      try {
        fs.unlinkSync(absFile);
      } catch {
        // ignore unlink errors on locked files
      }
    }
  }

  dossier.updatedAt = new Date().toISOString();
  saveIntelDossier(demoDir, dossier);
  return {
    ok: true,
    deletedCount: removed.length,
    deletedIds: removed.map((p) => p.id),
    skippedProtectedIds,
    dossier,
  };
}

export function categoryToSlot(cat = "") {
  const c = String(cat || "").trim().toLowerCase();
  if (c === "logo") return "logo";
  if (c === "equipe" || c === "team") return "team";
  if (c === "produtos" || c === "produto" || c === "product") return "products";
  if (c === "cortes" || c === "barbas" || c === "transformacoes") return "gallery";
  if (c === "ambiente" || c === "atendimento" || c === "experiencia") return "experienceList";
  if (c === "flyer" || c === "horarios" || c === "informativo") return "commercialInfo";
  return "unassigned";
}

/**
 * Enhances and prepares ONLY approved (approved === true) real photos into responsive WebP/JPEG assets.
 * Enforces strict semantic slot mapping: flyers, horarios, informativos and outros NEVER enter the Lookbook (`gallery`).
 */
export async function prepareApprovedV3Assets({ dossier, demoDir } = {}) {
  const outDir = path.join(demoDir, "assets", "enhanced");
  if (Array.isArray(dossier?.photos)) {
    const knownServiceNames = (dossier?.commercial?.services || []).map((s) => s?.name || "").filter(Boolean);
    let sanitizedAny = false;
    for (const p of dossier.photos) {
      if (
        p &&
        p.category !== "logo" &&
        isServiceThumbnailCandidate({
          alt: p.caption,
          caption: p.caption,
          url: p.imageUrl || p.rawFile,
          width: p.width,
          height: p.height,
          knownServiceNames,
        })
      ) {
        if (p.approved !== false || p.rejected !== true) {
          p.approved = false;
          p.rejected = true;
          sanitizedAny = true;
        }
      }
    }
    if (sanitizedAny && demoDir && fs.existsSync(path.join(demoDir, "intel-dossier.json"))) {
      saveIntelDossier(demoDir, dossier);
    }
  }
  const approvedPhotos = (dossier?.photos || [])
    .filter((p) => p.approved === true && p.category !== "logo")
    .sort((a, b) => (b.slot === "hero" ? 1 : 0) - (a.slot === "hero" ? 1 : 0));

  const slotMap = {
    hero: null,
    gallery: [],
    services: [],
    team: [],
    products: [],
    experienceList: [],
    commercialInfo: [],
    unassigned: [],
    experience: null,
    rejectedQuality: [],
  };

  for (let i = 0; i < approvedPhotos.length; i += 1) {
    const p = approvedPhotos[i];
    const enhancedCand = p.enhancedJpgFile && fs.existsSync(path.join(demoDir, p.enhancedJpgFile))
      ? path.join(demoDir, p.enhancedJpgFile)
      : p.enhancedFile && fs.existsSync(path.join(demoDir, p.enhancedFile))
        ? path.join(demoDir, p.enhancedFile)
        : "";
    const srcPath = enhancedCand || (p.rawFile ? path.join(demoDir, p.rawFile) : "");
    if (!srcPath || !fs.existsSync(srcPath)) continue;

    // Try hero slot first if landscape & semantically appropriate (ambiente, atendimento, experiencia, cortes)
    if (!slotMap.hero && (p.category === "ambiente" || p.category === "atendimento" || p.category === "experiencia" || p.category === "cortes") && !p.isGraphicArt) {
      const heroRes = await enhanceAndBuildResponsiveAssets({
        sourcePath: srcPath,
        outDir,
        slot: "hero",
        baseName: `hero-${p.id}`,
      });
      if (heroRes.ok) {
        slotMap.hero = { ...heroRes, photo: p };
        continue;
      }
      slotMap.rejectedQuality.push({ id: p.id, slot: "hero", error: heroRes.error });
    }

    const slot = categoryToSlot(p.category);
    if (slot === "logo" || slot === "unassigned") {
      slotMap.unassigned.push({ photo: p, reason: "low_confidence_or_unclassified" });
      continue;
    }

    const enhancerSlot = slot === "experienceList" ? "experience" : slot === "commercialInfo" ? "commercial_info" : slot;
    const res = await enhanceAndBuildResponsiveAssets({
      sourcePath: srcPath,
      outDir,
      slot: enhancerSlot,
      baseName: `${enhancerSlot}-${p.id}`,
    });
    if (res.ok) {
      slotMap[slot].push({ ...res, photo: p });
      if (!slotMap.experience && (p.category === "ambiente" || p.category === "atendimento" || p.category === "experiencia")) {
        slotMap.experience = { ...res, photo: p };
      }
    } else {
      slotMap.rejectedQuality.push({ id: p.id, slot, error: res.error });
    }
  }

  return slotMap;
}

/**
 * Analyzes a logo buffer via Sharp, detects excessive transparent/empty margins,
 * and classifies its geometric format into: horizontal | square | vertical | symbol.
 */
export async function analyzeAndClassifyLogo(logoBuffer, metaHint = {}) {
  const meta = await sharp(logoBuffer).ensureAlpha().metadata();
  const width = Math.max(1, Number(meta.width || 1));
  const height = Math.max(1, Number(meta.height || 1));

  let effectiveWidth = width;
  let effectiveHeight = height;
  let hasExcessMargins = false;

  try {
    const trimmed = await sharp(logoBuffer)
      .ensureAlpha()
      .trim({ threshold: 18 })
      .toBuffer({ resolveWithObject: true });
    if (trimmed?.info?.width > 0 && trimmed?.info?.height > 0) {
      effectiveWidth = trimmed.info.width;
      effectiveHeight = trimmed.info.height;
      hasExcessMargins = effectiveWidth < width * 0.9 || effectiveHeight < height * 0.9;
    }
  } catch {
    // Trim may throw on completely uniform images; fall back to raw dimensions
  }

  const aspectRatio = Number((effectiveWidth / effectiveHeight).toFixed(3));
  let format = "square";
  if (aspectRatio > 1.35) {
    format = "horizontal";
  } else if (aspectRatio < 0.82) {
    format = "vertical";
  } else if (metaHint?.isSymbol || (effectiveWidth <= 180 && effectiveHeight <= 180 && aspectRatio >= 0.85 && aspectRatio <= 1.18)) {
    format = "symbol";
  }

  return {
    width,
    height,
    effectiveWidth,
    effectiveHeight,
    aspectRatio,
    hasAlpha: Boolean(meta.hasAlpha),
    hasExcessMargins,
    format,
  };
}

const GENERIC_BARBER_STOPWORDS = new Set([
  "barbearia",
  "barber",
  "barbershop",
  "club",
  "clube",
  "studio",
  "salon",
  "salao",
  "espaco",
  "corte",
  "cortes",
  "barba",
  "oficial",
  "de",
  "da",
  "do",
  "dos",
  "das",
  "em",
  "e",
  "no",
  "na",
  "unidade",
  "unit",
  "por",
  "assinatura",
  "pe",
  "sp",
  "pernambuco",
  "sao",
  "paulo",
  "indaiatuba",
  "campinas",
  "jundiai",
  "jose",
  "campos",
  "ribeirao",
  "preto",
  "sorocaba",
]);

const KNOWN_CONFLICT_CITIES = [
  "sao paulo",
  "rio de janeiro",
  "belo horizonte",
  "salvador",
  "fortaleza",
  "curitiba",
  "porto alegre",
  "brasilia",
  "goiania",
  "manaus",
  "floripa",
  "santos",
  "guarulhos",
  "osasco",
  "piracicaba",
  "limeira",
  "florianopolis",
  "natal",
  "joao pessoa",
  "maceio",
  "aracaju",
  "caruaru",
  "petrolina",
  "recife",
  "olinda",
  "paulista",
  "igarassu",
  "abreu e lima",
  "jaboatao",
  "camaragibe",
];

function normalizeSearchText(str = "") {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractBrandTokens(nome = "") {
  const mainPart = String(nome || "").split(/[|—–-]/)[0] || String(nome || "");
  const norm = normalizeSearchText(mainPart);
  const tokens = norm.split(" ").filter((t) => t.length >= 2 && !GENERIC_BARBER_STOPWORDS.has(t));
  return {
    fullNorm: norm,
    distinctive: tokens.length > 0 ? tokens : norm.split(" ").filter((t) => t.length >= 3),
  };
}

/**
 * Scores a candidate Instagram profile against a barbershop lead.
 * Prevents false positives from same-name shops in other cities.
 */
export function scoreInstagramCandidate({ lead, candidate }) {
  const { distinctive } = extractBrandTokens(lead?.nome || "");
  const cityNorm = normalizeSearchText(lead?.cidade || "");
  const bairroNorm = normalizeSearchText(lead?.bairro || "");
  const phoneDigits = String(lead?.whatsapp_digits || lead?.whatsapp || "").replace(/\D/g, "");
  const phoneTail = phoneDigits.length >= 8 ? phoneDigits.slice(-8) : "";

  const handleNorm = normalizeSearchText(String(candidate?.handle || "").replace(/^@/, "").replace(/[._]/g, " "));
  const titleNorm = normalizeSearchText(candidate?.profileName || candidate?.title || "");
  const bioNorm = normalizeSearchText(`${candidate?.snippet || ""} ${candidate?.ogDescription || ""}`);
  const combined = `${handleNorm} ${titleNorm} ${bioNorm}`.trim();

  let score = 0;
  const reasons = [];

  let matchedDistinctive = 0;
  for (const tok of distinctive) {
    if (handleNorm.includes(tok) || titleNorm.includes(tok) || bioNorm.includes(tok)) {
      matchedDistinctive += 1;
    }
  }
  const hasBrandMatch = matchedDistinctive > 0 && (matchedDistinctive === distinctive.length || matchedDistinctive >= 2 || (distinctive.length === 1 && matchedDistinctive === 1));
  if (hasBrandMatch) {
    score += Math.min(45, 25 + matchedDistinctive * 10);
    reasons.push("Nome compatível");
  } else if (matchedDistinctive > 0) {
    score += 15;
    reasons.push("Nome parcialmente compatível");
  }

  const handleJoined = String(candidate?.handle || "").replace(/^@/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const brandJoined = distinctive.join("");
  if (brandJoined.length >= 4 && handleJoined.includes(brandJoined)) {
    score += 15;
  }

  const cityMatch = Boolean(cityNorm && cityNorm.length >= 3 && combined.includes(cityNorm));
  if (cityMatch) {
    score += 25;
    reasons.push(`Cidade compatível (${lead.cidade})`);
  }

  const bairroMatch = Boolean(bairroNorm && bairroNorm.length >= 3 && combined.includes(bairroNorm));
  if (bairroMatch) {
    score += 20;
    reasons.push(`Bairro compatível (${lead.bairro})`);
  }

  const combinedDigits = `${candidate?.snippet || ""} ${candidate?.ogDescription || ""}`.replace(/\D/g, "");
  const phoneMatch = Boolean(phoneTail && combinedDigits.includes(phoneTail));
  if (phoneMatch) {
    score += 30;
    reasons.push("Telefone/WhatsApp compatível");
  }

  if (/\b(barbearia|barber|barbershop|corte|barba)\b/.test(combined)) {
    score += 10;
  }

  // City conflict penalty: mentions another city without mentioning the lead's city
  let hasCityConflict = false;
  if (cityNorm && !cityMatch) {
    for (const otherCity of KNOWN_CONFLICT_CITIES) {
      if (otherCity !== cityNorm && combined.includes(otherCity)) {
        hasCityConflict = true;
        score -= 45;
        reasons.push(`Conflito de cidade (${otherCity})`);
        break;
      }
    }
  }

  score = Math.max(0, Math.min(100, score));
  const hasStrongDistinctiveBrand =
    hasBrandMatch && (distinctive.some((t) => t.length >= 5) || distinctive.length >= 2 || handleJoined.includes(brandJoined));
  let confidence = "baixa";
  if (score >= 70 && hasBrandMatch && (cityMatch || bairroMatch || phoneMatch) && !hasCityConflict) {
    confidence = "alta";
  } else if (score >= 40 && hasStrongDistinctiveBrand && !hasCityConflict) {
    confidence = "media";
  } else if (score >= 55 && matchedDistinctive > 0 && (cityMatch || bairroMatch) && !hasCityConflict) {
    confidence = "media";
  }

  return {
    score,
    confidence,
    reasons,
    reasonSummary: reasons.join(" · ") || "Correspondência fraca",
    cityMatch,
    bairroMatch,
    phoneMatch,
    hasCityConflict,
  };
}

function isBotChallengeResponse(status, body = "") {
  if ([202, 403, 429, 503].includes(Number(status))) return true;
  return /anomaly-modal|captcha|cf-chl|unusual traffic|please complete the security check/i.test(String(body || "").slice(0, 6000));
}

function buildHandleProbesForLead(lead = {}) {
  const mainPart = String(lead?.nome || "").split(/[|—–-]/)[0] || String(lead?.nome || "");
  const norm = normalizeSearchText(mainPart);
  const words = norm.split(" ").filter(Boolean);
  const { distinctive } = extractBrandTokens(lead?.nome || "");
  const citySlug = normalizeSearchText(lead?.cidade || "").replace(/\s+/g, "");
  const fullJoined = words.join("");
  const distJoined = distinctive.join("");

  const rawProbes = [];
  if (fullJoined.length >= 4) rawProbes.push(fullJoined);
  if (fullJoined.length >= 4 && citySlug) rawProbes.push(`${fullJoined}${citySlug}`);
  if (distJoined.length >= 4) {
    rawProbes.push(`${distJoined}barber`);
    rawProbes.push(`${distJoined}.barberclub`);
    rawProbes.push(`barbearia${distJoined}`);
    if (citySlug) rawProbes.push(`${distJoined}barbearia${citySlug}`);
    if (words.length > 1) rawProbes.push(words.join("."));
    rawProbes.push(distJoined);
  }

  const unique = [];
  const seen = new Set();
  for (const p of rawProbes) {
    const clean = p.replace(/[^a-z0-9._]/g, "").slice(0, 30);
    if (clean.length >= 4 && !seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
    if (unique.length >= 6) break;
  }
  return unique;
}

export function parseDuckDuckGoHtmlResults(html = "") {
  const results = [];
  const linkRegex = /<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<(?:a|div)[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/i;
  let m;
  const stripTags = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

  while ((m = linkRegex.exec(html)) !== null) {
    let rawHref = m[1].replace(/&amp;/g, "&");
    if (rawHref.includes("uddg=")) {
      try {
        const parsed = new URL(rawHref.startsWith("http") ? rawHref : `https://html.duckduckgo.com${rawHref}`);
        rawHref = decodeURIComponent(parsed.searchParams.get("uddg") || rawHref);
      } catch { /* ignore */ }
    }
    const profile = normalizeInstagramProfile(rawHref);
    if (!profile) continue;
    const title = stripTags(m[2]);
    const tailWindow = html.slice(linkRegex.lastIndex, linkRegex.lastIndex + 700);
    const nextLinkIdx = tailWindow.search(/<a[^>]+class=["'][^"']*result__a/i);
    const scopedTail = nextLinkIdx >= 0 ? tailWindow.slice(0, nextLinkIdx) : tailWindow;
    const snipMatch = scopedTail.match(snippetRegex);
    const snippet = snipMatch ? stripTags(snipMatch[1]) : "";
    results.push({
      handle: profile.handle,
      url: profile.url,
      profileName: title.replace(/\s*\(@[^)]+\).*$/, "").replace(/\s*•\s*Instagram.*$/i, "").trim() || profile.handle,
      title,
      snippet,
      avatarUrl: "",
      source: "web_search",
    });
  }

  // Fallback regex for direct instagram.com/<handle> links if DDG layout varies
  if (results.length === 0) {
    const urlRegex = /https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]{2,35})\/?/gi;
    let um;
    while ((um = urlRegex.exec(html)) !== null) {
      const profile = normalizeInstagramProfile(um[0]);
      if (!profile) continue;
      results.push({
        handle: profile.handle,
        url: profile.url,
        profileName: profile.handle,
        title: profile.handle,
        snippet: "",
        avatarUrl: "",
        source: "web_search",
      });
    }
  }

  return results;
}

export function parseBingRssResults(xml = "") {
  const results = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  const decodeXml = (s) =>
    String(s || "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "";
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "";
    const descRaw = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "";
    const link = decodeXml(linkRaw);
    const profile = normalizeInstagramProfile(link);
    if (!profile) continue;
    const title = decodeXml(titleRaw);
    const snippet = decodeXml(descRaw);
    results.push({
      handle: profile.handle,
      url: profile.url,
      profileName: title.replace(/\s*\(@[^)]+\).*$/, "").replace(/\s*•\s*Instagram.*$/i, "").trim() || profile.handle,
      title,
      snippet,
      avatarUrl: "",
      source: "bing_rss",
    });
  }
  return results;
}

function extractInstagramHandlesFromLeadMetadata(lead = {}) {
  const text = [lead?.website, lead?.instagram_url, lead?.motivo_selecao, lead?.notes, lead?.reviews_text]
    .filter(Boolean)
    .join(" ");
  const found = [];
  const re = /https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]{2,35})\/?/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const prof = normalizeInstagramProfile(m[0]);
    if (prof) {
      found.push({
        handle: prof.handle,
        url: prof.url,
        profileName: lead?.nome || prof.handle,
        title: lead?.nome || prof.handle,
        snippet: "Link encontrado nos metadados do estabelecimento",
        avatarUrl: "",
        source: "lead_metadata",
      });
    }
  }
  return found;
}

/**
 * Discovers plausible Instagram profile candidates for a barbershop lead without bypassing login walls
 * or inventing profiles. Respects already-confirmed profiles and caches results in intel-dossier.json.
 */
export async function discoverInstagramCandidatesForLead({
  lead,
  demoDir,
  force = false,
  fetchFn = fetch,
  searchFetcher = null,
  metadataFetcher = null,
  allowPrivateRemoteInTest = false,
  enableDirectProbeInTest = false,
} = {}) {
  const existing = loadIntelDossier(demoDir) || emptyDossier(lead);

  // 1. Priority 1: Already confirmed or registered profile on lead/dossier
  const registeredProfile = normalizeInstagramProfile(lead?.instagram || lead?.instagram_url || "");
  if (!force && (existing.profile?.confirmed || registeredProfile)) {
    const prof = registeredProfile || normalizeInstagramProfile(existing.profile?.url || existing.profile?.handle);
    if (prof) {
      return {
        status: "already_confirmed",
        confirmedProfile: {
          handle: prof.handle,
          url: prof.url,
          profileName: existing.profile?.profileName || lead?.nome || prof.handle,
          avatarUrl: existing.profile?.avatarUrl || "",
          confirmed: true,
        },
        candidates: [],
        query: "",
        reason: "Perfil já confirmado/cadastrado no lead.",
        cached: true,
      };
    }
  }

  // 2. Return cached discovery if recent (< 24h), not forced, and not in a transient error/cleared state
  const cachedStatus = existing.discovery?.status || "";
  if (!force && existing.discovery?.searchedAt && !["cleared", "search_blocked", "network_timeout", "search_error", "network_error"].includes(cachedStatus)) {
    const ageMs = Date.now() - Date.parse(existing.discovery.searchedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 24 * 60 * 60 * 1000) {
      return { ...existing.discovery, cached: true };
    }
  }

  const brandClean = String(lead?.nome || "").split(/[|—–-]/)[0].trim();
  const { distinctive } = extractBrandTokens(lead?.nome || "");
  const distClean = distinctive.join(" ").trim();
  const cityClean = String(lead?.cidade || "").trim();
  const bairroClean = String(lead?.bairro || "").trim();

  const queries = Array.from(
    new Set(
      [
        `site:instagram.com "${brandClean}"${cityClean ? ` "${cityClean}"` : ""}`.trim(),
        distClean && distClean.toLowerCase() !== brandClean.toLowerCase()
          ? `site:instagram.com "${distClean}"${cityClean ? ` "${cityClean}"` : ""}`.trim()
          : "",
        `"${brandClean}"${cityClean ? ` "${cityClean}"` : ""} instagram`.trim(),
        bairroClean ? `"${brandClean}" "${bairroClean}" instagram`.trim() : "",
      ].filter(Boolean)
    )
  );
  const primaryQuery = queries[0] || brandClean;

  const rawCandidates = [...extractInstagramHandlesFromLeadMetadata(lead)];
  let blockedEngines = 0;
  let timeoutErrors = 0;
  let httpOrNetworkErrors = 0;
  let successfulEngineCount = 0;
  let sawInstagramMentionsWithoutProfile = false;
  let searchReason = "";
  let usedSource = "";

  // 3. Public web search with sequential query variations + multi-engine fallback
  if (typeof searchFetcher === "function") {
    for (const q of queries) {
      try {
        const res = await searchFetcher(q, lead);
        if (res?.blocked || isBotChallengeResponse(res?.status || 200, res?.html || "")) {
          blockedEngines += 1;
          searchReason = res?.reason || "Mecanismo de busca retornou bloqueio/desafio anti-bot.";
          continue;
        }
        if (res?.timeout) {
          timeoutErrors += 1;
          searchReason = res?.reason || "Tempo limite esgotado (timeout) ao consultar mecanismo de busca.";
          continue;
        }
        if (res?.networkError || (Number(res?.status) >= 400)) {
          httpOrNetworkErrors += 1;
          searchReason = res?.reason || `Erro técnico na consulta pública (HTTP ${res?.status || "erro"}).`;
          continue;
        }
        successfulEngineCount += 1;
        const html = res?.html || "";
        if (res?.candidates && Array.isArray(res.candidates)) {
          rawCandidates.push(...res.candidates);
        }
        if (html) {
          const parsed = /<rss\b/i.test(html) ? parseBingRssResults(html) : parseDuckDuckGoHtmlResults(html);
          if (parsed.length === 0 && /instagram\.com/i.test(html)) {
            sawInstagramMentionsWithoutProfile = true;
          }
          rawCandidates.push(...parsed);
        }
        if (rawCandidates.length > 0) {
          usedSource = "web_search";
          break;
        }
      } catch (err) {
        const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || ""));
        if (isTimeout) timeoutErrors += 1;
        else httpOrNetworkErrors += 1;
        searchReason = isTimeout
          ? `Timeout ao consultar fonte pública (${err.message}).`
          : `Falha de rede na consulta pública (${err.message}).`;
      }
    }
  } else {
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    const unquotedQuery = `site:instagram.com ${brandClean}${cityClean ? ` ${cityClean}` : ""}`.trim();
    const engineAttempts = [
      { name: "duckduckgo_html", url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(primaryQuery)}`, parser: parseDuckDuckGoHtmlResults },
      { name: "bing_rss", url: `https://www.bing.com/search?format=rss&q=${encodeURIComponent(unquotedQuery)}`, parser: parseBingRssResults },
    ];
    for (const eng of engineAttempts) {
      try {
        const res = await fetchFn(eng.url, {
          headers: { "User-Agent": ua, "Accept-Language": "pt-BR,pt;q=0.9" },
          signal: AbortSignal.timeout(5500),
        });
        const body = await res.text();
        if (isBotChallengeResponse(res.status, body)) {
          blockedEngines += 1;
          searchReason = `${eng.name} retornou bloqueio/desafio anti-bot (HTTP ${res.status}).`;
          continue;
        }
        if (!res.ok) {
          httpOrNetworkErrors += 1;
          searchReason = `${eng.name} retornou erro HTTP ${res.status}.`;
          continue;
        }
        successfulEngineCount += 1;
        const parsed = eng.parser(body);
        if (parsed.length > 0) {
          rawCandidates.push(...parsed);
          usedSource = eng.name;
          break;
        }
      } catch (err) {
        const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || ""));
        if (isTimeout) timeoutErrors += 1;
        else httpOrNetworkErrors += 1;
        searchReason = isTimeout
          ? `Timeout ao consultar ${eng.name} (${err.message}).`
          : `Falha de rede em ${eng.name} (${err.message}).`;
      }
    }
  }

  // 4. Direct public Instagram handle verification when web search yielded 0 candidates or was blocked
  if (rawCandidates.length === 0 && (typeof searchFetcher !== "function" || enableDirectProbeInTest)) {
    const probes = buildHandleProbesForLead(lead);
    for (const slug of probes) {
      const probeUrl = `https://www.instagram.com/${slug}/`;
      try {
        let html = "";
        if (typeof metadataFetcher === "function") {
          const metaRes = await metadataFetcher(probeUrl, { handle: `@${slug}`, url: probeUrl });
          html = metaRes?.html || "";
        } else {
          const res = await fetchFn(probeUrl, {
            headers: {
              "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
              "Accept-Language": "pt-BR,pt;q=0.9",
            },
            signal: AbortSignal.timeout(4000),
          });
          if (res.status === 429) {
            blockedEngines += 1;
            continue;
          }
          if (res.ok) html = await res.text();
        }
        if (html) {
          const parsed = parseInstagramPublicHtml(html, probeUrl);
          const bestTitle = parsed.ogTitle || parsed.title || "";
          const hasRealProfileMeta =
            (bestTitle && !/^instagram$/i.test(bestTitle) && !/login/i.test(bestTitle)) ||
            Boolean(parsed.bio);
          if (hasRealProfileMeta) {
            rawCandidates.push({
              handle: `@${slug}`,
              url: probeUrl,
              profileName:
                bestTitle.replace(/\s*\([^)]*@[^)]+\).*$/, "").replace(/\s*•\s*Instagram.*$/i, "").trim() || `@${slug}`,
              title: bestTitle,
              snippet: parsed.bio,
              ogDescription: parsed.bio,
              avatarUrl: parsed.ogImage && /^https?:\/\//i.test(parsed.ogImage) ? parsed.ogImage : "",
              source: "direct_handle_probe",
            });
            usedSource = usedSource || "direct_handle_probe";
          }
        }
      } catch {
        // Ignore individual probe timeout cleanly
      }
    }
  }

  // Deduplicate by handle
  const byHandle = new Map();
  for (const c of rawCandidates) {
    const prof = normalizeInstagramProfile(c.url || c.handle);
    if (!prof) continue;
    if (!byHandle.has(prof.handle)) {
      byHandle.set(prof.handle, {
        handle: prof.handle,
        url: prof.url,
        profileName: c.profileName || c.title || prof.handle,
        title: c.title || "",
        snippet: c.snippet || "",
        avatarUrl: c.avatarUrl || "",
        ogDescription: c.ogDescription || "",
        source: c.source || usedSource || "web_search",
      });
    }
  }

  // Optional lightweight OG enrichment for top 3 web_search candidates
  const uniqueList = Array.from(byHandle.values()).slice(0, 5);
  for (let i = 0; i < Math.min(3, uniqueList.length); i += 1) {
    const cand = uniqueList[i];
    if (cand.source === "direct_handle_probe") continue;
    if (!allowPrivateRemoteInTest && isBlockedRemoteHost(cand.url)) continue;
    try {
      let html = "";
      if (typeof metadataFetcher === "function") {
        const metaRes = await metadataFetcher(cand.url, cand);
        html = metaRes?.html || "";
      } else if (typeof searchFetcher !== "function") {
        const res = await fetchFn(cand.url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
            "Accept-Language": "pt-BR,pt;q=0.9",
          },
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) html = await res.text();
      }
      if (html) {
        const parsed = parseInstagramPublicHtml(html, cand.url);
        if (parsed.title && !/^instagram$/i.test(parsed.title) && !/login/i.test(parsed.title)) {
          cand.profileName = parsed.title.replace(/\s*\([^)]*@[^)]+\).*$/, "").replace(/\s*•\s*Instagram.*$/i, "").trim() || cand.profileName;
        }
        if (parsed.bio) cand.ogDescription = parsed.bio;
        if (parsed.ogImage && /^https?:\/\//i.test(parsed.ogImage)) cand.avatarUrl = parsed.ogImage;
      }
    } catch {
      // Lightweight enrichment is optional; never fail discovery
    }
  }

  const dismissedHandles = Array.isArray(existing.discovery?.dismissedHandles)
    ? Array.from(new Set(existing.discovery.dismissedHandles.map((h) => String(h || "").trim().toLowerCase()).filter(Boolean)))
    : [];
  const dismissedSet = new Set(dismissedHandles);

  const scored = uniqueList
    .map((cand) => {
      const scoring = scoreInstagramCandidate({ lead, candidate: cand });
      return {
        handle: cand.handle,
        url: cand.url,
        profileName: cand.profileName,
        snippet: cand.snippet || cand.ogDescription || "",
        avatarUrl: cand.avatarUrl || "",
        source: cand.source,
        ...scoring,
      };
    })
    .filter((c) => c.score >= 15 && !c.hasCityConflict && !dismissedSet.has(c.handle.toLowerCase()))
    .sort((a, b) => b.score - a.score);

  let status = "no_results";
  let reason = "Nenhum perfil oficial compatível encontrado nas fontes públicas consultadas.";
  if (scored.length > 0) {
    status = "candidates_found";
    reason = `${scored.length} candidato(s) plausível(is) encontrado(s) para confirmação.`;
  } else if (sawInstagramMentionsWithoutProfile) {
    status = "extraction_failed";
    reason = "A resposta citou instagram.com, mas nenhum perfil público válido pôde ser extraído.";
  } else if (timeoutErrors > 0 && successfulEngineCount === 0 && blockedEngines === 0) {
    status = "network_timeout";
    reason = searchReason || "Tempo limite esgotado (timeout) ao consultar mecanismos de busca públicos.";
  } else if (blockedEngines > 0 && successfulEngineCount === 0) {
    status = "search_blocked";
    reason = searchReason || "Mecanismos de busca públicos aplicaram bloqueio temporário/anti-bot.";
  } else if (httpOrNetworkErrors > 0 && successfulEngineCount === 0) {
    status = "network_error";
    reason = searchReason || "Erro técnico ao consultar fontes públicas de busca.";
  } else if (blockedEngines > 0 && successfulEngineCount > 0 && rawCandidates.length === 0) {
    status = "no_results";
    reason = "Nenhum perfil público compatível encontrado nas fontes consultadas (provedor primário indisponível; fallback sem resultados).";
  }

  const discovery = {
    status,
    source: usedSource || null,
    query: primaryQuery,
    searchedAt: new Date().toISOString(),
    reason,
    candidates: scored,
    dismissedHandles,
  };

  existing.leadId = lead?.id || existing.leadId || "";
  existing.nome = lead?.nome || existing.nome || "";
  existing.discovery = discovery;
  existing.updatedAt = new Date().toISOString();
  if (demoDir) saveIntelDossier(demoDir, existing);

  return { ...discovery, cached: false };
}

/**
 * Manages Instagram discovery candidates for a single lead (dismiss individual, clear all, or restore dismissed).
 * Strictly isolated to `demoDir/intel-dossier.json`.
 */
export function manageInstagramDiscoveryCandidates({ lead, demoDir, action, handle = "" } = {}) {
  if (!demoDir) throw new Error("demoDir obrigatório para gerenciar candidatos.");
  const existing = loadIntelDossier(demoDir) || emptyDossier(lead);
  const currentDiscovery = existing.discovery || {
    status: "idle",
    source: null,
    query: "",
    searchedAt: null,
    reason: "",
    candidates: [],
    dismissedHandles: [],
  };

  const dismissedSet = new Set(
    (Array.isArray(currentDiscovery.dismissedHandles) ? currentDiscovery.dismissedHandles : [])
      .map((h) => String(h || "").trim().toLowerCase())
      .filter(Boolean)
  );
  let candidates = Array.isArray(currentDiscovery.candidates) ? [...currentDiscovery.candidates] : [];
  let status = currentDiscovery.status || "idle";
  let reason = currentDiscovery.reason || "";

  if (action === "dismiss") {
    const norm = normalizeInstagramProfile(handle);
    const targetHandle = (norm?.handle || String(handle || "").trim()).toLowerCase();
    if (!targetHandle) {
      return { ok: false, error: "invalid_handle", message: "Informe o @usuário do candidato a descartar." };
    }
    dismissedSet.add(targetHandle);
    candidates = candidates.filter((c) => String(c.handle || "").toLowerCase() !== targetHandle);
    if (candidates.length > 0) {
      status = "candidates_found";
      reason = `${candidates.length} candidato(s) restante(s) para confirmação.`;
    } else {
      status = "cleared";
      reason = "Todos os candidatos foram descartados. Busque novamente ou informe o Instagram manualmente.";
    }
  } else if (action === "clear") {
    candidates = [];
    status = "cleared";
    reason = "Resultados da pesquisa limpos pelo usuário.";
  } else if (action === "restore_dismissed") {
    dismissedSet.clear();
    if (candidates.length === 0) {
      status = "idle";
      reason = "Histórico de descartados limpo. Execute uma nova pesquisa.";
    }
  } else {
    return { ok: false, error: "invalid_action", message: "Ação inválida. Use dismiss, clear ou restore_dismissed." };
  }

  existing.leadId = lead?.id || existing.leadId || "";
  existing.nome = lead?.nome || existing.nome || "";
  existing.discovery = {
    ...currentDiscovery,
    status,
    reason,
    candidates,
    dismissedHandles: Array.from(dismissedSet),
  };
  existing.updatedAt = new Date().toISOString();
  saveIntelDossier(demoDir, existing);

  return { ok: true, discovery: existing.discovery, dossier: existing };
}

/**
 * Confirms or clears the official Instagram profile in intel-dossier.json without scraping.
 */
export function confirmInstagramProfile({
  lead,
  demoDir,
  instagramInput = "",
  profileName = "",
  avatarUrl = "",
  clear = false,
} = {}) {
  const existing = loadIntelDossier(demoDir) || emptyDossier(lead);
  if (clear) {
    existing.profile = {
      ...existing.profile,
      handle: "",
      url: "",
      confirmed: false,
      accessible: false,
      accessStatus: "not_configured",
      accessNote: "Perfil removido para nova seleção ou pesquisa.",
    };
    existing.access_status = "not_configured";
    existing.limitation_reason = "";
    existing.updatedAt = new Date().toISOString();
    if (demoDir) saveIntelDossier(demoDir, existing);
    return { ok: true, cleared: true, dossier: existing };
  }

  const prof = normalizeInstagramProfile(instagramInput);
  if (!prof) {
    return { ok: false, error: "invalid_instagram", message: "Informe um @usuario ou URL válida do Instagram." };
  }

  const decodeEntities = (s = "") =>
    String(s || "")
      .replace(/&#0?64;/g, "@")
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));

  const nextStatus =
    !existing.profile?.accessStatus || existing.profile.accessStatus === "not_configured"
      ? "confirmed_manual"
      : existing.profile.accessStatus;
  existing.profile = {
    ...existing.profile,
    handle: prof.handle,
    url: prof.url,
    profileName: decodeEntities(profileName || existing.profile?.profileName || lead?.nome || prof.handle),
    avatarUrl: avatarUrl || existing.profile?.avatarUrl || "",
    confirmed: true,
    accessible: existing.profile?.accessible ?? false,
    accessStatus: nextStatus,
    accessNote:
      !existing.profile?.accessNote || existing.profile.accessStatus === "not_configured"
        ? "Perfil oficial confirmado pelo operador."
        : existing.profile.accessNote,
  };
  existing.access_status = nextStatus;
  existing.leadId = lead?.id || existing.leadId || "";
  existing.nome = lead?.nome || existing.nome || "";
  existing.updatedAt = new Date().toISOString();
  if (demoDir) saveIntelDossier(demoDir, existing);
  return { ok: true, profile: existing.profile, dossier: existing };
}

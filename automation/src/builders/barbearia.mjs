import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { selectBarbeariaArtDirection } from "../art-direction.mjs";
import { selectTopAppBarberServices } from "../appbarber.mjs";
import { isRelevantCommercialText, loadIntelDossier, prepareApprovedV3Assets } from "../barbearia-intel.mjs";
import { addAuditLog, getLeadSiteContent, listLeadSiteSources, updateLeadState } from "../db.mjs";
import {
  buildEditorialCompletenessDiagnostic,
  normalizeEditableContent,
  sanitizeEditorialAlt,
  sanitizeGalleryTagLabel,
} from "../editorial-v3.mjs";
import { resolveBarbeariaLogoPalette } from "../logo-palette.mjs";
import { buildAccentPaletteFromHex } from "../brand-assets.mjs";
import { buildPersonalizedProposal } from "../negotiator.mjs";
import { generateLogoVariants } from "../photo-enhancer.mjs";
import {
  buildBrandThemeCss,
  escapeHtml,
  generateMonogramSvg,
  resolveDemoFolderName,
  safeCopyEditorialAsset,
  sanitizeWorkerName,
  serializeJsonLd,
  writeCommonDemoInfraFiles,
} from "./shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_EDITORIAL_BARBER_DIR = path.resolve(__dirname, "..", "..", "assets", "barber-editorial");

/**
 * Reads intrinsic pixel dimensions synchronously from PNG, JPEG, WebP or SVG files.
 * Returns null if the file is missing or format is unrecognized.
 */
function readImageDimensionsSync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    if (buf.length < 24) return null;

    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }

    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset + 8 < buf.length) {
        if (buf[offset] !== 0xff) break;
        const marker = buf[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
        }
        const len = buf.readUInt16BE(offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
    }

    // WebP
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      const chunk = buf.toString("ascii", 12, 16);
      if (chunk === "VP8X" && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === "VP8 " && buf.length >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (chunk === "VP8L" && buf.length >= 25) {
        const bits = buf.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }

    // SVG fallback
    const head = buf.toString("utf8", 0, Math.min(buf.length, 512));
    const vb = head.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i);
    if (vb) {
      const w = Math.round(Number(vb[1]));
      const h = Math.round(Number(vb[2]));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  } catch {
    return null;
  }
  return null;
}

function imgDimAttrs(dims, fallback = null) {
  const d = dims && dims.width > 0 && dims.height > 0 ? dims : fallback;
  if (!d || !(d.width > 0) || !(d.height > 0)) return "";
  return ` width="${Math.round(d.width)}" height="${Math.round(d.height)}"`;
}

const EDITORIAL_CATALOG = [
  {
    file: "pexels-3998417.jpg",
    category: "barba",
    categoryLabel: "Barba & Navalha",
    title: "Alinhamento e desenho natural da barba",
    alt: "Imagem ilustrativa de modelagem de barba na tesoura",
  },
  {
    file: "pexels-12074386.jpg",
    category: "fade",
    categoryLabel: "Degradê / Fade",
    title: "Transição limpa e lateral baixa",
    alt: "Imagem ilustrativa de corte masculino degradê",
  },
  {
    file: "pexels-39559306.jpg",
    category: "classico",
    categoryLabel: "Corte Clássico",
    title: "Textura e volume controlados na tesoura",
    alt: "Imagem ilustrativa de corte clássico masculino na tesoura",
  },
  {
    file: "pexels-33448216.jpg",
    category: "acabamento",
    categoryLabel: "Acabamento & Máquina",
    title: "Contorno definido e linhas precisas",
    alt: "Imagem ilustrativa de acabamento com máquina",
  },
];

/**
 * Smart service filter based on Google Maps reviews/description/name:
 * always includes the 5 core barbershop services and conditionally adds extras only when supported by clues.
 */
export function filterServicesForLead(lead, dossie = "") {
  const services = [
    { id: "corte", name: "Corte Masculino", category: "cabelo", categoryLabel: "Cabelo", description: "Corte social, degradê ou tesoura com alinhamento de contornos e finalização limpa.", price: 0, priceLabel: "Consulte valores", duration: 30, featured: true, fromPrice: false },
    { id: "barboterapia", name: "Barba / Barboterapia", category: "barba", categoryLabel: "Barba & Combo", description: "Desenho e alinhamento dos fios na navalha com preparação da pele e acabamento preciso.", price: 0, priceLabel: "Consulte valores", duration: 30, featured: true, fromPrice: false },
    { id: "corte-barba", name: "Corte + Barba", category: "barba", categoryLabel: "Combo Completo", description: "Sessão integrada de corte e barba para sair com o visual alinhado em uma única ida.", price: 0, priceLabel: "Consulte valores", duration: 60, featured: true, fromPrice: false },
    { id: "acabamento", name: "Acabamento (Pezinho)", category: "acabamento", categoryLabel: "Acabamento", description: "Manutenção rápida de nuca, costeletas e contorno entre um corte e outro.", price: 0, priceLabel: "Consulte valores", duration: 15, featured: false, fromPrice: false },
    { id: "sobrancelha", name: "Sobrancelha", category: "acabamento", categoryLabel: "Acabamento", description: "Limpeza e alinhamento discreto na navalha para manter a expressão natural.", price: 0, priceLabel: "Consulte valores", duration: 15, featured: false, fromPrice: false },
  ];

  const clueText = [
    lead?.nome,
    lead?.subnicho,
    lead?.reviews_text,
    lead?.motivo_selecao,
    dossie,
  ]
    .filter(Boolean)
    .join(" ");

  if (/infantil|crian[çc]a|kids|kid|filho|pai\s*&\s*filho/i.test(clueText)) {
    services.push({
      id: "corte-infantil",
      name: "Corte Infantil",
      category: "cabelo",
      categoryLabel: "Cabelo",
      description: "Corte confortável para crianças com acabamento cuidadoso.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 30,
      featured: false,
      fromPrice: false,
    });
  }
  if (/platinado|descolora[çc][ãa]o|nevou/i.test(clueText)) {
    services.push({
      id: "platinado",
      name: "Platinado",
      category: "acabamento",
      categoryLabel: "Estética & Química",
      description: "Descoloração e matização com proteção dos fios.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 120,
      featured: false,
      fromPrice: false,
    });
  }
  if (/luzes|reflexo|mechas/i.test(clueText)) {
    services.push({
      id: "luzes",
      name: "Luzes / Reflexo",
      category: "acabamento",
      categoryLabel: "Estética & Química",
      description: "Iluminação dos fios preservando o contraste natural.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 60,
      featured: false,
      fromPrice: false,
    });
  }
  if (/selagem|alisamento|progressiva|botox capilar/i.test(clueText)) {
    services.push({
      id: "selagem",
      name: "Selagem",
      category: "acabamento",
      categoryLabel: "Estética & Química",
      description: "Alinhamento térmico e redução de volume.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 60,
      featured: false,
      fromPrice: false,
    });
  }
  if (/limpeza facial|limpeza de pele|m[áa]scara black|black mask/i.test(clueText)) {
    services.push({
      id: "limpeza-facial",
      name: "Limpeza Facial",
      category: "acabamento",
      categoryLabel: "Cuidados Faciais",
      description: "Higienização facial e remoção de impurezas.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 20,
      featured: true,
      fromPrice: false,
    });
  }
  if (/depila[çc][ãa]o|cera nasal|auricular|nariz|orelha/i.test(clueText)) {
    services.push({
      id: "depilacao",
      name: "Depilação (Nasal / Auricular)",
      category: "acabamento",
      categoryLabel: "Cuidados Extras",
      description: "Remoção rápida e higiênica na cera.",
      price: 0,
      priceLabel: "Consulte valores",
      duration: 15,
      featured: false,
      fromPrice: false,
    });
  }

  return services;
}

export { selectBarbeariaArtDirection };

function deriveShortBrandName(brandName) {
  const clean = String(brandName || "Barbearia").trim();
  const stripped = clean
    .replace(/^barbearia\s+/i, "")
    .replace(/\s*[-–—|·]\s*.*$/, "")
    .trim();
  if (stripped && stripped.length <= 20) return stripped.toUpperCase();
  if (clean.length <= 18) return clean.toUpperCase();
  const words = (stripped || clean).split(/\s+/).filter(Boolean);
  const picked = words.slice(0, 2);
  if (words.length >= 3 && /^(de|da|do|dos|das|e)$/i.test(picked[picked.length - 1])) {
    picked.push(words[2]);
  }
  return picked.join(" ").toUpperCase();
}

function normalizeServiceCategory(rawCat) {
  const c = String(rawCat || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(combo|kit|completo|ritual)\b/.test(c) || (/\bbarba\b/.test(c) && /\b(corte|cabelo)\b/.test(c))) return "combo";
  if (c === "barba" || /\b(barba|navalha|bigode)\b/.test(c)) return "barba";
  if (c === "cabelo" || /\b(corte|cabelo|degrade|fade|social|maquina)\b/.test(c)) return "cabelo";
  return "acabamento";
}

function trimAtWordBoundary(text = "", maxLen = 180) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (!s || s.length <= maxLen) return s;
  const slice = s.slice(0, maxLen);
  const punctIdx = Math.max(slice.lastIndexOf("."), slice.lastIndexOf("!"), slice.lastIndexOf("?"));
  if (punctIdx >= Math.floor(maxLen * 0.55)) {
    return slice.slice(0, punctIdx + 1).trim();
  }
  const spaceIdx = slice.lastIndexOf(" ");
  if (spaceIdx >= Math.floor(maxLen * 0.5)) {
    return `${slice.slice(0, spaceIdx).trim()}...`;
  }
  return `${slice.trim()}...`;
}

function resolveProductDisplayName(rawName = "", photoPath = "", idx = 0) {
  const clean = String(rawName || "").trim();
  const isTechOrGeneric = !clean
    || /^produto\s+da\s+barbearia/i.test(clean)
    || /^item\s+da\s+linha/i.test(clean)
    || /^(ab|ig|img|image|foto|photo|whatsapp|upload|asset)[-_ ]/i.test(clean)
    || /^[a-f0-9]{6,}$/i.test(clean)
    || /\.(jpe?g|png|webp|avif)$/i.test(clean);
  if (!isTechOrGeneric) return clean;

  const probe = `${clean} ${String(photoPath || "")}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/pasta.*black|black.*pasta/.test(probe)) return "Pasta Modeladora Black";
  if (/pasta/.test(probe)) return "Pasta Modeladora";
  if (/oleo/.test(probe)) return "Óleo para Barba";
  if (/pomada/.test(probe)) return "Pomada Finalizadora";
  if (/balm/.test(probe)) return "Balm para Barba";
  if (/shampoo/.test(probe)) return "Shampoo Masculino";
  if (/minoxidil|tonico|locao/.test(probe)) return "Loção Capilar";
  if (/cera/.test(probe)) return "Cera Modeladora";
  if (/gel/.test(probe)) return "Gel Fixador";
  if (/pente|escova/.test(probe)) return "Acessório de Barbearia";
  return "Item da Linha";
}

export function renderServiceCategoryIcon(service = {}) {
  const name = String(service?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const cat = String(service?.category || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const probe = `${name} ${cat}`;

  // Perfil barbudo: combo / barboterapia
  if (/\b(combo|barboterapia|ritual|completo)\b/.test(probe) || (/\bbarba\b/.test(probe) && /\b(corte|cabelo)\b/.test(probe))) {
    return `<svg class="b-service-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon-type="bearded-profile"><path d="M12 3a5 5 0 0 0-5 5v2.5c0 1.2.4 2.3 1 3.2L12 18l4-4.3c.6-.9 1-2 1-3.2V8a5 5 0 0 0-5-5Z"/><path d="M7 11c.8 1.8 2.6 3 5 3s4.2-1.2 5-3"/><path d="M9 17.5V21"/><path d="M15 17.5V21"/></svg>`;
  }

  // Navalha dobrável: barba / acabamento
  if (/\b(barba|navalha|bigode|pezinho|acabamento|contorno)\b/.test(probe) || cat === "barba") {
    return `<svg class="b-service-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon-type="razor"><path d="M4 18 17 5l2.5 2.5-11 11"/><path d="M4 18a2 2 0 0 0 2.8 2.8L19 14"/><circle cx="6.5" cy="18.5" r="1"/></svg>`;
  }

  // Máquina / pente: degradê / fade / sobrancelha
  if (/\b(degrade|fade|sobrancelha|maquina|pente|zero)\b/.test(probe)) {
    return `<svg class="b-service-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon-type="clipper"><rect x="8" y="6" width="8" height="14" rx="2"/><path d="M9 6V3m3 3V3m3 3V3"/><path d="M10 11h4"/><path d="M12 14v3"/></svg>`;
  }

  // Tesoura: corte / tesoura / padrão
  return `<svg class="b-service-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon-type="scissors"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/></svg>`;
}

function getServiceAutoBadge(svc = {}) {
  const norm = String(svc?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(primeiro|boas[- ]vindas|primeira vez)\b/.test(norm)) return "Boas-Vindas";
  if (/\b(ritual|barboterapia|combo|corte\s*\+\s*barba)\b/.test(norm) || /\bbarba\b/.test(norm) && /\b(corte|cabelo)\b/.test(norm)) return "Ritual Completo";
  if (svc?.featured || /\b(degrade|fade|navalhado)\b/.test(norm)) return "Mais Pedido";
  return "";
}

function inferServiceCategoryLabel(svc) {
  const rawLabel = String(svc?.categoryLabel || "").trim();
  if (rawLabel && !/^atendimento$/i.test(rawLabel)) return rawLabel;
  const name = String(svc?.name || "").toLowerCase();
  const cat = String(svc?.category || "").toLowerCase();
  if ((/corte/.test(name) && /barba/.test(name)) || /combo/.test(name) || /combo/.test(cat)) {
    return "Combo Completo";
  }
  if (cat === "barba" || /barba/.test(name)) return "Barba & Combo";
  if (cat === "cabelo" || /corte|degrad[eê]|fade|social/.test(name)) return "Cabelo";
  if (cat === "acabamento" || /sobrancelha|pezinho|acabamento|pigmenta/.test(name)) return "Acabamento";
  return "Cabelo";
}

function formatPriceLabel(svc) {
  if (svc?.priceLabel && !/^sob consulta$/i.test(String(svc.priceLabel).trim())) {
    return String(svc.priceLabel).trim();
  }
  const num = Number(svc?.price || 0);
  if (Number.isFinite(num) && num > 0) {
    return `R$ ${num.toFixed(2).replace(".", ",")}`;
  }
  return "Consulte valores";
}

function copyEditorialCatalogAssets(assetsDir, { protectedFiles = new Set() } = {}) {
  const copied = [];
  if (!fs.existsSync(REPO_EDITORIAL_BARBER_DIR)) return copied;
  for (const item of EDITORIAL_CATALOG) {
    const src = path.join(REPO_EDITORIAL_BARBER_DIR, item.file);
    if (fs.existsSync(src)) {
      safeCopyEditorialAsset(src, path.join(assetsDir, item.file), { protectedFiles });
      const dims = readImageDimensionsSync(src) || { width: 1200, height: 900 };
      copied.push({
        ...item,
        src: `./assets/${item.file}`,
        width: dims.width,
        height: dims.height,
        isIllustrative: true,
      });
    }
  }
  const poleSrc = path.join(REPO_EDITORIAL_BARBER_DIR, "pexels-7922651.jpg");
  if (fs.existsSync(poleSrc)) {
    safeCopyEditorialAsset(poleSrc, path.join(assetsDir, "pexels-7922651.jpg"), { protectedFiles });
    safeCopyEditorialAsset(poleSrc, path.join(assetsDir, "hero-bg.jpg"), { protectedFiles });
  }
  return copied;
}

/**
 * Normalizes raw lead + visual assets into a clean, decoupled Barbearia V3 configuration.
 */
const GMAPS_UI_NOISE_RE = /^(avalia[çc][õo]es|rotas|compartilhar|salvar|vis[ãa]o geral|sobre|fotos|enviar para|ligar|site|menu|servi[çc]os|aberto|fechado|fecha [àa]s|abre [àa]s|local guide|\d+\s+avalia[çc][õo]es|\d+[.,]\d+\s*★?|ver mais|mais|traduzir|curtir|responder|propriet[áa]rio)$/i;
const GMAPS_PHONE_OR_TIME_RE = /(\(\d{2}\)\s*\d{4,5}[-\s]?\d{4}|\b\d{1,2}[:h]\d{0,2}\s*(às|as|-)\s*\d{1,2}[:h]\d{0,2}\b|\b\d{5}-\d{3}\b)/i;
const GMAPS_POSITIVE_HINT_RE = /(excelente|otim[oa]|ótim[oa]|bom|boa|melhor|recomendo|top|qualidade|atendimento|profissiona|educad|corte|barba|ambiente|limp|pontual|caprich|nota\s*10|parab[ée]ns|satisfeit|agrad[áa]vel|impec[áa]vel|show)/i;

/**
 * Extracts up to 3 real customer compliments from Google Maps `reviews_text`,
 * filtering UI chrome noise, hours, addresses and phone numbers without inventing authors or ratings.
 */
export function extractReviewsFromGoogleMapsText(reviewsText = "", { leadRating = null } = {}) {
  const raw = String(reviewsText || "").trim();
  if (!raw) return [];

  const chunks = raw
    .split(/\r?\n|\s*[|•]\s*|\s+·\s+/)
    .map((part) =>
      String(part || "")
        .replace(/^["'“”‘’\-\s]+|["'“”‘’\-\s]+$/g, "")
        .replace(/\b(h[áa]\s+\d+\s+(dia|dias|semana|semanas|m[êe]s|meses|ano|anos)|um\s+(dia|m[êe]s|ano)\s+atr[áa]s)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);

  const seen = new Set();
  const out = [];
  const ratingVal = Number.isFinite(Number(leadRating)) && Number(leadRating) > 0
    ? Math.max(1, Math.min(5, Math.round(Number(leadRating))))
    : 0;

  for (const chunk of chunks) {
    if (out.length >= 3) break;
    if (chunk.length < 22 || chunk.length > 260) continue;
    if (GMAPS_UI_NOISE_RE.test(chunk)) continue;
    if (GMAPS_PHONE_OR_TIME_RE.test(chunk)) continue;
    if (/^(rua|av\.?|avenida|estrada|rodovia|travessa)\b/i.test(chunk)) continue;
    if (!GMAPS_POSITIVE_HINT_RE.test(chunk)) continue;
    const normKey = chunk.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!normKey || seen.has(normKey)) continue;
    seen.add(normKey);
    out.push({
      id: `gmaps-rev-${out.length + 1}`,
      author: "Cliente no Google Maps",
      text: chunk,
      rating: ratingVal,
      source: "Google Maps",
      hidden: false,
    });
  }

  return out;
}

function deterministicHashIndex(seed = "", mod = 1) {
  let h = 2166136261;
  const str = String(seed || "");
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % Math.max(1, mod);
}

/**
 * Generates deterministic, contextual hero copy combining real lead facts
 * (bairro, cidade, foundedYear, rating, reviewsCount, subnicho) with zero generic boilerplate.
 */
export function buildContextualBarbeariaCopy({
  lead = {},
  brandName = "Barbearia",
  unitLabel = "",
  foundedYear = "",
  rating = null,
  reviewsCount = null,
  dirKey = "heritage",
} = {}) {
  const bairro = String(lead?.bairro || "").trim();
  const cidade = String(lead?.cidade || "").trim();
  const subnicho = String(lead?.subnicho || "").trim();
  const locPhrase = bairro && cidade
    ? `em ${bairro}, ${cidade}`
    : bairro
      ? `em ${bairro}`
      : cidade
        ? `em ${cidade}`
        : unitLabel
          ? `em ${unitLabel}`
          : "";
  const ratingPhrase = rating && reviewsCount
    ? `nota ${rating} ★ em ${reviewsCount} avaliações reais no Google`
    : rating
      ? `avaliação ${rating} ★ no Google`
      : "";
  const foundedPhrase = foundedYear ? `desde ${foundedYear}` : "";

  const seed = `${brandName}|${bairro}|${cidade}|${dirKey}|${foundedYear}`;

  const kickerParts = [];
  if (foundedYear) kickerParts.push(`Desde ${foundedYear}`);
  if (bairro && cidade) kickerParts.push(`${bairro} · ${cidade}`);
  else if (unitLabel) kickerParts.push(unitLabel);
  else if (subnicho) kickerParts.push(subnicho);
  const kicker = kickerParts.length > 0 ? kickerParts.join(" · ") : "Barbearia";

  const templatesByDir = {
    heritage: [
      () => `Corte clássico, navalha precisa e rotina de cuidado ${locPhrase}${foundedPhrase ? ` ${foundedPhrase}` : ""}${ratingPhrase ? ` — ${ratingPhrase}` : ""}.`,
      () => `${foundedYear ? `Atuando desde ${foundedYear}` : "Barbearia de referência"} ${locPhrase}, unindo acabamento clássico e horário confirmado sem espera.`,
      () => `Cadeira clássica, barba alinhada e atendimento marcado ${locPhrase}${ratingPhrase ? `, reconhecida com ${ratingPhrase}` : ""}.`,
    ],
    "street-dark": [
      () => `Degradê limpo, acabamento afiado e presença forte ${locPhrase}${ratingPhrase ? ` · ${ratingPhrase}` : ""}.`,
      () => `${brandName} ${locPhrase}${foundedPhrase ? ` (${foundedPhrase})` : ""}: corte moderno, barba desenhada e horário reservado direto no celular.`,
      () => `Estética urbana, navalha de precisão e agenda rápida ${locPhrase}${ratingPhrase ? ` — ${ratingPhrase}` : ""}.`,
    ],
    "grooming-minimal": [
      () => `Serviços bem definidos, transparência e agendamento ágil ${locPhrase}${ratingPhrase ? ` · ${ratingPhrase}` : ""}.`,
      () => `${brandName} ${locPhrase}${foundedPhrase ? `, ${foundedPhrase}` : ""}: escolha o corte ou barba e confirme seu horário em segundos.`,
      () => `Grooming masculino objetivo ${locPhrase}${ratingPhrase ? `, avaliado em ${ratingPhrase}` : ""}, sem filas e com confirmação direta.`,
    ],
    "industrial-craft": [
      () => `Ofício de barbearia, técnica consistente e cadeira marcada ${locPhrase}${foundedPhrase ? ` ${foundedPhrase}` : ""}.`,
      () => `${brandName} ${locPhrase}: corte estruturado, barba na navalha${ratingPhrase ? ` e ${ratingPhrase}` : " e agendamento direto"}.`,
      () => `Precisão no degradê e no acabamento ${locPhrase}${foundedPhrase ? ` (${foundedPhrase})` : ""} — reserve seu horário sem complicação.`,
    ],
  };

  const variants = templatesByDir[dirKey] || templatesByDir.heritage;
  const chosen = variants[deterministicHashIndex(seed, variants.length)]();
  const subtitle = chosen.replace(/\s{2,}/g, " ").replace(/\s+([,.:;—])/g, "$1").trim();
  return { kicker, subtitle };
}

export function normalizeBarbeariaConfig({
  lead,
  palette,
  assets = {},
  services = [],
  demoMode = false,
  hoursData = null,
  editorialGallery = [],
  realPhotoCount = 0,
  artDirection = null,
  editableContent = null,
  sources = {},
}) {
  const ed = editableContent ? normalizeEditableContent(editableContent) : null;
  const brandName = String(ed?.identity?.brandName || lead?.nome || "Barbearia").trim();
  const brandShortName = String(lead?.brand_short_name || deriveShortBrandName(brandName)).trim();
  const unitLabel = String(
    lead?.unit_label ?? ([lead?.bairro, lead?.cidade].filter(Boolean).join(", ") || "")
  ).trim();
  const resolvedArt = artDirection || selectBarbeariaArtDirection({ lead, palette, logoVariants: assets.logoVariants, approvedSlots: assets.approvedSlots });
  const fontPreset = String(lead?.font_preset || resolvedArt.fontPreset).trim();

  const rawWa = ed?.location?.whatsapp || lead?.whatsapp || "";
  const digits = demoMode ? "" : String(ed?.location?.whatsapp || lead?.whatsapp_digits || "").replace(/\D/g, "");
  const whatsappDisplay = String(rawWa || (digits ? digits : "")).trim();
  const rawAddress = String(ed?.location?.address || lead?.endereco || "").trim();
  const dupAddrMatch = rawAddress.match(/^(.+?\b\d{5}-\d{3})\s*-\s*.+?\b\d{5}-\d{3}$/);
  const address = dupAddrMatch ? dupAddrMatch[1].trim() : rawAddress;
  const mapsUrl = ed?.location?.mapsUrl || (address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
    : "");

  const ratingNum = Number(lead?.rating ?? lead?.avaliacao);
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null;
  const reviewsNum = Number(lead?.reviews_count ?? lead?.review_count ?? lead?.total_avaliacoes);
  const reviewsCount = Number.isFinite(reviewsNum) && reviewsNum > 0 ? Math.trunc(reviewsNum) : null;

  const abSource = sources?.appbarber?.status === "collected" ? sources.appbarber.payload?.data : null;
  const locks = ed?.lockedFields || {};

  const instagramHandle = String(ed?.location?.instagram || lead?.instagram || "").trim();
  const externalBookingUrl = String(
    ed?.booking?.appbarberUrl ||
      lead?.external_booking_url ||
      lead?.appbarber_url ||
      (!locks.booking ? abSource?.bookingUrl || "" : "")
  ).trim();

  let hoursSummary = "";
  const dossierPhotos = Array.isArray(assets.dossierPhotos) ? assets.dossierPhotos : [];
  const extractedHours = dossierPhotos.map((p) => p?.detectedEntities?.hoursText).find(Boolean) || "";
  const extractedFoundedYear = dossierPhotos.map((p) => p?.detectedEntities?.foundedYear).find(Boolean) || "";

  if (ed?.location?.hoursSummary) {
    hoursSummary = ed.location.hoursSummary;
  } else if (hoursData && Array.isArray(hoursData.days) && hoursData.days.length > 0) {
    const firstOpen = hoursData.days.find((d) => !d.closed && d.open && d.close);
    hoursSummary = firstOpen
      ? `Atendimento confirmado (${firstOpen.open} às ${firstOpen.close})`
      : "Horários confirmados";
  } else if (lead?.hours_summary) {
    hoursSummary = String(lead.hours_summary).trim();
  } else if (!locks.location && abSource?.hoursSummary) {
    hoursSummary = String(abSource.hoursSummary).trim();
  } else if (extractedHours) {
    hoursSummary = extractedHours;
  }

  const manualVisibleServices = ed?.services?.length > 0 ? ed.services.filter((s) => !s.hidden) : null;
  const onlyPlaceholderServices = !manualVisibleServices || manualVisibleServices.length === 0 || manualVisibleServices.every(
    (s) => s?.source === "resolved" && !(Number(s?.price) > 0) && !String(s?.priceText || "").trim()
  );
  const abServices = (!locks.services || onlyPlaceholderServices) && onlyPlaceholderServices && Array.isArray(abSource?.services) && abSource.services.length > 0
    ? abSource.services.map((s, idx) => ({
        ...s,
        id: s.id || `ab-svc-${idx + 1}`,
        confirmedDuration: Number(s.duration) > 0,
        source: "appbarber",
      }))
    : null;
  const effectiveServices = abServices || (manualVisibleServices && manualVisibleServices.length > 0 ? manualVisibleServices : services);
  const topSelection = selectTopAppBarberServices(effectiveServices, 10);

  const mapServiceEntry = (svc, idx) => {
    const cat = normalizeServiceCategory(svc.category || svc.name);
    const numPrice = Number(svc?.price || 0);
    const hasNumPrice = Number.isFinite(numPrice) && numPrice > 0;
    const rawDuration = Number(svc?.duration || 0);
    const hasDuration = Boolean((svc.confirmedDuration || svc.source === "manual" || svc.source === "appbarber") && rawDuration > 0);
    const durationMin = hasDuration ? Math.round(rawDuration) : 0;
    const rawDesc = String(svc.description || "").trim();
    const cleanDesc = rawDesc === "Atendimento personalizado na unidade." ? "" : rawDesc;
    return {
      id: svc.id || `svc-${idx + 1}`,
      name: String(svc.name || "Serviço").trim(),
      category: cat,
      categoryLabel: inferServiceCategoryLabel({ ...svc, category: cat }),
      description: cleanDesc,
      price: hasNumPrice ? numPrice : 0,
      priceLabel: svc.priceText ? svc.priceText : formatPriceLabel(svc),
      durationMin,
      durationLabel: hasDuration ? `${durationMin} min` : "Atendimento sob horário",
      bookingUrl: String(svc.bookingUrl || "").trim(),
      featured: Boolean(svc.featured),
    };
  };

  const normalizedServices = topSelection.services.map(mapServiceEntry);
  const normalizedVipPlans = topSelection.vipPlans.map((p, idx) => mapServiceEntry(p, 100 + idx));
  const normalizedVipPlan = normalizedVipPlans[0] || null;

  const hasApprovedHero = Boolean(assets.approvedSlots?.hero);
  const manualGalleryMap = new Map((ed?.gallery || []).map((g) => [g.id, g]));
  const approvedGallery = (assets.approvedSlots?.gallery || [])
    .map((g, idx) => {
      const ov = manualGalleryMap.get(g.photo.id) || null;
      if (ov?.hidden) return null;
      const cat = ov?.category || g.photo.category || "cortes";
      const cleanLabel = sanitizeGalleryTagLabel(cat);
      const cleanCaption = ov?.caption || g.photo.caption || "";
      return {
        id: g.photo.id,
        file: g.files.desktopJpg,
        src: `./assets/enhanced/${g.files.desktopJpg}`,
        desktopWebp: `./assets/enhanced/${g.files.desktopWebp}`,
        mobileWebp: `./assets/enhanced/${g.files.mobileWebp}`,
        mobileJpg: `./assets/enhanced/${g.files.mobileJpg}`,
        category: cat === "barbas" || cat === "barba" ? "barba" : cat === "cortes" || cat === "fade" ? "fade" : "classico",
        categoryLabel: cleanLabel,
        title: ov?.title || sanitizeEditorialAlt(cleanCaption, cat, brandName),
        alt: sanitizeEditorialAlt(cleanCaption, cat, brandName),
        width: g.photo.width || 1080,
        height: g.photo.height || 1350,
        order: ov?.order ?? idx,
        isIllustrative: false,
        sourceUrl: g.photo.sourceUrl || "",
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);

  const finalGallery = approvedGallery.length > 0 ? approvedGallery : editorialGallery;
  const hasEditorialHero = !hasApprovedHero && finalGallery.length > 0;
  const heroImage = hasApprovedHero
    ? `./assets/enhanced/${assets.approvedSlots.hero.files.desktopJpg}`
    : hasEditorialHero
      ? finalGallery[0].src
      : "";
  const heroDims = hasApprovedHero
    ? { width: assets.approvedSlots.hero.photo.width || 1600, height: assets.approvedSlots.hero.photo.height || 1000 }
    : hasEditorialHero
      ? { width: finalGallery[0].width || 1200, height: finalGallery[0].height || 900 }
      : null;

  // Strict anti-duplication: exclude any photo already in hero or gallery
  const usedIds = new Set([
    ...(assets.approvedSlots?.hero ? [assets.approvedSlots.hero.photo.id] : []),
    ...approvedGallery.map((g) => g.id),
  ]);
  const approvedExpCandidates = [
    ...(assets.approvedSlots?.experienceList || []),
    ...(assets.approvedSlots?.experience ? [assets.approvedSlots.experience] : []),
  ];
  const manualStructureMap = new Map((ed?.structure || []).map((s, idx) => [s.id, { ...s, _idx: idx }]));
  const seenExpIds = new Set();
  const approvedExpList = approvedExpCandidates
    .filter((c) => {
      const pid = c?.photo?.id;
      if (!pid || usedIds.has(pid) || seenExpIds.has(pid)) return false;
      seenExpIds.add(pid);
      return true;
    })
    .filter((c) => !manualStructureMap.get(c.photo.id)?.hidden)
    .sort((a, b) => {
      const oa = manualStructureMap.get(a.photo.id)?.order ?? 9999;
      const ob = manualStructureMap.get(b.photo.id)?.order ?? 9999;
      return oa - ob;
    });
  const approvedExp = approvedExpList[0] || null;
  if (approvedExp) usedIds.add(approvedExp.photo.id);
  const approvedExpExtra = approvedExpList.slice(1, 3);
  approvedExpExtra.forEach((ex) => usedIds.add(ex.photo.id));
  const approvedLocationPhoto = approvedExpCandidates.find((c) => !usedIds.has(c.photo.id)) || null;
  if (approvedLocationPhoto) usedIds.add(approvedLocationPhoto.photo.id);

  const expItem = editorialGallery.find((g) => g.file === "pexels-39559306.jpg");
  const expFallback = approvedGallery.length === 0 ? (expItem?.src || "") : "";
  const expDims = approvedExp
    ? { width: approvedExp.photo.width || 1200, height: approvedExp.photo.height || 900 }
    : expFallback
      ? { width: expItem.width || 1200, height: expItem.height || 900 }
      : null;
  const locationPhotoSrc = approvedLocationPhoto ? `./assets/enhanced/${approvedLocationPhoto.files.desktopJpg}` : "";
  const locationPhotoDims = approvedLocationPhoto
    ? { width: approvedLocationPhoto.photo.width || 1200, height: approvedLocationPhoto.photo.height || 900 }
    : null;

  const TECH_TEAM_TOKENS = new Set([
    "team", "photo", "foto", "fotos", "desktop", "mobile", "img", "image",
    "whatsapp", "print", "screen", "screenshot", "file", "upload", "asset",
    "assets", "enhanced", "barbeiro", "barbeira", "barbeiros", "barbeiras",
    "equipe", "profissional", "especialista", "unidade", "corte", "barba",
    "ab", "ig", "at", "avatar", "untitled", "jpg", "jpeg", "png", "webp", "avif",
  ]);

  const resolveTeamMemberName = ({ name = "", caption = "", alt = "", photo = "" } = {}) => {
    const direct = String(name || "").trim();
    if (direct) return direct;
    const brandTokens = String(brandName || "")
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleanCandidate = (raw = "") => {
      let s = String(raw || "").trim();
      if (!s) return "";
      if (brandTokens) {
        s = s.replace(new RegExp(brandTokens, "gi"), " ");
      }
      s = s
        .replace(/\.(jpe?g|png|webp|avif)$/i, "")
        .replace(/[·|\-–—_.]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!s) return "";

      const filtered = s
        .split(" ")
        .map((w) => w.trim())
        .filter((w) => {
          if (!w) return false;
          const lower = w.toLowerCase();
          if (TECH_TEAM_TOKENS.has(lower)) return false;
          if (/^\d+$/.test(lower)) return false;
          if (/^[a-f0-9]{6,}$/i.test(lower)) return false;
          return true;
        });

      const joined = filtered.join(" ").trim();
      if (!joined || joined.length < 2) return "";
      if (joined === joined.toLowerCase()) {
        return filtered
          .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
          .join(" ");
      }
      return joined;
    };
    const fromCaption = cleanCandidate(caption);
    if (fromCaption) return fromCaption;
    const fromAlt = cleanCandidate(alt);
    if (fromAlt) return fromAlt;
    if (photo && !/^data:/i.test(photo)) {
      const base = path.basename(String(photo).split("?")[0]).replace(/\.(jpe?g|png|webp|avif)$/i, "").replace(/[-_.]+/g, " ");
      const fromFile = cleanCandidate(base);
      if (fromFile) return fromFile;
    }
    return "Especialista da Casa";
  };

  const approvedTeamPhotos = (assets.approvedSlots?.team || []).map((t) => {
    const entityName = t.photo?.detectedEntities?.barberNames?.[0] || "";
    const altClean = sanitizeEditorialAlt(t.photo.caption, "equipe", brandName);
    const displayName = resolveTeamMemberName({
      name: entityName,
      caption: t.photo?.caption || "",
      alt: altClean,
      photo: t.photo?.rawFile || t.files?.desktopJpg || "",
    });
    return {
      id: t.photo.id,
      name: displayName,
      role: "Barbeiro · Equipe",
      bio: "",
      photoSrc: `./assets/enhanced/${t.files.desktopJpg}`,
      mobileWebp: `./assets/enhanced/${t.files.mobileWebp}`,
      desktopWebp: `./assets/enhanced/${t.files.desktopWebp}`,
      width: t.photo.width || 800,
      height: t.photo.height || 1066,
      source: "real_approved",
    };
  });
  const abProfessionals = !locks.team && Array.isArray(abSource?.professionals) && abSource.professionals.length > 0
    ? abSource.professionals.map((pro, idx) => {
        const matched = approvedTeamPhotos.find(
          (tp) => tp.name && pro.name && tp.name.toLowerCase().includes(pro.name.toLowerCase())
        ) || approvedTeamPhotos[idx] || null;
        return {
          id: pro.id || `ab-pro-${idx + 1}`,
          name: resolveTeamMemberName({
            name: pro.name,
            caption: matched?.name || "",
            photo: matched?.photoSrc || pro.photoUrl || "",
          }),
          role: pro.role || "Barbeiro · Equipe",
          bio: pro.bio || "",
          photoSrc: matched?.photoSrc || pro.photoUrl || "",
          mobileWebp: matched?.mobileWebp || "",
          desktopWebp: matched?.desktopWebp || "",
          width: matched?.width || 800,
          height: matched?.height || 1066,
          source: "appbarber",
        };
      })
    : [];
  const mergedAutoTeam = abProfessionals.length > 0
    ? [
        ...abProfessionals,
        ...approvedTeamPhotos.filter((tp) => !abProfessionals.some((ap) => ap.photoSrc && ap.photoSrc === tp.photoSrc)),
      ]
    : approvedTeamPhotos;

  const teamList = ed?.team?.length > 0
    ? ed.team.filter((t) => !t.hidden).map((t) => ({
        ...t,
        photoSrc: t.photoSrc || t.imageUrl || t.photo || "",
        name: resolveTeamMemberName({
          name: t.name,
          caption: t.caption || "",
          alt: t.alt || "",
          photo: t.photoSrc || t.imageUrl || t.photo || "",
        }),
        width: 800,
        height: 1066,
      }))
    : mergedAutoTeam;

  const approvedProductPhotos = (assets.approvedSlots?.products || []).map((p, idx) => {
    const entityProd = p.photo?.detectedEntities?.productNames?.[0] || "";
    const altClean = sanitizeEditorialAlt(p.photo.caption, "produtos", brandName);
    const rawCandidate = entityProd || (!altClean.includes("·") ? altClean : "");
    const displayName = resolveProductDisplayName(rawCandidate, p.photo?.rawFile || p.files?.desktopJpg || "", idx);
    return {
      id: p.photo.id,
      name: displayName,
      description: "",
      category: "Cuidados",
      price: 0,
      photoSrc: `./assets/enhanced/${p.files.desktopJpg}`,
      mobileWebp: `./assets/enhanced/${p.files.mobileWebp}`,
      desktopWebp: `./assets/enhanced/${p.files.desktopWebp}`,
      width: p.photo.width || 900,
      height: p.photo.height || 1200,
      source: "real_approved",
    };
  });
  const manualProducts = ed?.products?.length > 0
    ? ed.products.filter((p) => !p.hidden).map((p, idx) => ({
        ...p,
        name: resolveProductDisplayName(p.name, p.photoSrc || p.imageUrl || p.photo || "", idx),
        photoSrc: p.photoSrc || p.imageUrl || p.photo || "",
        width: 900,
        height: 1200,
      }))
    : [];
  const hiddenManualProductRefs = new Set([
    ...(ed?.products || []).filter((p) => p.hidden).flatMap((p) => [p.id, p.photoSrc, p.imageUrl].filter(Boolean)),
    ...(ed?.hiddenAssets || []),
    ...(ed?.rejectedAssets || []),
  ]);
  const isProductHidden = (ap) => {
    for (const ref of hiddenManualProductRefs) {
      if (!ref) continue;
      if (ref === ap.id || ref === ap.photoSrc || ref === ap.mobileWebp || ref === ap.desktopWebp) return true;
      if (ap.id && String(ref).includes(ap.id)) return true;
    }
    return false;
  };
  const visibleApprovedProducts = approvedProductPhotos.filter((ap) => !isProductHidden(ap));
  const productsList = manualProducts.length > 0
    ? [
        ...manualProducts,
        ...visibleApprovedProducts.filter((ap) => {
          const alreadyInManual = manualProducts.some((mp) => (mp.photoSrc && mp.photoSrc.includes(ap.id)) || (mp.imageUrl && mp.imageUrl.includes(ap.id)) || mp.id === ap.id);
          return !alreadyInManual;
        }),
      ]
    : visibleApprovedProducts;

  const commercialInfoAssets = (assets.approvedSlots?.commercialInfo || []).map((ci) => ({
    id: ci.photo.id,
    category: ci.photo.category,
    src: `./assets/enhanced/${ci.files.desktopJpg}`,
    mobileWebp: `./assets/enhanced/${ci.files.mobileWebp}`,
    desktopWebp: `./assets/enhanced/${ci.files.desktopWebp}`,
    alt: sanitizeEditorialAlt(ci.photo.description || ci.photo.caption, ci.photo.category, brandName),
    width: ci.photo.width || 900,
    height: ci.photo.height || 1350,
  }));

  const testimonialsList = ed?.reviews?.length > 0
    ? ed.reviews.filter((r) => !r.hidden)
    : extractReviewsFromGoogleMapsText(lead?.reviews_text || "", { leadRating: ratingNum });
  const mergedAbout = {
    ...(ed?.about || {}),
    foundedYear: ed?.about?.foundedYear || extractedFoundedYear || "",
  };

  return {
    brandName,
    brandShortName,
    unitLabel,
    leadContext: {
      bairro: String(lead?.bairro || "").trim(),
      cidade: String(lead?.cidade || "").trim(),
      subnicho: String(lead?.subnicho || "").trim(),
    },
    identity: ed?.identity || {},
    about: mergedAbout,
    bookingPrefs: ed?.booking || {},
    palette,
    artDirection: resolvedArt,
    fontPreset,
    emblemSvg: generateMonogramSvg(brandName, palette),
    whatsappDigits: digits,
    whatsappDisplay,
    address,
    mapsUrl,
    rating,
    reviewsCount,
    instagramHandle,
    hours: hoursData,
    hoursSummary,
    externalBookingUrl,
    demoMode,
    services: normalizedServices,
    vipPlan: normalizedVipPlan,
    vipPlans: normalizedVipPlans,
    team: teamList,
    products: productsList,
    commercialInfoAssets,
    testimonials: testimonialsList,
    confirmedPlans: assets.confirmedPlans || [],
    confirmedProducts: assets.confirmedProducts || [],
    confirmedPromotions: assets.confirmedPromotions || [],
    gallery: finalGallery,
    logoVariants: assets.logoVariants || null,
    images: {
      hero: heroImage,
      heroDims,
      heroPicture: hasApprovedHero ? assets.approvedSlots.hero : null,
      heroAlt: hasApprovedHero
        ? sanitizeEditorialAlt(assets.approvedSlots.hero.photo.caption, "ambiente", brandName)
        : hasEditorialHero
          ? `Imagem ilustrativa de barbearia para ${brandName}`
          : `Ambiente da ${brandName}`,
      heroIsIllustrative: !hasApprovedHero,
      experience: approvedExp ? `./assets/enhanced/${approvedExp.files.desktopJpg}` : expFallback,
      experiencePhotos: approvedExp
        ? [approvedExp, ...approvedExpExtra].map((ex) => {
            const ov = manualStructureMap.get(ex.photo?.id) || null;
            const rawCaption = ov?.caption || ov?.title || ex.photo?.caption || "";
            return {
              src: `./assets/enhanced/${ex.files.desktopJpg}`,
              alt: sanitizeEditorialAlt(rawCaption, "ambiente", brandName),
              width: ex.photo?.width || 1200,
              height: ex.photo?.height || 900,
            };
          })
        : [],
      experienceDims: expDims,
      experiencePicture: approvedExp || null,
      experienceAlt: approvedExp
        ? sanitizeEditorialAlt(approvedExp.photo.caption, "ambiente", brandName)
        : `Imagem ilustrativa de atendimento em barbearia`,
      experienceIsIllustrative: !approvedExp,
      location: locationPhotoSrc,
      locationDims: locationPhotoDims,
      locationPicture: approvedLocationPhoto || null,
      locationAlt: approvedLocationPhoto
        ? sanitizeEditorialAlt(approvedLocationPhoto.photo.caption, "ambiente", brandName)
        : "",
      logo: assets.logoVariants?.headerLogo || assets.logo || "./assets/emblem.svg",
      hasRealPhotos: approvedGallery.length > 0 || hasApprovedHero || approvedTeamPhotos.length > 0 || approvedProductPhotos.length > 0 || Boolean(approvedExp) || Boolean(approvedLocationPhoto),
    },
  };
}

function getFontStylesheetUrl(fontPreset) {
  if (fontPreset === "classic") {
    return "https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Cormorant+Garamond:ital,wght@0,500;1,400;1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap";
  }
  if (fontPreset === "modern") {
    return "https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap";
  }
  return "https://fonts.googleapis.com/css2?family=Archivo+Black&family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap";
}

export function buildBarbeariaDemoHtml(config) {
  const c = config;
  const waHref = !c.demoMode && c.whatsappDigits
    ? `https://wa.me/${c.whatsappDigits}?text=${encodeURIComponent(`Olá! Gostaria de agendar um horário na ${c.brandName}.`)}`
    : "#agendamento";
  const waTarget = !c.demoMode && c.whatsappDigits ? ' target="_blank" rel="noopener noreferrer"' : "";

  const ldJson = serializeJsonLd({
    "@context": "https://schema.org",
    "@type": "Barbershop",
    name: c.brandName,
    ...(c.address ? { address: { "@type": "PostalAddress", streetAddress: c.address, addressCountry: "BR" } } : {}),
    ...(c.whatsappDisplay ? { telephone: c.whatsappDisplay } : {}),
    ...(c.rating && c.reviewsCount
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: c.rating, reviewCount: String(c.reviewsCount) } }
      : {}),
  });

  const ogImageTag = c.images.location && !/^data:/i.test(c.images.location)
    ? `\n  <meta property="og:image" content="${escapeHtml(c.images.location)}">`
    : "";

  const dirKey = c.artDirection?.key || "heritage";
  const serviceCardsHtml = c.services
    .map((svc, idx) => {
      const classes = ["b-service-card"];
      if (svc.featured) classes.push("is-featured");
      const techIdx = String(idx + 1).padStart(2, "0");
      const iconHtml = renderServiceCategoryIcon(svc);
      const autoBadge = getServiceAutoBadge(svc);
      const badgeHtml = autoBadge ? `<span class="b-service-badge">${escapeHtml(autoBadge)}</span>` : "";
      const durText = svc.durationLabel || "Atendimento sob horário";
      const descHtml = svc.description ? `\n              <p class="b-service-desc">${escapeHtml(svc.description)}</p>` : "";
      const comboAttrs = `data-combo-toggle="${escapeHtml(svc.name)}" data-combo-price="${Number(svc.price || 0)}" data-combo-duration="${Number(svc.durationMin || 0)}" aria-pressed="false"`;
      const selectServiceAttrs = `data-select-service="${escapeHtml(svc.name)}" data-service-price="${Number(svc.price || 0)}" data-service-duration="${Number(svc.durationMin || 0)}"`;

      if (dirKey === "heritage") {
        return `          <article class="${classes.join(" ")} b-menu-row" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-menu-row-main">
              <div class="b-menu-row-head">
                <span class="b-service-icon-wrap">${iconHtml}</span>
                <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
                ${badgeHtml}
                <span class="b-selected-badge" hidden aria-hidden="true">Selecionado ✓</span>
                <span class="b-menu-leader" aria-hidden="true"></span>
                <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
              </div>${descHtml}
              <span class="b-service-meta">${escapeHtml(svc.categoryLabel)} · ${escapeHtml(durText)}</span>
            </div>
            <div class="b-service-actions">
              <button type="button" class="b-combo-btn b-service-combo-btn" ${comboAttrs}>+ Combo</button>
              <button type="button" class="b-select-service-btn b-menu-action" ${selectServiceAttrs}>Agendar</button>
            </div>
          </article>`;
      }
      if (dirKey === "grooming-minimal") {
        return `          <article class="${classes.join(" ")} b-table-row" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-table-info">
              <div class="b-table-tags">
                <span class="b-service-icon-wrap">${iconHtml}</span>
                <span class="b-service-tag">${escapeHtml(svc.categoryLabel)}</span>
                ${badgeHtml}
                <span class="b-selected-badge" hidden aria-hidden="true">Selecionado ✓</span>
              </div>
              <div class="b-menu-row-head">
                <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
                <span class="b-menu-leader" aria-hidden="true"></span>
                <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
              </div>${descHtml}
            </div>
            <div class="b-table-meta">
              <span class="b-service-meta">${escapeHtml(svc.categoryLabel)} · ${escapeHtml(durText)}</span>
            </div>
            <div class="b-service-actions">
              <button type="button" class="b-combo-btn b-service-combo-btn" ${comboAttrs}>+ Combo</button>
              <button type="button" class="b-select-service-btn" ${selectServiceAttrs}>Agendar</button>
            </div>
          </article>`;
      }
      return `          <article class="${classes.join(" ")}" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-service-top">
              <div class="b-service-top-left">
                <span class="b-service-icon-wrap">${iconHtml}</span>
                <span class="b-service-tag">${dirKey === "industrial-craft" ? `${techIdx} · ${escapeHtml(svc.categoryLabel)}` : escapeHtml(svc.categoryLabel)}</span>
                ${badgeHtml}
              </div>
              <span class="b-selected-badge" hidden aria-hidden="true">Selecionado ✓</span>
            </div>
            <div class="b-menu-row-head">
              <span class="b-service-icon-wrap b-mobile-only-icon">${iconHtml}</span>
              <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
              ${badgeHtml}
              <span class="b-menu-leader" aria-hidden="true"></span>
              <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
            </div>${descHtml ? descHtml.replace("\n              ", "\n            ") : ""}
            <div class="b-service-footer">
              <span class="b-service-meta">${escapeHtml(svc.categoryLabel)} · ${escapeHtml(durText)}</span>
              <div class="b-service-actions">
                <button type="button" class="b-combo-btn b-service-combo-btn" ${comboAttrs}>+ Combo</button>
                <button type="button" class="b-select-service-btn" ${selectServiceAttrs}>Agendar</button>
              </div>
            </div>
          </article>`;
    })
    .join("\n");

  const bookingChipsHtml = [
    `<button type="button" class="b-chip is-active" data-select-service="Atendimento Geral">Atendimento Geral</button>`,
    ...c.services.slice(0, 5).map(
      (svc) => `<button type="button" class="b-chip" data-select-service="${escapeHtml(svc.name)}">${escapeHtml(svc.name)}</button>`
    ),
  ].join("\n            ");

  const galleryItemsHtml = c.gallery.length > 0
    ? c.gallery
        .map(
          (item) => {
            const gDims = imgDimAttrs({ width: item.width, height: item.height }, { width: 1200, height: 900 });
            const mediaHtml = item.desktopWebp
              ? `<picture>
              <source type="image/webp" srcset="${escapeHtml(item.mobileWebp)} 640w, ${escapeHtml(item.desktopWebp)} 1080w" sizes="(max-width: 767px) 100vw, 50vw">
              <img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.alt)}"${gDims} decoding="async">
            </picture>`
              : `<img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.alt)}"${gDims} decoding="async">`;
            const captionHtml = !item.isIllustrative
              ? `\n            <figcaption>\n              <span class="b-gallery-tag">${escapeHtml(item.categoryLabel)}</span>\n            </figcaption>`
              : "";
            return `          <figure class="b-gallery-item" data-gallery-cat="${escapeHtml(item.category)}">
            ${mediaHtml}${captionHtml}
          </figure>`;
          }
        )
        .join("\n")
    : `          <div class="architectural-fallback">
            <strong>Portfólio da unidade</strong>
            <p>Solicite referências de cortes e estilos diretamente pelo WhatsApp da ${escapeHtml(c.brandName)}.</p>
          </div>`;

  const confirmedExtras = [
    ...c.confirmedPlans.map((p) => ({ kind: "Plano / Assinatura", ...p })),
    ...c.confirmedProducts.map((p) => ({ kind: "Produto", ...p })),
    ...c.confirmedPromotions.map((p) => ({ kind: "Promoção", ...p })),
  ];
  const extrasSectionHtml = confirmedExtras.length > 0
    ? `
    <section class="b-section b-section-dark" id="ofertas" aria-labelledby="b-ofertas-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">__SEC_NUM__ · Planos, Produtos &amp; Condições</span>
            <h2 id="b-ofertas-title" class="b-section-heading">Destaques confirmados da unidade.</h2>
          </div>
          <p class="b-section-note">Informações confirmadas a partir dos canais oficiais do estabelecimento.</p>
        </div>
        <div class="b-extras-grid">
          ${confirmedExtras.map((ex) => `<article class="b-extra-card">
            <span class="b-extra-tag">${escapeHtml(ex.kind)}</span>
            <strong>${escapeHtml(ex.content)}</strong>
            <span class="b-extra-price">${escapeHtml(ex.priceText || "Consulte valores")}</span>
          </article>`).join("\n          ")}
        </div>
      </div>
    </section>`
    : "";

  const ratingHtml = c.rating && c.reviewsCount
    ? `<span class="b-hero-rating-pill"><strong>${escapeHtml(c.rating)} ★</strong> · ${escapeHtml(String(c.reviewsCount))} avaliações no Google</span>`
    : "";

  const heroDimsAttr = imgDimAttrs(c.images.heroDims, { width: 1200, height: 900 });
  const expDimsAttr = imgDimAttrs(c.images.experienceDims, { width: 1200, height: 900 });
  const locDimsAttr = imgDimAttrs(c.images.locationDims, { width: 1200, height: 900 });

  const contextualCopy = buildContextualBarbeariaCopy({
    lead: c.leadContext || {},
    brandName: c.brandName,
    unitLabel: c.unitLabel,
    foundedYear: c.about?.foundedYear || "",
    rating: c.rating,
    reviewsCount: c.reviewsCount,
    dirKey,
  });

  const unitEyebrow = escapeHtml(contextualCopy.kicker);

  const proofFacts = [];
  if (c.rating) proofFacts.push({ label: `${c.rating} ★`, sub: c.reviewsCount ? `${c.reviewsCount} avaliações` : "Avaliação confirmada" });
  if (c.about?.foundedYear) proofFacts.push({ label: `Desde ${c.about.foundedYear}`, sub: c.unitLabel || "Tradição local" });
  if (c.team?.length > 0) proofFacts.push({ label: `${c.team.length} ${c.team.length === 1 ? "Barbeiro" : "Barbeiros"}`, sub: "Equipe real" });
  if (c.hoursSummary) proofFacts.push({ label: "Horários", sub: c.hoursSummary });
  const heroProofStripHtml = proofFacts.length > 0
    ? `<div class="b-hero-proof-strip" role="list" aria-label="Fatos confirmados da barbearia">
            ${proofFacts.slice(0, 4).map((f) => `<div class="b-proof-item" role="listitem"><strong>${escapeHtml(f.label)}</strong><span>${escapeHtml(f.sub)}</span></div>`).join("")}
          </div>`
    : "";
  const bestHeroReview = (c.testimonials || []).find((t) => Number(t?.rating || 5) >= 5 && t?.text)
    || (c.testimonials || []).find((t) => t?.text)
    || null;
  const heroReviewMicroHtml = bestHeroReview
    ? `<div class="b-hero-review-micro" aria-label="Avaliação real no Google">
            <span class="b-hero-review-stars" aria-hidden="true">★★★★★</span>
            <p class="b-hero-review-quote">“${escapeHtml(bestHeroReview.text.length > 120 ? `${bestHeroReview.text.slice(0, 117).trim()}...` : bestHeroReview.text)}”</p>
            <span class="b-hero-review-author">— ${escapeHtml(bestHeroReview.author || "Cliente no Google")} · Google</span>
          </div>`
    : "";
  const heroMediaHtml = c.images.heroPicture
    ? `<div class="b-hero-media">
          <picture>
            <source type="image/webp" srcset="./assets/enhanced/${escapeHtml(c.images.heroPicture.files.mobileWebp)} 820w, ./assets/enhanced/${escapeHtml(c.images.heroPicture.files.desktopWebp)} 1600w" sizes="100vw">
            <img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(c.images.heroAlt)}"${heroDimsAttr} fetchpriority="high">
          </picture>
          <div class="b-hero-scrim" aria-hidden="true"></div>
        </div>`
    : c.images.hero
      ? `<div class="b-hero-media">
          <img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(c.images.heroAlt)}"${heroDimsAttr} fetchpriority="high">
          <div class="b-hero-scrim" aria-hidden="true"></div>
        </div>`
      : `<div class="b-hero-media architectural-fallback" aria-hidden="true"></div>`;

  const expPhotos = Array.isArray(c.images.experiencePhotos) && c.images.experiencePhotos.length > 0
    ? c.images.experiencePhotos
    : (c.images.experience ? [{ src: c.images.experience, alt: c.images.experienceAlt, width: c.images.experienceDims?.width || 1200, height: c.images.experienceDims?.height || 900 }] : []);

  const expMediaHtml = expPhotos.length >= 2
    ? `<div class="b-exp-mosaic" data-count="${Math.min(3, expPhotos.length)}">
          <figure class="b-exp-media b-exp-mosaic-main">
            <img src="${escapeHtml(expPhotos[0].src)}" alt="${escapeHtml(expPhotos[0].alt || c.brandName)}"${imgDimAttrs(expPhotos[0], { width: 1200, height: 900 })} decoding="async">
          </figure>
          <div class="b-exp-mosaic-side">
            ${expPhotos.slice(1, 3).map((ep) => `<figure class="b-exp-media b-exp-mosaic-sub">
              <img src="${escapeHtml(ep.src)}" alt="${escapeHtml(ep.alt || c.brandName)}"${imgDimAttrs(ep, { width: 800, height: 600 })} decoding="async">
            </figure>`).join("\n            ")}
          </div>
        </div>`
    : c.images.experience
      ? `<figure class="b-exp-media">
          <img src="${escapeHtml(c.images.experience)}" alt="${escapeHtml(c.images.experienceAlt)}"${expDimsAttr} decoding="async">
        </figure>`
      : `<div class="b-exp-media architectural-fallback">
          <strong>${escapeHtml(c.brandName)}</strong>
          <p>${escapeHtml(c.address || "Informações e confirmação pelo WhatsApp.")}</p>
        </div>`;

  const externalBookingHtml = c.externalBookingUrl
    ? `<a href="${escapeHtml(c.externalBookingUrl)}" target="_blank" rel="noopener noreferrer" class="b-external-cta">
                Agendar no AppBarber ↗
              </a>`
    : "";

  const commercialFlyersHtml = (c.commercialInfoAssets && c.commercialInfoAssets.length > 0)
    ? `<div class="b-commercial-flyers">
        ${c.commercialInfoAssets.map((ci) => {
          const ciDim = ` width="${ci.width || 900}" height="${ci.height || 1350}"`;
          return `<figure class="b-commercial-flyer">
            <picture>
              <source media="(max-width: 767px)" srcset="${escapeHtml(ci.mobileWebp)}" type="image/webp">
              <source srcset="${escapeHtml(ci.desktopWebp)}" type="image/webp">
              <img src="${escapeHtml(ci.src)}" alt="${escapeHtml(ci.alt)}"${ciDim} decoding="async">
            </picture>
            <figcaption>Informativo oficial de horários</figcaption>
          </figure>`;
        }).join("\n        ")}
      </div>`
    : "";

  const locationPhotoHtml = c.images.location
    ? `<figure class="b-location-photo">
          ${c.images.locationPicture
            ? `<picture>
            <source type="image/webp" srcset="./assets/enhanced/${escapeHtml(c.images.locationPicture.files.mobileWebp)} 640w, ./assets/enhanced/${escapeHtml(c.images.locationPicture.files.desktopWebp)} 1200w" sizes="(max-width: 767px) 100vw, 48vw">
            <img src="${escapeHtml(c.images.location)}" alt="${escapeHtml(c.images.locationAlt)}"${locDimsAttr} decoding="async">
          </picture>`
            : `<img src="${escapeHtml(c.images.location)}" alt="${escapeHtml(c.images.locationAlt)}"${locDimsAttr} decoding="async">`}
          <figcaption>Ambiente da unidade${c.address ? ` · ${escapeHtml(c.address)}` : ""}</figcaption>
        </figure>`
    : `<div class="b-location-card architectural-fallback">
          <div class="b-location-card-head">
            <span class="b-location-card-kicker">Atendimento Rápido &amp; Canais</span>
            <h3>${escapeHtml(c.brandName)}</h3>
          </div>
          <div class="b-location-card-body">
            ${c.instagramHandle ? `<p class="b-location-card-addr">Instagram: <strong>${escapeHtml(c.instagramHandle)}</strong></p>` : ""}
            ${c.whatsappDisplay && !c.demoMode ? `<p class="b-location-card-hours">WhatsApp direto: <strong>${escapeHtml(c.whatsappDisplay)}</strong></p>` : ""}
            ${!c.instagramHandle && (!c.whatsappDisplay || c.demoMode) ? `<p class="b-location-card-hours">${escapeHtml(c.hoursSummary || "Agendamento e atendimento direto pelos canais oficiais.")}</p>` : ""}
          </div>
          <div class="b-location-card-actions">
            ${c.mapsUrl ? `<a href="${escapeHtml(c.mapsUrl)}" target="_blank" rel="noopener noreferrer" class="b-solid-cta-dark">Abrir rota no Google Maps ↗</a>` : ""}
            ${!c.demoMode && c.whatsappDigits ? `<a href="${escapeHtml(waHref)}"${waTarget} class="b-copy-address-btn" data-wa-link>Chamar no WhatsApp ↗</a>` : ""}
            ${!c.demoMode && c.externalBookingUrl ? `<a href="${escapeHtml(c.externalBookingUrl)}" target="_blank" rel="noopener noreferrer" class="b-copy-address-btn">Agendar no AppBarber ↗</a>` : ""}
          </div>
        </div>`;

  const logoVer = c.logoVariants?.version ? `?v=${encodeURIComponent(c.logoVariants.version)}` : "";
  const logoSrc = (c.images.logo || "./assets/emblem.svg") + (c.images.logo && !/^data:|^https?:|\.svg$/i.test(c.images.logo) ? logoVer : "");
  const footerLogoBase = c.logoVariants?.footerLogo || c.images.logo || "./assets/emblem.svg";
  const footerLogoSrc = footerLogoBase + (footerLogoBase && !/^data:|^https?:|\.svg$/i.test(footerLogoBase) ? logoVer : "");
  const faviconHref = c.logoVariants?.favicon32 ? `${c.logoVariants.favicon32}${logoVer}` : "./assets/emblem.svg";
  const appleIconHref = c.logoVariants?.appleTouchIcon ? `${c.logoVariants.appleTouchIcon}${logoVer}` : "";
  const logoFormat = c.logoVariants?.format || "fallback";
  const logoRatio = c.logoVariants?.aspectRatio || 1;
  const logoTokens =
    logoFormat === "horizontal"
      ? { hd: "56px", wd: "240px", hm: "42px", wm: "175px" }
      : logoFormat === "vertical"
        ? { hd: "64px", wd: "92px", hm: "48px", wm: "66px" }
        : logoFormat === "square" || logoFormat === "symbol"
          ? { hd: "62px", wd: "72px", hm: "46px", wm: "54px" }
          : { hd: "30px", wd: "30px", hm: "26px", wm: "26px" };
  const logoStyleVars = `--logo-aspect-ratio: ${logoRatio}; --logo-max-h-desktop: ${logoTokens.hd}; --logo-max-w-desktop: ${logoTokens.wd}; --logo-max-h-mobile: ${logoTokens.hm}; --logo-max-w-mobile: ${logoTokens.wm};`;

  const logoW = c.logoVariants?.headerWidth || Math.max(24, Math.round(56 * logoRatio));
  const logoH = c.logoVariants?.headerHeight || 56;
  const logoDimAttr = ` width="${logoW}" height="${logoH}"`;
  const emblemDimAttr = ` width="18" height="18"`;

  const headerLogoHtml = c.logoVariants
    ? `<span class="b-brand-logo-wrap" data-logo-format="${escapeHtml(logoFormat)}"><img class="b-brand-logo" src="${escapeHtml(logoSrc)}" alt="${escapeHtml(c.brandName)}"${logoDimAttr}></span>`
    : `<span class="b-emblem" aria-hidden="true"><img src="${escapeHtml(logoSrc)}" alt=""${emblemDimAttr}></span>`;

  const footerLogoHtml = c.logoVariants
    ? `<span class="b-brand-logo-wrap b-footer-logo-wrap" data-logo-format="${escapeHtml(logoFormat)}"><img class="b-brand-logo" src="${escapeHtml(footerLogoSrc)}" alt="${escapeHtml(c.brandName)}"${logoDimAttr} decoding="async"></span>`
    : `<span class="b-emblem" aria-hidden="true"><img src="${escapeHtml(logoSrc)}" alt=""${emblemDimAttr} decoding="async"></span>`;

  const heroLeadText = c.identity?.heroSubtitle || contextualCopy.subtitle;
  const heroHeadingText = c.identity?.heroTitle || c.brandName;
  const heroSlogan = c.identity?.slogan || c.unitLabel;

  const brandEmblemMediaHtml = c.logoVariants
    ? `<img class="b-hero-brand-img" src="${escapeHtml(logoSrc)}" alt="${escapeHtml(c.brandName)}"${logoDimAttr}>`
    : `<img class="b-hero-brand-monogram" src="./assets/emblem.svg" alt="" width="40" height="40">`;
  const brandEmblemCardHtml = `<div class="b-hero-brand-card" data-logo-format="${escapeHtml(logoFormat)}">
            <div class="b-hero-brand-frame">${brandEmblemMediaHtml}</div>
            <div class="b-hero-brand-meta">
              <strong>${escapeHtml(c.brandShortName || c.brandName)}</strong>
              <span>${escapeHtml(c.about?.foundedYear ? `Desde ${c.about.foundedYear}` : (c.unitLabel || "Identidade oficial"))}</span>
            </div>
          </div>`;

  const primaryHref = !c.demoMode && c.externalBookingUrl ? c.externalBookingUrl : waHref;
  const primaryTarget = !c.demoMode && (c.externalBookingUrl || c.whatsappDigits) ? ' target="_blank" rel="noopener noreferrer"' : "";
  const primaryCtaLabel = c.identity?.primaryCtaText || c.bookingPrefs?.ctaLabel || (
    c.demoMode
      ? "Simular Agendamento"
      : c.externalBookingUrl
        ? "Agendar no AppBarber ↗"
        : "Agendar pelo WhatsApp ↗"
  );
  const secondaryCtaLabel = c.identity?.secondaryCtaText || (
    !c.demoMode && c.externalBookingUrl && c.whatsappDigits ? "Chamar no WhatsApp" : "Ver serviços e estilos"
  );
  const secondaryHref = !c.demoMode && c.externalBookingUrl && c.whatsappDigits ? waHref : "#servicos";
  const secondaryTarget = !c.demoMode && c.externalBookingUrl && c.whatsappDigits ? ' target="_blank" rel="noopener noreferrer"' : "";

  const heroActionsHtml = `<div class="b-hero-actions">
            <a href="${escapeHtml(primaryHref)}"${primaryTarget} class="b-solid-cta"${!c.externalBookingUrl ? " data-wa-link" : ""}>
              ${escapeHtml(primaryCtaLabel)}
            </a>
            <a href="${escapeHtml(secondaryHref)}"${secondaryTarget} class="b-ghost-cta">${escapeHtml(secondaryCtaLabel)}</a>
          </div>
          <div class="b-hero-hospitality" role="list" aria-label="Diferenciais de atendimento">
            <span class="b-hospitality-item" role="listitem">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 11 2 2 4-4"/></svg>
              Profissionais Especialistas
            </span>
            <span class="b-hospitality-item" role="listitem">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/></svg>
              Produtos Profissionais
            </span>
            <span class="b-hospitality-item" role="listitem">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
              Hora Marcada
            </span>
          </div>`;

  const heroFooterHtml = (c.address || c.whatsappDisplay)
    ? `<div class="b-hero-footer-bar">
            ${c.address ? `<span>${escapeHtml(c.address)}</span>` : ""}
            ${c.whatsappDisplay && !c.demoMode ? `<span>WhatsApp: ${escapeHtml(c.whatsappDisplay)}</span>` : ""}
          </div>`
    : "";

  const heroFrameMedia = c.images.heroPicture
    ? `<picture>
            <source type="image/webp" srcset="./assets/enhanced/${escapeHtml(c.images.heroPicture.files.mobileWebp)} 820w, ./assets/enhanced/${escapeHtml(c.images.heroPicture.files.desktopWebp)} 1600w" sizes="(max-width: 767px) 100vw, 48vw">
            <img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(c.images.heroAlt)}"${heroDimsAttr} fetchpriority="high">
          </picture>`
    : c.images.hero
      ? `<img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(c.images.heroAlt)}"${heroDimsAttr} fetchpriority="high">`
      : `<div class="b-hero-emblem-card">${headerLogoHtml}<strong>${escapeHtml(c.brandName)}</strong></div>`;

  const heroSectionHtml = dirKey === "heritage"
    ? `    <section class="b-hero b-hero-heritage" aria-labelledby="b-hero-title">
      <div class="b-container b-hero-split">
        <div class="b-hero-split-copy">
          <div class="b-hero-meta-row">
            <span class="b-hero-eyebrow">${unitEyebrow}</span>
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
        </div>
        <figure class="b-hero-frame">
          ${heroFrameMedia}
          ${c.hoursSummary ? `<figcaption class="b-hero-frame-cap">${escapeHtml(c.hoursSummary)}</figcaption>` : ""}
        </figure>
      </div>
      <div class="b-container">
        <div class="b-origin-banner" id="b-origin-banner" hidden>
          <span class="b-origin-badge" id="b-origin-label">Origem</span>
          <span class="b-origin-text" id="b-origin-text"></span>
        </div>
      </div>
    </section>`
    : dirKey === "grooming-minimal"
      ? `    <section class="b-hero b-hero-minimal" aria-labelledby="b-hero-title">
      <div class="b-container b-hero-minimal-grid">
        <div class="b-hero-minimal-copy">
          <div class="b-hero-meta-row">
            <span class="b-hero-eyebrow">${unitEyebrow}</span>
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
        </div>
        <figure class="b-hero-minimal-media">${heroFrameMedia}</figure>
      </div>
      <div class="b-container">
        <div class="b-origin-banner" id="b-origin-banner" hidden>
          <span class="b-origin-badge" id="b-origin-label">Origem</span>
          <span class="b-origin-text" id="b-origin-text"></span>
        </div>
      </div>
    </section>`
      : dirKey === "industrial-craft"
        ? `    <section class="b-hero b-hero-industrial" aria-labelledby="b-hero-title">
      <div class="b-container b-hero-ind-grid">
        <div class="b-hero-ind-main">
          <div class="b-hero-meta-row">
            <span class="b-hero-eyebrow">00 · ${unitEyebrow}</span>
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
        </div>
        <div class="b-hero-ind-aside">
          <figure class="b-hero-ind-media">${heroFrameMedia}</figure>
        </div>
      </div>
      <div class="b-container">
        <div class="b-origin-banner" id="b-origin-banner" hidden>
          <span class="b-origin-badge" id="b-origin-label">Origem</span>
          <span class="b-origin-text" id="b-origin-text"></span>
        </div>
      </div>
    </section>`
        : `    <section class="b-hero b-hero-street" aria-labelledby="b-hero-title">
      <div class="b-hero-stage">
        ${heroMediaHtml}
        <div class="b-container b-hero-content">
          <div class="b-hero-meta-row">
            <span class="b-hero-eyebrow">${unitEyebrow}</span>
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
        </div>
      </div>
      <div class="b-container">
        <div class="b-origin-banner" id="b-origin-banner" hidden>
          <span class="b-origin-badge" id="b-origin-label">Origem</span>
          <span class="b-origin-text" id="b-origin-text"></span>
        </div>
      </div>
    </section>`;

  const servicesLayoutClass = dirKey === "heritage"
    ? "b-services-menu"
    : dirKey === "grooming-minimal"
      ? "b-services-table"
      : "b-services-grid";

  const vipPlanHtml = c.vipPlan
    ? `<aside class="b-vip-plan-card" aria-label="Plano mensal em destaque">
        <div class="b-vip-plan-head">
          <span class="b-service-badge">Plano Mensal</span>
          <strong class="b-service-price">${escapeHtml(c.vipPlan.priceLabel)}</strong>
        </div>
        <h3>${escapeHtml(c.vipPlan.name)}</h3>
        <p>${escapeHtml(c.vipPlan.description)}</p>
        <button type="button" class="b-select-service-btn" data-select-service="${escapeHtml(c.vipPlan.name)}">Assinar / Consultar</button>
      </aside>`
    : "";

  const servicesSectionHtml = `    <section class="b-section b-section-light" id="servicos" aria-labelledby="b-servicos-title">
      <div class="b-container b-services-editorial-layout">
        <aside class="b-services-sidebar">
          <span class="b-index-num b-index-dark">__SEC_NUM__ · Serviços</span>
          <h2 id="b-servicos-title" class="b-section-heading b-heading-dark">
            ${dirKey === "heritage" ? "Carta de serviços e cuidados." : dirKey === "grooming-minimal" ? "Serviços e valores." : "Escolha o atendimento e prepare seu agendamento."}
          </h2>
          <div class="b-services-accent-rule" aria-hidden="true"></div>
          <p class="b-section-note b-note-dark">
            Valores confirmados diretamente no atendimento. Monte seu combo ou selecione um serviço.
          </p>
          <div class="b-services-sidebar-meta">
            <span class="b-live-status" data-live-status>● Horários disponíveis</span>
          </div>
          <a href="${escapeHtml(primaryHref)}"${primaryTarget} class="b-solid-cta-dark b-services-sidebar-cta"${!c.externalBookingUrl ? " data-wa-link" : ""}>
            ${escapeHtml(primaryCtaLabel)}
          </a>
          <button type="button" class="b-quick-table-btn" id="b-open-price-table" data-open-price-table data-price-table-open>
            Ver Tabela Rápida
          </button>
        </aside>

        <div class="b-services-main">
          ${c.services.length > 2 ? `<div class="b-filter-bar b-filter-light" role="tablist" aria-label="Filtrar serviços por categoria">
            <button type="button" class="b-filter-btn is-active" data-service-filter="all" aria-pressed="true">Todos (${c.services.length})</button>
            <button type="button" class="b-filter-btn" data-service-filter="cabelo" aria-pressed="false">Cortes</button>
            <button type="button" class="b-filter-btn" data-service-filter="barba" aria-pressed="false">Barba</button>
            <button type="button" class="b-filter-btn" data-service-filter="combo" aria-pressed="false">Combos</button>
          </div>` : ""}

          ${vipPlanHtml}

          <div class="${servicesLayoutClass}" id="b-services-grid" data-count="${Math.min(Math.max(c.services.length, 1), 3)}">
${serviceCardsHtml}
          </div>

          <div class="b-combo-bar" id="b-combo-bar" hidden>
            <div class="b-combo-bar-info">
              <strong id="b-combo-summary">Total estimado: R$ 0,00 · 0 min</strong>
              <span id="b-combo-items-list"></span>
            </div>
            <div class="b-combo-bar-actions">
              <button type="button" class="b-combo-clear-btn" id="b-combo-clear">Limpar</button>
              <a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta-dark" id="b-combo-wa-btn" data-wa-link>Agendar Combo ↗</a>
            </div>
          </div>
        </div>
      </div>
    </section>`;

  const galleryLayoutClass = "b-gallery-grid";

  const gallerySectionHtml = `    <section class="b-section b-section-dark" id="galeria" aria-labelledby="b-galeria-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">__SEC_NUM__ · Galeria</span>
            <h2 id="b-galeria-title" class="b-section-heading">
              Registros de quem já passou pela cadeira.
            </h2>
          </div>
          <p class="b-section-note">
            Trabalhos assinados pela nossa equipe.
          </p>
        </div>

        <div class="b-gallery-carousel">
          <div class="b-gallery-toolbar">
            ${c.gallery.length > 2 ? `<div class="b-filter-bar" role="tablist" aria-label="Filtrar galeria de estilos">
              <button type="button" class="b-filter-btn is-active" data-gallery-filter="all" aria-pressed="true">Todos (${c.gallery.length})</button>
              <button type="button" class="b-filter-btn" data-gallery-filter="fade" aria-pressed="false">Degradê / Fade</button>
              <button type="button" class="b-filter-btn" data-gallery-filter="classico" aria-pressed="false">Corte Clássico</button>
              <button type="button" class="b-filter-btn" data-gallery-filter="acabamento" aria-pressed="false">Acabamento</button>
              <button type="button" class="b-filter-btn" data-gallery-filter="barba" aria-pressed="false">Barba</button>
            </div>` : ""}
            <div class="b-gallery-controls" aria-label="Controles do carrossel da galeria">
              <span id="b-gallery-counter" class="b-gallery-counter" aria-live="polite">1 / ${Math.max(c.gallery.length, 1)}</span>
              <button type="button" class="b-gallery-nav-btn" data-gallery-prev aria-label="Fotos anteriores">←</button>
              <button type="button" class="b-gallery-nav-btn" data-gallery-next aria-label="Próximas fotos">→</button>
            </div>
          </div>

          <div class="${galleryLayoutClass}" id="b-gallery-grid" data-count="${Math.max(c.gallery.length, 1)}">
${galleryItemsHtml}
          </div>
        </div>
      </div>
    </section>`;

  const isSoloTeam = (c.team || []).length === 1;
  const teamSectionHtml = (c.team || []).length > 0
    ? `    <section class="b-section b-section-dark" id="equipe" aria-labelledby="b-equipe-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">__SEC_NUM__ · Equipe</span>
            <h2 id="b-equipe-title" class="b-section-heading">${isSoloTeam ? "Especialista responsável pelo atendimento." : "Profissionais da unidade."}</h2>
          </div>
          <p class="b-section-note">Especialistas prontos para cuidar do seu visual.</p>
        </div>
        <div class="b-team-grid${isSoloTeam ? " b-team-solo" : ""}" data-count="${c.team.length}">
          ${c.team
            .map((member) => {
              const mDims = imgDimAttrs({ width: member.width || 900, height: member.height || 1200 });
              const photoHtml = member.photoSrc
                ? (member.desktopWebp
                    ? `<picture><source type="image/webp" srcset="${escapeHtml(member.mobileWebp)} 640w, ${escapeHtml(member.desktopWebp)} 1080w" sizes="(max-width: 767px) 100vw, 33vw"><img src="${escapeHtml(member.photoSrc)}" alt="${escapeHtml(`${member.name} · ${c.brandName}`)}"${mDims} decoding="async"></picture>`
                    : `<img src="${escapeHtml(member.photoSrc)}" alt="${escapeHtml(`${member.name} · ${c.brandName}`)}"${mDims} decoding="async">`)
                : `<div class="b-team-monogram" aria-hidden="true">${escapeHtml(member.name.slice(0, 2).toUpperCase())}</div>`;
              return `<article class="b-team-card">
            <div class="b-team-media">${photoHtml}</div>
            <div class="b-team-body">
              ${isSoloTeam ? `<span class="b-team-badge">Especialista da Casa</span>` : ""}
              <h3>${escapeHtml(member.name)}</h3>
              <span class="b-team-role">${escapeHtml(member.role || "Profissional da equipe")}</span>
              ${member.bio ? `<p class="b-team-bio">${escapeHtml(member.bio)}</p>` : ""}
              <button type="button" class="b-team-book-btn" data-select-barber="${escapeHtml(member.name)}">Agendar com ${escapeHtml(member.name)} ↗</button>
            </div>
          </article>`;
            })
            .join("\n          ")}
        </div>
      </div>
    </section>`
    : "";

  const productsSectionHtml = (c.products || []).length > 0
    ? `    <section class="b-section b-section-light" id="produtos" aria-labelledby="b-produtos-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num b-index-dark">__SEC_NUM__ · Produtos</span>
            <h2 id="b-produtos-title" class="b-section-heading b-heading-dark">Linha disponível na barbearia.</h2>
          </div>
          <p class="b-section-note b-note-dark">Linha selecionada para manter o resultado em casa.</p>
        </div>
        <div class="b-products-carousel">
          <div class="b-products-toolbar">
            <div class="b-products-controls" aria-label="Controles do carrossel de produtos">
              <span id="b-products-counter" class="b-gallery-counter" aria-live="polite">1 / ${Math.max(c.products.length, 1)}</span>
              <button type="button" class="b-gallery-nav-btn" data-products-prev aria-label="Produtos anteriores">←</button>
              <button type="button" class="b-gallery-nav-btn" data-products-next aria-label="Próximos produtos">→</button>
            </div>
          </div>
          <div class="b-products-grid" id="b-products-grid" data-count="${Math.min(4, c.products.length)}">
          ${c.products
            .map((prod, idx) => {
              const pDims = imgDimAttrs({ width: prod.width || 900, height: prod.height || 1200 });
              const photoHtml = prod.photoSrc
                ? (prod.desktopWebp
                    ? `<picture><source type="image/webp" srcset="${escapeHtml(prod.mobileWebp)} 640w, ${escapeHtml(prod.desktopWebp)} 1080w" sizes="(max-width: 767px) 160px, 160px"><img src="${escapeHtml(prod.photoSrc)}" alt="${escapeHtml(`${prod.name} · ${c.brandName}`)}"${pDims} decoding="async"></picture>`
                    : `<img src="${escapeHtml(prod.photoSrc)}" alt="${escapeHtml(`${prod.name} · ${c.brandName}`)}"${pDims} decoding="async">`)
                : "";
              const priceHtml = Number(prod.price) > 0
                ? `<span class="b-product-price">R$ ${Number(prod.price).toFixed(2).replace(".", ",")}</span>`
                : "";
              const reserveHref = !c.demoMode && c.whatsappDigits
                ? `https://wa.me/${c.whatsappDigits}?text=${encodeURIComponent(`Olá! Gostaria de reservar o produto *${prod.name}* na recepção da ${c.brandName}.`)}`
                : "#agendamento";
              const reserveTarget = !c.demoMode && c.whatsappDigits ? ' target="_blank" rel="noopener noreferrer"' : "";
              const detailsId = `b-prod-details-${idx + 1}`;
              const rawDetailsText = prod.description || "Produto profissional selecionado pela equipe da unidade.";
              const detailsText = trimAtWordBoundary(rawDetailsText, 240);
              return `<article class="b-product-card">
            ${photoHtml ? `<div class="b-product-media">${photoHtml}</div>` : ""}
            <div class="b-product-body">
              <span class="b-product-cat">${escapeHtml(prod.category || "Cuidados")}</span>
              <h3 class="b-product-title">${escapeHtml(prod.name)}</h3>
              ${priceHtml}
              <div class="b-product-actions">
                <button type="button" class="b-product-details-btn" data-product-details-toggle aria-expanded="false" aria-controls="${detailsId}">Detalhes ▾</button>
                <a href="${escapeHtml(reserveHref)}"${reserveTarget} class="b-product-reserve-btn" data-reserve-product="${escapeHtml(prod.name)}">Reservar ↗</a>
              </div>
            </div>
            <div class="b-product-details-panel" id="${detailsId}" hidden>
              <div class="b-product-details-head">
                <strong class="b-product-details-title">${escapeHtml(prod.name)}</strong>
                <button type="button" class="b-product-details-close" data-product-details-close aria-label="Fechar detalhes">✕</button>
              </div>
              <p class="b-product-details-desc">${escapeHtml(detailsText)}</p>
              <a href="${escapeHtml(reserveHref)}"${reserveTarget} class="b-product-reserve-btn b-product-details-cta" data-reserve-product="${escapeHtml(prod.name)}">Reservar na Recepção ↗</a>
            </div>
          </article>`;
            })
            .join("\n          ")}
          </div>
        </div>
      </div>
    </section>`
    : "";

  const aboutTitle = c.about?.title || (c.about?.foundedYear ? `Tradição desde ${c.about.foundedYear}.` : "Estrutura e atendimento na unidade.");
  const aboutCopy = c.about?.description || `${c.brandName}${c.unitLabel ? ` em ${c.unitLabel}` : ""}${c.about?.foundedYear ? `, atuando desde ${c.about.foundedYear}` : ""}${c.hoursSummary ? ` (${c.hoursSummary})` : ""}.`;
  const foundedTag = c.about?.foundedYear ? ` · Desde ${escapeHtml(c.about.foundedYear)}` : "";
  const expDifferentialsHtml = `<div class="b-exp-differentials">
            <div class="b-exp-diff-item">
              <span class="b-exp-diff-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M4.93 4.93l14.14 14.14M2 12h20M4.93 19.07 19.07 4.93"/></svg></span>
              <div><strong>Ambiente Climatizado</strong><span>Conforto e boa música durante todo o atendimento</span></div>
            </div>
            <div class="b-exp-diff-item">
              <span class="b-exp-diff-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg></span>
              <div><strong>Bancadas Completas</strong><span>Equipamentos higienizados e linha profissional</span></div>
            </div>
            <div class="b-exp-diff-item">
              <span class="b-exp-diff-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="19" r="1"/></svg></span>
              <div><strong>Wi-Fi &amp; TV na Unidade</strong><span>Comodidade para sua espera</span></div>
            </div>
            <div class="b-exp-diff-item">
              <span class="b-exp-diff-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
              <div><strong>Hora Marcada</strong><span>Pontualidade para respeitar o seu tempo</span></div>
            </div>
          </div>
          <div class="b-exp-actions">
            <a href="#agendamento" class="b-exp-cta">Agendar Horário →</a>
          </div>`;

  const showExperience = Boolean(c.images.experience || aboutCopy);
  const experienceSectionHtml = showExperience
    ? `    <section class="b-section b-section-stone" id="experiencia" aria-labelledby="b-exp-title">
      <div class="b-container b-exp-grid">
        ${expMediaHtml}
        <div class="b-exp-body">
          <span class="b-index-num b-index-dark">__SEC_NUM__ · Estrutura e atendimento${foundedTag}</span>
          <h2 id="b-exp-title" class="b-section-heading b-heading-dark">
            ${escapeHtml(aboutTitle)}
          </h2>
          <p class="b-exp-copy">
            ${escapeHtml(aboutCopy)}
          </p>
          ${expDifferentialsHtml}
        </div>
      </div>
    </section>`
    : "";

  const bookingBarberSelectHtml = c.team.length > 1
    ? `<div class="b-booking-barber-wrap">
            <label for="b-booking-barber-select" class="b-booking-label">Profissional (opcional)</label>
            <select id="b-booking-barber-select" class="b-booking-barber-select" data-booking-barber-select>
              <option value="">Qualquer profissional</option>
              ${c.team.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join("")}
            </select>
          </div>`
    : "";

  const bookingPrimaryCtaHtml = c.externalBookingUrl
    ? `<a href="${escapeHtml(c.externalBookingUrl)}" target="_blank" rel="noopener noreferrer" class="b-solid-cta b-booking-primary-cta" id="b-booking-primary-cta" data-appbarber-cta>
        Agendar no AppBarber ↗
      </a>`
    : !c.demoMode && c.whatsappDigits
      ? `<a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta b-booking-primary-cta" id="b-booking-primary-cta" data-wa-link>
          Confirmar pelo WhatsApp ↗
        </a>`
      : `<span class="b-solid-cta b-booking-primary-cta" id="b-booking-primary-cta">Modo Demonstração — WhatsApp desativado</span>`;

  const bookingSecondaryCtaHtml = c.externalBookingUrl && !c.demoMode && c.whatsappDigits
    ? `<a href="${escapeHtml(waHref)}"${waTarget} class="b-ghost-cta b-booking-secondary-cta" id="b-main-wa-cta" data-wa-link>
        Confirmar pelo WhatsApp ↗
      </a>`
    : "";

  const bookingSectionHtml = `    <section class="b-section b-section-dark" id="agendamento" aria-labelledby="b-agendamento-title">
      <div class="b-container b-booking-grid">
        <div class="b-booking-main">
          <span class="b-index-num">__SEC_NUM__ · Agendamento</span>
          <h2 id="b-agendamento-title" class="b-section-heading">
            Central de fechamento do seu horário.
          </h2>
          <p class="b-section-note">
            Escolha os serviços acima para calcular o valor total, tempo estimado e finalizar seu agendamento sem duplicar etapas.
          </p>
          ${bookingBarberSelectHtml}
        </div>

        <div class="b-booking-panel" id="b-booking-summary-card">
          <div class="b-booking-row">
            <span class="b-booking-label">Serviços selecionados</span>
            <div class="b-booking-chips-summary" id="b-booking-selected-list">
              <span class="b-booking-empty-val" id="b-selected-service-label">Atendimento Geral</span>
            </div>
          </div>
          <div class="b-booking-metrics-row">
            <div class="b-booking-metric">
              <span class="b-booking-label">Valor total</span>
              <strong class="b-booking-total-price" id="b-booking-total-price">A confirmar</strong>
            </div>
            <div class="b-booking-metric">
              <span class="b-booking-label">Duração total</span>
              <strong class="b-booking-value" id="b-booking-total-duration">A definir</strong>
            </div>
          </div>
          <div class="b-booking-row" id="b-selected-barber-row" hidden>
            <span class="b-booking-label">Profissional</span>
            <strong class="b-booking-value" id="b-selected-barber-label">Qualquer profissional</strong>
          </div>
          <div class="b-booking-actions">
            ${bookingPrimaryCtaHtml}
            ${bookingSecondaryCtaHtml}
          </div>
        </div>
      </div>
    </section>`;

  const locationSectionHtml = `    <section class="b-section b-section-light" id="localizacao" aria-labelledby="b-localizacao-title">
      <div class="b-container b-location-grid">
        <div>
          <span class="b-index-num b-index-dark">__SEC_NUM__ · Localização e contato</span>
          <h2 id="b-localizacao-title" class="b-section-heading b-heading-dark">
            ${escapeHtml(c.unitLabel ? `Como chegar em ${c.unitLabel}` : `Como chegar à ${c.brandName}`)}
          </h2>
          <dl class="b-location-facts">
            ${c.address ? `<div>
              <dt>Endereço</dt>
              <dd>${escapeHtml(c.address)}</dd>
            </div>` : ""}
            ${c.whatsappDisplay && !c.demoMode ? `<div>
              <dt>WhatsApp</dt>
              <dd><a href="${escapeHtml(waHref)}"${waTarget} data-wa-link>${escapeHtml(c.whatsappDisplay)}</a></dd>
            </div>` : ""}
            <div>
              <dt>Horários de atendimento</dt>
              <dd id="b-hours-summary">${escapeHtml(c.hoursSummary || "Consulte os horários de atendimento diretamente pelo WhatsApp.")}</dd>
            </div>
            ${c.instagramHandle || (c.rating && c.reviewsCount) ? `<div>
              <dt>Referências</dt>
              <dd>${[c.instagramHandle, c.rating && c.reviewsCount ? `${c.rating} ★ (${c.reviewsCount} avaliações no Google)` : ""].filter(Boolean).map(escapeHtml).join(" · ")}</dd>
            </div>` : ""}
          </dl>
          ${(() => {
            const routeQuery = encodeURIComponent(c.address || c.brandName || "");
            const wazeUrl = routeQuery ? `https://waze.com/ul?q=${routeQuery}&navigate=yes` : "";
            const uberUrl = routeQuery ? `https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[formatted_address]=${routeQuery}` : "";
            if (!c.mapsUrl && !routeQuery) return "";
            return `<div class="b-location-actions">
            ${c.mapsUrl ? `<a href="${escapeHtml(c.mapsUrl)}" target="_blank" rel="noopener noreferrer" class="b-solid-cta-dark">
              Abrir rota no Google Maps ↗
            </a>` : ""}
            ${wazeUrl ? `<a href="${escapeHtml(wazeUrl)}" target="_blank" rel="noopener noreferrer" class="b-route-btn">
              Abrir no Waze ↗
            </a>` : ""}
            ${uberUrl ? `<a href="${escapeHtml(uberUrl)}" target="_blank" rel="noopener noreferrer" class="b-route-btn">
              Chamar Uber ↗
            </a>` : ""}
          </div>`;
          })()}
        </div>
        <div class="b-location-visual-col">
          ${commercialFlyersHtml}
          ${locationPhotoHtml}
        </div>
      </div>
    </section>`;

  const hasRealReviews = Array.isArray(c.testimonials) && c.testimonials.length > 0;
  const reviewsSectionHtml = hasRealReviews
    ? `    <section class="b-section b-section-stone" id="avaliacoes" aria-labelledby="b-avaliacoes-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num b-index-dark">__SEC_NUM__ · Avaliações</span>
            <h2 id="b-avaliacoes-title" class="b-section-heading b-heading-dark">O que os clientes dizem no Google.</h2>
          </div>
          ${c.rating && c.reviewsCount ? `<p class="b-section-note b-note-dark"><strong>${escapeHtml(c.rating)} ★</strong> · ${escapeHtml(String(c.reviewsCount))} avaliações no Google</p>` : ""}
        </div>
        <div class="b-reviews-grid">
          ${c.testimonials.slice(0, 3).map((t) => {
            const stars = "★".repeat(Math.min(5, Math.max(1, Math.round(Number(t?.rating || 5)))));
            return `<article class="b-review-card">
            <div class="b-review-stars" aria-label="${Math.min(5, Math.max(1, Math.round(Number(t?.rating || 5))))} de 5 estrelas">${stars}</div>
            <p>“${escapeHtml(t.text)}”</p>
            <footer><strong>${escapeHtml(t.author || "Cliente no Google")}</strong><span>Google Maps</span></footer>
          </article>`;
          }).join("\n          ")}
        </div>
      </div>
    </section>`
    : "";

  // Global canonical section order across ALL 4 directions: Hero -> Serviços -> Galeria -> Equipe -> Produtos -> Estrutura -> Ofertas -> Agendamento -> Avaliações -> Localização
  const rawOrderedSections = [
    heroSectionHtml,
    servicesSectionHtml,
    gallerySectionHtml,
    teamSectionHtml,
    productsSectionHtml,
    experienceSectionHtml,
    extrasSectionHtml,
    bookingSectionHtml,
    reviewsSectionHtml,
    locationSectionHtml,
  ];

  let secCounter = 1;
  const orderedSections = rawOrderedSections.filter(Boolean).map((secHtml) => {
    if (!secHtml.includes("__SEC_NUM__")) return secHtml;
    const numStr = String(secCounter++).padStart(2, "0");
    return secHtml.replace(/__SEC_NUM__/g, numStr);
  });

  const navItems = [
    { href: "#servicos", label: "Serviços", mobile: "Serviços & Valores", active: Boolean(servicesSectionHtml) },
    { href: "#galeria", label: "Galeria", mobile: "Galeria de Estilos", active: Boolean(gallerySectionHtml) },
    { href: "#equipe", label: "Equipe", mobile: "Profissionais", active: Boolean(teamSectionHtml) },
    { href: "#produtos", label: "Produtos", mobile: "Produtos", active: Boolean(productsSectionHtml) },
    { href: "#experiencia", label: "Estrutura", mobile: "Estrutura & Unidade", active: Boolean(experienceSectionHtml) },
    { href: "#agendamento", label: "Agendar", mobile: "Central de Agendamento", active: true },
    { href: "#avaliacoes", label: "Avaliações", mobile: "Avaliações no Google", active: Boolean(reviewsSectionHtml) },
    { href: "#localizacao", label: "Localização", mobile: "Localização & Contato", active: true },
  ].filter((n) => n.active);
  const desktopNavHtml = navItems.map((n) => `        <a href="${n.href}">${n.label}</a>`).join("\n");
  const mobileNavHtml = navItems.map((n) => `      <a href="${n.href}">${escapeHtml(n.mobile)}</a>`).join("\n");

  const themeColorByDir = {
    heritage: "#F7F4EE",
    "street-dark": "#141415",
    "grooming-minimal": "#FAFAFA",
    "industrial-craft": "#EFECE6",
  };
  const metaThemeColor = themeColorByDir[dirKey] || "#16171A";

  const heroObjPos = ["top", "center", "bottom"].includes(String(c.identity?.heroObjectPosition || "").toLowerCase())
    ? String(c.identity.heroObjectPosition).toLowerCase()
    : "center";
  const htmlStyleAttr = `${logoStyleVars} --b-hero-object-position: ${heroObjPos};`;

  return `<!DOCTYPE html>
<html lang="pt-BR" data-art-direction="${escapeHtml(dirKey)}" data-font-preset="${escapeHtml(c.fontPreset)}" data-logo-format="${escapeHtml(logoFormat)}" style="${escapeHtml(htmlStyleAttr)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${escapeHtml(c.brandName)}${c.unitLabel ? ` — ${escapeHtml(c.unitLabel)}` : ""}</title>
  <meta name="description" content="${escapeHtml(`${c.brandName}${c.address ? ` — ${c.address}` : ""}. Serviços e agendamento direto.`)}">
  <meta property="og:title" content="${escapeHtml(c.brandName)}">
  <meta property="og:description" content="${escapeHtml(c.address || "Atendimento personalizado e agendamento direto.")}">
  <meta property="og:type" content="website">${ogImageTag}
  <meta name="theme-color" content="${escapeHtml(metaThemeColor)}">
  <link rel="icon" href="${escapeHtml(faviconHref)}" type="${c.logoVariants?.favicon32 ? "image/png" : "image/svg+xml"}">
  ${appleIconHref ? `<link rel="apple-touch-icon" href="${escapeHtml(appleIconHref)}">` : ""}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${escapeHtml(getFontStylesheetUrl(c.fontPreset))}" rel="stylesheet">
  <link rel="stylesheet" href="./brand-theme.css">
  <link rel="stylesheet" href="./styles.css">
  <script type="application/ld+json">${ldJson}</script>
</head>
<body data-demo-mode="${c.demoMode ? "true" : "false"}">
  <header class="b-header" id="topo">
    <div class="b-container b-header-inner">
      <a href="#topo" class="b-brand" data-logo-format="${escapeHtml(logoFormat)}" aria-label="${escapeHtml(c.brandName)} - Início">
        ${headerLogoHtml}
        <span class="b-brand-name b-brand-full">${escapeHtml(c.brandName.toUpperCase())}</span>
        ${c.logoVariants ? "" : `<span class="b-brand-name b-brand-short">${escapeHtml(c.brandShortName)}</span>`}
        ${c.unitLabel ? `<span class="b-brand-tag">${escapeHtml(c.unitLabel.toUpperCase())}</span>` : ""}
      </a>

      <nav class="b-nav" aria-label="Navegação principal">
${desktopNavHtml}
      </nav>

      <div class="b-header-actions">
        <a href="${escapeHtml(primaryHref)}"${primaryTarget} class="b-header-cta"${!c.externalBookingUrl ? " data-wa-link" : ""}>
          ${c.demoMode ? "Ver Serviços" : "Agendar"}
        </a>
        <button type="button" class="b-menu-btn" id="b-menu-toggle" aria-expanded="false" aria-controls="b-mobile-nav" aria-label="Abrir menu">
          Menu
        </button>
      </div>
    </div>

    <div class="b-mobile-nav" id="b-mobile-nav" hidden>
${mobileNavHtml}
    </div>
  </header>

  <main>
${orderedSections.filter(Boolean).join("\n\n")}
  </main>

  <section class="b-closing-banner" aria-label="Chamada final para agendamento">
    <div class="b-container b-closing-banner-inner">
      <div class="b-closing-banner-copy">
        <span class="b-closing-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/></svg>
        </span>
        <div>
          <h2>Seu próximo visual começa aqui</h2>
          <p>${escapeHtml(c.brandName)} · Agendamento rápido e sem burocracia.</p>
        </div>
      </div>
      <a href="${escapeHtml(primaryHref)}"${primaryTarget} class="b-solid-cta b-closing-cta"${!c.externalBookingUrl ? " data-wa-link" : ""}>
        ${escapeHtml(primaryCtaLabel)}
      </a>
    </div>
  </section>

  <footer class="b-footer">
    <div class="b-container b-footer-grid">
      <div>
        <div class="b-footer-brand" data-logo-format="${escapeHtml(logoFormat)}">
          ${footerLogoHtml}
          <strong>${escapeHtml(c.brandName.toUpperCase())}</strong>
        </div>
        ${c.address ? `<p class="b-footer-copy">${escapeHtml(c.address)}</p>` : ""}
      </div>

      <nav class="b-footer-nav" aria-label="Links do rodapé">
${desktopNavHtml}
      </nav>

      <div class="b-footer-cta">
        <a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta" data-wa-link>
          ${c.demoMode ? "Ver Serviços" : "Agendar pelo WhatsApp ↗"}
        </a>
        ${c.instagramHandle ? `<a href="https://instagram.com/${escapeHtml(c.instagramHandle.replace(/^@/, ""))}" target="_blank" rel="noopener noreferrer" class="b-footer-ig">@${escapeHtml(c.instagramHandle.replace(/^@/, ""))} ↗</a>` : ""}
      </div>
    </div>
    <div class="demo-preview-bar">
      <div class="b-container demo-preview-inner">
        <span class="demo-preview-tag">DEMONSTRAÇÃO NÃO OFICIAL</span>
        <span class="demo-preview-note">Proposta visual personalizada · ${escapeHtml(c.brandName)}</span>
      </div>
    </div>
  </footer>

  ${!c.demoMode && c.whatsappDigits ? `<a href="${escapeHtml(waHref)}"${waTarget} class="b-wa-float" id="b-wa-float" data-wa-link aria-label="Chamar no WhatsApp">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
  </a>` : ""}

  <div class="b-mobile-sticky" id="mobile-sticky-bar" hidden>
    <div class="b-mobile-sticky-info">
      <span class="b-mobile-sticky-kicker">Agendamento direto</span>
      <strong id="b-mobile-sticky-service">Atendimento Geral</strong>
    </div>
    <a href="${escapeHtml(waHref)}"${waTarget} class="b-mobile-sticky-btn" data-wa-link>
      ${c.demoMode ? "Serviços" : "WhatsApp ↗"}
    </a>
  </div>

  <div class="b-price-modal" id="b-price-table-modal" role="dialog" aria-modal="true" aria-labelledby="b-price-modal-title" hidden>
    <div class="b-price-modal-backdrop" data-close-price-table></div>
    <div class="b-price-modal-dialog">
      <div class="b-price-modal-head">
        <div>
          <span class="b-price-modal-kicker">${escapeHtml(c.brandName)}</span>
          <h3 id="b-price-modal-title">Tabela Rápida de Preços</h3>
        </div>
        <button type="button" class="b-price-modal-close" id="b-close-price-table" data-close-price-table aria-label="Fechar tabela">✕</button>
      </div>
      <div class="b-price-modal-body">
        <table class="b-price-table">
          <thead>
            <tr>
              <th>Serviço</th>
              <th>Duração</th>
              <th class="b-price-col">Valor</th>
            </tr>
          </thead>
          <tbody>
            ${c.services.map((s) => {
              const fallbackDur = /combo|completo/i.test(s.name) ? "45 min" : /acabamento|sobrancelha|pezinho/i.test(s.name) ? "20 min" : "30 min";
              const rowDur = s.durationMin > 0 ? `${s.durationMin} min` : (s.duration || (s.durationLabel && s.durationLabel !== "Atendimento sob horário" ? s.durationLabel : fallbackDur));
              return `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(rowDur)}</td><td class="b-price-col">${escapeHtml(s.priceLabel || "Consulte")}</td></tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

export async function buildBarbeariaDemoForLead({ db, workspaceRoot, lead, playbook = {}, fetchFn = fetch }) {
  const templateDir = path.join(workspaceRoot, "templates", "barbearia-padrao");
  const templateCss = path.join(templateDir, "styles.css");
  const templateJs = path.join(templateDir, "script.js");
  if (!fs.existsSync(templateCss) || !fs.existsSync(templateJs)) {
    return { ok: false, error: "template_missing", message: "Template templates/barbearia-padrao não encontrado." };
  }

  const demoFolderName = resolveDemoFolderName(lead, "demo-", workspaceRoot);
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const assetsDir = path.join(demoDir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  const dossier = loadIntelDossier(demoDir);
  const editorialGallery = copyEditorialCatalogAssets(assetsDir);

  const siteSources = listLeadSiteSources(db, lead.id);
  const editableRecord = getLeadSiteContent(db, lead.id);
  const editableContent = editableRecord?.content ? normalizeEditableContent(editableRecord.content) : null;
  const lockedFields = editableContent?.lockedFields || {};

  const approvedLogos = (dossier?.photos || []).filter(
    (p) => p.category === "logo" && p.approved === true && (p.rawFile || p.localPath)
  );
  const activeApprovedLogo = approvedLogos.length > 0 ? approvedLogos[approvedLogos.length - 1] : null;

  let effectiveLead = { ...lead };
  if (activeApprovedLogo) {
    const absLogoPath = path.resolve(demoDir, activeApprovedLogo.rawFile || activeApprovedLogo.localPath);
    if (fs.existsSync(absLogoPath)) {
      // Approved dossier logo takes precedence for logo asset (palette respects lockedFields.palette below)
      effectiveLead = { ...effectiveLead, logoPath: absLogoPath, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.rawFile || dossier?.logo?.localPath) {
    const absDossierLogo = path.resolve(demoDir, dossier.logo.rawFile || dossier.logo.localPath);
    if (fs.existsSync(absDossierLogo)) {
      effectiveLead = { ...effectiveLead, logoPath: absDossierLogo, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.sourceUrl && !lead?.logoUrl && !lead?.logo_url && !lead?.logoPath && !lead?.logo_path) {
    if (/^https?:\/\//i.test(dossier.logo.sourceUrl)) {
      effectiveLead = { ...effectiveLead, logoUrl: dossier.logo.sourceUrl };
    } else if (fs.existsSync(dossier.logo.sourceUrl)) {
      effectiveLead = { ...effectiveLead, logoPath: dossier.logo.sourceUrl };
    }
  }

  if (lockedFields.artDirection && editableContent?.appearance?.artDirection) {
    effectiveLead.art_direction = editableContent.appearance.artDirection;
  }

  const lockedAccent = lockedFields.palette
    ? (editableContent?.appearance?.brandAccent || (lead?.brand_accent && /^#[0-9a-f]{6}$/i.test(lead.brand_accent) ? lead.brand_accent : ""))
    : "";
  if (lockedFields.palette && lockedAccent) {
    effectiveLead.palette_mode = "manual";
    effectiveLead.brand_accent = lockedAccent;
  }

  const logoResult = await resolveBarbeariaLogoPalette({
    lead: effectiveLead,
    workspaceRoot,
    demoAssetsDir: assetsDir,
    fetchFn,
    allowPrivateRemoteInTest: Boolean(lead?._allowPrivateLogoInTest),
  });

  const effectiveLogoBuffer = logoResult.logoBuffer
    || (effectiveLead.logoPath && fs.existsSync(effectiveLead.logoPath) ? fs.readFileSync(effectiveLead.logoPath) : null);

  const logoVariants = effectiveLogoBuffer
    ? await generateLogoVariants({ logoBuffer: effectiveLogoBuffer, outDir: assetsDir })
    : null;

  const approvedSlots = dossier
    ? await prepareApprovedV3Assets({ dossier, demoDir })
    : null;

  const demoMode = Boolean(lead?.demo_mode);
  const palette = logoResult.palette;
  const workerName = sanitizeWorkerName(demoFolderName);
  const artDirection = selectBarbeariaArtDirection({
    lead: effectiveLead,
    palette,
    logoVariants,
    approvedSlots,
    dossier,
  });

  const dossieDraft = [lead.motivo_selecao, lead.reviews_text].filter(Boolean).join("\n");
  let services = Array.isArray(lead?.services) && lead.services.length > 0
    ? lead.services
    : filterServicesForLead(lead, dossieDraft);

  const confirmedIgServices = (dossier?.commercial?.services || []).filter((s) => s.confirmed === true && isRelevantCommercialText(s.content));
  if (!lockedFields.services && confirmedIgServices.length > 0 && !(Array.isArray(lead?.services) && lead.services.length > 0)) {
    services = confirmedIgServices.map((s, idx) => ({
      id: `ig-svc-${idx + 1}`,
      name: s.content,
      category: "cabelo",
      categoryLabel: "Atendimento",
      description: "Corte e acabamento na unidade, com confirmação de horário pelo WhatsApp.",
      price: s.price || 0,
      priceLabel: s.priceText || "Consulte valores",
      featured: idx < 3,
    }));
  }

  const confirmedPlans = (dossier?.commercial?.plans || []).filter((i) => i.confirmed === true && isRelevantCommercialText(i.content));
  const confirmedProducts = (dossier?.commercial?.products || []).filter((i) => i.confirmed === true && isRelevantCommercialText(i.content));
  const confirmedPromotions = (dossier?.commercial?.promotions || []).filter((i) => i.confirmed === true && isRelevantCommercialText(i.content));

  const hoursData = lead?.hours && Array.isArray(lead.hours.days) && lead.hours.days.length > 0 ? lead.hours : null;

  const config = normalizeBarbeariaConfig({
    lead,
    palette,
    artDirection,
    editableContent,
    sources: siteSources,
    assets: {
      logo: logoVariants?.headerLogo || logoResult.logoAssetFile || "./assets/emblem.svg",
      logoVariants,
      approvedSlots,
      dossierPhotos: dossier?.photos || [],
      confirmedPlans,
      confirmedProducts,
      confirmedPromotions,
    },
    services,
    demoMode,
    hoursData,
    editorialGallery,
    realPhotoCount: (approvedSlots?.gallery?.length || 0) + (approvedSlots?.hero ? 1 : 0) + (approvedSlots?.team?.length || 0) + (approvedSlots?.products?.length || 0),
  });

  const completeness = buildEditorialCompletenessDiagnostic({
    lead,
    dossier,
    sources: siteSources,
    editableContent,
    resolved: config,
  });

  const demoConfig = {
    nome: config.brandName,
    brandName: config.brandName,
    brandShortName: config.brandShortName,
    unitLabel: config.unitLabel,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    localShort: config.unitLabel || "Atendimento Local",
    whatsappDigits: config.whatsappDigits,
    demoMode: config.demoMode,
    hours: config.hours,
    hoursSummary: config.hoursSummary,
    artDirection: config.artDirection,
    fontPreset: config.fontPreset,
    palette: config.palette,
    services: config.services,
  };

  fs.writeFileSync(path.join(demoDir, "styles.css"), fs.readFileSync(templateCss));
  fs.writeFileSync(path.join(demoDir, "script.js"), fs.readFileSync(templateJs));
  fs.writeFileSync(path.join(demoDir, "brand-theme.css"), buildBrandThemeCss(palette), "utf8");
  fs.writeFileSync(path.join(assetsDir, "emblem.svg"), config.emblemSvg, "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.json"), `${JSON.stringify(demoConfig, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.js"), `window.DEMO_CONFIG = ${serializeJsonLd(demoConfig)};\n`, "utf8");

  const html = buildBarbeariaDemoHtml(config);
  fs.writeFileSync(path.join(demoDir, "index.html"), html, "utf8");

  writeCommonDemoInfraFiles({ demoDir, workerName });

  const realPhotoCount = config.images.hasRealPhotos
    ? (approvedSlots?.gallery?.length || 0) + (approvedSlots?.hero ? 1 : 0) + (approvedSlots?.team?.length || 0) + (approvedSlots?.products?.length || 0)
    : 0;

  const approvedGalleryList = approvedSlots?.gallery || [];
  const illustrativeFallbacks = [
    ...(!approvedSlots?.hero && config.images.hero
      ? [{ slot: "hero", file: config.images.hero, origin: "illustrative_fallback", approved: false }]
      : []),
    ...(approvedGalleryList.length === 0
      ? editorialGallery.map((g) => ({ slot: "gallery", file: g.src, origin: "illustrative_fallback", approved: false }))
      : []),
    ...(!approvedSlots?.experience && config.images.experience
      ? [{ slot: "experience", file: config.images.experience, origin: "illustrative_fallback", approved: false }]
      : []),
  ];

  const appliedPhotoIds = new Set([
    ...(activeApprovedLogo ? [activeApprovedLogo.id] : []),
    ...(approvedSlots?.hero ? [approvedSlots.hero.photo.id] : []),
    ...approvedGalleryList.map((g) => g.photo.id),
    ...(approvedSlots?.team || []).map((g) => g.photo.id),
    ...(approvedSlots?.products || []).map((g) => g.photo.id),
  ]);
  const qualityRejectedById = new Map((approvedSlots?.rejectedQuality || []).map((r) => [r.id, r.error]));
  const ignoredMedia = (dossier?.photos || [])
    .filter((p) => !appliedPhotoIds.has(p.id))
    .map((p) => {
      let reason = "not_approved";
      if (p.rejected) reason = "rejected_by_user";
      else if (qualityRejectedById.has(p.id)) reason = `quality_rejected:${qualityRejectedById.get(p.id)}`;
      else if (p.approved && p.category === "logo" && activeApprovedLogo && p.id !== activeApprovedLogo.id) reason = "superseded_by_newer_logo";
      else if (p.approved && p.rawFile && !fs.existsSync(path.resolve(demoDir, p.rawFile))) reason = "file_missing_on_disk";
      return { id: p.id, category: p.category, origin: p.origin || "instagram", reason };
    });

  const buildManifest = {
    builtAt: new Date().toISOString(),
    leadId: lead.id,
    demoFolderName,
    artDirection: {
      key: artDirection.key,
      label: artDirection.label,
      fontPreset: artDirection.fontPreset,
      mode: artDirection.mode,
      criteria: artDirection.criteria,
    },
    paletteSource: palette.source,
    appliedLogo: logoVariants
      ? {
          id: activeApprovedLogo?.id || null,
          source: activeApprovedLogo ? (activeApprovedLogo.origin || "manual_import") : (dossier?.logo?.origin || "lead_config"),
          rawFile: activeApprovedLogo?.rawFile || dossier?.logo?.rawFile || "",
          sha256: logoVariants.sha256 || "",
          version: logoVariants.version || "",
          variants: {
            headerLogo: logoVariants.headerLogo,
            favicon32: logoVariants.favicon32,
            favicon48: logoVariants.favicon48,
            appleTouchIcon: logoVariants.appleTouchIcon,
          },
        }
      : null,
    logoVariants: logoVariants || null,
    instagramProfile: dossier?.profile || null,
    approvedRealPhotos: [
      ...(approvedSlots?.hero
        ? [{
            slot: "hero",
            id: approvedSlots.hero.photo.id,
            category: approvedSlots.hero.photo.category || "ambiente",
            origin: approvedSlots.hero.photo.origin || "instagram",
            approved: true,
            rawFile: approvedSlots.hero.photo.rawFile || "",
            sourceUrl: approvedSlots.hero.photo.sourceUrl || "",
            operations: approvedSlots.hero.operations,
            variants: approvedSlots.hero.files,
          }]
        : []),
      ...approvedGalleryList.map((g) => ({
        slot: "gallery",
        id: g.photo.id,
        category: g.photo.category || "cortes",
        origin: g.photo.origin || "instagram",
        approved: true,
        rawFile: g.photo.rawFile || "",
        sourceUrl: g.photo.sourceUrl || "",
        operations: g.operations,
        variants: g.files,
      })),
      ...(approvedSlots?.team || []).map((g) => ({
        slot: "team",
        id: g.photo.id,
        category: g.photo.category || "equipe",
        origin: g.photo.origin || "instagram",
        approved: true,
        rawFile: g.photo.rawFile || "",
        sourceUrl: g.photo.sourceUrl || "",
        operations: g.operations,
        variants: g.files,
      })),
      ...(approvedSlots?.products || []).map((g) => ({
        slot: "products",
        id: g.photo.id,
        category: g.photo.category || "produtos",
        origin: g.photo.origin || "instagram",
        approved: true,
        rawFile: g.photo.rawFile || "",
        sourceUrl: g.photo.sourceUrl || "",
        operations: g.operations,
        variants: g.files,
      })),
    ],
    completeness,
    editableRevision: editableRecord?.revision || 0,
    lockedFields,
    ignoredMedia,
    illustrativeFallbacks,
    illustrativeCatalogCount: approvedGalleryList.length > 0 ? 0 : editorialGallery.length,
    confirmedCommercialCounts: {
      services: confirmedIgServices.length,
      plans: confirmedPlans.length,
      products: confirmedProducts.length,
      promotions: confirmedPromotions.length,
    },
  };
  fs.writeFileSync(path.join(demoDir, "build-manifest.json"), `${JSON.stringify(buildManifest, null, 2)}\n`, "utf8");

  const dossieContent = `# Dossiê Comercial — ${lead.nome}

- **Cidade / Bairro:** ${[lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(" · ") || "-"}
- **Endereço:** ${lead.endereco || "-"}
- **WhatsApp:** ${lead.whatsapp || "-"}
- **Instagram:** ${dossier?.profile?.handle || lead.instagram || "-"} (${dossier?.profile?.accessStatus || "não coletado"})
- **Nota de acesso Instagram:** ${dossier?.profile?.accessNote || "-"}
- **Fonte dos dados:** ${lead.fonte_dados || "-"}
- **Paleta aplicada:** ${palette.name} (${palette.accent} · origem: ${palette.source || "auto"})
- **Direção tipográfica:** ${config.fontPreset}
- **Fotos reais aprovadas usadas:** ${realPhotoCount} (catálogo ilustrativo: ${config.images.hasRealPhotos ? 0 : editorialGallery.length} itens)
- **Serviços (${services.length}):** ${services.map((s) => s.name).join(", ")}
- **Status da demo:** Demonstração não oficial gerada em \`sites/${demoFolderName}\`
`;
  fs.writeFileSync(path.join(demoDir, "dossie.md"), dossieContent, "utf8");

  const previewUrl =
    lead.demo_status === "publicada" && lead.demo_url && /^https?:\/\//i.test(lead.demo_url)
      ? lead.demo_url
      : `/demos/${demoFolderName}/`;
  const dossieRel = path.posix.join("sites", demoFolderName, "dossie.md");
  const demoCost = Number(playbook?.custos_estimados?.por_demo_brl ?? 0.5);

  const patch = {
    demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
    demo_url: previewUrl,
    dossie_path: dossieRel,
    brand_accent: palette.accent,
    stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
    estimated_cost_brl: Number((Number(lead.estimated_cost_brl || 0) + demoCost).toFixed(2)),
  };

  if (lead.proposal_status === "rascunho" || lead.proposal_status === "pendente_aprovacao") {
    patch.proposal_text = buildPersonalizedProposal(
      { ...lead, demo_url: previewUrl },
      dossieContent,
      playbook,
      lead.proposal_package || "site_profissional"
    );
  }

  const updated = updateLeadState(db, lead.id, patch);
  addAuditLog(db, {
    level: "info",
    category: "demo_builder",
    lead_id: lead.id,
    message: `Demo V3 gerada em sites/${demoFolderName} (${palette.name} ${palette.accent}, preset ${config.fontPreset}, ${realPhotoCount} fotos reais aprovadas).`,
  });

  return {
    ok: true,
    preservedExisting: false,
    dir: demoDir,
    demoFolderName,
    demoUrl: previewUrl,
    palette,
    appliedLogo: buildManifest.appliedLogo,
    appliedApprovedCount: buildManifest.approvedRealPhotos.length + (buildManifest.appliedLogo ? 1 : 0),
    ignoredMedia,
    realPhotoCount,
    servicesCount: services.length,
    completeness,
    lead: updated,
  };
}

/**
 * Generates an in-memory preview HTML + completeness diagnostic for the Dashboard Content Editor
 * without writing to `sites/` or publishing externally.
 */
export async function buildBarbeariaPreviewPayload({
  db,
  workspaceRoot,
  lead,
  overrideEditable = null,
  overrideArtDirection = null,
  overrideBrandAccent = null,
  fetchFn = fetch,
}) {
  const demoFolderName = resolveDemoFolderName(lead, "demo-", workspaceRoot);
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const assetsDir = path.join(demoDir, "assets");
  const hasDemoDir = fs.existsSync(demoDir);
  if (hasDemoDir && !fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  const dossier = hasDemoDir ? loadIntelDossier(demoDir) : null;
  const siteSources = listLeadSiteSources(db, lead.id);
  const savedRecord = getLeadSiteContent(db, lead.id);
  const rawEditable = overrideEditable !== null ? overrideEditable : (savedRecord?.content || null);
  const editableContent = rawEditable ? normalizeEditableContent(rawEditable) : null;
  const lockedFields = editableContent?.lockedFields || {};

  const approvedLogos = (dossier?.photos || []).filter(
    (p) => p.category === "logo" && p.approved === true && (p.rawFile || p.localPath)
  );
  const activeApprovedLogo = approvedLogos.length > 0 ? approvedLogos[approvedLogos.length - 1] : null;

  let effectiveLead = overrideArtDirection ? { ...lead, art_direction: overrideArtDirection } : { ...lead };
  if (activeApprovedLogo) {
    const absLogoPath = path.resolve(demoDir, activeApprovedLogo.rawFile || activeApprovedLogo.localPath);
    if (fs.existsSync(absLogoPath)) {
      effectiveLead = { ...effectiveLead, logoPath: absLogoPath, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.rawFile || dossier?.logo?.localPath) {
    const absDossierLogo = path.resolve(demoDir, dossier.logo.rawFile || dossier.logo.localPath);
    if (fs.existsSync(absDossierLogo)) {
      effectiveLead = { ...effectiveLead, logoPath: absDossierLogo, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.sourceUrl && !lead?.logoUrl && !lead?.logo_url && !lead?.logoPath && !lead?.logo_path) {
    if (/^https?:\/\//i.test(dossier.logo.sourceUrl)) {
      effectiveLead = { ...effectiveLead, logoUrl: dossier.logo.sourceUrl };
    } else if (fs.existsSync(dossier.logo.sourceUrl)) {
      effectiveLead = { ...effectiveLead, logoPath: dossier.logo.sourceUrl };
    }
  }

  const explicitOverrideAccent = String(overrideBrandAccent || editableContent?.appearance?.brandAccent || "").trim();
  const lockedAccent = lockedFields.palette
    ? (editableContent?.appearance?.brandAccent || (lead?.brand_accent && /^#[0-9a-f]{6}$/i.test(lead.brand_accent) ? lead.brand_accent : ""))
    : "";
  const manualAccent = /^#[0-9a-f]{6}$/i.test(explicitOverrideAccent)
    ? explicitOverrideAccent.toUpperCase()
    : (/^#[0-9a-f]{6}$/i.test(lockedAccent) ? lockedAccent.toUpperCase() : "");

  if (manualAccent) {
    effectiveLead.palette_mode = "manual";
    effectiveLead.brand_accent = manualAccent;
  }

  const logoResult = await resolveBarbeariaLogoPalette({
    lead: effectiveLead,
    workspaceRoot,
    demoAssetsDir: hasDemoDir ? assetsDir : null,
    fetchFn,
    allowPrivateRemoteInTest: Boolean(lead?._allowPrivateLogoInTest),
  });

  const effectiveLogoBuffer = logoResult.logoBuffer
    || (effectiveLead.logoPath && fs.existsSync(effectiveLead.logoPath) ? fs.readFileSync(effectiveLead.logoPath) : null);

  const logoVariants = effectiveLogoBuffer && hasDemoDir
    ? await generateLogoVariants({ logoBuffer: effectiveLogoBuffer, outDir: assetsDir })
    : null;

  const palette = logoResult.palette;
  const approvedSlots = dossier && hasDemoDir ? await prepareApprovedV3Assets({ dossier, demoDir }) : null;
  const artDirection = selectBarbeariaArtDirection({ lead: effectiveLead, palette, logoVariants, approvedSlots, dossier });
  const dossieDraft = [lead.motivo_selecao, lead.reviews_text].filter(Boolean).join("\n");
  const baseServices = Array.isArray(lead?.services) && lead.services.length > 0
    ? lead.services
    : filterServicesForLead(lead, dossieDraft);

  const config = normalizeBarbeariaConfig({
    lead: effectiveLead,
    palette,
    artDirection,
    editableContent,
    sources: siteSources,
    assets: {
      logo: logoVariants?.headerLogo || logoResult.logoAssetFile || "./assets/emblem.svg",
      logoVariants,
      approvedSlots,
      dossierPhotos: dossier?.photos || [],
    },
    services: baseServices,
    demoMode: Boolean(lead?.demo_mode),
  });

  const completeness = buildEditorialCompletenessDiagnostic({
    lead: effectiveLead,
    dossier,
    sources: siteSources,
    editableContent,
    resolved: config,
  });

  const templateCssPath = path.join(workspaceRoot, "templates", "barbearia-padrao", "styles.css");
  const inlineCss = fs.existsSync(templateCssPath) ? fs.readFileSync(templateCssPath, "utf8") : "";
  const rawHtml = buildBarbeariaDemoHtml(config);
  const emblemDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(config.emblemSvg || "")}`;
  const encodedFolder = encodeURIComponent(demoFolderName);
  const demoBasePath = `/demos/${encodedFolder}/`;
  const cacheBust = Date.now();
  const appendBust = (assetPath) => {
    const clean = assetPath.replace(/^\.\/assets\//, `${demoBasePath}assets/`);
    if (/[?&]t=\d+/i.test(clean)) return clean;
    return clean.includes("?") ? `${clean}&t=${cacheBust}` : `${clean}?t=${cacheBust}`;
  };

  const previewHtml = rawHtml
    .replace("<head>", `<head>\n  <base href="${demoBasePath}">`)
    .replace('<link rel="stylesheet" href="./brand-theme.css">', `<style>${buildBrandThemeCss(palette)}</style>`)
    .replace('<link rel="stylesheet" href="./styles.css">', `<style>${inlineCss}</style>`)
    .replace(/\.\/assets\/emblem\.svg/g, emblemDataUri)
    .replace(/\bsrc="(\.\/assets\/[^"]+)"/g, (_m, p1) => `src="${appendBust(p1)}"`)
    .replace(/\bsrcset="([^"]+)"/g, (_m, val) => {
      const rewritten = val
        .split(",")
        .map((entry) => {
          const trimmed = entry.trim();
          if (!trimmed) return trimmed;
          const parts = trimmed.split(/\s+/);
          if (parts[0] && parts[0].startsWith("./assets/")) {
            parts[0] = appendBust(parts[0]);
          }
          return parts.join(" ");
        })
        .join(", ");
      return `srcset="${rewritten}"`;
    })
    .replace(/<script src="\.\/(?:demo-config|script)\.js"><\/script>/g, "");

  return {
    ok: true,
    html: previewHtml,
    artDirection,
    palette,
    logoVariants,
    completeness,
    config,
  };
}

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { selectBarbeariaArtDirection } from "../art-direction.mjs";
import { isRelevantCommercialText, loadIntelDossier, prepareApprovedV3Assets } from "../barbearia-intel.mjs";
import { addAuditLog, getLeadSiteContent, listLeadSiteSources, updateLeadState } from "../db.mjs";
import {
  buildEditorialCompletenessDiagnostic,
  normalizeEditableContent,
  sanitizeEditorialAlt,
  sanitizeGalleryTagLabel,
} from "../editorial-v3.mjs";
import { resolveBarbeariaLogoPalette } from "../logo-palette.mjs";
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
  const c = String(rawCat || "").toLowerCase();
  if (c === "cabelo" || /corte/.test(c) && !/barba/.test(c)) return "cabelo";
  if (c === "barba" || /barba/.test(c)) return "barba";
  return "acabamento";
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

  const instagramHandle = String(ed?.location?.instagram || lead?.instagram || "").trim();
  const externalBookingUrl = String(ed?.booking?.appbarberUrl || lead?.external_booking_url || lead?.appbarber_url || "").trim();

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
  } else if (extractedHours) {
    hoursSummary = extractedHours;
  }

  const manualVisibleServices = ed?.services?.length > 0 ? ed.services.filter((s) => !s.hidden) : null;
  const effectiveServices = manualVisibleServices && manualVisibleServices.length > 0 ? manualVisibleServices : services;

  const normalizedServices = (Array.isArray(effectiveServices) ? effectiveServices : []).map((svc, idx) => {
    const cat = normalizeServiceCategory(svc.category);
    const numPrice = Number(svc?.price || 0);
    const hasNumPrice = Number.isFinite(numPrice) && numPrice > 0;
    const hasDuration = Boolean((svc.confirmedDuration || svc.source === "manual" || svc.source === "appbarber") && Number(svc.duration) > 0);
    return {
      id: svc.id || `svc-${idx + 1}`,
      name: String(svc.name || "Serviço").trim(),
      category: cat,
      categoryLabel: String(svc.categoryLabel || "Atendimento").trim(),
      description: String(svc.description || "Atendimento personalizado na unidade.").trim(),
      price: hasNumPrice ? numPrice : 0,
      priceLabel: svc.priceText ? svc.priceText : formatPriceLabel(svc),
      durationLabel: hasDuration ? `${Math.round(Number(svc.duration))} min` : "Atendimento sob horário",
      bookingUrl: String(svc.bookingUrl || "").trim(),
      featured: Boolean(svc.featured),
    };
  });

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
  const approvedExp = approvedExpCandidates.find((c) => !usedIds.has(c.photo.id)) || null;
  const expItem = editorialGallery.find((g) => g.file === "pexels-39559306.jpg");
  const expFallback = approvedGallery.length === 0 ? (expItem?.src || "") : "";
  const expDims = approvedExp
    ? { width: approvedExp.photo.width || 1200, height: approvedExp.photo.height || 900 }
    : expFallback
      ? { width: expItem.width || 1200, height: expItem.height || 900 }
      : null;

  const approvedTeamPhotos = (assets.approvedSlots?.team || []).map((t, idx) => {
    const entityName = t.photo?.detectedEntities?.barberNames?.[0] || "";
    const altClean = sanitizeEditorialAlt(t.photo.caption, "equipe", brandName);
    const displayName = entityName || (!altClean.includes("·") ? altClean : `Profissional ${idx + 1}`);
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
  const teamList = ed?.team?.length > 0
    ? ed.team.filter((t) => !t.hidden).map((t) => ({
        ...t,
        width: 800,
        height: 1066,
      }))
    : approvedTeamPhotos;

  const approvedProductPhotos = (assets.approvedSlots?.products || []).map((p, idx) => {
    const entityProd = p.photo?.detectedEntities?.productNames?.[0] || "";
    const altClean = sanitizeEditorialAlt(p.photo.caption, "produtos", brandName);
    const displayName = entityProd || (!altClean.includes("·") ? altClean : `Produto da Barbearia ${idx + 1}`);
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
  const productsList = ed?.products?.length > 0
    ? ed.products.filter((p) => !p.hidden).map((p) => ({
        ...p,
        width: 900,
        height: 1200,
      }))
    : approvedProductPhotos;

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

  const testimonialsList = ed?.reviews?.length > 0 ? ed.reviews.filter((r) => !r.hidden) : [];
  const mergedAbout = {
    ...(ed?.about || {}),
    foundedYear: ed?.about?.foundedYear || extractedFoundedYear || "",
  };

  return {
    brandName,
    brandShortName,
    unitLabel,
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
      experienceDims: expDims,
      experiencePicture: approvedExp || null,
      experienceAlt: approvedExp
        ? sanitizeEditorialAlt(approvedExp.photo.caption, "ambiente", brandName)
        : `Imagem ilustrativa de atendimento em barbearia`,
      experienceIsIllustrative: !approvedExp,
      location: "",
      locationDims: null,
      locationAlt: "",
      logo: assets.logoVariants?.headerLogo || assets.logo || "./assets/emblem.svg",
      hasRealPhotos: approvedGallery.length > 0 || hasApprovedHero || approvedTeamPhotos.length > 0 || approvedProductPhotos.length > 0 || Boolean(approvedExp),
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
      if (dirKey === "heritage") {
        return `          <article class="${classes.join(" ")} b-menu-row" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-menu-row-main">
              <div class="b-menu-row-head">
                <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
                <span class="b-menu-leader" aria-hidden="true"></span>
                <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
              </div>
              <p class="b-service-desc">${escapeHtml(svc.description)}${svc.durationLabel && svc.durationLabel !== "Atendimento sob horário" ? ` · <span class="b-service-meta">${escapeHtml(svc.durationLabel)}</span>` : ""}</p>
            </div>
            <button type="button" class="b-select-service-btn b-menu-action" data-select-service="${escapeHtml(svc.name)}">Agendar</button>
          </article>`;
      }
      if (dirKey === "grooming-minimal") {
        return `          <article class="${classes.join(" ")} b-table-row" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-table-info">
              <span class="b-service-tag">${escapeHtml(svc.categoryLabel)}</span>
              <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
              <p class="b-service-desc">${escapeHtml(svc.description)}${svc.durationLabel && svc.durationLabel !== "Atendimento sob horário" ? ` · <span class="b-service-meta">${escapeHtml(svc.durationLabel)}</span>` : ""}</p>
            </div>
            <div class="b-table-meta">
              <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
              <span class="b-service-meta">${escapeHtml(svc.durationLabel)}</span>
            </div>
            <button type="button" class="b-select-service-btn" data-select-service="${escapeHtml(svc.name)}">Selecionar</button>
          </article>`;
      }
      return `          <article class="${classes.join(" ")}" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-service-top">
              <span class="b-service-tag">${dirKey === "industrial-craft" ? `${techIdx} · ${escapeHtml(svc.categoryLabel)}` : escapeHtml(svc.categoryLabel)}</span>
              <span class="b-service-price">${escapeHtml(svc.priceLabel)}</span>
            </div>
            <h3 class="b-service-name">${escapeHtml(svc.name)}</h3>
            <p class="b-service-desc">${escapeHtml(svc.description)}</p>
            <div class="b-service-footer">
              <span class="b-service-meta">${escapeHtml(svc.durationLabel)}</span>
              <button type="button" class="b-select-service-btn" data-select-service="${escapeHtml(svc.name)}">
                Agendar este serviço
              </button>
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
              ? `\n            <figcaption>\n              <span class="b-gallery-tag">${escapeHtml(item.categoryLabel)} · Registro real</span>\n            </figcaption>`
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
            <span class="b-index-num">PLANOS, PRODUTOS &amp; CONDIÇÕES</span>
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

  const unitEyebrow = c.about?.foundedYear
    ? `Desde ${escapeHtml(c.about.foundedYear)}`
    : c.unitLabel
      ? escapeHtml(c.unitLabel)
      : "Barbearia";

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

  const expMediaHtml = c.images.experience
    ? `<figure class="b-exp-media">
          <img src="${escapeHtml(c.images.experience)}" alt="${escapeHtml(c.images.experienceAlt)}"${expDimsAttr} decoding="async">${!c.images.experienceIsIllustrative ? `\n          <figcaption>${escapeHtml(c.brandName)}</figcaption>` : ""}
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
          <img src="${escapeHtml(c.images.location)}" alt="${escapeHtml(c.images.locationAlt)}"${locDimsAttr} decoding="async">
          <figcaption>Referência visual da fachada${c.address ? ` · ${escapeHtml(c.address)}` : ""}</figcaption>
        </figure>`
    : c.address
      ? `<div class="b-location-map-wrap">
          <iframe
            title="Mapa de localização de ${escapeHtml(c.brandName)}"
            src="https://maps.google.com/maps?q=${encodeURIComponent(c.address)}&amp;z=16&amp;output=embed"
            loading="lazy"
            referrerpolicy="no-referrer-when-downgrade"></iframe>
        </div>`
      : `<div class="b-location-photo architectural-fallback">
          <strong>${escapeHtml(c.brandName)}</strong>
          <p>${escapeHtml(c.unitLabel || "Atendimento local sob confirmação pelo WhatsApp.")}</p>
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

  const defaultLeadText = dirKey === "heritage"
    ? "Tradição, precisão na navalha e atendimento com horário marcado."
    : dirKey === "industrial-craft"
      ? "Corte, barba e estrutura autoral com agendamento direto."
      : dirKey === "grooming-minimal"
        ? "Serviços claros, valores objetivos e confirmação rápida pelo WhatsApp."
        : "Corte, barba e acabamento em alto nível. Escolha seu serviço e confirme o horário.";
  const heroLeadText = c.identity?.heroSubtitle || defaultLeadText;
  const heroHeadingText = c.identity?.heroTitle || c.brandName;
  const heroSlogan = c.identity?.slogan || c.unitLabel;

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
            ${ratingHtml}
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
          ${heroProofStripHtml}
          ${heroFooterHtml}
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
      <div class="b-container b-hero-minimal-inner">
        <div class="b-hero-meta-row">
          <span class="b-hero-eyebrow">${unitEyebrow}</span>
          ${ratingHtml}
        </div>
        <h1 id="b-hero-title" class="b-hero-title">
          ${escapeHtml(heroHeadingText)}
          ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
        </h1>
        <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
        ${heroActionsHtml}
        ${heroProofStripHtml}
        ${heroFooterHtml}
        ${c.images.hero ? `<figure class="b-hero-minimal-strip">${heroFrameMedia}</figure>` : ""}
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
            ${ratingHtml}
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
          ${heroProofStripHtml}
        </div>
        <div class="b-hero-ind-aside">
          <div class="b-hero-ind-stamp">${headerLogoHtml}</div>
          <figure class="b-hero-ind-media">${heroFrameMedia}</figure>
          ${heroFooterHtml}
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
            ${ratingHtml}
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(heroHeadingText)}
            ${heroSlogan ? `<span class="b-hero-serif">${escapeHtml(heroSlogan)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">${escapeHtml(heroLeadText)}</p>
          ${heroActionsHtml}
          ${heroProofStripHtml}
          ${heroFooterHtml}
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

  const servicesSectionHtml = `    <section class="b-section b-section-light" id="servicos" aria-labelledby="b-servicos-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num b-index-dark">01 · Serviços</span>
            <h2 id="b-servicos-title" class="b-section-heading b-heading-dark">
              ${dirKey === "heritage" ? "Carta de serviços e cuidados." : dirKey === "grooming-minimal" ? "Serviços e valores." : "Escolha o atendimento e prepare seu agendamento."}
            </h2>
          </div>
          <p class="b-section-note b-note-dark">
            Valores confirmados diretamente no atendimento. Selecione um serviço abaixo para personalizar sua mensagem.
          </p>
        </div>

        ${c.services.length > 2 && new Set(c.services.map((s) => s.category)).size > 1 ? `<div class="b-filter-bar b-filter-light" role="tablist" aria-label="Filtrar serviços por categoria">
          <button type="button" class="b-filter-btn is-active" data-service-filter="all" aria-pressed="true">Todos (${c.services.length})</button>
          <button type="button" class="b-filter-btn" data-service-filter="cabelo" aria-pressed="false">Cabelo</button>
          <button type="button" class="b-filter-btn" data-service-filter="barba" aria-pressed="false">Barba &amp; Combo</button>
          <button type="button" class="b-filter-btn" data-service-filter="acabamento" aria-pressed="false">Acabamento</button>
        </div>` : ""}

        <div class="${servicesLayoutClass}" id="b-services-grid" data-count="${Math.min(Math.max(c.services.length, 1), 3)}">
${serviceCardsHtml}
        </div>
      </div>
    </section>`;

  const galleryLayoutClass = dirKey === "street-dark" ? "b-gallery-grid b-gallery-lookbook" : "b-gallery-grid";

  const gallerySectionHtml = `    <section class="b-section b-section-dark" id="galeria" aria-labelledby="b-galeria-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">02 · Galeria</span>
            <h2 id="b-galeria-title" class="b-section-heading">
              ${dirKey === "street-dark" ? "Lookbook de cortes e acabamentos." : "Referências de corte, degradê e barba."}
            </h2>
          </div>
          <p class="b-section-note">
            ${c.images.hasRealPhotos ? `Trabalhos e referências da ${escapeHtml(c.brandName)}.` : "Estilos de corte, degradê e barba para inspirar seu próximo horário."}
          </p>
        </div>

        ${c.gallery.length > 2 ? `<div class="b-filter-bar" role="tablist" aria-label="Filtrar galeria de estilos">
          <button type="button" class="b-filter-btn is-active" data-gallery-filter="all" aria-pressed="true">Todos (${c.gallery.length})</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="fade" aria-pressed="false">Degradê / Fade</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="classico" aria-pressed="false">Corte Clássico</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="acabamento" aria-pressed="false">Acabamento</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="barba" aria-pressed="false">Barba</button>
        </div>` : ""}

        <div class="${galleryLayoutClass}" id="b-gallery-grid" data-count="${Math.min(Math.max(c.gallery.length, 1), 4)}">
${galleryItemsHtml}
        </div>
      </div>
    </section>`;

  const teamSectionHtml = (c.team || []).length > 0
    ? `    <section class="b-section b-section-dark" id="equipe" aria-labelledby="b-equipe-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">Equipe</span>
            <h2 id="b-equipe-title" class="b-section-heading">Profissionais da unidade.</h2>
          </div>
          <p class="b-section-note">Time real de atendimento na ${escapeHtml(c.brandName)}.</p>
        </div>
        <div class="b-team-grid" data-count="${Math.min(4, c.team.length)}">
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
              <h3>${escapeHtml(member.name)}</h3>
              <span class="b-team-role">${escapeHtml(member.role || "Profissional da equipe")}</span>
              ${member.bio ? `<p class="b-team-bio">${escapeHtml(member.bio)}</p>` : ""}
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
            <span class="b-index-num b-index-dark">Produtos</span>
            <h2 id="b-produtos-title" class="b-section-heading b-heading-dark">Linha disponível na barbearia.</h2>
          </div>
          <p class="b-section-note b-note-dark">Itens reais trabalhados pela ${escapeHtml(c.brandName)}. Consulte disponibilidade na recepção.</p>
        </div>
        <div class="b-products-grid" data-count="${Math.min(4, c.products.length)}">
          ${c.products
            .map((prod) => {
              const pDims = imgDimAttrs({ width: prod.width || 900, height: prod.height || 1200 });
              const photoHtml = prod.photoSrc
                ? (prod.desktopWebp
                    ? `<picture><source type="image/webp" srcset="${escapeHtml(prod.mobileWebp)} 640w, ${escapeHtml(prod.desktopWebp)} 1080w" sizes="(max-width: 767px) 100vw, 33vw"><img src="${escapeHtml(prod.photoSrc)}" alt="${escapeHtml(`${prod.name} · ${c.brandName}`)}"${pDims} decoding="async"></picture>`
                    : `<img src="${escapeHtml(prod.photoSrc)}" alt="${escapeHtml(`${prod.name} · ${c.brandName}`)}"${pDims} decoding="async">`)
                : "";
              const priceHtml = Number(prod.price) > 0
                ? `<span class="b-product-price">R$ ${Number(prod.price).toFixed(2).replace(".", ",")}</span>`
                : "";
              return `<article class="b-product-card">
            ${photoHtml ? `<div class="b-product-media">${photoHtml}</div>` : ""}
            <div class="b-product-body">
              <span class="b-product-cat">${escapeHtml(prod.category || "Cuidados")}</span>
              <h3>${escapeHtml(prod.name)}</h3>
              ${prod.description ? `<p>${escapeHtml(prod.description)}</p>` : ""}
              ${priceHtml}
            </div>
          </article>`;
            })
            .join("\n          ")}
        </div>
      </div>
    </section>`
    : "";

  const reviewsSectionHtml = (c.testimonials || []).length > 0
    ? `    <section class="b-section b-section-stone" id="avaliacoes" aria-labelledby="b-avaliacoes-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num b-index-dark">Avaliações</span>
            <h2 id="b-avaliacoes-title" class="b-section-heading b-heading-dark">O que os clientes destacam.</h2>
          </div>
          ${c.rating ? `<p class="b-section-note b-note-dark"><strong>${escapeHtml(c.rating)} ★</strong>${c.reviewsCount ? ` · ${c.reviewsCount} avaliações verificáveis` : ""}</p>` : ""}
        </div>
        <div class="b-reviews-grid">
          ${c.testimonials
            .map(
              (rev) => `<blockquote class="b-review-card">
            <p>“${escapeHtml(rev.text)}”</p>
            <footer>
              <strong>${escapeHtml(rev.author)}</strong>
              <span>${escapeHtml(rev.source || "Verificado")} · ${"★".repeat(rev.rating || 5)}</span>
            </footer>
          </blockquote>`
            )
            .join("\n          ")}
        </div>
      </div>
    </section>`
    : "";

  const aboutTitle = c.about?.title || (c.about?.foundedYear ? `Tradição desde ${c.about.foundedYear}.` : "Estrutura e atendimento na unidade.");
  const aboutCopy = c.about?.description || `${c.brandName}${c.unitLabel ? ` em ${c.unitLabel}` : ""}${c.about?.foundedYear ? `, atuando desde ${c.about.foundedYear}` : ""}${c.hoursSummary ? ` (${c.hoursSummary})` : ""}.`;
  const foundedTag = c.about?.foundedYear ? ` · Desde ${escapeHtml(c.about.foundedYear)}` : "";
  const expHighlightsHtml = Array.isArray(c.about?.highlights) && c.about.highlights.length > 0
    ? `<div class="b-exp-pillars">${c.about.highlights.map((h) => `<div class="b-pillar"><strong>${escapeHtml(h)}</strong></div>`).join("")}</div>`
    : `<div class="b-exp-pillars">
            ${c.hoursSummary ? `<div class="b-pillar"><strong>Horário confirmado</strong><span>${escapeHtml(c.hoursSummary)}</span></div>` : ""}
            ${c.team?.length > 0 ? `<div class="b-pillar"><strong>${c.team.length} ${c.team.length === 1 ? "profissional" : "profissionais"}</strong><span>${escapeHtml(c.team.map((t) => t.name).join(" · "))}</span></div>` : ""}
            ${!c.hoursSummary && (!c.team || c.team.length === 0) ? `<div class="b-pillar"><strong>${escapeHtml(c.brandName)}</strong><span>${escapeHtml(c.address || c.unitLabel || "Atendimento local")}</span></div>` : ""}
          </div>`;

  const showExperience = dirKey === "heritage" || dirKey === "industrial-craft" || !c.images.experienceIsIllustrative || Boolean(c.about?.description);
  const experienceSectionHtml = showExperience
    ? `    <section class="b-section b-section-stone" id="experiencia" aria-labelledby="b-exp-title">
      <div class="b-container b-exp-grid">
        ${expMediaHtml}
        <div class="b-exp-body">
          <span class="b-index-num b-index-dark">03 · Estrutura e atendimento${foundedTag}</span>
          <h2 id="b-exp-title" class="b-section-heading b-heading-dark">
            ${escapeHtml(aboutTitle)}
          </h2>
          <p class="b-exp-copy">
            ${escapeHtml(aboutCopy)}
          </p>
          ${expHighlightsHtml}
        </div>
      </div>
    </section>`
    : "";

  const bookingSectionHtml = `    <section class="b-section b-section-dark" id="agendamento" aria-labelledby="b-agendamento-title">
      <div class="b-container b-booking-grid">
        <div class="b-booking-main">
          <span class="b-index-num">04 · Agendamento</span>
          <h2 id="b-agendamento-title" class="b-section-heading">
            Confirme seu horário sem burocracia.
          </h2>
          <p class="b-section-note">
            Selecione o atendimento desejado para preparar sua mensagem personalizada.
          </p>
          <div class="b-booking-chips" aria-label="Seleção rápida de serviço">
            ${bookingChipsHtml}
          </div>
        </div>

        <div class="b-booking-panel">
          <div class="b-booking-row">
            <span class="b-booking-label">Serviço selecionado</span>
            <strong class="b-booking-value" id="b-selected-service-label">Atendimento Geral</strong>
          </div>
          <div class="b-booking-row">
            <span class="b-booking-label">Canal de origem</span>
            <strong class="b-booking-value" id="b-selected-origin-label">Acesso direto do site</strong>
          </div>
          <div class="b-booking-preview">
            <span class="b-booking-label">Mensagem preparada</span>
            <p id="b-wa-preview-text">Olá! Gostaria de agendar um horário na ${escapeHtml(c.brandName)}.</p>
          </div>
          <div class="b-booking-actions">
            ${!c.demoMode && c.whatsappDigits
              ? `<a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta" id="b-main-wa-cta" data-wa-link>
                  Confirmar no WhatsApp${c.whatsappDisplay ? ` ${escapeHtml(c.whatsappDisplay)}` : ""} ↗
                </a>`
              : `<span class="b-solid-cta">Modo Demonstração — WhatsApp desativado</span>`}
            ${externalBookingHtml}
          </div>
        </div>
      </div>
    </section>`;

  const locationSectionHtml = `    <section class="b-section b-section-light" id="localizacao" aria-labelledby="b-localizacao-title">
      <div class="b-container b-location-grid">
        <div>
          <span class="b-index-num b-index-dark">05 · Localização e contato</span>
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
          ${c.mapsUrl ? `<div class="b-location-actions">
            <a href="${escapeHtml(c.mapsUrl)}" target="_blank" rel="noopener noreferrer" class="b-solid-cta-dark">
              Abrir rota no Google Maps ↗
            </a>
          </div>` : ""}
        </div>
        <div class="b-location-visual-col">
          ${commercialFlyersHtml}
          ${locationPhotoHtml}
        </div>
      </div>
    </section>`;

  const orderedSections = dirKey === "street-dark"
    ? [heroSectionHtml, gallerySectionHtml, servicesSectionHtml, teamSectionHtml, productsSectionHtml, experienceSectionHtml, extrasSectionHtml, reviewsSectionHtml, bookingSectionHtml, locationSectionHtml]
    : dirKey === "grooming-minimal"
      ? [heroSectionHtml, servicesSectionHtml, teamSectionHtml, extrasSectionHtml, bookingSectionHtml, gallerySectionHtml, productsSectionHtml, experienceSectionHtml, reviewsSectionHtml, locationSectionHtml]
      : dirKey === "heritage"
        ? [heroSectionHtml, servicesSectionHtml, experienceSectionHtml, teamSectionHtml, gallerySectionHtml, productsSectionHtml, extrasSectionHtml, reviewsSectionHtml, bookingSectionHtml, locationSectionHtml]
        : [heroSectionHtml, servicesSectionHtml, gallerySectionHtml, teamSectionHtml, productsSectionHtml, experienceSectionHtml, extrasSectionHtml, reviewsSectionHtml, bookingSectionHtml, locationSectionHtml];

  const navItems = [
    { href: "#servicos", label: "Serviços", mobile: "Serviços & Valores", active: Boolean(servicesSectionHtml) },
    { href: "#galeria", label: "Galeria", mobile: "Galeria de Estilos", active: Boolean(gallerySectionHtml) },
    { href: "#equipe", label: "Equipe", mobile: "Profissionais", active: Boolean(teamSectionHtml) },
    { href: "#produtos", label: "Produtos", mobile: "Produtos", active: Boolean(productsSectionHtml) },
    { href: "#experiencia", label: "Estrutura", mobile: "Estrutura & Unidade", active: Boolean(experienceSectionHtml) },
    { href: "#avaliacoes", label: "Avaliações", mobile: "Avaliações", active: Boolean(reviewsSectionHtml) },
    { href: "#agendamento", label: "Agendar", mobile: "Central de Agendamento", active: true },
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

  return `<!DOCTYPE html>
<html lang="pt-BR" data-art-direction="${escapeHtml(dirKey)}" data-font-preset="${escapeHtml(c.fontPreset)}" data-logo-format="${escapeHtml(logoFormat)}" style="${escapeHtml(logoStyleVars)}">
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
        <span class="b-brand-name b-brand-short">${escapeHtml(c.brandShortName)}</span>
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
      </div>
    </div>
    <div class="demo-preview-bar">
      <div class="b-container demo-preview-inner">
        <span class="demo-preview-tag">DEMONSTRAÇÃO NÃO OFICIAL</span>
        <span class="demo-preview-note">Proposta visual personalizada · ${escapeHtml(c.brandName)}</span>
      </div>
    </div>
  </footer>

  <div class="b-mobile-sticky" id="mobile-sticky-bar" hidden>
    <div class="b-mobile-sticky-info">
      <span class="b-mobile-sticky-kicker">Agendamento direto</span>
      <strong id="b-mobile-sticky-service">Atendimento Geral</strong>
    </div>
    <a href="${escapeHtml(waHref)}"${waTarget} class="b-mobile-sticky-btn" data-wa-link>
      ${c.demoMode ? "Serviços" : "WhatsApp ↗"}
    </a>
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

  const approvedLogos = (dossier?.photos || []).filter(
    (p) => p.category === "logo" && p.approved === true && (p.rawFile || p.localPath)
  );
  const activeApprovedLogo = approvedLogos.length > 0 ? approvedLogos[approvedLogos.length - 1] : null;

  let effectiveLead = lead;
  if (activeApprovedLogo) {
    const absLogoPath = path.resolve(demoDir, activeApprovedLogo.rawFile || activeApprovedLogo.localPath);
    if (fs.existsSync(absLogoPath)) {
      // Approved dossier logo always takes precedence over any legacy logoUrl/logo_url/brand_accent
      effectiveLead = { ...lead, logoPath: absLogoPath, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.rawFile || dossier?.logo?.localPath) {
    const absDossierLogo = path.resolve(demoDir, dossier.logo.rawFile || dossier.logo.localPath);
    if (fs.existsSync(absDossierLogo)) {
      effectiveLead = { ...lead, logoPath: absDossierLogo, logoUrl: "", logo_url: "" };
    }
  } else if (dossier?.logo?.sourceUrl && !lead?.logoUrl && !lead?.logo_url && !lead?.logoPath && !lead?.logo_path) {
    if (/^https?:\/\//i.test(dossier.logo.sourceUrl)) {
      effectiveLead = { ...lead, logoUrl: dossier.logo.sourceUrl };
    } else if (fs.existsSync(dossier.logo.sourceUrl)) {
      effectiveLead = { ...lead, logoPath: dossier.logo.sourceUrl };
    }
  }

  const logoResult = await resolveBarbeariaLogoPalette({
    lead: effectiveLead,
    workspaceRoot,
    demoAssetsDir: assetsDir,
    fetchFn,
    allowPrivateRemoteInTest: Boolean(lead?._allowPrivateLogoInTest),
  });

  const logoVariants = logoResult.logoBuffer
    ? await generateLogoVariants({ logoBuffer: logoResult.logoBuffer, outDir: assetsDir })
    : null;

  const approvedSlots = dossier
    ? await prepareApprovedV3Assets({ dossier, demoDir })
    : null;

  const demoMode = Boolean(lead?.demo_mode);
  const palette = logoResult.palette;
  const workerName = sanitizeWorkerName(demoFolderName);
  const artDirection = selectBarbeariaArtDirection({
    lead,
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
  if (confirmedIgServices.length > 0 && !(Array.isArray(lead?.services) && lead.services.length > 0)) {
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
  const siteSources = listLeadSiteSources(db, lead.id);
  const editableRecord = getLeadSiteContent(db, lead.id);
  const editableContent = editableRecord?.content || null;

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
}) {
  const demoFolderName = resolveDemoFolderName(lead, "demo-", workspaceRoot);
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const dossier = fs.existsSync(demoDir) ? loadIntelDossier(demoDir) : null;
  const siteSources = listLeadSiteSources(db, lead.id);
  const savedRecord = getLeadSiteContent(db, lead.id);
  const editableContent = overrideEditable !== null ? overrideEditable : (savedRecord?.content || null);

  const effectiveLead = overrideArtDirection ? { ...lead, art_direction: overrideArtDirection } : lead;
  const palette = {
    name: "Prévia",
    accent: lead?.brand_accent || "#C8A46B",
    surfaceDark: "#16171A",
    onAccent: "#141518",
    source: "preview",
  };
  const artDirection = selectBarbeariaArtDirection({ lead: effectiveLead, palette, dossier });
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
  const previewHtml = rawHtml
    .replace('<link rel="stylesheet" href="./brand-theme.css">', `<style>${buildBrandThemeCss(palette)}</style>`)
    .replace('<link rel="stylesheet" href="./styles.css">', `<style>${inlineCss}</style>`)
    .replace(/<script src="\.\/(?:demo-config|script)\.js"><\/script>/g, "");

  return {
    ok: true,
    html: previewHtml,
    artDirection,
    completeness,
    config,
  };
}

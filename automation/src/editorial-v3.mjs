import { computeSourceDivergences, validateAppBarberUrl } from "./appbarber.mjs";

const GENERIC_CAPTIONS = new Set(["image", "img", "photo", "foto", "clipboard", "screenshot", "captura", "sem titulo"]);

const CATEGORY_LABELS = {
  cortes: "Cortes",
  fade: "Degradê / Fade",
  barba: "Barba & Navalha",
  barbas: "Barba & Navalha",
  classico: "Corte Clássico",
  acabamento: "Acabamento",
  transformacoes: "Transformações",
  ambiente: "Ambiente",
  experiencia: "Estrutura",
  equipe: "Equipe",
  produtos: "Produtos",
  outros: "Registro da unidade",
};

export function sanitizeGalleryTagLabel(category = "") {
  const key = String(category || "").trim().toLowerCase();
  return CATEGORY_LABELS[key] || "Registro da unidade";
}

export function sanitizeEditorialAlt(caption = "", category = "", brandName = "Barbearia") {
  const clean = String(caption || "").trim();
  const lower = clean.toLowerCase().replace(/\.[a-z0-9]+$/i, "");
  if (clean && clean.length >= 4 && !GENERIC_CAPTIONS.has(lower) && !/^clipboard[-_]/i.test(lower)) {
    return clean;
  }
  const catLabel = sanitizeGalleryTagLabel(category);
  return `${catLabel} · ${brandName}`;
}

export const LOCKABLE_FIELDS = [
  "identity",
  "services",
  "team",
  "products",
  "gallery",
  "location",
  "about",
  "booking",
  "artDirection",
  "palette",
  "seo",
];

export function normalizeCustomDomainUrl(raw = "") {
  const clean = String(raw ?? "").trim();
  if (!clean) return "";
  try {
    const u = new URL(clean);
    if (u.protocol !== "https:") return "";
    if (!u.hostname || u.hostname.endsWith(".pages.dev") || u.hostname === "pages.dev") return "";
    return u.origin.toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeSeoConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cleanStr = (v, max = 500) => String(v ?? "").trim().slice(0, max);
  const customDomainRaw = cleanStr(src.customDomain, 240);
  const customDomain = normalizeCustomDomainUrl(customDomainRaw) || (customDomainRaw ? customDomainRaw : "");
  const verifiedAtRaw = cleanStr(src.customDomainVerifiedAt, 40);
  const officialPublishedAtRaw = cleanStr(src.officialPublishedAt, 40);

  return {
    title: cleanStr(src.title, 120),
    description: cleanStr(src.description, 320),
    customDomain,
    customDomainVerified: Boolean(src.customDomainVerified),
    customDomainVerifiedAt: verifiedAtRaw || null,
    customDomainVerifiedHash: cleanStr(src.customDomainVerifiedHash, 128) || null,
    canonicalUrl: cleanStr(src.canonicalUrl, 320),
    ogImage: cleanStr(src.ogImage, 400),
    indexMode: src.indexMode === "index" ? "index" : "noindex",
    officialSiteConfirmed: Boolean(src.officialSiteConfirmed),
    officialPublishedAt: officialPublishedAtRaw || null,
    googleSiteVerification: cleanStr(src.googleSiteVerification, 120),
    priceRange: cleanStr(src.priceRange, 16),
    openingHours: cleanStr(src.openingHours, 220),
  };
}

const CLOSED_CLIENT_VALUES = new Set(["fechado", "cliente", "venda_concluida"]);

/** True when the lead was marked as paying client / closed deal (demo restrictions end). */
export function isClosedClientLead(lead = {}) {
  const vals = [lead?.closed_outcome, lead?.stage, lead?.status, lead?.estagio];
  return vals.some((v) => CLOSED_CLIENT_VALUES.has(String(v || "").trim().toLowerCase()));
}

export function resolveVerifiedIndexability({ seo = {}, lead = {} } = {}) {
  const norm = normalizeSeoConfig(seo);
  const hasValidPublishedAt = Boolean(
    norm.officialPublishedAt && !Number.isNaN(Date.parse(norm.officialPublishedAt))
  );
  const hasOfficialLeadPublication = Boolean(
    lead?.demo_status === "publicada" &&
      (/^https:\/\//i.test(String(lead?.demo_url || "")) || lead?.closed_outcome === "fechado")
  );
  const hasPublicationEvidence = hasValidPublishedAt || hasOfficialLeadPublication;
  const isOfficialIndexable =
    isClosedClientLead(lead) ||
    (norm.indexMode === "index" && norm.officialSiteConfirmed === true && hasPublicationEvidence);

  return {
    isOfficialIndexable,
    effectiveIndexMode: isOfficialIndexable ? "index" : "noindex",
    robotsContent: isOfficialIndexable ? "index, follow" : "noindex, nofollow",
    hasPublicationEvidence,
  };
}

export function invalidateCustomDomainVerificationIfChanged(
  prevSeoRaw = {},
  nextSeoRaw = {},
  { projectSlugChanged = false, officialPublicationChanged = false } = {}
) {
  const prev = normalizeSeoConfig(prevSeoRaw);
  const next = normalizeSeoConfig(nextSeoRaw);
  const domainChanged =
    normalizeCustomDomainUrl(prev.customDomain) !== normalizeCustomDomainUrl(next.customDomain) ||
    prev.customDomain !== next.customDomain;
  const canonicalChanged = prev.canonicalUrl !== next.canonicalUrl;

  if (!next.customDomain || domainChanged || canonicalChanged || projectSlugChanged || officialPublicationChanged) {
    return {
      ...next,
      customDomainVerified: false,
      customDomainVerifiedAt: null,
      customDomainVerifiedHash: null,
    };
  }
  return next;
}

export function normalizeLockedFields(raw) {
  const out = {};
  for (const key of LOCKABLE_FIELDS) out[key] = false;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const k = String(item || "").trim();
      if (LOCKABLE_FIELDS.includes(k)) out[k] = true;
    }
  } else if (raw && typeof raw === "object") {
    for (const key of LOCKABLE_FIELDS) {
      if (raw[key] === true) out[key] = true;
    }
  }
  return out;
}

export function normalizeEditableContent(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cleanStr = (v, max = 500) => String(v ?? "").trim().slice(0, max);

  const heroPosRaw = cleanStr(src.identity?.heroObjectPosition, 20).toLowerCase();
  const identity = {
    brandName: cleanStr(src.identity?.brandName, 120),
    slogan: cleanStr(src.identity?.slogan, 140),
    heroTitle: cleanStr(src.identity?.heroTitle, 140),
    heroSubtitle: cleanStr(src.identity?.heroSubtitle, 320),
    heroObjectPosition: ["top", "center", "bottom"].includes(heroPosRaw) ? heroPosRaw : "center",
    primaryCtaText: cleanStr(src.identity?.primaryCtaText, 60),
    secondaryCtaText: cleanStr(src.identity?.secondaryCtaText, 60),
  };

  const gallery = Array.isArray(src.gallery)
    ? src.gallery
        .filter((g) => g && typeof g === "object" && (g.id || g.src))
        .map((g, idx) => ({
          id: cleanStr(g.id || `gal-${idx + 1}`, 80),
          src: cleanStr(g.src, 300),
          title: cleanStr(g.title, 120),
          caption: cleanStr(g.caption, 180),
          category: cleanStr(g.category || "cortes", 40).toLowerCase(),
          order: Number.isFinite(Number(g.order)) ? Number(g.order) : idx,
          hidden: Boolean(g.hidden),
        }))
        .sort((a, b) => a.order - b.order)
    : [];

  const structure = Array.isArray(src.structure)
    ? src.structure
        .filter((g) => g && typeof g === "object" && (g.id || g.src))
        .map((g, idx) => ({
          id: cleanStr(g.id || `str-${idx + 1}`, 80),
          src: cleanStr(g.src, 300),
          title: cleanStr(g.title, 120),
          caption: cleanStr(g.caption, 180),
          order: Number.isFinite(Number(g.order)) ? Number(g.order) : idx,
          hidden: Boolean(g.hidden),
        }))
        .sort((a, b) => a.order - b.order)
    : [];

  const DEFAULT_BARBER_NAMES = new Set([
    "corte masculino",
    "barba / barboterapia",
    "corte + barba",
    "acabamento (pezinho)",
    "sobrancelha",
  ]);
  const inferredNiche = cleanStr(src.niche || src.categoria || src.templateId || "", 40).toLowerCase();
  const isExplicitNonBarber =
    Boolean(inferredNiche) &&
    /(food|comida|delivery|hamburguer|pizzaria|sushi|auto|automotivo|oficina|beauty|estetica-feminina|clinica)/.test(inferredNiche);

  const services = Array.isArray(src.services)
    ? src.services
        .filter((s) => {
          if (!s || typeof s !== "object" || !cleanStr(s.name, 120)) return false;
          // Nunca vazar serviços default de barbearia em leads de outros nichos
          if (isExplicitNonBarber && DEFAULT_BARBER_NAMES.has(cleanStr(s.name, 120).toLowerCase())) {
            return false;
          }
          return true;
        })
        .map((s, idx) => {
          const numPrice = Number(String(s.price ?? "").replace(",", "."));
          const numDur = Number(s.duration ?? 0);
          const rawCat = cleanStr(s.category || (isExplicitNonBarber ? "geral" : "cabelo"), 40).toLowerCase();
          return {
            id: cleanStr(s.id || `svc-${idx + 1}`, 80),
            name: cleanStr(s.name, 120),
            description: cleanStr(s.description, 260),
            category: isExplicitNonBarber && rawCat === "cabelo" ? "geral" : rawCat,
            categoryLabel: cleanStr(s.categoryLabel, 60),
            price: Number.isFinite(numPrice) && numPrice > 0 ? numPrice : 0,
            priceText: cleanStr(s.priceText, 40),
            duration: Number.isFinite(numDur) && numDur > 0 ? Math.round(numDur) : 0,
            imageUrl: cleanStr(s.imageUrl || s.image || "", 500),
            bookingUrl: cleanStr(s.bookingUrl, 300),
            featured: Boolean(s.featured),
            hidden: Boolean(s.hidden),
            order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx,
            source: cleanStr(s.source || "manual", 30),
            confirmed: s.confirmed !== false,
          };
        })
        .sort((a, b) => a.order - b.order)
        .slice(0, isExplicitNonBarber ? 500 : 120)
    : [];

  const categories = Array.isArray(src.categories)
    ? [...new Set(src.categories.map((c) => cleanStr(typeof c === "string" ? c : c?.label || c?.name || "", 60)).filter(Boolean))].slice(0, 60)
    : [];

  const team = Array.isArray(src.team)
    ? src.team
        .filter((t) => t && typeof t === "object" && (cleanStr(t.name, 100) || cleanStr(t.photoSrc, 300) || cleanStr(t.imageUrl, 300)))
        .map((t, idx) => ({
          id: cleanStr(t.id || `pro-${idx + 1}`, 80),
          name: cleanStr(t.name, 100),
          role: cleanStr(t.role || "Profissional da equipe", 80),
          bio: cleanStr(t.bio, 240),
          photoSrc: cleanStr(t.photoSrc, 300),
          imageUrl: cleanStr(t.imageUrl, 300),
          hidden: Boolean(t.hidden),
          order: Number.isFinite(Number(t.order)) ? Number(t.order) : idx,
          source: cleanStr(t.source || "manual", 30),
        }))
        .sort((a, b) => a.order - b.order)
    : [];

  const products = Array.isArray(src.products)
    ? src.products
        .filter((p) => p && typeof p === "object" && (cleanStr(p.name, 120) || cleanStr(p.photoSrc, 300) || cleanStr(p.imageUrl, 300)))
        .map((p, idx) => {
          const numPrice = Number(String(p.price ?? "").replace(",", "."));
          return {
            id: cleanStr(p.id || `prod-${idx + 1}`, 80),
            name: cleanStr(p.name, 120),
            description: cleanStr(p.description, 240),
            category: cleanStr(p.category || "Cuidados", 60),
            price: Number.isFinite(numPrice) && numPrice > 0 ? numPrice : 0,
            photoSrc: cleanStr(p.photoSrc, 300),
            imageUrl: cleanStr(p.imageUrl, 300),
            hidden: Boolean(p.hidden),
            order: Number.isFinite(Number(p.order)) ? Number(p.order) : idx,
            source: cleanStr(p.source || "manual", 30),
          };
        })
        .sort((a, b) => a.order - b.order)
    : [];

  const about = {
    title: cleanStr(src.about?.title, 120),
    description: cleanStr(src.about?.description, 600),
    foundedYear: cleanStr(src.about?.foundedYear, 10),
    highlights: Array.isArray(src.about?.highlights)
      ? src.about.highlights.map((h) => cleanStr(h, 80)).filter(Boolean).slice(0, 6)
      : [],
  };

  const location = {
    address: cleanStr(src.location?.address, 240),
    phone: cleanStr(src.location?.phone, 40),
    whatsapp: cleanStr(src.location?.whatsapp, 40),
    instagram: cleanStr(src.location?.instagram, 120),
    hoursSummary: cleanStr(src.location?.hoursSummary, 220),
    mapsUrl: cleanStr(src.location?.mapsUrl, 320),
  };

  const booking = {
    appbarberUrl: cleanStr(src.booking?.appbarberUrl, 320),
    whatsappText: cleanStr(src.booking?.whatsappText, 240),
    ctaLabel: cleanStr(src.booking?.ctaLabel, 60),
  };

  const reviews = Array.isArray(src.reviews)
    ? src.reviews
        .filter((r) => r && typeof r === "object" && cleanStr(r.text, 400))
        .map((r, idx) => ({
          id: cleanStr(r.id || `rev-${idx + 1}`, 80),
          author: cleanStr(r.author || "Cliente verificado", 80),
          text: cleanStr(r.text, 400),
          rating: Math.max(1, Math.min(5, Number(r.rating || 5))),
          source: cleanStr(r.source || "Google", 40),
          hidden: Boolean(r.hidden),
        }))
    : [];

  const appearance = {
    artDirection: cleanStr(src.appearance?.artDirection, 40),
    brandAccent: /^#[0-9a-f]{6}$/i.test(cleanStr(src.appearance?.brandAccent, 20))
      ? cleanStr(src.appearance?.brandAccent, 20).toUpperCase()
      : "",
    paletteMode: cleanStr(src.appearance?.paletteMode, 20),
  };

  const hiddenAssets = Array.isArray(src.hiddenAssets)
    ? [...new Set(src.hiddenAssets.map((x) => cleanStr(x, 300)).filter(Boolean))].slice(0, 120)
    : [];
  const rejectedAssets = Array.isArray(src.rejectedAssets)
    ? [...new Set(src.rejectedAssets.map((x) => cleanStr(x, 300)).filter(Boolean))].slice(0, 120)
    : [];

  const lockedFields = normalizeLockedFields(src.lockedFields);
  const seo = normalizeSeoConfig(src.seo || {});
  const templateId = cleanStr(src.templateId || "", 40);
  const logoUrl = cleanStr(src.logoUrl || "", 500);
  const orderUrl = cleanStr(src.orderUrl || "", 500);
  const heroImageUrl = cleanStr(src.heroImageUrl || "", 500);
  const subTheme = cleanStr(src.subTheme || "", 40);
  const inlineEdits = {};
  if (src.inlineEdits && typeof src.inlineEdits === "object" && !Array.isArray(src.inlineEdits)) {
    for (const [sel, val] of Object.entries(src.inlineEdits).slice(0, 120)) {
      const k = cleanStr(sel, 240);
      if (k && typeof val === "string") {
        const cleaned = cleanStr(val, 4000).replace(/<script[\s\S]*?<\/script>/gi, "");
        if (cleaned) inlineEdits[k] = cleaned;
      }
    }
  }
  const inlineStyles = {};
  if (src.inlineStyles && typeof src.inlineStyles === "object" && !Array.isArray(src.inlineStyles)) {
    for (const [sel, st] of Object.entries(src.inlineStyles).slice(0, 120)) {
      const k = cleanStr(sel, 240);
      if (!k || !st || typeof st !== "object") continue;
      const cleanSt = {};
      if (st.color && /^#[0-9a-f]{3,8}$|^rgb/i.test(String(st.color).trim())) cleanSt.color = cleanStr(st.color, 40);
      if (st.fontSize && /^\d{1,3}(?:\.\d+)?px$/i.test(String(st.fontSize).trim())) cleanSt.fontSize = cleanStr(st.fontSize, 16);
      if (st.fontWeight && /^(?:\d{3}|normal|bold)$/i.test(String(st.fontWeight).trim())) cleanSt.fontWeight = cleanStr(st.fontWeight, 12);
      if (st.fontFamily) cleanSt.fontFamily = cleanStr(st.fontFamily, 80);
      if (Object.keys(cleanSt).length > 0) inlineStyles[k] = cleanSt;
    }
  }

  return {
    ...(templateId ? { templateId } : {}),
    ...(logoUrl ? { logoUrl } : {}),
    ...(orderUrl ? { orderUrl } : {}),
    ...(heroImageUrl ? { heroImageUrl } : {}),
    ...(subTheme ? { subTheme } : {}),
    ...(categories.length > 0 ? { categories } : {}),
    ...(Object.keys(inlineEdits).length > 0 ? { inlineEdits } : {}),
    ...(Object.keys(inlineStyles).length > 0 ? { inlineStyles } : {}),
    identity,
    gallery,
    structure,
    services,
    team,
    products,
    about,
    location,
    booking,
    reviews,
    appearance,
    seo,
    hiddenAssets,
    rejectedAssets,
    lockedFields,
  };
}

function stableJson(val) {
  return JSON.stringify(val ?? null);
}

function hasNonEmptyBlock(block) {
  if (!block) return false;
  if (Array.isArray(block)) return block.length > 0;
  if (typeof block === "object") {
    return Object.values(block).some((v) => (Array.isArray(v) ? v.length > 0 : Boolean(String(v ?? "").trim())));
  }
  return Boolean(String(block).trim());
}

/**
 * Compares previous and next editable content and marks any modified block as locked,
 * preserving existing lockedFields unless explicitly listed in unlockFields.
 */
export function detectModifiedLockedFields(prevRaw = {}, nextRaw = {}, { unlockFields = [], explicitLocks = null } = {}) {
  const prev = normalizeEditableContent(prevRaw || {});
  const next = normalizeEditableContent(nextRaw || {});
  const merged = normalizeLockedFields(prev.lockedFields);

  for (const key of LOCKABLE_FIELDS) {
    if (next.lockedFields[key] === true) merged[key] = true;
  }

  const dataBlocks = ["identity", "services", "team", "products", "gallery", "location", "about", "booking", "seo"];
  for (const key of dataBlocks) {
    if (stableJson(prev[key]) !== stableJson(next[key]) && hasNonEmptyBlock(next[key])) {
      merged[key] = true;
    }
  }

  if (prev.appearance.artDirection !== next.appearance.artDirection && next.appearance.artDirection) {
    merged.artDirection = true;
  }
  if (prev.appearance.brandAccent !== next.appearance.brandAccent && next.appearance.brandAccent) {
    merged.palette = true;
  }

  if (explicitLocks && typeof explicitLocks === "object") {
    for (const key of LOCKABLE_FIELDS) {
      if (typeof explicitLocks[key] === "boolean") merged[key] = explicitLocks[key];
    }
  }

  if (Array.isArray(unlockFields)) {
    for (const k of unlockFields) {
      if (LOCKABLE_FIELDS.includes(k)) merged[k] = false;
    }
  }

  return merged;
}

/**
 * Merges incoming automatic updates into existing editable content without ever
 * overwriting blocks protected by `lockedFields`.
 */
export function mergeWithLockedFields(existingRaw = {}, incomingAutoRaw = {}) {
  const existing = normalizeEditableContent(existingRaw || {});
  const incoming = normalizeEditableContent(incomingAutoRaw || {});
  const locks = normalizeLockedFields(existing.lockedFields);

  const result = { ...existing, lockedFields: locks };
  const dataBlocks = ["identity", "services", "team", "products", "gallery", "location", "about", "booking", "seo"];
  for (const key of dataBlocks) {
    if (!locks[key] && hasNonEmptyBlock(incoming[key])) {
      result[key] = incoming[key];
    }
  }
  if (!locks.artDirection && incoming.appearance.artDirection) {
    result.appearance = { ...result.appearance, artDirection: incoming.appearance.artDirection };
  }
  if (!locks.palette && incoming.appearance.brandAccent) {
    result.appearance = {
      ...result.appearance,
      brandAccent: incoming.appearance.brandAccent,
      paletteMode: incoming.appearance.paletteMode || result.appearance.paletteMode,
    };
  }
  return result;
}

/**
 * Validates Layer 2 editable payload before saving to SQLite.
 */
export function validateEditableContentPayload(raw = {}, { allowPrivateRemoteInTest = false } = {}) {
  const normalized = normalizeEditableContent(raw);
  const errors = [];

  if (normalized.booking.appbarberUrl) {
    const abCheck = validateAppBarberUrl(normalized.booking.appbarberUrl, { allowPrivateRemoteInTest });
    if (!abCheck.ok) {
      errors.push({ field: "booking.appbarberUrl", message: abCheck.message });
    } else {
      normalized.booking.appbarberUrl = abCheck.url;
    }
  }

  for (const svc of normalized.services) {
    if (svc.bookingUrl) {
      try {
        const u = new URL(svc.bookingUrl);
        if (!["http:", "https:"].includes(u.protocol)) {
          errors.push({ field: `services.${svc.id}.bookingUrl`, message: `URL inválida no serviço "${svc.name}".` });
        }
      } catch {
        errors.push({ field: `services.${svc.id}.bookingUrl`, message: `URL inválida no serviço "${svc.name}".` });
      }
    }
  }

  if (normalized.seo?.customDomain) {
    const validCustom = normalizeCustomDomainUrl(normalized.seo.customDomain);
    if (!validCustom) {
      errors.push({
        field: "seo.customDomain",
        message: "Domínio próprio inválido: use URL https:// completa e não informe subdomínio .pages.dev.",
      });
    } else {
      normalized.seo.customDomain = validCustom;
    }
  }

  if (normalized.seo?.ogImage) {
    try {
      const u = new URL(normalized.seo.ogImage);
      if (!["http:", "https:"].includes(u.protocol)) {
        errors.push({ field: "seo.ogImage", message: "og:image deve usar protocolo http:// ou https://." });
      }
    } catch {
      if (!normalized.seo.ogImage.startsWith("./") && !normalized.seo.ogImage.startsWith("/")) {
        errors.push({ field: "seo.ogImage", message: "og:image inválido." });
      }
    }
  }

  return { ok: errors.length === 0, errors, content: normalized };
}

/**
 * Builds the unified 10-module editorial diagnostic & resolved data for Barbearia V3.
 * Preserves Layer 2 (manual/approved) over Layer 1 (AppBarber/Instagram/lead) without inventing data.
 */
export function buildEditorialCompletenessDiagnostic({
  lead = {},
  dossier = null,
  sources = {},
  editableContent = null,
  resolved = {},
} = {}) {
  const abSource = sources?.appbarber || null;
  const divergences = computeSourceDivergences({ appbarberSource: abSource, editableContent });

  const hasConfirmedPrices = (resolved.services || []).some((s) => Number(s.price || 0) > 0);
  const hasRealPhotos = Boolean(resolved.images?.hasRealPhotos);
  const realGalleryCount = (resolved.gallery || []).filter((g) => !g.isIllustrative).length;
  const teamCount = (resolved.team || []).length;
  const productsCount = (resolved.products || []).length;
  const reviewsCount = Number(resolved.reviewsCount || 0) + (resolved.testimonials || []).length;
  const hasHours = Boolean(resolved.hoursSummary);
  const hasAddress = Boolean(resolved.address);
  const hasAppBarber = Boolean(resolved.externalBookingUrl);
  const hasWhatsApp = Boolean(resolved.whatsappDigits);

  const modules = [
    {
      key: "header",
      label: "Header e navegação",
      status: resolved.logoVariants ? "confirmed" : "pending",
      count: 1,
      source: resolved.logoVariants ? "logo_approved" : "fallback_monogram",
      reason: resolved.logoVariants ? "Logomarca oficial aplicada com links dinâmicos." : "Usando monograma editorial até aprovação da logomarca.",
    },
    {
      key: "hero",
      label: "Hero / apresentação",
      status: hasRealPhotos || editableContent?.identity?.heroTitle ? "confirmed" : "pending",
      count: 1,
      source: editableContent?.identity?.heroTitle ? "manual" : hasRealPhotos ? "real_photo" : "lead_default",
      reason: hasRealPhotos ? "Hero com fotografia real aprovada." : "Sem fotografia real de hero aprovada.",
    },
    {
      key: "gallery",
      label: "Cortes e galeria",
      status: realGalleryCount > 0 ? "confirmed" : (resolved.gallery || []).length > 0 ? "pending" : "omitted",
      count: (resolved.gallery || []).length,
      source: realGalleryCount > 0 ? "real_approved" : "illustrative_catalog",
      reason: realGalleryCount > 0 ? `${realGalleryCount} foto(s) real(is) aprovada(s) exibida(s).` : "Exibindo referência ilustrativa até aprovação de fotos reais.",
    },
    {
      key: "services",
      label: "Serviços e preços",
      status: hasConfirmedPrices ? "confirmed" : (resolved.services || []).length > 0 ? "pending" : "omitted",
      count: (resolved.services || []).length,
      source: editableContent?.services?.length > 0 ? "manual" : hasConfirmedPrices ? "confirmed_source" : "default_catalog",
      reason: hasConfirmedPrices
        ? `${resolved.services.length} serviço(s) com valores confirmados.`
        : `${(resolved.services || []).length} serviço(s) listados sem preço numérico confirmado.`,
    },
    {
      key: "team",
      label: "Profissionais e equipe",
      status: teamCount > 0 ? "confirmed" : "omitted",
      count: teamCount,
      source: editableContent?.team?.length > 0 ? "manual" : teamCount > 0 ? "real_approved" : "none",
      reason: teamCount > 0 ? `${teamCount} profissional(is) real(is) exibido(s).` : "Omitido: nenhum profissional real identificado/aprovado.",
    },
    {
      key: "products",
      label: "Produtos comercializados",
      status: productsCount > 0 ? "confirmed" : "omitted",
      count: productsCount,
      source: editableContent?.products?.length > 0 ? "manual" : productsCount > 0 ? "real_approved" : "none",
      reason: productsCount > 0 ? `${productsCount} produto(s) real(is) exibido(s).` : "Omitido: nenhum produto real aprovado.",
    },
    {
      key: "about",
      label: "Sobre e estrutura",
      status: resolved.images?.experience && !resolved.images?.experienceIsIllustrative ? "confirmed" : "pending",
      count: 1,
      source: editableContent?.about?.description ? "manual" : resolved.images?.experience && !resolved.images?.experienceIsIllustrative ? "real_approved" : "lead_default",
      reason: editableContent?.about?.description ? "Texto institucional personalizado aprovado." : "Usando descrição objetiva baseada nos dados do estabelecimento.",
    },
    {
      key: "reviews",
      label: "Avaliações e prova social",
      status: reviewsCount > 0 || resolved.rating ? "confirmed" : "omitted",
      count: reviewsCount || (resolved.rating ? 1 : 0),
      source: (resolved.testimonials || []).length > 0 ? "verified_testimonials" : resolved.rating ? "google_rating" : "none",
      reason: resolved.rating ? `Nota ${resolved.rating} ★ (${resolved.reviewsCount || 0} avaliações verificáveis).` : "Omitido: sem avaliações verificáveis.",
    },
    {
      key: "location",
      label: "Localização, horários e contato",
      status: hasAddress && hasWhatsApp && hasHours ? "confirmed" : hasAddress || hasWhatsApp ? "pending" : "missing",
      count: [hasAddress, hasWhatsApp, hasHours].filter(Boolean).length,
      source: editableContent?.location?.address ? "manual" : "lead_db",
      reason: hasHours ? "Endereço, contato e horários confirmados." : "Horários reais pendentes de confirmação.",
    },
    {
      key: "booking",
      label: "Agendamento (AppBarber / WhatsApp)",
      status: hasAppBarber || hasWhatsApp ? "confirmed" : "missing",
      count: (hasAppBarber ? 1 : 0) + (hasWhatsApp ? 1 : 0),
      source: hasAppBarber ? "appbarber" : hasWhatsApp ? "whatsapp" : "none",
      reason: hasAppBarber ? "CTA conectado ao AppBarber oficial com fallback WhatsApp." : hasWhatsApp ? "Agendamento direto pelo WhatsApp confirmado." : "Sem canal de agendamento confirmado.",
    },
  ];

  const confirmedCount = modules.filter((m) => m.status === "confirmed").length;
  const pendingCount = modules.filter((m) => m.status === "pending").length;
  const missingCount = modules.filter((m) => m.status === "missing").length;
  const omittedModules = modules.filter((m) => m.status === "omitted").map((m) => ({ key: m.key, label: m.label, reason: m.reason }));
  const score = Math.round(((confirmedCount + pendingCount * 0.4) / modules.length) * 100);

  return {
    score,
    confirmedCount,
    pendingCount,
    missingCount,
    omittedCount: omittedModules.length,
    omittedModules,
    modules,
    divergences,
    sourcesStatus: {
      instagram: dossier?.profile?.confirmed ? "confirmed" : dossier?.profile?.handle ? "collected" : "not_configured",
      appbarber: abSource?.status || "not_configured",
      hasManualEdits: Boolean(editableContent && Object.keys(editableContent).length > 0),
    },
  };
}

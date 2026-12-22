import {
  normalizeCustomDomainUrl,
  normalizeSeoConfig,
  resolveVerifiedIndexability,
} from "../editorial-v3.mjs";
import { sanitizeWorkerName } from "../builders/shared.mjs";
import { buildSchemaOrgJsonLd } from "./schema-mapper.mjs";
import { buildRobotsTxt, buildSitemapXml } from "./static-seo-files.mjs";

function ensureTrailingSlash(url = "") {
  if (!url) return "";
  return url.endsWith("/") ? url : `${url}/`;
}

function resolvePagesDevBaseUrl({ lead = {}, baseUrl = "", projectName = "" } = {}) {
  const candidates = [baseUrl, lead?.demo_url];
  for (const c of candidates) {
    const raw = String(c || "").trim();
    if (/^https:\/\/[a-z0-9.-]+\.pages\.dev(?:\/.*)?$/i.test(raw)) {
      try {
        return ensureTrailingSlash(new URL(raw).origin);
      } catch {
        // ignore invalid URL
      }
    }
  }
  const rawProject = String(projectName || "").trim();
  const normalizedProject = rawProject.replace(/^demo-demo-/i, "demo-");
  const cleanProject = normalizedProject ||
    (String(lead?.id || "").startsWith("demo-")
      ? sanitizeWorkerName(String(lead.id).slice(5))
      : sanitizeWorkerName(lead?.id || "site"));
  return `https://${cleanProject}.pages.dev/`;
}

function resolveAbsoluteOgImage({ seoOgImage = "", assets = {}, lead = {}, canonicalUrl = "" } = {}) {
  const candidates = [seoOgImage, assets?.location];

  try {
    const parsed = typeof lead?.photo_urls === "string" ? JSON.parse(lead.photo_urls) : lead?.photo_urls;
    if (Array.isArray(parsed)) {
      for (const u of parsed) {
        if (typeof u === "string" && /^https?:\/\//i.test(u)) {
          candidates.push(u);
          break;
        }
      }
    }
  } catch {
    // ignore invalid photo_urls
  }

  candidates.push(assets?.hero);

  // First pass: prefer explicit http(s) URLs
  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    if (!clean || /^data:/i.test(clean) || /\.svg(?:\?|$)/i.test(clean)) continue;
    if (/^https?:\/\//i.test(clean)) return clean;
  }

  // Second pass: resolve relative asset paths against canonicalUrl
  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    if (!clean || /^data:/i.test(clean) || /\.svg(?:\?|$)/i.test(clean)) continue;
    if (canonicalUrl && (clean.startsWith("./") || clean.startsWith("/"))) {
      try {
        return new URL(clean.replace(/^\.\//, ""), canonicalUrl).toString();
      } catch {
        // ignore
      }
    }
  }
  return "";
}

const NICHE_LABEL = { barbearia: "Barbearia", delivery: "Delivery", landing: "Serviços" };

function normalizeCityLabel(city = "") {
  const c = String(city || "").trim().replace(/,\s*[A-Za-z]{2}$/, "");
  return c ? `${c}/SP` : "SP";
}

/** "<Nome> — <nicho> em <Cidade>/SP" (base de todos os alts do site). */
export function buildImageAltBase({ lead = {}, niche = "barbearia" } = {}) {
  const nome = String(lead?.nome || "").trim() || "Estabelecimento";
  const label = (NICHE_LABEL[niche] || "Negócio local").toLowerCase();
  return `${nome} — ${label} em ${normalizeCityLabel(lead?.cidade)}`;
}

/**
 * Semantic alt text for gallery images: "<base>[ — detalhe], foto n".
 */
export function buildSemanticImageAlt({ lead = {}, niche = "barbearia", index = 0, detail = "" } = {}) {
  const base = buildImageAltBase({ lead, niche });
  const extra = String(detail || "").trim();
  return extra ? `${base} — ${extra}, foto ${Number(index) + 1}` : `${base} — foto ${Number(index) + 1} da galeria`;
}

function buildDefaultTitle({ lead = {}, niche = "barbearia", segmentLabel = "", isOfficialIndexable = false, unitLabel = "" } = {}) {
  const nome = String(lead?.nome || "Estabelecimento").trim();
  const city = String(lead?.cidade || "").trim();
  const suffix = isOfficialIndexable ? "" : " (Prévia)";

  const place = normalizeCityLabel(city);
  if (niche === "barbearia") return `${nome} | Barbearia em ${place}${suffix}`;
  if (niche === "delivery") return `${nome} | Delivery e Cardápio em ${place}${suffix}`;
  const seg = segmentLabel || String(lead?.subnicho || "Serviços Locais").trim();
  return `${nome} | ${seg} em ${place}${suffix}`;
}

function buildDefaultDescription({ lead = {}, niche = "barbearia", subtitle = "" } = {}) {
  const nome = String(lead?.nome || "Estabelecimento").trim();
  const endereco = String(lead?.endereco || "").trim();
  const cidade = String(lead?.cidade || "").trim();
  const local = endereco || cidade;

  if (subtitle && String(subtitle).trim().length >= 30) {
    return String(subtitle).trim().slice(0, 320);
  }
  const place = normalizeCityLabel(cidade);
  if (niche === "barbearia") {
    return `${nome}, barbearia em ${place}${endereco ? ` — ${endereco}` : ""}. Corte, barba e agendamento direto pelo WhatsApp.`;
  }
  if (niche === "delivery") {
    return `Peça direto no WhatsApp da ${nome} em ${place}, sem taxas de aplicativo.${endereco ? ` ${endereco}.` : ""}`;
  }
  return `${nome} em ${place}${endereco ? ` — ${endereco}` : ""}. Solicite atendimento e orçamento direto.`;
}

function computeSeoDiagnostics({
  lead = {},
  seo = {},
  title = "",
  description = "",
  ogImage = "",
  indexability = {},
  usingCustomDomain = false,
  validCustomDomain = "",
  hoursData = null,
} = {}) {
  const alerts = [];
  let score = 100;

  if (!indexability.isOfficialIndexable) {
    alerts.push({
      code: "demo_noindex_active",
      level: "info",
      message: "Site em modo demonstração (noindex, nofollow) — protegido contra indexação indevida.",
    });
  }

  if (validCustomDomain && !seo.customDomainVerified) {
    score -= 10;
    alerts.push({
      code: "custom_domain_unverified",
      level: "warn",
      message: "Domínio próprio configurado, mas pendente de verificação real de apontamento; canonical mantido em .pages.dev.",
    });
  } else if (seo.customDomain && !validCustomDomain) {
    score -= 10;
    alerts.push({
      code: "custom_domain_invalid",
      level: "warn",
      message: "Domínio próprio inválido (exige https:// e não pode ser .pages.dev).",
    });
  }

  if (!title || title.length < 15) {
    score -= 10;
    alerts.push({ code: "title_too_short", level: "warn", message: "Título SEO muito curto (< 15 caracteres)." });
  } else if (title.length > 65) {
    score -= 5;
    alerts.push({ code: "title_too_long", level: "info", message: "Título SEO acima de 65 caracteres pode ser truncado no Google." });
  }

  if (!description || description.length < 50) {
    score -= 10;
    alerts.push({ code: "description_too_short", level: "warn", message: "Meta description curta (< 50 caracteres)." });
  }

  if (!ogImage) {
    score -= 15;
    alerts.push({ code: "missing_og_image", level: "warn", message: "Sem imagem social absoluta (og:image) configurada." });
  }

  if (!String(lead?.endereco || "").trim()) {
    score -= 15;
    alerts.push({ code: "missing_address", level: "warn", message: "NAP incompleto: endereço ausente." });
  }
  if (!String(lead?.cidade || "").trim()) {
    score -= 10;
    alerts.push({ code: "missing_city", level: "warn", message: "NAP incompleto: cidade ausente." });
  }
  if (!String(lead?.whatsapp || lead?.whatsapp_digits || "").trim()) {
    score -= 10;
    alerts.push({ code: "missing_whatsapp", level: "warn", message: "NAP incompleto: telefone/WhatsApp ausente." });
  }
  if (!hoursData?.days?.length && !seo.openingHours) {
    score -= 5;
    alerts.push({ code: "missing_hours", level: "info", message: "Horários de funcionamento não confirmados." });
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    alerts,
    nap: {
      hasName: Boolean(String(lead?.nome || "").trim()),
      hasAddress: Boolean(String(lead?.endereco || "").trim()),
      hasCity: Boolean(String(lead?.cidade || "").trim()),
      hasPhone: Boolean(String(lead?.whatsapp || lead?.whatsapp_digits || "").trim()),
      hasHours: Boolean(hoursData?.days?.length || seo.openingHours),
      hasRating: Boolean(Number(lead?.rating) > 0 && Number(lead?.review_count) > 0),
    },
    usingCustomDomain,
  };
}

export function buildSeoBundle({
  lead = {},
  editableContent = null,
  niche = "barbearia",
  baseUrl = "",
  assets = {},
  services = [],
  menu = null,
  segment = "",
  segmentLabel = "",
  serviceAreas = [],
  hoursData = null,
  projectName = "",
  unitLabel = "",
  subtitle = "",
  telephone = "",
} = {}) {
  const seo = normalizeSeoConfig(editableContent?.seo || {});
  const indexability = resolveVerifiedIndexability({ seo, lead });

  const pagesDevUrl = resolvePagesDevBaseUrl({ lead, baseUrl, projectName });
  const validCustomDomain = normalizeCustomDomainUrl(seo.customDomain);
  const usingCustomDomain = Boolean(validCustomDomain && seo.customDomainVerified === true);
  const canonicalUrl = usingCustomDomain ? ensureTrailingSlash(validCustomDomain) : pagesDevUrl;

  const title = seo.title || buildDefaultTitle({
    lead,
    niche,
    segmentLabel,
    isOfficialIndexable: indexability.isOfficialIndexable,
    unitLabel,
  });
  const description = seo.description || buildDefaultDescription({ lead, niche, subtitle });
  const ogImage = resolveAbsoluteOgImage({
    seoOgImage: seo.ogImage,
    assets,
    lead,
    canonicalUrl,
  });

  const ldJson = buildSchemaOrgJsonLd({
    lead,
    seo,
    niche,
    segment,
    canonicalUrl,
    ogImageUrl: ogImage,
    description,
    telephone: telephone || lead?.whatsapp || "",
    services,
    menu,
    serviceAreas,
    hoursData,
  });

  const robotsTxt = buildRobotsTxt({
    isOfficialIndexable: indexability.isOfficialIndexable,
    canonicalUrl,
  });
  const sitemapXml = buildSitemapXml({
    isOfficialIndexable: indexability.isOfficialIndexable,
    canonicalUrl,
  });

  const diagnostics = computeSeoDiagnostics({
    lead,
    seo,
    title,
    description,
    ogImage,
    indexability,
    usingCustomDomain,
    validCustomDomain,
    hoursData,
  });

  return {
    leadId: String(lead?.id || "").trim(),
    niche,
    imageAltBase: buildImageAltBase({ lead, niche }),
    title,
    description,
    robots: indexability.robotsContent,
    isOfficialIndexable: indexability.isOfficialIndexable,
    effectiveIndexMode: indexability.effectiveIndexMode,
    hasPublicationEvidence: indexability.hasPublicationEvidence,
    canonicalUrl,
    pagesDevUrl,
    customDomain: validCustomDomain,
    customDomainVerified: usingCustomDomain,
    og: {
      title,
      description,
      url: canonicalUrl,
      type: "website",
      locale: "pt_BR",
      image: ogImage,
    },
    twitter: {
      card: ogImage ? "summary_large_image" : "summary",
      title,
      description,
      image: ogImage,
    },
    googleSiteVerification: seo.googleSiteVerification || "",
    ldJson,
    robotsTxt,
    sitemapXml,
    score: diagnostics.score,
    alerts: diagnostics.alerts,
    nap: diagnostics.nap,
  };
}

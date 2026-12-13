import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareLeadVisualAssets } from "../brand-assets.mjs";
import { addAuditLog, updateLeadState } from "../db.mjs";
import { buildPersonalizedProposal } from "../negotiator.mjs";
import {
  buildBrandThemeCss,
  escapeHtml,
  generateMonogramSvg,
  resolveDemoFolderName,
  sanitizeWorkerName,
  serializeJsonLd,
  writeCommonDemoInfraFiles,
} from "./shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_EDITORIAL_BARBER_DIR = path.resolve(__dirname, "..", "..", "assets", "barber-editorial");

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

export function selectBarbeariaArtDirection(lead) {
  const nome = String(lead?.nome || "").toLowerCase();
  if (/clássic|classic|imperador|imperial|rei|nobre|senhor|barão|tradicional|vintage/i.test(nome)) {
    return {
      key: "classic",
      fontPreset: "classic",
      label: "Clássica Imperial",
    };
  }
  if (/club|fade|urbana|studio|navalha|voltz|street|black/i.test(nome)) {
    return {
      key: "editorial",
      fontPreset: "editorial",
      label: "Editorial Urbana",
    };
  }
  return {
    key: "modern",
    fontPreset: "modern",
    label: "Contemporânea Limpa",
  };
}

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

function copyEditorialCatalogAssets(assetsDir) {
  const copied = [];
  if (!fs.existsSync(REPO_EDITORIAL_BARBER_DIR)) return copied;
  for (const item of EDITORIAL_CATALOG) {
    const src = path.join(REPO_EDITORIAL_BARBER_DIR, item.file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(assetsDir, item.file));
      copied.push({
        ...item,
        src: `./assets/${item.file}`,
        isIllustrative: true,
      });
    }
  }
  const poleSrc = path.join(REPO_EDITORIAL_BARBER_DIR, "pexels-7922651.jpg");
  if (fs.existsSync(poleSrc)) {
    fs.copyFileSync(poleSrc, path.join(assetsDir, "pexels-7922651.jpg"));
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
}) {
  const brandName = String(lead?.nome || "Barbearia").trim();
  const brandShortName = String(lead?.brand_short_name || deriveShortBrandName(brandName)).trim();
  const unitLabel = String(
    lead?.unit_label ?? ([lead?.bairro, lead?.cidade].filter(Boolean).join(", ") || "")
  ).trim();
  const art = selectBarbeariaArtDirection(lead);
  const fontPreset = String(lead?.font_preset || art.fontPreset).trim();

  const digits = demoMode ? "" : String(lead?.whatsapp_digits || "").replace(/\D/g, "");
  const whatsappDisplay = String(lead?.whatsapp || (digits ? digits : "")).trim();
  const address = String(lead?.endereco || "").trim();
  const mapsUrl = address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
    : "";

  const ratingNum = Number(lead?.rating);
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null;
  const reviewsNum = Number(lead?.reviews_count);
  const reviewsCount = Number.isFinite(reviewsNum) && reviewsNum > 0 ? Math.trunc(reviewsNum) : null;

  const instagramHandle = String(lead?.instagram || "").trim();
  const externalBookingUrl = String(lead?.external_booking_url || lead?.appbarber_url || "").trim();

  let hoursSummary = "";
  if (hoursData && Array.isArray(hoursData.days) && hoursData.days.length > 0) {
    const firstOpen = hoursData.days.find((d) => !d.closed && d.open && d.close);
    hoursSummary = firstOpen
      ? `Atendimento confirmado (${firstOpen.open} às ${firstOpen.close})`
      : "Horários confirmados";
  } else if (lead?.hours_summary) {
    hoursSummary = String(lead.hours_summary).trim();
  }

  const normalizedServices = (Array.isArray(services) ? services : []).map((svc, idx) => {
    const cat = normalizeServiceCategory(svc.category);
    return {
      id: svc.id || `svc-${idx + 1}`,
      name: String(svc.name || "Serviço").trim(),
      category: cat,
      categoryLabel: String(svc.categoryLabel || "Atendimento").trim(),
      description: String(svc.description || "Atendimento personalizado na unidade.").trim(),
      price: Number(svc?.price || 0),
      priceLabel: formatPriceLabel(svc),
      durationLabel: svc.confirmedDuration && svc.duration ? `${svc.duration} min` : "Atendimento sob horário",
      featured: Boolean(svc.featured),
    };
  });

  const hasEditorialHero = editorialGallery.length > 0;
  const heroImage = hasEditorialHero
    ? editorialGallery[0].src
    : (assets.hero && !String(assets.hero).includes("hero-") ? assets.hero : "");

  const realInterior = realPhotoCount >= 2 && assets.ritual && String(assets.ritual).includes("real-photo")
    ? assets.ritual
    : "";
  const realStorefront = realPhotoCount >= 1 && assets.hero && String(assets.hero).includes("real-photo")
    ? assets.hero
    : "";

  const expFallback = editorialGallery.find((g) => g.file === "pexels-39559306.jpg")?.src || "";

  return {
    brandName,
    brandShortName,
    unitLabel,
    palette,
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
    gallery: editorialGallery,
    images: {
      hero: heroImage,
      heroAlt: hasEditorialHero
        ? `Imagem ilustrativa de barbearia para ${brandName}`
        : `Ambiente da ${brandName}`,
      heroIsIllustrative: hasEditorialHero,
      experience: realInterior || expFallback,
      experienceAlt: realInterior
        ? `Registro real do ambiente interno da ${brandName}`
        : `Imagem ilustrativa de atendimento em barbearia`,
      experienceIsIllustrative: !realInterior,
      location: realStorefront,
      locationAlt: realStorefront
        ? `Fachada real da ${brandName}`
        : "",
      hasRealPhotos: realPhotoCount > 0,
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

  const serviceCardsHtml = c.services
    .map((svc) => {
      const classes = ["b-service-card"];
      if (svc.featured) classes.push("is-featured");
      return `          <article class="${classes.join(" ")}" data-category="${escapeHtml(svc.category)}" data-service-name="${escapeHtml(svc.name)}">
            <div class="b-service-top">
              <span class="b-service-tag">${escapeHtml(svc.categoryLabel)}</span>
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
          (item) => `          <figure class="b-gallery-item" data-gallery-cat="${escapeHtml(item.category)}">
            <img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.alt)}">
            <figcaption>
              <span class="b-gallery-tag">${escapeHtml(item.categoryLabel)}${item.isIllustrative ? " · Referência ilustrativa" : ""}</span>
              <strong>${escapeHtml(item.title)}</strong>
            </figcaption>
          </figure>`
        )
        .join("\n")
    : `          <div class="architectural-fallback">
            <strong>Portfólio fotográfico em preparação</strong>
            <p>As fotografias oficiais dos cortes realizados pela ${escapeHtml(c.brandName)} podem ser publicadas assim que enviadas pela unidade.</p>
          </div>`;

  const ratingHtml = c.rating && c.reviewsCount
    ? `<span class="b-hero-rating-pill"><strong>${escapeHtml(c.rating)} ★</strong> · ${escapeHtml(String(c.reviewsCount))} avaliações no Google</span>`
    : "";

  const unitEyebrow = c.unitLabel ? `BARBEARIA · ${escapeHtml(c.unitLabel.toUpperCase())}` : "BARBEARIA";
  const heroMediaHtml = c.images.hero
    ? `<div class="b-hero-media">
          <img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(c.images.heroAlt)}">
          <div class="b-hero-scrim" aria-hidden="true"></div>
        </div>`
    : `<div class="b-hero-media architectural-fallback" aria-hidden="true"></div>`;

  const expMediaHtml = c.images.experience
    ? `<figure class="b-exp-media">
          <img src="${escapeHtml(c.images.experience)}" alt="${escapeHtml(c.images.experienceAlt)}">
          <figcaption>${c.images.experienceIsIllustrative ? "Imagem ilustrativa de referência" : `Registro real do espaço · ${escapeHtml(c.brandName)}`}</figcaption>
        </figure>`
    : `<div class="b-exp-media architectural-fallback">
          <strong>${escapeHtml(c.brandName)}</strong>
          <p>${escapeHtml(c.address || "Atendimento direto com a unidade.")}</p>
        </div>`;

  const externalBookingHtml = c.externalBookingUrl
    ? `<a href="${escapeHtml(c.externalBookingUrl)}" target="_blank" rel="noopener noreferrer" class="b-external-cta">
                Agendar pelo sistema online ↗
              </a>`
    : `<div class="b-external-booking-note" id="b-external-booking-slot">
                <strong>Integração com Agenda Externa</strong>
                <span>Espaço preparado para conectar link oficial de agendamento externo quando informado pela barbearia.</span>
              </div>`;

  const locationPhotoHtml = c.images.location
    ? `<figure class="b-location-photo">
          <img src="${escapeHtml(c.images.location)}" alt="${escapeHtml(c.images.locationAlt)}">
          <figcaption>Referência visual da fachada${c.address ? ` · ${escapeHtml(c.address)}` : ""}</figcaption>
        </figure>`
    : `<div class="b-location-photo architectural-fallback">
          <strong>${escapeHtml(c.brandName)}</strong>
          <p>${escapeHtml(c.address || c.unitLabel || "Atendimento local sob confirmação pelo WhatsApp.")}</p>
        </div>`;

  return `<!DOCTYPE html>
<html lang="pt-BR" data-font-preset="${escapeHtml(c.fontPreset)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(c.brandName)}${c.unitLabel ? ` — ${escapeHtml(c.unitLabel)}` : ""}</title>
  <meta name="description" content="${escapeHtml(`${c.brandName}${c.address ? ` — ${c.address}` : ""}. Serviços e agendamento direto.`)}">
  <meta property="og:title" content="${escapeHtml(c.brandName)}">
  <meta property="og:description" content="${escapeHtml(c.address || "Atendimento personalizado e agendamento direto.")}">
  <meta property="og:type" content="website">${ogImageTag}
  <meta name="theme-color" content="#16171A">
  <link rel="icon" href="./assets/emblem.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${escapeHtml(getFontStylesheetUrl(c.fontPreset))}" rel="stylesheet">
  <link rel="stylesheet" href="./brand-theme.css">
  <link rel="stylesheet" href="./styles.css">
  <script type="application/ld+json">${ldJson}</script>
</head>
<body data-demo-mode="${c.demoMode ? "true" : "false"}">
  <div class="demo-preview-bar">
    <div class="b-container demo-preview-inner">
      <span class="demo-preview-tag">DEMONSTRAÇÃO NÃO OFICIAL</span>
      <span class="demo-preview-note">Proposta visual personalizada · ${escapeHtml(c.brandName)}</span>
    </div>
  </div>

  <header class="b-header" id="topo">
    <div class="b-container b-header-inner">
      <a href="#topo" class="b-brand" aria-label="${escapeHtml(c.brandName)} - Início">
        <span class="b-emblem" aria-hidden="true">
          <img src="./assets/emblem.svg" alt="">
        </span>
        <span class="b-brand-name b-brand-full">${escapeHtml(c.brandName.toUpperCase())}</span>
        <span class="b-brand-name b-brand-short">${escapeHtml(c.brandShortName)}</span>
        ${c.unitLabel ? `<span class="b-brand-tag">${escapeHtml(c.unitLabel.toUpperCase())}</span>` : ""}
      </a>

      <nav class="b-nav" aria-label="Navegação principal">
        <a href="#servicos">Serviços</a>
        <a href="#galeria">Galeria</a>
        <a href="#experiencia">Estrutura</a>
        <a href="#agendamento">Agendar</a>
        <a href="#localizacao">Localização</a>
      </nav>

      <div class="b-header-actions">
        <a href="${escapeHtml(waHref)}"${waTarget} class="b-header-cta" data-wa-link>
          ${c.demoMode ? "Ver Serviços" : "Agendar"}
        </a>
        <button type="button" class="b-menu-btn" id="b-menu-toggle" aria-expanded="false" aria-controls="b-mobile-nav" aria-label="Abrir menu">
          Menu
        </button>
      </div>
    </div>

    <div class="b-mobile-nav" id="b-mobile-nav" hidden>
      <a href="#servicos">Serviços &amp; Valores</a>
      <a href="#galeria">Galeria de Estilos</a>
      <a href="#experiencia">Estrutura &amp; Unidade</a>
      <a href="#agendamento">Central de Agendamento</a>
      <a href="#localizacao">Localização &amp; Contato</a>
    </div>
  </header>

  <main>
    <section class="b-hero" aria-labelledby="b-hero-title">
      <div class="b-hero-stage">
        ${heroMediaHtml}
        <div class="b-container b-hero-content">
          <div class="b-hero-meta-row">
            <span class="b-hero-eyebrow">${unitEyebrow}</span>
            ${ratingHtml}
          </div>
          <h1 id="b-hero-title" class="b-hero-title">
            ${escapeHtml(c.brandName)}
            ${c.unitLabel ? `<span class="b-hero-serif">${escapeHtml(c.unitLabel)}</span>` : ""}
          </h1>
          <p class="b-hero-lead">
            Corte, barba e acabamento com atendimento direto. Escolha seu serviço e confirme o horário sem intermediários.
          </p>
          <div class="b-hero-actions">
            <a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta" data-wa-link>
              ${c.demoMode ? "Simular Agendamento" : "Agendar pelo WhatsApp ↗"}
            </a>
            <a href="#servicos" class="b-ghost-cta">Ver serviços e estilos</a>
          </div>
          ${(c.address || c.whatsappDisplay) ? `<div class="b-hero-footer-bar">
            ${c.address ? `<span>${escapeHtml(c.address)}</span>` : ""}
            ${c.whatsappDisplay && !c.demoMode ? `<span>WhatsApp: ${escapeHtml(c.whatsappDisplay)}</span>` : ""}
          </div>` : ""}
        </div>
      </div>

      <div class="b-container">
        <div class="b-origin-banner" id="b-origin-banner" hidden>
          <span class="b-origin-badge" id="b-origin-label">Origem</span>
          <span class="b-origin-text" id="b-origin-text"></span>
        </div>
      </div>
    </section>

    <section class="b-section b-section-light" id="servicos" aria-labelledby="b-servicos-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num b-index-dark">01 / MONTE SEU ATENDIMENTO</span>
            <h2 id="b-servicos-title" class="b-section-heading b-heading-dark">
              Escolha o atendimento e prepare seu agendamento.
            </h2>
          </div>
          <p class="b-section-note b-note-dark">
            Valores confirmados diretamente no atendimento. Selecione um serviço abaixo para personalizar sua mensagem.
          </p>
        </div>

        <div class="b-filter-bar b-filter-light" role="tablist" aria-label="Filtrar serviços por categoria">
          <button type="button" class="b-filter-btn is-active" data-service-filter="all" aria-pressed="true">Todos (${c.services.length})</button>
          <button type="button" class="b-filter-btn" data-service-filter="cabelo" aria-pressed="false">Cabelo</button>
          <button type="button" class="b-filter-btn" data-service-filter="barba" aria-pressed="false">Barba &amp; Combo</button>
          <button type="button" class="b-filter-btn" data-service-filter="acabamento" aria-pressed="false">Acabamento</button>
        </div>

        <div class="b-services-grid" id="b-services-grid">
${serviceCardsHtml}
        </div>
      </div>
    </section>

    <section class="b-section b-section-dark" id="galeria" aria-labelledby="b-galeria-title">
      <div class="b-container">
        <div class="b-section-head">
          <div>
            <span class="b-index-num">02 / GALERIA DE ESTILOS</span>
            <h2 id="b-galeria-title" class="b-section-heading">
              Referências de corte, degradê e barba.
            </h2>
          </div>
          <p class="b-section-note">
            Fotografias ilustrativas de catálogo até a inclusão do portfólio oficial enviado pela ${escapeHtml(c.brandName)}.
          </p>
        </div>

        ${c.gallery.length > 0 ? `<div class="b-filter-bar" role="tablist" aria-label="Filtrar galeria de estilos">
          <button type="button" class="b-filter-btn is-active" data-gallery-filter="all" aria-pressed="true">Todos (${c.gallery.length})</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="fade" aria-pressed="false">Degradê / Fade</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="classico" aria-pressed="false">Corte Clássico</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="acabamento" aria-pressed="false">Acabamento</button>
          <button type="button" class="b-filter-btn" data-gallery-filter="barba" aria-pressed="false">Barba</button>
        </div>` : ""}

        <div class="b-gallery-grid" id="b-gallery-grid">
${galleryItemsHtml}
        </div>
      </div>
    </section>

    <section class="b-section b-section-stone" id="experiencia" aria-labelledby="b-exp-title">
      <div class="b-container b-exp-grid">
        ${expMediaHtml}
        <div class="b-exp-body">
          <span class="b-index-num b-index-dark">03 / ESTRUTURA &amp; ATENDIMENTO</span>
          <h2 id="b-exp-title" class="b-section-heading b-heading-dark">
            Atendimento direto com a unidade.
          </h2>
          <p class="b-exp-copy">
            ${escapeHtml(c.brandName)}${c.unitLabel ? ` em ${escapeHtml(c.unitLabel)}` : ""} oferece escolha clara de serviços e contato direto para confirmar horários.
          </p>
          <div class="b-exp-pillars">
            <div class="b-pillar">
              <strong>Atendimento sob medida</strong>
              <span>Catálogo organizado com confirmação direta de disponibilidade e valores.</span>
            </div>
            <div class="b-pillar">
              <strong>Equipe da unidade</strong>
              <span>Nomes e perfis dos barbeiros serão exibidos após confirmação oficial da gestão.</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="b-section b-section-dark" id="agendamento" aria-labelledby="b-agendamento-title">
      <div class="b-container b-booking-grid">
        <div class="b-booking-main">
          <span class="b-index-num">04 / CENTRAL DE AGENDAMENTO</span>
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
    </section>

    <section class="b-section b-section-light" id="localizacao" aria-labelledby="b-localizacao-title">
      <div class="b-container b-location-grid">
        <div>
          <span class="b-index-num b-index-dark">05 / LOCALIZAÇÃO &amp; CONTATO</span>
          <h2 id="b-localizacao-title" class="b-section-heading b-heading-dark">
            ${escapeHtml(c.address || c.unitLabel || c.brandName)}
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
        ${locationPhotoHtml}
      </div>
    </section>
  </main>

  <footer class="b-footer">
    <div class="b-container b-footer-grid">
      <div>
        <div class="b-footer-brand">
          <span class="b-emblem" aria-hidden="true">
            <img src="./assets/emblem.svg" alt="">
          </span>
          <strong>${escapeHtml(c.brandName.toUpperCase())}</strong>
        </div>
        ${c.address ? `<p class="b-footer-copy">${escapeHtml(c.address)}</p>` : ""}
      </div>

      <nav class="b-footer-nav" aria-label="Links do rodapé">
        <a href="#servicos">Serviços</a>
        <a href="#galeria">Galeria</a>
        <a href="#experiencia">Estrutura</a>
        <a href="#agendamento">Agendamento</a>
        <a href="#localizacao">Localização</a>
      </nav>

      <div class="b-footer-cta">
        <a href="${escapeHtml(waHref)}"${waTarget} class="b-solid-cta" data-wa-link>
          ${c.demoMode ? "Ver Serviços" : "Agendar pelo WhatsApp ↗"}
        </a>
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

  const demoFolderName = resolveDemoFolderName(lead);
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const assetsDir = path.join(demoDir, "assets");
  const aiBankDir = path.join(workspaceRoot, "automation", "assets", "ai-barber");
  fs.mkdirSync(assetsDir, { recursive: true });

  const visual = await prepareLeadVisualAssets({
    lead,
    demoAssetsDir: assetsDir,
    aiBankDir,
    fetchFn,
  });

  const editorialGallery = copyEditorialCatalogAssets(assetsDir);

  const demoMode = Boolean(lead?.demo_mode);
  const palette = visual.palette;
  const workerName = sanitizeWorkerName(demoFolderName);

  const dossieDraft = [lead.motivo_selecao, lead.reviews_text].filter(Boolean).join("\n");
  const services = Array.isArray(lead?.services) && lead.services.length > 0
    ? lead.services
    : filterServicesForLead(lead, dossieDraft);
  const hoursData = lead?.hours && Array.isArray(lead.hours.days) && lead.hours.days.length > 0 ? lead.hours : null;

  const config = normalizeBarbeariaConfig({
    lead,
    palette,
    assets: visual.assets,
    services,
    demoMode,
    hoursData,
    editorialGallery,
    realPhotoCount: visual.realPhotoCount,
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

  const dossieContent = `# Dossiê Comercial — ${lead.nome}

- **Cidade / Bairro:** ${[lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(" · ") || "-"}
- **Endereço:** ${lead.endereco || "-"}
- **WhatsApp:** ${lead.whatsapp || "-"}
- **Instagram:** ${lead.instagram || "-"}
- **Fonte dos dados:** ${lead.fonte_dados || "-"}
- **Paleta aplicada:** ${palette.name} (${palette.accent})
- **Direção tipográfica:** ${config.fontPreset}
- **Fotos reais usadas:** ${visual.realPhotoCount} (catálogo ilustrativo: ${editorialGallery.length} itens)
- **Serviços filtrados (${services.length}):** ${services.map((s) => s.name).join(", ")}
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
    message: `Demo V3 gerada em sites/${demoFolderName} (${palette.name} ${palette.accent}, preset ${config.fontPreset}, ${visual.realPhotoCount} fotos reais).`,
  });

  return {
    ok: true,
    preservedExisting: false,
    dir: demoDir,
    demoFolderName,
    demoUrl: previewUrl,
    palette,
    realPhotoCount: visual.realPhotoCount,
    servicesCount: services.length,
    lead: updated,
  };
}

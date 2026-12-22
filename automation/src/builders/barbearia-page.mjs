import { escapeHtml, renderSeoHeadTags } from "./shared.mjs";
import { buildSeoBundle, buildSemanticImageAlt } from "../seo/seo-engine.mjs";

const FONT_PAIRS = {
  "serif-sans": {
    url: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap",
    display: '"Instrument Serif", Georgia, serif',
    text: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  "editorial-clean": {
    url: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600&display=swap",
    display: '"Fraunces", Georgia, serif',
    text: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  "grotesk-bold": {
    url: "https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600&display=swap",
    display: '"Oswald", system-ui, sans-serif',
    text: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
  },
};

const VALID_THEMES = new Set(["editorial-dark", "classic-warm", "urban-contrast", "clean-light"]);
const RADIUS_MAP = { reto: "0px", medio: "10px", médio: "10px", arredondado: "18px" };
const DEFAULT_BARBER_ORDER = ["hero", "services", "gallery", "differentials", "hours", "location"];

function normalizeObjectPosition(val, fallback = "center 15%") {
  const s = String(val || "").trim().toLowerCase();
  if (/^\d{1,3}(\.\d+)?%\s+\d{1,3}(\.\d+)?%$/.test(s)) return s;
  if (["top", "center", "bottom", "center top", "center 15%", "center bottom"].includes(s)) return s;
  return fallback;
}

function resolveSectionPlan(layoutSections, defaultOrder) {
  const raw = layoutSections && typeof layoutSections === "object" ? layoutSections : {};
  const enabledMap = {};
  for (const key of defaultOrder) {
    const val = raw[key];
    enabledMap[key] = typeof val === "object" && val !== null && val.enabled !== undefined ? Boolean(val.enabled) : true;
  }
  const customOrder = Array.isArray(raw.order)
    ? raw.order.map((k) => String(k || "").trim()).filter((k) => defaultOrder.includes(k))
    : [];
  const order = [...customOrder, ...defaultOrder.filter((k) => !customOrder.includes(k))];
  return { order, enabled: enabledMap };
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** Cuts at a word boundary (never mid-word) and adds an ellipsis only when trimmed. */
export function shortText(text = "", max = 90) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const slice = s.slice(0, max + 1);
  const sentence = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (sentence >= max * 0.5) return slice.slice(0, sentence + 1).trim();
  const space = slice.lastIndexOf(" ");
  return `${slice.slice(0, space > 0 ? space : max).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

function dims(item, fb = { width: 1200, height: 900 }) {
  const w = Number(item?.width) || fb.width;
  const h = Number(item?.height) || fb.height;
  return ` width="${w}" height="${h}"`;
}

function cityLabel(c) {
  const city = String(c.leadContext?.cidade || "").replace(/,\s*[A-Za-z]{2}$/, "").trim();
  return city ? `${city}/SP` : "SP";
}

function buildHoursRows(hours) {
  const days = Array.isArray(hours?.days) ? hours.days : [];
  if (days.length === 0) return "";
  const byDay = new Map(days.map((d) => [Number(d.day), d]));
  return DAY_ORDER.map((n) => {
    const d = byDay.get(n);
    const value = !d || d.closed ? "Fechado" : `${escapeHtml(d.open)} – ${escapeHtml(d.close)}`;
    return `<div data-day="${n}"><dt>${DAY_NAMES[n]}</dt><dd>${value}</dd></div>`;
  }).join("\n            ");
}

function buildFacts(c, city) {
  const facts = [];
  if (c.rating) {
    facts.push({ title: `${c.rating} ★`, text: c.reviewsCount ? `${c.reviewsCount} avaliações no Google` : "Avaliação no Google" });
  }
  if (c.about?.foundedYear) facts.push({ title: `Desde ${c.about.foundedYear}`, text: `Atendendo em ${city}` });
  if (Array.isArray(c.team) && c.team.length > 0) {
    facts.push({ title: `${c.team.length} ${c.team.length === 1 ? "barbeiro" : "barbeiros"}`, text: "Equipe da casa" });
  }
  if (c.services?.length) facts.push({ title: `${c.services.length} serviços`, text: "Corte, barba e acabamento" });
  if (c.externalBookingUrl) facts.push({ title: "Agenda online", text: "Escolha o horário pelo aplicativo" });
  else if (c.whatsappDigits) facts.push({ title: "Agende no WhatsApp", text: "Resposta direta, sem intermediário" });
  if (c.hoursSummary) facts.push({ title: "Horário definido", text: c.hoursSummary });
  if (c.address) facts.push({ title: city, text: c.address });
  const picked = facts.slice(0, 4);
  return picked.length % 2 === 0 ? picked : picked.slice(0, picked.length - 1);
}

export function renderBarbeariaPage(c) {
  const city = cityLabel(c);
  const altLead = { nome: c.brandName, cidade: c.leadContext?.cidade || "" };

  const seoBundle =
    c.seoBundle ||
    buildSeoBundle({
      lead: {
        id: c.leadId || c.slug || "barbearia",
        nome: c.brandName,
        cidade: c.leadContext?.cidade || "",
        endereco: c.address,
        whatsapp: c.whatsappDisplay,
        rating: c.rating,
        review_count: c.reviewsCount,
      },
      editableContent: c.editableContent || null,
      niche: "barbearia",
      assets: c.images || {},
      services: c.services || [],
      hoursData: c.hours || null,
      unitLabel: c.unitLabel || "",
      telephone: c.whatsappDisplay || "",
    });
  const altBase = seoBundle.imageAltBase || buildSemanticImageAlt({ lead: altLead, niche: "barbearia" });

  // --- ação única de agendamento (hierarquia única de CTA: apenas WhatsApp ou App)
  const live = !c.demoMode;
  const bookingHref = live && c.externalBookingUrl
    ? c.externalBookingUrl
    : live && c.whatsappDigits
      ? `https://wa.me/${c.whatsappDigits}?text=${encodeURIComponent(`Olá! Gostaria de agendar um horário na ${c.brandName}.`)}`
      : "#local";
  const external = bookingHref.startsWith("http");
  const linkAttrs = external ? ' target="_blank" rel="noopener noreferrer"' : "";
  const ctaLabel = c.identity?.primaryCtaText || c.bookingPrefs?.ctaLabel || "Agendar horário";

  // --- logo
  const logoSrc = c.logoVariants?.headerLogo || c.logoVariants?.header || c.images?.logo || "./assets/emblem.svg";
  const brandHtml = `<a href="#topo" class="t-brand" aria-label="${escapeHtml(c.brandName)} — início">
        <img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(c.brandName)}" width="36" height="36">
        <span class="t-brand-name">${escapeHtml(c.brandShortName || c.brandName)}</span>
      </a>`;

  // --- hero
  const heroTitle = c.identity?.heroTitle || c.brandName;
  const heroLead = c.identity?.heroSubtitle || c.about?.description ||
    `Barbearia em ${city}. Corte, barba e acabamento com hora marcada.`;
  const heroAlt = c.images?.heroIsIllustrative === false && c.images?.heroAlt
    ? `${altBase} — ${c.images.heroAlt}`
    : `${altBase} — ambiente`;
  const hp = c.images?.heroPicture;
  const heroMedia = c.images?.hero
    ? (hp?.files?.desktopWebp
        ? `<picture>
            <source type="image/webp" srcset="./assets/enhanced/${escapeHtml(hp.files.mobileWebp)} 820w, ./assets/enhanced/${escapeHtml(hp.files.desktopWebp)} 1600w" sizes="(max-width: 1023px) 100vw, 46vw">
            <img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(heroAlt)}"${dims(c.images.heroDims)} fetchpriority="high">
          </picture>`
        : `<img class="hero-bg-img" src="${escapeHtml(c.images.hero)}" alt="${escapeHtml(heroAlt)}"${dims(c.images.heroDims)} fetchpriority="high">`)
    : `<div class="t-hero-fallback" role="img" aria-label="${escapeHtml(altBase)}">${escapeHtml(c.brandName)}</div>`;
  const ratingLine = c.rating && c.reviewsCount
    ? `<p class="t-hero-rating"><strong>${escapeHtml(c.rating)} ★</strong> · ${escapeHtml(String(c.reviewsCount))} avaliações no Google</p>`
    : "";
  const heroPos = normalizeObjectPosition(c.identity?.heroObjectPosition || c.appearance?.heroObjectPosition, "center 15%");

  // --- serviços (overlay/popover limpo para detalhes maiores)
  const services = (c.services || []).filter((s) => s && s.name && !s.hidden);
  const servicesHtml = services.length
    ? `<section class="t-section" id="servicos" data-studio-section="services" aria-labelledby="t-servicos-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Serviços</p>
        <h2 class="t-h2" id="t-servicos-h">Valores e duração.</h2>
        <ul class="t-services">
          ${services.map((s, idx) => {
            const dur = s.durationLabel && !/sob hor/i.test(s.durationLabel) ? s.durationLabel : "";
            const fullDesc = String(s.description || "").replace(/\s+/g, " ").trim();
            const desc = shortText(fullDesc, 90);
            const hasMore = fullDesc.length > 90;
            const detailId = `svc-detail-${idx}`;
            const moreBtn = hasMore
              ? `<button type="button" class="t-service-more" data-detail-open="${detailId}" aria-haspopup="dialog" aria-controls="${detailId}">Detalhes</button>
            <dialog class="t-popover" id="${detailId}" aria-labelledby="${detailId}-h">
              <div class="t-popover-head">
                <h3 id="${detailId}-h">${escapeHtml(s.name)}</h3>
                <button type="button" class="t-popover-close" data-detail-close aria-label="Fechar detalhes">×</button>
              </div>
              <p class="t-popover-price">${escapeHtml(s.priceLabel || "Consulte")}${dur ? ` · ${escapeHtml(dur)}` : ""}</p>
              <p class="t-popover-desc">${escapeHtml(fullDesc)}</p>
              <a class="t-btn t-btn--sm" href="${escapeHtml(bookingHref)}"${linkAttrs}>${escapeHtml(ctaLabel)}</a>
            </dialog>`
              : "";
            return `<li class="t-service">
            <div class="t-service-head"><h3 class="t-service-name">${escapeHtml(s.name)}</h3><span class="t-service-price">${escapeHtml(s.priceLabel || "Consulte")}</span></div>
            <p class="t-service-desc">${escapeHtml(desc)}</p>
            <div class="t-service-foot"><span class="t-service-meta">${escapeHtml(dur)}</span>${moreBtn}</div>
          </li>`;
          }).join("\n          ")}
        </ul>
      </div>
    </section>`
    : "";

  // --- ambiente (galeria) + diferenciais 2x2
  const gallery = (c.gallery || []).slice(0, 5);
  const galleryHtml = gallery.length
    ? `<div class="t-gallery">
          ${gallery.map((g, i) => {
            const alt = buildSemanticImageAlt({
              lead: altLead,
              niche: "barbearia",
              index: i,
              detail: g.isIllustrative ? "" : g.categoryLabel || "",
            });
            const img = g.desktopWebp
              ? `<picture><source type="image/webp" srcset="${escapeHtml(g.mobileWebp)} 640w, ${escapeHtml(g.desktopWebp)} 1080w" sizes="(max-width: 719px) 50vw, 33vw"><img src="${escapeHtml(g.src)}" alt="${escapeHtml(alt)}"${dims(g, { width: 1080, height: 1350 })} loading="lazy" decoding="async"></picture>`
              : `<img src="${escapeHtml(g.src)}" alt="${escapeHtml(alt)}"${dims(g, { width: 1080, height: 1350 })} loading="lazy" decoding="async">`;
            return `<figure>${img}</figure>`;
          }).join("\n          ")}
        </div>`
    : "";
  const facts = buildFacts(c, city);
  const factsHtml = facts.length
    ? `<div class="t-facts">
          ${facts.map((f) => `<div class="t-fact"><strong>${escapeHtml(f.title)}</strong><span>${escapeHtml(f.text)}</span></div>`).join("\n          ")}
        </div>`
    : "";
  const ambienteHtml = galleryHtml || factsHtml
    ? `<section class="t-section" id="ambiente" aria-labelledby="t-ambiente-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Ambiente</p>
        <h2 class="t-h2" id="t-ambiente-h">A casa e o atendimento.</h2>
        ${galleryHtml}
        ${factsHtml}
      </div>
    </section>`
    : "";

  // --- horários + local
  const hoursRows = buildHoursRows(c.hours);
  const hoursBlock = hoursRows
    ? `<dl class="t-hours">
            ${hoursRows}
          </dl>`
    : `<p class="t-hero-lead">${escapeHtml(c.hoursSummary || "Consulte os horários pelo canal de agendamento.")}</p>`;
  const addrHasCity = c.address && new RegExp(escapeRegex(String(c.leadContext?.cidade || "").replace(/,\s*[A-Za-z]{2}$/, "")), "i").test(c.address);
  const addressHtml = c.address
    ? `<address class="t-address">${escapeHtml(c.address)}${addrHasCity ? "" : `<br>${escapeHtml(city)}`}</address>`
    : `<address class="t-address">${escapeHtml(city)}</address>`;
  const routeHtml = c.mapsUrl
    ? `<a class="t-link" href="${escapeHtml(c.mapsUrl)}" target="_blank" rel="noopener noreferrer">Abrir rota no mapa</a>`
    : "";
  const locPhoto = c.images?.location
    ? `<figure class="t-local-photo"><img src="${escapeHtml(c.images.location)}" alt="${escapeHtml(`${altBase} — fachada e entrada`)}"${dims(c.images.locationDims)} loading="lazy" decoding="async"></figure>`
    : "";
  const localHtml = `<section class="t-section" id="local" aria-labelledby="t-local-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Horários e localização</p>
        <h2 class="t-h2" id="t-local-h">Venha até a gente.</h2>
        <div class="t-local">
          <div>${hoursBlock}</div>
          <div>
            ${addressHtml}
            ${routeHtml}
            ${locPhoto}
          </div>
        </div>
      </div>
    </section>`;

  const isPreview = Boolean(c.demoMode) || !seoBundle.isOfficialIndexable;
  const demoBar = isPreview
    ? `<div class="demo-preview-bar" role="note">DEMONSTRAÇÃO NÃO OFICIAL — Prévia ilustrativa de ${escapeHtml(c.brandName)}.</div>`
    : "";

  const appearance = c.appearance || c.editableContent?.appearance || {};
  const themeKey = VALID_THEMES.has(appearance.theme) ? appearance.theme : "editorial-dark";
  const fontPair = FONT_PAIRS[appearance.fontPair] || FONT_PAIRS["serif-sans"];
  const radiusVal = RADIUS_MAP[String(appearance.radius || "").toLowerCase()] || "10px";
  const sectionPlan = resolveSectionPlan(c.layout?.sections || c.editableContent?.layout?.sections, DEFAULT_BARBER_ORDER);

  const heroSectionHtml = `<section class="t-hero" id="hero" data-studio-section="hero" aria-labelledby="t-hero-h">
      <div class="t-wrap t-hero-grid">
        <figure class="t-hero-media">${heroMedia}</figure>
        <div>
          <p class="t-eyebrow">Barbearia em ${escapeHtml(city)}</p>
          <h1 class="t-hero-title" id="t-hero-h">${escapeHtml(heroTitle)}</h1>
          <p class="t-hero-lead">${escapeHtml(shortText(heroLead, 160))}</p>
          <a class="t-btn" href="${escapeHtml(bookingHref)}"${linkAttrs}>${escapeHtml(ctaLabel)}</a>
          ${ratingLine}
        </div>
      </div>
    </section>`;

  const gallerySectionHtml = galleryHtml
    ? `<section class="t-section" id="galeria" data-studio-section="gallery" aria-labelledby="t-galeria-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Galeria</p>
        <h2 class="t-h2" id="t-galeria-h">O ambiente.</h2>
        ${galleryHtml}
      </div>
    </section>`
    : "";

  const differentialsSectionHtml = factsHtml
    ? `<section class="t-section" id="diferenciais" data-studio-section="differentials" aria-labelledby="t-dif-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Diferenciais</p>
        <h2 class="t-h2" id="t-dif-h">Por que a casa.</h2>
        ${factsHtml}
      </div>
    </section>`
    : "";

  const hoursSectionHtml = `<section class="t-section" id="horarios" data-studio-section="hours" aria-labelledby="t-horarios-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Horários</p>
        <h2 class="t-h2" id="t-horarios-h">Quando atendemos.</h2>
        ${hoursBlock}
      </div>
    </section>`;

  const locationSectionHtml = `<section class="t-section" id="local" data-studio-section="location" aria-labelledby="t-local-h">
      <div class="t-wrap">
        <p class="t-eyebrow">Localização</p>
        <h2 class="t-h2" id="t-local-h">Venha até a gente.</h2>
        <div class="t-local">
          <div>
            ${addressHtml}
            ${routeHtml}
          </div>
          <div>${locPhoto}</div>
        </div>
      </div>
    </section>`;

  const sectionHtmlMap = {
    hero: heroSectionHtml,
    services: servicesHtml,
    gallery: gallerySectionHtml,
    differentials: differentialsSectionHtml,
    hours: hoursSectionHtml,
    location: locationSectionHtml,
  };

  const orderedSectionsHtml = sectionPlan.order
    .filter((k) => sectionPlan.enabled[k] && sectionHtmlMap[k])
    .map((k) => sectionHtmlMap[k])
    .join("\n    ");

  const faviconHref = c.logoVariants?.favicon32 || "./assets/emblem.svg";
  const faviconType = c.logoVariants?.favicon32 ? "image/png" : "image/svg+xml";
  const themeColor = themeKey === "clean-light" ? "#f7f5f0" : "#0b0b0c";

  return `<!DOCTYPE html>
<html lang="pt-BR" data-theme="${escapeHtml(themeKey)}" style="--hero-pos: ${escapeHtml(heroPos)}; --radius: ${escapeHtml(radiusVal)}; --font-display: ${escapeHtml(fontPair.display)}; --font-text: ${escapeHtml(fontPair.text)};">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
${renderSeoHeadTags(seoBundle)}
  <meta name="theme-color" content="${themeColor}">
  <link rel="icon" href="${escapeHtml(faviconHref)}" type="${faviconType}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${fontPair.url}" rel="stylesheet">
  <link rel="stylesheet" href="./brand-theme.css">
  <link rel="stylesheet" href="./styles.css">
</head>
<body data-demo-mode="${c.demoMode ? "true" : "false"}">
  ${demoBar}
  <header class="t-header" id="topo">
    <div class="t-wrap t-header-inner">
      ${brandHtml}
      <a class="t-btn t-btn--sm" href="${escapeHtml(bookingHref)}"${linkAttrs}>Agendar</a>
    </div>
  </header>
  <main>
    ${orderedSectionsHtml}
    <section class="t-cta" aria-label="Agendamento">
      <div class="t-wrap">
        <h2 class="t-h2">Garanta seu horário.</h2>
        <a class="t-btn" href="${escapeHtml(bookingHref)}"${linkAttrs}>${escapeHtml(ctaLabel)}</a>
      </div>
    </section>
  </main>
  <footer class="t-footer">
    <div class="t-wrap">${escapeHtml(c.brandName)} · ${escapeHtml(city)}${isPreview ? " · prévia ilustrativa" : ""}</div>
  </footer>
  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

function escapeRegex(s = "") {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "\\b\\B";
}

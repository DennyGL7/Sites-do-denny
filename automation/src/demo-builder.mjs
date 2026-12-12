import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { prepareLeadVisualAssets } from "./brand-assets.mjs";
import { addAuditLog, detectLeadNiche, getLeadById, isSupportedLead, updateLeadState } from "./db.mjs";
import { buildPersonalizedProposal } from "./negotiator.mjs";

const execFileAsync = promisify(execFile);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function serializeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function getInitials(nome) {
  const words = String(nome || "BB")
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1 && !/^(de|da|do|dos|das|e)$/i.test(w));
  if (words.length === 0) return "BB";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function generateMonogramSvg(nome, palette) {
  const initials = escapeHtml(getInitials(nome));
  const accent = palette?.accent || "#FACC15";
  const soft = palette?.soft || "#CA8A04";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" role="img" aria-label="Emblema demonstrativo">
  <rect width="160" height="160" rx="28" fill="#131316"/>
  <rect x="8" y="8" width="144" height="144" rx="22" fill="none" stroke="${accent}" stroke-width="3" stroke-opacity="0.75"/>
  <circle cx="80" cy="80" r="52" fill="#0A0A0B" stroke="${soft}" stroke-width="1.8" stroke-opacity="0.65"/>
  <text x="80" y="94" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="800" fill="${accent}" letter-spacing="2">${initials}</text>
</svg>\n`;
}

function sanitizeWorkerName(slug) {
  const clean = String(slug || "barbearia")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `demo-${clean}`.slice(0, 60).replace(/-+$/g, "");
}

/**
 * Smart service filter based on Google Maps reviews/description/name:
 * always includes the 5 core barbershop services and conditionally adds extras only when supported by clues.
 */
export function filterServicesForLead(lead, dossie = "") {
  const services = [
    { id: "corte", name: "Corte Masculino", category: "corte-barba", categoryLabel: "Corte & Barba", price: 0, priceLabel: "Sob consulta", duration: 30, featured: true, fromPrice: false },
    { id: "barboterapia", name: "Barba / Barboterapia", category: "corte-barba", categoryLabel: "Corte & Barba", price: 0, priceLabel: "Sob consulta", duration: 30, featured: true, fromPrice: false },
    { id: "corte-barba", name: "Corte + Barba", category: "corte-barba", categoryLabel: "Corte & Barba", price: 0, priceLabel: "Sob consulta", duration: 60, featured: true, fromPrice: false },
    { id: "acabamento", name: "Acabamento (Pezinho)", category: "corte-barba", categoryLabel: "Corte & Barba", price: 0, priceLabel: "Sob consulta", duration: 15, featured: false, fromPrice: false },
    { id: "sobrancelha", name: "Sobrancelha", category: "corte-barba", categoryLabel: "Corte & Barba", price: 0, priceLabel: "Sob consulta", duration: 15, featured: false, fromPrice: false },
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
      category: "corte-barba",
      categoryLabel: "Corte & Barba",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 30,
      featured: false,
      fromPrice: false,
    });
  }
  if (/platinado|descolora[çc][ãa]o|nevou/i.test(clueText)) {
    services.push({
      id: "platinado",
      name: "Platinado",
      category: "estetica-quimica",
      categoryLabel: "Estética & Química",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 120,
      featured: false,
      fromPrice: false,
    });
  }
  if (/luzes|reflexo|mechas/i.test(clueText)) {
    services.push({
      id: "luzes",
      name: "Luzes / Reflexo",
      category: "estetica-quimica",
      categoryLabel: "Estética & Química",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 60,
      featured: false,
      fromPrice: false,
    });
  }
  if (/selagem|alisamento|progressiva|botox capilar/i.test(clueText)) {
    services.push({
      id: "selagem",
      name: "Selagem",
      category: "estetica-quimica",
      categoryLabel: "Estética & Química",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 60,
      featured: false,
      fromPrice: false,
    });
  }
  if (/limpeza facial|limpeza de pele|m[áa]scara black|black mask/i.test(clueText)) {
    services.push({
      id: "limpeza-facial",
      name: "Limpeza Facial",
      category: "estetica-quimica",
      categoryLabel: "Estética & Química",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 20,
      featured: true,
      fromPrice: false,
    });
  }
  if (/depila[çc][ãa]o|cera nasal|auricular|nariz|orelha/i.test(clueText)) {
    services.push({
      id: "depilacao",
      name: "Depilação (Nasal / Auricular)",
      category: "cuidados-extras",
      categoryLabel: "Cuidados Extras",
      price: 0,
      priceLabel: "Sob consulta",
      duration: 15,
      featured: false,
      fromPrice: false,
    });
  }

  return services;
}

function buildBrandThemeCss(palette) {
  return `:root {
  --brand-accent: ${palette.accent};
  --brand-accent-hover: ${palette.hover};
  --brand-accent-soft: ${palette.soft};
  --brand-accent-light: ${palette.light};
  --brand-accent-rgb: ${palette.rgb};
}
`;
}

function buildDemoHtml({
  lead,
  palette,
  assets,
  services,
  mapsQueryUrl,
  mapsEmbedUrl,
  waDirectUrl,
}) {
  const nome = escapeHtml(lead.nome);
  const local = escapeHtml([lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(", ") || "Atendimento Local");
  const endereco = escapeHtml(lead.endereco || local);
  const hasRating = lead.rating !== null && lead.rating !== undefined && Number(lead.rating) > 0;
  const ratingValue = hasRating ? Number(lead.rating).toFixed(1) : "5.0";
  const ratingText = hasRating ? `★ ${ratingValue}` : "★ Atendimento Local";
  const reviewCount = Number(lead.review_count || 0);
  const hasKids = services.some((s) => s.id === "corte-infantil");
  const hasEstetica = services.some((s) => s.category === "estetica-quimica");
  const hasExtras = services.some((s) => s.category === "cuidados-extras");

  const ldJson = {
    "@context": "https://schema.org",
    "@type": "Barbershop",
    name: lead.nome,
    telephone: lead.whatsapp || undefined,
    address: lead.endereco
      ? {
          "@type": "PostalAddress",
          streetAddress: lead.endereco,
          addressLocality: lead.cidade || undefined,
          addressRegion: lead.estado || "PE",
          addressCountry: "BR",
        }
      : undefined,
  };
  if (hasRating && reviewCount > 0) {
    ldJson.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: String(lead.rating),
      reviewCount: String(reviewCount),
    };
  }

  const igHref = lead.instagram
    ? lead.instagram.startsWith("http")
      ? lead.instagram
      : `https://instagram.com/${String(lead.instagram).replace(/^@/, "")}`
    : null;

  const teamCards = [
    { title: "Corte & Degradê", role: "Acabamento na régua", img: assets.team[0] },
    { title: "Barba & Navalha", role: "Alinhamento & Toalha Quente", img: assets.team[1] },
    { title: "Atendimento Geral", role: "Horário marcado no WhatsApp", img: assets.team[2] },
  ];

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${nome} — Agendamento Online (Prévia)</title>
  <meta name="description" content="${nome}${lead.cidade ? ` em ${escapeHtml(lead.cidade)}` : ""}. Veja serviços, localização e agende direto pelo WhatsApp.">
  <meta name="theme-color" content="#0A0A0B">

  <link rel="icon" href="${escapeHtml(assets.logo)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="./styles.css">
  <link rel="stylesheet" href="./brand-theme.css">

  <script type="application/ld+json">${serializeJsonLd(ldJson)}</script>
</head>
<body>
  <div class="demo-preview-bar">
    <strong>PRÉVIA PERSONALIZÁVEL · DEMONSTRAÇÃO NÃO OFICIAL</strong> — Layout ilustrativo para ${nome}; textos, fotos e valores podem ser ajustados antes de ir ao ar.
  </div>

  <header class="site-header" id="topo">
    <div class="container header-inner">
      <a href="#topo" class="brand-lockup" aria-label="${nome} - Início">
        <span class="brand-emblem-wrap">
          <img src="${escapeHtml(assets.logo)}" alt="Emblema ${nome}" class="brand-logo" width="44" height="44">
        </span>
        <span class="brand-text">
          <span class="brand-name">${nome}</span>
          <span class="brand-sub">${local}</span>
        </span>
      </a>

      <nav class="main-nav" aria-label="Navegação principal">
        <a href="#servicos">Serviços</a>
        <a href="#estrutura">Estrutura</a>
        <a href="#equipe">Atendimento</a>
        <a href="#localizacao">Localização</a>
      </nav>

      <div class="header-actions">
        <div class="live-status" id="header-live-status" aria-live="polite">
          <span class="status-dot" aria-hidden="true"></span>
          <span class="status-label">Verificando...</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-open-booking>
          Agendar Agora
        </button>
      </div>
    </div>
  </header>

  <main>
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-backdrop" aria-hidden="true">
        <img src="${escapeHtml(assets.hero)}" alt="" class="hero-bg-img">
        <div class="hero-vignette"></div>
        <div class="hero-glow"></div>
      </div>

      <div class="container hero-grid">
        <div class="hero-content">
          <div class="hero-eyebrow">
            <span class="star-badge">${ratingText}</span>
            <span>${local}</span>
          </div>

          <h1 id="hero-title" class="hero-title">
            CORTE DE <span class="text-yellow">RESPEITO</span>.<br>
            BARBA NO <span class="text-gold-gradient">DETALHE</span>.
          </h1>

          <p class="hero-subtitle">
            ${nome} — atendimento profissional com degradê alinhado, barba na navalha e agendamento rápido direto no WhatsApp em 1 toque.
          </p>

          <div class="hero-ctas">
            <button type="button" class="btn btn-primary btn-lg" data-open-booking>
              Agendar pelo WhatsApp
            </button>
            <a href="#servicos" class="btn btn-outline-gold btn-lg">
              Montar Atendimento
            </a>
          </div>

          <div class="hero-proof-strip" role="list" aria-label="Destaques da barbearia">
            <div class="proof-item" role="listitem">
              <span class="proof-strong">${hasRating ? `${ratingValue} ★` : "Qualidade"}</span>
              <span>${reviewCount > 0 ? `${reviewCount} avaliações no Google` : "Atendimento Local"}</span>
            </div>
            <div class="proof-item" role="listitem">
              <span class="proof-strong">${escapeHtml(lead.cidade || "Localização")}</span>
              <span>${escapeHtml(lead.bairro || "Fácil acesso")}</span>
            </div>
            <div class="proof-item" role="listitem">
              <span class="proof-strong">1 Toque</span>
              <span>Agendamento no WhatsApp</span>
            </div>
            <div class="proof-item" role="listitem">
              <span class="proof-strong">Sob Medida</span>
              <span>Catálogo Interativo</span>
            </div>
          </div>
        </div>

        <div class="hero-emblem-card">
          <div class="emblem-frame">
            <img src="${escapeHtml(assets.logo)}" alt="Identidade ${nome}" class="emblem-img">
          </div>
          <div class="emblem-caption">
            <span class="caption-tag">PRÉVIA EXCLUSIVA</span>
            <p>${endereco}</p>
            <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="caption-link">
              Ver rota no Google Maps →
            </a>
          </div>
        </div>
      </div>
    </section>

    <section class="section" id="servicos" aria-labelledby="servicos-title">
      <div class="container">
        <div class="section-header">
          <div>
            <span class="section-kicker">CARDÁPIO DE SERVIÇOS</span>
            <h2 id="servicos-title" class="section-title">MONTE SEU ATENDIMENTO</h2>
          </div>
          <p class="section-lead">
            Selecione um ou mais serviços abaixo, escolha dia e horário e envie seu pedido direto para o WhatsApp da ${nome}.
          </p>
        </div>

        <div class="filter-bar" role="tablist" aria-label="Filtrar serviços por categoria">
          <button type="button" class="filter-chip is-active" data-filter="todos" role="tab" aria-selected="true">Todos (${services.length})</button>
          <button type="button" class="filter-chip" data-filter="corte-barba" role="tab" aria-selected="false">Corte &amp; Barba</button>
          ${hasEstetica ? '<button type="button" class="filter-chip" data-filter="estetica-quimica" role="tab" aria-selected="false">Estética &amp; Química</button>' : ""}
          ${hasExtras ? '<button type="button" class="filter-chip" data-filter="cuidados-extras" role="tab" aria-selected="false">Cuidados Extras</button>' : ""}
        </div>

        <div class="services-grid" id="services-grid"></div>

        <div class="selection-summary-bar" id="selection-summary-bar" hidden>
          <div class="summary-info">
            <span class="summary-count" id="summary-count">0 serviços selecionados</span>
            <span class="summary-names" id="summary-names"></span>
          </div>
          <div class="summary-metrics">
            <div class="metric-box">
              <span class="metric-label">Duração est.</span>
              <strong id="summary-duration">0 min</strong>
            </div>
            <div class="metric-box">
              <span class="metric-label">Valor</span>
              <strong class="text-yellow" id="summary-total">Sob consulta</strong>
            </div>
            <button type="button" class="btn btn-outline-subtle btn-sm" id="clear-selection-btn">Limpar</button>
            <button type="button" class="btn btn-primary" data-open-booking>Concluir Agendamento →</button>
          </div>
        </div>
      </div>
    </section>

    <section class="section section-surface" id="estrutura" aria-labelledby="ritual-title">
      <div class="container ritual-grid">
        <div class="ritual-media">
          <img src="${escapeHtml(assets.ritual)}" alt="Ambiente e atendimento na ${nome}" class="ritual-img">
          <div class="ritual-badge">
            <span class="badge-num">${ratingValue} ★</span>
            <span class="badge-txt">Experiência &amp; Cuidado</span>
          </div>
        </div>

        <div class="ritual-content">
          <span class="section-kicker">ESTRUTURA COMPLETA</span>
          <h2 id="ritual-title" class="section-title">MUITO ALÉM DA CADEIRA</h2>
          <p class="ritual-desc">
            Pensado para quem valoriza pontualidade, ambiente organizado e acabamento impecável — do corte do dia a dia ao cuidado completo da barba.
          </p>

          <div class="amenities-grid">
            <div class="amenity-card">
              <span class="amenity-icon" aria-hidden="true">⏱</span>
              <div>
                <strong>Hora Marcada</strong>
                <span>Praticidade pelo WhatsApp</span>
              </div>
            </div>
            <div class="amenity-card">
              <span class="amenity-icon" aria-hidden="true">✂</span>
              <div>
                <strong>Degradê &amp; Navalha</strong>
                <span>Acabamento no detalhe</span>
              </div>
            </div>
            <div class="amenity-card">
              <span class="amenity-icon" aria-hidden="true">📍</span>
              <div>
                <strong>Fácil Acesso</strong>
                <span>${local}</span>
              </div>
            </div>
            <div class="amenity-card">
              <span class="amenity-icon" aria-hidden="true">★</span>
              <div>
                <strong>${hasKids ? "Atende Crianças" : "Atendimento Direto"}</strong>
                <span>${hasKids ? "Corte infantil dedicado" : "Sem filas nem burocracia"}</span>
              </div>
            </div>
          </div>

          <div class="payment-strip">
            <span class="payment-label">Agendamento &amp; Contato:</span>
            <div class="payment-pills">
              <span>WhatsApp Direto</span>
              <span>Google Maps</span>
              ${igHref ? "<span>Instagram</span>" : ""}
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section" id="equipe" aria-labelledby="equipe-title">
      <div class="container">
        <div class="section-header">
          <div>
            <span class="section-kicker">ESPECIALIDADES</span>
            <h2 id="equipe-title" class="section-title">NOSSO ATENDIMENTO</h2>
          </div>
          <p class="section-lead">
            Escolha a especialidade desejada e já envie sua solicitação de horário direto para o WhatsApp da barbearia.
          </p>
        </div>

        <div class="team-grid team-grid-3">
          ${teamCards
            .map(
              (c) => `
          <article class="barber-card">
            <div class="barber-avatar-wrap">
              <img src="${escapeHtml(c.img)}" alt="${escapeHtml(c.title)} - ${nome}" class="barber-avatar" width="112" height="112">
            </div>
            <h3 class="barber-name">${escapeHtml(c.title)}</h3>
            <p class="barber-role">${escapeHtml(c.role)}</p>
            <button type="button" class="btn btn-outline-gold btn-sm btn-block" data-select-barber="${escapeHtml(c.title)}">
              Agendar Agora
            </button>
          </article>`
            )
            .join("")}
        </div>
      </div>
    </section>

    <section class="section section-surface" id="avaliacoes" aria-labelledby="avaliacoes-title">
      <div class="container">
        <div class="reviews-layout">
          <div class="rating-summary-card">
            <span class="section-kicker">REPUTAÇÃO NO GOOGLE</span>
            <div class="big-score">${ratingValue}</div>
            <div class="stars-row" aria-label="Avaliação no Google">★★★★★</div>
            <p class="rating-caption">
              ${reviewCount > 0 ? `${reviewCount} avaliações públicas verificadas no Google Maps.` : `Destaque em atendimento local na ${nome}.`}
            </p>
            <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="caption-link">
              Ver ficha no Google Maps →
            </a>
          </div>

          <div class="reviews-cards">
            <h2 id="avaliacoes-title" class="sr-only">Destaques da Barbearia</h2>
            <div class="products-photo-wrap">
              <img src="${escapeHtml(assets.shop)}" alt="Espaço interno e cadeiras da ${nome}" class="products-photo">
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section" id="localizacao" aria-labelledby="localizacao-title">
      <div class="container">
        <div class="section-header">
          <div>
            <span class="section-kicker">ONDE ESTAMOS</span>
            <h2 id="localizacao-title" class="section-title">${local}</h2>
          </div>
          <p class="section-lead">
            Confira o endereço oficial no mapa e trace sua rota ou fale direto no WhatsApp.
          </p>
        </div>

        <div class="location-grid">
          <div class="location-info-card">
            <div class="info-block">
              <span class="info-label">ENDEREÇO</span>
              <p class="info-value">${endereco}</p>
            </div>

            <div class="info-block">
              <span class="info-label">TELEFONE / WHATSAPP</span>
              <p class="info-value">
                <a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lead.whatsapp || "Falar no WhatsApp")}</a>
              </p>
            </div>

            <div class="info-block">
              <div class="hours-header">
                <span class="info-label">HORÁRIO ILUSTRATIVO</span>
                <span class="live-status-inline" id="location-live-status"></span>
              </div>
              <ul class="hours-list" id="hours-list">
                <li data-day="1"><span>Segunda-Feira</span><span>08:00 – 19:00</span></li>
                <li data-day="2"><span>Terça-Feira</span><span>08:00 – 19:00</span></li>
                <li data-day="3"><span>Quarta-Feira</span><span>08:00 – 19:00</span></li>
                <li data-day="4"><span>Quinta-Feira</span><span>08:00 – 19:00</span></li>
                <li data-day="5"><span>Sexta-Feira</span><span>08:00 – 19:00</span></li>
                <li data-day="6"><span>Sábado</span><span>08:00 – 19:00</span></li>
                <li data-day="0"><span>Domingo</span><span>08:00 – 12:00</span></li>
              </ul>
            </div>

            <div class="location-actions">
              <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block">
                Traçar Rota no Google Maps
              </a>
              <a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-gold btn-block">
                Chamar no WhatsApp
              </a>
            </div>
          </div>

          <div class="map-frame-wrap">
            <iframe
              title="Mapa de localização de ${nome}"
              src="${escapeHtml(mapsEmbedUrl)}"
              referrerpolicy="no-referrer-when-downgrade">
            </iframe>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-brand">
        <img src="${escapeHtml(assets.logo)}" alt="Logo ${nome}" width="40" height="40" class="brand-logo">
        <div>
          <strong>${nome}</strong>
          <span>${endereco} · Prévia não oficial personalizável</span>
        </div>
      </div>
      <div class="footer-links">
        <a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
        ${igHref ? `<a href="${escapeHtml(igHref)}" target="_blank" rel="noopener noreferrer">Instagram</a>` : ""}
        <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
      </div>
    </div>
  </footer>

  <div class="mobile-sticky-bar" id="mobile-sticky-bar">
    <div class="mobile-bar-info">
      <span class="mobile-bar-count" id="mobile-bar-count">Agende em 1 toque</span>
      <strong class="mobile-bar-total" id="mobile-bar-total">Seg–Dom · ${local}</strong>
    </div>
    <button type="button" class="btn btn-primary btn-sm" data-open-booking>
      Agendar no Zap
    </button>
  </div>

  <div class="modal-backdrop" id="booking-modal" hidden role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal-card">
      <div class="modal-header">
        <div>
          <span class="section-kicker">AGENDAMENTO RÁPIDO</span>
          <h2 id="modal-title" class="modal-title">FINALIZAR NO WHATSAPP</h2>
        </div>
        <button type="button" class="modal-close" id="close-booking-modal" aria-label="Fechar janela">✕</button>
      </div>

      <div class="modal-body">
        <div class="modal-field">
          <span class="field-label">Serviços selecionados</span>
          <div id="modal-selected-services" class="modal-selected-list"></div>
          <div class="quick-add-wrap">
            <span class="quick-add-label">Adicionar rápido:</span>
            <div class="quick-add-chips" id="quick-add-chips"></div>
          </div>
        </div>

        <div class="modal-row-2">
          <div class="modal-field">
            <label class="field-label" for="booking-barber">Preferência de atendimento</label>
            <select id="booking-barber" class="field-control">
              <option value="Atendimento na barbearia">Atendimento na barbearia</option>
              <option value="Corte & Degradê">Corte &amp; Degradê</option>
              <option value="Barba & Navalha">Barba &amp; Navalha</option>
              <option value="Atendimento Geral">Atendimento Geral</option>
            </select>
          </div>

          <div class="modal-field">
            <label class="field-label" for="booking-name">Seu nome (opcional)</label>
            <input type="text" id="booking-name" class="field-control" placeholder="Ex.: Lucas Silva" autocomplete="name">
          </div>
        </div>

        <div class="modal-field calendar-section">
          <div class="picker-header">
            <span class="field-label">Data desejada</span>
            <span class="picker-meta" id="selected-date-label"></span>
          </div>
          <div class="calendar-box">
            <div class="calendar-nav">
              <button type="button" class="cal-nav-btn" id="cal-prev" aria-label="Mês anterior">‹</button>
              <strong class="cal-month-label" id="cal-month-label"></strong>
              <button type="button" class="cal-nav-btn" id="cal-next" aria-label="Próximo mês">›</button>
            </div>
            <div class="calendar-weekdays" aria-hidden="true">
              <span>Dom</span>
              <span>Seg</span>
              <span>Ter</span>
              <span>Qua</span>
              <span>Qui</span>
              <span>Sex</span>
              <span>Sáb</span>
            </div>
            <div class="calendar-grid" id="calendar-grid" role="grid" aria-label="Calendário de agendamento"></div>
          </div>
        </div>

        <div class="modal-field timeslots-section">
          <div class="picker-header">
            <span class="field-label">Horário desejado</span>
            <span class="picker-meta" id="timeslots-meta"></span>
          </div>
          <div class="timeslots-grid" id="timeslots-grid"></div>
        </div>

        <div class="modal-summary-box">
          <div>
            <span>Resumo estimado</span>
            <strong id="modal-duration-total">0 min</strong>
          </div>
          <div class="modal-price-box">
            <span>Valor</span>
            <strong class="text-yellow" id="modal-price-total">Sob consulta</strong>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <a id="confirm-whatsapp-link" href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-lg btn-block">
          Confirmar pelo WhatsApp
        </a>
        <p class="modal-alt-note">Seu horário é confirmado diretamente no WhatsApp oficial da barbearia.</p>
      </div>
    </div>
  </div>

  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

export function detectDeliverySubtype(lead) {
  const blob = [lead?.nome, lead?.subnicho, lead?.reviews_text]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  const hasPizza = /(pizzaria|pizza|forno|massa|calabresa)/.test(blob);
  const hasBurger = /(hamburgueria|hamburguer|burger|burguer|smash|brasa)/.test(blob);
  if (hasPizza && !hasBurger) return "pizza";
  if (hasBurger && !hasPizza) return "burger";
  return "mixed";
}

function getNeighborhoodSuggestions(cidade) {
  const c = String(cidade || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  if (c.includes("igarassu")) {
    return ["Centro", "Cruz de Rebouças", "Saramandaia", "Tabatinga", "Sítio Histórico", "Agamenon"];
  }
  if (c.includes("paulista")) {
    return ["Centro", "Janga", "Maranguape I", "Pau Amarelo", "Nossa Senhora do Ó", "Arthur Lundgren"];
  }
  return ["Centro", "Caetés I", "Caetés II", "Timbó", "Matinha", "Planalto"];
}

export function buildDeliveryMenuForLead(lead, menuImages = {}) {
  const subtype = detectDeliverySubtype(lead);
  const img = (name, fallback) => menuImages[name] || fallback || "./assets/hero-pizza.jpg";

  const categories = [
    { id: "combos", label: "Mais Pedidos & Combos" },
    ...(subtype === "pizza" || subtype === "mixed"
      ? [{ id: "pizzas", label: "Pizzas Tradicionais & Especiais" }]
      : []),
    ...(subtype === "burger" || subtype === "mixed"
      ? [{ id: "burgers", label: "Hambúrgueres Artesanais" }]
      : []),
    { id: "bebidas", label: "Bebidas & Sobremesas" },
  ];

  const items = [];

  if (subtype === "pizza") {
    items.push(
      {
        id: "combo-familia-pizza",
        category: "combos",
        name: "Combo Família (Pizza G + Refri 2L)",
        description: "1 Pizza Grande (8 fatias, até 2 sabores) + Refrigerante 2L bem gelado.",
        price: 54.9,
        badge: "Mais Pedido",
        image: img("pizza-calabresa.jpg"),
      },
      {
        id: "combo-casal-pizza",
        category: "combos",
        name: "Combo Casal (Pizza M + Borda)",
        description: "1 Pizza Média (6 fatias) com borda recheada de catupiry ou cheddar.",
        price: 42.9,
        badge: "Oferta",
        image: img("pizza-frango.jpg"),
      }
    );
  } else {
    items.push(
      {
        id: "combo-artesanal",
        category: "combos",
        name: "Combo Brasa + Fritas + Refri",
        description: "Burger artesanal 160g no brioche + porção individual de batata rústica + lata 350ml.",
        price: 36.9,
        badge: "Mais Pedido",
        image: img("combo-box.jpg"),
      },
      {
        id: "combo-duplo",
        category: "combos",
        name: "Combo Duplo para 2 Pessoas",
        description: "2 Cheeseburgers clássicos + 2 batatas crocantes + 2 refrigerantes lata.",
        price: 62.9,
        badge: "Ideal pra dividir",
        image: img("burger-duplo.jpg"),
      }
    );
  }

  if (subtype === "pizza" || subtype === "mixed") {
    items.push(
      {
        id: "pizza-calabresa",
        category: "pizzas",
        name: "Pizza Calabresa Acebolada (G)",
        description: "Molho de tomate artesanal, mussarela derretida, calabresa defumada, cebola roxa e orégano.",
        price: 44.9,
        badge: "Clássica",
        image: img("pizza-calabresa.jpg"),
      },
      {
        id: "pizza-frango-catupiry",
        category: "pizzas",
        name: "Pizza Frango com Catupiry (G)",
        description: "Frango desfiado temperado na casa, cobertura generosa de catupiry gratinado e azeitonas.",
        price: 47.9,
        badge: "Mais Pedido",
        image: img("pizza-frango.jpg"),
      },
      {
        id: "pizza-margherita",
        category: "pizzas",
        name: "Pizza Margherita / 4 Queijos (G)",
        description: "Mussarela especial, parmesão, provolone, manjericão fresco e fio de azeite extra virgem.",
        price: 46.9,
        badge: null,
        image: img("pizza-margherita.jpg"),
      },
      {
        id: "pizza-carne-sol",
        category: "pizzas",
        name: "Pizza Nordestina Carne de Sol (G)",
        description: "Carne de sol desfiada na manteiga da terra, cubos de queijo coalho dourado e cebola caramelizada.",
        price: 52.9,
        badge: "Especial da Casa",
        image: img("pizza-especial.jpg"),
      }
    );
  }

  if (subtype === "burger" || subtype === "mixed") {
    items.push(
      {
        id: "burger-classic",
        category: "burgers",
        name: "Classic Smash Cheddar",
        description: "Pão brioche selado na manteiga, blend bovino 150g, cheddar cremoso, alface, tomate e molho da casa.",
        price: 24.9,
        badge: "Mais Pedido",
        image: img("burger-classic.jpg"),
      },
      {
        id: "burger-duplo-bacon",
        category: "burgers",
        name: "Double Smash Bacon",
        description: "Dois blends 120g prensados na chapa, dobro de cheddar, bacon crocante e cebola caramelizada.",
        price: 31.9,
        badge: "Campeão",
        image: img("burger-duplo.jpg"),
      },
      {
        id: "burger-crispy-chicken",
        category: "burgers",
        name: "Crispy Chicken Especial",
        description: "Filé de frango empanado super crocante, alface americana e maionese de ervas no brioche.",
        price: 26.9,
        badge: null,
        image: img("burger-frango.jpg"),
      }
    );
  }

  items.push(
    {
      id: "refri-lata",
      category: "bebidas",
      name: "Refrigerante Lata 350ml",
      description: "Coca-Cola, Guaraná Antarctica ou Sprite bem gelado.",
      price: 6.5,
      badge: null,
      image: img("bebida-refri.jpg"),
    },
    {
      id: "refri-1l",
      category: "bebidas",
      name: "Refrigerante 1 Litro",
      description: "Ideal para acompanhar seu combo ou pizza em família.",
      price: 11.0,
      badge: null,
      image: img("bebida-refri.jpg"),
    },
    {
      id: "brownie-sorvete",
      category: "bebidas",
      name: "Brownie Quente com Calda",
      description: "Brownie artesanal de chocolate meio amargo com ganache cremosa.",
      price: 16.9,
      badge: "Sobremesa",
      image: img("sobremesa-doce.jpg"),
    }
  );

  return { subtype, categories, items };
}

function buildDeliveryDemoHtml({
  lead,
  palette,
  assets,
  menu,
  mapsQueryUrl,
  mapsEmbedUrl,
  waDirectUrl,
}) {
  const nome = escapeHtml(lead.nome);
  const local = escapeHtml([lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(", ") || "Delivery Local");
  const endereco = escapeHtml(lead.endereco || local);
  const hasRating = lead.rating !== null && lead.rating !== undefined && Number(lead.rating) > 0;
  const ratingValue = hasRating ? Number(lead.rating).toFixed(1) : "4.8";
  const reviewCount = Number(lead.review_count || 0);
  const deliveryTime = "30–45 min";

  const ldJson = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: lead.nome,
    servesCuisine: menu.subtype === "pizza" ? "Pizza" : menu.subtype === "burger" ? "Hamburguer" : "Pizza e Hamburguer",
    telephone: lead.whatsapp || undefined,
    address: lead.endereco
      ? {
          "@type": "PostalAddress",
          streetAddress: lead.endereco,
          addressLocality: lead.cidade || undefined,
          addressRegion: lead.estado || "PE",
          addressCountry: "BR",
        }
      : undefined,
  };
  if (hasRating && reviewCount > 0) {
    ldJson.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: String(lead.rating),
      reviewCount: String(reviewCount),
    };
  }

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${nome} — Cardápio Digital (Prévia)</title>
  <meta name="description" content="Peça direto no WhatsApp da ${nome}${lead.cidade ? ` em ${escapeHtml(lead.cidade)}` : ""} sem taxas de aplicativo.">
  <meta name="theme-color" content="#0E0B0A">

  <link rel="icon" href="${escapeHtml(assets.logo)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Oswald:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="./styles.css">
  <link rel="stylesheet" href="./brand-theme.css">

  <script type="application/ld+json">${serializeJsonLd(ldJson)}</script>
</head>
<body>
  <div class="demo-preview-bar">
    <strong>PRÉVIA ILUSTRATIVA PERSONALIZÁVEL</strong> · Cardápio demonstrativo adaptável com os itens, fotos e preços reais da ${nome}.
  </div>

  <header class="site-header" id="topo">
    <div class="container header-inner">
      <a href="#topo" class="brand-lockup">
        <img src="${escapeHtml(assets.logo)}" alt="Emblema ${nome}" class="brand-logo" width="42" height="42">
        <span class="brand-text">
          <span class="brand-name">${nome}</span>
          <span class="brand-sub">${local}</span>
        </span>
      </a>

      <div class="header-meta">
        <span class="status-pill hide-mobile">
          <span class="status-dot" aria-hidden="true"></span>
          Entrega ${deliveryTime}
        </span>
        <span class="status-pill hide-mobile">★ ${ratingValue}</span>
        <button type="button" class="btn btn-primary btn-sm" id="header-cart-btn">
          Carrinho
        </button>
      </div>
    </div>
  </header>

  <main>
    <section class="hero">
      <div class="hero-backdrop" aria-hidden="true">
        <img src="${escapeHtml(assets.hero)}" alt="" class="hero-bg-img">
        <div class="hero-vignette"></div>
      </div>

      <div class="hero-content">
        <div>
          <div class="hero-badges">
            <span class="hero-badge accent">★ ${ratingValue}${reviewCount > 0 ? ` (${reviewCount} avaliações no Google)` : ""}</span>
            <span class="hero-badge">🛵 Entrega estimada: ${deliveryTime}</span>
            <span class="hero-badge">⚡ Pedido direto no WhatsApp · Sem taxas de app</span>
          </div>
          <h1 class="hero-title">
            PEÇA DIRETO NA <span>${nome}</span> SEM TAXAS DE APLICATIVO.
          </h1>
          <p class="hero-subtitle">
            Monte seu pedido em segundos no cardápio digital, informe seu endereço e forma de pagamento e envie a comanda pronta direto para o nosso WhatsApp.
          </p>
          <div class="hero-ctas">
            <a href="#cardapio" class="btn btn-primary btn-lg">Ver Cardápio Completo</a>
            <a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-lg">Falar no WhatsApp</a>
          </div>
        </div>

        <div class="hero-info-card">
          <div class="info-stat">
            <strong>${ratingValue} ★</strong>
            <span>Avaliação Google</span>
          </div>
          <div class="info-stat">
            <strong>${deliveryTime}</strong>
            <span>Tempo médio</span>
          </div>
          <div class="info-stat">
            <strong>Pix / Cartão</strong>
            <span>Ou Dinheiro + Troco</span>
          </div>
          <div class="info-stat">
            <strong>Sem Cadastro</strong>
            <span>Direto no WhatsApp</span>
          </div>
        </div>
      </div>
    </section>

    <div class="menu-controls" id="cardapio">
      <div class="container controls-inner">
        <div class="category-tabs" id="category-tabs" role="tablist" aria-label="Categorias do cardápio"></div>
        <div class="search-box">
          <input type="search" id="menu-search" class="search-input" placeholder="Buscar sabor ou bebida..." aria-label="Buscar no cardápio">
        </div>
      </div>
    </div>

    <div class="container" id="menu-sections"></div>

    <section class="location-section" id="localizacao">
      <div class="container location-grid">
        <div class="location-card">
          <div>
            <span class="field-label">ONDE ESTAMOS</span>
            <h2 style="margin:4px 0 6px;">${nome}</h2>
            <p style="margin:0; color:var(--muted); font-size:14px;">${endereco}</p>
          </div>
          <div>
            <span class="field-label">HORÁRIO ILUSTRATIVO DE ATENDIMENTO</span>
            <p style="margin:4px 0 0; font-size:14px;">Terça a Domingo · 18:00 às 23:30</p>
          </div>
          <div>
            <span class="field-label">WHATSAPP OFICIAL</span>
            <p style="margin:4px 0 0; font-size:14px;">${escapeHtml(lead.whatsapp || "Atendimento direto")}</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:auto;">
            <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">Ver no Google Maps</a>
            <a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Abrir WhatsApp</a>
          </div>
        </div>

        <div class="map-frame">
          <iframe
            title="Mapa de ${nome}"
            src="${escapeHtml(mapsEmbedUrl)}"
            referrerpolicy="no-referrer-when-downgrade">
          </iframe>
        </div>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <span><strong>${nome}</strong> · ${endereco}</span>
      <span>PRÉVIA ILUSTRATIVA PERSONALIZÁVEL · Cardápio demonstrativo</span>
    </div>
  </footer>

  <div class="cart-bar" id="cart-bar">
    <div class="cart-bar-inner">
      <div class="cart-bar-meta">
        <span id="cart-bar-count">Seu carrinho está vazio</span>
        <strong id="cart-bar-total">R$ 0,00</strong>
      </div>
      <button type="button" class="btn btn-primary" id="open-checkout-btn">Ver Carrinho</button>
    </div>
  </div>

  <div class="modal-backdrop" id="checkout-modal" hidden role="dialog" aria-modal="true" aria-labelledby="checkout-title">
    <div class="modal-card">
      <div class="modal-header">
        <div>
          <span class="field-label">CHECKOUT RÁPIDO · SEM CADASTRO</span>
          <h2 id="checkout-title">Finalizar Pedido</h2>
        </div>
        <button type="button" class="modal-close" id="close-checkout-modal" aria-label="Fechar">✕</button>
      </div>

      <div class="modal-body">
        <div class="field-group">
          <span class="field-label">1. Resumo dos Itens</span>
          <div class="cart-items-list" id="checkout-items-list"></div>
        </div>

        <div class="field-group">
          <label class="field-label" for="order-customer-name">Seu Nome (opcional)</label>
          <input type="text" id="order-customer-name" class="field-control" placeholder="Ex.: João Pedro" autocomplete="name">
        </div>

        <div class="field-group">
          <span class="field-label">2. Tipo de Pedido</span>
          <div class="choice-grid">
            <button type="button" class="choice-btn is-selected" data-order-type="delivery">
              🛵 Entrega (Delivery)
              <small>Receba no seu endereço</small>
            </button>
            <button type="button" class="choice-btn" data-order-type="pickup">
              🏪 Retirada no Balcão
              <small>Retire sem taxa de entrega</small>
            </button>
          </div>
          <div class="info-callout" id="pickup-note" hidden>
            Retirada no endereço: ${endereco}. Avisaremos pelo WhatsApp assim que estiver pronto.
          </div>
        </div>

        <div class="field-group" id="delivery-address-section">
          <span class="field-label">3. Endereço de Entrega</span>
          <div class="grid-2">
            <input type="text" id="addr-street" class="field-control" placeholder="Rua / Avenida *" autocomplete="street-address">
            <input type="text" id="addr-number" class="field-control" placeholder="Número *">
          </div>
          <input type="text" id="addr-bairro" class="field-control" list="bairros-datalist" placeholder="Bairro *">
          <datalist id="bairros-datalist"></datalist>
          <div class="neighborhood-chips" id="bairro-chips"></div>
          <input type="text" id="addr-comp" class="field-control" placeholder="Complemento / Ponto de Referência (ex.: casa verde, próx. ao mercado)">
        </div>

        <div class="field-group">
          <span class="field-label">4. Forma de Pagamento</span>
          <div class="choice-grid cols-3">
            <button type="button" class="choice-btn is-selected" data-payment="pix">
              Pix
              <small>Chave na confirmação</small>
            </button>
            <button type="button" class="choice-btn" data-payment="cartao">
              Cartão
              <small>Maquininha na entrega</small>
            </button>
            <button type="button" class="choice-btn" data-payment="dinheiro">
              Dinheiro
              <small>Informe o troco</small>
            </button>
          </div>
          <div class="info-callout" id="pix-note">
            Ao enviar o pedido no WhatsApp, nossa equipe envia a chave Pix para confirmação imediata.
          </div>
          <div class="field-group" id="cash-change-group" hidden>
            <label class="field-label" for="cash-change-input">Troco para quanto? (opcional)</label>
            <input type="text" id="cash-change-input" class="field-control" placeholder="Ex.: R$ 50,00 ou R$ 100,00">
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="order-notes">5. Observações do Pedido (opcional)</label>
          <textarea id="order-notes" class="field-control" rows="2" placeholder="Ex.: sem cebola, capricha no molho, mandar sachês..."></textarea>
        </div>

        <div class="checkout-error" id="checkout-error" role="alert"></div>
      </div>

      <div class="modal-footer">
        <div class="total-row">
          <span>Total dos itens</span>
          <strong id="checkout-total-value">R$ 0,00</strong>
        </div>
        <button type="button" class="btn btn-primary btn-lg btn-block" id="finish-whatsapp-btn">
          Finalizar Pedido no WhatsApp →
        </button>
      </div>
    </div>
  </div>

  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

/**
 * Generates a responsive, non-official demo site in sites/demo-<slug>/ for barbershop or delivery leads.
 */
export async function buildDemoForLead({ db, workspaceRoot, leadId, playbook = {}, fetchFn = fetch }) {
  const lead = getLeadById(db, leadId);
  if (!lead) {
    return { ok: false, error: "lead_not_found" };
  }
  if (!lead.qualified || lead.opt_out || !isSupportedLead(lead)) {
    return {
      ok: false,
      error: "lead_not_qualified",
      message: "Demonstração bloqueada: apenas leads qualificados e ativos dos nichos suportados podem gerar demo.",
    };
  }

  // Preserve existing hand-crafted pilot site (e.g. barbearia-matheus-correia) untouched
  const directSiteDir = path.join(workspaceRoot, "sites", lead.id);
  if (fs.existsSync(path.join(directSiteDir, "index.html"))) {
    const previewUrl = `/demos/${lead.id}/`;
    const updated = updateLeadState(db, lead.id, {
      demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
      demo_url: lead.demo_url || previewUrl,
      stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
    });
    return { ok: true, preservedExisting: true, dir: directSiteDir, demoUrl: updated.demo_url, lead: updated };
  }

  const niche = lead.niche === "delivery" ? "delivery" : detectLeadNiche(lead) || "barbearia";
  if (niche === "delivery") {
    return buildDeliveryDemoForLead({ db, workspaceRoot, lead, playbook, fetchFn });
  }

  const templateDir = path.join(workspaceRoot, "templates", "barbearia-padrao");
  const templateCss = path.join(templateDir, "styles.css");
  const templateJs = path.join(templateDir, "script.js");
  if (!fs.existsSync(templateCss) || !fs.existsSync(templateJs)) {
    return { ok: false, error: "template_missing", message: "Template templates/barbearia-padrao não encontrado." };
  }

  const demoFolderName = lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`;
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

  const palette = visual.palette;
  const workerName = sanitizeWorkerName(lead.id);
  const queryAddr = encodeURIComponent(lead.endereco || `${lead.nome}, ${lead.cidade || "PE"}`);
  const mapsQueryUrl = `https://www.google.com/maps/search/?api=1&query=${queryAddr}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${queryAddr}&z=16&output=embed`;
  const digits = String(lead.whatsapp_digits || "").replace(/\D/g, "");
  const waDirectUrl = digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(`Olá! Gostaria de agendar um horário na ${lead.nome}.`)}`
    : "#";

  const dossieDraft = [lead.motivo_selecao, lead.reviews_text].filter(Boolean).join("\n");
  const services = filterServicesForLead(lead, dossieDraft);
  const localShort = [lead.bairro, lead.cidade].filter(Boolean).join(", ") || "Atendimento Local";

  const demoConfig = {
    nome: lead.nome,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    localShort,
    whatsappDigits: digits,
    palette,
    services,
  };

  fs.writeFileSync(path.join(demoDir, "styles.css"), fs.readFileSync(templateCss));
  fs.writeFileSync(path.join(demoDir, "script.js"), fs.readFileSync(templateJs));
  fs.writeFileSync(path.join(demoDir, "brand-theme.css"), buildBrandThemeCss(palette), "utf8");
  fs.writeFileSync(path.join(assetsDir, "emblem.svg"), generateMonogramSvg(lead.nome, palette), "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.json"), `${JSON.stringify(demoConfig, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.js"), `window.DEMO_CONFIG = ${JSON.stringify(demoConfig)};\n`, "utf8");

  const html = buildDemoHtml({
    lead,
    palette,
    assets: visual.assets,
    services,
    mapsQueryUrl,
    mapsEmbedUrl,
    waDirectUrl,
  });
  fs.writeFileSync(path.join(demoDir, "index.html"), html, "utf8");

  const headers = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-src https://maps.google.com https://www.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests
`;
  fs.writeFileSync(path.join(demoDir, "_headers"), headers, "utf8");

  const assetsIgnore = `/dossie.md
/demo-config.json
/cloudflare.config.ts
/.assetsignore
/package.json
/package-lock.json
/tsconfig.json
/node_modules
/.cloudflare
/.env*
/.git*
`;
  fs.writeFileSync(path.join(demoDir, ".assetsignore"), assetsIgnore, "utf8");

  const today = new Date().toISOString().slice(0, 10);
  const cfConfig = `import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "${workerName}",
    compatibilityDate: "${today}",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
`;
  fs.writeFileSync(path.join(demoDir, "cloudflare.config.ts"), cfConfig, "utf8");

  const dossieContent = `# Dossiê Comercial — ${lead.nome}

- **Cidade / Bairro:** ${[lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(" · ") || "-"}
- **Endereço:** ${lead.endereco || "-"}
- **WhatsApp:** ${lead.whatsapp || "-"}
- **Instagram:** ${lead.instagram || "-"}
- **Fonte dos dados:** ${lead.fonte_dados || "-"}
- **Paleta aplicada:** ${palette.name} (${palette.accent})
- **Fotos reais usadas:** ${visual.realPhotoCount} (fallback IA: ${visual.usedAiFallback ? "sim" : "não"})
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
    message: `Demo Matheus-blueprint gerada em sites/${demoFolderName} (${palette.name} ${palette.accent}, ${visual.realPhotoCount} fotos reais).`,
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

async function buildDeliveryDemoForLead({ db, workspaceRoot, lead, playbook = {}, fetchFn = fetch }) {
  const templateDir = path.join(workspaceRoot, "templates", "delivery-padrao");
  const templateCss = path.join(templateDir, "styles.css");
  const templateJs = path.join(templateDir, "script.js");
  if (!fs.existsSync(templateCss) || !fs.existsSync(templateJs)) {
    return { ok: false, error: "template_missing", message: "Template templates/delivery-padrao não encontrado." };
  }

  const demoFolderName = lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`;
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const assetsDir = path.join(demoDir, "assets");
  const aiBankDir = path.join(workspaceRoot, "automation", "assets", "ai-delivery");
  fs.mkdirSync(assetsDir, { recursive: true });

  const visual = await prepareLeadVisualAssets({
    lead,
    demoAssetsDir: assetsDir,
    aiBankDir,
    niche: "delivery",
    fetchFn,
  });

  const palette = visual.palette;
  const workerName = sanitizeWorkerName(lead.id);
  const queryAddr = encodeURIComponent(lead.endereco || `${lead.nome}, ${lead.cidade || "PE"}`);
  const mapsQueryUrl = `https://www.google.com/maps/search/?api=1&query=${queryAddr}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${queryAddr}&z=16&output=embed`;
  const digits = lead.whatsapp_jid
    ? String(lead.whatsapp_jid).split("@")[0].replace(/\D/g, "")
    : String(lead.whatsapp_digits || "").replace(/\D/g, "");
  const waDirectUrl = digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(`Olá! Quero fazer um pedido na ${lead.nome}.`)}`
    : "#";

  const menu = buildDeliveryMenuForLead(lead, visual.assets.menuImages);
  const localShort = [lead.bairro, lead.cidade].filter(Boolean).join(", ") || "Delivery Local";

  const demoConfig = {
    nome: lead.nome,
    niche: "delivery",
    subtype: menu.subtype,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    localShort,
    whatsappDigits: digits,
    deliveryTime: "30–45 min",
    neighborhoods: getNeighborhoodSuggestions(lead.cidade),
    palette,
    categories: menu.categories,
    items: menu.items,
  };

  fs.writeFileSync(path.join(demoDir, "styles.css"), fs.readFileSync(templateCss));
  fs.writeFileSync(path.join(demoDir, "script.js"), fs.readFileSync(templateJs));
  fs.writeFileSync(path.join(demoDir, "brand-theme.css"), buildBrandThemeCss(palette), "utf8");
  fs.writeFileSync(path.join(assetsDir, "emblem.svg"), generateMonogramSvg(lead.nome, palette), "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.json"), `${JSON.stringify(demoConfig, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.js"), `window.DEMO_CONFIG = ${JSON.stringify(demoConfig)};\n`, "utf8");

  const html = buildDeliveryDemoHtml({
    lead,
    palette,
    assets: visual.assets,
    menu,
    mapsQueryUrl,
    mapsEmbedUrl,
    waDirectUrl,
  });
  fs.writeFileSync(path.join(demoDir, "index.html"), html, "utf8");

  const headers = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-src https://maps.google.com https://www.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests
`;
  fs.writeFileSync(path.join(demoDir, "_headers"), headers, "utf8");

  const assetsIgnore = `/dossie.md
/demo-config.json
/cloudflare.config.ts
/.assetsignore
/package.json
/package-lock.json
/tsconfig.json
/node_modules
/.cloudflare
/.env*
/.git*
`;
  fs.writeFileSync(path.join(demoDir, ".assetsignore"), assetsIgnore, "utf8");

  const today = new Date().toISOString().slice(0, 10);
  const cfConfig = `import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "${workerName}",
    compatibilityDate: "${today}",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
`;
  fs.writeFileSync(path.join(demoDir, "cloudflare.config.ts"), cfConfig, "utf8");

  const dossieContent = `# Dossiê Comercial (Delivery) — ${lead.nome}

- **Cidade / Bairro:** ${[lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(" · ") || "-"}
- **Endereço:** ${lead.endereco || "-"}
- **WhatsApp:** ${lead.whatsapp || "-"} (${digits || "-"})
- **Instagram:** ${lead.instagram || "-"}
- **Fonte dos dados:** ${lead.fonte_dados || "-"}
- **Paleta aplicada:** ${palette.name} (${palette.accent})
- **Itens de cardápio (${menu.items.length}):** ${menu.items.map((i) => i.name).join(", ")}
- **Status da demo:** Cardápio digital demonstrativo gerado em \`sites/${demoFolderName}\`
`;
  fs.writeFileSync(path.join(demoDir, "dossie.md"), dossieContent, "utf8");

  const previewUrl =
    lead.demo_status === "publicada" && lead.demo_url && /^https?:\/\//i.test(lead.demo_url)
      ? lead.demo_url
      : `/demos/${demoFolderName}/`;
  const dossieRel = path.posix.join("sites", demoFolderName, "dossie.md");
  const demoCost = Number(playbook?.custos_estimados?.por_demo_brl ?? 0.5);

  const patch = {
    niche: "delivery",
    demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
    demo_url: previewUrl,
    dossie_path: dossieRel,
    brand_accent: palette.accent,
    proposal_package: "cardapio_digital",
    stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
    estimated_cost_brl: Number((Number(lead.estimated_cost_brl || 0) + demoCost).toFixed(2)),
  };

  if (lead.proposal_status === "rascunho" || lead.proposal_status === "pendente_aprovacao") {
    patch.proposal_text = buildPersonalizedProposal(
      { ...lead, niche: "delivery", demo_url: previewUrl },
      dossieContent,
      playbook,
      "cardapio_digital"
    );
  }

  const updated = updateLeadState(db, lead.id, patch);
  addAuditLog(db, {
    level: "info",
    category: "demo_builder",
    lead_id: lead.id,
    message: `Cardápio digital delivery gerado em sites/${demoFolderName} (${palette.name} ${palette.accent}, ${menu.items.length} itens).`,
  });

  return {
    ok: true,
    preservedExisting: false,
    dir: demoDir,
    demoFolderName,
    demoUrl: previewUrl,
    palette,
    realPhotoCount: visual.realPhotoCount,
    servicesCount: menu.items.length,
    lead: updated,
  };
}

function stagePublicDemoFiles(demoDir, stageDir) {
  const allowedTopFiles = [
    "index.html",
    "styles.css",
    "brand-theme.css",
    "script.js",
    "demo-config.js",
    "_headers",
  ];
  const stagedFiles = [];
  for (const file of allowedTopFiles) {
    const src = path.join(demoDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageDir, file));
      stagedFiles.push(file);
    }
  }
  const assetsSrc = path.join(demoDir, "assets");
  if (fs.existsSync(assetsSrc)) {
    const assetsDst = path.join(stageDir, "assets");
    fs.mkdirSync(assetsDst, { recursive: true });
    for (const entry of fs.readdirSync(assetsSrc, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      fs.copyFileSync(path.join(assetsSrc, entry.name), path.join(assetsDst, entry.name));
      stagedFiles.push(`assets/${entry.name}`);
    }
  }
  return stagedFiles;
}

async function ensureCloudflarePagesProject({ accountId, apiToken, projectName }) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: projectName,
        production_branch: "main",
      }),
      signal: AbortSignal.timeout(15000),
    }
  );
  if (res.ok || res.status === 409) {
    return { ok: true };
  }
  const text = await res.text();
  if (/already exists/i.test(text)) {
    return { ok: true };
  }
  throw new Error(`Cloudflare Pages project create HTTP ${res.status}: ${text}`);
}

/**
 * Replaces relative /demos/.../ paths or previous *.pages.dev URLs inside proposal_text with canonical publicUrl.
 */
export function replaceDemoUrlInProposal(proposalText, { projectName = "", publicUrl } = {}) {
  const raw = String(proposalText || "").trim();
  if (!raw || !publicUrl) return raw;

  let next = raw.replace(/\/demos\/[a-z0-9-_]+\/?/gi, publicUrl);
  if (projectName) {
    const escaped = projectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    next = next.replace(new RegExp(`https:\\/\\/(?:[a-z0-9-]+\\.)?${escaped}\\.pages\\.dev\\/?`, "gi"), publicUrl);
  }
  next = next.replace(/\(link da demonstração em preparo\)/gi, publicUrl);
  return next;
}

/**
 * Safely updates demo_url / public_url / proposal_text in prospects/leads.json when the lead exists there.
 */
export function syncPublicUrlToLeadsJson(workspaceRoot, { leadId, publicUrl, proposalText = "" }) {
  if (!workspaceRoot || !leadId || !publicUrl) return false;
  const leadsJsonPath = path.join(workspaceRoot, "prospects", "leads.json");
  if (!fs.existsSync(leadsJsonPath)) return false;

  try {
    const raw = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
    const items = Array.isArray(raw?.leads) ? raw.leads : [];
    const target = items.find((item) => item?.id === leadId);
    if (!target) return false;

    target.demo_url = publicUrl;
    target.public_url = publicUrl;
    if (proposalText) {
      target.proposal_text = proposalText;
    }
    raw.atualizado_em = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(leadsJsonPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a lead and its generated/pilot demo directory from either lead.id or demo folder slug.
 */
export function resolveLeadAndDemoDir(db, workspaceRoot, leadIdOrSlug) {
  const clean = String(leadIdOrSlug || "").replace(/^\/+|\/+$/g, "");
  let lead = getLeadById(db, clean);
  if (!lead && clean.startsWith("demo-")) {
    lead = getLeadById(db, clean.slice(5));
  }

  const candidates = [
    path.join(workspaceRoot, "sites", clean),
    path.join(workspaceRoot, "demos", clean),
  ];
  if (lead) {
    candidates.unshift(
      path.join(workspaceRoot, "sites", lead.id),
      path.join(workspaceRoot, "sites", lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`),
      path.join(workspaceRoot, "demos", lead.id),
      path.join(workspaceRoot, "demos", lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`)
    );
  }

  const demoDir = candidates.find((dir) => fs.existsSync(path.join(dir, "index.html"))) || candidates[0];
  return { lead, demoDir, cleanSlug: clean };
}

/**
 * Stages only public assets and deploys a barbershop demo to Cloudflare Pages
 * using CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
 */
export async function publishDemoToCloudflarePages({
  db,
  workspaceRoot,
  leadId = "",
  slug = "",
  apiToken = "",
  accountId = "",
  dryRun = false,
}) {
  const lookupKey = leadId || slug;
  const { lead, demoDir, cleanSlug } = resolveLeadAndDemoDir(db, workspaceRoot, lookupKey);
  if (!lead && !fs.existsSync(path.join(demoDir, "index.html"))) {
    return { ok: false, error: "lead_not_found" };
  }

  if (!fs.existsSync(path.join(demoDir, "index.html"))) {
    return {
      ok: false,
      error: "demo_not_generated",
      message: "Gere a demonstração antes de validar/publicar na Cloudflare Pages.",
    };
  }

  const staticChecks = {
    hasIndex: fs.existsSync(path.join(demoDir, "index.html")),
    hasHeaders: fs.existsSync(path.join(demoDir, "_headers")),
    hasAssetsIgnore: fs.existsSync(path.join(demoDir, ".assetsignore")),
  };

  const baseId = lead?.id || cleanSlug;
  const projectName = (baseId.startsWith("demo-") ? sanitizeWorkerName(baseId.slice(5)) : sanitizeWorkerName(baseId))
    .slice(0, 58)
    .replace(/-+$/g, "");
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-pages-stage-"));

  try {
    const stagedFiles = stagePublicDemoFiles(demoDir, stageDir);

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        projectName,
        stagedFiles,
        staticChecks,
        dossieExcluded: !fs.existsSync(path.join(stageDir, "dossie.md")),
        configExcluded: !fs.existsSync(path.join(stageDir, "demo-config.json")),
        needsConfig: !apiToken || !accountId,
        message:
          !apiToken || !accountId
            ? "Staging validado localmente. Configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env para publicar na Cloudflare Pages."
            : "Staging validado e pronto para publicação na Cloudflare Pages.",
      };
    }

    if (!apiToken || !accountId) {
      return {
        ok: false,
        needsConfig: true,
        projectName,
        staticChecks,
        message: "Configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env para publicar na Cloudflare Pages.",
      };
    }

    await ensureCloudflarePagesProject({ accountId, apiToken, projectName });

    const wranglerBin = path.join(
      workspaceRoot,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "wrangler.cmd" : "wrangler"
    );
    const cmd = fs.existsSync(wranglerBin)
      ? wranglerBin
      : process.platform === "win32"
        ? "npx.cmd"
        : "npx";
    const args = fs.existsSync(wranglerBin)
      ? ["pages", "deploy", stageDir, "--project-name", projectName, "--branch", "main", "--commit-dirty=true"]
      : ["wrangler", "pages", "deploy", stageDir, "--project-name", projectName, "--branch", "main", "--commit-dirty=true"];

    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: stageDir,
      timeout: 60000,
      shell: process.platform === "win32",
      env: {
        ...process.env,
        CLOUDFLARE_API_TOKEN: apiToken,
        CLOUDFLARE_ACCOUNT_ID: accountId,
      },
    });

    const combined = `${stdout || ""}\n${stderr || ""}`;
    const pagesMatch = combined.match(/https:\/\/[a-z0-9.-]+\.pages\.dev/i);
    const deploymentUrl = pagesMatch?.[0] || `https://${projectName}.pages.dev`;
    const publicUrl = `https://${projectName}.pages.dev`;

    let updated = lead;
    if (lead) {
      const nextProposal = lead.proposal_text
        ? replaceDemoUrlInProposal(lead.proposal_text, { projectName, publicUrl })
        : buildPersonalizedProposal({ ...lead, demo_url: publicUrl }, "", {});

      updated = updateLeadState(db, lead.id, {
        demo_status: "publicada",
        demo_url: publicUrl,
        stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
        proposal_text: nextProposal,
      });

      syncPublicUrlToLeadsJson(workspaceRoot, {
        leadId: lead.id,
        publicUrl,
        proposalText: nextProposal,
      });

      addAuditLog(db, {
        level: "info",
        category: "cloudflare_pages_deploy",
        lead_id: lead.id,
        message: `Demo publicada na Cloudflare Pages: ${publicUrl}`,
      });
    }

    return {
      ok: true,
      dryRun: false,
      projectName,
      publicUrl,
      deploymentUrl,
      stagedFiles,
      staticChecks,
      lead: updated,
    };
  } catch (err) {
    return {
      ok: false,
      dryRun,
      projectName,
      staticChecks,
      message: `Erro Cloudflare Pages: ${err.message}`,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

/**
 * Backwards-compatible wrapper for Cloudflare publishing.
 */
export async function publishDemoToCloudflare({
  db,
  workspaceRoot,
  leadId,
  apiToken = process.env.CLOUDFLARE_API_TOKEN || "",
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "",
  dryRun = true,
}) {
  return publishDemoToCloudflarePages({
    db,
    workspaceRoot,
    leadId,
    apiToken,
    accountId,
    dryRun,
  });
}

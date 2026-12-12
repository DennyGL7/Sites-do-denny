import fs from "node:fs";
import path from "node:path";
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

function buildDemoHtml({
  lead,
  palette,
  assets,
  services,
  mapsQueryUrl,
  mapsEmbedUrl,
  waDirectUrl,
  hoursData = null,
}) {
  const demoMode = Boolean(lead?.demo_mode);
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
  const hasHours = Boolean(Array.isArray(lead?.hours?.days) && lead.hours.days.length > 0);
  const ogDescription = `${lead.nome}${lead.cidade ? ` em ${lead.cidade}` : ""}. Veja serviços, localização e agende direto pelo WhatsApp.`;
  const ogImageUrl = (() => {
    try {
      const parsed = typeof lead?.photo_urls === "string" ? JSON.parse(lead.photo_urls) : lead?.photo_urls;
      const first = Array.isArray(parsed) ? parsed.find((u) => typeof u === "string" && /^https?:\/\//i.test(u)) : "";
      return first || "";
    } catch {
      return "";
    }
  })();

  const teamCards = [
    { num: "01", title: "Corte & Degradê", role: "Acabamento na régua", img: assets.team[0] },
    { num: "02", title: "Barba & Navalha", role: "Alinhamento & Toalha Quente", img: assets.team[1] },
    { num: "03", title: "Atendimento Geral", role: "Horário marcado no WhatsApp", img: assets.team[2] },
  ];
  const isEmblemAsset = (src) => !src || String(src).endsWith("emblem.svg");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${nome} — Agendamento Online (Prévia)</title>
  <meta name="description" content="${escapeHtml(ogDescription)}">
  <meta property="og:title" content="${nome} — Agendamento Online">
  <meta property="og:description" content="${escapeHtml(ogDescription)}">
  <meta property="og:type" content="website">
  ${ogImageUrl ? `<meta property="og:image" content="${escapeHtml(ogImageUrl)}">` : ""}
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
    ${
      demoMode
        ? `<strong>MODELO DEMONSTRATIVO (PORTFÓLIO)</strong> · Demonstração comercial ilustrativa para ${nome} — simulação local sem envio externo.`
        : `<strong>PRÉVIA PERSONALIZÁVEL · DEMONSTRAÇÃO NÃO OFICIAL</strong> — Layout ilustrativo para ${nome}; textos, fotos e valores podem ser ajustados antes de ir ao ar.`
    }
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
        ${
          hasHours
            ? `<div class="live-status" id="header-live-status" aria-live="polite">
          <span class="status-dot" aria-hidden="true"></span>
          <span class="status-label">Verificando...</span>
        </div>`
            : ""
        }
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
          ${
            isEmblemAsset(assets.ritual)
              ? `<div class="architectural-fallback">
                  <span class="architectural-fallback-kicker">ESTILO &amp; PRECISÃO</span>
                  <h3 class="architectural-fallback-title">${nome}</h3>
                  <p class="architectural-fallback-sub">${local} · Atendimento organizado e direto pelo WhatsApp.</p>
                </div>`
              : `<img src="${escapeHtml(assets.ritual)}" alt="Ambiente e atendimento na ${nome}" class="ritual-img">`
          }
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
              ${
                isEmblemAsset(c.img)
                  ? `<span class="barber-badge-fallback" aria-hidden="true">${c.num}</span>`
                  : `<img src="${escapeHtml(c.img)}" alt="${escapeHtml(c.title)} - ${nome}" class="barber-avatar" width="112" height="112">`
              }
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
              ${
                isEmblemAsset(assets.shop)
                  ? `<div class="architectural-fallback">
                      <span class="architectural-fallback-kicker">ATENDIMENTO DIRETO</span>
                      <h3 class="architectural-fallback-title">Agendamento em 1 toque no WhatsApp</h3>
                      <p class="architectural-fallback-sub">${local} · Selecione os serviços desejados e envie sua solicitação diretamente.</p>
                    </div>`
                  : `<img src="${escapeHtml(assets.shop)}" alt="Espaço interno e cadeiras da ${nome}" class="products-photo">`
              }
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
              <span class="info-label">${demoMode ? "ATENDIMENTO (DEMO)" : "TELEFONE / WHATSAPP"}</span>
              <p class="info-value">
                ${
                  demoMode
                    ? `<button type="button" class="link-inline-btn" data-open-booking>Simular agendamento local</button>`
                    : `<a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lead.whatsapp || "Falar no WhatsApp")}</a>`
                }
              </p>
            </div>

            <div class="info-block">
              <div class="hours-header">
                <span class="info-label">${hasHours ? "HORÁRIO DE ATENDIMENTO" : "HORÁRIOS DE ATENDIMENTO"}</span>
                ${hasHours ? '<span class="live-status-inline" id="location-live-status"></span>' : ""}
              </div>
              ${
                hasHours
                  ? `<ul class="hours-list" id="hours-list">
                ${[1, 2, 3, 4, 5, 6, 0]
                  .map((dayNum) => {
                    const dayNames = ["Domingo", "Segunda-Feira", "Terça-Feira", "Quarta-Feira", "Quinta-Feira", "Sexta-Feira", "Sábado"];
                    const rule = lead.hours.days.find((d) => Number(d.day) === dayNum);
                    const label = !rule || rule.closed ? "Fechado" : `${escapeHtml(rule.open)} – ${escapeHtml(rule.close)}`;
                    return `<li data-day="${dayNum}"><span>${dayNames[dayNum]}</span><span>${label}</span></li>`;
                  })
                  .join("\n                ")}
              </ul>`
                  : `<p class="hours-neutral">Consulte os horários de atendimento</p>`
              }
            </div>

            <div class="location-actions">
              <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block">
                Traçar Rota no Google Maps
              </a>
              <a href="${escapeHtml(waDirectUrl)}" ${demoMode ? 'data-open-booking' : 'target="_blank" rel="noopener noreferrer"'} class="btn btn-outline-gold btn-block">
                ${demoMode ? "Simular Agendamento (Demo)" : "Chamar no WhatsApp"}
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
        ${demoMode ? '<a href="#servicos">Serviços</a>' : `<a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>`}
        ${igHref ? `<a href="${escapeHtml(igHref)}" target="_blank" rel="noopener noreferrer">Instagram</a>` : ""}
        <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
      </div>
    </div>
  </footer>

  <div class="mobile-sticky-bar" id="mobile-sticky-bar" hidden>
    <div class="mobile-bar-info">
      <span class="mobile-bar-count" id="mobile-bar-count">Agende em 1 toque</span>
      <strong class="mobile-bar-total" id="mobile-bar-total">${hasHours ? `Seg–Dom · ${local}` : local}</strong>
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
        ${
          demoMode
            ? `<button type="button" id="confirm-whatsapp-link" class="btn btn-primary btn-lg btn-block">
          Simular Confirmação (Demo)
        </button>
        <div id="demo-booking-confirmation" class="demo-confirm-box" hidden aria-live="polite"></div>
        <p class="modal-alt-note">Modo demonstrativo de portfólio: simulação local sem envio de mensagens.</p>`
            : `<a id="confirm-whatsapp-link" href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-lg btn-block">
          Confirmar pelo WhatsApp
        </a>
        <p class="modal-alt-note">Seu horário é confirmado diretamente no WhatsApp oficial da barbearia.</p>`
        }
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

  const demoMode = Boolean(lead?.demo_mode);
  const palette = visual.palette;
  const workerName = sanitizeWorkerName(demoFolderName);
  const queryAddr = encodeURIComponent(lead.endereco || `${lead.nome}, ${lead.cidade || "PE"}`);
  const mapsQueryUrl = `https://www.google.com/maps/search/?api=1&query=${queryAddr}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${queryAddr}&z=16&output=embed`;
  const digits = demoMode ? "" : String(lead.whatsapp_digits || "").replace(/\D/g, "");
  const waDirectUrl = demoMode
    ? "#servicos"
    : digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(`Olá! Gostaria de agendar um horário na ${lead.nome}.`)}`
      : "#";

  const dossieDraft = [lead.motivo_selecao, lead.reviews_text].filter(Boolean).join("\n");
  const services = Array.isArray(lead?.services) && lead.services.length > 0
    ? lead.services
    : filterServicesForLead(lead, dossieDraft);
  const hoursData = lead?.hours && Array.isArray(lead.hours.days) && lead.hours.days.length > 0 ? lead.hours : null;
  const localShort = [lead.bairro, lead.cidade].filter(Boolean).join(", ") || "Atendimento Local";

  const demoConfig = {
    nome: lead.nome,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    localShort,
    whatsappDigits: digits,
    demoMode,
    hours: hoursData,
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

  writeCommonDemoInfraFiles({ demoDir, workerName });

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

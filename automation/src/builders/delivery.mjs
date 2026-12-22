import fs from "node:fs";
import path from "node:path";
import { prepareLeadVisualAssets } from "../brand-assets.mjs";
import { addAuditLog, getLeadSiteContent, updateLeadState } from "../db.mjs";
import { normalizeEditableContent } from "../editorial-v3.mjs";
import { buildPersonalizedProposal } from "../negotiator.mjs";
import { buildSeoBundle, buildSemanticImageAlt } from "../seo/seo-engine.mjs";
import {
  buildBrandThemeCss,
  escapeHtml,
  generateMonogramSvg,
  renderSeoHeadTags,
  resolveDemoFolderName,
  sanitizeWorkerName,
  writeCommonDemoInfraFiles,
} from "./shared.mjs";

export function detectDeliverySubtype(lead) {
  const explicitSub = String(lead?.subcategoria || "").trim().toLowerCase();
  if (explicitSub === "pizzaria") return "pizza";
  if (explicitSub === "hamburgueria") return "burger";
  if (["sushi", "restaurante", "marmitaria", "acai", "confeitaria"].includes(explicitSub)) return explicitSub;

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
  if (c.includes("indaiatuba")) {
    return ["Centro", "Cidade Nova", "Vila Todos os Santos", "Jardim Morada do Sol", "Jardim Pau Preto", "Itaici"];
  }
  if (c.includes("campinas")) {
    return ["Centro", "Cambuí", "Taquaral", "Barão Geraldo", "Castelo", "Mansões Santo Antônio"];
  }
  if (c.includes("jundiai")) {
    return ["Centro", "Anhangabaú", "Eloy Chaves", "Vila Arens", "Jardim Botânico", "Ponte São João"];
  }
  if (c.includes("sao jose dos campos")) {
    return ["Centro", "Jardim Aquarius", "Vila Adyana", "Vila Ema", "Satélite", "Bosque dos Eucaliptos"];
  }
  if (c.includes("ribeirao preto")) {
    return ["Centro", "Jardim América", "Ribeirânia", "Vila Seixas", "Alto da Boa Vista", "Jardim Paulista"];
  }
  if (c.includes("sorocaba")) {
    return ["Centro", "Campolim", "Vila Santana", "Jardim Faculdade", "Éden", "Wanel Ville"];
  }
  if (c.includes("igarassu")) {
    return ["Centro", "Cruz de Rebouças", "Saramandaia", "Tabatinga", "Sítio Histórico", "Agamenon"];
  }
  if (c.includes("paulista")) {
    return ["Centro", "Janga", "Maranguape I", "Pau Amarelo", "Nossa Senhora do Ó", "Arthur Lundgren"];
  }
  return ["Centro", "Jardim América", "Vila Nova", "Bela Vista", "Parque Central"];
}

const DELIVERY_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DELIVERY_DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function buildDeliveryHoursRows(hoursData) {
  const days = Array.isArray(hoursData?.days) ? hoursData.days : [];
  if (days.length === 0) return "";
  const byDay = new Map(days.map((d) => [Number(d.day), d]));
  return DELIVERY_DAY_ORDER.map((n) => {
    const d = byDay.get(n);
    const val = !d || d.closed ? "Fechado" : `${escapeHtml(d.open)} – ${escapeHtml(d.close)}`;
    return `<div data-day="${n}"><dt>${DELIVERY_DAY_NAMES[n]}</dt><dd>${val}</dd></div>`;
  }).join("\n              ");
}

export function buildDeliveryMenuForLead(lead, menuImages = {}) {
  const img = (name, fallback) => menuImages[name] || fallback || "./assets/hero-pizza.jpg";
  if (
    lead?.menu_override &&
    Array.isArray(lead.menu_override.categories) &&
    lead.menu_override.categories.length > 0 &&
    Array.isArray(lead.menu_override.items) &&
    lead.menu_override.items.length > 0
  ) {
    return {
      subtype: lead.menu_override.subtype || "burger",
      categories: lead.menu_override.categories,
      items: lead.menu_override.items.map((item) => ({
        ...item,
        image: item.image || img(item.imageFile),
      })),
    };
  }
  const subtype = detectDeliverySubtype(lead);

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

const DELIVERY_FONT_PAIRS = {
  "serif-sans": {
    url: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
    display: '"Instrument Serif", Georgia, serif',
    text: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
  },
  "editorial-clean": {
    url: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600;700&display=swap",
    display: '"Fraunces", Georgia, serif',
    text: '"Inter", system-ui, -apple-system, sans-serif',
  },
  "grotesk-bold": {
    url: "https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap",
    display: '"Oswald", system-ui, sans-serif',
    text: '"Inter", system-ui, -apple-system, sans-serif',
  },
};
const DELIVERY_VALID_THEMES = new Set(["editorial-dark", "classic-warm", "urban-contrast", "clean-light"]);
const DELIVERY_RADIUS_MAP = { reto: "0px", medio: "10px", médio: "10px", arredondado: "18px" };
const DEFAULT_DELIVERY_ORDER = ["hero", "menu", "gallery", "differentials", "hours", "location"];

function resolveDeliveryLayoutPlan(layoutSections) {
  const raw = layoutSections && typeof layoutSections === "object" ? layoutSections : {};
  const enabled = {};
  for (const key of DEFAULT_DELIVERY_ORDER) {
    const val = raw[key];
    enabled[key] = typeof val === "object" && val !== null && val.enabled !== undefined ? Boolean(val.enabled) : true;
  }
  const custom = Array.isArray(raw.order)
    ? raw.order.map((k) => String(k || "").trim()).filter((k) => DEFAULT_DELIVERY_ORDER.includes(k))
    : [];
  const order = [...custom, ...DEFAULT_DELIVERY_ORDER.filter((k) => !custom.includes(k))];
  return { order, enabled };
}

function buildDeliveryDemoHtml({
  lead,
  palette,
  assets,
  menu,
  mapsQueryUrl,
  mapsEmbedUrl,
  waDirectUrl,
  seoBundle = null,
  editableContent = null,
}) {
  const demoMode = Boolean(lead?.demo_mode);
  const nome = escapeHtml(lead.nome);
  const local = escapeHtml([lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(", ") || "Delivery Local");
  const endereco = escapeHtml(lead.endereco || local);
  const hasRating = lead.rating !== null && lead.rating !== undefined && Number(lead.rating) > 0;
  const ratingValue = hasRating ? Number(lead.rating).toFixed(1) : "4.8";
  const reviewCount = Number(lead.review_count || 0);
  const rawDeliveryTime = lead?.delivery_time ? String(lead.delivery_time).trim() : "";
  const deliveryTime = rawDeliveryTime || "Consulte no pedido";
  const hasHours = Boolean(Array.isArray(lead?.hours?.days) && lead.hours.days.length > 0);
  const hoursLabel = hasHours && typeof lead?.hours_text === "string" && lead.hours_text.trim()
    ? lead.hours_text.trim()
    : "Consulte os horários de atendimento";
  const ogDescription = `Peça direto no WhatsApp da ${lead.nome}${lead.cidade ? ` em ${lead.cidade}` : ""} sem taxas de aplicativo.`;
  const effectiveSeo =
    seoBundle ||
    buildSeoBundle({
      lead,
      niche: "delivery",
      assets,
      menu,
      hoursData: lead?.hours || null,
      subtitle: ogDescription,
      telephone: lead.whatsapp || "",
    });
  const imageAltBase =
    effectiveSeo.imageAltBase ||
    buildSemanticImageAlt({ lead, niche: "delivery" });
  const logoAlt = buildSemanticImageAlt({ lead, niche: "delivery", detail: "logo" });
  const heroAlt = buildSemanticImageAlt({ lead, niche: "delivery", detail: "cardápio e ambiente" });
  const hoursRows = buildDeliveryHoursRows(lead?.hours);

  const appearance = editableContent?.appearance || lead?.appearance || {};
  const themeKey = DELIVERY_VALID_THEMES.has(appearance.theme) ? appearance.theme : "editorial-dark";
  const fontPair = DELIVERY_FONT_PAIRS[appearance.fontPair] || DELIVERY_FONT_PAIRS["grotesk-bold"];
  const radiusVal = DELIVERY_RADIUS_MAP[String(appearance.radius || "").toLowerCase()] || "10px";
  const heroPos = /^\d{1,3}(\.\d+)?%\s+\d{1,3}(\.\d+)?%$/.test(String(appearance.heroObjectPosition || "").trim())
    ? String(appearance.heroObjectPosition).trim()
    : "center";
  const themeColor = themeKey === "clean-light" ? "#f7f5f0" : "#0b0b0c";
  const layoutPlan = resolveDeliveryLayoutPlan(editableContent?.layout?.sections || lead?.layout?.sections);

  return `<!DOCTYPE html>
<html lang="pt-BR" data-theme="${escapeHtml(themeKey)}" data-sections-order="${escapeHtml(layoutPlan.order.filter((k) => layoutPlan.enabled[k]).join(","))}" style="--hero-pos: ${escapeHtml(heroPos)}; --radius: ${escapeHtml(radiusVal)}; --font-display: ${escapeHtml(fontPair.display)}; --font-text: ${escapeHtml(fontPair.text)};">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
${renderSeoHeadTags(effectiveSeo)}
  <meta name="theme-color" content="${themeColor}">

  <link rel="icon" href="${escapeHtml(assets.logo)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${fontPair.url}" rel="stylesheet">
  <link rel="stylesheet" href="./styles.css">
  <link rel="stylesheet" href="./brand-theme.css">
</head>
<body>
  ${
    effectiveSeo.isOfficialIndexable
      ? ""
      : `<div class="demo-preview-bar">
    ${
      demoMode
        ? `<strong>MODELO DEMONSTRATIVO (PORTFÓLIO)</strong> · Cardápio digital ilustrativo da ${nome} — simulação local sem envio externo.`
        : `<strong>PRÉVIA ILUSTRATIVA PERSONALIZÁVEL</strong> · Cardápio demonstrativo adaptável com os itens, fotos e preços reais da ${nome}.`
    }
  </div>`
  }

  <header class="site-header" id="topo">
    <div class="container header-inner">
      <a href="#topo" class="brand-lockup">
        <img src="${escapeHtml(assets.logo)}" alt="${escapeHtml(logoAlt)}" class="brand-logo" width="42" height="42">
        <span class="brand-text">
          <span class="brand-name">${nome}</span>
          <span class="brand-sub">${local}</span>
        </span>
      </a>

      <div class="header-meta">
        ${
          rawDeliveryTime
            ? `<span class="status-pill hide-mobile">
          <span class="status-dot" aria-hidden="true"></span>
          Entrega ${escapeHtml(rawDeliveryTime)}
        </span>`
            : `<span class="status-pill hide-mobile">
          <span class="status-dot" aria-hidden="true"></span>
          Pedido direto no WhatsApp
        </span>`
        }
        <span class="status-pill hide-mobile">★ ${ratingValue}</span>
        <button type="button" class="btn btn-primary btn-sm" id="header-cart-btn">
          Carrinho
        </button>
      </div>
    </div>
  </header>

  <main>
    <section class="hero" data-studio-section="hero">
      <div class="hero-backdrop" aria-hidden="true">
        <img src="${escapeHtml(assets.hero)}" alt="${escapeHtml(heroAlt)}" class="hero-bg-img" width="1600" height="900" fetchpriority="high">
        <div class="hero-vignette"></div>
      </div>

      <div class="hero-content">
        <div>
          <div class="hero-badges">
            <span class="hero-badge accent">★ ${ratingValue}${reviewCount > 0 ? ` (${reviewCount} avaliações no Google)` : ""}</span>
            ${rawDeliveryTime ? `<span class="hero-badge">🛵 Entrega estimada: ${escapeHtml(rawDeliveryTime)}</span>` : ""}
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
            ${
              demoMode
                ? ""
                : `<a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-lg">Falar no WhatsApp</a>`
            }
          </div>
        </div>

        <div class="hero-info-card">
          <div class="info-stat">
            <strong>${ratingValue} ★</strong>
            <span>Avaliação Google</span>
          </div>
          <div class="info-stat">
            <strong>${escapeHtml(deliveryTime)}</strong>
            <span>${rawDeliveryTime ? "Tempo médio" : "Tempo estimado"}</span>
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

    <div class="container" id="menu-sections" data-studio-section="menu"></div>

    <section class="location-section" id="localizacao" data-studio-section="location">
      <div class="container location-grid">
        <div class="location-card">
          <div>
            <span class="field-label">ONDE ESTAMOS</span>
            <h2 style="margin:4px 0 6px;">${nome}</h2>
            <p style="margin:0; color:var(--muted); font-size:14px;">${endereco}</p>
          </div>
          <div>
            <span class="field-label">Horários de atendimento</span>
            ${
              hoursRows
                ? `<dl class="delivery-hours">
              ${hoursRows}
            </dl>`
                : `<p style="margin:4px 0 0; font-size:14px;">${escapeHtml(hoursLabel)}</p>`
            }
          </div>
          <div>
            <span class="field-label">WHATSAPP OFICIAL</span>
            <p style="margin:4px 0 0; font-size:14px;">${escapeHtml(lead.whatsapp || "Atendimento direto")}</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:auto;">
            <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">Ver no Google Maps</a>
            ${
              demoMode
                ? `<a href="#cardapio" class="btn btn-primary btn-sm">Simular Pedido (Demo)</a>`
                : `<a href="${escapeHtml(waDirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Abrir WhatsApp</a>`
            }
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
          ${demoMode ? "Simular Pedido (Demo) →" : "Finalizar Pedido no WhatsApp →"}
        </button>
        ${demoMode ? '<div id="delivery-demo-confirmation" class="demo-confirm-box" hidden aria-live="polite"></div>' : ""}
      </div>
    </div>
  </div>

  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

export async function buildDeliveryDemoForLead({ db, workspaceRoot, lead, playbook = {}, fetchFn = fetch }) {
  const templateDir = path.join(workspaceRoot, "templates", "delivery-padrao");
  const templateCss = path.join(templateDir, "styles.css");
  const templateJs = path.join(templateDir, "script.js");
  if (!fs.existsSync(templateCss) || !fs.existsSync(templateJs)) {
    return { ok: false, error: "template_missing", message: "Template templates/delivery-padrao não encontrado." };
  }

  const demoFolderName = resolveDemoFolderName(lead);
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

  const demoMode = Boolean(lead?.demo_mode);
  const palette = visual.palette;
  const workerName = sanitizeWorkerName(demoFolderName);
  const queryAddr = encodeURIComponent(lead.endereco || `${lead.nome}, ${lead.cidade || "PE"}`);
  const mapsQueryUrl = `https://www.google.com/maps/search/?api=1&query=${queryAddr}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${queryAddr}&z=16&output=embed`;
  const digits = demoMode
    ? ""
    : lead.whatsapp_jid
      ? String(lead.whatsapp_jid).split("@")[0].replace(/\D/g, "")
      : String(lead.whatsapp_digits || "").replace(/\D/g, "");
  const waDirectUrl = demoMode
    ? "#cardapio"
    : digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(`Olá! Quero fazer um pedido na ${lead.nome}.`)}`
      : "#";

  const menu = buildDeliveryMenuForLead(lead, visual.assets.menuImages);
  const localShort = [lead.bairro, lead.cidade].filter(Boolean).join(", ") || "Delivery Local";
  const editableRecord = db ? getLeadSiteContent(db, lead.id) : null;
  const editableContent = editableRecord?.content ? normalizeEditableContent(editableRecord.content) : null;
  const seoBundle = buildSeoBundle({
    lead,
    editableContent,
    niche: "delivery",
    segment: lead?.subcategoria || lead?.subnicho || "",
    assets: visual.assets,
    menu,
    hoursData: lead?.hours || null,
    projectName: workerName,
    telephone: lead.whatsapp || "",
  });
  if (lead?.schema_json_ld && seoBundle?.ldJson) {
    seoBundle.ldJson["@type"] = String(lead.schema_json_ld);
  }
  const imageAltBase = seoBundle.imageAltBase || buildSemanticImageAlt({ lead, niche: "delivery" });

  const demoConfig = {
    nome: lead.nome,
    niche: "delivery",
    subtype: menu.subtype,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    localShort,
    imageAltBase,
    whatsappDigits: digits,
    demoMode,
    deliveryTime: lead?.delivery_time ? String(lead.delivery_time).trim() : "Consulte no pedido",
    neighborhoods: getNeighborhoodSuggestions(lead.cidade),
    palette,
    categories: menu.categories,
    items: menu.items.map((item, idx) => ({
      ...item,
      alt: buildSemanticImageAlt({ lead, niche: "delivery", index: idx, detail: item.name }),
    })),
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
    seoBundle,
    editableContent,
  });
  fs.writeFileSync(path.join(demoDir, "index.html"), html, "utf8");

  writeCommonDemoInfraFiles({ demoDir, workerName, seoBundle });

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

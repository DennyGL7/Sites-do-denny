import fs from "node:fs";
import path from "node:path";

/**
 * Registro central dos 10 modelos aprovados para a stack Node.js ESM do site-denny.
 * Cada template preserva 100% do HTML/CSS/JS/fontes originais em templates/{id}/index.html.
 */
export const TEMPLATE_REGISTRY = [
  // Barber (3)
  {
    id: "barber-b1",
    niche: "barber",
    label: "Exclusiva Pro",
    entryPath: "templates/barber-b1/index.html",
    supportedFields: ["booking.mode", "booking.appBarberUrl", "services", "gallery", "hours", "whatsapp"],
  },
  {
    id: "barber-b2",
    niche: "barber",
    label: "Ambertrim House",
    entryPath: "templates/barber-b2/index.html",
    supportedFields: ["booking.mode", "booking.appBarberUrl", "services", "gallery", "hours", "whatsapp"],
  },
  {
    id: "barber-b3",
    niche: "barber",
    label: "Golden Blend Club",
    entryPath: "templates/barber-b3/index.html",
    supportedFields: ["booking.mode", "booking.appBarberUrl", "services", "gallery", "hours", "whatsapp"],
  },

  // Food (6 — 3 base + 3 flagship editorial bases)
  {
    id: "food-f1",
    niche: "food",
    label: "Chapa & Comanda",
    entryPath: "templates/food-f1/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "hours", "whatsapp"],
  },
  {
    id: "food-f2",
    niche: "food",
    label: "Forno Nobile",
    entryPath: "templates/food-f2/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "halfAndHalf", "hours", "whatsapp"],
  },
  {
    id: "food-f3",
    niche: "food",
    label: "TORA Sushi",
    entryPath: "templates/food-f3/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "hours", "whatsapp"],
  },
  {
    id: "food-f4",
    niche: "food",
    label: "Smash Brass & Smoke",
    entryPath: "templates/food-f4/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "hours", "whatsapp"],
  },
  {
    id: "food-f5",
    niche: "food",
    label: "Milano Trattoria & Forno",
    entryPath: "templates/food-f5/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "halfAndHalf", "hours", "whatsapp"],
  },
  {
    id: "food-f6",
    niche: "food",
    label: "Kyoto Jade & Lacquer",
    entryPath: "templates/food-f6/index.html",
    supportedFields: ["couponCode", "delivery.fee", "delivery.eta", "menu", "hours", "whatsapp"],
  },

  // Auto (2)
  {
    id: "auto-a1",
    niche: "auto",
    label: "Apex Detail Studio",
    entryPath: "templates/auto-a1/index.html",
    supportedFields: ["vehicleSizes", "packages", "services", "gallery", "hours", "whatsapp"],
  },
  {
    id: "auto-a2",
    niche: "auto",
    label: "Veloce Auto Studio",
    entryPath: "templates/auto-a2/index.html",
    supportedFields: ["vehicleSizes", "packages", "ppfShowcase", "gallery", "hours", "whatsapp"],
  },

  // Beauty (2)
  {
    id: "beauty-e1",
    niche: "beauty",
    label: "Lumière Luxury MedSpa",
    entryPath: "templates/beauty-e1/index.html",
    supportedFields: ["specialists", "protocols", "services", "gallery", "hours", "whatsapp"],
  },
  {
    id: "beauty-e2",
    niche: "beauty",
    label: "Clínica Véra Boutique",
    entryPath: "templates/beauty-e2/index.html",
    supportedFields: ["specialists", "protocols", "stories", "services", "gallery", "hours", "whatsapp"],
  },
];

export const TEMPLATE_MAP = new Map(TEMPLATE_REGISTRY.map((t) => [t.id, t]));

export function getTemplateById(id) {
  return TEMPLATE_MAP.get(String(id || "").trim()) || null;
}

export function getTemplatesByNiche(niche) {
  const key = normalizeTemplateNiche(niche);
  return TEMPLATE_REGISTRY.filter((t) => t.niche === key);
}

export function normalizeTemplateNiche(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (["barber", "barbearia", "barbershop"].includes(s)) return "barber";
  if (["food", "comida", "delivery", "hamburgueria", "pizzaria", "sushi", "restaurante", "marmitaria", "acai", "confeitaria"].includes(s)) return "food";
  if (["auto", "automotivo", "oficina", "estetica-automotiva", "oficina-mecanica", "lavagem-automotiva", "som-acessorios"].includes(s)) return "auto";
  if (["beauty", "estetica-feminina", "clinica-estetica", "esteticista", "manicure-nail", "cilios-sobrancelhas", "salao-feminino"].includes(s)) return "beauty";
  return "barber";
}

export function detectLeadTemplateNiche(lead = {}) {
  if (lead.categoria) return normalizeTemplateNiche(lead.categoria);
  if (lead.subcategoria) return normalizeTemplateNiche(lead.subcategoria);
  const niche = String(lead.niche || "").trim().toLowerCase();
  if (niche === "delivery") return "food";
  if (niche === "landing") {
    const blob = `${lead.subnicho || ""} ${lead.nome || ""}`
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
    if (/(estetica|salao feminino|manicure|nail|cilios|sobrancelha|beauty|spa|clinica)/.test(blob)) {
      return "beauty";
    }
    return "auto";
  }
  return "barber";
}

export function listTemplateRegistryWithStatus(workspaceRoot) {
  const byNiche = { barber: [], food: [], auto: [], beauty: [] };
  const items = TEMPLATE_REGISTRY.map((t) => {
    const absPath = workspaceRoot ? path.join(workspaceRoot, t.entryPath) : "";
    const exists = Boolean(absPath && fs.existsSync(absPath));
    const item = { ...t, exists };
    if (byNiche[t.niche]) byNiche[t.niche].push(item);
    return item;
  });
  return { templates: items, byNiche };
}

/**
 * Injeta com segurança os dados do lead em <script id="lead-data" type="application/json">...</script>
 * preservando 100% do HTML, CSS, fontes Google Fonts e interatividade originais.
 */
export function injectLeadDataIntoTemplateHtml(rawHtml, leadPayload) {
  const safeJson = JSON.stringify(leadPayload || {})
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  const dataTag = `<script id="lead-data" type="application/json">${safeJson}</script>`;
  const bridgeScript = `<script>
(function () {
  var TIMEZONE = "America/Sao_Paulo";
  try {
    var _ldEl = document.getElementById("lead-data");
    if (_ldEl && _ldEl.textContent) window.__LEAD_DATA__ = JSON.parse(_ldEl.textContent);
  } catch (e) {}
  function applyLeadPayload(data) {
    if (!data || typeof data !== "object") return;
    window.__LEAD_DATA__ = data;
    var el = document.getElementById("lead-data");
    if (el) el.textContent = JSON.stringify(data);
    try {
      document.dispatchEvent(new CustomEvent("site-denny:lead-data", { detail: data }));
    } catch (e) {}
  }
  // Fallback de erro em todas as imagens
  document.addEventListener("error", function (ev) {
    var img = ev.target;
    if (img && img.tagName === "IMG" && !img.dataset.sdFallbackApplied) {
      img.dataset.sdFallbackApplied = "1";
      img.style.objectFit = "cover";
      img.src = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="#161618"/><text x="50%" y="50%" fill="#888" font-family="sans-serif" font-size="20" text-anchor="middle" dy=".35em">Imagem indisponível</text></svg>');
    }
  }, true);
  // Destaque do dia atual (America/Sao_Paulo) para templates com [data-day]
  try {
    var spDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TIMEZONE }).format(new Date());
    var map = { Sun: "0", Mon: "1", Tue: "2", Wed: "3", Thu: "4", Fri: "5", Sat: "6" };
    var todayIdx = map[spDay] || String(new Date().getDay());
    document.querySelectorAll('[data-day="' + todayIdx + '"]').forEach(function (row) {
      row.classList.add("is-today");
    });
  } catch (e) {}
  // Redireciona CTAs principais de pedido/agendamento para orderUrl quando configurado
  function applyOrderUrlCtas(data) {
    try {
      var orderUrl = String((data && data.orderUrl) || "").trim();
      if (!/^https?:\\/\\//i.test(orderUrl)) return;
      var ctaRe = /fazer pedido|pedir agora|pedir no|ver card[aá]pio e pedir|agendar online|agendar agora/i;
      document.querySelectorAll("a, button").forEach(function (el) {
        var txt = (el.textContent || "").trim();
        // "Montar Pedido" / "Ver Cardápio" sempre rola para a vitrine de hambúrgueres no próprio site
        if (/montar pedido|ver card[aá]pio/i.test(txt)) {
          if (el.tagName === "A") {
            el.setAttribute("href", "#sd-catalog-showcase");
            el.removeAttribute("target");
          }
          if (!el.dataset.sdScrollBound) {
            el.dataset.sdScrollBound = "1";
            el.addEventListener("click", function (ev) {
              var target = document.getElementById("sd-catalog-showcase") || document.getElementById("cardapio");
              if (target) {
                ev.preventDefault();
                target.scrollIntoView({ behavior: "smooth", block: "start" });
              }
            });
          }
          return;
        }
        if (el.dataset.orderCta === "1" || (txt && txt.length <= 42 && ctaRe.test(txt))) {
          if (el.tagName === "A") {
            el.setAttribute("href", orderUrl);
            el.setAttribute("target", "_blank");
            el.setAttribute("rel", "noopener noreferrer");
          } else if (!el.dataset.sdOrderBound) {
            el.dataset.sdOrderBound = "1";
            el.addEventListener("click", function (ev) {
              ev.preventDefault();
              ev.stopPropagation();
              window.open(orderUrl, "_blank", "noopener,noreferrer");
            });
          }
        }
      });
    } catch (e) {}
  }
  // Aplica cor (--brand-accent / --bf-gold), fonte e bordas ao vivo (funciona mesmo sobre !important)
  function applyAppearanceLive(data) {
    try {
      var ap = (data && data.appearance) || {};
      var FONT_MAP = {
        "serif-sans": { url: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap", d: "'Instrument Serif', Georgia, serif", t: "'Plus Jakarta Sans', system-ui, sans-serif" },
        "editorial-clean": { url: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600;700&display=swap", d: "'Fraunces', Georgia, serif", t: "'Inter', system-ui, sans-serif" },
        "grotesk-bold": { url: "https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap", d: "'Oswald', system-ui, sans-serif", t: "'Inter', system-ui, sans-serif" },
      };
      var RAD_MAP = { reto: "0px", medio: "10px", "médio": "10px", arredondado: "18px" };
      var rules = [];
      var varRules = [];
      var acc = String(ap.brandAccent || ap.accent || "").trim();
      if (/^#[0-9a-f]{6}$/i.test(acc)) {
        varRules.push("--brand-accent:" + acc + "!important;--accent:" + acc + "!important;--bf-gold:" + acc + "!important;");
        rules.push(".hero-title span,.hero-top-meta span,.bf-pillar-ico,.brand-dot{color:" + acc + "!important;}");
        rules.push(".btn-red,.header-bag-btn,.btn-terra,.btn-vermilion,.bag-trigger{background:" + acc + "!important;border-color:" + acc + "!important;}");
        rules.push("#horarios h2,#horarios h3,.site-footer h2,.site-footer h3{border-left-color:" + acc + "!important;}");
        rules.push("#horarios a[href*='google.com/maps'],.today-badge{background:" + acc + "!important;}");
      }
      var fp = FONT_MAP[String(ap.fontPair || "").trim()];
      if (fp) {
        var lf = document.getElementById("sd-live-font") || document.createElement("link");
        lf.id = "sd-live-font"; lf.rel = "stylesheet"; lf.href = fp.url;
        if (!lf.parentNode) document.head.appendChild(lf);
        varRules.push("--font-display:" + fp.d + "!important;--font-text:" + fp.t + "!important;--font-body:" + fp.t + "!important;");
        rules.push("h1,h2,h3,.hero-title,.hero-brand-display{font-family:" + fp.d + "!important;}");
        rules.push("body,p,a,button,input{font-family:" + fp.t + "!important;}");
      }
      var rad = RAD_MAP[String(ap.radius || "").trim().toLowerCase()];
      if (rad) {
        varRules.push("--radius:" + rad + "!important;");
        rules.push(".btn,.btn-red,.btn-outline,.header-bag-btn,article{border-radius:" + rad + "!important;}");
      }
      if (varRules.length || rules.length) {
        var st = document.getElementById("sd-live-appearance") || document.createElement("style");
        st.id = "sd-live-appearance";
        st.textContent = (varRules.length ? ":root{" + varRules.join("") + "}" : "") + rules.join("");
        if (!st.parentNode) document.head.appendChild(st);
      }
    } catch (e) {}
  }

  // Reaplica edições de texto salvas em draft.inlineEdits + estilos (cor/tamanho/negrito) em draft.inlineStyles
  function applyInlineEdits(data) {
    try {
      var edits = data && data.inlineEdits;
      if (edits && typeof edits === "object") {
        Object.keys(edits).forEach(function (sel) {
          try {
            var el = document.querySelector(sel);
            if (!el || typeof edits[sel] !== "string") return;
            var rawEdit = edits[sel];
            if (/<span\\s+style=/i.test(rawEdit) && !/<script/i.test(rawEdit)) {
              el.innerHTML = rawEdit;
            } else {
              el.textContent = rawEdit;
            }
          } catch (err) {}
        });
      }
      var styles = data && data.inlineStyles;
      if (styles && typeof styles === "object") {
        Object.keys(styles).forEach(function (sel) {
          try {
            var el2 = document.querySelector(sel);
            var st = styles[sel];
            if (el2 && st && typeof st === "object") {
              if (st.color) el2.style.setProperty("color", st.color, "important");
              if (st.fontSize) el2.style.setProperty("font-size", st.fontSize, "important");
              if (st.fontWeight) el2.style.setProperty("font-weight", st.fontWeight, "important");
              if (st.fontFamily) el2.style.setProperty("font-family", st.fontFamily, "important");
            }
          } catch (err) {}
        });
      }
    } catch (e) {}
  }
  // Floating WhatsApp discreet button ("Tirar dúvidas")
  function ensureFloatingWhatsApp(data) {
    try {
      var digits = String((data && data.whatsappDigits) || "").replace(/\\D/g, "");
      if (!digits || document.getElementById("sd-wa-float")) return;
      var msg = encodeURIComponent("Olá! Vim pelo site e gostaria de tirar uma dúvida.");
      var a = document.createElement("a");
      a.id = "sd-wa-float";
      a.href = "https://wa.me/" + digits + "?text=" + msg;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", "Tirar dúvidas no WhatsApp");
      a.textContent = "WhatsApp · Dúvidas";
      a.style.cssText = "position:fixed;right:18px;bottom:max(18px,env(safe-area-inset-bottom));z-index:9900;background:#1E7E45;color:#fff;font:600 13px/1 system-ui,-apple-system,sans-serif;padding:12px 16px;border-radius:999px;text-decoration:none;box-shadow:0 10px 26px -8px rgba(0,0,0,0.45);transition:transform 140ms ease;";
      a.addEventListener("mouseenter", function () { a.style.transform = "translateY(-2px)"; });
      a.addEventListener("mouseleave", function () { a.style.transform = ""; });
      document.body.appendChild(a);
    } catch (e) {}
  }

  // Aplica logo na aba do navegador (favicon), header e campos de Identidade & Hero ao vivo
  function applyIdentityAndFavicon(data) {
    try {
      if (!data) return;
      var logoSrc = String(data.logoUrl || data.logo || "").trim();
      if (logoSrc && (/^https?:\\/\\//i.test(logoSrc) || /^\\.?\\//.test(logoSrc) || /^data:image\\//i.test(logoSrc))) {
        // Favicon (ícone na aba do navegador)
        var icon = document.querySelector('link[rel="icon"], link[rel="shortcut icon"]');
        if (!icon) {
          icon = document.createElement("link");
          icon.rel = "icon";
          document.head.appendChild(icon);
        }
        icon.href = logoSrc;
        // Logo no header (preserva nome da marca + status sutil quando o template possui .brand-logo-slot)
        var brandEl = document.querySelector('header a.brand, header a.logo, .site-header a.brand, .site-header a.logo');
        if (brandEl) {
          var safeAlt = String(data.nome || "Logo").replace(/"/g, "&quot;");
          var logoSlot = brandEl.querySelector(".brand-logo-slot");
          var brandNameEl = brandEl.querySelector(".brand-name");
          if (logoSlot) {
            var slotImg = logoSlot.querySelector("img[data-sd-logo]");
            if (slotImg) {
              slotImg.src = logoSrc;
              slotImg.alt = safeAlt;
            } else {
              logoSlot.innerHTML = '<img src="' + logoSrc.replace(/"/g, "&quot;") + '" alt="' + safeAlt + '" data-sd-logo="1" />';
            }
            logoSlot.classList.add("has-logo");
            if (data.nome) {
              var fullBrand = String(data.nome).trim();
              var shortBrand = fullBrand.split(" - ")[0].split(" – ")[0].split(" — ")[0].split(" | ")[0].trim() || fullBrand;
              brandEl.setAttribute("aria-label", shortBrand);
              if (brandNameEl) {
                brandNameEl.innerHTML = shortBrand.replace(/</g, "&lt;").toUpperCase() + '<span class="brand-dot">.</span>';
              }
            }
          } else {
            var existingImg = brandEl.querySelector("img[data-sd-logo]");
            if (existingImg) {
              existingImg.src = logoSrc;
            } else {
              brandEl.innerHTML = '<img src="' + logoSrc.replace(/"/g, "&quot;") + '" alt="' + safeAlt + '" data-sd-logo="1" style="height:40px;max-width:160px;width:auto;object-fit:contain;border-radius:6px;display:block;" />';
            }
          }
        }
      }
      var idn = data.identity || {};
      if (idn.heroTitle) {
        var h1 = document.querySelector("section.hero h1, .hero-title, .hero-brand-display");
        if (h1) h1.textContent = idn.heroTitle;
      }
      if (idn.heroSubtitle) {
        var lead = document.querySelector("section.hero .hero-lead, .hero-lead");
        if (lead) lead.textContent = idn.heroSubtitle;
      }
      if (idn.slogan) {
        var sl = document.querySelector(".hero-top-meta span, .hero-kicker");
        if (sl) sl.textContent = idn.slogan;
      }
    } catch (e) {}
  }

  // Aplica heroImageUrl real (escolhida com 1 clique no cardápio ou Nano Banana) + subTheme cultural
  function applyHeroAndSubTheme(data) {
    try {
      var heroSrc = String((data && data.heroImageUrl) || "").trim();
      // Se não houver Hero manual, usa automaticamente a 1ª foto real em destaque do cardápio (evita Unsplash genérico)
      if (!heroSrc && data && Array.isArray(data.services) && data.services.length > 0) {
        var featWithImg = data.services.find(function (s) { return s && s.featured && s.imageUrl && /^https?:\\/\\//i.test(s.imageUrl); });
        var anyWithImg = data.services.find(function (s) { return s && s.imageUrl && /^https?:\\/\\//i.test(s.imageUrl); });
        heroSrc = (featWithImg && featWithImg.imageUrl) || (anyWithImg && anyWithImg.imageUrl) || "";
      }
      if (heroSrc && (/^https?:\\/\\//i.test(heroSrc) || /^\\.?\\//.test(heroSrc))) {
        var hImg = document.querySelector('.hero-photo img, .hero-bg img, .hero-plate img, section.hero img[fetchpriority="high"]');
        if (hImg && hImg.getAttribute("src") !== heroSrc) {
          if (!hImg.dataset.sdOrigSrc) hImg.dataset.sdOrigSrc = hImg.getAttribute("src") || "";
          hImg.onerror = function () {
            if (hImg.dataset.sdOrigSrc && hImg.getAttribute("src") !== hImg.dataset.sdOrigSrc) {
              hImg.onerror = null;
              hImg.src = hImg.dataset.sdOrigSrc;
            }
          };
          hImg.src = heroSrc;
        }
      }
      // Injeta horário real sincronizado do cardápio online na seção #horarios
      // (substitui as linhas fictícias do template em vez de só adicionar um aviso contraditório)
      var hoursSummary = String((data && (data.hoursSummary || (data.location && data.location.hoursSummary))) || "").trim();
      if (hoursSummary) {
        var parseRealHours = function (raw) {
          var DAY_NAMES = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
          var DAY_SHORT = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
          var norm = function (s) {
            return String(s || "").toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
          };
          var fmtTime = function (h, m) {
            var hh = String(h).padStart(2, "0");
            var mm = String(m || "00").padStart(2, "0");
            return hh + "h" + mm;
          };
          var schedule = [null, null, null, null, null, null, null];
          var matchedAny = false;
          var segments = String(raw || "").split(/[;|·•\\n]+/);
          for (var si = 0; si < segments.length; si++) {
            var seg = norm(segments[si]).trim();
            if (!seg) continue;
            var timeMatch = seg.match(/(\\d{1,2})(?:[:h](\\d{2}))?\\s*(?:as|a|-|–|ate)\\s*(\\d{1,2})(?:[:h](\\d{2}))?/);
            if (!timeMatch) continue;
            var rangeStr = fmtTime(timeMatch[1], timeMatch[2]) + " – " + fmtTime(timeMatch[3], timeMatch[4]);
            var dayPart = seg.slice(0, timeMatch.index);
            var isClosed = /fechad/.test(seg);
            if (/todos os dias|diariamente|seg a dom|dom a dom/.test(dayPart)) {
              for (var d = 0; d < 7; d++) schedule[d] = isClosed ? "Fechado" : rangeStr;
              matchedAny = true;
              continue;
            }
            var rangeMatch = dayPart.match(/(dom|seg|ter|qua|qui|sex|sab)[a-z-]*\\s*(?:a|ate|-|–)\\s*(dom|seg|ter|qua|qui|sex|sab)[a-z-]*/);
            if (rangeMatch) {
              var sIdx = DAY_SHORT[rangeMatch[1]];
              var eIdx = DAY_SHORT[rangeMatch[2]];
              var cur = sIdx;
              for (var guard = 0; guard < 7; guard++) {
                schedule[cur] = isClosed ? "Fechado" : rangeStr;
                if (cur === eIdx) break;
                cur = (cur + 1) % 7;
              }
              matchedAny = true;
              continue;
            }
            var keys = Object.keys(DAY_SHORT);
            for (var ki = 0; ki < keys.length; ki++) {
              if (new RegExp("\\\\b" + keys[ki]).test(dayPart)) {
                schedule[DAY_SHORT[keys[ki]]] = isClosed ? "Fechado" : rangeStr;
                matchedAny = true;
              }
            }
          }
          if (!matchedAny) return null;
          var ORDER = [1, 2, 3, 4, 5, 6, 0];
          return ORDER.map(function (dow) {
            return { dow: dow, label: DAY_NAMES[dow], text: schedule[dow] || "Fechado" };
          });
        };

        var getSpDow = function () {
          try {
            var wd = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(new Date());
            var map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
            return map[wd] !== undefined ? map[wd] : new Date().getDay();
          } catch (e) {
            return new Date().getDay();
          }
        };

        var applyHoursToDom = function () {
          var hList = document.querySelector("#horarios .hours-list, #horarios ul");
          var hTable = document.querySelector("#horarios table");
          var targetBox = hList || hTable;
          if (!targetBox) return;
          var parsed = parseRealHours(hoursSummary);
          var oldNote = document.getElementById("sd-real-hours-note");
          if (parsed && hList) {
            var todayDow = getSpDow();
            hList.innerHTML = parsed.map(function (row) {
              var isToday = row.dow === todayDow;
              return '<li class="hours-row' + (isToday ? ' is-today' : '') + '">'
                + '<span>' + row.label + (isToday ? '<span class="today-tag">Hoje</span>' : '') + '</span>'
                + '<span>' + row.text + '</span>'
                + '</li>';
            }).join("");
            if (oldNote) oldNote.remove();
          } else {
            if (!oldNote) {
              oldNote = document.createElement("div");
              oldNote.id = "sd-real-hours-note";
              oldNote.style.cssText = "margin-bottom:14px;padding:10px 14px;border-radius:10px;background:rgba(242,183,5,0.12);border:1px solid rgba(242,183,5,0.35);color:#F2B705;font-weight:700;font-size:14px;";
              targetBox.parentNode.insertBefore(oldNote, targetBox);
            }
            oldNote.textContent = "Horário oficial: " + hoursSummary;
            targetBox.style.display = "none";
          }
        };

        applyHoursToDom();
        setTimeout(applyHoursToDom, 150);
      }
      var sub = String((data && data.subTheme) || "").trim().toLowerCase();
      var oldSub = document.getElementById("sd-subtheme-style");
      var f1Themes = {
        "vinho-brasa": { bg: "#260B0A", deep: "#140505", surface: "#30110F", glow: "rgba(244,185,66,0.22)", accent: "#F4B942", accentInk: "#1B0706", ink: "#FFF6E8", muted: "#DFCBB9", scroll: "rgba(26,7,6,0.96)" },
        "verde-musgo": { bg: "#0E231A", deep: "#07130E", surface: "#142D22", glow: "rgba(233,180,76,0.20)", accent: "#E9B44C", accentInk: "#0A1A13", ink: "#F4F1EA", muted: "#C3D0C7", scroll: "rgba(9,22,17,0.96)" },
        "espresso-bbq": { bg: "#23140E", deep: "#120A07", surface: "#2C1A13", glow: "rgba(232,106,23,0.24)", accent: "#E86A17", accentInk: "#FFF7EE", ink: "#F7EAD8", muted: "#D5C1AD", scroll: "rgba(20,11,8,0.96)" },
      };
      if (f1Themes[sub]) {
        var t = f1Themes[sub];
        var sf = oldSub || document.createElement("style");
        sf.id = "sd-subtheme-style";
        sf.textContent =
          "body,.hero,#horarios,.footer-section,footer.site-footer,.site-footer{background:" + t.deep + "!important}" +
          ".hero-split{background:radial-gradient(ellipse 46% 62% at 72% 48%," + t.glow + ",transparent 68%),linear-gradient(135deg," + t.bg + " 0%," + t.deep + " 60%)!important}" +
          ".hero-photo::before{background:radial-gradient(ellipse 68% 68% at 54% 50%,transparent 40%," + t.deep + " 100%),linear-gradient(90deg," + t.bg + " 0%,transparent 42%)!important}" +
          ".site-header.is-scrolled{background:" + t.scroll + "!important}" +
          ".brand-name{color:" + t.ink + "!important}" +
          ".brand-dot,.hero-top-meta span,.hero-title span,.hero-title em,.header-nav a:hover{color:" + t.accent + "!important}" +
          ".header-nav a::after{background:" + t.accent + "!important}" +
          ".hero-lead{color:" + t.muted + "!important}" +
          ".header-bag-btn,.hero-cta-row .btn-red,.hero-cta-row a:first-child{background:" + t.accent + "!important;border-color:" + t.accent + "!important;color:" + t.accentInk + "!important;box-shadow:0 8px 22px -8px " + t.glow + "!important}" +
          ".bag-count{background:" + t.accentInk + "!important;color:" + t.accent + "!important}" +
          "#sd-catalog-showcase{background:" + t.deep + "!important}" +
          "#sd-catalog-showcase .sd-card{background:" + t.surface + "!important;border-color:rgba(255,255,255,0.09)!important}" +
          "#sd-catalog-showcase .sd-card-foot a,#sd-catalog-showcase .sd-card-foot button{background:" + t.accent + "!important;color:" + t.accentInk + "!important}" +
          "#horarios .footer-grid>div,.site-footer .footer-grid>div{background:" + t.surface + "!important}" +
          "#horarios h2,#horarios h3,.site-footer h2,.site-footer h3{border-left-color:" + t.accent + "!important}";
        document.head.appendChild(sf);
      } else if (sub === "poke-matcha") {
        var s = oldSub || document.createElement("style");
        s.id = "sd-subtheme-style";
        s.textContent = ".site-header{background:rgba(244,247,241,0.92)!important;color:#142117!important;border-bottom:1px solid rgba(20,33,23,0.1)!important}.site-header a,.site-header .brand,.site-header .brand strong,.live-status{color:#142117!important}.hero{background:linear-gradient(135deg,#F2F6EE 0%,#E4EEE0 100%)!important;color:#142117!important}.hero-brand-display,.hero-sub-display,.hero-facts strong{color:#142117!important}.hero-lead,.hero-kicker,.hero-facts{color:#3F5243!important}.btn-vermilion{background:#2F6F44!important;box-shadow:0 12px 26px -10px rgba(47,111,68,0.5)!important}.hero-plate{box-shadow:12px 12px 0 -1px #E4EEE0,12px 12px 0 0 #2F6F44!important}";
        document.head.appendChild(s);
      } else if (sub === "ramen-amber") {
        var s2 = oldSub || document.createElement("style");
        s2.id = "sd-subtheme-style";
        s2.textContent = ".hero{background:radial-gradient(circle at 80% 30%,rgba(217,119,6,0.22),transparent 48%),#140E0A!important}.btn-vermilion{background:#D97706!important;box-shadow:0 12px 26px -10px rgba(217,119,6,0.55)!important}.hero-kicker b{color:#FBBF24!important}.hero-plate{box-shadow:12px 12px 0 -1px #140E0A,12px 12px 0 0 rgba(217,119,6,0.7)!important}";
        document.head.appendChild(s2);
      } else if (oldSub) {
        oldSub.remove();
      }
    } catch (e) {}
  }

  // Vitrine global definitiva (Mais Pedidos + busca + abas + paginação + Mini-Comanda WhatsApp automática)
  function renderGlobalVitrine(data) {
    try {
      var items = (data && Array.isArray(data.services)) ? data.services.filter(function (s) { return s && s.name && !s.hidden; }) : [];
      if (!items.length) return;
      var old = document.getElementById("sd-catalog-showcase");
      if (old) old.remove();

      var niche = String((data && data.niche) || "food").toLowerCase();
      var orderUrl = String((data && data.orderUrl) || "").trim();
      var hasOrderUrl = /^https?:\\/\\//i.test(orderUrl);
      var waDigits = String((data && data.whatsappDigits) || "").replace(/\\D/g, "");
      var ctaLabel = hasOrderUrl ? (niche === "food" ? "Pedir no Cardápio" : "Agendar / Ver") : "+ Adicionar";
      var sdCart = [];
      var drawerEl = null;
      var updateWaFloatBadge = function () {
        var fBtn = document.getElementById("sd-wa-float");
        if (!fBtn || hasOrderUrl) return;
        var qty = sdCart.reduce(function (acc, c) { return acc + c.qty; }, 0);
        fBtn.textContent = qty > 0 ? ("Ver Comanda (" + qty + ")") : "WhatsApp · Dúvidas";
      };
      var openComandaDrawer = function () {
        if (!drawerEl) {
          drawerEl = document.createElement("div");
          drawerEl.id = "sd-comanda-drawer";
          drawerEl.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:9990;display:flex;justify-content:flex-end;font-family:Inter,system-ui,-apple-system,sans-serif;";
          document.body.appendChild(drawerEl);
        }
        var total = sdCart.reduce(function (s, c) { return s + (Number(c.price || 0) * c.qty); }, 0);
        var rowsHtml = sdCart.length
          ? sdCart.map(function (c, idx) {
              return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08);">' +
                '<div style="min-width:0;flex:1;"><strong style="font-size:13.5px;display:block;color:#111;">' + String(c.name).replace(/</g, "&lt;") + '</strong><span style="font-size:12px;color:#57534e;">R$ ' + Number(c.price || 0).toFixed(2).replace(".", ",") + '</span></div>' +
                '<div style="display:flex;align-items:center;gap:6px;"><button data-sd-dec="' + idx + '" style="width:26px;height:26px;border-radius:999px;border:1px solid #ddd;background:#fff;cursor:pointer;">-</button><strong style="min-width:18px;text-align:center;font-size:13px;">' + c.qty + '</strong><button data-sd-inc="' + idx + '" style="width:26px;height:26px;border-radius:999px;border:1px solid #ddd;background:#fff;cursor:pointer;">+</button></div>' +
              '</div>';
            }).join("")
          : '<div style="padding:24px 0;color:#71717a;font-size:13px;text-align:center;">Sua comanda está vazia.</div>';
        drawerEl.innerHTML =
          '<div style="width:min(390px,100vw);height:100%;background:#fff;color:#111;display:flex;flex-direction:column;padding:18px;box-sizing:border-box;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;padding-bottom:12px;"><strong style="font-size:16px;">Sua Comanda</strong><button id="sd-cmd-close" style="background:none;border:none;font-size:22px;cursor:pointer;">×</button></div>' +
            '<div style="flex:1;overflow-y:auto;padding:8px 0;">' + rowsHtml + '</div>' +
            '<div style="border-top:1px solid #eee;padding-top:12px;display:flex;flex-direction:column;gap:8px;">' +
              '<input id="sd-cmd-name" placeholder="Seu nome" style="padding:10px;border:1px solid #ddd;border-radius:8px;font-size:14px;">' +
              '<input id="sd-cmd-addr" placeholder="Endereço ou Retirada" style="padding:10px;border:1px solid #ddd;border-radius:8px;font-size:14px;">' +
              '<div style="display:flex;justify-content:space-between;font-size:15px;"><span>Total estimado</span><strong>R$ ' + total.toFixed(2).replace(".", ",") + '</strong></div>' +
              '<button id="sd-cmd-send" style="background:#1E7E45;color:#fff;border:0;border-radius:999px;padding:13px;font-weight:700;font-size:14px;cursor:pointer;">Enviar Pedido no WhatsApp</button>' +
            '</div>' +
          '</div>';
        drawerEl.style.display = "flex";
        drawerEl.querySelector("#sd-cmd-close").onclick = function () { drawerEl.style.display = "none"; };
        drawerEl.onclick = function (ev) { if (ev.target === drawerEl) drawerEl.style.display = "none"; };
        drawerEl.querySelectorAll("[data-sd-inc]").forEach(function (b) {
          b.onclick = function () { sdCart[Number(b.dataset.sdInc)].qty++; updateWaFloatBadge(); openComandaDrawer(); };
        });
        drawerEl.querySelectorAll("[data-sd-dec]").forEach(function (b) {
          b.onclick = function () {
            var i = Number(b.dataset.sdDec);
            sdCart[i].qty--;
            if (sdCart[i].qty <= 0) sdCart.splice(i, 1);
            updateWaFloatBadge();
            openComandaDrawer();
          };
        });
        drawerEl.querySelector("#sd-cmd-send").onclick = function () {
          if (!sdCart.length) return;
          var nm = (drawerEl.querySelector("#sd-cmd-name").value || "").trim();
          var ad = (drawerEl.querySelector("#sd-cmd-addr").value || "").trim();
          var lines = ["Olá! Quero fazer um pedido:"];
          sdCart.forEach(function (c) { lines.push("• " + c.qty + "x " + c.name + (c.price > 0 ? (" (R$ " + (c.price * c.qty).toFixed(2).replace(".", ",") + ")") : "")); });
          lines.push("Total estimado: R$ " + total.toFixed(2).replace(".", ","));
          if (nm) lines.push("Nome: " + nm);
          if (ad) lines.push("Entrega/Retirada: " + ad);
          if (waDigits) window.open("https://wa.me/" + waDigits + "?text=" + encodeURIComponent(lines.join("\\n")), "_blank", "noopener,noreferrer");
        };
      };
      var fBtnHook = document.getElementById("sd-wa-float");
      if (fBtnHook && !hasOrderUrl && !fBtnHook.dataset.sdCmdBound) {
        fBtnHook.dataset.sdCmdBound = "1";
        fBtnHook.addEventListener("click", function (ev) {
          if (sdCart.length > 0) { ev.preventDefault(); openComandaDrawer(); }
        });
      }

      var placeholderLabel = niche === "food" ? "Prato" : (niche === "auto" ? "Serviço" : (niche === "beauty" ? "Protocolo" : "Serviço"));
      var makePlaceholder = function (name) {
        var short = String(name || placeholderLabel).slice(0, 18).replace(/[<>&"]/g, "");
        return "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><rect width="100%" height="100%" fill="#18181b"/><text x="50%" y="50%" fill="#a1a1aa" font-family="system-ui,sans-serif" font-size="22" font-weight="600" text-anchor="middle" dy=".35em">' + short + '</text></svg>');
      };

      var fmtPrice = function (it) {
        if (it.priceText) return it.priceText;
        var p = Number(it.price || 0);
        return p > 0 ? ("R$ " + p.toFixed(2).replace(".", ",")) : "Sob consulta";
      };

      var cats = [];
      var catSeen = {};
      items.forEach(function (it) {
        var lbl = String(it.categoryLabel || it.category || "Geral").trim();
        var key = String(it.category || lbl).toLowerCase();
        if (!catSeen[key]) { catSeen[key] = true; cats.push({ key: key, label: lbl }); }
      });

      var featured = items.filter(function (it) { return it.featured; }).slice(0, 8);
      if (!featured.length) featured = items.slice(0, 6);

      var tplId = String((data && data.templateId) || "").toLowerCase();
      var THEMES = {
        "food-f1": { bg: "#0F0E0D", card: "#181614", ink: "#FFFFFF", muted: "#B8B1A7", accent: "#F2B705", accentInk: "#0D0C0B", badgeBg: "#F2B705", badgeInk: "#0D0C0B", headFont: "'Barlow Condensed', system-ui, sans-serif", radius: "12px", dark: true },
        "food-f2": { bg: "#1B1512", card: "#241C18", ink: "#FBF6EE", muted: "#C9BFB3", accent: "#C9451C", accentInk: "#FFFFFF", badgeBg: "#D9A86C", badgeInk: "#1B1512", headFont: "'Cormorant Garamond', Georgia, serif", radius: "14px", dark: true },
        "food-f3": { bg: "#F7F4EE", card: "#FFFFFF", ink: "#161412", muted: "#5A554E", accent: "#D93822", accentInk: "#FFFFFF", badgeBg: "#161412", badgeInk: "#FFFFFF", headFont: "'Shippori Mincho', Georgia, serif", radius: "10px", dark: false },
        "food-f4": { bg: "#0B0A08", card: "#14120F", ink: "#F5F0E6", muted: "#B8AF9F", accent: "#D4A44B", accentInk: "#0B0A08", badgeBg: "#D4A44B", badgeInk: "#0B0A08", headFont: "'Barlow Condensed', system-ui, sans-serif", radius: "12px", dark: true },
        "food-f5": { bg: "#FBF6EE", card: "#FFFFFF", ink: "#241812", muted: "#6B5A4D", accent: "#8E2B1E", accentInk: "#FFFFFF", badgeBg: "#8E2B1E", badgeInk: "#FFFFFF", headFont: "'Cormorant Garamond', Georgia, serif", radius: "14px", dark: false },
        "food-f6": { bg: "#0A0E0C", card: "#121916", ink: "#F3EFE6", muted: "#A9B4AD", accent: "#C89B54", accentInk: "#0A0E0C", badgeBg: "#C89B54", badgeInk: "#0A0E0C", headFont: "'Shippori Mincho', Georgia, serif", radius: "10px", dark: true },
      };
      var T = THEMES[tplId] || { bg: "#F7F5F0", card: "#FFFFFF", ink: "#141414", muted: "#57534E", accent: "#111111", accentInk: "#FFFFFF", badgeBg: "#111111", badgeInk: "#F5C542", headFont: "system-ui, -apple-system, sans-serif", radius: "14px", dark: false };
      var isDark = Boolean(T.dark);
      var borderCol = isDark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)";

      // Remove/oculta o cardápio fake antigo do template para evitar duplicação (Vitrine Única!)
      document.querySelectorAll(".order-workspace, .bestsellers-band, .builder-band, #mais-pedidas, #monte-sua-pizza, #cardapio, #combo-destaque, .menu-section, .cat-strip-wrap, .promo-section").forEach(function (el) {
        if (el.id !== "sd-catalog-showcase") el.style.display = "none";
      });

      var sec = document.createElement("section");
      sec.id = "sd-catalog-showcase";
      sec.style.cssText = "background:" + T.bg + ";color:" + T.ink + ";padding:56px clamp(1.5rem,4vw,3.8rem) 72px;font-family:Inter,system-ui,-apple-system,sans-serif;border-top:1px solid " + borderCol + ";";

      var inner = document.createElement("div");
      inner.style.cssText = "max-width:1360px;margin:0 auto;";

      // CSS global responsivo da Vitrine (Desktop = grid 4 colunas | Mobile = carrossel horizontal + lista estilo app)
      if (!document.getElementById("sd-vitrine-responsive")) {
        var rStyle = document.createElement("style");
        rStyle.id = "sd-vitrine-responsive";
        rStyle.textContent =
          "html,body{overflow-x:hidden!important;max-width:100%!important;}" +
          "#sd-catalog-showcase .sd-tab-bar{display:flex!important;gap:8px!important;overflow-x:auto!important;overflow-y:hidden!important;scrollbar-width:none!important;-ms-overflow-style:none!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-x!important;cursor:grab;padding:2px 0 4px!important;}" +
          "#sd-catalog-showcase .sd-tab-bar::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}" +
          "#sd-catalog-showcase .sd-feat-grid,#sd-catalog-showcase .sd-cat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px;}" +
          "@media (max-width:768px){" +
            "#sd-catalog-showcase{padding:32px 14px 56px!important;}" +
            "#sd-catalog-showcase .sd-nav-wrap{flex-direction:column!important;align-items:stretch!important;gap:10px!important;}" +
            "#sd-catalog-showcase .sd-tab-bar{flex:none!important;width:100%!important;}" +
            "#sd-catalog-showcase .sd-search-inp{width:100%!important;flex:none!important;max-width:100%!important;box-sizing:border-box!important;border-radius:999px!important;font-size:15px!important;}" +
            "#sd-catalog-showcase .sd-feat-grid{display:flex!important;overflow-x:auto!important;gap:12px!important;scroll-snap-type:x mandatory!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-x!important;padding-bottom:8px;scrollbar-width:none!important;}" +
            "#sd-catalog-showcase .sd-feat-grid::-webkit-scrollbar{display:none!important;}" +
            "#sd-catalog-showcase .sd-feat-grid .sd-card{flex:0 0 80%!important;max-width:295px!important;scroll-snap-align:start!important;}" +
            "#sd-catalog-showcase .sd-cat-grid{grid-template-columns:1fr!important;gap:10px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card{flex-direction:row-reverse!important;align-items:stretch!important;min-height:112px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-img{flex:0 0 108px!important;width:108px!important;height:auto!important;aspect-ratio:1/1!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-img span{display:none!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-body{padding:11px 12px!important;gap:4px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-body h3{font-size:14.5px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-body p{font-size:11.5px!important;-webkit-line-clamp:2!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-foot{padding-top:6px!important;gap:6px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-foot strong{font-size:14px!important;}" +
            "#sd-catalog-showcase .sd-cat-grid .sd-card-foot a,#sd-catalog-showcase .sd-cat-grid .sd-card-foot button{padding:7px 11px!important;font-size:11.5px!important;}" +
            "#horarios{padding-bottom:84px!important;}" +
            "#horarios .btn,#horarios a.btn,#horarios button{width:100%!important;justify-content:center!important;}" +
            "#sd-wa-float{right:12px!important;bottom:max(12px,env(safe-area-inset-bottom))!important;padding:10px 14px!important;font-size:12px!important;}" +
          "}";
        document.head.appendChild(rStyle);
      }

      var enableDragScroll = function (el) {
        if (!el || el.dataset.sdDragBound) return;
        el.dataset.sdDragBound = "1";
        var down = false, startX = 0, scrollLeft = 0, moved = false;
        el.addEventListener("pointerdown", function (e) {
          if (e.pointerType === "touch") return;
          down = true; moved = false; startX = e.pageX - el.offsetLeft; scrollLeft = el.scrollLeft;
        });
        window.addEventListener("pointerup", function () { down = false; });
        el.addEventListener("pointermove", function (e) {
          if (!down) return;
          var x = e.pageX - el.offsetLeft;
          if (Math.abs(x - startX) > 4) moved = true;
          el.scrollLeft = scrollLeft - (x - startX) * 1.4;
        });
        el.addEventListener("click", function (e) {
          if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
        }, true);
      };

      var buildCard = function (it, showBadge) {
        var card = document.createElement("article");
        card.className = "sd-card";
        card.style.cssText = "background:" + T.card + ";border:1px solid " + borderCol + ";border-radius:" + T.radius + ";overflow:hidden;display:flex;flex-direction:column;transition:transform 180ms cubic-bezier(0.23,1,0.32,1),box-shadow 180ms cubic-bezier(0.23,1,0.32,1);";
        var imgWrap = document.createElement("div");
        imgWrap.className = "sd-card-img";
        var isDrinkItem = /(bebid|refri|suco|cervej|drink|agua|água|vinho|energet|energét|chope|chopp)/i.test(String(it.categoryLabel || it.category || ""));
        imgWrap.style.cssText = isDrinkItem
          ? "position:relative;aspect-ratio:4/3;background:#FFFFFF;overflow:hidden;padding:10px;box-sizing:border-box;"
          : "position:relative;aspect-ratio:4/3;background:#18181b;overflow:hidden;";
        var img = document.createElement("img");
        img.loading = "lazy";
        img.alt = it.name || "";
        img.src = (it.imageUrl && /^(https?:\\/\\/|\\.?\\/)/i.test(it.imageUrl)) ? it.imageUrl : makePlaceholder(it.name);
        img.style.cssText = isDrinkItem
          ? "width:100%;height:100%;object-fit:contain;display:block;transition:transform 400ms cubic-bezier(0.23,1,0.32,1);"
          : "width:100%;height:100%;object-fit:cover;display:block;filter:contrast(1.06) brightness(0.94) saturate(1.08);transition:transform 400ms cubic-bezier(0.23,1,0.32,1);";
        img.onerror = function () { this.onerror = null; this.src = makePlaceholder(it.name); };
        imgWrap.appendChild(img);
        if (showBadge) {
          var badge = document.createElement("span");
          badge.textContent = "Mais pedido";
          badge.style.cssText = "position:absolute;top:10px;left:10px;background:" + T.badgeBg + ";color:" + T.badgeInk + ";font-size:11px;font-weight:700;padding:5px 10px;border-radius:999px;letter-spacing:0.03em;";
          imgWrap.appendChild(badge);
        }
        var body = document.createElement("div");
        body.className = "sd-card-body";
        body.style.cssText = "padding:16px;display:flex;flex-direction:column;gap:6px;flex:1;";
        var title = document.createElement("h3");
        title.textContent = it.name;
        title.style.cssText = "margin:0;font-size:16px;font-weight:700;line-height:1.25;color:" + T.ink + ";";
        var desc = document.createElement("p");
        desc.textContent = it.description || "";
        desc.style.cssText = "margin:0;font-size:12.5px;line-height:1.45;color:" + T.muted + ";display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;";
        var foot = document.createElement("div");
        foot.className = "sd-card-foot";
        foot.style.cssText = "margin-top:auto;padding-top:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;";
        var price = document.createElement("strong");
        price.textContent = fmtPrice(it);
        price.style.cssText = "font-size:16px;font-variant-numeric:tabular-nums;color:" + T.ink + ";";
        var btn = document.createElement(hasOrderUrl ? "a" : "button");
        if (hasOrderUrl) {
          btn.target = "_blank";
          btn.rel = "noopener noreferrer";
          btn.href = orderUrl;
        } else {
          btn.type = "button";
          btn.addEventListener("click", function () {
            var existing = sdCart.find(function (c) { return c.name === it.name; });
            if (existing) existing.qty++;
            else sdCart.push({ name: it.name, price: Number(it.price || 0), qty: 1 });
            updateWaFloatBadge();
            btn.textContent = "Adicionado ✓";
            setTimeout(function () { btn.textContent = ctaLabel; }, 900);
          });
        }
        btn.textContent = ctaLabel;
        btn.style.cssText = "background:" + T.accent + ";color:" + (T.accentInk || "#fff") + ";border:0;cursor:pointer;font-size:12px;font-weight:800;padding:9px 14px;border-radius:8px;text-decoration:none;white-space:nowrap;letter-spacing:0.02em;";
        foot.append(price, btn);
        body.append(title);
        if (it.description) body.append(desc);
        body.append(foot);
        card.append(imgWrap, body);
        return card;
      };

      // === Regra Global de Ordenação Estratégica das Seções ===
      // 1) Mais Pedidos / Combos  2) Principais (150g, 90g, Entradas, etc.)  3) Sobremesas  4) Bebidas (por último!)
      var catPriority = function (cat) {
        var txt = (cat.label + " " + cat.key).toLowerCase();
        if (/combo|mais\s*pedid|destaqu|promo/.test(txt)) return 10;
        if (/150g|artesanal|burger|hamburg|especial|pizza|combinad|sashimi/.test(txt) && !/90g|smash/.test(txt)) return 20;
        if (/90g|smash|junior|kids|roll|uramaki|temaki/.test(txt)) return 30;
        if (/entrada|porc|porç|frita|acompanha|aperitiv|poke|quente/.test(txt)) return 40;
        if (/sobremes|doce|milk|shake/.test(txt)) return 80;
        if (/bebid|refri|suco|cervej|drink|agua|água/.test(txt)) return 90;
        return 50;
      };
      var orderedCats = cats.slice().sort(function (a, b) { return catPriority(a) - catPriority(b); });

      // Barra superior de atalhos (rola direto até cada seção) + busca em tempo real
      var navWrap = document.createElement("div");
      navWrap.className = "sd-nav-wrap";
      navWrap.style.cssText = "position:sticky;top:70px;z-index:40;background:" + T.bg + ";padding:12px 0 12px;margin-bottom:26px;border-bottom:1px solid " + borderCol + ";display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;";
      var tabBar = document.createElement("div");
      tabBar.className = "sd-tab-bar";
      var searchInp = document.createElement("input");
      searchInp.className = "sd-search-inp";
      searchInp.type = "search";
      searchInp.placeholder = "Buscar no cardápio...";
      searchInp.style.cssText = "min-width:200px;flex:0 1 260px;padding:10px 16px;border-radius:999px;border:1px solid " + borderCol + ";background:" + T.card + ";color:" + T.ink + ";font-size:13.5px;";
      enableDragScroll(tabBar);

      var makeAnchor = function (targetId, label, activeStyle) {
        var a = document.createElement("a");
        a.href = "#" + targetId;
        a.textContent = label;
        a.style.cssText = "white-space:nowrap;padding:8px 14px;border-radius:999px;font-size:12.5px;font-weight:700;text-decoration:none;border:1px solid " + (activeStyle ? T.accent : borderCol) + ";" + (activeStyle ? ("background:" + T.accent + ";color:" + (T.accentInk || "#fff") + ";") : ("background:" + T.card + ";color:" + T.ink + ";"));
        return a;
      };
      tabBar.appendChild(makeAnchor("sd-sec-featured", "★ Mais Pedidos", true));
      orderedCats.forEach(function (c) {
        tabBar.appendChild(makeAnchor("sd-sec-" + c.key, c.label.split("(")[0].trim(), false));
      });
      navWrap.append(tabBar, searchInp);
      inner.appendChild(navWrap);

      // Sincroniza automaticamente a navegação do header (desktop) e o menu mobile (#mobile-nav-links)
      // com as categorias REAIS do estabelecimento, evitando links mortos para seções ocultas.
      var realNavItems = orderedCats.map(function (c) {
        var cleanLabel = c.label.split("(")[0].trim();
        return { id: "sd-sec-" + c.key, label: cleanLabel };
      });
      var scrollToAnchor = function (targetId) {
        var target = document.getElementById(targetId);
        if (!target) return false;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        return true;
      };
      var headerNavEl = document.querySelector("header .header-nav, .site-header .header-nav");
      if (headerNavEl && realNavItems.length > 0) {
        headerNavEl.innerHTML = "";
        realNavItems.slice(0, 4).forEach(function (it) {
          var a = document.createElement("a");
          a.href = "#" + it.id;
          a.textContent = it.label;
          a.addEventListener("click", function (ev) {
            if (scrollToAnchor(it.id)) ev.preventDefault();
          });
          headerNavEl.appendChild(a);
        });
        if (document.getElementById("horarios")) {
          var ah = document.createElement("a");
          ah.href = "#horarios";
          ah.textContent = "Horários";
          ah.addEventListener("click", function (ev) {
            if (scrollToAnchor("horarios")) ev.preventDefault();
          });
          headerNavEl.appendChild(ah);
        }
      }
      var mobileNavEl = document.getElementById("mobile-nav-links");
      if (mobileNavEl && realNavItems.length > 0) {
        mobileNavEl.innerHTML = "";
        var allMobileItems = [{ id: "sd-sec-featured", label: "★ Mais Pedidos" }].concat(realNavItems);
        if (document.getElementById("horarios")) allMobileItems.push({ id: "horarios", label: "Horários & Endereço" });
        allMobileItems.forEach(function (it) {
          var a = document.createElement("a");
          a.href = "#" + it.id;
          a.textContent = it.label;
          a.addEventListener("click", function (ev) {
            if (scrollToAnchor(it.id)) ev.preventDefault();
          });
          mobileNavEl.appendChild(a);
        });
      }

      var sectionsContainer = document.createElement("div");
      sectionsContainer.id = "sd-sections-container";
      inner.appendChild(sectionsContainer);

      var renderAllSections = function () {
        sectionsContainer.innerHTML = "";
        var q = String(searchInp.value || "").trim().toLowerCase();
        var matchQ = function (it) {
          if (!q) return true;
          return String(it.name || "").toLowerCase().includes(q) || String(it.description || "").toLowerCase().includes(q);
        };

        // 1) Seção Mais Pedidos / Destaques
        var featFiltered = featured.filter(matchQ);
        if (featFiltered.length > 0) {
          var fs = document.createElement("section");
          fs.id = "sd-sec-featured";
          fs.style.cssText = "scroll-margin-top:170px;margin-bottom:46px;";
          var fh = document.createElement("h2");
          fh.textContent = niche === "food" ? "Mais Pedidos" : "Destaques";
          fh.style.cssText = "margin:0 0 18px;font-family:" + T.headFont + ";font-size:clamp(28px,3.8vw,40px);font-weight:800;text-transform:uppercase;letter-spacing:0.01em;color:" + T.ink + ";border-left:4px solid " + T.accent + ";padding-left:12px;";
          var fg = document.createElement("div");
          fg.className = "sd-feat-grid";
          featFiltered.forEach(function (it) { fg.appendChild(buildCard(it, true)); });
          enableDragScroll(fg);
          fs.append(fh, fg);
          sectionsContainer.appendChild(fs);
        }

        // 2) Cada categoria em sua PRÓPRIA seção separada (150g, 90g, Entradas ... Sobremesas e Bebidas por último)
        orderedCats.forEach(function (c) {
          var catItems = items.filter(function (it) {
            return String(it.category || it.categoryLabel || "").toLowerCase() === c.key && matchQ(it);
          });
          if (!catItems.length) return;
          var cs = document.createElement("section");
          cs.id = "sd-sec-" + c.key;
          cs.style.cssText = "scroll-margin-top:170px;margin-bottom:46px;";
          var ch = document.createElement("div");
          ch.style.cssText = "display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:18px;border-bottom:1px solid " + borderCol + ";padding-bottom:10px;";
          var ct = document.createElement("h2");
          ct.textContent = c.label;
          ct.style.cssText = "margin:0;font-family:" + T.headFont + ";font-size:clamp(24px,3.2vw,34px);font-weight:800;text-transform:uppercase;letter-spacing:0.01em;color:" + T.ink + ";";
          var cc = document.createElement("span");
          cc.textContent = catItems.length + (catItems.length === 1 ? " item" : " itens");
          cc.style.cssText = "font-size:12px;font-weight:600;color:" + T.muted + ";white-space:nowrap;";
          ch.append(ct, cc);
          var cg = document.createElement("div");
          cg.className = "sd-cat-grid";
          catItems.forEach(function (it) { cg.appendChild(buildCard(it, Boolean(it.featured))); });
          cs.append(ch, cg);
          sectionsContainer.appendChild(cs);
        });
      };

      searchInp.addEventListener("input", renderAllSections);
      renderAllSections();
      sec.appendChild(inner);

      var heroEl = document.querySelector("section.hero, .hero, main > section");
      if (heroEl && heroEl.parentNode) {
        heroEl.parentNode.insertBefore(sec, heroEl.nextSibling);
      } else {
        document.body.appendChild(sec);
      }
    } catch (e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { applyAppearanceLive(window.__LEAD_DATA__); applyIdentityAndFavicon(window.__LEAD_DATA__); applyOrderUrlCtas(window.__LEAD_DATA__); applyInlineEdits(window.__LEAD_DATA__); ensureFloatingWhatsApp(window.__LEAD_DATA__); applyHeroAndSubTheme(window.__LEAD_DATA__); renderGlobalVitrine(window.__LEAD_DATA__); });
  } else {
    applyAppearanceLive(window.__LEAD_DATA__);
    applyIdentityAndFavicon(window.__LEAD_DATA__);
    applyOrderUrlCtas(window.__LEAD_DATA__);
    applyInlineEdits(window.__LEAD_DATA__);
    setTimeout(function () { applyInlineEdits(window.__LEAD_DATA__); }, 180);
    ensureFloatingWhatsApp(window.__LEAD_DATA__);
    applyHeroAndSubTheme(window.__LEAD_DATA__);
    renderGlobalVitrine(window.__LEAD_DATA__);
  }
  document.addEventListener("site-denny:lead-data", function (ev) { applyAppearanceLive(ev.detail); applyIdentityAndFavicon(ev.detail); applyOrderUrlCtas(ev.detail); applyInlineEdits(ev.detail); ensureFloatingWhatsApp(ev.detail); applyHeroAndSubTheme(ev.detail); renderGlobalVitrine(ev.detail); });
  window.addEventListener("message", function (ev) {
    if (ev.data && ev.data.type === "site-denny:update-lead" && ev.data.payload) {
      applyLeadPayload(ev.data.payload);
    }
  });
})();
</script>`;

  let html = String(rawHtml || "");
  if (/<script\s+id=["']lead-data["'][^>]*>[\s\S]*?<\/script>/i.test(html)) {
    html = html.replace(/<script\s+id=["']lead-data["'][^>]*>[\s\S]*?<\/script>/i, dataTag);
  } else if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `  ${dataTag}\n</head>`);
  } else {
    html = `${dataTag}\n${html}`;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `  ${bridgeScript}\n</body>`);
  } else {
    html = `${html}\n${bridgeScript}`;
  }
  return html;
}


const OVERRIDE_FONT_MAP = {
  "serif-sans": {
    url: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
    display: '"Instrument Serif", Georgia, serif',
    text: '"Plus Jakarta Sans", system-ui, sans-serif',
  },
  "editorial-clean": {
    url: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600;700&display=swap",
    display: '"Fraunces", Georgia, serif',
    text: '"Inter", system-ui, sans-serif',
  },
  "grotesk-bold": {
    url: "https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap",
    display: '"Oswald", system-ui, sans-serif',
    text: '"Inter", system-ui, sans-serif',
  },
};
const OVERRIDE_RADIUS_MAP = { reto: "0px", medio: "10px", médio: "10px", arredondado: "18px" };

/**
 * Mapa de textos de exemplo originais de cada um dos 10 templates.
 * Usado por replaceTemplatePlaceholders() para garantir que nenhum dado fictício
 * (nome, bairro, cidade, endereço ou telefone) vaze nas demos/publicações reais.
 */
const TEMPLATE_PLACEHOLDERS = {
  "barber-b1": {
    brands: ["Barbearia Exclusiva", "Exclusiva"],
    neighborhoods: ["Cidade Nova"],
    cities: ["Indaiatuba"],
    cityShorts: [],
    addresses: ["Rua dos Andradas, 418"],
    ceps: ["13330-000", "13330-110", "13330"],
    phonesDigits: ["5519998421104"],
    phonesFormatted: ["(19) 99842-1104", "+55 19 99842-1104", "19 99842-1104", "99842-1104"],
  },
  "barber-b2": {
    brands: ["Ambertrim Barber House", "Ambertrim House", "Ambertrim"],
    neighborhoods: ["Anhangabaú"],
    cities: ["Jundiaí"],
    cityShorts: [],
    addresses: ["Rua do Retiro, 1140 - Anhangabaú, Jundiaí - SP, 13209-000", "Rua do Retiro, 1140", "Rua do Retiro", "Retiro"],
    ceps: ["13209-000", "13209-"],
    phonesDigits: ["5511996418820"],
    phonesFormatted: ["(11) 99641-8820", "+55 11 99641-8820", "11 99641-8820", "99641-8820"],
  },
  "barber-b3": {
    brands: ["Golden Blend Barbers", "Golden Blend Club", "Golden Blend"],
    neighborhoods: ["Jardim Botânico"],
    cities: ["Ribeirão Preto"],
    cityShorts: [],
    addresses: ["Av. Wladimir Meirelles Ferreira, 1450", "Av. Wladimir Meirelles"],
    ceps: ["14021-630", "14021-"],
    phonesDigits: ["5516997145200"],
    phonesFormatted: ["(16) 99714-5200", "+55 16 99714-5200", "16 99714-5200", "99714-5200"],
  },
  "food-f1": {
    brands: ["Brasa House Burger", "Brasa House", "BRASA"],
    neighborhoods: ["Jardim Aquarius", "Aquarius", "Urbanova", "Vila Adyana", "Esplanada"],
    cities: ["São José dos Campos", "Sao Jose dos Campos"],
    cityShorts: ["SJC"],
    addresses: ["Av. Cassiano Ricardo, 800", "Av. Cassiano Ricardo, 620", "Av. Cassiano Ricardo", "Cassiano Ricardo"],
    ceps: ["12246-870", "12246-000"],
    phonesDigits: ["5512997184402"],
    phonesFormatted: ["(12) 99718-4402", "+55 12 99718-4402", "12 99718-4402", "99718-4402"],
  },
  "food-f2": {
    brands: ["Forno Nobile", "Nobile"],
    neighborhoods: ["Parque Campolim", "Campolim"],
    cities: ["Sorocaba"],
    cityShorts: [],
    addresses: ["Av. Antônio Carlos Comitre, 980 - Parque Campolim, Sorocaba - SP, 18047-620", "Av. Antônio Carlos Comitre, 980", "Av. Comitre, 1200", "Comitre"],
    ceps: ["18047-620", "18047-"],
    phonesDigits: ["5515997426610"],
    phonesFormatted: ["(15) 99742-6610", "+55 15 99742-6610", "15 99742-6610", "99742-6610"],
  },
  "food-f3": {
    brands: ["TORA Sushi &amp; Rolls", "TORA Sushi & Rolls", "TORA Sushi", "TORA"],
    neighborhoods: ["Cambuí"],
    cities: ["Campinas"],
    cityShorts: [],
    addresses: ["Rua Maria Monteiro, 900", "Rua Maria Monteiro, 740", "Maria Monteiro"],
    ceps: ["13025-151", "13025-002", "13025-"],
    phonesDigits: ["5519996128840"],
    phonesFormatted: ["(19) 99612-8840", "+55 19 99612-8840", "19 99612-8840", "99612-8840"],
  },
  "auto-a1": {
    brands: ["Apex Detail Studio", "APEX"],
    neighborhoods: ["Taquaral"],
    cities: ["Campinas"],
    cityShorts: [],
    addresses: ["Av. Nossa Senhora de Fátima, 1180 - Taquaral, Campinas - SP, 13076-000", "Av. Nossa Senhora de Fátima, 1180", "Av. Nossa Senhora de Fátima"],
    ceps: ["13076-000", "13076-"],
    phonesDigits: ["5519998347710"],
    phonesFormatted: ["(19) 99834-7710", "+55 19 99834-7710", "19 99834-7710", "99834-7710"],
  },
  "auto-a2": {
    brands: ["Veloce Auto Studio", "Veloce"],
    neighborhoods: ["Jardim Botânico", "Fiúsa"],
    cities: ["Ribeirão Preto"],
    cityShorts: [],
    addresses: ["Av. Professor João Fiúsa, 1890", "Av. Fiúsa"],
    ceps: ["14024-250", "14024-"],
    phonesDigits: ["5516997854410"],
    phonesFormatted: ["(16) 99785-4410", "+55 16 99785-4410", "16 99785-4410", "99785-4410"],
  },
  "beauty-e1": {
    brands: ["Lumière Estética &amp; Face", "Lumière Estética & Face", "Lumière"],
    neighborhoods: ["Cambuí"],
    cities: ["Campinas"],
    cityShorts: [],
    addresses: ["Rua Coronel Quirino, 1420 - Cambuí, Campinas - SP, 13025-002", "Rua Coronel Quirino, 1420", "Rua Coronel Quirino"],
    ceps: ["13025-002", "13025-"],
    phonesDigits: ["5519997403180"],
    phonesFormatted: ["(19) 99740-3180", "+55 19 99740-3180", "19 99740-3180", "99740-3180"],
  },
  "beauty-e2": {
    brands: ["Clínica Véra", "Véra"],
    neighborhoods: ["Anhangabaú"],
    cities: ["Jundiaí"],
    cityShorts: [],
    addresses: ["Av. Nove de Julho, 2410", "Av. Nove de Julho", "Nove de Julho"],
    ceps: ["13208-056", "13208-"],
    phonesDigits: ["5511998245100"],
    phonesFormatted: ["(11) 99824-5100", "+55 11 99824-5100", "11 99824-5100", "99824-5100"],
  },
};

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeSafeText(str) {
  return String(str || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function normalizeBrPhoneDigits(rawDigits, fallbackWhatsapp = "") {
  const digits = String(rawDigits || fallbackWhatsapp || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

function formatBrPhone(rawDigits, fallbackWhatsapp = "") {
  const cleanFallback = String(fallbackWhatsapp || "").trim();
  if (cleanFallback && /\(\d{2}\)/.test(cleanFallback)) return cleanFallback;
  const full = normalizeBrPhoneDigits(rawDigits, fallbackWhatsapp);
  const local = full.startsWith("55") ? full.slice(2) : full;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return cleanFallback || full;
}

/**
 * Substitui diretamente no HTML os textos de placeholder do template pelos dados reais do lead.
 */
export function replaceTemplatePlaceholders(rawHtml, templateId = "", leadPayload = {}) {
  let html = String(rawHtml || "");
  const tplKey = String(templateId || leadPayload.templateId || "").trim();
  const cfg = TEMPLATE_PLACEHOLDERS[tplKey];

  const nome = escapeSafeText(String(leadPayload.nome || "").trim());
  const bairro = escapeSafeText(String(leadPayload.bairro || "").trim());
  const cidade = escapeSafeText(String(leadPayload.cidade || "").trim());
  const estado = escapeSafeText(String(leadPayload.estado || "SP").trim().toUpperCase());
  const endereco = escapeSafeText(String(leadPayload.endereco || "").trim());
  const waDigits = normalizeBrPhoneDigits(leadPayload.whatsappDigits, leadPayload.whatsapp);
  const waFormatted = escapeSafeText(formatBrPhone(leadPayload.whatsappDigits, leadPayload.whatsapp));

  // Constrói endereço exibido com fallback limpo (sem vazar rua de exemplo)
  const displayAddress = endereco || [bairro, cidade].filter(Boolean).join(", ");
  const displayNeighborhood = bairro || cidade;
  const cityShort = cidade ? (cidade.length <= 16 ? cidade : `${cidade.split(" ")[0]}`) : "";

  const replaceCaseAware = (input, target, replacement) => {
    const useBoundary = /^[A-Za-zÀ-ÿ0-9]{2,10}$/.test(target) && target.length <= 5;
    const pattern = useBoundary ? `\\b${escapeRegExp(target)}\\b` : escapeRegExp(target);
    return input.replace(new RegExp(pattern, "gi"), (match) => {
      const isAllCaps = match === match.toUpperCase() && /[A-ZÀ-Ý]/.test(match);
      return isAllCaps ? replacement.toUpperCase() : replacement;
    });
  };

  if (cfg) {
    // 0. Limpa frase de bairros de entrega
    if (cidade) {
      html = html.replace(/Entregas\s+em\s+[^<.\n]{8,140}/gi, `Entregas em ${cidade} e região`);
    }

    // 1. Nome da marca em PASSADA ÚNICA (mais longo primeiro — evita "Burger Land Land House Burger")
    if (nome) {
      const sortedBrands = [...cfg.brands].sort((a, b) => b.length - a.length);
      const brandAlternation = sortedBrands
        .map((b) => {
          const useB = /^[A-Za-zÀ-ÿ0-9]{2,10}$/.test(b) && b.length <= 5;
          return useB ? `\\b${escapeRegExp(b)}\\b` : escapeRegExp(b);
        })
        .join("|");
      if (brandAlternation) {
        html = html.replace(new RegExp(brandAlternation, "gi"), (match) => {
          const isAllCaps = match === match.toUpperCase() && /[A-ZÀ-Ý]/.test(match);
          return isAllCaps ? nome.toUpperCase() : nome;
        });
      }
      // Placeholders placehold.co text=Brasa+House+Burger
      const plusName = encodeURIComponent(nome).replace(/%20/g, "+");
      html = html.replace(/placehold\.co\/([^"'?]+)\?text=[^"'&\s]+/gi, `placehold.co/$1?text=${plusName}`);
    }

    // 2. Endereços (mais longos primeiro, case-insensitive)
    if (displayAddress) {
      const sortedAddrs = [...cfg.addresses].sort((a, b) => b.length - a.length);
      for (const addr of sortedAddrs) {
        html = replaceCaseAware(html, addr, displayAddress);
      }
    }

    // 3. Bairros (case-insensitive)
    if (displayNeighborhood) {
      const sortedHoods = [...cfg.neighborhoods].sort((a, b) => b.length - a.length);
      for (const hood of sortedHoods) {
        html = replaceCaseAware(html, hood, displayNeighborhood);
      }
    }

    // 3b. Remove duplicação "— Bairro" / "– Bairro" / "&mdash; Bairro" DEPOIS de substituir endereço e bairro
    if (displayAddress && displayNeighborhood && displayAddress.toLowerCase().includes(displayNeighborhood.toLowerCase())) {
      html = html.replace(new RegExp(`\\s*(?:—|–|&mdash;|&ndash;)\\s*${escapeRegExp(displayNeighborhood)}(?=\\s*<|\\s*$)`, "gi"), "");
    }

    // 4. Cidade e sigla curta (ex: SJC)
    if (cidade) {
      const sortedCities = [...cfg.cities].sort((a, b) => b.length - a.length);
      for (const city of sortedCities) {
        html = replaceCaseAware(html, city, cidade);
      }
      for (const shortCode of cfg.cityShorts) {
        html = html.replace(new RegExp(`\\b${escapeRegExp(shortCode)}\\b`, "gi"), cityShort);
      }
    }

    // 5. CEPs fictícios
    const realCep = escapeSafeText(String(leadPayload.cep || "").trim());
    if (Array.isArray(cfg.ceps) && cfg.ceps.length > 0) {
      for (const cep of cfg.ceps) {
        const cepEsc = escapeRegExp(cep);
        if (realCep) {
          html = html.replace(new RegExp(`${cepEsc}\\d*`, "g"), realCep);
        } else {
          html = html.replace(new RegExp(`\\s*(?:&middot;|,|·|-)?\\s*CEP\\s*${cepEsc}\\d*`, "gi"), "");
          html = html.replace(new RegExp(`"postalCode"\\s*:\\s*"${cepEsc}\\d*"`, "gi"), `"postalCode": ""`);
          html = html.replace(new RegExp(`,?\\s*${cepEsc}\\d*`, "g"), "");
        }
      }
    }

    // 6. WhatsApp (dígitos, +55 DD 9XXXX-XXXX e formatos exibidos)
    if (waDigits) {
      for (const ph of cfg.phonesDigits) {
        html = html.replace(new RegExp(escapeRegExp(ph), "g"), waDigits);
      }
    }
    if (waFormatted) {
      const sortedFmts = [...cfg.phonesFormatted].sort((a, b) => b.length - a.length);
      for (const fmt of sortedFmts) {
        html = html.replace(new RegExp(escapeRegExp(fmt), "g"), waFormatted);
      }
    }
  }

  // Fallback global para +55 DD 9XXXX-XXXX, Google Maps query e links wa.me/
  if (waFormatted) {
    html = html.replace(/\+55\s*\d{2}\s*\d{4,5}-\d{4}/g, waFormatted);
  }
  if (waDigits) {
    html = html.replace(/wa\.me\/\d{10,15}/gi, `wa.me/${waDigits}`);
  }
  if (displayAddress || cidade) {
    const mapsQuery = encodeURIComponent([displayAddress, cidade, estado].filter(Boolean).join(", ")).replace(/%20/g, "+");
    html = html.replace(/https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=[^"']+/gi, `https://www.google.com/maps/search/?api=1&amp;query=${mapsQuery}`);
    html = html.replace(/https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=[^"']+/gi, `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`);
  }
  if (nome && /<title>[\s\S]*?<\/title>/i.test(html)) {
    const loc = [bairro, cidade].filter(Boolean).join(", ");
    const titleText = loc ? `${nome} | ${loc} - ${estado}` : `${nome} | ${estado}`;
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleText}</title>`);
  }

  return html;
}


/**
 * Monta o HTML final clonando 100% do template original `templates/{templateId}/index.html`.
 * Em modo demo (`isOfficial=false`): adiciona `noindex, nofollow` + banner discreto.
 * Em modo produção (`isOfficial=true`): remove banner, ativa `index, follow` e injeta Schema JSON-LD.
 */
export function buildFaithfulTemplateHtml({
  rawHtml,
  templateId = "",
  leadPayload = {},
  appearance = {},
  isOfficial = false,
  schemaJsonLd = "",
} = {}) {
  const personalizedHtml = replaceTemplatePlaceholders(
    rawHtml,
    templateId || leadPayload.templateId || "",
    leadPayload
  );
  let html = injectLeadDataIntoTemplateHtml(personalizedHtml, leadPayload);

  // Overrides leves de aparência (cor, tipografia, bordas) — zero alteração estrutural
  const cssVars = [];
  let fontLink = "";
  const fp = OVERRIDE_FONT_MAP[String(appearance.fontPair || "").trim()];
  if (fp) {
    fontLink = `<link rel="stylesheet" href="${fp.url}">`;
    cssVars.push(`--font-display: ${fp.display}; --font-text: ${fp.text};`);
  }
  const rad = OVERRIDE_RADIUS_MAP[String(appearance.radius || "").trim().toLowerCase()];
  if (rad) cssVars.push(`--radius: ${rad};`);
  const acc = String(appearance.brandAccent || appearance.accent || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(acc)) {
    cssVars.push(`--brand-accent: ${acc}; --accent: ${acc};`);
  }
  if (cssVars.length > 0 && /<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `  ${fontLink}\n  <style id="sd-overrides">:root { ${cssVars.join(" ")} }</style>\n</head>`);
  }

  // Controle SEO robots (noindex em demo vs index em produção)
  html = html.replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, "");
  const robotsMeta = isOfficial
    ? `<meta name="robots" content="index, follow">`
    : `<meta name="robots" content="noindex, nofollow">`;
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `  ${robotsMeta}\n</head>`);
  }

  // Schema JSON-LD automático (apenas em produção oficial ou quando informado)
  if (isOfficial && schemaJsonLd) {
    const ldObj = {
      "@context": "https://schema.org",
      "@type": String(schemaJsonLd),
      name: String(leadPayload.nome || "").trim(),
      ...(leadPayload.whatsapp ? { telephone: String(leadPayload.whatsapp) } : {}),
      ...(leadPayload.endereco || leadPayload.cidade
        ? {
            address: {
              "@type": "PostalAddress",
              ...(leadPayload.endereco ? { streetAddress: String(leadPayload.endereco) } : {}),
              ...(leadPayload.cidade ? { addressLocality: String(leadPayload.cidade) } : {}),
              addressRegion: String(leadPayload.estado || "SP"),
              addressCountry: "BR",
            },
          }
        : {}),
    };
    const safeLd = JSON.stringify(ldObj).replace(/</g, "\\u003c");
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `  <script type="application/ld+json">${safeLd}</script>\n</head>`);
    }
  }

  // Limpa/substitui cupons fictícios de exemplo (ex.: TORA15, DIRETO10, FORNO10)
  const realCoupon = escapeSafeText(String(leadPayload.couponCode || "").trim());
  if (realCoupon) {
    html = html.replace(/\b(?:TORA15|DIRETO10|FORNO10)\b/gi, realCoupon);
  } else {
    html = html.replace(/\s*(?:&bull;|·|•)\s*<b>\s*Cupom\s+[A-Z0-9]+\s*<\/b>/gi, "");
    html = html.replace(/\s*(?:&bull;|·|•)\s*Cupom\s+[A-Z0-9]+(?:\s*\([^)]*\))?/gi, "");
    html = html.replace(/<strong>\s*Cupom\s+[A-Z0-9]+(?:\s*\([^)]*\))?\s*<\/strong>/gi, "");
    html = html.replace(/10%\s*OFF\s*com\s+[A-Z0-9]+/gi, "Desconto direto no pedido");
    html = html.replace(/\b(?:TORA15|DIRETO10|FORNO10)\b/gi, "");
  }

  // Injeta favicon (ícone da aba do navegador) + logo do lead no cabeçalho substituindo a marca original
  const logoSrc = String(leadPayload.logoUrl || leadPayload.logo || "").trim();
  if (logoSrc && (/^\.?\//.test(logoSrc) || /^https?:\/\//i.test(logoSrc) || /^data:image\//i.test(logoSrc))) {
    const safeLogoSrc = logoSrc.replace(/"/g, "&quot;");
    const safeAlt = String(leadPayload.nome || "Logo").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    // Favicon automático no <head>
    html = html.replace(/<link\s+rel=["'](?:shortcut\s+)?icon["'][^>]*>\s*/gi, "");
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `  <link rel="icon" href="${safeLogoSrc}" />\n  <link rel="apple-touch-icon" href="${safeLogoSrc}" />\n</head>`);
    }
    const logoImgTag = `<img src="${safeLogoSrc}" alt="${safeAlt}" data-sd-logo="1" style="height:40px;max-width:160px;width:auto;object-fit:contain;border-radius:6px;display:block;" />`;
    if (/<a[^>]*class=["'][^"']*(?:logo|brand)[^"']*["'][^>]*>[\s\S]*?<\/a>/i.test(html) && !/data-sd-logo=/i.test(html)) {
      html = html.replace(/(<a[^>]*class=["'][^"']*(?:logo|brand)[^"']*["'][^>]*>)[\s\S]*?(<\/a>)/i, `$1${logoImgTag}$2`);
    } else if (/<header[^>]*>/i.test(html) && !/data-sd-logo=/i.test(html)) {
      html = html.replace(/<header([^>]*)>/i, `<header$1><span class="sd-header-logo" style="display:inline-flex;align-items:center;">${logoImgTag}</span>`);
    }
  }

  // Remove banner antigo antes de decidir se exibe em modo demo
  html = html.replace(/<div\s+id=["']sd-demo-banner["'][\s\S]*?<\/div>\s*/gi, "");
  if (!isOfficial) {
    const brand = String(leadPayload.nome || "este negócio").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const banner = `<div id="sd-demo-banner" role="note" style="background:#141416;color:#d6d3cd;border-bottom:1px solid rgba(255,255,255,0.12);font:500 12px/1.35 system-ui,-apple-system,sans-serif;text-align:center;padding:6px 12px;"><span>Prévia ilustrativa personalizada para <strong style="color:#f2efe9;">${brand}</strong> — sujeita a ajustes antes da publicação oficial.</span></div>`;
    if (/<body[^>]*>/i.test(html)) {
      html = html.replace(/<body[^>]*>/i, (m) => `${m}\n  ${banner}`);
    }
  }

  return html;
}

/**
 * Injeta o bridge interativo de "Clique para Editar (ao vivo)".
 * SOMENTE usado em preview (`GET /demo/:slug?studioEdit=1`) — NUNCA em produção.
 */
export function injectStudioInlineEditBridge(rawHtml = "") {
  const bridge = `<style id="sd-inline-edit-style">
    .sd-ie-hover { outline: 2px dashed #eab308 !important; outline-offset: 2px !important; cursor: pointer !important; }
    .sd-ie-editing { outline: 2px solid #eab308 !important; outline-offset: 2px !important; background: rgba(234,179,8,0.08) !important; cursor: text !important; }
  </style>
  <script id="sd-inline-edit-script">
  (function () {
    var active = true;
    var EDIT_SEL = "h1, h2, h3, h4, p, span, strong, b, small, button, a, img, li";
    var lastHover = null;
    var miniBar = null;
    var interactingWithBar = false;
    var currentFinish = null;

    function showMiniToolbar(el, onCommit) {
      if (!miniBar) {
        miniBar = document.createElement("div");
        miniBar.id = "sd-ie-toolbar";
        miniBar.style.cssText = "position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:8px 10px;border-radius:16px;background:#111318;color:#f3f4f6;border:1px solid rgba(255,255,255,0.22);box-shadow:0 16px 40px rgba(0,0,0,0.7);font:600 12px/1 system-ui,sans-serif;";
        miniBar.innerHTML =
          '<input type="color" id="sd-ie-color" title="Cor do texto" style="width:26px;height:26px;border:0;background:none;cursor:pointer;padding:0;">' +
          '<select id="sd-ie-font" title="Fonte" style="background:#262a34;color:#fff;border:1px solid rgba(255,255,255,0.16);border-radius:6px;padding:4px 6px;font-size:11px;cursor:pointer;">' +
            '<option value="">Fonte padrão</option>' +
            '<option value="Barlow Condensed, sans-serif">Barlow Condensed</option>' +
            '<option value="Oswald, sans-serif">Oswald</option>' +
            '<option value="Inter, sans-serif">Inter</option>' +
            '<option value="Cormorant Garamond, serif">Cormorant Garamond</option>' +
            '<option value="Shippori Mincho, serif">Shippori Mincho</option>' +
            '<option value="Caveat, cursive">Caveat (Cursiva)</option>' +
          '</select>' +
          '<button type="button" id="sd-ie-sm" title="Diminuir fonte" style="background:#262a34;color:#fff;border:0;border-radius:6px;padding:5px 8px;cursor:pointer;">A-</button>' +
          '<button type="button" id="sd-ie-lg" title="Aumentar fonte" style="background:#262a34;color:#fff;border:0;border-radius:6px;padding:5px 8px;cursor:pointer;">A+</button>' +
          '<button type="button" id="sd-ie-bold" title="Negrito" style="background:#262a34;color:#fff;border:0;border-radius:6px;padding:5px 8px;cursor:pointer;"><b>B</b></button>' +
          '<button type="button" id="sd-ie-done" style="background:#eab308;color:#111;border:0;border-radius:999px;padding:6px 12px;font-weight:800;cursor:pointer;">OK</button>';
        document.body.appendChild(miniBar);
      }
      miniBar.style.display = "flex";
      miniBar.onpointerdown = function (e) { e.stopPropagation(); interactingWithBar = true; };
      miniBar.onmousedown = function (e) { e.stopPropagation(); interactingWithBar = true; };
      miniBar.onclick = function (e) { e.stopPropagation(); };
      var colorInp = miniBar.querySelector("#sd-ie-color");
      var fontSel = miniBar.querySelector("#sd-ie-font");
      fontSel.value = "";
      var emitPatch = function () {
        var val = (el.textContent || "").trim();
        var hasRichSpan = Boolean(el.querySelector && el.querySelector("span[style]"));
        var richHtml = hasRichSpan ? el.innerHTML : "";
        var stylePatch = {};
        if (el.style.color) stylePatch.color = el.style.color;
        if (el.style.fontSize) stylePatch.fontSize = el.style.fontSize;
        if (el.style.fontWeight) stylePatch.fontWeight = el.style.fontWeight;
        if (el.style.fontFamily) stylePatch.fontFamily = el.style.fontFamily;
        window.parent.postMessage({
          type: "STUDIO_INLINE_EDIT",
          fieldHint: guessFieldHint(el),
          selector: buildSelector(el),
          value: val,
          html: richHtml,
          stylePatch: stylePatch,
        }, "*");
      };
      var applyStyle = function (prop, val) {
        var sel = window.getSelection ? window.getSelection() : null;
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          var range = sel.getRangeAt(0);
          if (el.contains(range.commonAncestorContainer)) {
            var ancEl = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
            if (ancEl && ancEl !== el && ancEl.tagName === "SPAN" && (ancEl.textContent || "").trim() === (sel.toString() || "").trim()) {
              ancEl.style.setProperty(prop, val, "important");
              emitPatch();
              return;
            }
            var span = document.createElement("span");
            span.style.setProperty(prop, val, "important");
            try {
              span.appendChild(range.extractContents());
              range.insertNode(span);
              sel.removeAllRanges();
              var nr = document.createRange();
              nr.selectNodeContents(span);
              sel.addRange(nr);
              emitPatch();
              return;
            } catch (err) {}
          }
        }
        el.style.setProperty(prop, val, "important");
        emitPatch();
      };
      colorInp.onclick = function (e) { e.stopPropagation(); interactingWithBar = true; };
      colorInp.oninput = function () { applyStyle("color", colorInp.value); };
      colorInp.onchange = function () { applyStyle("color", colorInp.value); interactingWithBar = false; };
      fontSel.onmousedown = function (e) { e.stopPropagation(); interactingWithBar = true; };
      fontSel.onchange = function () {
        if (fontSel.value) applyStyle("font-family", fontSel.value);
        else el.style.removeProperty("font-family");
        interactingWithBar = false;
      };
      miniBar.querySelector("#sd-ie-sm").onclick = function (e) {
        e.preventDefault(); e.stopPropagation();
        var cur = parseFloat(getComputedStyle(el).fontSize) || 16;
        applyStyle("font-size", Math.max(10, cur - 2) + "px");
        interactingWithBar = false;
      };
      miniBar.querySelector("#sd-ie-lg").onclick = function (e) {
        e.preventDefault(); e.stopPropagation();
        var cur = parseFloat(getComputedStyle(el).fontSize) || 16;
        applyStyle("font-size", Math.min(120, cur + 2) + "px");
        interactingWithBar = false;
      };
      miniBar.querySelector("#sd-ie-bold").onclick = function (e) {
        e.preventDefault(); e.stopPropagation();
        var curW = parseInt(getComputedStyle(el).fontWeight, 10) || 400;
        applyStyle("font-weight", curW >= 600 ? "400" : "800");
        interactingWithBar = false;
      };
      miniBar.querySelector("#sd-ie-done").onclick = function (e) {
        e.preventDefault(); e.stopPropagation();
        interactingWithBar = false;
        miniBar.style.display = "none";
        if (typeof onCommit === "function") onCommit(true);
      };
    }

    function buildSelector(el) {
      if (!el || el.nodeType !== 1) return "";
      if (el.id) return "#" + CSS.escape(el.id);
      var parts = [];
      var cur = el;
      for (var d = 0; d < 6 && cur && cur.nodeType === 1 && cur.tagName !== "BODY"; d++) {
        var tag = cur.tagName.toLowerCase();
        if (cur.id) { parts.unshift("#" + CSS.escape(cur.id)); break; }
        var parent = cur.parentElement;
        if (!parent) { parts.unshift(tag); break; }
        var same = Array.prototype.filter.call(parent.children, function (c) {
          return c.tagName === cur.tagName && c.id !== "sd-demo-banner";
        });
        var idx = same.indexOf(cur) + 1;
        parts.unshift(same.length > 1 ? (tag + ":nth-of-type(" + idx + ")") : tag);
        cur = parent;
      }
      return parts.join(" > ");
    }

    function guessFieldHint(el) {
      var tag = el.tagName.toLowerCase();
      if (el.dataset && el.dataset.studioField) return el.dataset.studioField;
      if (el.closest && el.closest("header") && (tag === "a" || tag === "span" || tag === "h1")) return "brandName";
      if (tag === "h1") return "heroTitle";
      if (tag === "p" && el.closest && el.closest("section, .hero, [class*='hero']")) return "heroSubtitle";
      return "";
    }

    document.addEventListener("mouseover", function (ev) {
      if (!active) return;
      var el = ev.target && ev.target.closest ? ev.target.closest(EDIT_SEL) : null;
      if (lastHover && lastHover !== el) lastHover.classList.remove("sd-ie-hover");
      if (el && !el.isContentEditable && !el.closest("#sd-demo-banner")) {
        el.classList.add("sd-ie-hover");
        lastHover = el;
      }
    }, true);

    document.addEventListener("mouseout", function (ev) {
      var el = ev.target;
      if (el && el.classList) el.classList.remove("sd-ie-hover");
    }, true);

    document.addEventListener("click", function (ev) {
      if (!active) return;
      var el = ev.target && ev.target.closest ? ev.target.closest(EDIT_SEL) : null;
      if (!el || el.closest("#sd-demo-banner") || el.closest("#sd-ie-toolbar")) return;
      var tag = el.tagName.toLowerCase();
      ev.preventDefault();
      ev.stopPropagation();
      if (tag === "img") {
        window.parent.postMessage({
          type: "STUDIO_IMAGE_CLICK",
          selector: buildSelector(el),
          src: el.getAttribute("src") || el.currentSrc || "",
        }, "*");
        return;
      }
      if (el.isContentEditable) return;
      var orig = el.textContent || "";
      if (typeof currentFinish === "function") currentFinish(true);
      el.classList.remove("sd-ie-hover");
      el.classList.add("sd-ie-editing");
      el.contentEditable = "true";
      el.focus();
      var done = false;
      function finish(commit) {
        if (done) return;
        done = true;
        currentFinish = null;
        el.contentEditable = "false";
        el.classList.remove("sd-ie-editing");
        el.removeEventListener("blur", onBlur);
        el.removeEventListener("keydown", onKey);
        if (miniBar) miniBar.style.display = "none";
        if (!commit) { el.textContent = orig; return; }
        var val = (el.textContent || "").trim();
        var hasRichSpan = Boolean(el.querySelector && el.querySelector("span[style]"));
        var richHtml = hasRichSpan ? el.innerHTML : "";
        var stylePatch = {};
        if (el.style.color) stylePatch.color = el.style.color;
        if (el.style.fontSize) stylePatch.fontSize = el.style.fontSize;
        if (el.style.fontWeight) stylePatch.fontWeight = el.style.fontWeight;
        if (el.style.fontFamily) stylePatch.fontFamily = el.style.fontFamily;
        if (val !== orig.trim() || hasRichSpan || Object.keys(stylePatch).length > 0) {
          window.parent.postMessage({
            type: "STUDIO_INLINE_EDIT",
            fieldHint: guessFieldHint(el),
            selector: buildSelector(el),
            value: val,
            html: richHtml,
            stylePatch: stylePatch,
          }, "*");
        }
      }
      currentFinish = finish;
      showMiniToolbar(el, finish);
      function onBlur() {
        setTimeout(function () {
          if (interactingWithBar) return;
          if (miniBar && miniBar.contains(document.activeElement)) return;
          finish(true);
        }, 120);
      }
      function onKey(ke) {
        if (ke.key === "Enter" && !ke.shiftKey) { ke.preventDefault(); el.blur(); }
        if (ke.key === "Escape") { ke.preventDefault(); finish(false); }
      }
      el.addEventListener("blur", onBlur);
      el.addEventListener("keydown", onKey);
    }, true);

    window.addEventListener("message", function (ev) {
      if (ev.data && ev.data.type === "STUDIO_EDIT_MODE") {
        active = Boolean(ev.data.enabled);
        if (!active && lastHover) { lastHover.classList.remove("sd-ie-hover"); lastHover = null; }
      }
    });
  })();
  </script>`;
  const html = String(rawHtml || "");
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `  ${bridge}\n</body>`);
  }
  return `${html}\n${bridge}`;
}

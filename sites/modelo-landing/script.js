/**
 * Contrato HTML <-> JavaScript para templates/landing-padrao/ (Fase 6B / Fase 6C).
 *
 * Dados globais esperados em window.DEMO_CONFIG (opcionais):
 * - nome: string
 * - whatsappDigits: string (somente dígitos, ex: "5581999990000")
 * - hours: { days: Array<{ day: number (0=Dom..6=Sab), open: string ("08:00"), close: string ("18:00"), closed?: boolean }> }
 *
 * Atributos e seletores esperados no HTML:
 * - [data-whatsapp]            (opcional no body/form; fallback para DEMO_CONFIG.whatsappDigits)
 * - [data-menu-toggle]         (button[aria-expanded]; alterna [data-mobile-nav])
 * - [data-mobile-nav]          (container do menu mobile; usa atributo [hidden])
 * - [data-live-status]         (elemento para exibir status Aberto/Fechado em America/Recife quando hours existir)
 * - [data-select-service]      (botão em cards de serviço; valor = nome do serviço a preencher no formulário)
 * - [data-quote-section]       (seção/alvo do scroll ao selecionar um serviço)
 * - [data-quote-form]          (form de orçamento)
 *   - [data-field="name"]      (input nome do cliente)
 *   - [data-field="service"]   (select ou input do serviço desejado)
 *   - [data-field="location"]  (input bairro ou cidade)
 *   - [data-field="details"]   (textarea descrição da necessidade)
 * - [data-form-status]         (região role="status" aria-live="polite" para feedback acessível)
 * - [data-wa-context]          (links/botões de WhatsApp; valor = texto contextual pré-preenchido)
 */
(function () {
  "use strict";

  const cfg = window.DEMO_CONFIG && typeof window.DEMO_CONFIG === "object" ? window.DEMO_CONFIG : {};

  function normalizeDigits(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15 ? digits : "";
  }

  function getWhatsAppDigits() {
    const fromCfg = normalizeDigits(cfg.whatsappDigits);
    if (fromCfg) return fromCfg;
    const host = document.querySelector("[data-whatsapp]");
    return normalizeDigits(host ? host.getAttribute("data-whatsapp") : "");
  }

  function isSafeHttpUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ""), window.location.href);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }

  function buildWhatsAppUrl(digits, message) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(String(message || "").trim())}`;
  }

  function hardenExternalLinks() {
    const links = document.querySelectorAll('a[target="_blank"]');
    for (const link of links) {
      const href = link.getAttribute("href") || "";
      if (href && href !== "#" && !isSafeHttpUrl(href)) {
        link.setAttribute("href", "#");
      }
      link.setAttribute("rel", "noopener noreferrer");
    }
  }

  function initContextualWhatsAppLinks() {
    if (cfg.demoMode) return;
    const digits = getWhatsAppDigits();
    const waLinks = document.querySelectorAll("[data-wa-context]");
    for (const el of waLinks) {
      const ctx = el.getAttribute("data-wa-context") || "Olá! Gostaria de solicitar um orçamento.";
      if (el.tagName === "A") {
        if (digits) {
          el.setAttribute("href", buildWhatsAppUrl(digits, ctx));
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        } else {
          el.setAttribute("href", "#orcamento");
        }
      }
    }
  }

  function updateMobileStickyVisibility() {
    const sticky = document.querySelector(".lp-mobile-sticky");
    const toggle = document.querySelector("[data-menu-toggle]");
    if (!sticky) return;

    const menuOpen = toggle && toggle.getAttribute("aria-expanded") === "true";
    if (menuOpen) {
      sticky.setAttribute("hidden", "");
      return;
    }

    const heroCtas = document.querySelector(".lp-hero-ctas");
    const hero = document.querySelector(".lp-hero");
    const threshold = heroCtas
      ? Math.max(220, heroCtas.offsetTop + heroCtas.offsetHeight - 40)
      : hero
        ? Math.max(260, hero.offsetTop + hero.offsetHeight - 120)
        : 320;
    if (window.scrollY > threshold) {
      sticky.removeAttribute("hidden");
    } else {
      sticky.setAttribute("hidden", "");
    }
  }

  function initMobileStickyBar() {
    const sticky = document.querySelector(".lp-mobile-sticky");
    if (!sticky) return;
    sticky.setAttribute("hidden", "");
    updateMobileStickyVisibility();
    window.addEventListener("scroll", updateMobileStickyVisibility, { passive: true });
    window.addEventListener("resize", updateMobileStickyVisibility, { passive: true });
  }

  function initMobileMenu() {
    const toggle = document.querySelector("[data-menu-toggle]");
    const drawer = document.querySelector("[data-mobile-nav]");
    if (!toggle || !drawer) return;

    const setOpen = (open) => {
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        drawer.removeAttribute("hidden");
      } else {
        drawer.setAttribute("hidden", "");
      }
      updateMobileStickyVisibility();
    };

    toggle.addEventListener("click", () => {
      const isOpen = toggle.getAttribute("aria-expanded") === "true";
      setOpen(!isOpen);
    });

    drawer.addEventListener("click", (e) => {
      if (e.target && e.target.closest("a")) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        setOpen(false);
        toggle.focus();
      }
    });

    document.addEventListener("click", (e) => {
      if (
        toggle.getAttribute("aria-expanded") === "true" &&
        !drawer.contains(e.target) &&
        !toggle.contains(e.target)
      ) {
        setOpen(false);
      }
    });
  }

  function parseTimeMinutes(hhmm) {
    const match = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const h = Number.parseInt(match[1], 10);
    const m = Number.parseInt(match[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  function initLiveStatus() {
    const statusEl = document.querySelector("[data-live-status]");
    const days = cfg?.hours?.days;
    if (!statusEl || !Array.isArray(days) || days.length === 0) return;

    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Recife",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);

    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const dow = dayMap[map.weekday];
    const currentMins = (Number.parseInt(map.hour, 10) % 24) * 60 + Number.parseInt(map.minute, 10);
    const todayRule = days.find((d) => Number(d.day) === dow);

    if (!todayRule || todayRule.closed) {
      statusEl.textContent = "Fechado hoje";
      statusEl.setAttribute("data-open", "false");
      statusEl.removeAttribute("hidden");
      return;
    }

    const openM = parseTimeMinutes(todayRule.open);
    const closeM = parseTimeMinutes(todayRule.close);
    if (openM === null || closeM === null) return;

    const isOpen = currentMins >= openM && currentMins < closeM;
    statusEl.textContent = isOpen
      ? `Aberto agora · até ${todayRule.close}`
      : `Fechado agora · ${todayRule.open}–${todayRule.close}`;
    statusEl.setAttribute("data-open", isOpen ? "true" : "false");
    statusEl.removeAttribute("hidden");
  }

  function setFormStatus(el, message, tone) {
    if (!el) return;
    el.textContent = message;
    if (tone) {
      el.setAttribute("data-tone", tone);
    } else {
      el.removeAttribute("data-tone");
    }
  }

  function initServiceSelectionAndQuoteForm() {
    const form = document.querySelector("[data-quote-form]");
    const statusEl = document.querySelector("[data-form-status]");
    const serviceField = form ? form.querySelector('[data-field="service"]') : null;
    const nameField = form ? form.querySelector('[data-field="name"]') : null;
    const locationField = form ? form.querySelector('[data-field="location"]') : null;
    const detailsField = form ? form.querySelector('[data-field="details"]') : null;
    const quoteTarget = document.querySelector("[data-quote-section]") || form;

    const selectButtons = document.querySelectorAll("[data-select-service]");
    for (const btn of selectButtons) {
      btn.addEventListener("click", () => {
        const serviceName = btn.getAttribute("data-select-service") || "";
        if (serviceField && serviceName) {
          if (serviceField.tagName === "SELECT") {
            let matched = false;
            for (const opt of serviceField.options) {
              if (opt.value === serviceName || opt.text === serviceName) {
                serviceField.value = opt.value;
                matched = true;
                break;
              }
            }
            if (!matched) {
              const opt = document.createElement("option");
              opt.value = serviceName;
              opt.textContent = serviceName;
              serviceField.appendChild(opt);
              serviceField.value = serviceName;
            }
          } else {
            serviceField.value = serviceName;
          }
          serviceField.removeAttribute("aria-invalid");
        }
        setFormStatus(statusEl, `Serviço "${serviceName}" selecionado. Preencha seus dados abaixo.`, "ok");
        if (quoteTarget && typeof quoteTarget.scrollIntoView === "function") {
          const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          quoteTarget.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        }
        if (nameField) nameField.focus({ preventScroll: true });
      });
    }

    if (!form) return;

    const clearInvalid = (field) => {
      if (field) field.removeAttribute("aria-invalid");
    };
    for (const f of [nameField, serviceField, locationField, detailsField]) {
      if (f) f.addEventListener("input", () => clearInvalid(f));
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      for (const f of [nameField, serviceField, locationField, detailsField]) clearInvalid(f);

      const name = String(nameField?.value || "").trim();
      const service = String(serviceField?.value || "").trim();
      const location = String(locationField?.value || "").trim();
      const details = String(detailsField?.value || "").trim();

      if (!name) {
        if (nameField) {
          nameField.setAttribute("aria-invalid", "true");
          nameField.focus();
        }
        setFormStatus(statusEl, "Informe seu nome para solicitar o orçamento.", "error");
        return;
      }
      if (!service) {
        if (serviceField) {
          serviceField.setAttribute("aria-invalid", "true");
          serviceField.focus();
        }
        setFormStatus(statusEl, "Selecione ou informe o serviço desejado.", "error");
        return;
      }
      if (!location) {
        if (locationField) {
          locationField.setAttribute("aria-invalid", "true");
          locationField.focus();
        }
        setFormStatus(statusEl, "Informe seu bairro ou cidade para verificarmos o atendimento.", "error");
        return;
      }

      if (cfg.demoMode) {
        const extra = details ? ` · Detalhes: ${details}` : "";
        setFormStatus(
          statusEl,
          `Solicitação demonstrativa registrada localmente para ${name} (${service} · ${location}${extra}) — sem envio externo.`,
          "ok"
        );
        return;
      }

      const digits = getWhatsAppDigits();
      if (!digits) {
        setFormStatus(
          statusEl,
          "Número de WhatsApp indisponível nesta prévia. Configure um contato válido para envio.",
          "error"
        );
        return;
      }

      const businessName = String(cfg.nome || "").trim();
      const lines = [
        businessName
          ? `Olá, equipe da ${businessName}! Gostaria de solicitar um orçamento:`
          : "Olá! Gostaria de solicitar um orçamento:",
        `• Nome: ${name}`,
        `• Serviço: ${service}`,
        `• Bairro/Cidade: ${location}`,
      ];
      if (details) {
        lines.push(`• Detalhes: ${details}`);
      }

      const waUrl = buildWhatsAppUrl(digits, lines.join("\n"));
      setFormStatus(statusEl, "Orçamento montado! Abrindo conversa no WhatsApp...", "ok");

      const win = window.open(waUrl, "_blank", "noopener,noreferrer");
      if (!win) {
        const fallbackLink = document.createElement("a");
        fallbackLink.href = waUrl;
        fallbackLink.target = "_blank";
        fallbackLink.rel = "noopener noreferrer";
        fallbackLink.click();
      }
    });
  }

  function init() {
    hardenExternalLinks();
    initContextualWhatsAppLinks();
    initMobileMenu();
    initMobileStickyBar();
    initLiveStatus();
    initServiceSelectionAndQuoteForm();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

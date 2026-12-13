document.addEventListener("DOMContentLoaded", () => {
  const cfg = window.DEMO_CONFIG || {};
  const shopName = String(cfg.brandName || cfg.nome || "Barbearia").trim();
  const whatsappDigits = cfg.demoMode ? "" : String(cfg.whatsappDigits || "").replace(/\D/g, "");
  const hasHours = Boolean(cfg.hours && Array.isArray(cfg.hours.days) && cfg.hours.days.length > 0);
  const defaultHoursLabel = hasHours ? `Seg–Dom · ${cfg.hours.days.map((d) => d.open || "").filter(Boolean)[0] || "Horário confirmado"}` : "Consulte os horários de atendimento";

  const ORIGIN_LABELS = {
    instagram: "Instagram",
    google: "Google / Maps",
    qrcode: "QR Code na Barbearia",
  };

  let selectedService = "Atendimento Geral";
  let detectedOriginKey = "";
  let modalOpen = false;

  const params = new URLSearchParams(window.location.search);
  const rawOrigin = (params.get("origem") || params.get("utm_source") || "").trim().toLowerCase();
  if (rawOrigin.includes("insta")) {
    detectedOriginKey = "instagram";
  } else if (rawOrigin.includes("google") || rawOrigin.includes("maps")) {
    detectedOriginKey = "google";
  } else if (rawOrigin.includes("qr")) {
    detectedOriginKey = "qrcode";
  }

  const originBanner = document.getElementById("b-origin-banner");
  const originLabelEl = document.getElementById("b-origin-label");
  const originTextEl = document.getElementById("b-origin-text");
  const selectedOriginEl = document.getElementById("b-selected-origin-label");

  if (detectedOriginKey && ORIGIN_LABELS[detectedOriginKey]) {
    const label = ORIGIN_LABELS[detectedOriginKey];
    if (originBanner && originLabelEl && originTextEl) {
      originLabelEl.textContent = `Origem: ${label}`;
      originTextEl.textContent = `Sua solicitação pelo WhatsApp já vai identificada como atendimento vindo via ${label}.`;
      originBanner.removeAttribute("hidden");
    }
    if (selectedOriginEl) {
      selectedOriginEl.textContent = label;
    }
  }

  function buildWhatsappMessage() {
    const servicePart = selectedService && selectedService !== "Atendimento Geral"
      ? ` para *${selectedService}*`
      : "";
    const originPart = detectedOriginKey && ORIGIN_LABELS[detectedOriginKey]
      ? ` (vim pelo ${ORIGIN_LABELS[detectedOriginKey]})`
      : "";
    return `Olá! Gostaria de agendar um horário na ${shopName}${servicePart}${originPart}.`;
  }

  function syncWhatsappState() {
    const message = buildWhatsappMessage();
    const waUrl = whatsappDigits
      ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(message)}`
      : "#agendamento";

    document.querySelectorAll("[data-wa-link]").forEach((link) => {
      link.setAttribute("href", waUrl);
    });

    const previewEl = document.getElementById("b-wa-preview-text");
    if (previewEl) previewEl.textContent = message;

    const serviceLabelEl = document.getElementById("b-selected-service-label");
    if (serviceLabelEl) serviceLabelEl.textContent = selectedService;

    const stickyServiceEl = document.getElementById("b-mobile-sticky-service");
    if (stickyServiceEl) stickyServiceEl.textContent = selectedService;

    document.querySelectorAll(".b-service-card").forEach((card) => {
      const cardName = card.getAttribute("data-service-name");
      card.classList.toggle("is-selected", cardName === selectedService);
    });

    document.querySelectorAll(".b-chip[data-select-service]").forEach((chip) => {
      const chipName = chip.getAttribute("data-select-service");
      chip.classList.toggle("is-active", chipName === selectedService);
    });
  }

  document.querySelectorAll("[data-select-service]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetService = btn.getAttribute("data-select-service");
      if (!targetService) return;
      selectedService = targetService;
      syncWhatsappState();

      if (btn.classList.contains("b-select-service-btn")) {
        const bookingSection = document.getElementById("agendamento");
        if (bookingSection) {
          bookingSection.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    });
  });

  document.querySelectorAll("[data-service-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const filter = btn.getAttribute("data-service-filter");
      document.querySelectorAll("[data-service-filter]").forEach((item) => {
        const active = item === btn;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-pressed", active ? "true" : "false");
      });

      document.querySelectorAll("#b-services-grid .b-service-card").forEach((card) => {
        const cat = card.getAttribute("data-category");
        if (filter === "all" || cat === filter) {
          card.removeAttribute("hidden");
        } else {
          card.setAttribute("hidden", "");
        }
      });
    });
  });

  document.querySelectorAll("[data-gallery-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const filter = btn.getAttribute("data-gallery-filter");
      document.querySelectorAll("[data-gallery-filter]").forEach((item) => {
        const active = item === btn;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-pressed", active ? "true" : "false");
      });

      document.querySelectorAll("#b-gallery-grid .b-gallery-item").forEach((item) => {
        const cat = item.getAttribute("data-gallery-cat");
        if (filter === "all" || cat === filter) {
          item.removeAttribute("hidden");
        } else {
          item.setAttribute("hidden", "");
        }
      });
    });
  });

  const toggleBtn = document.getElementById("b-menu-toggle");
  const mobileNav = document.getElementById("b-mobile-nav");
  const mobileSticky = document.getElementById("mobile-sticky-bar");

  function updateMobileStickyVisibility() {
    if (!mobileSticky) return;
    const menuOpen = mobileNav && !mobileNav.hasAttribute("hidden");
    const scrolledPastHero = window.scrollY > 360;
    const show = !modalOpen && !menuOpen && scrolledPastHero;
    if (show) {
      mobileSticky.removeAttribute("hidden");
      mobileSticky.classList.add("is-visible");
    } else {
      mobileSticky.classList.remove("is-visible");
      mobileSticky.setAttribute("hidden", "");
    }
  }

  function openBookingModal(serviceName) {
    if (serviceName) {
      selectedService = serviceName;
      syncWhatsappState();
    }
    modalOpen = true;
    updateMobileStickyVisibility();
    const bookingSection = document.getElementById("agendamento");
    if (bookingSection) bookingSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function closeBookingModal() {
    modalOpen = false;
    updateMobileStickyVisibility();
  }

  function closeMobileMenu() {
    if (!toggleBtn || !mobileNav) return;
    mobileNav.setAttribute("hidden", "");
    toggleBtn.setAttribute("aria-expanded", "false");
    updateMobileStickyVisibility();
  }

  if (toggleBtn && mobileNav) {
    toggleBtn.addEventListener("click", () => {
      const isOpen = !mobileNav.hasAttribute("hidden");
      if (isOpen) {
        closeMobileMenu();
      } else {
        mobileNav.removeAttribute("hidden");
        toggleBtn.setAttribute("aria-expanded", "true");
        updateMobileStickyVisibility();
      }
    });

    mobileNav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeMobileMenu);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !mobileNav.hasAttribute("hidden")) {
        closeMobileMenu();
        toggleBtn.focus();
      }
    });
  }

  const hoursFallbackEl = document.getElementById("b-hours-summary");
  if (hoursFallbackEl && !hoursFallbackEl.textContent.trim()) {
    hoursFallbackEl.textContent = defaultHoursLabel;
  }

  window.addEventListener("scroll", updateMobileStickyVisibility, { passive: true });
  window.VoltzBooking = { openBookingModal, closeBookingModal };
  updateMobileStickyVisibility();
  syncWhatsappState();
});

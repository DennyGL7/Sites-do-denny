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
  let selectedServiceObj = null;
  let selectedBarber = "";
  let detectedOriginKey = "";
  let modalOpen = false;
  let highlightTimer = null;
  const comboItems = new Map();

  function getActiveBookingItems() {
    if (comboItems.size > 0) return Array.from(comboItems.values());
    if (selectedServiceObj && selectedServiceObj.name && selectedServiceObj.name !== "Atendimento Geral") {
      return [selectedServiceObj];
    }
    return [];
  }

  function highlightBookingCard() {
    const card = document.getElementById("b-booking-summary-card");
    if (!card) return;
    card.classList.remove("is-highlighted");
    void card.offsetWidth;
    card.classList.add("is-highlighted");
    if (highlightTimer) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      card.classList.remove("is-highlighted");
    }, 1200);
  }

  function scrollToBookingCentral() {
    const bookingSection = document.getElementById("agendamento");
    if (bookingSection) {
      bookingSection.scrollIntoView({ behavior: "smooth", block: "start" });
      highlightBookingCard();
    }
  }

  function formatBrl(val) {
    return `R$ ${Number(val || 0).toFixed(2).replace(".", ",")}`;
  }

  function parseHourMin(str) {
    const m = String(str || "").match(/(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i);
    if (!m) return null;
    const h = Math.min(23, Math.max(0, Number(m[1])));
    const min = m[2] ? Math.min(59, Math.max(0, Number(m[2]))) : 0;
    return h * 60 + min;
  }

  function computeLiveOpenStatus() {
    const now = new Date();
    const dayIdx = now.getDay(); // 0=Dom..6=Sab
    const nowMins = now.getHours() * 60 + now.getMinutes();

    if (cfg.hours && Array.isArray(cfg.hours.days) && cfg.hours.days.length > 0) {
      const dayTokens = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];
      const todayKey = dayTokens[dayIdx];
      const match = cfg.hours.days.find((d) => {
        const label = String(d.day || d.label || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        return label.includes(todayKey);
      }) || cfg.hours.days[dayIdx] || null;
      if (match) {
        if (match.closed) return { known: true, open: false, text: "● Fechado agora" };
        const openM = parseHourMin(match.open);
        const closeM = parseHourMin(match.close);
        if (openM !== null && closeM !== null) {
          const isOpen = nowMins >= openM && nowMins < closeM;
          return { known: true, open: isOpen, text: isOpen ? "● Aberto agora" : "● Fechado no momento" };
        }
      }
    }

    const summary = String(cfg.hoursSummary || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (summary) {
      const rangeMatch = summary.match(/(\d{1,2}\s*(?:h|:)\s*\d{0,2})\s*(?:às|as|a|-|–)\s*(\d{1,2}\s*(?:h|:)\s*\d{0,2})/);
      if (rangeMatch) {
        const openM = parseHourMin(rangeMatch[1]);
        const closeM = parseHourMin(rangeMatch[2]);
        const closedSunday = dayIdx === 0 && !/dom/.test(summary);
        if (closedSunday) return { known: true, open: false, text: "● Fechado aos domingos" };
        if (openM !== null && closeM !== null) {
          const isOpen = nowMins >= openM && nowMins < closeM;
          return { known: true, open: isOpen, text: isOpen ? "● Aberto agora" : "● Fechado no momento" };
        }
      }
    }
    return { known: false, open: false, text: "● Horários disponíveis" };
  }

  function updateLiveOpenStatus() {
    const status = computeLiveOpenStatus();
    document.querySelectorAll("[data-live-status]").forEach((el) => {
      el.textContent = status.text;
      el.classList.toggle("is-open", status.known && status.open);
      el.classList.toggle("is-closed", status.known && !status.open);
    });
  }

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
    const barberPart = selectedBarber ? ` com *${selectedBarber}*` : "";
    const originPart = detectedOriginKey && ORIGIN_LABELS[detectedOriginKey]
      ? ` (vim pelo ${ORIGIN_LABELS[detectedOriginKey]})`
      : "";
    if (comboItems.size > 0) {
      const list = Array.from(comboItems.values());
      const names = list.map((i) => i.name).join(" + ");
      const total = list.reduce((acc, i) => acc + (Number(i.price) || 0), 0);
      const mins = list.reduce((acc, i) => acc + (Number(i.duration) || 0), 0);
      const totalPart = total > 0 ? ` (${formatBrl(total)}${mins > 0 ? ` · ${mins} min` : ""})` : "";
      return `Olá! Gostaria de agendar o combo *${names}*${totalPart} na ${shopName}${barberPart}${originPart}.`;
    }
    const singlePricePart = selectedServiceObj && Number(selectedServiceObj.price) > 0
      ? ` (${formatBrl(selectedServiceObj.price)}${Number(selectedServiceObj.duration) > 0 ? ` · ${selectedServiceObj.duration} min` : ""})`
      : "";
    const servicePart = selectedService && selectedService !== "Atendimento Geral"
      ? ` para *${selectedService}*${singlePricePart}`
      : "";
    return `Olá! Gostaria de agendar um horário na ${shopName}${servicePart}${barberPart}${originPart}.`;
  }

  function syncComboState() {
    const bar = document.getElementById("b-combo-bar");
    const summaryEl = document.getElementById("b-combo-summary");
    const itemsEl = document.getElementById("b-combo-items-list");
    const list = Array.from(comboItems.values());

    document.querySelectorAll("[data-combo-toggle]").forEach((btn) => {
      const name = btn.getAttribute("data-combo-toggle") || "";
      const active = comboItems.has(name);
      btn.classList.toggle("is-in-combo", active);
      btn.classList.toggle("is-selected", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.textContent = active ? "No Combo ✓" : "+ Combo";
    });

    if (bar && summaryEl && itemsEl) {
      document.body.classList.toggle("has-combo-bar", list.length > 0);
      if (list.length === 0) {
        bar.setAttribute("hidden", "");
      } else {
        const total = list.reduce((acc, i) => acc + (Number(i.price) || 0), 0);
        const mins = list.reduce((acc, i) => acc + (Number(i.duration) || 0), 0);
        const minsText = mins > 0 ? `${mins} min` : `${list.length} ${list.length === 1 ? "item" : "itens"}`;
        summaryEl.textContent = `Total estimado: ${formatBrl(total)} · ${minsText}`;
        itemsEl.textContent = list.map((i) => i.name).join(" + ");
        bar.removeAttribute("hidden");
      }
    }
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

    const items = getActiveBookingItems();
    const total = items.reduce((acc, i) => acc + (Number(i.price) || 0), 0);
    const mins = items.reduce((acc, i) => acc + (Number(i.duration) || 0), 0);

    const listEl = document.getElementById("b-booking-selected-list");
    if (listEl) {
      listEl.replaceChildren();
      if (items.length === 0) {
        const emptySpan = document.createElement("span");
        emptySpan.className = "b-booking-empty-val";
        emptySpan.id = "b-selected-service-label";
        emptySpan.textContent = "Atendimento Geral";
        listEl.appendChild(emptySpan);
      } else {
        items.forEach((item) => {
          const chip = document.createElement("span");
          chip.className = "b-booking-chip-item";
          const labelSpan = document.createElement("span");
          labelSpan.textContent = item.price > 0 ? `${item.name} (${formatBrl(item.price)})` : item.name;
          const rmBtn = document.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "b-booking-chip-remove";
          rmBtn.setAttribute("aria-label", `Remover ${item.name}`);
          rmBtn.textContent = "×";
          rmBtn.addEventListener("click", () => {
            if (comboItems.has(item.name)) {
              comboItems.delete(item.name);
              syncComboState();
            }
            if (selectedServiceObj && selectedServiceObj.name === item.name) {
              selectedServiceObj = null;
              selectedService = "Atendimento Geral";
            }
            syncWhatsappState();
          });
          chip.append(labelSpan, rmBtn);
          listEl.appendChild(chip);
        });
        if (items.length > 1) {
          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "b-booking-clear-btn";
          clearBtn.textContent = "Limpar";
          clearBtn.addEventListener("click", () => {
            comboItems.clear();
            selectedServiceObj = null;
            selectedService = "Atendimento Geral";
            syncComboState();
            syncWhatsappState();
          });
          listEl.appendChild(clearBtn);
        }
      }
    }

    const totalPriceEl = document.getElementById("b-booking-total-price");
    if (totalPriceEl) {
      totalPriceEl.textContent = total > 0 ? formatBrl(total) : "A confirmar";
    }

    const totalDurEl = document.getElementById("b-booking-total-duration");
    if (totalDurEl) {
      totalDurEl.textContent = mins > 0 ? `${mins} min` : "A definir";
    }

    const appBarberCta = document.querySelector("[data-appbarber-cta]");
    if (appBarberCta) {
      appBarberCta.textContent = total > 0 ? `Agendar no AppBarber · ${formatBrl(total)} ↗` : "Agendar no AppBarber ↗";
    }

    const barberSelectEl = document.getElementById("b-booking-barber-select");
    if (barberSelectEl && barberSelectEl.value !== selectedBarber) {
      barberSelectEl.value = selectedBarber;
    }

    const barberRowEl = document.getElementById("b-selected-barber-row");
    const barberLabelEl = document.getElementById("b-selected-barber-label");
    if (barberRowEl && barberLabelEl) {
      if (selectedBarber) {
        barberLabelEl.textContent = selectedBarber;
        barberRowEl.removeAttribute("hidden");
      } else {
        barberRowEl.setAttribute("hidden", "");
      }
    }

    const stickyServiceEl = document.getElementById("b-mobile-sticky-service");
    if (stickyServiceEl) {
      stickyServiceEl.textContent = selectedBarber ? `${selectedService} · ${selectedBarber}` : selectedService;
    }

    document.querySelectorAll(".b-service-card, .b-menu-row, .b-table-row").forEach((card) => {
      const cardName = card.getAttribute("data-service-name");
      const isSelected = Boolean(cardName && (cardName === selectedService || comboItems.has(cardName)));
      card.classList.toggle("is-selected", isSelected);
      const badge = card.querySelector(".b-selected-badge");
      if (badge) {
        if (isSelected) {
          badge.removeAttribute("hidden");
          badge.setAttribute("aria-hidden", "false");
        } else {
          badge.setAttribute("hidden", "");
          badge.setAttribute("aria-hidden", "true");
        }
      }
    });

    document.querySelectorAll("[data-select-barber]").forEach((btn) => {
      const name = btn.getAttribute("data-select-barber") || "";
      btn.classList.toggle("is-selected", Boolean(selectedBarber && name === selectedBarber));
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
      const price = Number(btn.getAttribute("data-service-price") || 0);
      const duration = Number(btn.getAttribute("data-service-duration") || 0);
      comboItems.clear();
      syncComboState();
      selectedService = targetService;
      selectedServiceObj = { name: targetService, price, duration };
      syncWhatsappState();

      if (btn.classList.contains("b-select-service-btn")) {
        scrollToBookingCentral();
      }
    });
  });

  const comboGoBtn = document.getElementById("b-combo-wa-btn");
  if (comboGoBtn) {
    comboGoBtn.addEventListener("click", (event) => {
      event.preventDefault();
      syncWhatsappState();
      scrollToBookingCentral();
    });
  }

  const bookingBarberSelect = document.getElementById("b-booking-barber-select");
  if (bookingBarberSelect) {
    bookingBarberSelect.addEventListener("change", () => {
      selectedBarber = bookingBarberSelect.value || "";
      syncWhatsappState();
    });
  }

  document.querySelectorAll("[data-combo-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const name = btn.getAttribute("data-combo-toggle") || "";
      if (!name) return;
      const price = Number(btn.getAttribute("data-combo-price") || 0);
      const duration = Number(btn.getAttribute("data-combo-duration") || 0);
      if (comboItems.has(name)) {
        comboItems.delete(name);
      } else {
        comboItems.set(name, { name, price, duration });
      }
      syncComboState();
      syncWhatsappState();
    });
  });

  const comboClearBtn = document.getElementById("b-combo-clear");
  if (comboClearBtn) {
    comboClearBtn.addEventListener("click", () => {
      comboItems.clear();
      syncComboState();
      syncWhatsappState();
    });
  }

  document.querySelectorAll("[data-select-barber]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetBarber = btn.getAttribute("data-select-barber") || "";
      if (!targetBarber) return;
      selectedBarber = selectedBarber === targetBarber ? "" : targetBarber;
      syncWhatsappState();
      const bookingSection = document.getElementById("agendamento");
      if (bookingSection) {
        bookingSection.scrollIntoView({ behavior: "smooth", block: "start" });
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

  const galleryGrid = document.getElementById("b-gallery-grid");
  const galleryCounter = document.getElementById("b-gallery-counter");
  const galleryPrevBtn = document.querySelector("[data-gallery-prev]");
  const galleryNextBtn = document.querySelector("[data-gallery-next]");

  function getVisibleGalleryItems() {
    if (!galleryGrid) return [];
    return Array.from(galleryGrid.querySelectorAll(".b-gallery-item")).filter(
      (item) => !item.hasAttribute("hidden")
    );
  }

  function updateGalleryCarouselState() {
    if (!galleryGrid) return;
    const visible = getVisibleGalleryItems();
    const total = visible.length;
    if (galleryCounter) {
      if (total === 0) {
        galleryCounter.textContent = "0 / 0";
      } else {
        const firstCard = visible[0];
        const cardWidth = firstCard ? firstCard.getBoundingClientRect().width || 220 : 220;
        const step = cardWidth + 14;
        const idx = Math.min(total, Math.max(1, Math.round(galleryGrid.scrollLeft / step) + 1));
        galleryCounter.textContent = `${idx} / ${total}`;
      }
    }
    const maxScroll = Math.max(0, galleryGrid.scrollWidth - galleryGrid.clientWidth);
    if (galleryPrevBtn) {
      galleryPrevBtn.disabled = galleryGrid.scrollLeft <= 2 || total <= 1;
    }
    if (galleryNextBtn) {
      galleryNextBtn.disabled = maxScroll <= 2 || galleryGrid.scrollLeft >= maxScroll - 2 || total <= 1;
    }
  }

  if (galleryPrevBtn && galleryGrid) {
    galleryPrevBtn.addEventListener("click", () => {
      const step = Math.max(galleryGrid.clientWidth * 0.82, 220);
      galleryGrid.scrollBy({ left: -step, behavior: "smooth" });
    });
  }

  if (galleryNextBtn && galleryGrid) {
    galleryNextBtn.addEventListener("click", () => {
      const step = Math.max(galleryGrid.clientWidth * 0.82, 220);
      galleryGrid.scrollBy({ left: step, behavior: "smooth" });
    });
  }

  if (galleryGrid) {
    galleryGrid.addEventListener("scroll", updateGalleryCarouselState, { passive: true });
    window.addEventListener("resize", updateGalleryCarouselState, { passive: true });
    updateGalleryCarouselState();
  }

  // Products Carousel & Details Drawer
  const productsGrid = document.getElementById("b-products-grid");
  const productsCounter = document.getElementById("b-products-counter");
  const productsPrevBtn = document.querySelector("[data-products-prev]");
  const productsNextBtn = document.querySelector("[data-products-next]");

  function updateProductsCarouselState() {
    if (!productsGrid) return;
    const cards = Array.from(productsGrid.querySelectorAll(".b-product-card"));
    const total = cards.length;
    if (productsCounter) {
      if (total === 0) {
        productsCounter.textContent = "0 / 0";
      } else {
        const firstCard = cards[0];
        const cardWidth = firstCard ? firstCard.getBoundingClientRect().width || 240 : 240;
        const step = cardWidth + 16;
        const idx = Math.min(total, Math.max(1, Math.round(productsGrid.scrollLeft / step) + 1));
        productsCounter.textContent = `${idx} / ${total}`;
      }
    }
    const maxScroll = Math.max(0, productsGrid.scrollWidth - productsGrid.clientWidth);
    if (productsPrevBtn) productsPrevBtn.disabled = productsGrid.scrollLeft <= 2 || total <= 1;
    if (productsNextBtn) productsNextBtn.disabled = maxScroll <= 2 || productsGrid.scrollLeft >= maxScroll - 2 || total <= 1;
  }

  if (productsPrevBtn && productsGrid) {
    productsPrevBtn.addEventListener("click", () => {
      const step = Math.max(productsGrid.clientWidth * 0.82, 240);
      productsGrid.scrollBy({ left: -step, behavior: "smooth" });
    });
  }
  if (productsNextBtn && productsGrid) {
    productsNextBtn.addEventListener("click", () => {
      const step = Math.max(productsGrid.clientWidth * 0.82, 240);
      productsGrid.scrollBy({ left: step, behavior: "smooth" });
    });
  }
  if (productsGrid) {
    productsGrid.addEventListener("scroll", updateProductsCarouselState, { passive: true });
    window.addEventListener("resize", updateProductsCarouselState, { passive: true });
    updateProductsCarouselState();
  }

  function closeAllProductDetails(exceptPanel = null) {
    document.querySelectorAll(".b-product-details-panel").forEach((p) => {
      if (exceptPanel && p === exceptPanel) return;
      p.setAttribute("hidden", "");
      const toggle = document.querySelector(`[data-product-details-toggle][aria-controls="${p.id}"]`);
      if (toggle) {
        toggle.setAttribute("aria-expanded", "false");
        toggle.classList.remove("is-open");
        toggle.textContent = "Detalhes ▾";
      }
    });
  }

  document.querySelectorAll("[data-product-details-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("aria-controls") || "";
      const panel = targetId ? document.getElementById(targetId) : null;
      if (!panel) return;
      const isOpen = btn.getAttribute("aria-expanded") === "true";
      closeAllProductDetails(isOpen ? null : panel);
      btn.setAttribute("aria-expanded", isOpen ? "false" : "true");
      btn.classList.toggle("is-open", !isOpen);
      btn.textContent = isOpen ? "Detalhes ▾" : "Detalhes ▴";
      if (isOpen) panel.setAttribute("hidden", "");
      else panel.removeAttribute("hidden");
    });
  });

  document.querySelectorAll("[data-product-details-close]").forEach((closeBtn) => {
    closeBtn.addEventListener("click", () => {
      closeAllProductDetails(null);
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAllProductDetails(null);
    }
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

      if (galleryGrid) {
        galleryGrid.scrollTo({ left: 0, behavior: "instant" });
        updateGalleryCarouselState();
      }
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

  document.querySelectorAll("[data-copy-address]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const addr = btn.getAttribute("data-copy-address") || "";
      if (!addr) return;
      const original = btn.textContent;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(addr);
          copied = true;
        }
      } catch {
        copied = false;
      }
      if (!copied) {
        try {
          const ta = document.createElement("textarea");
          ta.value = addr;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand("copy");
          document.body.removeChild(ta);
        } catch {
          copied = false;
        }
      }
      btn.textContent = copied ? "Endereço copiado ✓" : "Selecione para copiar";
      window.setTimeout(() => {
        btn.textContent = original;
      }, 2200);
    });
  });

  // Smooth IntersectionObserver reveal with immediate fallback & reduced-motion support
  const revealEls = Array.from(document.querySelectorAll(".b-section, .b-service-card, .b-gallery-item, .b-team-card, .b-product-card"));
  const prefersReducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (prefersReducedMotion || typeof window.IntersectionObserver !== "function") {
    revealEls.forEach((el) => el.classList.add("is-revealed"));
  } else {
    revealEls.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.95) {
        el.classList.add("is-revealed");
      } else {
        el.classList.add("b-reveal");
      }
    });
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    revealEls.forEach((el) => {
      if (el.classList.contains("b-reveal") && !el.classList.contains("is-revealed")) {
        observer.observe(el);
      }
    });
  }

  const priceModal = document.getElementById("b-price-table-modal");
  const closePriceBtn = document.getElementById("b-close-price-table");
  function openPriceTableModal() {
    if (!priceModal) return;
    priceModal.removeAttribute("hidden");
    if (closePriceBtn) closePriceBtn.focus();
  }
  function closePriceTableModal() {
    if (!priceModal) return;
    priceModal.setAttribute("hidden", "");
  }
  document.querySelectorAll("[data-open-price-table]").forEach((btn) => {
    btn.addEventListener("click", openPriceTableModal);
  });
  document.querySelectorAll("[data-close-price-table]").forEach((el) => {
    el.addEventListener("click", closePriceTableModal);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && priceModal && !priceModal.hasAttribute("hidden")) {
      closePriceTableModal();
    }
  });

  window.addEventListener("scroll", updateMobileStickyVisibility, { passive: true });
  window.VoltzBooking = { openBookingModal, closeBookingModal };
  updateLiveOpenStatus();
  syncComboState();
  updateMobileStickyVisibility();
  syncWhatsappState();
});

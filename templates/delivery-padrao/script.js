const cfg = window.DEMO_CONFIG || {};
const WHATSAPP_NUMBER = String(cfg.whatsappDigits || "").replace(/\D/g, "");
const SHOP_NAME = cfg.nome || "Delivery";
const ITEMS = Array.isArray(cfg.items) ? cfg.items : [];
const CATEGORIES = Array.isArray(cfg.categories) ? cfg.categories : [];
const NEIGHBORHOODS = Array.isArray(cfg.neighborhoods) ? cfg.neighborhoods : [];

const state = {
  activeCategory: "todos",
  search: "",
  cart: new Map(), // itemId -> qty
  orderType: "delivery", // "delivery" | "pickup"
  paymentMethod: "pix", // "pix" | "cartao" | "dinheiro"
};

function formatBRL(value) {
  return Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function getItemById(id) {
  return ITEMS.find((item) => item.id === id) || null;
}

function getCartEntries() {
  const entries = [];
  for (const [id, qty] of state.cart.entries()) {
    if (qty <= 0) continue;
    const item = getItemById(id);
    if (!item) continue;
    entries.push({ item, qty, subtotal: Number(item.price || 0) * qty });
  }
  return entries;
}

function getCartSummary() {
  const entries = getCartEntries();
  let count = 0;
  let total = 0;
  for (const e of entries) {
    count += e.qty;
    total += e.subtotal;
  }
  return { entries, count, total };
}

function updateItemQty(itemId, delta) {
  const current = state.cart.get(itemId) || 0;
  const next = Math.max(0, current + delta);
  if (next === 0) {
    state.cart.delete(itemId);
  } else {
    state.cart.set(itemId, next);
  }
  renderMenu();
  renderCartBar();
  const modal = document.getElementById("checkout-modal");
  if (modal && !modal.hidden) {
    renderCheckoutCart();
  }
}

function renderCategoryTabs() {
  const container = document.getElementById("category-tabs");
  if (!container) return;
  container.replaceChildren();

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = `cat-chip${state.activeCategory === "todos" ? " is-active" : ""}`;
  allBtn.textContent = `Todos (${ITEMS.length})`;
  allBtn.addEventListener("click", () => {
    state.activeCategory = "todos";
    renderCategoryTabs();
    renderMenu();
  });
  container.appendChild(allBtn);

  for (const cat of CATEGORIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cat-chip${state.activeCategory === cat.id ? " is-active" : ""}`;
    btn.textContent = cat.label;
    btn.addEventListener("click", () => {
      state.activeCategory = cat.id;
      renderCategoryTabs();
      renderMenu();
    });
    container.appendChild(btn);
  }
}

function renderMenu() {
  const root = document.getElementById("menu-sections");
  if (!root) return;
  root.replaceChildren();

  const q = state.search.trim().toLowerCase();
  const visibleCategories =
    state.activeCategory === "todos"
      ? CATEGORIES
      : CATEGORIES.filter((c) => c.id === state.activeCategory);

  let renderedAny = false;

  for (const cat of visibleCategories) {
    const catItems = ITEMS.filter((item) => {
      if (item.category !== cat.id) return false;
      if (!q) return true;
      return `${item.name} ${item.description}`.toLowerCase().includes(q);
    });
    if (catItems.length === 0) continue;
    renderedAny = true;

    const section = document.createElement("section");
    section.className = "menu-section";
    section.id = `cat-${cat.id}`;

    const head = document.createElement("div");
    head.className = "section-heading";
    const h2 = document.createElement("h2");
    h2.textContent = cat.label;
    const countSpan = document.createElement("span");
    countSpan.textContent = `${catItems.length} opções`;
    head.append(h2, countSpan);

    const grid = document.createElement("div");
    grid.className = "menu-grid";

    for (const item of catItems) {
      const qty = state.cart.get(item.id) || 0;
      const card = document.createElement("article");
      card.className = `item-card${qty > 0 ? " in-cart" : ""}`;

      const media = document.createElement("div");
      media.className = "item-media";
      const img = document.createElement("img");
      img.src = item.image;
      img.alt = item.alt || (cfg.imageAltBase ? `${cfg.imageAltBase} — ${item.name}` : item.name);
      img.width = 800;
      img.height = 600;
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", () => {
        if (!img.dataset.fallbackApplied) {
          img.dataset.fallbackApplied = "1";
          img.src = "./assets/emblem.svg";
        }
      });
      media.appendChild(img);

      if (item.badge) {
        const tag = document.createElement("span");
        tag.className = "item-tag";
        tag.textContent = item.badge;
        media.appendChild(tag);
      }

      const body = document.createElement("div");
      body.className = "item-body";

      const title = document.createElement("h3");
      title.className = "item-title";
      title.textContent = item.name;

      const desc = document.createElement("p");
      desc.className = "item-desc";
      desc.textContent = item.description;

      const footer = document.createElement("div");
      footer.className = "item-footer";

      const price = document.createElement("span");
      price.className = "item-price";
      price.textContent = formatBRL(item.price);

      const ctrl = document.createElement("div");
      ctrl.className = "qty-control";

      const minusBtn = document.createElement("button");
      minusBtn.type = "button";
      minusBtn.className = "qty-btn";
      minusBtn.textContent = "−";
      minusBtn.disabled = qty === 0;
      minusBtn.setAttribute("aria-label", `Remover ${item.name}`);
      minusBtn.addEventListener("click", () => updateItemQty(item.id, -1));

      const qtyVal = document.createElement("span");
      qtyVal.className = "qty-val";
      qtyVal.textContent = String(qty);

      const plusBtn = document.createElement("button");
      plusBtn.type = "button";
      plusBtn.className = "qty-btn plus";
      plusBtn.textContent = "+";
      plusBtn.setAttribute("aria-label", `Adicionar ${item.name}`);
      plusBtn.addEventListener("click", () => updateItemQty(item.id, 1));

      ctrl.append(minusBtn, qtyVal, plusBtn);
      footer.append(price, ctrl);
      body.append(title, desc, footer);
      card.append(media, body);
      grid.appendChild(card);
    }

    section.append(head, grid);
    root.appendChild(section);
  }

  if (!renderedAny) {
    const empty = document.createElement("p");
    empty.style.color = "#b8aba2";
    empty.style.padding = "24px 0";
    empty.textContent = "Nenhum item encontrado para essa busca.";
    root.appendChild(empty);
  }
}

function renderCartBar() {
  const { count, total } = getCartSummary();
  const countEl = document.getElementById("cart-bar-count");
  const totalEl = document.getElementById("cart-bar-total");
  const openBtn = document.getElementById("open-checkout-btn");

  if (countEl) {
    countEl.textContent =
      count === 0
        ? "Seu carrinho está vazio"
        : `${count} ${count === 1 ? "item selecionado" : "itens selecionados"}`;
  }
  if (totalEl) {
    totalEl.textContent = formatBRL(total);
  }
  if (openBtn) {
    openBtn.textContent = count > 0 ? `Ver Carrinho • ${formatBRL(total)}` : "Ver Carrinho";
  }
}

function renderCheckoutCart() {
  const list = document.getElementById("checkout-items-list");
  const totalEl = document.getElementById("checkout-total-value");
  const { entries, total } = getCartSummary();

  if (totalEl) totalEl.textContent = formatBRL(total);
  if (!list) return;
  list.replaceChildren();

  if (entries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "info-callout";
    empty.textContent = "Adicione pelo menos 1 item do cardápio para montar seu pedido.";
    list.appendChild(empty);
    return;
  }

  for (const { item, qty, subtotal } of entries) {
    const row = document.createElement("div");
    row.className = "cart-row";

    const info = document.createElement("div");
    info.className = "cart-row-info";
    const strong = document.createElement("strong");
    strong.textContent = `${qty}x ${item.name}`;
    const span = document.createElement("span");
    span.textContent = formatBRL(subtotal);
    info.append(strong, span);

    const ctrl = document.createElement("div");
    ctrl.className = "qty-control";

    const minus = document.createElement("button");
    minus.type = "button";
    minus.className = "qty-btn";
    minus.textContent = "−";
    minus.addEventListener("click", () => updateItemQty(item.id, -1));

    const val = document.createElement("span");
    val.className = "qty-val";
    val.textContent = String(qty);

    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "qty-btn plus";
    plus.textContent = "+";
    plus.addEventListener("click", () => updateItemQty(item.id, 1));

    ctrl.append(minus, val, plus);
    row.append(info, ctrl);
    list.appendChild(row);
  }
}

function syncOrderTypeUI() {
  const addrSection = document.getElementById("delivery-address-section");
  const pickupNote = document.getElementById("pickup-note");
  document.querySelectorAll("[data-order-type]").forEach((btn) => {
    btn.classList.toggle("is-selected", btn.dataset.orderType === state.orderType);
  });
  if (addrSection) addrSection.hidden = state.orderType !== "delivery";
  if (pickupNote) pickupNote.hidden = state.orderType === "delivery";
}

function syncPaymentUI() {
  const pixNote = document.getElementById("pix-note");
  const changeGroup = document.getElementById("cash-change-group");
  document.querySelectorAll("[data-payment]").forEach((btn) => {
    btn.classList.toggle("is-selected", btn.dataset.payment === state.paymentMethod);
  });
  if (pixNote) pixNote.hidden = state.paymentMethod !== "pix";
  if (changeGroup) changeGroup.hidden = state.paymentMethod !== "dinheiro";
}

function buildWhatsAppOrderMessage() {
  const { entries, total } = getCartSummary();
  const customerName = document.getElementById("order-customer-name")?.value.trim() || "";
  const street = document.getElementById("addr-street")?.value.trim() || "";
  const number = document.getElementById("addr-number")?.value.trim() || "";
  const bairro = document.getElementById("addr-bairro")?.value.trim() || "";
  const comp = document.getElementById("addr-comp")?.value.trim() || "";
  const changeFor = document.getElementById("cash-change-input")?.value.trim() || "";
  const notes = document.getElementById("order-notes")?.value.trim() || "";

  const lines = [
    `🍽️ *NOVO PEDIDO — ${SHOP_NAME}*`,
    customerName ? `👤 *Cliente:* ${customerName}` : null,
    "",
    "📋 *Itens do Pedido:*",
    ...entries.map((e) => `• ${e.qty}x ${e.item.name} — ${formatBRL(e.subtotal)}`),
    "",
    `💰 *Subtotal:* ${formatBRL(total)}`,
    state.orderType === "delivery"
      ? "🛵 *Tipo:* Entrega (Delivery)"
      : "🏪 *Tipo:* Retirada no Balcão",
  ].filter((l) => l !== null);

  if (state.orderType === "delivery") {
    lines.push(
      `📍 *Endereço:* ${street}, nº ${number}${bairro ? ` — ${bairro}` : ""}`,
      comp ? `🧭 *Referência/Compl.:* ${comp}` : null
    );
  }

  if (state.paymentMethod === "pix") {
    lines.push("💳 *Pagamento:* Pix (solicito a chave para confirmar)");
  } else if (state.paymentMethod === "cartao") {
    lines.push("💳 *Pagamento:* Cartão de Crédito/Débito (maquininha)");
  } else {
    lines.push(
      changeFor
        ? `💵 *Pagamento:* Dinheiro (troco para ${changeFor})`
        : "💵 *Pagamento:* Dinheiro (sem necessidade de troco)"
    );
  }

  if (notes) {
    lines.push(`📝 *Observações:* ${notes}`);
  }

  lines.push("", "_Pedido montado pelo Cardápio Digital_");
  return lines.filter((l) => l !== null).join("\n");
}

function openCheckoutModal() {
  const modal = document.getElementById("checkout-modal");
  if (!modal) return;
  const errEl = document.getElementById("checkout-error");
  if (errEl) errEl.textContent = "";
  renderCheckoutCart();
  syncOrderTypeUI();
  syncPaymentUI();
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeCheckoutModal() {
  const modal = document.getElementById("checkout-modal");
  if (!modal) return;
  modal.hidden = true;
  document.body.style.overflow = "";
}

function initNeighborhoodSuggestions() {
  const datalist = document.getElementById("bairros-datalist");
  const chips = document.getElementById("bairro-chips");
  const input = document.getElementById("addr-bairro");
  if (datalist) {
    datalist.replaceChildren();
    for (const b of NEIGHBORHOODS) {
      const opt = document.createElement("option");
      opt.value = b;
      datalist.appendChild(opt);
    }
  }
  if (chips && input) {
    chips.replaceChildren();
    for (const b of NEIGHBORHOODS.slice(0, 6)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mini-chip";
      btn.textContent = b;
      btn.addEventListener("click", () => {
        input.value = b;
      });
      chips.appendChild(btn);
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  renderCategoryTabs();
  renderMenu();
  renderCartBar();
  initNeighborhoodSuggestions();

  const searchInput = document.getElementById("menu-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.search = e.target.value || "";
      renderMenu();
    });
  }

  document.getElementById("open-checkout-btn")?.addEventListener("click", openCheckoutModal);
  document.getElementById("header-cart-btn")?.addEventListener("click", openCheckoutModal);
  document.getElementById("close-checkout-modal")?.addEventListener("click", closeCheckoutModal);

  const modal = document.getElementById("checkout-modal");
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeCheckoutModal();
  });

  document.querySelectorAll("[data-order-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.orderType = btn.dataset.orderType || "delivery";
      syncOrderTypeUI();
    });
  });

  document.querySelectorAll("[data-payment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.paymentMethod = btn.dataset.payment || "pix";
      syncPaymentUI();
    });
  });

  document.getElementById("finish-whatsapp-btn")?.addEventListener("click", () => {
    const errEl = document.getElementById("checkout-error");
    const { entries } = getCartSummary();
    if (entries.length === 0) {
      if (errEl) errEl.textContent = "Adicione pelo menos 1 item antes de finalizar o pedido.";
      return;
    }

    if (state.orderType === "delivery") {
      const street = document.getElementById("addr-street")?.value.trim() || "";
      const number = document.getElementById("addr-number")?.value.trim() || "";
      const bairro = document.getElementById("addr-bairro")?.value.trim() || "";
      if (!street || !number || !bairro) {
        if (errEl) errEl.textContent = "Preencha Rua, Número e Bairro para entrega (Delivery).";
        return;
      }
    }

    if (errEl) errEl.textContent = "";
    const msg = buildWhatsAppOrderMessage();
    if (cfg.demoMode) {
      const box = document.getElementById("delivery-demo-confirmation");
      if (box) {
        box.textContent = `Pedido simulado localmente (sem envio externo):\n${msg.replace(/\*/g, "")}`;
        box.hidden = false;
      }
      return;
    }
    const targetUrl = WHATSAPP_NUMBER
      ? `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`
      : `#`;
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  });

  // Destaca o dia atual nos horários (fuso America/Sao_Paulo).
  try {
    const spDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Sao_Paulo" }).format(new Date());
    const dayMap = { Sun: "0", Mon: "1", Tue: "2", Wed: "3", Thu: "4", Fri: "5", Sat: "6" };
    const today = dayMap[spDay] || String(new Date().getDay());
    const row = document.querySelector(`.delivery-hours [data-day="${today}"]`);
    if (row) row.classList.add("is-today");
  } catch {
    const row = document.querySelector(`.delivery-hours [data-day="${new Date().getDay()}"]`);
    if (row) row.classList.add("is-today");
  }

  // Click-to-Edit leve (ativo somente dentro do iframe do Visual Studio).
  if (window.parent && window.parent !== window) {
    document.querySelectorAll("[data-studio-section]").forEach((sec) => {
      sec.style.cursor = "pointer";
      sec.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest("a, button, input, textarea, select")) return;
        window.parent.postMessage({ type: "site-denny:studio-focus", section: sec.getAttribute("data-studio-section") }, "*");
      });
    });
  }
});

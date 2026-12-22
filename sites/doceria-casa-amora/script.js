(() => {
  const WHATSAPP_NUMBER = '5581999990000';

  // Horários no fuso America/Recife (UTC-3): 0 = Dom, 1 = Seg ... 6 = Sáb
  const SCHEDULE = {
    0: { open: '10:00', close: '18:00' },
    1: null,
    2: { open: '10:00', close: '19:30' },
    3: { open: '10:00', close: '19:30' },
    4: { open: '10:00', close: '19:30' },
    5: { open: '10:00', close: '19:30' },
    6: { open: '10:00', close: '18:00' },
  };

  function getRecifeNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Recife',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }

    const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const day = dayMap[map.weekday] ?? now.getDay();
    const hour = Number(map.hour === '24' ? 0 : map.hour);
    const minute = Number(map.minute);
    return { day, minutes: hour * 60 + minute };
  }

  function toMinutes(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  function updateLiveStatus() {
    const pill = document.getElementById('live-status');
    const text = document.getElementById('live-status-text');
    const { day, minutes } = getRecifeNow();
    const todaySchedule = SCHEDULE[day];

    const rows = document.querySelectorAll('.hours-table tr[data-day]');
    rows.forEach((row) => {
      row.classList.toggle('is-today', Number(row.dataset.day) === day);
    });

    if (!pill || !text) return;

    if (!todaySchedule) {
      pill.classList.remove('is-open');
      pill.classList.add('is-closed');
      text.textContent = 'Fechado hoje';
      return;
    }

    const openMin = toMinutes(todaySchedule.open);
    const closeMin = toMinutes(todaySchedule.close);
    const isOpen = minutes >= openMin && minutes < closeMin;

    pill.classList.toggle('is-open', isOpen);
    pill.classList.toggle('is-closed', !isOpen);
    text.textContent = isOpen
      ? `Aberto · até ${todaySchedule.close}`
      : `Fechado · abre ${todaySchedule.open}`;
  }

  // Menu mobile
  const menuToggle = document.getElementById('menu-toggle');
  const mobileDrawer = document.getElementById('mobile-drawer');
  if (menuToggle && mobileDrawer) {
    menuToggle.addEventListener('click', () => {
      const expanded = menuToggle.getAttribute('aria-expanded') === 'true';
      menuToggle.setAttribute('aria-expanded', String(!expanded));
      mobileDrawer.hidden = expanded;
    });

    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        menuToggle.setAttribute('aria-expanded', 'false');
        mobileDrawer.hidden = true;
      });
    });
  }

  // Filtro de categorias
  const filterButtons = document.querySelectorAll('.filter-btn');
  const cards = document.querySelectorAll('.menu-card');

  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.filter;
      filterButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });

      cards.forEach((card) => {
        const match = target === 'todos' || card.dataset.category === target;
        card.classList.toggle('is-hidden', !match);
      });
    });
  });

  // Montador de pedido via WhatsApp
  const cart = new Map();
  const orderSummary = document.getElementById('order-summary');
  const orderCountLabel = document.getElementById('order-count-label');
  const orderTotalLabel = document.getElementById('order-total-label');
  const sendOrderBtn = document.getElementById('send-order-btn');
  const clearOrderBtn = document.getElementById('clear-order');

  const mobileCount = document.getElementById('mobile-order-count');
  const mobileTotal = document.getElementById('mobile-order-total');
  const mobileOrderBtn = document.getElementById('mobile-order-btn');

  function formatBRL(value) {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function buildWhatsAppUrl() {
    if (cart.size === 0) {
      return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
        'Olá, Casa Amora! Gostaria de fazer um pedido.'
      )}`;
    }

    const lines = ['Olá, Casa Amora! Gostaria de pedir:'];
    let total = 0;

    cart.forEach((item) => {
      const subtotal = item.price * item.qty;
      total += subtotal;
      lines.push(`• ${item.qty}x ${item.name} (${formatBRL(subtotal)})`);
    });

    lines.push(`Total estimado: ${formatBRL(total)}`);
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
  }

  function syncCartUI() {
    let totalItems = 0;
    let totalPrice = 0;

    cart.forEach((item) => {
      totalItems += item.qty;
      totalPrice += item.price * item.qty;
    });

    const url = buildWhatsAppUrl();

    if (orderSummary && orderCountLabel && orderTotalLabel && sendOrderBtn) {
      orderSummary.hidden = totalItems === 0;
      orderCountLabel.textContent =
        totalItems === 1 ? '1 item selecionado' : `${totalItems} itens selecionados`;
      orderTotalLabel.textContent = `Total estimado: ${formatBRL(totalPrice)}`;
      sendOrderBtn.href = url;
    }

    if (mobileCount && mobileTotal && mobileOrderBtn) {
      if (totalItems === 0) {
        mobileCount.textContent = 'Cardápio Casa Amora';
        mobileTotal.textContent = 'Peça direto pelo WhatsApp';
        mobileOrderBtn.textContent = 'Pedir agora';
      } else {
        mobileCount.textContent =
          totalItems === 1 ? '1 doce selecionado' : `${totalItems} doces selecionados`;
        mobileTotal.textContent = `Total: ${formatBRL(totalPrice)}`;
        mobileOrderBtn.textContent = 'Enviar pedido';
      }
      mobileOrderBtn.href = url;
    }
  }

  cards.forEach((card) => {
    const id = card.dataset.id;
    const name = card.dataset.name;
    const price = Number(card.dataset.price);
    const qtyDisplay = card.querySelector('.qty-value');

    card.querySelectorAll('.qty-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const current = cart.get(id)?.qty ?? 0;
        const next = btn.dataset.action === 'inc' ? current + 1 : Math.max(0, current - 1);

        if (next === 0) {
          cart.delete(id);
        } else {
          cart.set(id, { name, price, qty: next });
        }

        if (qtyDisplay) qtyDisplay.textContent = String(next);
        syncCartUI();
      });
    });
  });

  if (clearOrderBtn) {
    clearOrderBtn.addEventListener('click', () => {
      cart.clear();
      document.querySelectorAll('.qty-value').forEach((el) => {
        el.textContent = '0';
      });
      syncCartUI();
    });
  }

  updateLiveStatus();
  syncCartUI();
  setInterval(updateLiveStatus, 60000);
})();

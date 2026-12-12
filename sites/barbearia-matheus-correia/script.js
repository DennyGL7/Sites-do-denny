const WHATSAPP_NUMBER = '5581986624671';

const SERVICES = [
  // Corte & Barba
  { id: 'corte', name: 'Corte', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 30, priceLabel: 'R$ 30,00', duration: 30, featured: true, fromPrice: false },
  { id: 'barboterapia', name: 'Barboterapia', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 30, priceLabel: 'R$ 30,00', duration: 30, featured: true, fromPrice: false },
  { id: 'corte-barboterapia', name: 'Corte + Barboterapia', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 60, priceLabel: 'R$ 60,00', duration: 60, featured: true, fromPrice: false },
  { id: 'corte-infantil', name: 'Corte Infantil (0 a 8 anos)', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 40, priceLabel: 'R$ 40,00', duration: 30, featured: false, fromPrice: false },
  { id: 'acabamento', name: 'Acabamento (Pezinho)', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 15, priceLabel: 'R$ 15,00', duration: 15, featured: false, fromPrice: false },
  { id: 'sobrancelha', name: 'Sobrancelha', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 15, priceLabel: 'R$ 15,00', duration: 15, featured: false, fromPrice: false },

  // Estética & Química
  { id: 'limpeza-facial', name: 'Limpeza Facial + Máscara Black', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 35, priceLabel: 'R$ 35,00', duration: 15, featured: true, fromPrice: false },
  { id: 'hidratacao', name: 'Hidratação + Terapia Relaxante', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 35, priceLabel: 'R$ 35,00', duration: 15, featured: false, fromPrice: false },
  { id: 'pigmentacao', name: 'Pigmentação', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 20, priceLabel: 'R$ 20,00', duration: 15, featured: false, fromPrice: false },
  { id: 'alisamento', name: 'Alisamento Americano', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 40, priceLabel: 'R$ 40,00', duration: 15, featured: false, fromPrice: true },
  { id: 'luzes', name: 'Luzes / Reflexo', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 60, priceLabel: 'R$ 60,00', duration: 60, featured: false, fromPrice: false },
  { id: 'selagem', name: 'Selagem', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 100, priceLabel: 'R$ 100,00', duration: 60, featured: false, fromPrice: true },
  { id: 'platinado', name: 'Platinado', category: 'estetica-quimica', categoryLabel: 'Estética & Química', price: 100, priceLabel: 'R$ 100,00', duration: 150, featured: false, fromPrice: false },

  // Cuidados Extras
  { id: 'depilacao-nasal', name: 'Depilação Nasal', category: 'cuidados-extras', categoryLabel: 'Cuidados Extras', price: 20, priceLabel: 'R$ 20,00', duration: 15, featured: false, fromPrice: false },
  { id: 'depilacao-auricular', name: 'Depilação Auricular', category: 'cuidados-extras', categoryLabel: 'Cuidados Extras', price: 20, priceLabel: 'R$ 20,00', duration: 15, featured: false, fromPrice: false },
  { id: 'depilacao-combo', name: 'Depilação Nasal + Auricular', category: 'cuidados-extras', categoryLabel: 'Cuidados Extras', price: 35, priceLabel: 'R$ 35,00', duration: 15, featured: false, fromPrice: false },
];

const PRODUCTS = [
  { name: 'Pomadas Modeladoras 80g', detail: 'Toque Seco, Black, Premium, Coffee, Pistache, Uva, Caramelo e Orange', price: 'R$ 30,00' },
  { name: 'Balm para Barba 120ml', detail: 'Hidratação e alinhamento diário dos fios', price: 'R$ 55,00' },
  { name: 'Óleo para Barba', detail: 'Brilho natural e maciez sem pesar', price: 'R$ 55,00' },
  { name: 'Shampoo para Barba', detail: 'Limpeza refrescante para pele e fios', price: 'R$ 50,00' },
  { name: 'Kit Ice Shampoo + Condicionador Fox', detail: 'Combo completo efeito refrescante', price: 'R$ 95,00' },
  { name: 'Minoxidil', detail: 'Tratamento fortalecedor capilar e barba', price: 'R$ 70,00' },
  { name: 'Tônico Capilar e Barba 100ml', detail: 'Estímulo e fortalecimento dos folículos', price: 'R$ 120,00' },
  { name: 'Pente de Madeira para Barba', detail: 'Anti-estática para desembaraçar sem quebrar', price: 'R$ 25,00' },
];

const QUICK_ADD_IDS = ['corte', 'barboterapia', 'corte-barboterapia', 'sobrancelha', 'limpeza-facial'];
const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const WEEKDAYS_PT = [
  'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira',
  'Quinta-feira', 'Sexta-feira', 'Sábado',
];

function formatBRL(value) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function getRecifeNow() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Recife',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).map((p) => [p.type, p.value]));
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(parts.year),
    month: Number(parts.month) - 1,
    day: Number(parts.day),
    dayIndex: dayMap[parts.weekday] ?? now.getDay(),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

function compareDates(a, b) {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function addDays(dateObj, days) {
  const d = new Date(dateObj.year, dateObj.month, dateObj.day + days);
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

function formatDateKey(dateObj) {
  return `${dateObj.year}-${pad2(dateObj.month + 1)}-${pad2(dateObj.day)}`;
}

function formatDateBR(dateObj) {
  return `${pad2(dateObj.day)}/${pad2(dateObj.month + 1)}/${dateObj.year}`;
}

function formatDateFullPT(dateObj) {
  const dow = new Date(dateObj.year, dateObj.month, dateObj.day).getDay();
  return `${WEEKDAYS_PT[dow]}, ${formatDateBR(dateObj)}`;
}

function formatMinutes(mins) {
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
}

function getSlotsForDate(dateObj, durationMinutes) {
  const recife = getRecifeNow();
  const todayObj = { year: recife.year, month: recife.month, day: recife.day };
  const isToday = compareDates(dateObj, todayObj) === 0;
  const dow = new Date(dateObj.year, dateObj.month, dateObj.day).getDay();
  const openMinutes = 8 * 60;
  const closeMinutes = dow === 0 ? 12 * 60 : 19 * 60;
  const effectiveDuration = Math.max(durationMinutes || 0, 30);
  const nowMinutes = recife.hour * 60 + recife.minute;

  const slots = [];
  for (let m = openMinutes; m + effectiveDuration <= closeMinutes; m += 30) {
    const disabled = isToday && m <= nowMinutes + 15;
    slots.push({ time: formatMinutes(m), minutes: m, disabled });
  }
  return { slots, dow, closeMinutes };
}

function getInitialDateAndTime() {
  const recife = getRecifeNow();
  const todayObj = { year: recife.year, month: recife.month, day: recife.day };
  const todaySlots = getSlotsForDate(todayObj, 30).slots.filter((s) => !s.disabled);
  const initialDate = todaySlots.length > 0 ? todayObj : addDays(todayObj, 1);
  const initialSlots = getSlotsForDate(initialDate, 30).slots.filter((s) => !s.disabled);
  return {
    viewYear: initialDate.year,
    viewMonth: initialDate.month,
    selectedDate: initialDate,
    selectedTime: initialSlots[0]?.time ?? '08:00',
  };
}

const initialSchedule = getInitialDateAndTime();

const state = {
  filter: 'todos',
  selectedIds: new Set(),
  barber: 'Qualquer barbeiro disponível',
  viewYear: initialSchedule.viewYear,
  viewMonth: initialSchedule.viewMonth,
  selectedDate: initialSchedule.selectedDate,
  selectedTime: initialSchedule.selectedTime,
  clientName: '',
};

function updateLiveOpenStatus() {
  const { dayIndex, hour, minute } = getRecifeNow();
  const totalMinutes = hour * 60 + minute;
  const openMinutes = 8 * 60;
  const closeMinutes = dayIndex === 0 ? 12 * 60 : 19 * 60;
  const isOpen = totalMinutes >= openMinutes && totalMinutes < closeMinutes;
  const closeLabel = dayIndex === 0 ? '12:00' : '19:00';

  const headerBadge = document.getElementById('header-live-status');
  if (headerBadge) {
    headerBadge.classList.toggle('is-closed', !isOpen);
    const label = headerBadge.querySelector('.status-label');
    if (label) {
      label.textContent = isOpen ? `Aberto agora · até ${closeLabel}` : 'Fechado · Abre às 08:00';
    }
  }

  const inlineStatus = document.getElementById('location-live-status');
  if (inlineStatus) {
    inlineStatus.classList.toggle('is-closed', !isOpen);
    inlineStatus.textContent = isOpen ? `● Aberto agora até ${closeLabel}` : '● Fechado no momento';
  }

  document.querySelectorAll('#hours-list li').forEach((li) => {
    li.classList.toggle('is-today', Number(li.dataset.day) === dayIndex);
  });
}

function renderServices() {
  const grid = document.getElementById('services-grid');
  if (!grid) return;

  const list = state.filter === 'todos'
    ? SERVICES
    : SERVICES.filter((s) => s.category === state.filter);

  grid.innerHTML = list.map((service) => {
    const selected = state.selectedIds.has(service.id);
    return `
      <article class="service-card ${selected ? 'is-selected' : ''}">
        <div>
          <div class="service-top">
            <span class="service-cat">${service.categoryLabel}</span>
            ${service.featured ? '<span class="featured-pill">Destaque</span>' : ''}
          </div>
          <h3 class="service-name">${service.name}</h3>
          <div class="service-duration">⏱ ${service.duration} min</div>
        </div>
        <div class="service-bottom">
          <div class="service-price">
            ${service.fromPrice ? '<small>A partir de</small>' : ''}
            ${service.priceLabel}
          </div>
          <button type="button" class="toggle-service-btn" data-toggle-service="${service.id}" aria-pressed="${selected}">
            ${selected ? '✓ Selecionado' : '+ Selecionar'}
          </button>
        </div>
      </article>
    `;
  }).join('');
}

function renderProducts() {
  const list = document.getElementById('products-list');
  if (!list) return;

  list.innerHTML = PRODUCTS.map((product) => {
    const msg = encodeURIComponent(
      `Olá! Gostaria de reservar o produto *${product.name}* (${product.price}) para retirar na Barbearia Matheus Correia.`
    );
    return `
      <div class="product-item">
        <div class="product-meta">
          <strong>${product.name}</strong>
          <span>${product.detail}</span>
        </div>
        <div class="product-cta">
          <span class="product-price">${product.price}</span>
          <a href="https://wa.me/${WHATSAPP_NUMBER}?text=${msg}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-gold btn-sm">
            Reservar no Zap
          </a>
        </div>
      </div>
    `;
  }).join('');
}

function getSelectedServices() {
  return SERVICES.filter((s) => state.selectedIds.has(s.id));
}

function renderCalendar() {
  const grid = document.getElementById('calendar-grid');
  const monthLabel = document.getElementById('cal-month-label');
  const dateLabel = document.getElementById('selected-date-label');
  const prevBtn = document.getElementById('cal-prev');
  const nextBtn = document.getElementById('cal-next');
  if (!grid || !monthLabel) return;

  const recife = getRecifeNow();
  const todayObj = { year: recife.year, month: recife.month, day: recife.day };
  const minYm = recife.year * 12 + recife.month;
  const maxYm = minYm + 3;
  const viewYm = state.viewYear * 12 + state.viewMonth;

  monthLabel.textContent = `${MONTHS_PT[state.viewMonth]} ${state.viewYear}`;
  if (dateLabel) dateLabel.textContent = formatDateFullPT(state.selectedDate);
  if (prevBtn) prevBtn.disabled = viewYm <= minYm;
  if (nextBtn) nextBtn.disabled = viewYm >= maxYm;

  const firstDow = new Date(state.viewYear, state.viewMonth, 1).getDay();
  const daysInMonth = new Date(state.viewYear, state.viewMonth + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstDow; i += 1) {
    cells.push('<span class="cal-day is-empty" aria-hidden="true"></span>');
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const cellDate = { year: state.viewYear, month: state.viewMonth, day };
    const isPast = compareDates(cellDate, todayObj) < 0;
    const isToday = compareDates(cellDate, todayObj) === 0;
    const isSelected = compareDates(cellDate, state.selectedDate) === 0;
    const cls = [
      'cal-day',
      isToday ? 'is-today' : '',
      isSelected ? 'is-selected' : '',
      isPast ? 'is-disabled' : '',
    ].filter(Boolean).join(' ');

    cells.push(`
      <button
        type="button"
        class="${cls}"
        data-cal-date="${formatDateKey(cellDate)}"
        ${isPast ? 'disabled aria-disabled="true"' : ''}
        aria-pressed="${isSelected}"
        aria-label="${formatDateFullPT(cellDate)}"
      >${day}</button>
    `);
  }

  grid.innerHTML = cells.join('');
}

function renderTimeSlots() {
  const grid = document.getElementById('timeslots-grid');
  const meta = document.getElementById('timeslots-meta');
  if (!grid) return;

  const selected = getSelectedServices();
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);
  const { slots, dow } = getSlotsForDate(state.selectedDate, duration);

  if (meta) {
    meta.textContent = dow === 0
      ? 'Domingo 08:00–12:00 · a cada 30 min'
      : 'Seg–Sáb 08:00–19:00 · a cada 30 min';
  }

  const enabledSlots = slots.filter((s) => !s.disabled);
  if (!enabledSlots.some((s) => s.time === state.selectedTime)) {
    state.selectedTime = enabledSlots[0]?.time ?? null;
  }

  if (slots.length === 0 || enabledSlots.length === 0) {
    grid.innerHTML = '<div class="timeslots-empty">Sem horários disponíveis para essa duração nesta data. Escolha outra data no calendário acima.</div>';
    return;
  }

  grid.innerHTML = slots.map((slot) => {
    const active = !slot.disabled && slot.time === state.selectedTime;
    return `
      <button
        type="button"
        class="time-slot-btn ${active ? 'is-active' : ''} ${slot.disabled ? 'is-disabled' : ''}"
        data-time-slot="${slot.time}"
        ${slot.disabled ? 'disabled aria-disabled="true"' : ''}
        aria-pressed="${active}"
      >${slot.time}</button>
    `;
  }).join('');
}

function buildWhatsAppUrl() {
  const selected = getSelectedServices();
  const hasFromPrice = selected.some((s) => s.fromPrice);
  const total = selected.reduce((sum, s) => sum + s.price, 0);
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);

  const lines = ['Olá! Gostaria de agendar um horário na *Barbearia Matheus Correia*.'];

  if (state.clientName.trim()) {
    lines.push(`• *Cliente:* ${state.clientName.trim()}`);
  }
  if (selected.length > 0) {
    lines.push(`• *Serviços:* ${selected.map((s) => s.name).join(', ')}`);
    lines.push(`• *Estimativa:* ${hasFromPrice ? 'A partir de ' : ''}${formatBRL(total)} (~${duration} min)`);
  } else {
    lines.push('• *Serviço:* Gostaria de verificar disponibilidade');
  }
  lines.push(`• *Barbeiro:* ${state.barber}`);
  lines.push(`• *Data:* ${formatDateFullPT(state.selectedDate)}`);
  lines.push(`• *Horário:* ${state.selectedTime || 'A combinar'}`);

  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function syncSelectionUI() {
  const selected = getSelectedServices();
  const count = selected.length;
  const total = selected.reduce((sum, s) => sum + s.price, 0);
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);
  const hasFromPrice = selected.some((s) => s.fromPrice);
  const priceText = count > 0 ? `${hasFromPrice ? 'A partir de ' : ''}${formatBRL(total)}` : 'A combinar';

  renderCalendar();
  renderTimeSlots();

  // Inline summary bar
  const summaryBar = document.getElementById('selection-summary-bar');
  if (summaryBar) {
    summaryBar.hidden = count === 0;
    if (count > 0) {
      document.getElementById('summary-count').textContent =
        count === 1 ? '1 serviço selecionado' : `${count} serviços selecionados`;
      document.getElementById('summary-names').textContent = selected.map((s) => s.name).join(' · ');
      document.getElementById('summary-duration').textContent = `${duration} min`;
      document.getElementById('summary-total').textContent = priceText;
    }
  }

  // Mobile sticky bar
  const mobileCount = document.getElementById('mobile-bar-count');
  const mobileTotal = document.getElementById('mobile-bar-total');
  if (mobileCount && mobileTotal) {
    if (count > 0) {
      mobileCount.textContent = `${count} ${count === 1 ? 'serviço' : 'serviços'} · ${duration} min`;
      mobileTotal.textContent = priceText;
    } else {
      mobileCount.textContent = 'Agende em 1 toque';
      mobileTotal.textContent = 'Seg–Dom · Centro, Abreu e Lima';
    }
  }

  // Modal selected chips & quick add
  const modalList = document.getElementById('modal-selected-services');
  if (modalList) {
    if (count === 0) {
      modalList.innerHTML = '<span class="empty-selection-note">Nenhum serviço marcado — selecione abaixo ou envie mensagem direta.</span>';
    } else {
      modalList.innerHTML = selected.map((s) => `
        <span class="selected-tag">
          ${s.name} (${s.priceLabel})
          <button type="button" data-remove-service="${s.id}" aria-label="Remover ${s.name}">×</button>
        </span>
      `).join('');
    }
  }

  const quickChips = document.getElementById('quick-add-chips');
  if (quickChips) {
    quickChips.innerHTML = QUICK_ADD_IDS.map((id) => {
      const s = SERVICES.find((item) => item.id === id);
      if (!s) return '';
      const active = state.selectedIds.has(id);
      return `
        <button type="button" class="quick-chip ${active ? 'is-active' : ''}" data-toggle-service="${s.id}">
          ${active ? '✓' : '+'} ${s.name}
        </button>
      `;
    }).join('');
  }

  const modalDuration = document.getElementById('modal-duration-total');
  const modalPrice = document.getElementById('modal-price-total');
  const shortDate = `${pad2(state.selectedDate.day)}/${pad2(state.selectedDate.month + 1)}`;
  const timeLabel = state.selectedTime ? ` às ${state.selectedTime}` : '';
  if (modalDuration) {
    modalDuration.textContent = count > 0
      ? `${shortDate}${timeLabel} · ${duration} min`
      : `${shortDate}${timeLabel}`;
  }
  if (modalPrice) modalPrice.textContent = priceText;

  const waLink = document.getElementById('confirm-whatsapp-link');
  if (waLink) waLink.href = buildWhatsAppUrl();
}

function toggleService(id) {
  if (state.selectedIds.has(id)) {
    state.selectedIds.delete(id);
  } else {
    state.selectedIds.add(id);
  }
  renderServices();
  syncSelectionUI();
}

function openBookingModal(preselectedBarber) {
  const modal = document.getElementById('booking-modal');
  const barberSelect = document.getElementById('booking-barber');
  if (preselectedBarber && barberSelect) {
    state.barber = preselectedBarber;
    barberSelect.value = preselectedBarber;
  }
  syncSelectionUI();
  if (modal) {
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
}

function closeBookingModal() {
  const modal = document.getElementById('booking-modal');
  if (modal) {
    modal.hidden = true;
    document.body.style.overflow = '';
  }
}

function shiftViewMonth(delta) {
  const d = new Date(state.viewYear, state.viewMonth + delta, 1);
  state.viewYear = d.getFullYear();
  state.viewMonth = d.getMonth();
  renderCalendar();
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const filterBtn = event.target.closest('[data-filter]');
    if (filterBtn) {
      state.filter = filterBtn.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((chip) => {
        const active = chip === filterBtn;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-selected', String(active));
      });
      renderServices();
      return;
    }

    const toggleBtn = event.target.closest('[data-toggle-service]');
    if (toggleBtn) {
      toggleService(toggleBtn.dataset.toggleService);
      return;
    }

    const removeBtn = event.target.closest('[data-remove-service]');
    if (removeBtn) {
      state.selectedIds.delete(removeBtn.dataset.removeService);
      renderServices();
      syncSelectionUI();
      return;
    }

    const barberBtn = event.target.closest('[data-select-barber]');
    if (barberBtn) {
      openBookingModal(barberBtn.dataset.selectBarber);
      return;
    }

    if (event.target.closest('[data-open-booking]')) {
      openBookingModal();
      return;
    }

    if (event.target.closest('#cal-prev')) {
      shiftViewMonth(-1);
      return;
    }

    if (event.target.closest('#cal-next')) {
      shiftViewMonth(1);
      return;
    }

    const calDateBtn = event.target.closest('[data-cal-date]');
    if (calDateBtn && !calDateBtn.disabled) {
      const [y, m, d] = calDateBtn.dataset.calDate.split('-').map(Number);
      state.selectedDate = { year: y, month: m - 1, day: d };
      syncSelectionUI();
      return;
    }

    const slotBtn = event.target.closest('[data-time-slot]');
    if (slotBtn && !slotBtn.disabled) {
      state.selectedTime = slotBtn.dataset.timeSlot;
      syncSelectionUI();
      return;
    }

    if (event.target.id === 'clear-selection-btn') {
      state.selectedIds.clear();
      renderServices();
      syncSelectionUI();
      return;
    }

    if (event.target.id === 'close-booking-modal' || event.target.id === 'booking-modal') {
      closeBookingModal();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeBookingModal();
    }
  });

  const barberSelect = document.getElementById('booking-barber');
  if (barberSelect) {
    barberSelect.addEventListener('change', (e) => {
      state.barber = e.target.value;
      syncSelectionUI();
    });
  }

  const nameInput = document.getElementById('booking-name');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      state.clientName = e.target.value;
      syncSelectionUI();
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  updateLiveOpenStatus();
  renderServices();
  renderProducts();
  syncSelectionUI();
  bindEvents();
  setInterval(updateLiveOpenStatus, 60000);
});

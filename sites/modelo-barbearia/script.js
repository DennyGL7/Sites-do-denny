const cfg = window.DEMO_CONFIG || {};
const WHATSAPP_NUMBER = String(cfg.whatsappDigits || '').replace(/\D/g, '');
const SHOP_NAME = cfg.nome || 'Barbearia';
const LOCAL_SHORT = cfg.localShort || 'Atendimento Local';
const SERVICES = Array.isArray(cfg.services) && cfg.services.length > 0
  ? cfg.services
  : [
      { id: 'corte', name: 'Corte Masculino', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 0, priceLabel: 'Sob consulta', duration: 30, featured: true, fromPrice: false },
      { id: 'barboterapia', name: 'Barba / Barboterapia', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 0, priceLabel: 'Sob consulta', duration: 30, featured: true, fromPrice: false },
      { id: 'corte-barba', name: 'Corte + Barba', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 0, priceLabel: 'Sob consulta', duration: 60, featured: true, fromPrice: false },
      { id: 'acabamento', name: 'Acabamento (Pezinho)', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 0, priceLabel: 'Sob consulta', duration: 15, featured: false, fromPrice: false },
      { id: 'sobrancelha', name: 'Sobrancelha', category: 'corte-barba', categoryLabel: 'Corte & Barba', price: 0, priceLabel: 'Sob consulta', duration: 15, featured: false, fromPrice: false },
    ];

const QUICK_ADD_IDS = SERVICES.slice(0, 5).map((s) => s.id);
const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const WEEKDAYS_PT = [
  'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira',
  'Quinta-feira', 'Sexta-feira', 'Sábado',
];

function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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

function getHoursRuleForDay(dow) {
  const days = cfg?.hours?.days;
  if (!Array.isArray(days) || days.length === 0) return null;
  return days.find((d) => Number(d.day) === Number(dow)) || null;
}

function parseHHMM(str, fallbackMins) {
  const m = String(str || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMins;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getSlotsForDate(dateObj, durationMinutes) {
  const recife = getRecifeNow();
  const todayObj = { year: recife.year, month: recife.month, day: recife.day };
  const isToday = compareDates(dateObj, todayObj) === 0;
  const dow = new Date(dateObj.year, dateObj.month, dateObj.day).getDay();
  const rule = getHoursRuleForDay(dow);
  if (rule && rule.closed) {
    return { slots: [], dow, closeMinutes: 0, closed: true };
  }
  const openMinutes = rule ? parseHHMM(rule.open, 8 * 60) : 8 * 60;
  const closeMinutes = rule ? parseHHMM(rule.close, dow === 0 ? 12 * 60 : 19 * 60) : (dow === 0 ? 12 * 60 : 19 * 60);
  const effectiveDuration = Math.max(durationMinutes || 0, 30);
  const nowMinutes = recife.hour * 60 + recife.minute;

  const slots = [];
  for (let m = openMinutes; m + effectiveDuration <= closeMinutes; m += 30) {
    const disabled = isToday && m <= nowMinutes + 15;
    slots.push({ time: formatMinutes(m), minutes: m, disabled });
  }
  return { slots, dow, closeMinutes, closed: false };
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
    selectedTime: initialSlots[0]?.time ?? '09:00',
  };
}

const initialSchedule = getInitialDateAndTime();

const state = {
  filter: 'todos',
  selectedIds: new Set(),
  barber: 'Atendimento na barbearia',
  viewYear: initialSchedule.viewYear,
  viewMonth: initialSchedule.viewMonth,
  selectedDate: initialSchedule.selectedDate,
  selectedTime: initialSchedule.selectedTime,
  clientName: '',
};

function updateLiveOpenStatus() {
  const days = cfg?.hours?.days;
  const headerBadge = document.getElementById('header-live-status');
  const inlineStatus = document.getElementById('location-live-status');
  if (!Array.isArray(days) || days.length === 0) {
    if (headerBadge) headerBadge.hidden = true;
    if (inlineStatus) inlineStatus.hidden = true;
    return;
  }

  const { dayIndex, hour, minute } = getRecifeNow();
  const totalMinutes = hour * 60 + minute;
  const todayRule = getHoursRuleForDay(dayIndex);
  const isClosedDay = Boolean(todayRule && todayRule.closed);
  const openMinutes = todayRule && !isClosedDay ? parseHHMM(todayRule.open, 8 * 60) : 8 * 60;
  const closeMinutes = todayRule && !isClosedDay ? parseHHMM(todayRule.close, dayIndex === 0 ? 12 * 60 : 19 * 60) : (dayIndex === 0 ? 12 * 60 : 19 * 60);
  const isOpen = !isClosedDay && totalMinutes >= openMinutes && totalMinutes < closeMinutes;
  const openLabel = todayRule && !isClosedDay && todayRule.open ? todayRule.open : '08:00';
  const closeLabel = todayRule && !isClosedDay && todayRule.close ? todayRule.close : (dayIndex === 0 ? '12:00' : '19:00');

  if (headerBadge) {
    headerBadge.hidden = false;
    headerBadge.classList.toggle('is-closed', !isOpen);
    const label = headerBadge.querySelector('.status-label');
    if (label) {
      label.textContent = isClosedDay
        ? 'Fechado hoje'
        : isOpen
          ? `Aberto agora · até ${closeLabel}`
          : `Fechado · Abre às ${openLabel}`;
    }
  }

  if (inlineStatus) {
    inlineStatus.hidden = false;
    inlineStatus.classList.toggle('is-closed', !isOpen);
    inlineStatus.textContent = isClosedDay
      ? '● Fechado hoje'
      : isOpen
        ? `● Aberto agora até ${closeLabel}`
        : '● Fechado no momento';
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

  grid.dataset.count = String(list.length);
  grid.innerHTML = '';
  for (const service of list) {
    const selected = state.selectedIds.has(service.id);
    const card = document.createElement('article');
    card.className = `service-card ${selected ? 'is-selected' : ''}`;

    const topWrap = document.createElement('div');
    const topRow = document.createElement('div');
    topRow.className = 'service-top';

    const catSpan = document.createElement('span');
    catSpan.className = 'service-cat';
    catSpan.textContent = service.categoryLabel;
    topRow.appendChild(catSpan);

    if (service.featured) {
      const feat = document.createElement('span');
      feat.className = 'featured-pill';
      feat.textContent = 'Destaque';
      topRow.appendChild(feat);
    }

    const title = document.createElement('h3');
    title.className = 'service-name';
    title.textContent = service.name;

    const dur = document.createElement('div');
    dur.className = 'service-duration';
    dur.textContent = `⏱ ${service.duration} min`;

    topWrap.append(topRow, title, dur);

    const bottom = document.createElement('div');
    bottom.className = 'service-bottom';

    const priceBox = document.createElement('div');
    priceBox.className = 'service-price';
    priceBox.textContent = service.priceLabel || 'Sob consulta';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toggle-service-btn';
    btn.dataset.toggleService = service.id;
    btn.setAttribute('aria-pressed', String(selected));
    btn.textContent = selected ? '✓ Selecionado' : '+ Selecionar';

    bottom.append(priceBox, btn);
    card.append(topWrap, bottom);
    grid.appendChild(card);
  }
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

  grid.innerHTML = '';
  for (let i = 0; i < firstDow; i += 1) {
    const empty = document.createElement('span');
    empty.className = 'cal-day is-empty';
    empty.setAttribute('aria-hidden', 'true');
    grid.appendChild(empty);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const cellDate = { year: state.viewYear, month: state.viewMonth, day };
    const isPast = compareDates(cellDate, todayObj) < 0;
    const isToday = compareDates(cellDate, todayObj) === 0;
    const isSelected = compareDates(cellDate, state.selectedDate) === 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [
      'cal-day',
      isToday ? 'is-today' : '',
      isSelected ? 'is-selected' : '',
      isPast ? 'is-disabled' : '',
    ].filter(Boolean).join(' ');
    btn.dataset.calDate = formatDateKey(cellDate);
    if (isPast) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.setAttribute('aria-label', formatDateFullPT(cellDate));
    btn.textContent = String(day);
    grid.appendChild(btn);
  }
}

function renderTimeSlots() {
  const grid = document.getElementById('timeslots-grid');
  const meta = document.getElementById('timeslots-meta');
  if (!grid) return;

  const selected = getSelectedServices();
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);
  const { slots, dow } = getSlotsForDate(state.selectedDate, duration);

  if (meta) {
    const hasHours = Array.isArray(cfg?.hours?.days) && cfg.hours.days.length > 0;
    meta.textContent = !hasHours
      ? 'Sugestão de horário (a confirmar no WhatsApp)'
      : dow === 0
        ? 'Domingo 08:00–12:00 · a cada 30 min'
        : 'Seg–Sáb 08:00–19:00 · a cada 30 min';
  }

  const enabledSlots = slots.filter((s) => !s.disabled);
  if (!enabledSlots.some((s) => s.time === state.selectedTime)) {
    state.selectedTime = enabledSlots[0]?.time ?? null;
  }

  grid.innerHTML = '';
  if (slots.length === 0 || enabledSlots.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'timeslots-empty';
    empty.textContent = 'Sem horários disponíveis para essa duração nesta data. Escolha outra data acima.';
    grid.appendChild(empty);
    return;
  }

  for (const slot of slots) {
    const active = !slot.disabled && slot.time === state.selectedTime;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `time-slot-btn ${active ? 'is-active' : ''} ${slot.disabled ? 'is-disabled' : ''}`;
    btn.dataset.timeSlot = slot.time;
    if (slot.disabled) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    btn.setAttribute('aria-pressed', String(active));
    btn.textContent = slot.time;
    grid.appendChild(btn);
  }
}

function buildBookingSummaryText() {
  const selected = getSelectedServices();
  const hasAnyPrice = selected.some((s) => Number(s.price) > 0);
  const total = selected.reduce((sum, s) => sum + Number(s.price || 0), 0);
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);

  const lines = [`Olá! Gostaria de agendar um horário na *${SHOP_NAME}*.`];
  if (state.clientName.trim()) {
    lines.push(`• *Cliente:* ${state.clientName.trim()}`);
  }
  if (selected.length > 0) {
    lines.push(`• *Serviços:* ${selected.map((s) => s.name).join(', ')}`);
    if (hasAnyPrice) {
      lines.push(`• *Estimativa:* ${formatBRL(total)} (~${duration} min)`);
    } else {
      lines.push(`• *Duração est.:* ~${duration} min (valor sob consulta)`);
    }
  } else {
    lines.push('• *Serviço:* Gostaria de verificar disponibilidade');
  }
  lines.push(`• *Preferência:* ${state.barber}`);
  lines.push(`• *Data:* ${formatDateFullPT(state.selectedDate)}`);
  lines.push(`• *Horário:* ${state.selectedTime || 'A combinar'}`);

  return lines.join('\n');
}

function buildWhatsAppUrl() {
  if (!WHATSAPP_NUMBER || cfg.demoMode) return '#';
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(buildBookingSummaryText())}`;
}

function syncSelectionUI() {
  const selected = getSelectedServices();
  const count = selected.length;
  const hasAnyPrice = selected.some((s) => Number(s.price) > 0);
  const total = selected.reduce((sum, s) => sum + Number(s.price || 0), 0);
  const duration = selected.reduce((sum, s) => sum + s.duration, 0);
  const priceText = count > 0 ? (hasAnyPrice ? formatBRL(total) : 'Sob consulta') : 'A combinar';

  renderCalendar();
  renderTimeSlots();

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

  const mobileCount = document.getElementById('mobile-bar-count');
  const mobileTotal = document.getElementById('mobile-bar-total');
  if (mobileCount && mobileTotal) {
    const hasHours = Array.isArray(cfg?.hours?.days) && cfg.hours.days.length > 0;
    if (count > 0) {
      mobileCount.textContent = `${count} ${count === 1 ? 'serviço' : 'serviços'} · ${duration} min`;
      mobileTotal.textContent = priceText;
    } else {
      mobileCount.textContent = 'Agende em 1 toque';
      mobileTotal.textContent = hasHours ? `Seg–Dom · ${LOCAL_SHORT}` : (LOCAL_SHORT || 'Agendamento online');
    }
  }

  const modalList = document.getElementById('modal-selected-services');
  if (modalList) {
    modalList.innerHTML = '';
    if (count === 0) {
      const note = document.createElement('span');
      note.className = 'empty-selection-note';
      note.textContent = 'Nenhum serviço marcado — selecione abaixo ou envie mensagem direta.';
      modalList.appendChild(note);
    } else {
      for (const s of selected) {
        const tag = document.createElement('span');
        tag.className = 'selected-tag';
        tag.textContent = `${s.name} `;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.dataset.removeService = s.id;
        rm.setAttribute('aria-label', `Remover ${s.name}`);
        rm.textContent = '×';
        tag.appendChild(rm);
        modalList.appendChild(tag);
      }
    }
  }

  const quickChips = document.getElementById('quick-add-chips');
  if (quickChips) {
    quickChips.innerHTML = '';
    for (const id of QUICK_ADD_IDS) {
      const s = SERVICES.find((item) => item.id === id);
      if (!s) continue;
      const active = state.selectedIds.has(id);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `quick-chip ${active ? 'is-active' : ''}`;
      chip.dataset.toggleService = s.id;
      chip.textContent = `${active ? '✓' : '+'} ${s.name}`;
      quickChips.appendChild(chip);
    }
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
  if (waLink && waLink.tagName === 'A') waLink.href = buildWhatsAppUrl();
  const demoConfirmBox = document.getElementById('demo-booking-confirmation');
  if (demoConfirmBox) {
    demoConfirmBox.hidden = true;
    demoConfirmBox.textContent = '';
  }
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
  updateMobileStickyVisibility();
}

function closeBookingModal() {
  const modal = document.getElementById('booking-modal');
  if (modal) {
    modal.hidden = true;
    document.body.style.overflow = '';
  }
  updateMobileStickyVisibility();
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

    if (event.target.id === 'confirm-whatsapp-link' && cfg.demoMode) {
      event.preventDefault();
      const box = document.getElementById('demo-booking-confirmation');
      if (box) {
        const summary = buildBookingSummaryText().replace(/\*/g, '');
        box.textContent = `Agendamento simulado localmente (sem envio externo):\n${summary}`;
        box.hidden = false;
      }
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

function updateMobileStickyVisibility() {
  const sticky = document.getElementById('mobile-sticky-bar');
  if (!sticky) return;
  const modal = document.getElementById('booking-modal');
  if (modal && !modal.hasAttribute('hidden')) {
    sticky.setAttribute('hidden', '');
    return;
  }
  const heroActions = document.querySelector('.hero-ctas');
  const hero = document.querySelector('.hero');
  const pastHero = heroActions
    ? heroActions.getBoundingClientRect().bottom < 0
    : hero
      ? hero.getBoundingClientRect().bottom < 120
      : window.scrollY > 320;
  if (pastHero) {
    sticky.removeAttribute('hidden');
  } else {
    sticky.setAttribute('hidden', '');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  updateLiveOpenStatus();
  renderServices();
  syncSelectionUI();
  bindEvents();
  updateMobileStickyVisibility();
  window.addEventListener('scroll', updateMobileStickyVisibility, { passive: true });
  window.addEventListener('resize', updateMobileStickyVisibility, { passive: true });
  setInterval(updateLiveOpenStatus, 60000);
});

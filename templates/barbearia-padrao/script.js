/* Template barbearia-padrao: JS mínimo (sem dependências). */
(function () {
  var header = document.querySelector(".t-header");
  if (header) {
    var onScroll = function () { header.classList.toggle("is-scrolled", window.scrollY > 8); };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }
  // Destaca o dia atual na tabela de horários (fuso America/Sao_Paulo).
  try {
    var spDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Sao_Paulo" }).format(new Date());
    var dayMap = { Sun: "0", Mon: "1", Tue: "2", Wed: "3", Thu: "4", Fri: "5", Sat: "6" };
    var today = dayMap[spDay] || String(new Date().getDay());
    var row = document.querySelector('.t-hours [data-day="' + today + '"]');
    if (row) row.classList.add("is-today");
  } catch (e) {
    var fallback = String(new Date().getDay());
    var fallbackRow = document.querySelector('.t-hours [data-day="' + fallback + '"]');
    if (fallbackRow) fallbackRow.classList.add("is-today");
  }

  // Popover nativo (<dialog>) para detalhes de serviço.
  document.querySelectorAll("[data-detail-open]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-detail-open");
      var dlg = id ? document.getElementById(id) : null;
      if (dlg && typeof dlg.showModal === "function") dlg.showModal();
    });
  });
  document.querySelectorAll(".t-popover").forEach(function (dlg) {
    dlg.addEventListener("click", function (ev) {
      if (ev.target === dlg) dlg.close();
    });
    var closeBtn = dlg.querySelector("[data-detail-close]");
    if (closeBtn) closeBtn.addEventListener("click", function () { dlg.close(); });
  });

  // Click-to-Edit leve (ativo somente dentro do iframe do Visual Studio).
  if (window.parent && window.parent !== window) {
    document.querySelectorAll("[data-studio-section]").forEach(function (sec) {
      sec.style.cursor = "pointer";
      sec.addEventListener("click", function (ev) {
        if (ev.target && ev.target.closest("a, button, dialog")) return;
        window.parent.postMessage({ type: "site-denny:studio-focus", section: sec.getAttribute("data-studio-section") }, "*");
      });
    });
  }
})();

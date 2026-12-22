import fs from "node:fs";
import path from "node:path";
import { resolveLeadAndDemoDir } from "./demo-builder.mjs";
import { addAuditLog, updateLeadState } from "./db.mjs";
import { getPreviewViewStats } from "./sales-kit.mjs";

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Promotes a demo site to official production status:
 * - Switches `noindex, nofollow` -> `index, follow`
 * - Updates `robots.txt` -> `Allow: /`
 * - Updates JSON-LD `url` if custom `domain` provided
 * - Marks lead stage as `fechado`
 */
export function promoteLeadToOfficialSite({ db, workspaceRoot, lead, domain = "" }) {
  const { demoDir } = resolveLeadAndDemoDir(db, workspaceRoot, lead.id);
  const indexPath = demoDir ? path.join(demoDir, "index.html") : "";
  if (!indexPath || !fs.existsSync(indexPath)) {
    return { ok: false, statusCode: 404, error: "demo_not_found", message: "Gere o site antes de promover para oficial." };
  }

  let html = fs.readFileSync(indexPath, "utf8");
  html = html.replace(/<meta\s+name=["']robots["'][^>]*>/i, '<meta name="robots" content="index, follow" />');

  const cleanDomain = String(domain || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const officialUrl = cleanDomain
    ? `https://${cleanDomain}`
    : lead.demo_url && /^https?:\/\//i.test(String(lead.demo_url))
      ? String(lead.demo_url)
      : "";

  if (officialUrl) {
    html = html.replace(
      /(<script[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/i,
      (_, open, rawJson, close) => {
        try {
          const parsed = JSON.parse(rawJson);
          parsed.url = officialUrl;
          return `${open}${JSON.stringify(parsed)}${close}`;
        } catch {
          return `${open}${rawJson}${close}`;
        }
      }
    );
  }

  fs.writeFileSync(indexPath, html, "utf8");
  fs.writeFileSync(path.join(demoDir, "robots.txt"), "User-agent: *\nAllow: /\n", "utf8");

  const updated = updateLeadState(db, lead.id, {
    stage: "fechado",
    ...(officialUrl ? { demo_url: officialUrl } : {}),
  });

  addAuditLog(db, {
    level: "info",
    category: "official_site_promoted",
    lead_id: lead.id,
    message: `Site promovido para oficial (${officialUrl || "local"}). SEO index/follow e robots.txt liberados.`,
    details: { officialUrl, domain: cleanDomain },
  });

  return {
    ok: true,
    statusCode: 200,
    officialUrl,
    lead: updated,
    checklist: [
      "Meta robots alterado para index, follow",
      "robots.txt liberado (Allow: /)",
      officialUrl ? `JSON-LD atualizado com ${officialUrl}` : "JSON-LD mantido",
      "Lead marcada como fechada no painel",
    ],
  };
}

/**
 * Renders a clean 1-page commercial proposal HTML (`GET /proposta/:slug`) with zero jargon.
 */
export function renderProposalPageHtml({ lead, valueBrl = "R$ 297", ownerWhatsapp = "", baseOrigin = "" }) {
  const brand = String(lead?.nome || "Seu Negócio").split(/\s+-\s+/)[0].trim();
  const location = [lead?.bairro, lead?.cidade].filter(Boolean).join(", ");
  const previewUrl =
    lead?.demo_url && /^https?:\/\//i.test(String(lead.demo_url))
      ? String(lead.demo_url)
      : lead?.demo_url
        ? `${String(baseOrigin || "").replace(/\/$/, "")}${lead.demo_url}`
        : "";
  const waDigits = String(ownerWhatsapp || "").replace(/\D/g, "");
  const waMsg = encodeURIComponent(`Oi! Vi a proposta do novo site da ${brand} e quero fechar.`);
  const waHref = waDigits ? `https://wa.me/${waDigits}?text=${waMsg}` : "";
  const cardSrc = `/api/leads/${encodeURIComponent(lead.id)}/whatsapp-card?v=${Date.now()}`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Proposta — ${esc(brand)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing:border-box; margin:0; padding:0; }
    body { background:#0B0D11; color:#F3F4F6; font-family:'Plus Jakarta Sans',system-ui,sans-serif; padding:28px 18px 60px; }
    .wrap { max-width:720px; margin:0 auto; }
    .badge { display:inline-block; padding:5px 12px; border-radius:999px; background:rgba(212,175,55,0.14); border:1px solid rgba(212,175,55,0.4); color:#F3D98B; font-size:11.5px; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; margin-bottom:14px; }
    h1 { font-size:32px; font-weight:800; line-height:1.1; margin-bottom:8px; }
    .sub { color:#9CA3AF; font-size:15px; line-height:1.5; margin-bottom:24px; }
    .card { background:#13161C; border:1px solid rgba(255,255,255,0.1); border-radius:16px; padding:20px; margin-bottom:16px; }
    .card h2 { font-size:16px; font-weight:800; margin-bottom:12px; color:#F3D98B; }
    ul { list-style:none; display:flex; flex-direction:column; gap:9px; font-size:14.5px; color:#E5E7EB; }
    li::before { content:"✓ "; color:#22C55E; font-weight:800; }
    .price-box { display:flex; align-items:baseline; justify-content:space-between; gap:12px; flex-wrap:wrap; }
    .price { font-size:34px; font-weight:800; color:#F3F4F6; font-variant-numeric:tabular-nums; }
    .price small { display:block; font-size:12.5px; color:#9CA3AF; font-weight:500; }
    .ctas { display:flex; gap:12px; flex-wrap:wrap; margin-top:18px; }
    .btn { height:48px; padding:0 24px; border-radius:12px; font-size:14px; font-weight:800; display:inline-flex; align-items:center; justify-content:center; text-decoration:none; }
    .btn-gold { background:#D4AF37; color:#0B0D11; }
    .btn-wa { background:#1F9D55; color:#fff; }
    .btn-ghost { border:1px solid rgba(255,255,255,0.2); color:#F3F4F6; }
    .preview-img { width:100%; border-radius:12px; border:1px solid rgba(255,255,255,0.1); margin-top:10px; }
  </style>
</head>
<body>
  <main class="wrap">
    <span class="badge">Proposta personalizada</span>
    <h1>Novo site de ${esc(brand)}</h1>
    <p class="sub">${location ? `${esc(location)} · ` : ""}Prévia já pronta para testar no celular e computador, sem taxa de aplicativo.</p>

    <section class="card">
      <h2>O que está incluso</h2>
      <ul>
        <li>Design exclusivo com as cores e fotos reais do seu negócio</li>
        <li>Versão rápida e responsiva para celular (390px) e computador</li>
        <li>Botão direto para pedidos/agendamento sem burocracia</li>
        <li>Google configurado (SEO local + Schema + horário + endereço)</li>
        <li>Publicação com SSL (cadeado seguro) e suporte pós-entrega</li>
      </ul>
    </section>

    <section class="card">
      <div class="price-box">
        <div>
          <div style="font-size:12.5px;color:#9CA3AF;margin-bottom:4px;">Investimento único</div>
          <div class="price">${esc(valueBrl)}<small>Entrega em até 2 dias úteis após aprovação</small></div>
        </div>
      </div>
      <div class="ctas">
        ${waHref ? `<a class="btn btn-wa" href="${esc(waHref)}" target="_blank" rel="noopener noreferrer">Quero fechar no WhatsApp →</a>` : ""}
        ${previewUrl ? `<a class="btn btn-ghost" href="${esc(previewUrl)}" target="_blank" rel="noopener noreferrer">Testar prévia ao vivo ↗</a>` : ""}
      </div>
    </section>

    <section class="card">
      <h2>Prévia do seu site</h2>
      <img class="preview-img" src="${esc(cardSrc)}" alt="Prévia ${esc(brand)}" />
    </section>
  </main>
</body>
</html>`;
}

/**
 * Computes real dashboard sales KPIs directly from SQLite.
 */
export function getDashboardSalesSummary(db) {
  const leads = db.prepare(`SELECT id, stage, demo_status, negotiated_value_brl FROM leads`).all();
  let published = 0;
  let ready = 0;
  let closed = 0;
  let closedValueBrl = 0;
  let totalViews = 0;
  let leadsOpened = 0;

  for (const l of leads) {
    if (l.demo_status === "publicada") published += 1;
    if (["site_pronto", "pronto"].includes(String(l.stage || ""))) ready += 1;
    if (["fechado", "ganho", "won"].includes(String(l.stage || ""))) {
      closed += 1;
      closedValueBrl += Number(l.negotiated_value_brl || 0);
    }
    try {
      const st = getPreviewViewStats(db, l.id);
      if (st.totalViews > 0) {
        leadsOpened += 1;
        totalViews += st.totalViews;
      }
    } catch {}
  }

  return {
    ok: true,
    totalLeads: leads.length,
    ready,
    published,
    leadsOpened,
    totalViews,
    closed,
    closedValueBrl,
  };
}

import { detectLeadTemplateNiche } from "./template-registry.mjs";

/**
 * Ensures lightweight preview-tracking table exists without breaking legacy DBs.
 */
export function ensurePreviewViewsTable(db) {
  if (!db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS preview_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      user_agent TEXT DEFAULT '',
      referer TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_preview_views_lead_id ON preview_views(lead_id);
  `);
}

export function recordPreviewView(db, { leadId, slug, userAgent = "", referer = "" }) {
  if (!db || !leadId) return;
  ensurePreviewViewsTable(db);
  db.prepare(`
    INSERT INTO preview_views (lead_id, slug, opened_at, user_agent, referer)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    String(leadId),
    String(slug || leadId),
    new Date().toISOString(),
    String(userAgent || "").slice(0, 240),
    String(referer || "").slice(0, 240)
  );
}

export function getPreviewViewStats(db, leadId) {
  if (!db || !leadId) return { totalViews: 0, lastOpenedAt: null, recent: [] };
  ensurePreviewViewsTable(db);
  const countRow = db
    .prepare(`SELECT COUNT(*) AS total, MAX(opened_at) AS lastOpenedAt FROM preview_views WHERE lead_id = ?`)
    .get(String(leadId));
  const recent = db
    .prepare(`SELECT opened_at AS openedAt, user_agent AS userAgent FROM preview_views WHERE lead_id = ? ORDER BY id DESC LIMIT 5`)
    .all(String(leadId));
  return {
    totalViews: Number(countRow?.total || 0),
    lastOpenedAt: countRow?.lastOpenedAt || null,
    recent: Array.isArray(recent) ? recent : [],
  };
}

function cleanBrand(nome) {
  const raw = String(nome || "sua empresa").trim();
  const short = raw.split(/\s+-\s+/)[0].trim();
  return short.length >= 3 ? short : raw;
}

/**
 * Generates ready-to-send PT-BR sales messages (Initial, Follow-up D+2, Follow-up D+5)
 * tailored to the lead's niche, neighborhood/city, and real preview URL.
 */
export function buildSalesKit({ lead = {}, baseOrigin = "", db = null } = {}) {
  const leadId = String(lead?.id || "").trim();
  const brand = cleanBrand(lead?.nome);
  const bairro = String(lead?.bairro || "").trim();
  const cidade = String(lead?.cidade || "").trim();
  const location = [bairro, cidade].filter(Boolean).join(", ");
  const niche = detectLeadTemplateNiche(lead);

  const publicUrl =
    lead?.demo_url && /^https?:\/\//i.test(String(lead.demo_url))
      ? String(lead.demo_url).trim()
      : lead?.demo_url
        ? `${String(baseOrigin || "").replace(/\/$/, "")}${lead.demo_url}`
        : "";

  const slug = leadId.replace(/^demo-/, "");
  const trackedUrl =
    baseOrigin && slug
      ? `${String(baseOrigin).replace(/\/$/, "")}/p/${encodeURIComponent(slug)}`
      : publicUrl;

  const linkForMsg = trackedUrl || publicUrl || "(link da prévia ainda não publicado)";

  const pitchByNiche = {
    food: {
      hook: `vi a ${brand}${location ? ` em ${location}` : ""} e montei uma prévia de cardápio digital próprio pra vocês`,
      benefit: `o cliente vê as fotos, monta a comanda e já vai direto pro pedido — sem depender só de story ou pagar taxa alta de app`,
    },
    barber: {
      hook: `vi a ${brand}${location ? ` em ${location}` : ""} e montei uma prévia de site novo pra barbearia`,
      benefit: `o cliente vê os serviços, preços e já cai direto no agendamento/WhatsApp pelo celular`,
    },
    auto: {
      hook: `vi a ${brand}${location ? ` em ${location}` : ""} e montei uma prévia de site próprio pra oficina/estética`,
      benefit: `o cliente entende seus serviços rápido e já pede orçamento no WhatsApp em 1 toque`,
    },
    beauty: {
      hook: `vi a ${brand}${location ? ` em ${location}` : ""} e montei uma prévia de site novo com a identidade de vocês`,
      benefit: `o cliente conhece os procedimentos e já agenda fácil direto pelo WhatsApp`,
    },
  };

  const p = pitchByNiche[niche] || pitchByNiche.food;

  const initialMessage = [
    `Oi! Tudo bem? ${p.hook.charAt(0).toUpperCase() + p.hook.slice(1)}.`,
    `A ideia é facilitar pro cliente no celular: ${p.benefit}.`,
    `Dá uma olhada sem compromisso: ${linkForMsg}`,
  ].join("\n\n");

  const followUpD2 = [
    `Oi! Passando rapidinho pra saber se você conseguiu abrir a prévia da ${brand}: ${linkForMsg}`,
    `Se quiser ajustar alguma cor, foto ou texto, é só me falar que eu adapto na hora.`,
  ].join("\n\n");

  const followUpD5 = [
    `Oi! Vou encerrar o link de prévia da ${brand} em breve pra liberar o espaço por aqui.`,
    `Se ainda fizer sentido testar no seu WhatsApp/cardápio, me dá um alô que eu ativo tudo pra vocês: ${linkForMsg}`,
  ].join("\n\n");

  const stats = db && leadId ? getPreviewViewStats(db, leadId) : { totalViews: 0, lastOpenedAt: null, recent: [] };
  const ts = Date.now();

  return {
    ok: true,
    leadId,
    brand,
    niche,
    publicUrl,
    trackedUrl,
    whatsappCardUrl: leadId ? `/api/leads/${encodeURIComponent(leadId)}/whatsapp-card?v=${ts}` : "",
    stats,
    messages: {
      initial: initialMessage,
      followUpD2,
      followUpD5,
    },
  };
}

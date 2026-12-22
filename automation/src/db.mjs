import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Normalizes a Brazilian phone number or WhatsApp JID to E.164 digits without "+".
 */
export function normalizeBrPhone(raw) {
  const beforeAt = String(raw ?? "").split("@")[0];
  let digits = beforeAt.replace(/\D/g, "");
  if (!digits) return "";
  digits = digits.replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  return digits;
}

/**
 * Strictly validates Brazilian mobile WhatsApp format: 55 + 2-digit DDD + 9 + 8 digits (13 digits total).
 * Rejects landlines (e.g. 81 3xxx-xxxx / 81 2xxx-xxxx) and short numbers.
 */
export function isValidBrMobilePhone(raw) {
  const digits = normalizeBrPhone(raw);
  return /^55[1-9]{2}9\d{8}$/.test(digits);
}

/**
 * Generates candidate Brazilian phone keys (with and without the mobile 9th digit).
 */
export function phoneMatchKeys(raw) {
  const norm = normalizeBrPhone(raw);
  if (!norm) return [];
  const keys = new Set([norm]);
  if (norm.startsWith("55") && norm.length === 13) {
    keys.add(`${norm.slice(0, 4)}${norm.slice(5)}`);
  } else if (norm.startsWith("55") && norm.length === 12) {
    keys.add(`${norm.slice(0, 4)}9${norm.slice(4)}`);
  }
  return Array.from(keys);
}

export const VALID_NICHES = ["barbearia", "delivery", "landing"];

/**
 * Normalizes a niche string into 'barbearia', 'delivery' or 'landing'.
 */
export function normalizeNiche(raw, fallback = "barbearia") {
  const s = String(raw ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  if (!s) return fallback;
  if (/(delivery|pizzaria|pizzeria|pizza|hamburgueria|hamburguer|burger|burguer|alimentacao|restaurante)/.test(s)) {
    return "delivery";
  }
  if (/(barbearia|barber|barbeiro|barbershop|beleza)/.test(s)) {
    return "barbearia";
  }
  if (/(landing|servicos|prestador|eletricista|encanador|assistencia|oficina|limpeza|manutencao)/.test(s)) {
    return "landing";
  }
  return fallback;
}

const BARBERSHOP_INCLUDE_RE = /(barbearia|barber|barbeiro|barbershop)/i;
const BARBERSHOP_EXCLUDE_RE = /(burger|hamburguer|hamb[úu]rguer|burguer|espetinho|doceria|doce|sobremesa|nail|unha|sobrancelha|maquiagem|lanchonete|pizzaria|pizzeria|restaurante|acai|açaí)/i;

const DELIVERY_INCLUDE_RE = /(pizzaria|pizzeria|pizza|hamburgueria|hamburguer|hamb[úu]rguer|burger|burguer|smash)/i;
const DELIVERY_EXCLUDE_RE = /(barbearia|barber|barbeiro|nail|unha|sobrancelha|maquiagem|sal[ãa]o|cabeleireiro|doceria|confeitaria|a[çc]a[íi]|sorveteria|farm[áa]cia|cl[íi]nica|oficina|supermercado|padaria)/i;

const LANDING_INCLUDE_RE = /(eletricista|el[ée]trica|instala[çc][ãa]o el[ée]trica|encanador|hidr[áa]ulic[ao]|desentupidora|ca[çc]a vazamento|assist[êe]ncia t[ée]cnica|conserto|manuten[çc][ãa]o|reparo|refrigera[çc][ãa]o|ar[- ]condicionado|oficina|mec[âa]nic[ao]|auto center|funilaria|borracharia|limpeza|diarista|faxina|higieniza[çc][ãa]o|lavagem a seco|dedetiza[çc][ãa]o)/i;
const LANDING_EXCLUDE_RE = /(nail|unha|sobrancelha|maquiagem|sal[ãa]o|cabeleireiro|doceria|confeitaria|a[çc]a[íi]|sorveteria|farm[áa]cia|supermercado|padaria)/i;

/**
 * Strictly accepts only barbershops and rejects other local business niches.
 */
export function isBarbershopLead(item) {
  if (!item || typeof item !== "object") return false;
  if (item.niche === "delivery" || item.niche === "landing") return false;
  const text = [item.subnicho, item.nicho, item.primaryType, item.nome]
    .filter(Boolean)
    .join(" ");
  if (BARBERSHOP_EXCLUDE_RE.test(text)) return false;
  return BARBERSHOP_INCLUDE_RE.test(text);
}

/**
 * Strictly accepts only pizzerias and burger delivery shops, rejecting unrelated niches.
 */
export function isDeliveryLead(item) {
  if (!item || typeof item !== "object") return false;
  if (item.niche === "barbearia" || item.niche === "landing") return false;
  const text = [item.subnicho, item.nicho, item.primaryType, item.nome]
    .filter(Boolean)
    .join(" ");
  if (DELIVERY_EXCLUDE_RE.test(text)) return false;
  if (item.niche === "delivery") return true;
  return DELIVERY_INCLUDE_RE.test(text);
}

/**
 * Strictly accepts local service providers for the 'landing' niche,
 * ensuring barbershops and delivery leads are never classified as landing.
 */
export function isLandingLead(item) {
  if (!item || typeof item !== "object") return false;
  if (item.niche === "barbearia" || item.niche === "delivery") return false;
  const text = [item.subnicho, item.nicho, item.primaryType, item.nome]
    .filter(Boolean)
    .join(" ");
  if (BARBERSHOP_INCLUDE_RE.test(text) || DELIVERY_INCLUDE_RE.test(text)) return false;
  if (LANDING_EXCLUDE_RE.test(text)) return false;
  if (item.niche === "landing") return true;
  return LANDING_INCLUDE_RE.test(text);
}

/**
 * Detects canonical niche ('barbearia' | 'delivery' | 'landing') for a lead or candidate, or null if unsupported.
 */
export function detectLeadNiche(item) {
  if (!item || typeof item !== "object") return null;
  if (item.niche === "delivery") return isDeliveryLead(item) ? "delivery" : null;
  if (item.niche === "barbearia") return isBarbershopLead(item) ? "barbearia" : null;
  if (item.niche === "landing") return isLandingLead(item) ? "landing" : null;
  if (isDeliveryLead(item)) return "delivery";
  if (isBarbershopLead(item)) return "barbearia";
  if (isLandingLead(item)) return "landing";
  return null;
}

/**
 * Returns true if the lead belongs to any supported niche ('barbearia', 'delivery' or 'landing').
 */
export function isSupportedLead(item) {
  return isBarbershopLead(item) || isDeliveryLead(item) || isLandingLead(item);
}

function ensureColumn(db, table, columnName, columnDef) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnName} ${columnDef}`);
  }
}

/**
 * Opens and initializes the SQLite database schema for leads, messages, handoffs, and governance.
 */
export function initDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      place_id TEXT,
      nome TEXT NOT NULL,
      cidade TEXT,
      bairro TEXT,
      estado TEXT,
      endereco TEXT,
      nicho TEXT,
      subnicho TEXT,
      niche TEXT NOT NULL DEFAULT 'barbearia',
      whatsapp TEXT,
      whatsapp_digits TEXT,
      instagram TEXT,
      demo_url TEXT,
      dossie_path TEXT,
      stage TEXT NOT NULL DEFAULT 'qualificado',
      opt_out INTEGER NOT NULL DEFAULT 0,
      bot_paused INTEGER NOT NULL DEFAULT 0,
      outreach_count INTEGER NOT NULL DEFAULT 0,
      last_contact_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leads_whatsapp_digits ON leads (whatsapp_digits);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      body TEXT NOT NULL,
      provider_msg_id TEXT UNIQUE,
      created_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_lead_id ON messages (lead_id, id);

    CREATE TABLE IF NOT EXISTS handoffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente',
      created_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      whatsapp_digits TEXT UNIQUE,
      place_id TEXT,
      slug TEXT,
      nome TEXT,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL,
      category TEXT NOT NULL,
      lead_id TEXT,
      message TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (id DESC);

    CREATE TABLE IF NOT EXISTS prospecting_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL,
      niche TEXT NOT NULL DEFAULT 'barbearia',
      query TEXT,
      city TEXT,
      requested_limit INTEGER NOT NULL,
      found_count INTEGER NOT NULL DEFAULT 0,
      qualified_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicates INTEGER NOT NULL DEFAULT 0,
      skipped_blocklist INTEGER NOT NULL DEFAULT 0,
      skipped_unqualified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // Idempotent migrations for existing databases
  const leadColumns = [
    ["fonte_dados", "TEXT"],
    ["motivo_selecao", "TEXT"],
    ["business_status", "TEXT DEFAULT 'OPERATIONAL'"],
    ["rating", "REAL"],
    ["review_count", "INTEGER DEFAULT 0"],
    ["qualification_score", "INTEGER DEFAULT 0"],
    ["qualified", "INTEGER NOT NULL DEFAULT 1"],
    ["demo_status", "TEXT NOT NULL DEFAULT 'pendente'"],
    ["proposal_status", "TEXT NOT NULL DEFAULT 'rascunho'"],
    ["proposal_package", "TEXT NOT NULL DEFAULT 'site_profissional'"],
    ["proposal_text", "TEXT"],
    ["proposal_approved_at", "TEXT"],
    ["followup_count", "INTEGER NOT NULL DEFAULT 0"],
    ["negotiated_value_brl", "REAL"],
    ["estimated_cost_brl", "REAL NOT NULL DEFAULT 0"],
    ["closed_outcome", "TEXT"],
    ["closed_at", "TEXT"],
    ["notes", "TEXT"],
    ["is_simulated", "INTEGER NOT NULL DEFAULT 0"],
    ["last_outbound_at", "TEXT"],
    ["copy_generated_at", "TEXT"],
    ["photo_urls", "TEXT"],
    ["reviews_text", "TEXT"],
    ["brand_accent", "TEXT"],
    ["whatsapp_verified", "INTEGER NOT NULL DEFAULT 0"],
    ["whatsapp_jid", "TEXT"],
    ["whatsapp_is_business", "INTEGER NOT NULL DEFAULT 0"],
    ["whatsapp_profile_name", "TEXT"],
    ["whatsapp_audit_risk", "TEXT"],
    ["whatsapp_audit_notes", "TEXT"],
    ["niche", "TEXT NOT NULL DEFAULT 'barbearia'"],
    ["art_direction", "TEXT"],
    ["protected", "INTEGER NOT NULL DEFAULT 0"],
    ["archived", "INTEGER NOT NULL DEFAULT 0"],
    ["archived_at", "TEXT"],
    ["categoria", "TEXT"],
    ["subcategoria", "TEXT"],
    ["builder_key", "TEXT"],
    ["schema_json_ld", "TEXT"],
    ["upsell_maintenance", "TEXT"],
    ["logo_url", "TEXT"],
    ["order_url", "TEXT"],
    ["opportunity_score", "INTEGER NOT NULL DEFAULT 0"],
    ["opportunity_reasons", "TEXT"],
    ["delivered_at", "TEXT"],
    ["ready_for_sale", "INTEGER NOT NULL DEFAULT 0"],
  ];

  for (const [col, def] of leadColumns) {
    ensureColumn(db, "leads", col, def);
  }

  ensureColumn(db, "prospecting_runs", "niche", "TEXT NOT NULL DEFAULT 'barbearia'");
  db.exec(`
    UPDATE leads SET niche = 'barbearia' WHERE niche IS NULL OR niche = '';
    UPDATE prospecting_runs SET niche = 'barbearia' WHERE niche IS NULL OR niche = '';
  `);

  ensureColumn(db, "messages", "author", "TEXT");
  ensureColumn(db, "messages", "simulated", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "handoffs", "resolved_at", "TEXT");

  // 3-layer Barbearia V3 content persistence (Layer 1: sources, Layer 2: editable/approved + history)
  db.exec(`
    CREATE TABLE IF NOT EXISTS lead_site_sources (
      lead_id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'collected',
      fetched_at TEXT NOT NULL,
      PRIMARY KEY (lead_id, source_key),
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lead_site_content (
      lead_id TEXT PRIMARY KEY,
      content_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'admin',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lead_site_content_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      content_json TEXT NOT NULL,
      summary TEXT,
      updated_by TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lead_site_history_lead ON lead_site_content_history (lead_id, revision DESC);
  `);

  // Default automation settings
  const now = new Date().toISOString();
  const defaults = [
    ["global_paused", "false"],
    ["paused_reason", ""],
    ["consecutive_errors", "0"],
    ["last_error_message", ""],
    ["operation_mode", "modo_seguro"],
    ["auto_prospect_enabled", "false"],
    ["auto_prospect_daily_limit", "6"],
    ["auto_prospect_sub_index", "0"],
    ["last_auto_prospect_day", ""],
    ["next_allowed_outbound_at", ""],
    ["last_pipeline_tick_at", ""],
    ["last_pipeline_summary", ""],
  ];
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO automation_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  for (const [k, v] of defaults) {
    insertSetting.run(k, v, now);
  }

  return db;
}

export function getSetting(db, key, fallback = "") {
  const row = db
    .prepare("SELECT value FROM automation_settings WHERE key = ?")
    .get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, key, value) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO automation_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, String(value ?? ""), now);
  return String(value ?? "");
}

export function getAutomationSettings(db) {
  const rows = db.prepare("SELECT key, value, updated_at FROM automation_settings").all();
  const map = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    globalPaused: map.global_paused === "true",
    pausedReason: map.paused_reason || "",
    consecutiveErrors: Number.parseInt(map.consecutive_errors || "0", 10) || 0,
    lastErrorMessage: map.last_error_message || "",
    operationMode: map.operation_mode === "piloto_automatico" ? "piloto_automatico" : "modo_seguro",
    autoProspectEnabled: map.auto_prospect_enabled === "true",
    autoProspectDailyLimit: Math.min(15, Math.max(1, Number.parseInt(map.auto_prospect_daily_limit || "6", 10) || 6)),
    autoProspectSubIndex: Number.parseInt(map.auto_prospect_sub_index || "0", 10) || 0,
    lastAutoProspectDay: map.last_auto_prospect_day || "",
    nextAllowedOutboundAt: map.next_allowed_outbound_at || "",
    lastPipelineTickAt: map.last_pipeline_tick_at || "",
    lastPipelineSummary: map.last_pipeline_summary || "",
  };
}

export function addAuditLog(db, { level = "info", category = "system", lead_id = null, message, details = null }) {
  const now = new Date().toISOString();
  const detailsStr =
    details === null || details === undefined
      ? null
      : typeof details === "string"
        ? details
        : JSON.stringify(details);
  const info = db
    .prepare(
      `INSERT INTO audit_logs (level, category, lead_id, message, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(level, category, lead_id, String(message || ""), detailsStr, now);
  return db.prepare("SELECT * FROM audit_logs WHERE id = ?").get(Number(info.lastInsertRowid));
}

export function listAuditLogs(db, limit = 80) {
  return db
    .prepare(
      `SELECT a.*, l.nome AS lead_nome
         FROM audit_logs a
         LEFT JOIN leads l ON l.id = a.lead_id
        ORDER BY a.id DESC
        LIMIT ?`
    )
    .all(limit);
}

export function recordSystemError(db, { category = "system", lead_id = null, message, details = null, maxErrors = 3 }) {
  addAuditLog(db, { level: "error", category, lead_id, message, details });
  const prev = Number.parseInt(getSetting(db, "consecutive_errors", "0"), 10) || 0;
  const next = prev + 1;
  setSetting(db, "consecutive_errors", String(next));
  setSetting(db, "last_error_message", String(message || "Erro desconhecido"));

  let tripped = false;
  if (next >= maxErrors) {
    setSetting(db, "global_paused", "true");
    setSetting(
      db,
      "paused_reason",
      `Circuit breaker acionado automaticamente após ${next} falhas seguidas: ${message}`
    );
    addAuditLog(db, {
      level: "warn",
      category: "circuit_breaker",
      lead_id,
      message: `Automação pausada automaticamente após ${next} erros consecutivos.`,
      details: { lastError: message },
    });
    tripped = true;
  }
  return { consecutiveErrors: next, tripped };
}

export function resetConsecutiveErrors(db) {
  setSetting(db, "consecutive_errors", "0");
  setSetting(db, "last_error_message", "");
}

export function addToBlocklist(db, { whatsapp_digits = null, place_id = null, slug = null, nome = null, reason = "opt_out" }) {
  const norm = whatsapp_digits ? normalizeBrPhone(whatsapp_digits) : null;
  const now = new Date().toISOString();

  if (norm) {
    const existing = db
      .prepare("SELECT * FROM blocklist WHERE whatsapp_digits = ? LIMIT 1")
      .get(norm);
    if (existing) return existing;
  } else if (place_id) {
    const existing = db
      .prepare("SELECT * FROM blocklist WHERE place_id = ? LIMIT 1")
      .get(place_id);
    if (existing) return existing;
  } else if (slug) {
    const existing = db
      .prepare("SELECT * FROM blocklist WHERE slug = ? LIMIT 1")
      .get(slug);
    if (existing) return existing;
  }

  const info = db
    .prepare(
      `INSERT INTO blocklist (whatsapp_digits, place_id, slug, nome, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(norm || null, place_id || null, slug || null, nome || null, reason, now);
  return db.prepare("SELECT * FROM blocklist WHERE id = ?").get(Number(info.lastInsertRowid));
}

export function isBlocklisted(db, { phone = null, place_id = null, slug = null }) {
  const keys = phone ? phoneMatchKeys(phone) : [];
  if (keys.length > 0) {
    const placeholders = keys.map(() => "?").join(", ");
    const hit = db
      .prepare(`SELECT * FROM blocklist WHERE whatsapp_digits IN (${placeholders}) LIMIT 1`)
      .get(...keys);
    if (hit) return hit;
  }
  if (place_id) {
    const hit = db.prepare("SELECT * FROM blocklist WHERE place_id = ? LIMIT 1").get(place_id);
    if (hit) return hit;
  }
  if (slug) {
    const hit = db.prepare("SELECT * FROM blocklist WHERE slug = ? LIMIT 1").get(slug);
    if (hit) return hit;
  }
  return null;
}

export function listBlocklist(db) {
  return db.prepare("SELECT * FROM blocklist ORDER BY id DESC").all();
}

export function removeFromBlocklist(db, id) {
  return db.prepare("DELETE FROM blocklist WHERE id = ?").run(id);
}

export function recordProspectingRun(db, run) {
  const now = new Date().toISOString();
  const niche = normalizeNiche(run.niche, "barbearia");
  const info = db
    .prepare(
      `INSERT INTO prospecting_runs (
        mode, niche, query, city, requested_limit, found_count, qualified_count,
        skipped_duplicates, skipped_blocklist, skipped_unqualified, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      run.mode || "simulacao",
      niche,
      run.query ?? null,
      run.city ?? null,
      Number(run.requested_limit ?? 0),
      Number(run.found_count ?? 0),
      Number(run.qualified_count ?? 0),
      Number(run.skipped_duplicates ?? 0),
      Number(run.skipped_blocklist ?? 0),
      Number(run.skipped_unqualified ?? 0),
      now
    );
  return db.prepare("SELECT * FROM prospecting_runs WHERE id = ?").get(Number(info.lastInsertRowid));
}

export function listProspectingRuns(db, limit = 25, { niche = "" } = {}) {
  const filterNiche = niche && niche !== "todos" ? normalizeNiche(niche, "") : "";
  if (filterNiche) {
    return db
      .prepare("SELECT * FROM prospecting_runs WHERE niche = ? ORDER BY id DESC LIMIT ?")
      .all(filterNiche, limit);
  }
  return db
    .prepare("SELECT * FROM prospecting_runs ORDER BY id DESC LIMIT ?")
    .all(limit);
}

export function countProspectedToday(db, timeZone = "America/Sao_Paulo", niche = "") {
  const dayFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayStr = dayFmt.format(new Date());
  const filterNiche = niche && niche !== "todos" ? normalizeNiche(niche, "") : "";
  const rows = filterNiche
    ? db.prepare("SELECT qualified_count, created_at FROM prospecting_runs WHERE niche = ?").all(filterNiche)
    : db.prepare("SELECT qualified_count, created_at FROM prospecting_runs").all();

  let count = 0;
  for (const row of rows) {
    if (!row.created_at) continue;
    const runDay = dayFmt.format(new Date(row.created_at));
    if (runDay === todayStr) count += Number(row.qualified_count || 0);
  }
  return count;
}

export function listLeads(db, { niche = "", includeArchived = true, onlyArchived = false } = {}) {
  const filterNiche = niche && niche !== "todos" ? normalizeNiche(niche, "") : "";
  const conds = [];
  const args = [];
  if (filterNiche) {
    conds.push("l.niche = ?");
    args.push(filterNiche);
  }
  if (onlyArchived) {
    conds.push("COALESCE(l.archived, 0) = 1");
  } else if (!includeArchived) {
    conds.push("COALESCE(l.archived, 0) = 0");
  }
  const whereClause = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const sql = `SELECT l.*,
              (SELECT COUNT(*) FROM messages m WHERE m.lead_id = l.id) AS message_count,
              (SELECT COUNT(*) FROM messages m WHERE m.lead_id = l.id AND m.direction = 'in') AS inbound_count
         FROM leads l
         ${whereClause}
        ORDER BY
          CASE l.stage
            WHEN 'handoff_fechamento' THEN 1
            WHEN 'em_negociacao' THEN 2
            WHEN 'aguardando_resposta' THEN 3
            WHEN 'site_pronto' THEN 4
            WHEN 'qualificado' THEN 5
            WHEN 'venda_concluida' THEN 6
            ELSE 7
          END,
          l.updated_at DESC`;
  return args.length > 0 ? db.prepare(sql).all(...args) : db.prepare(sql).all();
}

export function getLeadById(db, id) {
  return db.prepare("SELECT * FROM leads WHERE id = ?").get(id) ?? null;
}

export function findLeadByPhone(db, phone) {
  const keys = phoneMatchKeys(phone);
  if (keys.length === 0) return null;
  const placeholders = keys.map(() => "?").join(", ");
  return (
    db
      .prepare(`SELECT * FROM leads WHERE whatsapp_digits IN (${placeholders}) LIMIT 1`)
      .get(...keys) ?? null
  );
}

export function findLeadByPlaceId(db, placeId) {
  if (!placeId) return null;
  return db.prepare("SELECT * FROM leads WHERE place_id = ? LIMIT 1").get(placeId) ?? null;
}

export function upsertLead(db, lead) {
  const now = new Date().toISOString();
  const existing = getLeadById(db, lead.id);
  const digits = normalizeBrPhone(lead.whatsapp_digits ?? lead.whatsapp);
  const resolvedNiche = lead.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";

  if (!existing) {
    db.prepare(
      `INSERT INTO leads (
        id, place_id, nome, cidade, bairro, estado, endereco,
        nicho, subnicho, niche, whatsapp, whatsapp_digits, instagram,
        demo_url, dossie_path, stage, opt_out, bot_paused,
        outreach_count, last_contact_at, created_at, updated_at,
        fonte_dados, motivo_selecao, business_status, rating, review_count,
        qualification_score, qualified, demo_status, proposal_status,
        proposal_package, proposal_text, proposal_approved_at,
        followup_count, negotiated_value_brl, estimated_cost_brl,
        closed_outcome, closed_at, notes, is_simulated, last_outbound_at,
        photo_urls, reviews_text, brand_accent,
        whatsapp_verified, whatsapp_jid, whatsapp_is_business,
        whatsapp_profile_name, whatsapp_audit_risk, whatsapp_audit_notes
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?
      )`
    ).run(
      lead.id,
      lead.place_id ?? null,
      lead.nome,
      lead.cidade ?? null,
      lead.bairro ?? null,
      lead.estado ?? null,
      lead.endereco ?? null,
      lead.nicho ?? (resolvedNiche === "delivery" ? "Alimentacao" : resolvedNiche === "landing" ? "Servicos" : "Beleza"),
      lead.subnicho ?? (resolvedNiche === "delivery" ? "Pizzaria / Hamburgueria" : resolvedNiche === "landing" ? "Prestador de Servicos" : "Barbearia"),
      resolvedNiche,
      lead.whatsapp ?? null,
      digits || null,
      lead.instagram ?? null,
      lead.demo_url ?? null,
      lead.dossie_path ?? null,
      lead.stage ?? "qualificado",
      lead.opt_out ? 1 : 0,
      lead.bot_paused ? 1 : 0,
      lead.outreach_count ?? 0,
      lead.last_contact_at ?? null,
      now,
      now,
      lead.fonte_dados ?? null,
      lead.motivo_selecao ?? null,
      lead.business_status ?? "OPERATIONAL",
      lead.rating ?? null,
      lead.review_count ?? 0,
      lead.qualification_score ?? 0,
      lead.qualified !== undefined ? (lead.qualified ? 1 : 0) : 1,
      lead.demo_status ?? "pendente",
      lead.proposal_status ?? "rascunho",
      lead.proposal_package ?? "site_profissional",
      lead.proposal_text ?? null,
      lead.proposal_approved_at ?? null,
      lead.followup_count ?? 0,
      lead.negotiated_value_brl ?? null,
      lead.estimated_cost_brl ?? 0,
      lead.closed_outcome ?? null,
      lead.closed_at ?? null,
      lead.notes ?? null,
      lead.is_simulated ? 1 : 0,
      lead.last_outbound_at ?? null,
      lead.photo_urls ?? null,
      lead.reviews_text ?? null,
      lead.brand_accent ?? null,
      lead.whatsapp_verified ? 1 : 0,
      lead.whatsapp_jid ?? null,
      lead.whatsapp_is_business ? 1 : 0,
      lead.whatsapp_profile_name ?? null,
      lead.whatsapp_audit_risk ?? null,
      lead.whatsapp_audit_notes ?? null
    );
    return { created: true, lead: getLeadById(db, lead.id) };
  }

  db.prepare(
    `UPDATE leads
        SET place_id = COALESCE(?, place_id),
            nome = ?,
            cidade = COALESCE(?, cidade),
            bairro = COALESCE(?, bairro),
            estado = COALESCE(?, estado),
            endereco = COALESCE(?, endereco),
            nicho = COALESCE(?, nicho),
            subnicho = COALESCE(?, subnicho),
            niche = COALESCE(?, niche),
            whatsapp = COALESCE(?, whatsapp),
            whatsapp_digits = COALESCE(?, whatsapp_digits),
            instagram = COALESCE(?, instagram),
            demo_url = CASE
              WHEN demo_url LIKE 'https://%' AND ( ? IS NULL OR ? NOT LIKE 'https://%' ) THEN demo_url
              ELSE COALESCE(?, demo_url)
            END,
            dossie_path = COALESCE(?, dossie_path),
            fonte_dados = COALESCE(?, fonte_dados),
            motivo_selecao = COALESCE(?, motivo_selecao),
            business_status = COALESCE(?, business_status),
            rating = COALESCE(?, rating),
            review_count = COALESCE(?, review_count),
            qualification_score = CASE WHEN ? > 0 THEN ? ELSE qualification_score END,
            demo_status = CASE
              WHEN demo_status = 'publicada' AND ( ? IS NULL OR ? != 'publicada' ) THEN 'publicada'
              WHEN ? IS NOT NULL THEN ?
              ELSE demo_status
            END,
            proposal_text = COALESCE(NULLIF(proposal_text, ''), ?),
            photo_urls = COALESCE(?, photo_urls),
            reviews_text = COALESCE(?, reviews_text),
            brand_accent = COALESCE(?, brand_accent),
            updated_at = ?
      WHERE id = ?`
  ).run(
    lead.place_id ?? null,
    lead.nome,
    lead.cidade ?? null,
    lead.bairro ?? null,
    lead.estado ?? null,
    lead.endereco ?? null,
    lead.nicho ?? null,
    lead.subnicho ?? null,
    lead.niche ? normalizeNiche(lead.niche, "barbearia") : null,
    lead.whatsapp ?? null,
    digits || null,
    lead.instagram ?? null,
    lead.demo_url ?? null,
    lead.demo_url ?? null,
    lead.demo_url ?? null,
    lead.dossie_path ?? null,
    lead.fonte_dados ?? null,
    lead.motivo_selecao ?? null,
    lead.business_status ?? null,
    lead.rating ?? null,
    lead.review_count ?? null,
    lead.qualification_score ?? 0,
    lead.qualification_score ?? 0,
    lead.demo_status ?? null,
    lead.demo_status ?? null,
    lead.demo_status ?? null,
    lead.demo_status ?? null,
    lead.proposal_text ?? null,
    lead.photo_urls ?? null,
    lead.reviews_text ?? null,
    lead.brand_accent ?? null,
    now,
    lead.id
  );
  return { created: false, lead: getLeadById(db, lead.id) };
}

export function updateLeadState(db, id, patch) {
  const existing = getLeadById(db, id);
  if (!existing) return null;
  const now = new Date().toISOString();

  const next = {
    stage: patch.stage ?? existing.stage,
    niche: patch.niche !== undefined ? normalizeNiche(patch.niche, existing.niche || "barbearia") : (existing.niche || "barbearia"),
    opt_out: patch.opt_out !== undefined ? (patch.opt_out ? 1 : 0) : existing.opt_out,
    bot_paused: patch.bot_paused !== undefined ? (patch.bot_paused ? 1 : 0) : existing.bot_paused,
    outreach_count: patch.outreach_count ?? existing.outreach_count,
    last_contact_at: patch.last_contact_at !== undefined ? patch.last_contact_at : existing.last_contact_at,
    last_outbound_at: patch.last_outbound_at !== undefined ? patch.last_outbound_at : existing.last_outbound_at,
    demo_url: patch.demo_url !== undefined ? patch.demo_url : existing.demo_url,
    demo_status: patch.demo_status ?? existing.demo_status,
    proposal_status: patch.proposal_status ?? existing.proposal_status,
    proposal_package: patch.proposal_package ?? existing.proposal_package,
    proposal_text: patch.proposal_text !== undefined ? patch.proposal_text : existing.proposal_text,
    proposal_approved_at:
      patch.proposal_approved_at !== undefined ? patch.proposal_approved_at : existing.proposal_approved_at,
    followup_count: patch.followup_count ?? existing.followup_count,
    negotiated_value_brl:
      patch.negotiated_value_brl !== undefined ? patch.negotiated_value_brl : existing.negotiated_value_brl,
    estimated_cost_brl:
      patch.estimated_cost_brl !== undefined ? patch.estimated_cost_brl : existing.estimated_cost_brl,
    closed_outcome: patch.closed_outcome !== undefined ? patch.closed_outcome : existing.closed_outcome,
    closed_at: patch.closed_at !== undefined ? patch.closed_at : existing.closed_at,
    notes: patch.notes !== undefined ? patch.notes : existing.notes,
    qualified: patch.qualified !== undefined ? (patch.qualified ? 1 : 0) : existing.qualified,
    qualification_score: patch.qualification_score ?? existing.qualification_score,
    copy_generated_at:
      patch.copy_generated_at !== undefined ? patch.copy_generated_at : existing.copy_generated_at,
    photo_urls: patch.photo_urls !== undefined ? patch.photo_urls : existing.photo_urls,
    reviews_text: patch.reviews_text !== undefined ? patch.reviews_text : existing.reviews_text,
    brand_accent: patch.brand_accent !== undefined ? patch.brand_accent : existing.brand_accent,
    art_direction: patch.art_direction !== undefined ? patch.art_direction : existing.art_direction,
    whatsapp_verified:
      patch.whatsapp_verified !== undefined ? (patch.whatsapp_verified ? 1 : 0) : existing.whatsapp_verified,
    whatsapp_jid: patch.whatsapp_jid !== undefined ? patch.whatsapp_jid : existing.whatsapp_jid,
    whatsapp_is_business:
      patch.whatsapp_is_business !== undefined
        ? (patch.whatsapp_is_business ? 1 : 0)
        : existing.whatsapp_is_business,
    whatsapp_profile_name:
      patch.whatsapp_profile_name !== undefined ? patch.whatsapp_profile_name : existing.whatsapp_profile_name,
    whatsapp_audit_risk:
      patch.whatsapp_audit_risk !== undefined ? patch.whatsapp_audit_risk : existing.whatsapp_audit_risk,
    whatsapp_audit_notes:
      patch.whatsapp_audit_notes !== undefined ? patch.whatsapp_audit_notes : existing.whatsapp_audit_notes,
    instagram: patch.instagram !== undefined ? patch.instagram : existing.instagram,
    protected: patch.protected !== undefined ? (patch.protected ? 1 : 0) : (existing.protected ? 1 : 0),
    archived: patch.archived !== undefined ? (patch.archived ? 1 : 0) : (existing.archived ? 1 : 0),
    archived_at: patch.archived_at !== undefined ? patch.archived_at : existing.archived_at,
    categoria: patch.categoria !== undefined ? patch.categoria : existing.categoria,
    subcategoria: patch.subcategoria !== undefined ? patch.subcategoria : existing.subcategoria,
    builder_key: patch.builder_key !== undefined ? patch.builder_key : existing.builder_key,
    schema_json_ld: patch.schema_json_ld !== undefined ? patch.schema_json_ld : existing.schema_json_ld,
    logo_url: patch.logo_url !== undefined ? patch.logo_url : existing.logo_url,
    order_url: patch.order_url !== undefined ? patch.order_url : existing.order_url,
    opportunity_score:
      patch.opportunity_score !== undefined ? Number(patch.opportunity_score) || 0 : Number(existing.opportunity_score || 0),
    opportunity_reasons:
      patch.opportunity_reasons !== undefined ? patch.opportunity_reasons : existing.opportunity_reasons,
    delivered_at: patch.delivered_at !== undefined ? patch.delivered_at : existing.delivered_at,
    ready_for_sale:
      patch.ready_for_sale !== undefined ? (patch.ready_for_sale ? 1 : 0) : (existing.ready_for_sale ? 1 : 0),
  };

  db.prepare(
    `UPDATE leads
        SET stage = ?,
            niche = ?,
            opt_out = ?,
            bot_paused = ?,
            outreach_count = ?,
            last_contact_at = ?,
            last_outbound_at = ?,
            demo_url = ?,
            demo_status = ?,
            proposal_status = ?,
            proposal_package = ?,
            proposal_text = ?,
            proposal_approved_at = ?,
            followup_count = ?,
            negotiated_value_brl = ?,
            estimated_cost_brl = ?,
            closed_outcome = ?,
            closed_at = ?,
            notes = ?,
            qualified = ?,
            qualification_score = ?,
            copy_generated_at = ?,
            photo_urls = ?,
            reviews_text = ?,
            brand_accent = ?,
            art_direction = ?,
            whatsapp_verified = ?,
            whatsapp_jid = ?,
            whatsapp_is_business = ?,
            whatsapp_profile_name = ?,
            whatsapp_audit_risk = ?,
            whatsapp_audit_notes = ?,
            instagram = ?,
            protected = ?,
            archived = ?,
            archived_at = ?,
            categoria = ?,
            subcategoria = ?,
            builder_key = ?,
            schema_json_ld = ?,
            logo_url = ?,
            order_url = ?,
            opportunity_score = ?,
            opportunity_reasons = ?,
            delivered_at = ?,
            ready_for_sale = ?,
            updated_at = ?
      WHERE id = ?`
  ).run(
    next.stage,
    next.niche,
    next.opt_out,
    next.bot_paused,
    next.outreach_count,
    next.last_contact_at,
    next.last_outbound_at,
    next.demo_url,
    next.demo_status,
    next.proposal_status,
    next.proposal_package,
    next.proposal_text,
    next.proposal_approved_at,
    next.followup_count,
    next.negotiated_value_brl,
    next.estimated_cost_brl,
    next.closed_outcome,
    next.closed_at,
    next.notes,
    next.qualified,
    next.qualification_score,
    next.copy_generated_at,
    next.photo_urls,
    next.reviews_text,
    next.brand_accent,
    next.art_direction,
    next.whatsapp_verified,
    next.whatsapp_jid,
    next.whatsapp_is_business,
    next.whatsapp_profile_name,
    next.whatsapp_audit_risk,
    next.whatsapp_audit_notes,
    next.instagram,
    next.protected,
    next.archived,
    next.archived_at,
    next.categoria,
    next.subcategoria,
    next.builder_key,
    next.schema_json_ld,
    next.logo_url,
    next.order_url,
    next.opportunity_score,
    next.opportunity_reasons,
    next.delivered_at,
    next.ready_for_sale,
    now,
    id
  );

  return getLeadById(db, id);
}

export function addMessage(db, { lead_id, direction, body, provider_msg_id = null, author = null, simulated = 0 }) {
  if (provider_msg_id) {
    const dup = db
      .prepare("SELECT id FROM messages WHERE provider_msg_id = ? LIMIT 1")
      .get(provider_msg_id);
    if (dup) {
      return { inserted: false, id: dup.id };
    }
  }
  const now = new Date().toISOString();
  const simFlag = simulated ? 1 : 0;
  const info = db
    .prepare(
      `INSERT INTO messages (lead_id, direction, body, provider_msg_id, author, simulated, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(lead_id, direction, body, provider_msg_id, author, simFlag, now);
  return { inserted: true, id: Number(info.lastInsertRowid) };
}

export function getMessages(db, leadId, limit = 50) {
  return db
    .prepare(
      `SELECT id, lead_id, direction, body, provider_msg_id, author, simulated, created_at
         FROM messages
        WHERE lead_id = ?
        ORDER BY id ASC
        LIMIT ?`
    )
    .all(leadId, limit);
}

export function resetSimulatedOutreachForLead(db, leadId) {
  const lead = getLeadById(db, leadId);
  if (!lead) return { ok: false, error: "lead_not_found" };

  const delInfo = db
    .prepare(
      `DELETE FROM messages
        WHERE lead_id = ?
          AND (simulated = 1 OR provider_msg_id LIKE 'guarded-sim-%' OR provider_msg_id LIKE 'mock-%')`
    )
    .run(leadId);

  const remainingOut = db
    .prepare("SELECT COUNT(*) AS c FROM messages WHERE lead_id = ? AND direction = 'out'")
    .get(leadId)?.c || 0;

  let updatedLead = lead;
  if (remainingOut === 0) {
    updatedLead = updateLeadState(db, leadId, {
      stage: lead.demo_url ? "site_pronto" : "qualificado",
      outreach_count: 0,
      followup_count: 0,
      last_contact_at: null,
      last_outbound_at: null,
      bot_paused: 0,
    });
  }

  return {
    ok: true,
    removedCount: Number(delInfo.changes || 0),
    remainingOutbound: remainingOut,
    lead: updatedLead,
  };
}

export function createHandoff(db, { lead_id, reason, summary }) {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO handoffs (lead_id, reason, summary, status, created_at)
       VALUES (?, ?, ?, 'pendente', ?)`
    )
    .run(lead_id, reason, summary, now);
  return db.prepare("SELECT * FROM handoffs WHERE id = ?").get(Number(info.lastInsertRowid));
}

export function resolveHandoff(db, leadId, status = "resolvido") {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE handoffs
        SET status = ?, resolved_at = ?
      WHERE lead_id = ? AND status = 'pendente'`
  ).run(status, now, leadId);
}

export function listHandoffs(db, { niche = "" } = {}) {
  const filterNiche = niche && niche !== "todos" ? normalizeNiche(niche, "") : "";
  if (filterNiche) {
    return db
      .prepare(
        `SELECT h.*, l.nome AS lead_nome, l.niche AS lead_niche, l.whatsapp, l.whatsapp_digits, l.demo_url, l.cidade, l.bairro, l.stage
           FROM handoffs h
           JOIN leads l ON l.id = h.lead_id
          WHERE l.niche = ?
          ORDER BY h.id DESC`
      )
      .all(filterNiche);
  }
  return db
    .prepare(
      `SELECT h.*, l.nome AS lead_nome, l.niche AS lead_niche, l.whatsapp, l.whatsapp_digits, l.demo_url, l.cidade, l.bairro, l.stage
         FROM handoffs h
         JOIN leads l ON l.id = h.lead_id
        ORDER BY h.id DESC`
    )
    .all();
}

/**
 * Counts distinct leads that received an initial outbound contact on the current São Paulo day.
 */
export function countOutreachToday(db, timeZone = "America/Sao_Paulo") {
  const dayFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayStr = dayFmt.format(new Date());
  const rows = db
    .prepare(
      `SELECT l.id, MIN(m.created_at) AS first_out_at
         FROM leads l
         JOIN messages m ON m.lead_id = l.id AND m.direction = 'out'
        GROUP BY l.id`
    )
    .all();

  let count = 0;
  for (const row of rows) {
    if (!row.first_out_at) continue;
    const msgDay = dayFmt.format(new Date(row.first_out_at));
    if (msgDay === todayStr) count += 1;
  }
  return count;
}

/**
 * Computes full funnel KPIs and estimated financial results for the control panel.
 */
export function getDashboardMetrics(db, playbook = {}, { niche = "" } = {}) {
  const filterNiche = niche && niche !== "todos" ? normalizeNiche(niche, "") : "";
  const leads = filterNiche
    ? db.prepare("SELECT * FROM leads WHERE niche = ?").all(filterNiche)
    : db.prepare("SELECT * FROM leads").all();
  const runsSummary = filterNiche
    ? db
        .prepare(
          `SELECT COALESCE(SUM(found_count), 0) AS found_total,
                  COALESCE(SUM(qualified_count), 0) AS qualified_total
             FROM prospecting_runs
            WHERE niche = ?`
        )
        .get(filterNiche)
    : db
        .prepare(
          `SELECT COALESCE(SUM(found_count), 0) AS found_total,
                  COALESCE(SUM(qualified_count), 0) AS qualified_total
             FROM prospecting_runs`
        )
        .get();
  const blocklistCount = db.prepare("SELECT COUNT(*) AS c FROM blocklist").get()?.c ?? 0;

  const inboundLeads = new Set(
    db.prepare("SELECT DISTINCT lead_id FROM messages WHERE direction = 'in'").all().map((r) => r.lead_id)
  );
  const outboundLeads = new Set(
    db.prepare("SELECT DISTINCT lead_id FROM messages WHERE direction = 'out'").all().map((r) => r.lead_id)
  );

  let qualificadas = 0;
  let demosCriadas = 0;
  let demosPublicadas = 0;
  let contatosRealizados = 0;
  let respostasRecebidas = 0;
  let negociacoesAndamento = 0;
  let vendasConcluidas = 0;
  let aguardandoAprovacao = 0;
  let receitaFechada = 0;
  let custoTotal = 0;

  for (const l of leads) {
    if (l.qualified) qualificadas += 1;
    if (l.demo_status === "criada" || l.demo_status === "publicada" || l.stage === "site_pronto" || l.demo_url) {
      demosCriadas += 1;
    }
    if (l.demo_status === "publicada" || (l.demo_url && String(l.demo_url).startsWith("http"))) {
      demosPublicadas += 1;
    }
    if (l.outreach_count > 0 || outboundLeads.has(l.id)) {
      contatosRealizados += 1;
    }
    if (inboundLeads.has(l.id)) {
      respostasRecebidas += 1;
    }
    if (l.stage === "em_negociacao" || l.stage === "handoff_fechamento") {
      negociacoesAndamento += 1;
    }
    if (l.closed_outcome === "venda_concluida" || l.stage === "venda_concluida") {
      vendasConcluidas += 1;
      const val = Number(l.negotiated_value_brl ?? playbook?.oferta?.preco_site_brl ?? 297);
      if (Number.isFinite(val)) receitaFechada += val;
    }
    if (l.proposal_status === "pendente_aprovacao" || l.proposal_status === "rascunho") {
      if (!l.opt_out && l.stage !== "encerrado_sem_acordo" && l.stage !== "venda_concluida") {
        aguardandoAprovacao += 1;
      }
    }
    custoTotal += Number(l.estimated_cost_brl || 0);
  }

  const encontradas = Math.max(leads.length, Number(runsSummary?.found_total || 0));
  const taxaResposta =
    contatosRealizados > 0 ? Math.round((respostasRecebidas / contatosRealizados) * 100) : 0;
  const taxaConversao =
    contatosRealizados > 0 ? Math.round((vendasConcluidas / contatosRealizados) * 100) : 0;
  const ticketMedio = vendasConcluidas > 0 ? receitaFechada / vendasConcluidas : 0;

  return {
    empresas_encontradas: encontradas,
    empresas_qualificadas: qualificadas,
    demos_criadas: demosCriadas,
    demos_publicadas: demosPublicadas,
    contatos_realizados: contatosRealizados,
    respostas_recebidas: respostasRecebidas,
    negociacoes_andamento: negociacoesAndamento,
    vendas_concluidas: vendasConcluidas,
    aguardando_aprovacao_proposta: aguardandoAprovacao,
    opt_outs_e_bloqueios: blocklistCount,
    custo_estimado_total_brl: Number(custoTotal.toFixed(2)),
    receita_fechada_brl: Number(receitaFechada.toFixed(2)),
    lucro_estimado_brl: Number((receitaFechada - custoTotal).toFixed(2)),
    ticket_medio_brl: Number(ticketMedio.toFixed(2)),
    taxa_resposta_percent: taxaResposta,
    taxa_conversao_percent: taxaConversao,
  };
}

/**
 * Imports/updates verified leads (barbearia + delivery) from prospects/leads.json while keeping local negotiation progress.
 */
export function syncLeadsFromJson(db, leadsJsonPath, workspaceRoot, { playbook = null, buildProposalFn = null } = {}) {
  if (!fs.existsSync(leadsJsonPath)) {
    return { total: 0, inserted: 0, updated: 0, skipped_unsupported: 0, skipped_non_barbershop: 0 };
  }
  const parsed = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
  const items = Array.isArray(parsed?.leads) ? parsed.leads : [];
  let inserted = 0;
  let updated = 0;
  let skippedUnsupported = 0;

  // Prune previously synced unsupported-niche leads that have no outreach or outcome
  const existingRows = db.prepare("SELECT * FROM leads WHERE outreach_count = 0 AND closed_outcome IS NULL").all();
  for (const row of existingRows) {
    if (!isSupportedLead(row)) {
      db.prepare("DELETE FROM leads WHERE id = ?").run(row.id);
    }
  }

  for (const item of items) {
    if (!item?.id || !item?.nome) continue;

    const detectedNiche = detectLeadNiche(item);
    if (!detectedNiche) {
      skippedUnsupported += 1;
      continue;
    }

    // For delivery entries in leads.json, skip unverified legacy queue rows (no JID/demo and invalid/unverified phone)
    if (detectedNiche === "delivery") {
      const hasValidPhone = isValidBrMobilePhone(item.whatsapp) || isValidBrMobilePhone(item.whatsapp_resolved);
      if (!hasValidPhone || (item.status === "fila" && !item.whatsapp_jid && !item.demo_url)) {
        skippedUnsupported += 1;
        continue;
      }
    }

    const blocked = isBlocklisted(db, {
      phone: item.whatsapp,
      place_id: item.place_id,
      slug: item.id,
    });
    if (blocked) {
      continue;
    }

    const dossieRel = path.posix.join("sites", item.id, "dossie.md");
    const dossieAbs = path.join(workspaceRoot, "sites", item.id, "dossie.md");
    const hasDossie = fs.existsSync(dossieAbs);
    const hasSite = fs.existsSync(path.join(workspaceRoot, "sites", item.id, "index.html"));
    const demoSiteRel = `/demos/${item.id}/`;
    const demoDirAbs = path.join(workspaceRoot, "sites", `demo-${item.id}`, "index.html");
    const hasGeneratedDemo = fs.existsSync(demoDirAbs);

    const effectiveDemoUrl = item.demo_url ?? (hasSite ? demoSiteRel : hasGeneratedDemo ? `/demos/demo-${item.id}/` : null);
    const effectiveDemoStatus =
      effectiveDemoUrl && String(effectiveDemoUrl).startsWith("https://")
        ? "publicada"
        : item.status === "piloto_pronto" || hasSite || hasGeneratedDemo
          ? "criada"
          : "pendente";

    const initialStage =
      item.status === "piloto_pronto" || item.status === "site_pronto" || hasSite || hasGeneratedDemo || Boolean(item.demo_url)
        ? "site_pronto"
        : "qualificado";
    const signals = [];
    if (item.site_proprio === false) signals.push("sem site próprio");
    if (item.appbarber_agenda || item.appbarber_links) signals.push("usa AppBarber");
    if (item.trinks) signals.push("usa Trinks");
    if (item.instadelivery) signals.push("usa Instadelivery");
    if (item.instagram) signals.push(`Instagram ${item.instagram}`);
    if (item.nota) signals.push(`avaliação ${item.nota}★`);

    const motivo =
      item.motivo_selecao ||
      (signals.length > 0
        ? `Selecionado da base local: ${signals.join(", ")}.`
        : "Selecionado na curadoria local sem site próprio.");

    const pkg = detectedNiche === "delivery" ? "cardapio_digital" : "site_profissional";
    const candidateObj = {
      id: item.id,
      place_id: item.place_id ?? null,
      nome: item.nome,
      cidade: item.cidade ?? null,
      bairro: item.bairro ?? null,
      estado: item.estado ?? null,
      endereco: item.endereco ?? null,
      nicho: item.nicho ?? (detectedNiche === "delivery" ? "Alimentacao" : detectedNiche === "landing" ? "Servicos" : "Beleza"),
      subnicho: item.subnicho ?? (detectedNiche === "delivery" ? "Pizzaria / Hamburgueria" : detectedNiche === "landing" ? "Prestador de Servicos" : "Barbearia"),
      niche: detectedNiche,
      whatsapp: item.whatsapp_formatado ?? item.whatsapp ?? null,
      whatsapp_digits: item.whatsapp_resolved ?? item.whatsapp ?? null,
      whatsapp_jid: item.whatsapp_jid ?? null,
      whatsapp_verified: item.whatsapp_jid ? 1 : 0,
      instagram: item.instagram ?? null,
      demo_url: effectiveDemoUrl,
      dossie_path: hasDossie ? dossieRel : null,
      stage: initialStage,
      fonte_dados: item.fonte_dados ?? "Curadoria manual (prospects/leads.json)",
      motivo_selecao: motivo,
      rating: item.nota ?? null,
      review_count: item.avaliacoes ?? item.review_count ?? 0,
      qualification_score: item.status === "piloto_pronto" ? 95 : 75,
      demo_status: effectiveDemoStatus,
      proposal_status: "pendente_aprovacao",
      proposal_package: pkg,
    };

    const dossieText = hasDossie ? fs.readFileSync(dossieAbs, "utf8") : "";
    candidateObj.proposal_text = item.proposal_text
      ? item.proposal_text
      : buildProposalFn
        ? buildProposalFn(candidateObj, dossieText, playbook, pkg)
        : `Olá, tudo bem? Meu nome é Denny.\n\nEstava pesquisando no Google Maps e vi que a ${item.nome} tem ótimas avaliações.\n\nMontei um rascunho gratuito de página própria para vocês.\n\nPosso te mandar o link aqui para você dar uma olhada sem compromisso?`;

    const res = upsertLead(db, candidateObj);
    if (res.created) inserted += 1;
    else updated += 1;
  }

  return {
    total: items.length,
    inserted,
    updated,
    skipped_unsupported: skippedUnsupported,
    skipped_non_barbershop: skippedUnsupported,
  };
}

/**
 * Inserts or updates a verified lead record inside prospects/leads.json.
 */
export function upsertLeadToLeadsJson(workspaceRoot, lead) {
  if (!workspaceRoot || !lead?.id) return false;
  const leadsJsonPath = path.join(workspaceRoot, "prospects", "leads.json");
  if (!fs.existsSync(leadsJsonPath)) return false;

  try {
    const raw = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
    if (!Array.isArray(raw.leads)) raw.leads = [];
    const idx = raw.leads.findIndex((item) => item?.id === lead.id);
    const resolvedDigits = lead.whatsapp_jid
      ? String(lead.whatsapp_jid).split("@")[0]
      : lead.whatsapp_digits || null;

    const entry = {
      ...(idx >= 0 ? raw.leads[idx] : {}),
      id: lead.id,
      place_id: lead.place_id ?? (idx >= 0 ? raw.leads[idx].place_id : undefined),
      nome: lead.nome,
      cidade: lead.cidade ?? null,
      bairro: lead.bairro ?? null,
      estado: lead.estado ?? "SP",
      endereco: lead.endereco ?? null,
      nicho: lead.nicho ?? (lead.niche === "delivery" ? "Alimentacao" : "Beleza"),
      subnicho: lead.subnicho ?? (lead.niche === "delivery" ? "Pizzaria / Hamburgueria" : "Barbearia"),
      niche: lead.niche || detectLeadNiche(lead) || "barbearia",
      whatsapp: lead.whatsapp_digits ? `+${String(lead.whatsapp_digits).replace(/^\+/, "")}` : lead.whatsapp,
      whatsapp_formatado: lead.whatsapp ?? null,
      whatsapp_resolved: resolvedDigits,
      whatsapp_jid: lead.whatsapp_jid ?? null,
      instagram: lead.instagram ?? null,
      site_proprio: false,
      nota: lead.rating ?? null,
      avaliacoes: lead.review_count ?? 0,
      brand_accent: lead.brand_accent ?? null,
      demo_url: lead.demo_url ?? null,
      public_url: lead.demo_url && String(lead.demo_url).startsWith("https://") ? lead.demo_url : undefined,
      proposal_text: lead.proposal_text ?? null,
      status: lead.stage || "site_pronto",
      caminho_site: lead.id.startsWith("demo-") ? `sites/${lead.id}` : `sites/demo-${lead.id}`,
      fonte_dados: lead.fonte_dados ?? "Google Maps Web (Playwright)",
      motivo_selecao: lead.motivo_selecao ?? null,
    };

    if (idx >= 0) {
      raw.leads[idx] = entry;
    } else {
      raw.leads.push(entry);
    }
    raw.atualizado_em = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(leadsJsonPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * Persists the canonical Meta WhatsApp JID and resolved digits into prospects/leads.json
 * whenever a lead exists there (e.g., 12-digit vs 13-digit resolution from onWhatsApp).
 */
export function syncResolvedWhatsAppToLeadsJson(workspaceRoot, { leadId, jid, resolvedDigits = null }) {
  if (!workspaceRoot || !leadId || !jid) return false;
  const leadsJsonPath = path.join(workspaceRoot, "prospects", "leads.json");
  if (!fs.existsSync(leadsJsonPath)) return false;

  try {
    const raw = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
    const items = Array.isArray(raw?.leads) ? raw.leads : [];
    const target = items.find((item) => item?.id === leadId);
    if (!target) return false;

    target.whatsapp_jid = jid;
    if (resolvedDigits) {
      target.whatsapp_resolved = resolvedDigits;
    }
    raw.atualizado_em = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(leadsJsonPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/* ============================================================================
 * 3-LAYER SITE CONTENT PERSISTENCE (ISOLATED BY lead_id)
 * Layer 1: lead_site_sources (AppBarber, Instagram, dossier)
 * Layer 2: lead_site_content + lead_site_content_history (editable & undoable)
 * ============================================================================ */

function safeJsonParse(raw, fallback = null) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function upsertLeadSiteSource(db, { leadId, sourceKey, payload, status = "collected", fetchedAt = null }) {
  if (!db || !leadId || !sourceKey) return null;
  const now = fetchedAt || new Date().toISOString();
  db.prepare(
    `INSERT INTO lead_site_sources (lead_id, source_key, payload_json, status, fetched_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(lead_id, source_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       status = excluded.status,
       fetched_at = excluded.fetched_at`
  ).run(String(leadId), String(sourceKey), JSON.stringify(payload ?? {}), String(status), now);
  return getLeadSiteSource(db, leadId, sourceKey);
}

export function getLeadSiteSource(db, leadId, sourceKey) {
  if (!db || !leadId || !sourceKey) return null;
  try {
    const row = db
      .prepare("SELECT lead_id, source_key, payload_json, status, fetched_at FROM lead_site_sources WHERE lead_id = ? AND source_key = ?")
      .get(String(leadId), String(sourceKey));
    if (!row) return null;
    return {
      leadId: row.lead_id,
      sourceKey: row.source_key,
      payload: safeJsonParse(row.payload_json, {}),
      status: row.status,
      fetchedAt: row.fetched_at,
    };
  } catch {
    return null;
  }
}

export function listLeadSiteSources(db, leadId) {
  if (!db || !leadId) return {};
  try {
    const stmt = db.prepare("SELECT source_key, payload_json, status, fetched_at FROM lead_site_sources WHERE lead_id = ?");
    if (typeof stmt?.all !== "function") return {};
    const rows = stmt.all(String(leadId));
    const map = {};
    for (const row of rows) {
      map[row.source_key] = {
        sourceKey: row.source_key,
        payload: safeJsonParse(row.payload_json, {}),
        status: row.status,
        fetchedAt: row.fetched_at,
      };
    }
    return map;
  } catch {
    return {};
  }
}

export function getLeadSiteContent(db, leadId) {
  if (!db || !leadId) return null;
  try {
    const row = db
      .prepare("SELECT lead_id, content_json, revision, updated_by, updated_at FROM lead_site_content WHERE lead_id = ?")
      .get(String(leadId));
    if (!row) return null;
    return {
      leadId: row.lead_id,
      content: safeJsonParse(row.content_json, {}),
      revision: Number(row.revision || 1),
      updatedBy: row.updated_by || "admin",
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

export function saveLeadSiteContent(db, { leadId, content, summary = "Edição salva", updatedBy = "admin" }) {
  if (!db || !leadId) throw new Error("leadId obrigatório para salvar conteúdo editável.");
  const now = new Date().toISOString();
  const prev = getLeadSiteContent(db, leadId);
  const nextRevision = prev ? Number(prev.revision || 0) + 1 : 1;
  const serialized = JSON.stringify(content ?? {});

  db.prepare(
    `INSERT INTO lead_site_content (lead_id, content_json, revision, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(lead_id) DO UPDATE SET
       content_json = excluded.content_json,
       revision = excluded.revision,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  ).run(String(leadId), serialized, nextRevision, String(updatedBy || "admin"), now);

  db.prepare(
    `INSERT INTO lead_site_content_history (lead_id, revision, content_json, summary, updated_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(String(leadId), nextRevision, serialized, String(summary || "Edição salva"), String(updatedBy || "admin"), now);

  // Retain last 25 snapshots per lead
  db.prepare(
    `DELETE FROM lead_site_content_history
     WHERE lead_id = ?
       AND id NOT IN (
         SELECT id FROM lead_site_content_history WHERE lead_id = ? ORDER BY revision DESC LIMIT 25
       )`
  ).run(String(leadId), String(leadId));

  return getLeadSiteContent(db, leadId);
}

export function listLeadSiteContentHistory(db, leadId, limit = 15) {
  if (!db || !leadId) return [];
  try {
    const stmt = db.prepare(
      `SELECT id, lead_id, revision, summary, updated_by, created_at
       FROM lead_site_content_history
       WHERE lead_id = ?
       ORDER BY revision DESC
       LIMIT ?`
    );
    if (typeof stmt?.all !== "function") return [];
    return stmt.all(String(leadId), Math.max(1, Math.min(25, Number(limit || 15)))).map((r) => ({
      id: r.id,
      leadId: r.lead_id,
      revision: Number(r.revision),
      summary: r.summary || "",
      updatedBy: r.updated_by || "admin",
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

export function restoreLeadSiteContentRevision(db, { leadId, revision, updatedBy = "admin" }) {
  if (!db || !leadId || !Number.isFinite(Number(revision))) {
    return { ok: false, error: "invalid_revision", message: "Revisão inválida para restauração." };
  }
  const row = db
    .prepare("SELECT revision, content_json FROM lead_site_content_history WHERE lead_id = ? AND revision = ?")
    .get(String(leadId), Number(revision));
  if (!row) {
    return { ok: false, error: "revision_not_found", message: `Revisão #${revision} não encontrada para este lead.` };
  }
  const content = safeJsonParse(row.content_json, {});
  const saved = saveLeadSiteContent(db, {
    leadId,
    content,
    summary: `Restaurada revisão #${revision}`,
    updatedBy,
  });
  return { ok: true, restoredFrom: Number(revision), current: saved };
}

// --- Sprint 1: Limpeza Segura, Proteção, Arquivamento, Cidades-Alvo & Oferta Comercial ---

export const DEFAULT_SP_TARGET_CITIES = [
  "Indaiatuba, SP",
  "Campinas, SP",
  "Jundiaí, SP",
  "São José dos Campos, SP",
  "Ribeirão Preto, SP",
  "Sorocaba, SP",
];

export const PROTECTED_LEAD_STAGES = new Set([
  "em_negociacao",
  "fechado",
  "cliente",
  "venda_concluida",
  "handoff_fechamento",
]);

export function isLeadProtected(lead) {
  if (!lead) return false;
  if (Number(lead.protected || 0) === 1 || lead.protected === true) return true;
  const stage = String(lead.stage || "").trim().toLowerCase();
  const outcome = String(lead.closed_outcome || "").trim().toLowerCase();
  return PROTECTED_LEAD_STAGES.has(stage) || PROTECTED_LEAD_STAGES.has(outcome);
}

function normalizeCityKey(str) {
  return String(str || "")
    .replace(/,\s*[A-Za-z]{2}$/, "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function getTargetCities(db) {
  const raw = getSetting(db, "target_cities_json", "");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((c) => String(c || "").trim()).filter(Boolean);
      }
    } catch {
      // fallback to defaults
    }
  }
  return [...DEFAULT_SP_TARGET_CITIES];
}

export function setTargetCities(db, cities) {
  const clean = [];
  const seen = new Set();
  for (const item of Array.isArray(cities) ? cities : []) {
    const label = String(item || "").trim();
    if (!label) continue;
    const key = normalizeCityKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    clean.push(label);
  }
  const finalCities = clean.length > 0 ? clean : [...DEFAULT_SP_TARGET_CITIES];
  setSetting(db, "target_cities_json", JSON.stringify(finalCities));
  return finalCities;
}

export const DEFAULT_COMIDA_UPSELL_MAINTENANCE = Object.freeze({
  obrigatorio: false,
  avulso_brl: 30,
  mensal_opcional_brl: 50,
  limite_pedidos_mes: 7,
  acumulativo: false,
  escopo: "Troca de preços, adição/remoção/pausa de itens e troca de fotos enviadas pelo WhatsApp, sem mudança de layout.",
});

export function getCommercialConfig(db) {
  const defaultValueRaw = Number(getSetting(db, "offer_default_value_brl", "297"));
  const defaultValueBrl = Number.isFinite(defaultValueRaw) && defaultValueRaw > 0 ? defaultValueRaw : 297;
  const dailyCapRaw = Number.parseInt(getSetting(db, "offer_daily_cap", "6"), 10);
  const dailyCap = Number.isFinite(dailyCapRaw) && dailyCapRaw >= 1 && dailyCapRaw <= 100 ? dailyCapRaw : 6;
  const firstContactTemplate = getSetting(
    db,
    "offer_first_contact_template",
    "Olá! Montei uma prévia gratuita e personalizada do site da {{nome}} em {{cidade}}: {{link}}. Sem compromisso — se gostar, o valor único de ativação é R$ {{valor}}."
  );
  let upsellMaintenance = { ...DEFAULT_COMIDA_UPSELL_MAINTENANCE };
  const rawUpsell = getSetting(db, "comida_upsell_maintenance_json", "");
  if (rawUpsell) {
    try {
      const parsed = JSON.parse(rawUpsell);
      if (parsed && typeof parsed === "object") {
        upsellMaintenance = { ...DEFAULT_COMIDA_UPSELL_MAINTENANCE, ...parsed, obrigatorio: false };
      }
    } catch {
      // mantém padrão
    }
  }
  return { defaultValueBrl, dailyCap, firstContactTemplate, upsell_maintenance: upsellMaintenance };
}

export function setCommercialConfig(db, { defaultValueBrl, dailyCap, firstContactTemplate, upsell_maintenance } = {}) {
  const current = getCommercialConfig(db);
  if (defaultValueBrl !== undefined && defaultValueBrl !== null && defaultValueBrl !== "") {
    const v = Number(defaultValueBrl);
    if (Number.isFinite(v) && v >= 50 && v <= 50000) {
      setSetting(db, "offer_default_value_brl", String(Math.round(v * 100) / 100));
    }
  }
  if (dailyCap !== undefined && dailyCap !== null && dailyCap !== "") {
    const c = Number.parseInt(String(dailyCap), 10);
    if (Number.isFinite(c) && c >= 1 && c <= 100) {
      setSetting(db, "offer_daily_cap", String(c));
    }
  }
  if (firstContactTemplate !== undefined && typeof firstContactTemplate === "string") {
    const tpl = firstContactTemplate.trim().slice(0, 1200);
    if (tpl) setSetting(db, "offer_first_contact_template", tpl);
  }
  if (upsell_maintenance && typeof upsell_maintenance === "object") {
    const merged = {
      ...DEFAULT_COMIDA_UPSELL_MAINTENANCE,
      ...(current.upsell_maintenance || {}),
      ...upsell_maintenance,
      obrigatorio: false,
    };
    setSetting(db, "comida_upsell_maintenance_json", JSON.stringify(merged));
  }
  return getCommercialConfig(db) || current;
}

export function archiveLead(db, id, archived = true) {
  const existing = getLeadById(db, id);
  if (!existing) return { ok: false, error: "not_found" };
  if (archived && isLeadProtected(existing)) {
    return { ok: false, error: "protected_lead", message: "Lead protegido (em negociação/fechado/cadeado ativo) não pode ser arquivado." };
  }
  const updated = updateLeadState(db, id, {
    archived: archived ? 1 : 0,
    archived_at: archived ? new Date().toISOString() : null,
  });
  return { ok: true, lead: updated };
}

export function setLeadProtected(db, id, isProtected) {
  const existing = getLeadById(db, id);
  if (!existing) return null;
  return updateLeadState(db, id, { protected: isProtected ? 1 : 0 });
}

export function setLeadReadyForSale(db, id, isReady) {
  const existing = getLeadById(db, id);
  if (!existing) return null;
  return updateLeadState(db, id, { ready_for_sale: isReady ? 1 : 0 });
}

function findOrphanDemoFolders(db, workspaceRoot) {
  if (!workspaceRoot) return [];
  const sitesDir = path.join(workspaceRoot, "sites");
  if (!fs.existsSync(sitesDir)) return [];
  const activeLeads = db.prepare("SELECT id, demo_url FROM leads").all();
  const knownSlugs = new Set();
  for (const l of activeLeads) {
    if (l.id) knownSlugs.add(`demo-${String(l.id).trim().toLowerCase()}`);
    if (l.demo_url && /\/demos\/([a-z0-9-]+)\/?/i.test(l.demo_url)) {
      knownSlugs.add(RegExp.$1.toLowerCase());
    }
  }
  const orphans = [];
  for (const entry of fs.readdirSync(sitesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (!/^demo-/i.test(name)) continue;
    if (!knownSlugs.has(name.toLowerCase())) {
      orphans.push(name);
    }
  }
  return orphans;
}

export function computeCleanupTargets(
  db,
  {
    workspaceRoot = "",
    outsideActiveCities = false,
    discarded = false,
    oldRuns = false,
    orphanDemos = false,
    selectedLeadIds = [],
  } = {}
) {
  const activeCities = getTargetCities(db);
  const activeCityKeys = new Set(activeCities.map(normalizeCityKey).filter(Boolean));
  const allLeads = db.prepare("SELECT * FROM leads").all();
  const removeLeadIds = new Set();

  const selectedSet = new Set(Array.isArray(selectedLeadIds) ? selectedLeadIds.map(String) : []);
  for (const l of allLeads) {
    if (isLeadProtected(l)) continue;
    if (selectedSet.has(String(l.id))) {
      removeLeadIds.add(l.id);
      continue;
    }
    if (outsideActiveCities) {
      const leadCityKey = normalizeCityKey(l.cidade);
      if (!leadCityKey || !activeCityKeys.has(leadCityKey)) {
        removeLeadIds.add(l.id);
      }
    }
    if (discarded) {
      const st = String(l.stage || "").toLowerCase();
      const out = String(l.closed_outcome || "").toLowerCase();
      if (st === "descartado" || st === "sem_interesse" || out === "descartado" || out === "sem_interesse" || l.opt_out === 1) {
        removeLeadIds.add(l.id);
      }
    }
  }

  const runsCount = oldRuns
    ? Number(db.prepare("SELECT COUNT(*) AS c FROM prospecting_runs").get()?.c || 0)
    : 0;
  const orphanFolders = orphanDemos ? findOrphanDemoFolders(db, workspaceRoot) : [];

  return {
    activeCities,
    leadIds: [...removeLeadIds],
    leadsCount: removeLeadIds.size,
    runsCount,
    orphanFolders,
    orphanFoldersCount: orphanFolders.length,
    totalCount: removeLeadIds.size + runsCount + orphanFolders.length,
    skippedProtectedCount: allLeads.filter((l) => isLeadProtected(l)).length,
  };
}

export function executeCleanup(db, opts = {}) {
  const { workspaceRoot = "", dryRun = false } = opts;
  const plan = computeCleanupTargets(db, opts);
  if (dryRun) {
    return { ok: true, dryRun: true, ...plan };
  }

  let deletedLeads = 0;
  let deletedRuns = 0;
  const deletedFolders = [];

  if (plan.leadIds.length > 0) {
    const delStmt = db.prepare("DELETE FROM leads WHERE id = ?");
    db.exec("BEGIN");
    try {
      for (const id of plan.leadIds) {
        const cur = getLeadById(db, id);
        if (!cur || isLeadProtected(cur)) continue; // double-lock safety
        const info = delStmt.run(id);
        deletedLeads += Number(info.changes || 0);
      }
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  if (opts.oldRuns) {
    const info = db.prepare("DELETE FROM prospecting_runs").run();
    deletedRuns = Number(info.changes || 0);
  }

  if (opts.orphanDemos && workspaceRoot && plan.orphanFolders.length > 0) {
    const sitesDir = path.resolve(workspaceRoot, "sites");
    for (const name of plan.orphanFolders) {
      if (!/^demo-[a-z0-9-]+$/i.test(name)) continue;
      const target = path.resolve(sitesDir, name);
      if (!target.startsWith(sitesDir + path.sep)) continue;
      try {
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
          deletedFolders.push(name);
        }
      } catch {
        // ignore single fs failure
      }
    }
  }

  addAuditLog(db, {
    level: "info",
    category: "maintenance",
    message: `Limpeza segura concluída: ${deletedLeads} lead(s), ${deletedRuns} execuções do scraper, ${deletedFolders.length} pasta(s) órfã(s).`,
    details: {
      deletedLeads,
      deletedRuns,
      deletedFolders,
      outsideActiveCities: Boolean(opts.outsideActiveCities),
      discarded: Boolean(opts.discarded),
      oldRuns: Boolean(opts.oldRuns),
      orphanDemos: Boolean(opts.orphanDemos),
    },
  });

  return {
    ok: true,
    dryRun: false,
    deletedLeads,
    deletedRuns,
    deletedFolders,
    deletedFoldersCount: deletedFolders.length,
    totalDeleted: deletedLeads + deletedRuns + deletedFolders.length,
    skippedProtectedCount: plan.skippedProtectedCount,
  };
}

// --- Sprint 3: Presets Visuais Reutilizáveis (SQLite / automation_settings) ---

export function getVisualPresets(db) {
  const raw = getSetting(db, "visual_presets_json", "[]");
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVisualPreset(db, preset) {
  const name = String(preset?.name || "").trim().slice(0, 60);
  if (!name) return { ok: false, error: "invalid_name", message: "Informe um nome para o preset." };
  const id = String(preset?.id || "").trim() ||
    name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
    `preset-${Date.now()}`;
  const entry = {
    id,
    name,
    theme: String(preset?.theme || "editorial-dark").trim(),
    fontPair: String(preset?.fontPair || "serif-sans").trim(),
    borderStyle: String(preset?.borderStyle || preset?.radius || "medio").trim(),
    accent: preset?.accent ? String(preset.accent).trim() : "",
    layoutSections: preset?.layoutSections && typeof preset.layoutSections === "object" ? preset.layoutSections : null,
    updatedAt: new Date().toISOString(),
  };
  const current = getVisualPresets(db).filter((p) => p.id !== id);
  const next = [entry, ...current].slice(0, 30);
  setSetting(db, "visual_presets_json", JSON.stringify(next));
  return { ok: true, preset: entry, presets: next };
}

export function deleteVisualPreset(db, id) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return { ok: false, error: "invalid_id" };
  const current = getVisualPresets(db);
  const next = current.filter((p) => p.id !== cleanId);
  setSetting(db, "visual_presets_json", JSON.stringify(next));
  return { ok: true, removed: current.length - next.length, presets: next };
}

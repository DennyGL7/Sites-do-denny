import { getSalesPlaybook, renderFollowupText } from "./sales-playbooks.mjs";
import { runGeminiSalesEngine } from "./sales-engine.mjs";

export const VALID_CONVERSATION_STATES = new Set([
  "active_ai",
  "paused_manual",
  "handoff",
  "optout",
  "closed",
]);

/**
 * Garante schema idempotente para Conversation State Manager, dedupe de mensagens
 * e Follow-up Scheduler persistido no SQLite (sobrevive a reinício do Docker).
 */
export function ensureSalesAutomationSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_states (
      lead_id TEXT PRIMARY KEY,
      state TEXT NOT NULL DEFAULT 'active_ai',
      score INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      source TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processed_message_ids (
      message_id TEXT PRIMARY KEY,
      lead_id TEXT,
      processed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduled_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      type TEXT NOT NULL,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payload_text TEXT,
      sent_at TEXT,
      cancelled_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_followups_due ON scheduled_followups (status, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_conv_state ON conversation_states (state, score DESC);
  `);
}

export function getConversationState(db, leadId) {
  ensureSalesAutomationSchema(db);
  const row = db
    .prepare("SELECT * FROM conversation_states WHERE lead_id = ?")
    .get(String(leadId));
  return row || { lead_id: String(leadId), state: "active_ai", score: 0, reason: "", source: "", updated_at: null };
}

export function setConversationState(db, leadId, { state, score, reason = "", source = "" } = {}) {
  ensureSalesAutomationSchema(db);
  const cleanState = VALID_CONVERSATION_STATES.has(state) ? state : "active_ai";
  const cur = getConversationState(db, leadId);
  const nextScore = score !== undefined ? Math.max(0, Math.min(100, Math.round(Number(score)))) : Number(cur.score || 0);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO conversation_states (lead_id, state, score, reason, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(lead_id) DO UPDATE SET
       state = excluded.state,
       score = excluded.score,
       reason = excluded.reason,
       source = excluded.source,
       updated_at = excluded.updated_at`
  ).run(String(leadId), cleanState, nextScore, String(reason || ""), String(source || ""), now);

  // Ao entrar em handoff, optout, paused_manual ou closed: cancela follow-ups pendentes
  if (["handoff", "optout", "paused_manual", "closed"].includes(cleanState)) {
    cancelPendingFollowups(db, leadId, `state_${cleanState}`);
  }

  return getConversationState(db, leadId);
}

/** Dedupe idempotente de mensagens recebidas por messageId. */
export function markMessageProcessed(db, messageId, leadId = "") {
  ensureSalesAutomationSchema(db);
  const id = String(messageId || "").trim();
  if (!id) return { duplicate: false };
  const exists = db.prepare("SELECT message_id FROM processed_message_ids WHERE message_id = ?").get(id);
  if (exists) return { duplicate: true };
  db.prepare("INSERT INTO processed_message_ids (message_id, lead_id, processed_at) VALUES (?, ?, ?)")
    .run(id, String(leadId || ""), new Date().toISOString());
  return { duplicate: false };
}

export function cancelPendingFollowups(db, leadId, reason = "cancelled") {
  ensureSalesAutomationSchema(db);
  const info = db
    .prepare("UPDATE scheduled_followups SET status = 'cancelled', cancelled_reason = ? WHERE lead_id = ? AND status = 'pending'")
    .run(String(reason || "cancelled"), String(leadId));
  return Number(info.changes || 0);
}

export function scheduleLeadFollowups(db, lead, { demoUrl = "", now = new Date() } = {}) {
  ensureSalesAutomationSchema(db);
  const cur = getConversationState(db, lead.id);
  if (cur.state !== "active_ai") return [];

  cancelPendingFollowups(db, lead.id, "rescheduled");
  const playbook = getSalesPlaybook(lead.categoria || lead.niche || lead.subcategoria);
  const createdAt = now.toISOString();
  // Onda 1: Toque 2 (48h) = lembrete leve; Toque 3 (5 dias) = aviso de liberação do espaço da prévia
  const t48 = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString();
  const t5d = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString();

  const text48 = `Oi! Passando só pra saber se conseguiu olhar a prévia que preparei pra ${lead.nome || "sua empresa"}${demoUrl ? `: ${demoUrl}` : ""}. Sem pressa!`;
  const text5d = `Oi! Como não tivemos retorno, vou liberar o espaço da prévia de ${lead.nome || "sua empresa"} nos próximos dias. Se quiser ativar depois, é só me chamar por aqui.`;

  const stmt = db.prepare(
    `INSERT INTO scheduled_followups (lead_id, type, scheduled_for, status, payload_text, created_at)
     VALUES (?, ?, ?, 'pending', ?, ?)`
  );
  stmt.run(lead.id, "48h", t48, text48 || renderFollowupText(playbook, "24h", { nome: lead.nome, link: demoUrl }), createdAt);
  stmt.run(lead.id, "5d", t5d, text5d || renderFollowupText(playbook, "72h", { nome: lead.nome, link: demoUrl }), createdAt);
  return listLeadFollowups(db, lead.id);
}

export function listLeadFollowups(db, leadId = "") {
  ensureSalesAutomationSchema(db);
  if (leadId) {
    return db.prepare("SELECT * FROM scheduled_followups WHERE lead_id = ? ORDER BY scheduled_for ASC").all(String(leadId));
  }
  return db.prepare("SELECT * FROM scheduled_followups ORDER BY scheduled_for ASC").all();
}

export function isWithinBusinessWindowSP(date = new Date(), { startHour = 9, endHour = 19 } = {}) {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    hour12: false,
    timeZone: "America/Sao_Paulo",
  }).format(date);
  const hour = Number(hourStr);
  return Number.isFinite(hour) && hour >= startHour && hour < endHour;
}

/**
 * Lê follow-ups vencidos no SQLite dentro da janela comercial em America/Sao_Paulo.
 * Nunca dispara se o lead saiu de active_ai ou já respondeu.
 */
export async function processDueFollowups(db, { sendFn = null, now = new Date(), ignoreBusinessHours = false } = {}) {
  ensureSalesAutomationSchema(db);
  if (!ignoreBusinessHours && !isWithinBusinessWindowSP(now)) {
    return { ok: true, processed: 0, skipped: "outside_business_hours" };
  }
  const due = db
    .prepare("SELECT * FROM scheduled_followups WHERE status = 'pending' AND scheduled_for <= ? ORDER BY scheduled_for ASC LIMIT 20")
    .all(now.toISOString());

  let processed = 0;
  for (const job of due) {
    const conv = getConversationState(db, job.lead_id);
    if (conv.state !== "active_ai") {
      db.prepare("UPDATE scheduled_followups SET status = 'cancelled', cancelled_reason = ? WHERE id = ?")
        .run(`state_${conv.state}`, job.id);
      continue;
    }
    const leadRow = db.prepare("SELECT opt_out, bot_paused FROM leads WHERE id = ?").get(job.lead_id);
    if (leadRow && (Number(leadRow.opt_out) === 1 || Number(leadRow.bot_paused) === 1)) {
      db.prepare("UPDATE scheduled_followups SET status = 'cancelled', cancelled_reason = 'lead_paused_or_optout' WHERE id = ?")
        .run(job.id);
      continue;
    }
    const inbound = db
      .prepare("SELECT COUNT(*) AS c FROM messages WHERE lead_id = ? AND direction = 'in' AND COALESCE(author, '') NOT IN ('Auto-resposta WhatsApp Business', 'cliente (cooldown)')")
      .get(job.lead_id)?.c || 0;
    if (Number(inbound) > 0) {
      db.prepare("UPDATE scheduled_followups SET status = 'cancelled', cancelled_reason = 'lead_replied' WHERE id = ?")
        .run(job.id);
      continue;
    }
    if (typeof sendFn === "function") {
      const sent = await sendFn(job);
      if (!sent) continue;
    }
    db.prepare("UPDATE scheduled_followups SET status = 'sent', sent_at = ? WHERE id = ?")
      .run(now.toISOString(), job.id);
    processed += 1;
  }
  return { ok: true, processed };
}

/**
 * Intervenção manual (envio pelo painel ou fromMe no WhatsApp conectado):
 * muda imediatamente para paused_manual e cancela follow-ups pendentes.
 */
export function registerManualIntervention(db, leadId, origin = "manual_whatsapp") {
  return setConversationState(db, leadId, {
    state: "paused_manual",
    reason: `Intervenção manual detectada (${origin})`,
    source: origin,
  });
}

/**
 * Processa mensagem recebida (já agrupada por debounce se vier do Baileys) com proteções rígidas:
 * - handoff / optout NUNCA reativam automaticamente o Gemini
 * - paused_manual não dispara resposta automática
 * - dedupe por messageId
 */
export async function handleSalesIncomingMessage(db, {
  lead,
  messageId = "",
  incomingText = "",
  demoUrl = "",
  apiKey = "",
  model = "gemini-3.5-flash-lite",
  fetchFn = fetch,
} = {}) {
  ensureSalesAutomationSchema(db);
  if (!lead?.id) return { ok: false, error: "missing_lead" };

  if (messageId) {
    const dup = markMessageProcessed(db, messageId, lead.id);
    if (dup.duplicate) {
      return { ok: true, skipped: "duplicate_message", state: getConversationState(db, lead.id).state };
    }
  }

  const conv = getConversationState(db, lead.id);
  // PROTEÇÃO ESSENCIAL: handoff, optout, closed e paused_manual NÃO reativam a IA
  if (conv.state === "handoff" || conv.state === "optout" || conv.state === "closed" || conv.state === "paused_manual") {
    cancelPendingFollowups(db, lead.id, "lead_replied");
    return {
      ok: true,
      skipped: `state_locked_${conv.state}`,
      state: conv.state,
      reply: "",
      action: conv.state,
      score: conv.score,
      reason: conv.reason,
    };
  }

  const history = db
    .prepare("SELECT direction, body FROM messages WHERE lead_id = ? ORDER BY id DESC LIMIT 10")
    .all(lead.id)
    .reverse();

  // Silencia auto-respostas do WhatsApp Business (mesmo após cooldown inicial de 15s)
  // Sem cancelar os follow-ups agendados (para que a abordagem não se perca atrás do bot de boas-vindas)
  const normIncoming = String(incomingText || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  const isAutoReply =
    /\bagradecemos\s+(?:a\s+|pela\s+|sua\s+)?preferencia\b|\bresponderemos\s+(?:assim\s+que\s+possivel|em\s+breve)\b|\bretornaremos\s+(?:assim\s+que\s+possivel|em\s+breve)\b|\bassim\s+que\s+possivel\s+(?:responderemos|retornaremos|atenderemos)\b|\bmensagem\s+automatica\b|\bresposta\s+automatica\b|\batendimento\s+automatico\b|\bobrigado\s+por\s+entrar\s+em\s+contato\b|\bagradec(?:e|emos)\s+(?:o\s+|seu\s+)?contato\b|\b(?:para\s+(?:realizar|fazer)|faca)\s+(?:seu|o)\s+pedido\b[\s\S]*https?:\/\/|\bacesse\s+(?:o\s+|nosso\s+)?cardapio\b[\s\S]*https?:\/\/|\bseja\s+bem[- ]vind[oa]\b[\s\S]*(?:\bfaca\s+seu\s+pedido\b|\bacesse\s+(?:o\s+|nosso\s+)?cardapio\b|\bcupom\b|\bcashback\b)[\s\S]*https?:\/\//.test(normIncoming) ||
    (/\bhorario\s+de\s+(?:atendimento|funcionamento)\b/.test(normIncoming) &&
      /\b(?:ola|bem[- ]vindo|agradec|atender|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/.test(normIncoming));
  if (isAutoReply) {
    return {
      ok: true,
      skipped: "whatsapp_business_autoreply",
      state: conv.state,
      reply: "",
      action: "skip",
      score: conv.score,
      reason: "Auto-resposta do WhatsApp Business detectada: ignorada sem acionar IA e sem cancelar follow-ups.",
      source: "autoreply_guard",
    };
  }

  // Qualquer resposta humana real cancela follow-ups pendentes
  cancelPendingFollowups(db, lead.id, "lead_replied");

  // Evita loop de despedida/emoji quando a IA já encerrou ou agradeceu no turno anterior
  const lastOutBody = [...history].reverse().find((m) => m?.direction === "out")?.body || "";
  const prevAiClosed =
    /\b(?:por nada|qualquer coisa|otima semana|boa semana|boa reabertura|bom trabalho|so chamar|a disposicao|tempinho de olhar)\b/i.test(
      String(lastOutBody).normalize("NFD").replace(/\p{Diacritic}/gu, "")
    );
  const rawIncoming = String(incomingText || "").trim();
  const strippedEmoji = rawIncoming.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\s!.,;:…~`'"()-]/gu, "");
  const isClosingAck =
    Boolean(rawIncoming) &&
    !rawIncoming.includes("?") &&
    (strippedEmoji.length === 0 ||
      (rawIncoming.length <= 48 &&
        /^(?:muito\s+)?(?:obrigad[oa]|obg|valeu|vlw|show|combinado|tranquilo|perfeito|ok|okay|blz|beleza|tudo\s+bem|por\s+nada|imagina|ate\s+mais|boa\s+(?:semana|reabertura|noite|tarde)|otima\s+semana|bom\s+(?:dia|trabalho|descanso)|igualmente)(?:\s+(?:por\s+avisar|mesmo|pelo\s+contato|pela\s+atencao|pessoal|amigo|denny))?[\s!.,;:]*$/i.test(
          normIncoming.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, " ").replace(/\s+/g, " ").trim()
        )));
  if (isClosingAck && prevAiClosed) {
    return {
      ok: true,
      skipped: "closing_ack",
      state: conv.state,
      reply: "",
      action: "skip",
      score: conv.score,
      reason: "Mensagem curta de agradecimento/emoji após despedida: silêncio intencional.",
      source: "closing_guard",
    };
  }

  const decision = await runGeminiSalesEngine({
    lead,
    incomingText,
    history,
    demoUrl: demoUrl || lead.demo_url || "",
    apiKey,
    model,
    fetchFn,
  });

  if (decision.action === "optout") {
    const next = setConversationState(db, lead.id, {
      state: "optout",
      score: 0,
      reason: decision.reason,
      source: decision.source,
    });
    return { ok: true, state: next.state, ...decision };
  }

  if (decision.action === "handoff") {
    const next = setConversationState(db, lead.id, {
      state: "handoff",
      score: decision.score,
      reason: decision.reason,
      source: decision.source,
    });
    return { ok: true, state: next.state, ...decision };
  }

  const next = setConversationState(db, lead.id, {
    state: "active_ai",
    score: decision.score,
    reason: decision.reason,
    source: decision.source,
  });
  return { ok: true, state: next.state, ...decision };
}

/**
 * Fila de Handoff ordenada por score (mais quentes primeiro).
 */
export function listHandoffQueue(db) {
  ensureSalesAutomationSchema(db);
  return db
    .prepare(
      `SELECT l.id, l.nome, l.whatsapp, l.whatsapp_digits, l.categoria, l.subcategoria, l.niche, l.cidade, l.estado,
              l.fonte_dados, l.demo_url, cs.state AS automation_state, cs.score, cs.reason, cs.source, cs.updated_at AS state_updated_at
         FROM conversation_states cs
         JOIN leads l ON l.id = cs.lead_id
        WHERE cs.state IN ('handoff', 'paused_manual', 'optout', 'closed')
        ORDER BY
          CASE cs.state WHEN 'handoff' THEN 1 WHEN 'paused_manual' THEN 2 WHEN 'closed' THEN 3 ELSE 4 END,
          cs.score DESC,
          cs.updated_at DESC`
    )
    .all()
    .map((row) => {
      const lastMsgs = db
        .prepare("SELECT direction, body, created_at FROM messages WHERE lead_id = ? ORDER BY id DESC LIMIT 4")
        .all(row.id)
        .reverse();
      return { ...row, lastMessages: lastMsgs };
    });
}

/** Debouncer de 8–12s por lead para agrupar mensagens consecutivas no Baileys. */
export function createMessageDebouncer({ delayMs = 9500, onFlush } = {}) {
  const buckets = new Map();
  return {
    push(leadId, text, meta = {}) {
      const key = String(leadId);
      const existing = buckets.get(key);
      if (existing) {
        clearTimeout(existing.timer);
        existing.texts.push(String(text || "").trim());
        existing.meta = { ...existing.meta, ...meta };
      } else {
        buckets.set(key, { texts: [String(text || "").trim()], meta, timer: null });
      }
      const bucket = buckets.get(key);
      bucket.timer = setTimeout(() => {
        buckets.delete(key);
        const combined = bucket.texts.filter(Boolean).join("\n");
        if (typeof onFlush === "function") onFlush(key, combined, bucket.meta);
      }, delayMs);
    },
    cancel(leadId) {
      const key = String(leadId);
      const existing = buckets.get(key);
      if (existing) {
        clearTimeout(existing.timer);
        buckets.delete(key);
      }
    },
    pendingCount() {
      return buckets.size;
    },
  };
}

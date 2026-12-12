import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addAuditLog,
  addToBlocklist,
  countOutreachToday,
  countProspectedToday,
  getAutomationSettings,
  getDashboardMetrics,
  getLeadById,
  getMessages,
  initDb,
  listAuditLogs,
  listBlocklist,
  listHandoffs,
  listLeads,
  listProspectingRuns,
  removeFromBlocklist,
  resetConsecutiveErrors,
  setSetting,
  syncLeadsFromJson,
  updateLeadState,
} from "./db.mjs";
import { loadConfig } from "./env.mjs";
import { buildDemoForLead, publishDemoToCloudflarePages } from "./demo-builder.mjs";
import {
  buildPersonalizedProposal,
  closeLeadOutcome,
  generateCopywriterMessage,
  handleIncomingMessage,
  isWithinBusinessHours,
  listAgentSkills,
  loadLeadDossie,
  loadPlaybook,
  refreshPendingProposals,
  sendManualMessage,
  startLeadOutreach,
  testGeminiConnection,
} from "./negotiator.mjs";
import {
  regenerateAllDemosAndProposals,
  runPipelineTick,
  runProspectBuildAndPublishBatch,
  startPipelineWorker,
} from "./pipeline.js";
import { resolveChromiumExecutablePath } from "./maps-scraper.mjs";
import { auditLeadsWhatsApp, runProspectingBatch } from "./prospector.mjs";
import { createWhatsAppProvider, parseEvolutionWebhook } from "./whatsapp-provider.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DASHBOARD_PATH = path.resolve(__dirname, "..", "dashboard", "index.html");

const DEMO_MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const BLOCKED_DEMO_FILES = new Set([
  "dossie.md",
  "demo-config.json",
  "cloudflare.config.ts",
  "_headers",
  ".assetsignore",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
]);

function serveDemoStaticFile(reqPath, rootDir, res) {
  const match = reqPath.match(/^\/demos\/([a-z0-9-]+)(\/.*)?$/i);
  if (!match) return false;
  const slug = match[1];
  let relPath = (match[2] || "/").replace(/^\/+/, "");
  if (!relPath) relPath = "index.html";

  const segments = relPath.split("/").filter(Boolean);
  if (segments.some((s) => s === ".." || s === "." || s.startsWith("."))) {
    sendJson(res, 404, { ok: false, error: "not_found" });
    return true;
  }
  const fileName = segments[segments.length - 1]?.toLowerCase() || "";
  if (BLOCKED_DEMO_FILES.has(fileName)) {
    sendJson(res, 404, { ok: false, error: "not_found" });
    return true;
  }

  const demoRoot = path.resolve(rootDir, "sites", slug);
  const absFile = path.resolve(demoRoot, ...segments);
  if (!absFile.startsWith(demoRoot + path.sep) && absFile !== demoRoot) {
    sendJson(res, 404, { ok: false, error: "not_found" });
    return true;
  }
  if (!fs.existsSync(absFile) || fs.statSync(absFile).isDirectory()) {
    sendJson(res, 404, { ok: false, error: "not_found" });
    return true;
  }

  const ext = path.extname(absFile).toLowerCase();
  const contentType = DEMO_MIME_TYPES[ext];
  if (!contentType) {
    sendJson(res, 404, { ok: false, error: "not_found" });
    return true;
  }

  const headers =
    ext === ".html"
      ? {
          ...SECURITY_HEADERS,
          "Content-Security-Policy": "sandbox allow-scripts allow-popups",
          "Content-Type": contentType,
          "Cache-Control": "no-store",
        }
      : {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
        };
  res.writeHead(200, headers);
  fs.createReadStream(absFile).pipe(res);
  return true;
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

export const MIN_DASHBOARD_TOKEN_LENGTH = 16;

/**
 * Startup safety gate: real WhatsApp sending requires a strong dashboard token.
 * Throws Error with a clear message when the configuration is unsafe.
 */
export const MIN_WEBHOOK_SECRET_LENGTH = 16;

export function assertSafeStartup(config) {
  if (!config?.allowRealSend) return;
  const token = String(config.dashboardAuthToken || "");
  if (token.length < MIN_DASHBOARD_TOKEN_LENGTH) {
    throw new Error(
      `ALLOW_REAL_WHATSAPP_SEND=true exige DASHBOARD_AUTH_TOKEN definido com no minimo ${MIN_DASHBOARD_TOKEN_LENGTH} caracteres. ` +
        "Defina o token ou mantenha ALLOW_REAL_WHATSAPP_SEND=false."
    );
  }
  if (config.enableEvolutionWebhook && String(config.webhookSecret || "").length < MIN_WEBHOOK_SECRET_LENGTH) {
    throw new Error(
      `ENABLE_EVOLUTION_WEBHOOK=true com ALLOW_REAL_WHATSAPP_SEND=true exige WEBHOOK_SECRET com no minimo ${MIN_WEBHOOK_SECRET_LENGTH} caracteres. ` +
        "Defina o segredo ou desabilite o webhook (ENABLE_EVOLUTION_WEBHOOK=false)."
    );
  }
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function isAuthorizedRequest(req, config) {
  const expected = config.dashboardAuthToken;
  if (!expected) return false;
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  return safeEqual(bearer, expected);
}

function isLocalHostHeader(hostHeader) {
  const raw = String(hostHeader || "").trim().toLowerCase();
  if (!raw) return false;
  let hostname = raw;
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    if (end === -1) return false;
    hostname = raw.slice(0, end + 1);
  } else {
    const colon = raw.indexOf(":");
    if (colon !== -1) hostname = raw.slice(0, colon);
  }
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

function isAllowedOriginHeader(originHeader, server, config) {
  if (originHeader === undefined) return true;
  const origin = String(originHeader).trim();
  const port = server.address()?.port || config.port || 8790;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

function hasRequestBody(req) {
  const len = Number.parseInt(String(req.headers["content-length"] || "0"), 10);
  if (Number.isFinite(len) && len > 0) return true;
  return Boolean(req.headers["transfer-encoding"]);
}

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error("Request body too large");
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

/**
 * Builds the local HTTP server for the supervision dashboard, API endpoints, and Evolution webhooks.
 */
export function createAutomationServer({
  config,
  db,
  provider,
  playbook,
  pipelineWorker = null,
  dashboardPath = DEFAULT_DASHBOARD_PATH,
}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = url.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (method === "GET" && pathname === "/") {
        const html = fs.readFileSync(dashboardPath, "utf8");
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
        return;
      }

      if (method === "GET" && pathname === "/health") {
        const settings = getAutomationSettings(db);
        sendJson(res, 200, {
          ok: true,
          status: "healthy",
          provider: provider.mode,
          allowRealSend: Boolean(provider.allowRealSend),
          globalPaused: settings.globalPaused,
        });
        return;
      }

      if (method === "GET" && pathname.startsWith("/demos/")) {
        if (serveDemoStaticFile(pathname, config.rootDir, res)) {
          return;
        }
      }

      if (pathname.startsWith("/api/")) {
        if (!isLocalHostHeader(req.headers.host) || !isAllowedOriginHeader(req.headers.origin, server, config)) {
          sendJson(res, 403, { ok: false, error: "forbidden_origin_or_host" });
          return;
        }
        if (config.dashboardAuthToken && !isAuthorizedRequest(req, config)) {
          sendJson(res, 401, { ok: false, error: "unauthorized" });
          return;
        }
        if ((method === "POST" || method === "PUT" || method === "DELETE") && hasRequestBody(req)) {
          const ct = String(req.headers["content-type"] || "").toLowerCase();
          if (!ct.includes("application/json")) {
            sendJson(res, 415, { ok: false, error: "unsupported_media_type" });
            return;
          }
        }
      }

      if (method === "GET" && pathname === "/api/status") {
        const niche = url.searchParams.get("niche") || "";
        const providerHealth = await provider.healthCheck();
        const leads = listLeads(db, { niche });
        const handoffs = listHandoffs(db, { niche });
        const settings = getAutomationSettings(db);
        const metrics = getDashboardMetrics(db, playbook, { niche });
        const tz = playbook?.guardrails?.timezone || "America/Recife";
        sendJson(res, 200, {
          ok: true,
          niche: niche || "todos",
          provider: providerHealth,
          aiMode: config.geminiApiKey ? `gemini:${config.geminiModel}` : "simulador_local",
          withinBusinessHours: isWithinBusinessHours(playbook),
          outreachToday: countOutreachToday(db, tz),
          dailyLimit: Number(playbook?.guardrails?.limite_novos_contatos_dia ?? 6),
          prospectedToday: countProspectedToday(db, tz, niche),
          dailyProspectLimit: Number(playbook?.guardrails?.limite_prospeccao_dia_max ?? 10),
          totalLeads: leads.length,
          pendingHandoffs: handoffs.filter((h) => h.status === "pendente").length,
          handoffWhatsAppConfigured: Boolean(config.handoffWhatsApp),
          globalPaused: settings.globalPaused,
          pausedReason: settings.pausedReason,
          operationMode: settings.operationMode,
          consecutiveErrors: settings.consecutiveErrors,
          lastErrorMessage: settings.lastErrorMessage,
          pipeline: {
            intervalMs: pipelineWorker?.intervalMs ?? config.pipelineIntervalMs ?? 30000,
            lastTickAt: settings.lastPipelineTickAt,
            lastSummary: settings.lastPipelineSummary,
            nextAllowedOutboundAt: settings.nextAllowedOutboundAt,
          },
          metrics,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        const niche = url.searchParams.get("niche") || "";
        const settings = getAutomationSettings(db);
        const metrics = getDashboardMetrics(db, playbook, { niche });
        sendJson(res, 200, {
          ok: true,
          metrics,
          settings,
          guardrails: playbook?.guardrails ?? {},
          oferta: playbook?.oferta ?? {},
        });
        return;
      }

      if (method === "GET" && pathname === "/api/playbook") {
        sendJson(res, 200, { ok: true, playbook });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/pause") {
        const body = await readJsonBody(req);
        const reason = String(body?.reason || "Pausado manualmente pelo operador no painel.").trim();
        setSetting(db, "global_paused", "true");
        setSetting(db, "paused_reason", reason);
        addAuditLog(db, {
          level: "warn",
          category: "governance",
          message: `Automação pausada: ${reason}`,
        });
        sendJson(res, 200, { ok: true, settings: getAutomationSettings(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/resume") {
        setSetting(db, "global_paused", "false");
        setSetting(db, "paused_reason", "");
        resetConsecutiveErrors(db);
        addAuditLog(db, {
          level: "info",
          category: "governance",
          message: "Automação retomada manualmente pelo operador.",
        });
        sendJson(res, 200, { ok: true, settings: getAutomationSettings(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/mode") {
        const body = await readJsonBody(req);
        const mode = String(body?.mode || "");
        if (!["modo_seguro", "piloto_automatico"].includes(mode)) {
          sendJson(res, 400, { ok: false, error: "invalid_operation_mode" });
          return;
        }
        setSetting(db, "operation_mode", mode);
        addAuditLog(db, {
          level: "info",
          category: "governance",
          message:
            mode === "piloto_automatico"
              ? "Modo de operação alterado para Piloto Automático Total (disparo automático 45s-90s entre 09h-18h)."
              : "Modo de operação alterado para Modo Seguro (Agentes 1-3 automáticos; 1º envio aguarda clique).",
        });
        sendJson(res, 200, { ok: true, operationMode: mode, settings: getAutomationSettings(db) });
        return;
      }

      if (method === "GET" && pathname === "/api/pipeline/status") {
        const settings = getAutomationSettings(db);
        sendJson(res, 200, {
          ok: true,
          intervalMs: pipelineWorker?.intervalMs ?? config.pipelineIntervalMs ?? 30000,
          operationMode: settings.operationMode,
          globalPaused: settings.globalPaused,
          lastTickAt: settings.lastPipelineTickAt,
          lastSummary: settings.lastPipelineSummary,
          nextAllowedOutboundAt: settings.nextAllowedOutboundAt,
          skills: listAgentSkills(config.rootDir),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/pipeline/tick") {
        const body = await readJsonBody(req);
        const allowForceHours = provider.mode === "mock" || !provider.allowRealSend;
        const forceBusinessHours = allowForceHours && Boolean(body?.forceBusinessHours);
        const result = pipelineWorker
          ? await pipelineWorker.triggerNow({ forceBusinessHours })
          : await runPipelineTick({ db, provider, playbook, config, forceBusinessHours });
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/api/leads") {
        const niche = url.searchParams.get("niche") || "";
        sendJson(res, 200, { ok: true, niche: niche || "todos", leads: listLeads(db, { niche }) });
        return;
      }

      if (method === "POST" && pathname === "/api/sync-leads") {
        const result = syncLeadsFromJson(db, config.leadsJsonPath, config.rootDir, {
          playbook,
          buildProposalFn: buildPersonalizedProposal,
        });
        sendJson(res, 200, { ok: true, ...result, leads: listLeads(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/ai/test") {
        const testRes = await testGeminiConnection({
          apiKey: config.geminiApiKey,
          model: config.geminiModel,
        });
        sendJson(res, 200, testRes);
        return;
      }

      if (method === "POST" && pathname === "/api/prospect/run") {
        const settings = getAutomationSettings(db);
        if (settings.globalPaused) {
          sendJson(res, 423, {
            ok: false,
            error: "automation_paused",
            message: settings.pausedReason || "Automação pausada globalmente.",
          });
          return;
        }
        const body = await readJsonBody(req);
        const mode =
          body?.mode === "simulacao"
            ? "simulacao"
            : body?.mode === "google_maps_web" || body?.mode === "google_places"
              ? "google_maps_web"
              : "auto";
        const result = await runProspectingBatch({
          db,
          playbook,
          mode,
          niche: String(body?.niche || "barbearia").trim(),
          city: String(body?.city || "").trim(),
          limit: Number(body?.limit ?? config.prospectDailyTarget ?? playbook?.guardrails?.limite_prospeccao_dia_max ?? 10),
          query: String(body?.query || "").trim(),
          chromiumExecutablePath: config.chromiumExecutablePath || "",
          provider,
          geminiApiKey: config.geminiApiKey || "",
          geminiModel: config.geminiModel || "gemini-3.5-flash-lite",
          workspaceRoot: config.rootDir,
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (method === "POST" && pathname === "/api/pipeline/run-batch") {
        const settings = getAutomationSettings(db);
        if (settings.globalPaused) {
          sendJson(res, 423, {
            ok: false,
            error: "automation_paused",
            message: settings.pausedReason || "Automação pausada globalmente.",
          });
          return;
        }
        const body = await readJsonBody(req);
        const mode = body?.mode === "simulacao" ? "simulacao" : "google_maps_web";
        const result = await runProspectBuildAndPublishBatch({
          db,
          playbook,
          config,
          provider,
          mode,
          niche: String(body?.niche || "barbearia").trim(),
          city: String(body?.city || "").trim(),
          limit: Number(body?.limit ?? config.prospectDailyTarget ?? playbook?.guardrails?.limite_prospeccao_dia_max ?? 10),
          publishCloudflare: Boolean(config.autoPublishCloudflare) && body?.publishCloudflare !== false,
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (method === "POST" && pathname === "/api/leads/audit-whatsapp") {
        const result = await auditLeadsWhatsApp({
          db,
          provider,
          workspaceRoot: config.rootDir,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/api/prospect/runs") {
        const niche = url.searchParams.get("niche") || "";
        sendJson(res, 200, { ok: true, runs: listProspectingRuns(db, 30, { niche }) });
        return;
      }

      if (method === "GET" && pathname === "/api/handoffs") {
        const niche = url.searchParams.get("niche") || "";
        sendJson(res, 200, { ok: true, handoffs: listHandoffs(db, { niche }) });
        return;
      }

      if (method === "GET" && pathname === "/api/blocklist") {
        sendJson(res, 200, { ok: true, blocklist: listBlocklist(db) });
        return;
      }

      const unblockMatch = pathname.match(/^\/api\/blocklist\/(\d+)$/);
      if (method === "DELETE" && unblockMatch) {
        removeFromBlocklist(db, Number(unblockMatch[1]));
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === "GET" && pathname === "/api/logs") {
        const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") || 80)));
        sendJson(res, 200, { ok: true, logs: listAuditLogs(db, limit) });
        return;
      }

      if (method === "GET" && pathname === "/api/config/whatsapp") {
        const providerHealth = await provider.healthCheck();
        const hasSession =
          typeof provider.hasSavedSession === "function" ? provider.hasSavedSession() : false;
        const playwrightPath = resolveChromiumExecutablePath({
          PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: config.chromiumExecutablePath || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        });
        const checklist = [
          {
            key: "prospector_free",
            label: "Prospecção gratuita (Google Maps Web / Playwright)",
            ok: Boolean(playwrightPath),
            detail: playwrightPath
              ? `Chromium pronto (${playwrightPath}) — 100% gratuito, sem chave paga`
              : "Chromium não encontrado no ambiente",
          },
          {
            key: "provider_mode",
            label: "Provedor WhatsApp configurado",
            ok: true,
            detail:
              provider.mode === "baileys"
                ? "Baileys Nativo (@whiskeysockets/baileys) no Node.js"
                : "Modo Simulação Local (mock seguro)",
          },
          {
            key: "session_status",
            label: "Sessão WhatsApp (./auth_info)",
            ok: provider.mode === "mock" ? true : providerHealth.state === "open",
            detail:
              provider.mode === "mock"
                ? "Simulado localmente"
                : `Estado: ${providerHealth.state} | Sessão salva: ${hasSession ? "Sim" : "Não"}`,
          },
          {
            key: "approval_gate",
            label: "Aprovação humana obrigatória antes do 1º envio",
            ok: playbook?.guardrails?.aprovacao_humana_obrigatoria !== false,
            detail: "Nenhum 1º contato sai sem sua aprovação manual",
          },
          {
            key: "cooldown_global",
            label: "Trava anti-bloqueio entre mensagens",
            ok: Number(playbook?.guardrails?.intervalo_minimo_segundos_envio ?? 45) >= 30,
            detail: `Intervalo mínimo global: ${playbook?.guardrails?.intervalo_minimo_segundos_envio ?? 45}s`,
          },
          {
            key: "real_send_lock",
            label: "Trava de segurança contra disparos acidentais",
            ok: true,
            detail: provider.allowRealSend
              ? "ALLOW_REAL_WHATSAPP_SEND=true (disparo real liberado)"
              : "ALLOW_REAL_WHATSAPP_SEND=false (envios reais bloqueados)",
          },
        ];

        sendJson(res, 200, {
          ok: true,
          providerMode: provider.mode,
          allowRealSend: Boolean(provider.allowRealSend),
          state: providerHealth.state || "disconnected",
          connectedUser: providerHealth.connectedUser || null,
          hasSavedSession: hasSession,
          authDir: config.baileysAuthDir,
          geminiConfigured: Boolean(config.geminiApiKey),
          playwrightProspectorReady: Boolean(playwrightPath),
          prospectMode: config.prospectMode || "google_maps_web",
          cloudflareConfigured: Boolean(config.cloudflareApiToken && config.cloudflareAccountId),
          handoffWhatsAppConfigured: Boolean(config.handoffWhatsApp),
          dashboardAuthConfigured: Boolean(config.dashboardAuthToken),
          providerHealth,
          guardrails: playbook?.guardrails ?? {},
          checklist,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/whatsapp/test-connection") {
        const health = await provider.healthCheck();
        sendJson(res, 200, {
          ok: Boolean(health.ok),
          health,
          allowRealSend: Boolean(provider.allowRealSend),
        });
        return;
      }

      if (method === "POST" && (pathname === "/api/whatsapp/connect" || pathname === "/api/evolution/setup")) {
        const qr = await provider.getQrCode(15000);
        sendJson(res, 200, { ok: true, mode: provider.mode, qr });
        return;
      }

      if (method === "GET" && pathname === "/api/whatsapp/qr") {
        const health = await provider.healthCheck();
        sendJson(res, 200, {
          ok: true,
          mode: provider.mode,
          state: health.state || "disconnected",
          connectedUser: health.connectedUser || null,
          base64: provider.latestQrDataUrl || null,
          lastError: health.lastError || null,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/whatsapp/disconnect") {
        const body = await readJsonBody(req);
        const result = await provider.disconnect({ clearSession: Boolean(body?.clearSession) });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      const leadMsgMatch = pathname.match(/^\/api\/leads\/([^/]+)\/messages$/);
      if (method === "GET" && leadMsgMatch) {
        const leadId = decodeURIComponent(leadMsgMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        sendJson(res, 200, { ok: true, lead, messages: getMessages(db, leadId, 100) });
        return;
      }

      if (method === "POST" && pathname === "/api/proposals/refresh-pending") {
        const result = await refreshPendingProposals({ db, playbook, config });
        sendJson(res, 200, result);
        return;
      }

      const proposalMatch = pathname.match(/^\/api\/leads\/([^/]+)\/proposal$/);
      if (method === "POST" && proposalMatch) {
        const leadId = decodeURIComponent(proposalMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const pkg = lead.niche === "delivery" ? "cardapio_digital" : "site_profissional";
        const action = String(body?.action || "save");
        const dossie = loadLeadDossie(config.rootDir, lead);
        const proposalText =
          typeof body?.proposal_text === "string" && body.proposal_text.trim()
            ? body.proposal_text.trim()
            : buildPersonalizedProposal(lead, dossie, playbook, pkg);

        const patch = {
          proposal_package: pkg,
          proposal_text: proposalText,
        };
        if (action === "approve") {
          patch.proposal_status = "aprovada";
          patch.proposal_approved_at = new Date().toISOString();
          addAuditLog(db, {
            level: "info",
            category: "proposta",
            lead_id: leadId,
            message: `Proposta aprovada para envio (${pkg}).`,
          });
        } else if (action === "reject") {
          patch.proposal_status = "rejeitada";
          addAuditLog(db, {
            level: "info",
            category: "proposta",
            lead_id: leadId,
            message: "Proposta rejeitada/mantida em revisão.",
          });
        } else {
          patch.proposal_status = lead.proposal_status === "aprovada" ? "aprovada" : "pendente_aprovacao";
        }

        const updated = updateLeadState(db, leadId, patch);
        sendJson(res, 200, { ok: true, lead: updated });
        return;
      }

      const regenMatch = pathname.match(/^\/api\/leads\/([^/]+)\/proposal\/regenerate$/);
      if (method === "POST" && regenMatch) {
        const leadId = decodeURIComponent(regenMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const pkg = lead.niche === "delivery" ? "cardapio_digital" : "site_profissional";
        const dossie = loadLeadDossie(config.rootDir, lead);
        const copyRes = await generateCopywriterMessage({
          db,
          lead,
          dossie,
          playbook,
          workspaceRoot: config.rootDir,
          geminiApiKey: config.geminiApiKey || "",
          geminiModel: config.geminiModel || "gemini-3.5-flash-lite",
        });
        const updated = updateLeadState(db, leadId, {
          proposal_package: pkg,
          proposal_text: copyRes.text,
          proposal_status: "pendente_aprovacao",
          copy_generated_at: new Date().toISOString(),
        });
        sendJson(res, 200, { ok: true, source: copyRes.source, lead: updated });
        return;
      }

      if (method === "POST" && pathname === "/api/demos/regenerate-all") {
        const body = await readJsonBody(req);
        const result = await regenerateAllDemosAndProposals({
          db,
          playbook,
          config,
          publishCloudflare: Boolean(config.autoPublishCloudflare) && body?.publishCloudflare !== false,
        });
        sendJson(res, 200, result);
        return;
      }

      const slugDeployMatch = pathname.match(/^\/api\/demos\/([^/]+)\/deploy$/);
      if (method === "POST" && slugDeployMatch) {
        const slug = decodeURIComponent(slugDeployMatch[1]);
        const body = await readJsonBody(req);
        const dryRun = Boolean(body?.dryRun);
        if (!dryRun && !config.autoPublishCloudflare) {
          sendJson(res, 403, {
            ok: false,
            error: "auto_publish_disabled",
            message: "Publicação na Cloudflare desabilitada (AUTO_PUBLISH_CLOUDFLARE=false).",
          });
          return;
        }
        const result = await publishDemoToCloudflarePages({
          db,
          workspaceRoot: config.rootDir,
          slug,
          apiToken: config.cloudflareApiToken || "",
          accountId: config.cloudflareAccountId || "",
          dryRun,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const demoGenMatch = pathname.match(/^\/api\/leads\/([^/]+)\/demo\/generate$/);
      if (method === "POST" && demoGenMatch) {
        const leadId = decodeURIComponent(demoGenMatch[1]);
        const result = await buildDemoForLead({
          db,
          workspaceRoot: config.rootDir,
          leadId,
          playbook,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const demoPubMatch = pathname.match(/^\/api\/leads\/([^/]+)\/demo\/publish$/);
      if (method === "POST" && demoPubMatch) {
        const leadId = decodeURIComponent(demoPubMatch[1]);
        const body = await readJsonBody(req);
        const dryRun = body?.dryRun !== false;
        if (!dryRun && !config.autoPublishCloudflare) {
          sendJson(res, 403, {
            ok: false,
            error: "auto_publish_disabled",
            message: "Publicação na Cloudflare desabilitada (AUTO_PUBLISH_CLOUDFLARE=false).",
          });
          return;
        }
        const result = await publishDemoToCloudflarePages({
          db,
          workspaceRoot: config.rootDir,
          leadId,
          apiToken: config.cloudflareApiToken || "",
          accountId: config.cloudflareAccountId || "",
          dryRun,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const togglePauseMatch = pathname.match(/^\/api\/leads\/([^/]+)\/toggle-pause$/);
      if (method === "POST" && togglePauseMatch) {
        const leadId = decodeURIComponent(togglePauseMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const updated = updateLeadState(db, leadId, { bot_paused: !lead.bot_paused });
        sendJson(res, 200, { ok: true, lead: updated });
        return;
      }

      const outreachMatch = pathname.match(/^\/api\/leads\/([^/]+)\/(?:outreach|send)$/);
      if (method === "POST" && outreachMatch) {
        const leadId = decodeURIComponent(outreachMatch[1]);
        const body = await readJsonBody(req);
        const wantsForce = body?.force === true;
        const wantsSkipCooldown = body?.skipCooldown === true;
        if (wantsForce || wantsSkipCooldown) {
          const authed = isAuthorizedRequest(req, config);
          const simulationOnly = provider.mode === "mock" && !provider.allowRealSend;
          const bypassed = [
            ...(wantsForce ? ["horario_comercial", "teto_diario"] : []),
            ...(wantsSkipCooldown ? ["cooldown_entre_envios"] : []),
          ];
          // Overrides need a valid token; without a configured token they are only
          // tolerated in pure simulation (mock provider, real send disabled).
          if (!authed && !(simulationOnly && !config.dashboardAuthToken)) {
            addAuditLog(db, {
              level: "warn",
              category: "guardrail_override_denied",
              lead_id: leadId,
              message: "Tentativa de contornar travas de envio sem autenticacao valida.",
              details: { bypassed, provider: provider.mode },
            });
            sendJson(res, 403, {
              ok: false,
              error: "override_requires_auth",
              message: "force/skipCooldown exigem DASHBOARD_AUTH_TOKEN valido.",
            });
            return;
          }
          addAuditLog(db, {
            level: "warn",
            category: "guardrail_override",
            lead_id: leadId,
            message: `Travas contornadas no envio: ${bypassed.join(", ")}`,
            details: { bypassed, authenticated: authed, provider: provider.mode },
          });
        }
        const result = await startLeadOutreach({
          db,
          provider,
          playbook,
          workspaceRoot: config.rootDir,
          leadId,
          force: wantsForce,
          skipCooldown: wantsSkipCooldown,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const manualReplyMatch = pathname.match(/^\/api\/leads\/([^/]+)\/manual-reply$/);
      if (method === "POST" && manualReplyMatch) {
        const leadId = decodeURIComponent(manualReplyMatch[1]);
        const body = await readJsonBody(req);
        const result = await sendManualMessage({
          db,
          provider,
          playbook,
          leadId,
          text: body?.text,
          author: playbook?.vendedor || "Denny",
          workspaceRoot: config.rootDir,
        });
        const status = result.ok ? 200 : result.statusCode || (result.error === "real_send_disabled" ? 403 : 400);
        sendJson(res, status, {
          ...result,
          messages: result.ok ? getMessages(db, leadId, 100) : undefined,
        });
        return;
      }

      const outcomeMatch = pathname.match(/^\/api\/leads\/([^/]+)\/outcome$/);
      if (method === "POST" && outcomeMatch) {
        const leadId = decodeURIComponent(outcomeMatch[1]);
        const body = await readJsonBody(req);
        const result = closeLeadOutcome({
          db,
          leadId,
          outcome: String(body?.outcome || ""),
          valueBrl: body?.value_brl,
          notes: String(body?.notes || ""),
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const blockMatch = pathname.match(/^\/api\/leads\/([^/]+)\/block$/);
      if (method === "POST" && blockMatch) {
        const leadId = decodeURIComponent(blockMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const reason = String(body?.reason || "bloqueio_manual").trim();
        addToBlocklist(db, {
          whatsapp_digits: lead.whatsapp_digits,
          place_id: lead.place_id,
          slug: lead.id,
          nome: lead.nome,
          reason,
        });
        const updated = updateLeadState(db, leadId, {
          opt_out: true,
          bot_paused: true,
          stage: "encerrado_sem_acordo",
          closed_outcome: "sem_interesse",
          closed_at: new Date().toISOString(),
        });
        addAuditLog(db, {
          level: "info",
          category: "blocklist",
          lead_id: leadId,
          message: `Lead bloqueado manualmente: ${reason}`,
        });
        sendJson(res, 200, { ok: true, lead: updated });
        return;
      }

      const simReplyMatch = pathname.match(/^\/api\/leads\/([^/]+)\/simulate-reply$/);
      if (method === "POST" && simReplyMatch) {
        const leadId = decodeURIComponent(simReplyMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const text = String(body?.text ?? "").trim();
        if (!text) {
          sendJson(res, 400, { ok: false, error: "missing_text" });
          return;
        }
        const result = await handleIncomingMessage({
          db,
          provider,
          playbook,
          config,
          workspaceRoot: config.rootDir,
          incoming: {
            phone: lead.whatsapp_digits,
            text,
            msgId: `sim-in-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          },
        });
        sendJson(res, 200, { ok: true, result, messages: getMessages(db, leadId, 100) });
        return;
      }

      if (method === "POST" && pathname === "/webhook/evolution") {
        if (!config.enableEvolutionWebhook) {
          sendJson(res, 404, { ok: false, error: "not_found" });
          return;
        }
        const denyWebhook = (status, error, reason) => {
          addAuditLog(db, {
            level: "warn",
            category: "webhook_unauthorized",
            message: "Webhook Evolution negado.",
            details: {
              reason,
              remote: req.socket?.remoteAddress || null,
              queryAuthAttempt: url.searchParams.has("secret"),
            },
          });
          sendJson(res, status, { ok: false, error });
        };
        const expectedSecret = String(config.webhookSecret || "");
        if (expectedSecret.length < MIN_WEBHOOK_SECRET_LENGTH) {
          denyWebhook(403, "webhook_secret_not_configured", "secret_missing_or_weak");
          return;
        }
        const providedHeader = req.headers["x-webhook-secret"];
        if (typeof providedHeader !== "string" || !safeEqual(providedHeader, expectedSecret)) {
          denyWebhook(401, "unauthorized_webhook", providedHeader === undefined ? "header_missing" : "header_invalid");
          return;
        }
        const payload = await readJsonBody(req);
        const parsed = parseEvolutionWebhook(payload);
        if (parsed.ignore) {
          sendJson(res, 200, { ok: true, ignored: true, reason: parsed.reason });
          return;
        }
        const result = await handleIncomingMessage({
          db,
          provider,
          playbook,
          config,
          workspaceRoot: config.rootDir,
          incoming: parsed,
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      sendJson(res, 404, { ok: false, error: "not_found" });
    } catch (err) {
      console.error("[automation/server]", err);
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  server.requestTimeout = 10 * 60 * 1000;
  return server;
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const config = loadConfig(process.cwd());
  try {
    assertSafeStartup(config);
  } catch (err) {
    console.error(`[site-denny automation] ERRO DE SEGURANCA NA INICIALIZACAO: ${err.message}`);
    process.exit(1);
  }
  const db = initDb(config.dbPath);
  const playbook = loadPlaybook(config.playbookPath);
  const syncInfo = syncLeadsFromJson(db, config.leadsJsonPath, config.rootDir, {
    playbook,
    buildProposalFn: buildPersonalizedProposal,
  });
  let provider;
  provider = createWhatsAppProvider(config, {
    onIncomingMessage: async (incoming) => {
      await handleIncomingMessage({
        db,
        provider,
        playbook,
        config,
        workspaceRoot: config.rootDir,
        incoming,
      });
    },
  });

  if (provider.mode === "baileys" && typeof provider.hasSavedSession === "function" && provider.hasSavedSession()) {
    provider.connect().catch((err) => {
      console.warn("[baileys] auto-connect error:", err.message);
    });
  }

  const pipelineWorker = startPipelineWorker({
    db,
    provider,
    playbook,
    config,
    intervalMs: config.pipelineIntervalMs,
  });

  const server = createAutomationServer({ config, db, provider, playbook, pipelineWorker });
  const listenHost = config.host || "127.0.0.1";
  server.listen(config.port, listenHost, () => {
    console.log(
      `[site-denny automation] http://${listenHost}:${config.port} | provider=${provider.mode} | allowRealSend=${provider.allowRealSend} | pipeline=${config.pipelineIntervalMs}ms | leads=${syncInfo.total}`
    );
  });

  const shutdown = () => {
    pipelineWorker.stop();
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "playwright-core";
import {
  addAuditLog,
  addToBlocklist,
  countOutreachToday,
  countProspectedToday,
  getAutomationSettings,
  getDashboardMetrics,
  getLeadById,
  getLeadSiteContent,
  getLeadSiteSource,
  getMessages,
  initDb,
  listAuditLogs,
  listBlocklist,
  listHandoffs,
  listLeadSiteContentHistory,
  listLeadSiteSources,
  listLeads,
  listProspectingRuns,
  removeFromBlocklist,
  resetConsecutiveErrors,
  resetSimulatedOutreachForLead,
  restoreLeadSiteContentRevision,
  saveLeadSiteContent,
  setSetting,
  syncLeadsFromJson,
  updateLeadState,
  upsertLeadSiteSource,
} from "./db.mjs";
import { loadConfig } from "./env.mjs";
import { collectAppBarberData, computeSourceDivergences, syncAppBarberAssetsToDossier, validateAppBarberUrl } from "./appbarber.mjs";

function detectAppBarberUrlForLead(lead = {}, editableContent = null) {
  const explicit = [
    editableContent?.booking?.appbarberUrl,
    lead?.external_booking_url,
    lead?.appbarber_url,
    lead?.website,
  ].filter(Boolean);
  for (const cand of explicit) {
    const v = validateAppBarberUrl(cand, { allowPrivateRemoteInTest: true });
    if (v.ok && /appbarber\.com\.br/i.test(v.host)) return v.url;
  }
  const motivo = String(lead?.motivo_selecao || "");
  const m = motivo.match(/https?:\/\/(?:[a-z0-9-]+\.)*appbarber\.com\.br\/[^\s"'<>)]+/i)
    || motivo.match(/(?:sites\.)?appbarber\.com\.br\/[a-z0-9_-]+/i);
  if (m) {
    const v = validateAppBarberUrl(m[0], { allowPrivateRemoteInTest: true });
    if (v.ok) return v.url;
  }
  return "";
}
import { buildBarbeariaPreviewPayload } from "./builders/barbearia.mjs";
import {
  detectModifiedLockedFields,
  invalidateCustomDomainVerificationIfChanged,
  mergeWithLockedFields,
  normalizeCustomDomainUrl,
  normalizeEditableContent,
  normalizeLockedFields,
  normalizeSeoConfig,
  resolveVerifiedIndexability,
  validateEditableContentPayload,
} from "./editorial-v3.mjs";
import { buildSeoBundle } from "./seo/seo-engine.mjs";
import { verifyCustomDomainOwnership } from "./seo/domain-verifier.mjs";
import { buildDemoForLead, publishDemoToCloudflarePages, resolveLeadAndDemoDir, validatePublishTargetDir } from "./demo-builder.mjs";
import { normalizeArtDirection, selectBarbeariaArtDirection } from "./art-direction.mjs";
import {
  applyIntelReview,
  collectInstagramIntel,
  confirmInstagramProfile,
  deleteIntelAssets,
  discoverInstagramCandidatesForLead,
  importManualIntelMedia,
  loadIntelDossier,
  manageInstagramDiscoveryCandidates,
  normalizeInstagramProfile,
  saveIntelDossier,
  validateAndNormalizeInstagramInput,
} from "./barbearia-intel.mjs";
import { isProtectedSiteFolder, isSafeDemoSegment, sanitizeWorkerName } from "./builders/shared.mjs";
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
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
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

async function readRawBodyBuffer(req, maxBytes = 85 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error("Request body too large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseMultipartFormData(rawBuffer, contentTypeHeader) {
  const boundaryMatch = String(contentTypeHeader || "").match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new Error("missing_multipart_boundary");
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const delim = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = [];

  let pos = rawBuffer.indexOf(delim);
  while (pos !== -1) {
    const afterDelim = pos + delim.length;
    if (rawBuffer[afterDelim] === 45 && rawBuffer[afterDelim + 1] === 45) break;
    const partStart = rawBuffer[afterDelim] === 13 && rawBuffer[afterDelim + 1] === 10 ? afterDelim + 2 : afterDelim + 1;
    const nextPos = rawBuffer.indexOf(delim, partStart);
    if (nextPos === -1) break;

    let partEnd = nextPos;
    if (rawBuffer[partEnd - 2] === 13 && rawBuffer[partEnd - 1] === 10) partEnd -= 2;
    else if (rawBuffer[partEnd - 1] === 10) partEnd -= 1;

    const headerSep = rawBuffer.indexOf(Buffer.from("\r\n\r\n"), partStart);
    if (headerSep !== -1 && headerSep < partEnd) {
      const headerStr = rawBuffer.slice(partStart, headerSep).toString("utf8");
      const bodyBuf = rawBuffer.slice(headerSep + 4, partEnd);
      const dispLine = headerStr.split(/\r?\n/).find((l) => /^content-disposition:/i.test(l)) || "";
      const nameMatch = dispLine.match(/\bname="([^"]+)"/i);
      const fileMatch = dispLine.match(/\bfilename="([^"]*)"/i);
      const fieldName = nameMatch?.[1] || "";

      if (fileMatch) {
        files.push({
          fieldName,
          filename: fileMatch[1],
          buffer: bodyBuf,
        });
      } else if (fieldName) {
        fields[fieldName] = bodyBuf.toString("utf8").trim();
      }
    }
    pos = nextPos;
  }

  return { fields, files };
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
  const pendingManualPublishes = new Map();
  const activeManualPublishes = new Set();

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
          const isUploadRoute = method === "POST" && /^\/api\/leads\/[^/]+\/(?:intel|assets)\/upload$/.test(pathname);
          const validType = ct.includes("application/json") || (isUploadRoute && ct.includes("multipart/form-data"));
          if (!validType) {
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

      if (method === "POST" && pathname === "/api/config/safe-mode") {
        const body = await readJsonBody(req);
        const nextAllowRealSend = body?.allowRealSend === true;
        provider.allowRealSend = nextAllowRealSend;
        config.allowRealWhatsappSend = nextAllowRealSend;
        addAuditLog(db, {
          level: nextAllowRealSend ? "warn" : "info",
          category: "safe_mode_toggle",
          message: nextAllowRealSend
            ? "Modo Real ativado na sessão do painel (envio individual liberado)."
            : "Modo Seguro ativado (envios reais bloqueados).",
          details: { allowRealSend: nextAllowRealSend, provider: provider.mode },
        });
        sendJson(res, 200, {
          ok: true,
          allowRealSend: Boolean(provider.allowRealSend),
          mode: provider.mode,
          message: nextAllowRealSend
            ? "Modo Real ativo nesta sessão: envios individuais serão entregues no WhatsApp conectado."
            : "Modo Seguro ativo: nenhuma mensagem real será enviada ao WhatsApp.",
        });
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
          message:
            health.state === "open"
              ? `WhatsApp conectado (${health.connectedUser || "sessão ativa"}).`
              : provider.latestQrDataUrl
                ? "Escaneie este QR Code no WhatsApp (Aparelhos conectados)."
                : health.lastError || "Aguardando QR Code do WhatsApp...",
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
        const inferredArtDirection = selectBarbeariaArtDirection({ lead: { ...lead, art_direction: null } }).key;
        sendJson(res, 200, { ok: true, lead, messages: getMessages(db, leadId, 100), inferredArtDirection });
        return;
      }

      if (method === "POST" && pathname === "/api/proposals/refresh-pending") {
        const result = await refreshPendingProposals({ db, playbook, config });
        sendJson(res, 200, result);
        return;
      }

      const mapAssetRoleToDossier = (roleRaw = "") => {
        const role = String(roleRaw || "").trim().toLowerCase();
        if (role === "hero") return { role: "hero", category: "ambiente", slot: "hero" };
        if (role === "logo") return { role: "logo", category: "logo", slot: "" };
        if (role === "product" || role === "produtos") return { role: "product", category: "produtos", slot: "" };
        if (role === "team" || role === "equipe") return { role: "team", category: "equipe", slot: "" };
        if (role === "location" || role === "estrutura") return { role: "location", category: "ambiente", slot: "experience" };
        return { role: "gallery", category: "cortes", slot: "" };
      };

      const bindPhotoToLeadContent = ({ leadObj, role, targetIndex, photoId, caption = "" }) => {
        if (role !== "product" && role !== "team") {
          return null;
        }
        const existingRecord = getLeadSiteContent(db, leadObj.id);
        const content = normalizeEditableContent(existingRecord?.content || {});
        const mediaUrl = `/api/leads/${encodeURIComponent(leadObj.id)}/intel/media/${encodeURIComponent(photoId)}`;
        const enhancedSrc = `./assets/enhanced/${role === "product" ? "products" : "team"}-${photoId}-desktop.jpg`;
        let idx = Number(targetIndex);

        if (role === "product") {
          if (!Number.isInteger(idx) || idx < 0) {
            const alreadyIdx = content.products.findIndex((p) => (p.photoSrc && p.photoSrc.includes(photoId)) || (p.imageUrl && p.imageUrl.includes(photoId)));
            if (alreadyIdx >= 0) {
              idx = alreadyIdx;
            } else {
              const emptyIdx = content.products.findIndex((p) => !p.photoSrc && !p.imageUrl);
              idx = emptyIdx >= 0 ? emptyIdx : content.products.length;
            }
          }
          while (content.products.length <= idx) {
            content.products.push({
              id: `prod-${content.products.length + 1}`,
              name: caption ? String(caption).trim().slice(0, 60) : `Produto ${content.products.length + 1}`,
              description: "",
              category: "Cuidados",
              price: 0,
              photoSrc: "",
              imageUrl: "",
              hidden: false,
              order: content.products.length,
              source: "manual",
            });
          }
          content.products[idx] = {
            ...content.products[idx],
            photoSrc: enhancedSrc,
            imageUrl: mediaUrl,
          };
          content.lockedFields = { ...content.lockedFields, products: true };
        } else if (role === "team") {
          if (!Number.isInteger(idx) || idx < 0) {
            const alreadyIdx = content.team.findIndex((t) => (t.photoSrc && t.photoSrc.includes(photoId)) || (t.imageUrl && t.imageUrl.includes(photoId)));
            if (alreadyIdx >= 0) {
              idx = alreadyIdx;
            } else {
              const emptyIdx = content.team.findIndex((t) => !t.photoSrc && !t.imageUrl);
              idx = emptyIdx >= 0 ? emptyIdx : content.team.length;
            }
          }
          while (content.team.length <= idx) {
            content.team.push({
              id: `pro-${content.team.length + 1}`,
              name: caption ? String(caption).trim().slice(0, 60) : `Barbeiro ${content.team.length + 1}`,
              role: "Profissional da equipe",
              bio: "",
              photoSrc: "",
              imageUrl: "",
              hidden: false,
              order: content.team.length,
              source: "manual",
            });
          }
          content.team[idx] = {
            ...content.team[idx],
            photoSrc: enhancedSrc,
            imageUrl: mediaUrl,
          };
          content.lockedFields = { ...content.lockedFields, team: true };
        }
        return saveLeadSiteContent(db, { leadId: leadObj.id, content, updatedBy: "admin" });
      };

      const assetsUploadMatch = pathname.match(/^\/api\/leads\/([^/]+)\/assets\/upload$/);
      if (method === "POST" && assetsUploadMatch) {
        const leadId = decodeURIComponent(assetsUploadMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const sitesRoot = path.resolve(config.rootDir, "sites");
        const resolvedDemoDir = path.resolve(demoDir);
        const relDemo = path.relative(sitesRoot, resolvedDemoDir);
        const folderName = relDemo.split(path.sep)[0] || "";
        if (
          !relDemo ||
          relDemo.startsWith("..") ||
          path.isAbsolute(relDemo) ||
          relDemo.includes(path.sep) ||
          !isSafeDemoSegment(folderName)
        ) {
          sendJson(res, 400, { ok: false, error: "invalid_demo_path" });
          return;
        }
        if (isProtectedSiteFolder(folderName)) {
          sendJson(res, 403, { ok: false, error: "protected_site_folder" });
          return;
        }

        const ct = String(req.headers["content-type"] || "").toLowerCase();
        let filesToImport = [];
        let roleRaw = "gallery";
        let targetIndex = -1;
        let defaultOrigin = "manual_import";

        try {
          if (ct.includes("multipart/form-data")) {
            const rawBuf = await readRawBodyBuffer(req);
            const parsed = parseMultipartFormData(rawBuf, req.headers["content-type"]);
            roleRaw = parsed.fields.role || parsed.fields.category || "gallery";
            targetIndex = parsed.fields.targetIndex !== undefined && parsed.fields.targetIndex !== ""
              ? Number(parsed.fields.targetIndex)
              : -1;
            defaultOrigin = parsed.fields.origin || "manual_import";
            filesToImport = parsed.files.map((f) => ({
              filename: f.filename,
              buffer: f.buffer,
            }));
          } else {
            const body = await readJsonBody(req, 32 * 1024 * 1024);
            roleRaw = body?.role || body?.category || "gallery";
            targetIndex = body?.targetIndex !== undefined && body?.targetIndex !== ""
              ? Number(body.targetIndex)
              : -1;
            defaultOrigin = body?.origin || "manual_import";
            filesToImport = (Array.isArray(body?.files) ? body.files : []).map((f) => ({
              filename: f?.filename || "upload.png",
              buffer: Buffer.from(String(f?.dataBase64 || ""), "base64"),
            }));
          }
        } catch (err) {
          sendJson(res, 400, { ok: false, error: "invalid_upload_payload", message: err.message });
          return;
        }

        const mapped = mapAssetRoleToDossier(roleRaw);
        const trimmedFiles = [];
        for (const f of filesToImport) {
          let buf = f.buffer;
          if (Buffer.isBuffer(buf) && buf.length > 0) {
            try {
              const out = await sharp(buf).trim({ threshold: 18 }).toBuffer();
              if (Buffer.isBuffer(out) && out.length > 0) buf = out;
            } catch {
              // safe fallback to original buffer
            }
          }
          trimmedFiles.push({
            filename: f.filename,
            buffer: buf,
            category: mapped.category,
            origin: defaultOrigin,
          });
        }

        const result = await importManualIntelMedia({
          lead,
          demoDir: resolvedDemoDir,
          files: trimmedFiles,
          defaultCategory: mapped.category,
          defaultOrigin,
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }

        const firstPhoto = Array.isArray(result.imported) && result.imported.length > 0
          ? result.imported[0]
          : null;
        if (Array.isArray(result.imported) && result.imported.length > 0) {
          await applyIntelReview({
            demoDir: resolvedDemoDir,
            photoUpdates: result.imported.map((item, idx) => ({
              id: item.id,
              approved: true,
              category: mapped.category,
              slot: idx === 0 ? mapped.slot : "",
            })),
          });
        }

        let updatedEditable = null;
        const boundPhotoId = firstPhoto?.id || (Array.isArray(result.duplicates) && result.duplicates[0]?.sha256 ? `photo-${result.duplicates[0].sha256.slice(0, 10)}` : "");
        if (mapped.role === "product" || mapped.role === "team") {
          if (Number.isInteger(targetIndex) && targetIndex >= 0 && boundPhotoId) {
            const saved = bindPhotoToLeadContent({
              leadObj: lead,
              role: mapped.role,
              targetIndex,
              photoId: boundPhotoId,
              caption: firstPhoto?.caption || "",
            });
            updatedEditable = saved?.content || null;
          } else if (Array.isArray(result.imported) && result.imported.length > 0) {
            for (const item of result.imported) {
              const saved = bindPhotoToLeadContent({
                leadObj: lead,
                role: mapped.role,
                targetIndex: -1,
                photoId: item.id,
                caption: item.caption || "",
              });
              updatedEditable = saved?.content || updatedEditable;
            }
          } else if (boundPhotoId) {
            const saved = bindPhotoToLeadContent({
              leadObj: lead,
              role: mapped.role,
              targetIndex: -1,
              photoId: boundPhotoId,
            });
            updatedEditable = saved?.content || null;
          }
        }

        addAuditLog(db, {
          level: "info",
          category: "assets_upload",
          lead_id: leadId,
          message: `Upload universal (${mapped.role}${targetIndex >= 0 ? `#${targetIndex}` : ""}): ${result.importedCount} importada(s).`,
        });
        sendJson(res, 200, {
          ...result,
          role: mapped.role,
          targetIndex: targetIndex >= 0 ? targetIndex : null,
          photoId: boundPhotoId || null,
          editable: updatedEditable,
        });
        return;
      }

      const assetsAssignMatch = pathname.match(/^\/api\/leads\/([^/]+)\/assets\/assign$/);
      if (method === "POST" && assetsAssignMatch) {
        const leadId = decodeURIComponent(assetsAssignMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const photoId = String(body?.photoId || "").trim();
        if (!photoId) {
          sendJson(res, 400, { ok: false, error: "missing_photo_id" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const dossier = loadIntelDossier(demoDir);
        const exists = (dossier?.photos || []).some((p) => p.id === photoId);
        if (!exists) {
          sendJson(res, 404, { ok: false, error: "photo_not_found" });
          return;
        }

        const mapped = mapAssetRoleToDossier(body?.role || "gallery");
        const targetIndex = body?.targetIndex !== undefined && body?.targetIndex !== ""
          ? Number(body.targetIndex)
          : -1;

        const updatedDossier = await applyIntelReview({
          demoDir,
          photoUpdates: [{
            id: photoId,
            approved: true,
            rejected: false,
            category: mapped.category,
            slot: mapped.slot,
          }],
        });

        let updatedEditable = null;
        if (mapped.role === "product" || mapped.role === "team") {
          const photoObj = (updatedDossier?.photos || []).find((p) => p.id === photoId);
          const saved = bindPhotoToLeadContent({
            leadObj: lead,
            role: mapped.role,
            targetIndex: Number.isInteger(targetIndex) && targetIndex >= 0 ? targetIndex : -1,
            photoId,
            caption: photoObj?.caption || "",
          });
          updatedEditable = saved?.content || null;
        }

        addAuditLog(db, {
          level: "info",
          category: "assets_assign",
          lead_id: leadId,
          message: `Foto ${photoId} atribuída para ${mapped.role}${targetIndex >= 0 ? `#${targetIndex}` : ""}.`,
        });
        sendJson(res, 200, {
          ok: true,
          photoId,
          role: mapped.role,
          targetIndex: targetIndex >= 0 ? targetIndex : null,
          dossier: updatedDossier,
          editable: updatedEditable,
        });
        return;
      }

      const assetsDeleteMatch = pathname.match(/^\/api\/leads\/([^/]+)\/assets\/delete$/);
      if (method === "POST" && assetsDeleteMatch) {
        const leadId = decodeURIComponent(assetsDeleteMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const sitesRoot = path.resolve(config.rootDir, "sites");
        const resolvedDemoDir = path.resolve(demoDir);
        const relDemo = path.relative(sitesRoot, resolvedDemoDir);
        const folderName = relDemo.split(path.sep)[0] || "";
        if (!relDemo || relDemo.startsWith("..") || path.isAbsolute(relDemo) || relDemo.includes(path.sep) || !isSafeDemoSegment(folderName)) {
          sendJson(res, 400, { ok: false, error: "invalid_demo_path" });
          return;
        }
        if (isProtectedSiteFolder(folderName)) {
          sendJson(res, 403, { ok: false, error: "protected_site_folder" });
          return;
        }

        const body = await readJsonBody(req);
        const assetIds = Array.isArray(body?.assetIds) ? body.assetIds : [];
        const pruneUnapproved = body?.pruneUnapproved === true;
        if (!pruneUnapproved && assetIds.length === 0) {
          sendJson(res, 400, { ok: false, error: "missing_asset_ids_or_prune_flag" });
          return;
        }

        const dossier = loadIntelDossier(resolvedDemoDir);
        const existingContent = normalizeEditableContent(getLeadSiteContent(db, leadId)?.content || {});
        const protectedPhotoIds = new Set();
        for (const p of dossier?.photos || []) {
          if (p.approved === true) protectedPhotoIds.add(p.id);
          if (p.slot === "hero" || p.slot === "experience" || p.category === "logo") {
            if (p.approved === true) protectedPhotoIds.add(p.id);
          }
          for (const pr of existingContent.products || []) {
            if (!pr.hidden && ((pr.photoSrc && pr.photoSrc.includes(p.id)) || (pr.imageUrl && pr.imageUrl.includes(p.id)))) {
              protectedPhotoIds.add(p.id);
            }
          }
          for (const tm of existingContent.team || []) {
            if (!tm.hidden && ((tm.photoSrc && tm.photoSrc.includes(p.id)) || (tm.imageUrl && tm.imageUrl.includes(p.id)))) {
              protectedPhotoIds.add(p.id);
            }
          }
        }

        const delResult = deleteIntelAssets({
          demoDir: resolvedDemoDir,
          assetIds,
          pruneUnapproved,
          protectedPhotoIds: Array.from(protectedPhotoIds),
        });
        if (!delResult.ok) {
          sendJson(res, 404, delResult);
          return;
        }

        addAuditLog(db, {
          level: "info",
          category: "assets_delete",
          lead_id: leadId,
          message: `Exclusão de mídias (${pruneUnapproved ? "limpar não aprovadas" : "individual"}): ${delResult.deletedCount} removida(s).`,
        });
        sendJson(res, 200, delResult);
        return;
      }

      const productsRemoveMatch = pathname.match(/^\/api\/leads\/([^/]+)\/products\/remove$/);
      if (method === "POST" && productsRemoveMatch) {
        const leadId = decodeURIComponent(productsRemoveMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const sitesRoot = path.resolve(config.rootDir, "sites");
        const resolvedDemoDir = path.resolve(demoDir);
        const relDemo = path.relative(sitesRoot, resolvedDemoDir);
        const folderName = relDemo.split(path.sep)[0] || "";
        if (!relDemo || relDemo.startsWith("..") || path.isAbsolute(relDemo) || relDemo.includes(path.sep) || !isSafeDemoSegment(folderName)) {
          sendJson(res, 400, { ok: false, error: "invalid_demo_path" });
          return;
        }
        if (isProtectedSiteFolder(folderName)) {
          sendJson(res, 403, { ok: false, error: "protected_site_folder" });
          return;
        }

        const body = await readJsonBody(req);
        const productId = String(body?.productId || "").trim();
        const photoIdArg = String(body?.photoId || "").trim();
        const photoSrcArg = String(body?.photoSrc || "").trim();
        const imageUrlArg = String(body?.imageUrl || "").trim();
        const idxArg = body?.index !== undefined && body?.index !== "" ? Number(body.index) : -1;

        const existingRecord = getLeadSiteContent(db, leadId);
        const content = normalizeEditableContent(existingRecord?.content || {});
        const refsToHide = new Set([productId, photoIdArg, photoSrcArg, imageUrlArg].filter(Boolean));
        const photoIdsToReject = new Set(photoIdArg ? [photoIdArg] : []);

        const remainingProducts = [];
        let removedCount = 0;
        content.products.forEach((p, idx) => {
          const matchesId = productId && p.id === productId;
          const matchesIdx = Number.isInteger(idxArg) && idxArg >= 0 && idx === idxArg;
          const matchesPhoto = photoIdArg && ((p.photoSrc && p.photoSrc.includes(photoIdArg)) || (p.imageUrl && p.imageUrl.includes(photoIdArg)));
          if (matchesId || matchesIdx || matchesPhoto) {
            removedCount += 1;
            if (p.id) refsToHide.add(p.id);
            if (p.photoSrc) refsToHide.add(p.photoSrc);
            if (p.imageUrl) refsToHide.add(p.imageUrl);
          } else {
            remainingProducts.push({ ...p, order: remainingProducts.length });
          }
        });

        const dossier = loadIntelDossier(resolvedDemoDir);
        if (dossier && Array.isArray(dossier.photos)) {
          let dossierChanged = false;
          for (const p of dossier.photos) {
            const refMatch = Array.from(refsToHide).some((ref) => ref === p.id || (p.id && ref.includes(p.id)));
            if (refMatch) {
              p.approved = false;
              p.autoApproved = false;
              p.manuallyReviewed = true;
              p.rejected = true;
              p.slot = "";
              if (p.category === "produtos" || p.category === "produto" || p.category === "product") {
                p.category = "outros";
              }
              photoIdsToReject.add(p.id);
              refsToHide.add(p.id);
              dossierChanged = true;
            }
          }
          if (dossierChanged) {
            dossier.updatedAt = new Date().toISOString();
            saveIntelDossier(resolvedDemoDir, dossier);
          }
        }

        const nextHidden = [...new Set([...(content.hiddenAssets || []), ...refsToHide])].slice(0, 120);
        const nextRejected = [...new Set([...(content.rejectedAssets || []), ...refsToHide, ...photoIdsToReject])].slice(0, 120);
        const nextContent = {
          ...content,
          products: remainingProducts,
          hiddenAssets: nextHidden,
          rejectedAssets: nextRejected,
          lockedFields: { ...content.lockedFields, products: true },
        };
        const saved = saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: "Produto removido definitivamente no Estúdio Visual",
          updatedBy: "admin",
        });

        addAuditLog(db, {
          level: "info",
          category: "product_remove",
          lead_id: leadId,
          message: `Produto removido definitivamente (${productId || photoIdArg || `#${idxArg}`}), ${removedCount} item(ns) removido(s).`,
        });
        sendJson(res, 200, {
          ok: true,
          removedCount,
          editable: saved.content,
          dossier,
        });
        return;
      }

      const assetsEnhanceMatch = pathname.match(/^\/api\/leads\/([^/]+)\/assets\/enhance$/);
      if (method === "POST" && assetsEnhanceMatch) {
        const leadId = decodeURIComponent(assetsEnhanceMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const sitesRoot = path.resolve(config.rootDir, "sites");
        const resolvedDemoDir = path.resolve(demoDir);
        const relDemo = path.relative(sitesRoot, resolvedDemoDir);
        const folderName = relDemo.split(path.sep)[0] || "";
        if (!relDemo || relDemo.startsWith("..") || path.isAbsolute(relDemo) || relDemo.includes(path.sep) || !isSafeDemoSegment(folderName)) {
          sendJson(res, 400, { ok: false, error: "invalid_demo_path" });
          return;
        }
        if (isProtectedSiteFolder(folderName)) {
          sendJson(res, 403, { ok: false, error: "protected_site_folder" });
          return;
        }

        const body = await readJsonBody(req);
        const photoId = String(body?.photoId || "").trim();
        if (!photoId) {
          sendJson(res, 400, { ok: false, error: "missing_photo_id" });
          return;
        }

        const dossier = loadIntelDossier(resolvedDemoDir);
        const photo = (dossier?.photos || []).find((p) => p.id === photoId);
        if (!photo) {
          sendJson(res, 404, { ok: false, error: "photo_not_found" });
          return;
        }

        const intelRawDir = path.resolve(resolvedDemoDir, "intel-raw");
        const rel = photo.rawFile || photo.localPath || "";
        const absFile = rel ? path.resolve(resolvedDemoDir, rel) : "";
        if (!absFile || !absFile.startsWith(intelRawDir + path.sep) || !fs.existsSync(absFile)) {
          sendJson(res, 404, { ok: false, error: "media_file_missing" });
          return;
        }

        const meta = await sharp(absFile).metadata();
        const enhancedDir = path.join(resolvedDemoDir, "assets", "enhanced");
        fs.mkdirSync(enhancedDir, { recursive: true });
        const enhancedWebpName = `enhanced-${photo.id}.webp`;
        const enhancedJpgName = `enhanced-${photo.id}.jpg`;
        const outWebp = path.join(enhancedDir, enhancedWebpName);
        const outJpg = path.join(enhancedDir, enhancedJpgName);

        let pipeline = sharp(absFile).rotate();
        if ((meta.width || 0) > 0 && (meta.width || 0) < 900) {
          pipeline = pipeline.resize({ width: 1000, withoutEnlargement: false });
        }
        pipeline = pipeline.normalise().sharpen({ sigma: 1.1 });

        const webpInfo = await pipeline.clone().webp({ quality: 88 }).toFile(outWebp);
        await pipeline.clone().jpeg({ quality: 90, mozjpeg: true }).toFile(outJpg);

        photo.enhancedFile = `assets/enhanced/${enhancedWebpName}`;
        photo.enhancedJpgFile = `assets/enhanced/${enhancedJpgName}`;
        photo.enhancedAt = new Date().toISOString();
        photo.width = webpInfo.width || meta.width || photo.width;
        photo.height = webpInfo.height || meta.height || photo.height;
        dossier.updatedAt = new Date().toISOString();
        saveIntelDossier(resolvedDemoDir, dossier);

        addAuditLog(db, {
          level: "info",
          category: "assets_enhance",
          lead_id: leadId,
          message: `Auto-Enhance Sharp aplicado em ${photo.id} (${photo.width}x${photo.height}).`,
        });

        sendJson(res, 200, {
          ok: true,
          photoId: photo.id,
          width: photo.width,
          height: photo.height,
          enhancedFile: photo.enhancedFile,
          enhancedUrl: `/demos/${encodeURIComponent(folderName)}/assets/enhanced/${encodeURIComponent(enhancedWebpName)}?t=${Date.now()}`,
          dossier,
        });
        return;
      }

      const previewCardMatch = pathname.match(/^\/api\/leads\/([^/]+)\/preview-card$/);
      if (method === "GET" && previewCardMatch) {
        const leadId = decodeURIComponent(previewCardMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const executablePath = resolveChromiumExecutablePath();
        if (!executablePath) {
          sendJson(res, 503, { ok: false, error: "chromium_not_found" });
          return;
        }
        const preview = await buildBarbeariaPreviewPayload({
          db,
          workspaceRoot: config.rootDir,
          lead,
        });
        let browser;
        try {
          browser = await chromium.launch({
            executablePath,
            headless: true,
            args: ["--no-sandbox", "--disable-setuid-sandbox"],
          });
          const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 1 });
          await page.setContent(preview.html, { waitUntil: "domcontentloaded", timeout: 12000 });
          await page.waitForTimeout(350);
          const pngBuffer = await page.screenshot({ type: "png", fullPage: false });
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            "Content-Type": "image/png",
            "Content-Disposition": `attachment; filename="print-whatsapp-${sanitizeWorkerName(leadId)}.png"`,
            "Cache-Control": "no-store",
          });
          res.end(pngBuffer);
          return;
        } catch (err) {
          sendJson(res, 500, { ok: false, error: "preview_card_failed", message: err?.message || "Erro ao gerar print." });
          return;
        } finally {
          if (browser) await browser.close().catch(() => {});
        }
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

      const artDirMatch = pathname.match(/^\/api\/leads\/([^/]+)\/art-direction$/);
      if (method === "POST" && artDirMatch) {
        const leadId = decodeURIComponent(artDirMatch[1]).trim();
        const existing = getLeadById(db, leadId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const rawDir = String(body?.artDirection ?? "").trim().toLowerCase();
        const nextDir = !rawDir || rawDir === "auto" ? null : normalizeArtDirection(rawDir);
        if (rawDir && rawDir !== "auto" && !nextDir) {
          sendJson(res, 400, { ok: false, error: "invalid_art_direction" });
          return;
        }
        const updated = updateLeadState(db, leadId, { art_direction: nextDir });
        const prevSite = getLeadSiteContent(db, leadId);
        const normPrev = normalizeEditableContent(prevSite?.content || {});
        const nextSiteContent = {
          ...normPrev,
          appearance: {
            ...normPrev.appearance,
            artDirection: nextDir || "",
          },
          lockedFields: {
            ...normPrev.lockedFields,
            artDirection: Boolean(nextDir),
          },
        };
        saveLeadSiteContent(db, {
          leadId,
          content: nextSiteContent,
          summary: nextDir ? `Direção de arte travada em ${nextDir}` : "Direção de arte restaurada para Automático",
          updatedBy: "admin",
        });
        addAuditLog(db, {
          leadId,
          actor: "dashboard",
          action: "art_direction_updated",
          details: { artDirection: nextDir || "auto", locked: Boolean(nextDir) },
        });
        const inferredArtDirection = selectBarbeariaArtDirection({ lead: { ...updated, art_direction: null } }).key;
        sendJson(res, 200, {
          ok: true,
          lead: updated,
          artDirection: nextDir || "auto",
          inferredArtDirection,
          lockedFields: nextSiteContent.lockedFields,
        });
        return;
      }

      const brandAccentMatch = pathname.match(/^\/api\/leads\/([^/]+)\/brand-accent$/);
      if (method === "POST" && brandAccentMatch) {
        const leadId = decodeURIComponent(brandAccentMatch[1]).trim();
        const existing = getLeadById(db, leadId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const restoreFromLogo = body?.restoreFromLogo === true;
        const rawAccent = String(body?.brandAccent || "").trim().toUpperCase();
        if (!restoreFromLogo && !/^#[0-9A-F]{6}$/.test(rawAccent)) {
          sendJson(res, 400, { ok: false, error: "invalid_brand_accent", message: "Informe uma cor hexadecimal válida (#RRGGBB)." });
          return;
        }

        const prevSite = getLeadSiteContent(db, leadId);
        const normPrev = normalizeEditableContent(prevSite?.content || {});
        const nextSiteContent = {
          ...normPrev,
          appearance: {
            ...normPrev.appearance,
            brandAccent: restoreFromLogo ? "" : rawAccent,
            paletteMode: restoreFromLogo ? "auto" : "manual",
          },
          lockedFields: {
            ...normPrev.lockedFields,
            palette: !restoreFromLogo,
          },
        };
        saveLeadSiteContent(db, {
          leadId,
          content: nextSiteContent,
          summary: restoreFromLogo ? "Paleta restaurada para extração automática da logo" : `Cor principal travada em ${rawAccent}`,
          updatedBy: "admin",
        });

        let updatedLead = updateLeadState(db, leadId, {
          brand_accent: restoreFromLogo ? "" : rawAccent,
        });

        let buildResult = null;
        if (body?.rebuild === true) {
          buildResult = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            playbook: playbook || {},
          });
          if (buildResult?.ok && buildResult.lead) {
            updatedLead = buildResult.lead;
          }
        }

        addAuditLog(db, {
          level: "info",
          category: "brand_accent_updated",
          lead_id: leadId,
          message: restoreFromLogo
            ? "Cor principal desbloqueada e restaurada a partir da logomarca."
            : `Cor principal manual travada em ${rawAccent}.`,
        });

        sendJson(res, 200, {
          ok: true,
          lead: updatedLead,
          brandAccent: updatedLead.brand_accent || rawAccent || "",
          lockedFields: nextSiteContent.lockedFields,
          buildResult,
        });
        return;
      }

      const intelGetMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel$/);
      if (method === "GET" && intelGetMatch) {
        const leadId = decodeURIComponent(intelGetMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        let dossier = loadIntelDossier(demoDir);
        let discovery = dossier?.discovery || null;
        if (url.searchParams.get("discover") === "1") {
          discovery = await discoverInstagramCandidatesForLead({
            lead,
            demoDir,
            force: url.searchParams.get("force") === "1",
            searchFetcher: config.instagramSearchFetcher || null,
            metadataFetcher: config.instagramMetadataFetcher || null,
            allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
          });
          dossier = loadIntelDossier(demoDir) || dossier;
        }
        sendJson(res, 200, { ok: true, leadId, instagram: lead.instagram || "", dossier, discovery });
        return;
      }

      const intelDiscoverMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/discover-instagram$/);
      if (method === "POST" && intelDiscoverMatch) {
        const leadId = decodeURIComponent(intelDiscoverMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const discovery = await discoverInstagramCandidatesForLead({
          lead,
          demoDir,
          force: Boolean(body?.force),
          searchFetcher: config.instagramSearchFetcher || null,
          metadataFetcher: config.instagramMetadataFetcher || null,
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });
        const dossier = loadIntelDossier(demoDir);
        addAuditLog(db, {
          level: "info",
          category: "instagram_discovery",
          lead_id: leadId,
          message: `Descoberta Instagram: ${discovery.status} (${discovery.candidates?.length || 0} candidato(s)).`,
        });
        sendJson(res, 200, { ok: true, discovery, dossier });
        return;
      }

      const intelManageMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/discovery-manage$/);
      if (method === "POST" && intelManageMatch) {
        const leadId = decodeURIComponent(intelManageMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const result = manageInstagramDiscoveryCandidates({
          lead,
          demoDir,
          action: String(body?.action || "").trim(),
          handle: String(body?.handle || "").trim(),
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        addAuditLog(db, {
          level: "info",
          category: "instagram_discovery_manage",
          lead_id: leadId,
          message: `Candidatos Instagram (${body?.action}): ${result.discovery.status} (${result.discovery.candidates?.length || 0} ativo(s)).`,
        });
        sendJson(res, 200, result);
        return;
      }


      const intelCollectMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/collect$/);
      if (method === "POST" && intelCollectMatch) {
        const leadId = decodeURIComponent(intelCollectMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);

        if (body?.clear === true) {
          const clearedLead = updateLeadState(db, leadId, { instagram: "" });
          const clearRes = confirmInstagramProfile({ lead: clearedLead, demoDir, clear: true });
          sendJson(res, 200, { ok: true, cleared: true, dossier: clearRes.dossier, lead: clearedLead });
          return;
        }

        const rawIg = String(body?.instagram || lead.instagram || "").trim();
        const validation = validateAndNormalizeInstagramInput(rawIg);
        const normalized = validation.ok ? { handle: validation.handle, url: validation.url } : null;
        if (body?.confirmOnly === true) {
          if (!validation.ok) {
            sendJson(res, 400, { ok: false, error: validation.error, message: validation.message });
            return;
          }
          const updatedLead = updateLeadState(db, leadId, { instagram: normalized.handle });
          const confRes = confirmInstagramProfile({
            lead: updatedLead,
            demoDir,
            instagramInput: rawIg,
            profileName: body?.profileName || "",
            avatarUrl: body?.avatarUrl || "",
          });
          addAuditLog(db, {
            level: "info",
            category: "instagram_confirmed",
            lead_id: leadId,
            message: `Perfil Instagram confirmado: ${normalized.handle}.`,
          });
          sendJson(res, 200, { ok: true, dossier: confRes.dossier, lead: updatedLead });
          return;
        }

        let updatedLead = lead;
        if (normalized) {
          updatedLead = updateLeadState(db, leadId, { instagram: normalized.handle });
        }
        const dossier = await collectInstagramIntel({
          lead: updatedLead,
          instagramInput: rawIg,
          demoDir,
          htmlFetcher: config.instagramHtmlFetcher || null,
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });

        // Respect lockedFields: update only unlocked editable blocks from fresh Instagram intel
        const prevSite = getLeadSiteContent(db, leadId);
        const existingEditable = normalizeEditableContent(prevSite?.content || {});
        const incomingAuto = {};
        if (dossier?.profile?.handle && !existingEditable.lockedFields.location) {
          incomingAuto.location = {
            ...existingEditable.location,
            instagram: dossier.profile.handle,
          };
        }
        if (Object.keys(incomingAuto).length > 0 && prevSite) {
          const mergedContent = mergeWithLockedFields(existingEditable, incomingAuto);
          saveLeadSiteContent(db, {
            leadId,
            content: mergedContent,
            summary: "Atualização automática do Instagram (respeitando lockedFields)",
            updatedBy: "instagram_auto",
          });
        }

        // Auto-collect AppBarber when lead has a valid AppBarber URL
        let appbarberCollection = null;
        const detectedAbUrl = detectAppBarberUrlForLead(updatedLead, existingEditable);
        if (detectedAbUrl) {
          appbarberCollection = await collectAppBarberData({
            lead: updatedLead,
            url: detectedAbUrl,
            fetchFn: config.appbarberFetchFn || fetch,
            allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
          });
          upsertLeadSiteSource(db, {
            leadId,
            sourceKey: "appbarber",
            payload: appbarberCollection,
            status: appbarberCollection.status,
            fetchedAt: appbarberCollection.fetchedAt,
          });
          if (appbarberCollection.ok && appbarberCollection.data) {
            await syncAppBarberAssetsToDossier({
              lead: updatedLead,
              demoDir,
              appbarberData: appbarberCollection.data,
              fetchFn: config.appbarberFetchFn || fetch,
              allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
            });
            const abSvcs = Array.isArray(appbarberCollection.data.services) ? appbarberCollection.data.services : [];
            const curSite = getLeadSiteContent(db, leadId);
            const curNorm = normalizeEditableContent(curSite?.content || {});
            const onlyPlaceholderSvcs =
              curNorm.services.length === 0 ||
              curNorm.services.every((s) => s?.source === "resolved" && !(Number(s?.price) > 0) && !String(s?.priceText || "").trim());
            const canApplyServices = abSvcs.length > 0 && (!curNorm.lockedFields?.services || onlyPlaceholderSvcs);
            const canApplyBooking = Boolean(appbarberCollection.data.bookingUrl && !curNorm.lockedFields?.booking);
            if (canApplyServices || canApplyBooking) {
              if (canApplyBooking) {
                curNorm.booking.appbarberUrl = appbarberCollection.data.bookingUrl;
              }
              if (canApplyServices) {
                curNorm.services = abSvcs.map((s, idx) => ({
                  id: s.id || `ab-svc-${idx + 1}`,
                  name: String(s.name || "Serviço").trim(),
                  description: String(s.description || "").trim(),
                  category: s.category || "cabelo",
                  categoryLabel: s.categoryLabel || "",
                  price: Number(s.price) || 0,
                  priceText: s.priceText || (Number(s.price) > 0 ? `R$ ${Number(s.price).toFixed(2).replace(".", ",")}` : "Consultar"),
                  duration: Number(s.duration) || 0,
                  bookingUrl: s.bookingUrl || appbarberCollection.data.bookingUrl || "",
                  featured: idx < 2,
                  hidden: false,
                  order: idx,
                  source: "appbarber",
                  confirmed: true,
                }));
                curNorm.lockedFields.services = false;
              }
              saveLeadSiteContent(db, {
                leadId,
                content: curNorm,
                summary: "Sincronização automática do AppBarber",
                updatedBy: "appbarber_auto",
              });
            }
          }
        }

        let buildResult = null;
        if (body?.autoRebuild === true) {
          buildResult = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            playbook: playbook || {},
          });
          if (buildResult?.ok && buildResult.lead) {
            updatedLead = buildResult.lead;
          }
        }

        addAuditLog(db, {
          level: "info",
          category: "instagram_intel",
          lead_id: leadId,
          message: `Coleta Instagram (${dossier.profile?.handle || "-"}): ${dossier.profile?.accessStatus}, ${dossier.photos?.length || 0} fotos${body?.autoRebuild ? " + rebuild local" : ""}.`,
        });
        sendJson(res, 200, {
          ok: true,
          dossier: loadIntelDossier(demoDir) || dossier,
          lead: updatedLead,
          appbarberCollection,
          buildResult,
          lockedFields: existingEditable.lockedFields,
        });
        return;
      }

      const intelMediaMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/media\/([^/]+)$/);
      if (method === "GET" && intelMediaMatch) {
        const leadId = decodeURIComponent(intelMediaMatch[1]).trim();
        const photoId = decodeURIComponent(intelMediaMatch[2]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const dossier = loadIntelDossier(demoDir);
        const photo = (dossier?.photos || []).find((p) => p.id === photoId);
        if (!photo) {
          sendJson(res, 404, { ok: false, error: "media_not_found" });
          return;
        }
        const intelRawDir = path.resolve(demoDir, "intel-raw");
        const rel = photo.rawFile || photo.localPath || "";
        const absFile = rel ? path.resolve(demoDir, rel) : "";
        if (!absFile || !absFile.startsWith(intelRawDir + path.sep) || !fs.existsSync(absFile)) {
          sendJson(res, 404, { ok: false, error: "media_file_missing" });
          return;
        }
        const ext = path.extname(absFile).toLowerCase();
        const contentType = DEMO_MIME_TYPES[ext];
        if (!contentType || !contentType.startsWith("image/")) {
          sendJson(res, 404, { ok: false, error: "invalid_media_type" });
          return;
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": contentType,
          "Cache-Control": "no-store",
        });
        fs.createReadStream(absFile).pipe(res);
        return;
      }

      const intelUploadMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/upload$/);
      if (method === "POST" && intelUploadMatch) {
        const leadId = decodeURIComponent(intelUploadMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const sitesRoot = path.resolve(config.rootDir, "sites");
        const resolvedDemoDir = path.resolve(demoDir);
        const relDemo = path.relative(sitesRoot, resolvedDemoDir);
        const folderName = relDemo.split(path.sep)[0] || "";
        if (
          !relDemo ||
          relDemo.startsWith("..") ||
          path.isAbsolute(relDemo) ||
          relDemo.includes(path.sep) ||
          !isSafeDemoSegment(folderName)
        ) {
          sendJson(res, 400, { ok: false, error: "invalid_demo_path" });
          return;
        }
        if (isProtectedSiteFolder(folderName)) {
          sendJson(res, 403, { ok: false, error: "protected_site_folder" });
          return;
        }

        const ct = String(req.headers["content-type"] || "").toLowerCase();
        let filesToImport = [];
        let defaultCategory = "cortes";
        let defaultOrigin = "manual_import";

        try {
          if (ct.includes("multipart/form-data")) {
            const rawBuf = await readRawBodyBuffer(req);
            const parsed = parseMultipartFormData(rawBuf, req.headers["content-type"]);
            defaultCategory = parsed.fields.category || "cortes";
            defaultOrigin = parsed.fields.origin || "manual_import";
            let perCategories = [];
            let perOrigins = [];
            try {
              if (parsed.fields.categories) perCategories = JSON.parse(parsed.fields.categories);
            } catch { /* ignore invalid json */ }
            try {
              if (parsed.fields.origins) perOrigins = JSON.parse(parsed.fields.origins);
            } catch { /* ignore invalid json */ }
            filesToImport = parsed.files.map((f, idx) => ({
              filename: f.filename,
              buffer: f.buffer,
              category: (Array.isArray(perCategories) && perCategories[idx]) || defaultCategory,
              origin: (Array.isArray(perOrigins) && perOrigins[idx]) || defaultOrigin,
            }));
          } else {
            const body = await readJsonBody(req, 32 * 1024 * 1024);
            defaultCategory = body?.category || "cortes";
            defaultOrigin = body?.origin || "manual_import";
            filesToImport = (Array.isArray(body?.files) ? body.files : []).map((f) => ({
              filename: f?.filename || "",
              buffer: Buffer.from(String(f?.dataBase64 || ""), "base64"),
              category: f?.category || defaultCategory,
              origin: f?.origin || defaultOrigin,
            }));
          }
        } catch (err) {
          sendJson(res, 400, { ok: false, error: "invalid_upload_payload", message: err.message });
          return;
        }

        const result = await importManualIntelMedia({
          lead,
          demoDir: resolvedDemoDir,
          files: filesToImport,
          defaultCategory,
          defaultOrigin,
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        addAuditLog(db, {
          level: "info",
          category: "instagram_upload",
          lead_id: leadId,
          message: `Importação manual: ${result.importedCount} mídia(s) adicionada(s), ${result.duplicateCount} duplicada(s), ${result.rejectedFiles.length} recusada(s).`,
        });
        sendJson(res, 200, result);
        return;
      }


      const intelReviewMatch = pathname.match(/^\/api\/leads\/([^/]+)\/intel\/review$/);
      if (method === "POST" && intelReviewMatch) {
        const leadId = decodeURIComponent(intelReviewMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        let dossier;
        try {
          dossier = await applyIntelReview({
            demoDir,
            photoUpdates: body?.photoUpdates || [],
            commercialUpdates: body?.commercialUpdates || null,
          });
        } catch (err) {
          sendJson(res, 400, {
            ok: false,
            error: err?.code || "review_validation_failed",
            message: err?.message || "Falha ao validar mídias para aprovação.",
          });
          return;
        }
        if (!dossier) {
          sendJson(res, 404, { ok: false, error: "dossier_not_found", message: "Execute a coleta ou importe fotos antes de revisar." });
          return;
        }
        addAuditLog(db, {
          level: "info",
          category: "instagram_review",
          lead_id: leadId,
          message: `Revisão salva: ${(dossier.photos || []).filter((p) => p.approved).length} fotos aprovadas.`,
        });
        sendJson(res, 200, { ok: true, dossier });
        return;
      }

      // === 3-LAYER SITE CONTENT EDITOR & APPBARBER ROUTES ===
      const siteEditorMatch = pathname.match(/^\/api\/leads\/([^/]+)\/site-editor$/);
      if (method === "GET" && siteEditorMatch) {
        const leadId = decodeURIComponent(siteEditorMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const saved = getLeadSiteContent(db, leadId);
        const sources = listLeadSiteSources(db, leadId);
        const history = listLeadSiteContentHistory(db, leadId, 15);
        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const dossier = loadIntelDossier(demoDir);
        const preview = await buildBarbeariaPreviewPayload({ db, workspaceRoot: config.rootDir, lead });
        const editable = normalizeEditableContent(saved?.content || {});
        const divergences = computeSourceDivergences({ appbarberSource: sources.appbarber || null, editableContent: editable });
        sendJson(res, 200, {
          ok: true,
          lead,
          revision: saved?.revision || 0,
          updatedAt: saved?.updatedAt || null,
          updatedBy: saved?.updatedBy || "admin",
          editable,
          lockedFields: editable.lockedFields,
          dossierPhotos: (dossier?.photos || []).map((p) => ({
            id: p.id,
            category: p.category,
            slot: p.slot || "",
            origin: p.origin || "",
            approved: Boolean(p.approved),
            autoApproved: Boolean(p.autoApproved),
            rejected: Boolean(p.rejected),
            caption: p.caption || "",
            rawFile: p.rawFile || p.localPath || "",
            enhancedFile: p.enhancedFile || "",
            enhancedAt: p.enhancedAt || "",
          })),
          sources,
          history,
          completeness: preview.completeness,
          divergences,
          resolvedConfig: {
            brandName: preview.config.brandName,
            services: preview.config.services,
            gallery: preview.config.gallery,
            team: preview.config.team,
            products: preview.config.products,
            testimonials: preview.config.testimonials,
            address: preview.config.address,
            hoursSummary: preview.config.hoursSummary,
            externalBookingUrl: preview.config.externalBookingUrl,
            whatsappDisplay: preview.config.whatsappDisplay,
            instagramHandle: preview.config.instagramHandle,
          },
        });
        return;
      }

      if (method === "PUT" && siteEditorMatch) {
        const leadId = decodeURIComponent(siteEditorMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const validation = validateEditableContentPayload(body?.content || body || {}, {
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });
        if (!validation.ok) {
          sendJson(res, 400, {
            ok: false,
            error: "editor_validation_failed",
            errors: validation.errors,
            message: validation.errors.map((e) => e.message).join(" "),
          });
          return;
        }
        const prevSaved = getLeadSiteContent(db, leadId);
        const nextLocks = detectModifiedLockedFields(prevSaved?.content || {}, validation.content, {
          unlockFields: Array.isArray(body?.unlockFields) ? body.unlockFields : [],
          explicitLocks: body?.lockedFields && typeof body.lockedFields === "object" ? body.lockedFields : null,
        });
        const contentToSave = {
          ...validation.content,
          lockedFields: nextLocks,
        };
        const saved = saveLeadSiteContent(db, {
          leadId,
          content: contentToSave,
          summary: String(body?.summary || "Edição salva no Dashboard").slice(0, 140),
          updatedBy: String(body?.updatedBy || "admin").slice(0, 40),
        });

        let updatedLead = lead;
        const leadPatch = {};
        if (contentToSave.appearance?.artDirection && nextLocks.artDirection) {
          const normDir = normalizeArtDirection(contentToSave.appearance.artDirection);
          if (normDir) leadPatch.art_direction = normDir;
        }
        if (contentToSave.appearance?.brandAccent && nextLocks.palette) {
          leadPatch.brand_accent = contentToSave.appearance.brandAccent;
        }
        if (Object.keys(leadPatch).length > 0) {
          updatedLead = updateLeadState(db, leadId, leadPatch);
        }

        let buildResult = null;
        if (body?.regenerate === true) {
          buildResult = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            playbook: playbook || {},
          });
          if (buildResult?.ok && buildResult.lead) {
            updatedLead = buildResult.lead;
          }
        }

        const history = listLeadSiteContentHistory(db, leadId, 15);
        const sources = listLeadSiteSources(db, leadId);
        const preview = await buildBarbeariaPreviewPayload({ db, workspaceRoot: config.rootDir, lead: updatedLead });
        const divergences = computeSourceDivergences({ appbarberSource: sources.appbarber || null, editableContent: saved.content });
        addAuditLog(db, {
          level: "info",
          category: "site_editor_save",
          lead_id: leadId,
          message: `Conteúdo editável salvo (revisão #${saved.revision}, travas: ${Object.keys(nextLocks).filter((k) => nextLocks[k]).join(", ") || "nenhuma"}) — sem publicação externa.`,
        });
        sendJson(res, 200, {
          ok: true,
          lead: updatedLead,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
          editable: saved.content,
          lockedFields: saved.content.lockedFields,
          history,
          completeness: preview.completeness,
          divergences,
          buildResult,
        });
        return;
      }

      const siteEditorRestoreMatch = pathname.match(/^\/api\/leads\/([^/]+)\/site-editor\/restore$/);
      if (method === "POST" && siteEditorRestoreMatch) {
        const leadId = decodeURIComponent(siteEditorRestoreMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const restored = restoreLeadSiteContentRevision(db, {
          leadId,
          revision: Number(body?.revision),
          updatedBy: String(body?.updatedBy || "admin").slice(0, 40),
        });
        if (!restored.ok) {
          sendJson(res, 404, restored);
          return;
        }
        const history = listLeadSiteContentHistory(db, leadId, 15);
        const preview = await buildBarbeariaPreviewPayload({ db, workspaceRoot: config.rootDir, lead });
        addAuditLog(db, {
          level: "info",
          category: "site_editor_restore",
          lead_id: leadId,
          message: `Revisão #${restored.restoredFrom} restaurada como revisão #${restored.current.revision}.`,
        });
        sendJson(res, 200, {
          ok: true,
          restoredFrom: restored.restoredFrom,
          revision: restored.current.revision,
          editable: restored.current.content,
          history,
          completeness: preview.completeness,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/seo/overview") {
        const allLeads = listLeads(db, {});
        const items = allLeads.map((lead) => {
          const saved = getLeadSiteContent(db, lead.id);
          const editable = saved?.content ? normalizeEditableContent(saved.content) : null;
          const seoBundle = buildSeoBundle({
            lead,
            editableContent: editable,
            niche: lead.niche || "barbearia",
          });
          return {
            id: lead.id,
            nome: lead.nome,
            niche: lead.niche || "barbearia",
            cidade: lead.cidade || "",
            demo_status: lead.demo_status || "pendente",
            demo_url: lead.demo_url || "",
            closed_outcome: lead.closed_outcome || "",
            score: seoBundle.score,
            robots: seoBundle.robots,
            isOfficialIndexable: seoBundle.isOfficialIndexable,
            canonicalUrl: seoBundle.canonicalUrl,
            customDomain: seoBundle.customDomain,
            customDomainVerified: seoBundle.customDomainVerified,
            title: seoBundle.title,
            alertsCount: seoBundle.alerts.length,
            alerts: seoBundle.alerts,
            nap: seoBundle.nap,
          };
        });
        const indexedCount = items.filter((i) => i.isOfficialIndexable).length;
        const avgScore = items.length > 0
          ? Math.round(items.reduce((acc, i) => acc + i.score, 0) / items.length)
          : 0;
        sendJson(res, 200, {
          ok: true,
          total: items.length,
          indexedCount,
          noindexCount: items.length - indexedCount,
          avgScore,
          items,
        });
        return;
      }

      const leadSeoMatch = pathname.match(/^\/api\/leads\/([^/]+)\/seo$/);
      if (method === "GET" && leadSeoMatch) {
        const leadId = decodeURIComponent(leadSeoMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const saved = getLeadSiteContent(db, leadId);
        const editable = normalizeEditableContent(saved?.content || {});
        const seoBundle = buildSeoBundle({
          lead,
          editableContent: editable,
          niche: lead.niche || "barbearia",
        });
        sendJson(res, 200, {
          ok: true,
          lead,
          seo: editable.seo,
          locked: Boolean(editable.lockedFields?.seo),
          seoBundle,
        });
        return;
      }

      if (method === "PUT" && leadSeoMatch) {
        const leadId = decodeURIComponent(leadSeoMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const prevSaved = getLeadSiteContent(db, leadId);
        const prevEditable = normalizeEditableContent(prevSaved?.content || {});
        const prevSeo = normalizeSeoConfig(prevEditable.seo || {});

        if (body?.resetAuto === true) {
          const resetContent = {
            ...prevEditable,
            seo: normalizeSeoConfig({}),
            lockedFields: { ...prevEditable.lockedFields, seo: false },
          };
          saveLeadSiteContent(db, {
            leadId,
            content: resetContent,
            summary: "SEO restaurado para geração automática",
            updatedBy: "admin",
          });
          const seoBundle = buildSeoBundle({
            lead,
            editableContent: resetContent,
            niche: lead.niche || "barbearia",
          });
          sendJson(res, 200, {
            ok: true,
            seo: resetContent.seo,
            locked: false,
            seoBundle,
          });
          return;
        }

        const rawInput = body?.seo && typeof body.seo === "object" ? body.seo : body || {};
        const customDomainRaw = String(rawInput.customDomain ?? prevSeo.customDomain ?? "").trim();
        let validCustomDomain = "";
        if (customDomainRaw) {
          validCustomDomain = normalizeCustomDomainUrl(customDomainRaw);
          if (!validCustomDomain && !config.allowPrivateRemoteInTest) {
            sendJson(res, 400, {
              ok: false,
              error: "invalid_custom_domain",
              message: "Domínio próprio inválido: informe URL https:// completa e não utilize subdomínio .pages.dev.",
            });
            return;
          }
          if (!validCustomDomain && config.allowPrivateRemoteInTest) {
            try {
              const u = new URL(customDomainRaw);
              if (["http:", "https:"].includes(u.protocol) && !u.hostname.endsWith(".pages.dev")) {
                validCustomDomain = u.origin.toLowerCase();
              } else {
                sendJson(res, 400, {
                  ok: false,
                  error: "invalid_custom_domain",
                  message: "Domínio próprio inválido.",
                });
                return;
              }
            } catch {
              sendJson(res, 400, {
                ok: false,
                error: "invalid_custom_domain",
                message: "Domínio próprio inválido.",
              });
              return;
            }
          }
        }

        let nextSeo = normalizeSeoConfig({
          ...prevSeo,
          ...rawInput,
          customDomain: validCustomDomain,
          // Never allow client payload to self-assert customDomainVerified=true
          customDomainVerified: prevSeo.customDomainVerified,
          customDomainVerifiedAt: prevSeo.customDomainVerifiedAt,
          customDomainVerifiedHash: prevSeo.customDomainVerifiedHash,
        });

        nextSeo = invalidateCustomDomainVerificationIfChanged(prevSeo, nextSeo, {
          officialPublicationChanged:
            prevSeo.officialSiteConfirmed !== nextSeo.officialSiteConfirmed ||
            prevSeo.officialPublishedAt !== nextSeo.officialPublishedAt,
        });

        // Double backend validation for indexability
        const idxCheck = resolveVerifiedIndexability({ seo: nextSeo, lead });
        const requestedIndex = rawInput.indexMode === "index";
        nextSeo.indexMode = idxCheck.effectiveIndexMode;
        if (!idxCheck.isOfficialIndexable) {
          nextSeo.officialSiteConfirmed = Boolean(nextSeo.officialSiteConfirmed && idxCheck.hasPublicationEvidence);
        }

        const nextContent = {
          ...prevEditable,
          seo: nextSeo,
          lockedFields: { ...prevEditable.lockedFields, seo: true },
        };

        saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: "Configurações de SEO atualizadas no Dashboard",
          updatedBy: "admin",
        });

        addAuditLog(db, {
          level: "info",
          category: "seo_update",
          lead_id: leadId,
          message: `SEO atualizado (${idxCheck.robotsContent}${requestedIndex && !idxCheck.isOfficialIndexable ? " — index bloqueado sem confirmação oficial" : ""})`,
        });

        let demoBuild = null;
        if (body?.regenerate === true) {
          demoBuild = await buildDemoForLead({ db, workspaceRoot: config.rootDir, leadId, playbook });
        }

        const seoBundle = buildSeoBundle({
          lead,
          editableContent: nextContent,
          niche: lead.niche || "barbearia",
        });

        sendJson(res, 200, {
          ok: true,
          seo: nextSeo,
          locked: true,
          forcedNoindex: Boolean(requestedIndex && !idxCheck.isOfficialIndexable),
          seoBundle,
          demoBuild,
        });
        return;
      }

      const leadSeoVerifyMatch = pathname.match(/^\/api\/leads\/([^/]+)\/seo\/verify-domain$/);
      if (method === "POST" && leadSeoVerifyMatch) {
        const leadId = decodeURIComponent(leadSeoVerifyMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const prevSaved = getLeadSiteContent(db, leadId);
        const prevEditable = normalizeEditableContent(prevSaved?.content || {});
        const prevSeo = normalizeSeoConfig(prevEditable.seo || {});
        const domainToVerify = String(body?.customDomain || prevSeo.customDomain || "").trim();

        const verification = await verifyCustomDomainOwnership({
          lead,
          customDomain: domainToVerify,
          expectedTitle: prevSeo.title || lead.nome,
          allowLocalTestHttp: Boolean(config.allowPrivateRemoteInTest),
        });

        const nextSeo = normalizeSeoConfig({
          ...prevSeo,
          customDomain: domainToVerify,
          customDomainVerified: verification.ok === true,
          customDomainVerifiedAt: verification.ok ? verification.verifiedAt : null,
          customDomainVerifiedHash: verification.ok ? verification.verifiedHash : null,
        });

        const nextContent = {
          ...prevEditable,
          seo: nextSeo,
          lockedFields: { ...prevEditable.lockedFields, seo: true },
        };

        saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: verification.ok
            ? `Domínio próprio verificado: ${domainToVerify}`
            : `Falha na verificação de domínio: ${verification.reason || "erro"}`,
          updatedBy: "admin",
        });

        addAuditLog(db, {
          level: verification.ok ? "info" : "warn",
          category: "seo_verify_domain",
          lead_id: leadId,
          message: verification.message,
          details: JSON.stringify({
            domain: domainToVerify,
            reason: verification.reason || "verified",
            finalUrl: verification.finalUrl || "",
          }),
        });

        const seoBundle = buildSeoBundle({
          lead,
          editableContent: nextContent,
          niche: lead.niche || "barbearia",
        });

        sendJson(res, verification.ok ? 200 : 422, {
          ok: verification.ok,
          reason: verification.reason || (verification.ok ? "verified" : "verification_failed"),
          message: verification.message,
          finalUrl: verification.finalUrl || "",
          seo: nextSeo,
          seoBundle,
        });
        return;
      }

      const siteEditorPreviewMatch = pathname.match(/^\/api\/leads\/([^/]+)\/(?:site-editor\/preview|site-preview)$/);
      if (method === "POST" && siteEditorPreviewMatch) {
        const leadId = decodeURIComponent(siteEditorPreviewMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const preview = await buildBarbeariaPreviewPayload({
          db,
          workspaceRoot: config.rootDir,
          lead,
          overrideEditable: body?.content || null,
          overrideArtDirection: body?.artDirection || null,
          overrideBrandAccent: body?.brandAccent || body?.content?.appearance?.brandAccent || null,
        });
        sendJson(res, 200, {
          ok: true,
          html: preview.html,
          artDirection: preview.artDirection,
          palette: preview.palette,
          logoVariants: preview.logoVariants,
          completeness: preview.completeness,
        });
        return;
      }

      const appbarberSourcesSyncMatch = pathname.match(/^\/api\/leads\/([^/]+)\/sources\/appbarber$/);
      if (method === "POST" && appbarberSourcesSyncMatch) {
        const leadId = decodeURIComponent(appbarberSourcesSyncMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const savedSite = getLeadSiteContent(db, leadId);
        const targetUrl = String(body?.url || "").trim() || detectAppBarberUrlForLead(lead, savedSite?.content || null);
        const collection = await collectAppBarberData({
          lead,
          url: targetUrl,
          fetchFn: config.appbarberFetchFn || fetch,
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });
        upsertLeadSiteSource(db, {
          leadId,
          sourceKey: "appbarber",
          payload: collection,
          status: collection.status,
          fetchedAt: collection.fetchedAt,
        });

        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        let assetSync = null;
        let updatedLead = lead;
        if (collection.ok && collection.data) {
          assetSync = await syncAppBarberAssetsToDossier({
            lead,
            demoDir,
            appbarberData: collection.data,
            fetchFn: config.appbarberFetchFn || fetch,
            allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
          });
          const abSvcs = Array.isArray(collection.data.services) ? collection.data.services : [];
          const norm = normalizeEditableContent(savedSite?.content || {});
          const onlyPlaceholderSvcs =
            norm.services.length === 0 ||
            norm.services.every((s) => s?.source === "resolved" && !(Number(s?.price) > 0) && !String(s?.priceText || "").trim());
          const canApplyServices = abSvcs.length > 0 && (!norm.lockedFields?.services || onlyPlaceholderSvcs);
          const canApplyBooking = Boolean(collection.data.bookingUrl && !norm.lockedFields?.booking);
          if (canApplyBooking || canApplyServices) {
            if (canApplyBooking) {
              norm.booking.appbarberUrl = collection.data.bookingUrl;
            }
            if (canApplyServices) {
              norm.services = abSvcs.map((s, idx) => ({
                id: s.id || `ab-svc-${idx + 1}`,
                name: String(s.name || "Serviço").trim(),
                description: String(s.description || "").trim(),
                category: s.category || "cabelo",
                categoryLabel: s.categoryLabel || "",
                price: Number(s.price) || 0,
                priceText: s.priceText || (Number(s.price) > 0 ? `R$ ${Number(s.price).toFixed(2).replace(".", ",")}` : "Consultar"),
                duration: Number(s.duration) || 0,
                bookingUrl: s.bookingUrl || collection.data.bookingUrl || "",
                featured: idx < 2,
                hidden: false,
                order: idx,
                source: "appbarber",
                confirmed: true,
              }));
              norm.lockedFields.services = false;
            }
            saveLeadSiteContent(db, {
              leadId,
              content: norm,
              summary: "Sincronização automática do AppBarber",
              updatedBy: "appbarber_auto",
            });
          }
        }

        let buildResult = null;
        if (body?.rebuild !== false && collection.ok) {
          buildResult = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            playbook: playbook || {},
          });
          if (buildResult?.ok && buildResult.lead) {
            updatedLead = buildResult.lead;
          }
        }

        const divergences = computeSourceDivergences({
          appbarberSource: getLeadSiteSource(db, leadId, "appbarber"),
          editableContent: getLeadSiteContent(db, leadId)?.content || null,
        });
        addAuditLog(db, {
          level: collection.ok ? "info" : "warn",
          category: "appbarber_sync",
          lead_id: leadId,
          message: `Sincronização AppBarber (${collection.status}): ${collection.ok ? `${collection.data?.services?.length || 0} serviços, ${collection.data?.professionals?.length || 0} profissionais, ${assetSync?.downloadedCount || 0} mídias` : collection.reason}.`,
        });
        sendJson(res, collection.status === "invalid_url" ? 400 : 200, {
          ok: collection.ok,
          lead: updatedLead,
          collection,
          assetSync,
          buildResult,
          divergences,
        });
        return;
      }

      const appbarberCollectMatch = pathname.match(/^\/api\/leads\/([^/]+)\/appbarber\/collect$/);
      if (method === "POST" && appbarberCollectMatch) {
        const leadId = decodeURIComponent(appbarberCollectMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const collection = await collectAppBarberData({
          lead,
          url: String(body?.url || "").trim(),
          fetchFn: config.appbarberFetchFn || fetch,
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });
        // Persist strictly to Layer 1 (`lead_site_sources`) — NEVER overwrites Layer 2 (`lead_site_content`)!
        upsertLeadSiteSource(db, {
          leadId,
          sourceKey: "appbarber",
          payload: collection,
          status: collection.status,
          fetchedAt: collection.fetchedAt,
        });
        const saved = getLeadSiteContent(db, leadId);
        const divergences = computeSourceDivergences({
          appbarberSource: getLeadSiteSource(db, leadId, "appbarber"),
          editableContent: saved?.content || null,
        });
        addAuditLog(db, {
          level: collection.ok ? "info" : "warn",
          category: "appbarber_collect",
          lead_id: leadId,
          message: `Coleta AppBarber (${collection.status}): ${collection.ok ? `${collection.data?.services?.length || 0} serviços, ${collection.data?.professionals?.length || 0} profissionais` : collection.reason}.`,
        });
        sendJson(res, collection.status === "invalid_url" ? 400 : 200, {
          ok: collection.ok,
          collection,
          divergences,
        });
        return;
      }

      const appbarberApplyMatch = pathname.match(/^\/api\/leads\/([^/]+)\/appbarber\/apply$/);
      if (method === "POST" && appbarberApplyMatch) {
        const leadId = decodeURIComponent(appbarberApplyMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const abSource = getLeadSiteSource(db, leadId, "appbarber");
        const abData = abSource?.payload?.data;
        if (!abData) {
          sendJson(res, 404, { ok: false, error: "appbarber_not_collected", message: "Execute a coleta pública do AppBarber antes de importar." });
          return;
        }
        const body = await readJsonBody(req);
        const sections = Array.isArray(body?.sections) ? body.sections : ["booking", "services", "team", "location"];
        const current = normalizeEditableContent(getLeadSiteContent(db, leadId)?.content || {});
        if (sections.includes("booking") && abData.bookingUrl) {
          current.booking.appbarberUrl = abData.bookingUrl;
        }
        if (sections.includes("services") && Array.isArray(abData.services) && abData.services.length > 0) {
          current.services = abData.services.map((s, idx) => ({ ...s, order: idx, hidden: false, confirmed: true }));
        }
        if (sections.includes("team") && Array.isArray(abData.professionals) && abData.professionals.length > 0) {
          current.team = abData.professionals.map((p, idx) => ({ ...p, order: idx, hidden: false }));
        }
        if (sections.includes("location")) {
          if (abData.address) current.location.address = abData.address;
          if (abData.hoursSummary) current.location.hoursSummary = abData.hoursSummary;
        }
        const saved = saveLeadSiteContent(db, {
          leadId,
          content: current,
          summary: `Dados confirmados importados do AppBarber (${sections.join(", ")})`,
          updatedBy: "admin",
        });
        sendJson(res, 200, { ok: true, revision: saved.revision, editable: saved.content });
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

      const demoPrepMatch = pathname.match(/^\/api\/leads\/([^/]+)\/demo\/publish-prepare$/);
      if (method === "POST" && demoPrepMatch) {
        const leadId = decodeURIComponent(demoPrepMatch[1]).trim();
        if (!leadId) {
          sendJson(res, 400, { ok: false, error: "invalid_lead_id", message: "Identificador do lead ausente." });
          return;
        }
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }

        const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
        const pathCheck = validatePublishTargetDir(config.rootDir, demoDir);
        if (!pathCheck.ok) {
          const status = pathCheck.error === "protected_site_folder" ? 403 : 400;
          sendJson(res, status, pathCheck);
          return;
        }

        const baseId = lead.id;
        const projectName = (baseId.startsWith("demo-") ? sanitizeWorkerName(baseId.slice(5)) : sanitizeWorkerName(baseId))
          .slice(0, 58)
          .replace(/-+$/g, "");

        const now = Date.now();
        for (const [k, v] of pendingManualPublishes.entries()) {
          if (v.expiresAt < now) pendingManualPublishes.delete(k);
        }

        const confirmToken = crypto.randomBytes(24).toString("hex");
        pendingManualPublishes.set(confirmToken, {
          leadId: lead.id,
          folderName: pathCheck.folderName,
          resolvedDir: pathCheck.resolvedDir,
          projectName,
          expiresAt: now + 120_000,
        });

        sendJson(res, 200, {
          ok: true,
          confirmToken,
          expiresInSeconds: 120,
          leadId: lead.id,
          nome: lead.nome,
          folderName: pathCheck.folderName,
          relativeDir: `sites/${pathCheck.folderName}`,
          projectName,
          cloudflareConfigured: Boolean(config.cloudflareApiToken && config.cloudflareAccountId),
        });
        return;
      }

      const demoPubMatch = pathname.match(/^\/api\/leads\/([^/]+)\/demo\/publish$/);
      if (method === "POST" && demoPubMatch) {
        const leadId = decodeURIComponent(demoPubMatch[1]).trim();
        if (!leadId) {
          sendJson(res, 400, { ok: false, error: "invalid_lead_id", message: "Identificador do lead ausente." });
          return;
        }
        const body = await readJsonBody(req);
        const dryRun = body?.dryRun !== false;

        if (!dryRun) {
          const confirmToken = String(body?.confirmToken || "").trim();
          if (!confirmToken) {
            if (!config.autoPublishCloudflare) {
              sendJson(res, 403, {
                ok: false,
                error: "auto_publish_disabled",
                message: "Confirmação explícita obrigatória para publicação individual (AUTO_PUBLISH_CLOUDFLARE=false).",
              });
              return;
            }
          } else {
            const entry = pendingManualPublishes.get(confirmToken);
            pendingManualPublishes.delete(confirmToken);
            if (!entry || Date.now() > entry.expiresAt || entry.leadId !== leadId) {
              sendJson(res, 403, {
                ok: false,
                error: "invalid_publish_confirmation",
                message: "Confirmação de publicação inválida, expirada ou emitida para outro estabelecimento.",
              });
              return;
            }
          }

          const lead = getLeadById(db, leadId);
          if (!lead) {
            sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
            return;
          }

          const { demoDir } = resolveLeadAndDemoDir(db, config.rootDir, leadId);
          const pathCheck = validatePublishTargetDir(config.rootDir, demoDir);
          if (!pathCheck.ok) {
            const status = pathCheck.error === "protected_site_folder" ? 403 : 400;
            sendJson(res, status, pathCheck);
            return;
          }

          if (activeManualPublishes.has(leadId) || activeManualPublishes.has(pathCheck.folderName)) {
            sendJson(res, 409, {
              ok: false,
              error: "publish_in_progress",
              message: "Já existe uma publicação em andamento para este estabelecimento.",
            });
            return;
          }

          activeManualPublishes.add(leadId);
          activeManualPublishes.add(pathCheck.folderName);
          try {
            const result = await publishDemoToCloudflarePages({
              db,
              workspaceRoot: config.rootDir,
              leadId,
              apiToken: config.cloudflareApiToken || "",
              accountId: config.cloudflareAccountId || "",
              dryRun: false,
              deployExecutor: config.cloudflareDeployExecutor || null,
            });
            sendJson(res, result.ok ? 200 : 400, result);
            return;
          } finally {
            activeManualPublishes.delete(leadId);
            activeManualPublishes.delete(pathCheck.folderName);
          }
        }

        const result = await publishDemoToCloudflarePages({
          db,
          workspaceRoot: config.rootDir,
          leadId,
          apiToken: config.cloudflareApiToken || "",
          accountId: config.cloudflareAccountId || "",
          dryRun: true,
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
        const status = result.ok ? 200 : result.statusCode || 400;
        sendJson(res, status, result);
        return;
      }

      const resetOutreachMatch = pathname.match(/^\/api\/leads\/([^/]+)\/reset-outreach$/);
      if (method === "POST" && resetOutreachMatch) {
        const leadId = decodeURIComponent(resetOutreachMatch[1]);
        const resetRes = resetSimulatedOutreachForLead(db, leadId);
        if (!resetRes.ok) {
          sendJson(res, 404, resetRes);
          return;
        }
        addAuditLog(db, {
          level: "info",
          category: "outreach_reset",
          lead_id: leadId,
          message: `Simulação limpa (${resetRes.removedCount} mensagem(ns) simulada(s) removida(s)).`,
        });
        sendJson(res, 200, {
          ...resetRes,
          messages: getMessages(db, leadId, 100),
        });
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

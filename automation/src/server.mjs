import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "playwright-core";
import {
  addAuditLog,
  addMessage,
  addToBlocklist,
  archiveLead,
  computeCleanupTargets,
  countOutreachToday,
  countProspectedToday,
  deleteVisualPreset,
  executeCleanup,
  findLeadByPhone,
  getAutomationSettings,
  getCommercialConfig,
  getDashboardMetrics,
  getLeadById,
  getLeadSiteContent,
  getLeadSiteSource,
  getMessages,
  getTargetCities,
  getVisualPresets,
  initDb,
  listAuditLogs,
  listBlocklist,
  listHandoffs,
  listLeadSiteContentHistory,
  listLeadSiteSources,
  listLeads,
  listProspectingRuns,
  phoneMatchKeys,
  removeFromBlocklist,
  resetConsecutiveErrors,
  resetSimulatedOutreachForLead,
  restoreLeadSiteContentRevision,
  saveLeadSiteContent,
  saveVisualPreset,
  setCommercialConfig,
  setLeadProtected,
  setLeadReadyForSale,
  setSetting,
  setTargetCities,
  syncLeadsFromJson,
  updateLeadState,
  upsertLeadSiteSource,
} from "./db.mjs";
import { loadConfig } from "./env.mjs";
import { collectAppBarberData, computeSourceDivergences, syncAppBarberAssetsToDossier, validateAppBarberUrl } from "./appbarber.mjs";
import { structureRawTextWithAi } from "./ai-importer.mjs";
import {
  ACTIVE_PROSPECT_NICHES,
  COMIDA_AUTO_ROTATION,
  isNicheProspectingEnabled,
  NICHE_CATALOG,
  resolveLeadTaxonomy,
} from "./niche-catalog.mjs";
import { fetchAndSaveInstagramLogo } from "./instagram-logo.mjs";
import { syncFoodMenuFromUrl } from "./menu-sync.mjs";
import { calculateOpportunityScore } from "./opportunity-score.mjs";
import {
  buildFaithfulTemplateHtml,
  detectLeadTemplateNiche,
  getTemplateById,
  getTemplatesByNiche,
  injectLeadDataIntoTemplateHtml,
  injectStudioInlineEditBridge,
  listTemplateRegistryWithStatus,
} from "./template-registry.mjs";
import {
  ensureSalesAutomationSchema,
  createMessageDebouncer,
  getConversationState,
  handleSalesIncomingMessage,
  listHandoffQueue,
  listLeadFollowups,
  processDueFollowups,
  registerManualIntervention,
  setConversationState,
} from "./conversation-manager.mjs";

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
import {
  buildDemoForLead,
  deleteCloudflarePagesProject,
  listCloudflarePagesProjects,
  publishDemoToCloudflarePages,
  resolveLeadAndDemoDir,
  validatePublishTargetDir,
} from "./demo-builder.mjs";
import {
  normalizeArtDirection,
  normalizeFoodArtDirection,
  selectBarbeariaArtDirection,
  selectFoodArtDirection,
} from "./art-direction.mjs";
import { renderFoodLayoutHtml } from "./food-layout-renderer.mjs";
import { runOneClickBuild } from "./one-click-builder.mjs";
import {
  buildSalesKit,
  getPreviewViewStats,
  recordPreviewView,
} from "./sales-kit.mjs";
import { generateBeforeAfterCardPng } from "./before-after-card.mjs";
import {
  getDashboardSalesSummary,
  promoteLeadToOfficialSite,
  renderProposalPageHtml,
} from "./post-sale.mjs";
import { runSiteQaAudit } from "./qa-audit.mjs";

const previewAlertCooldown = new Map();
const PREVIEW_ALERT_COOLDOWN_MS = 10 * 60 * 1000;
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
import { generateWhatsAppCardPng } from "./whatsapp-card.mjs";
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

      // Preview isolado para os 10 templates em <iframe>: GET /demo/:slug?template={id}
      const templateDemoMatch = pathname.match(/^\/demo\/([a-z0-9._-]+)\/?$/i);
      if (method === "GET" && templateDemoMatch) {
        const slugOrId = decodeURIComponent(templateDemoMatch[1]);
        const lead = getLeadById(db, slugOrId) || listLeads(db).find((l) => {
          const cleanId = String(l.id || "").toLowerCase();
          return cleanId === slugOrId.toLowerCase() || `demo-${cleanId}` === slugOrId.toLowerCase();
        }) || { id: slugOrId, nome: slugOrId, cidade: "Indaiatuba", estado: "SP", niche: "barbearia" };

        const detectedNiche = detectLeadTemplateNiche(lead);
        const editable = lead.id ? getLeadSiteContent(db, lead.id)?.content || {} : {};
        const requestedTplId = url.searchParams.get("template") || editable.templateId || lead.builder_key || "";
        const tpl = getTemplateById(requestedTplId) || getTemplatesByNiche(detectedNiche)[0];
        if (!tpl) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Template não encontrado no registry.");
          return;
        }
        const absPath = path.join(config.rootDir, tpl.entryPath);
        if (!fs.existsSync(absPath)) {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          res.end(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${tpl.label} — aguardando arquivo</title></head><body style="margin:0;padding:32px;font-family:system-ui,sans-serif;background:#0b0b0c;color:#f2efe9;"><h2>Template <code>${tpl.id}</code> (${tpl.label}) ainda não está na pasta.</h2><p>Copie o HTML aprovado para:</p><pre style="padding:12px;background:#161618;border-radius:8px;color:#c9a86a;">${tpl.entryPath}</pre></body></html>`);
          return;
        }

        const rawHtml = fs.readFileSync(absPath, "utf8");
        const tax = resolveLeadTaxonomy(lead);
        const rawLogo = String(lead.logo_url || editable.logoUrl || "").trim();
        const { demoDir: resolvedAssetDir } = resolveLeadAndDemoDir(db, config.rootDir, lead.id || slugOrId);
        const realFolderName = resolvedAssetDir ? path.basename(resolvedAssetDir) : (lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`);
        const demoSlugForAssets = encodeURIComponent(realFolderName);
        const cacheQ = `?_t=${Date.now()}`;
        const previewLogoUrl = rawLogo.startsWith("./")
          ? `/demos/${demoSlugForAssets}/${rawLogo.slice(2)}${cacheQ}`
          : rawLogo;
        const rawHeroImg = String(editable.heroImageUrl || "").trim();
        const previewHeroUrl = rawHeroImg.startsWith("./")
          ? `/demos/${demoSlugForAssets}/${rawHeroImg.slice(2)}${cacheQ}`
          : rawHeroImg;
        const payload = {
          id: lead.id || slugOrId,
          templateId: tpl.id,
          niche: detectedNiche,
          categoria: tax.categoria,
          subcategoria: tax.subcategoria,
          nome: lead.nome || "",
          bairro: lead.bairro || "",
          cidade: lead.cidade || "",
          estado: lead.estado || "SP",
          endereco: lead.endereco || "",
          whatsapp: lead.whatsapp || "",
          whatsappDigits: lead.whatsapp_digits || "",
          instagram: lead.instagram || "",
          logoUrl: previewLogoUrl,
          orderUrl: lead.order_url || editable.orderUrl || "",
          heroImageUrl: previewHeroUrl,
          subTheme: editable.subTheme || "",
          identity: editable.identity || {},
          appearance: editable.appearance || {},
          inlineEdits: editable.inlineEdits || {},
          inlineStyles: editable.inlineStyles || {},
          timezone: "America/Sao_Paulo",
          hours: editable.hours || null,
          hoursSummary: editable.location?.hoursSummary || "",
          categories: editable.categories || [],
          services: editable.services || [],
          booking: editable.booking || { mode: "micro", appBarberUrl: "" },
          delivery: editable.delivery || { fee: "", eta: "" },
          couponCode: editable.couponCode || "",
          vehicleSizes: editable.vehicleSizes || [],
          specialists: editable.specialists || [],
        };

        const fpKey = String(url.searchParams.get("fontPair") || editable.appearance?.fontPair || "").trim();
        const radKey = String(url.searchParams.get("radius") || editable.appearance?.radius || "").trim().toLowerCase();
        const accentHex = String(url.searchParams.get("accent") || editable.appearance?.brandAccent || "").trim();
        const isOfficial = Boolean(
          editable?.seo?.officialSiteConfirmed && editable?.seo?.indexMode === "index"
        );
        let finalHtml;
        if (detectedNiche === "food") {
          const existingIndexPath = resolvedAssetDir ? path.join(resolvedAssetDir, "index.html") : "";
          const existingHtml = existingIndexPath && fs.existsSync(existingIndexPath)
            ? fs.readFileSync(existingIndexPath, "utf8")
            : "";
          finalHtml = renderFoodLayoutHtml({
            leadPayload: {
              ...payload,
              slug: realFolderName,
              templateId: tpl.id,
              art_direction: lead.art_direction || editable.appearance?.artDirection || "",
            },
            existingHtml,
            rawHtml,
            templateId: tpl.id,
            isOfficial,
            artDirectionOverride: lead.art_direction || editable.appearance?.artDirection || "",
            appearanceOverride: {
              fontPair: fpKey,
              radius: radKey,
              brandAccent: accentHex,
            },
          });
        } else {
          finalHtml = buildFaithfulTemplateHtml({
            rawHtml,
            templateId: tpl.id,
            leadPayload: payload,
            appearance: {
              fontPair: fpKey,
              radius: radKey,
              brandAccent: accentHex,
            },
            isOfficial,
            schemaJsonLd: tax.schemaJsonLd,
          });
        }
        if (url.searchParams.get("studioEdit") === "1") {
          finalHtml = injectStudioInlineEditBridge(finalHtml);
        }
        if (url.searchParams.get("download") === "1") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Disposition": `attachment; filename="${String(lead.id || tpl.id).replace(/[^a-z0-9-_]/gi, "-")}.html"`,
          });
          res.end(finalHtml);
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(finalHtml);
        return;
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
        const tz = playbook?.guardrails?.timezone || "America/Sao_Paulo";
        sendJson(res, 200, {
          ok: true,
          niche: niche || "todos",
          provider: providerHealth,
          aiMode: config.geminiApiKey ? `gemini:${config.geminiModel}` : "simulador_local",
          withinBusinessHours: isWithinBusinessHours(playbook),
          outreachToday: countOutreachToday(db, tz),
          dailyLimit: Number(playbook?.guardrails?.limite_novos_contatos_dia ?? 6),
          prospectedToday: countProspectedToday(db, tz, niche || "delivery"),
          dailyProspectLimit: settings.autoProspectDailyLimit,
          autoProspectEnabled: settings.autoProspectEnabled,
          autoProspectDailyLimit: settings.autoProspectDailyLimit,
          activeProspectNiches: ACTIVE_PROSPECT_NICHES,
          comidaAutoRotation: COMIDA_AUTO_ROTATION,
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
              ? "Modo de operação alterado para Piloto Automático Total (dispara apenas leads com ★ Pronto, 45s-90s entre 09h-18h)."
              : "Modo de operação alterado para Modo Seguro (Agentes 1-3 automáticos; 1º envio aguarda clique).",
        });
        sendJson(res, 200, { ok: true, operationMode: mode, settings: getAutomationSettings(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/auto-prospect") {
        const body = await readJsonBody(req);
        const enabled = Boolean(body?.enabled);
        setSetting(db, "auto_prospect_enabled", enabled ? "true" : "false");
        if (body?.dailyLimit !== undefined) {
          const clamped = Math.min(15, Math.max(1, Number.parseInt(String(body.dailyLimit), 10) || 6));
          setSetting(db, "auto_prospect_daily_limit", String(clamped));
        }
        const updatedSettings = getAutomationSettings(db);
        addAuditLog(db, {
          level: "info",
          category: "governance",
          message: enabled
            ? `Prospecção automática diária LIGADA (Comida · ${updatedSettings.autoProspectDailyLimit}/dia, rotacionando 3 variantes entre hamburgueria, pizzaria, sushi e restaurante).`
            : "Prospecção automática diária DESLIGADA pelo operador (apenas busca manual ativa).",
        });
        sendJson(res, 200, {
          ok: true,
          autoProspectEnabled: updatedSettings.autoProspectEnabled,
          autoProspectDailyLimit: updatedSettings.autoProspectDailyLimit,
          activeProspectNiches: ACTIVE_PROSPECT_NICHES,
          comidaAutoRotation: COMIDA_AUTO_ROTATION,
          settings: updatedSettings,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/pipeline/status") {
        const settings = getAutomationSettings(db);
        sendJson(res, 200, {
          ok: true,
          intervalMs: pipelineWorker?.intervalMs ?? config.pipelineIntervalMs ?? 30000,
          operationMode: settings.operationMode,
          globalPaused: settings.globalPaused,
          autoProspectEnabled: settings.autoProspectEnabled,
          autoProspectDailyLimit: settings.autoProspectDailyLimit,
          activeProspectNiches: ACTIVE_PROSPECT_NICHES,
          comidaAutoRotation: COMIDA_AUTO_ROTATION,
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
        const includeArchived = url.searchParams.get("includeArchived") !== "0";
        const onlyArchived = url.searchParams.get("onlyArchived") === "1";
        const rawLeads = listLeads(db, { niche, includeArchived, onlyArchived });
        const enriched = rawLeads.map((l) => {
          const tax = resolveLeadTaxonomy(l);
          const opp = calculateOpportunityScore(l);
          return {
            ...l,
            categoria: l.categoria || tax.categoria,
            subcategoria: l.subcategoria || tax.subcategoria,
            builder_key: l.builder_key || tax.builderKey,
            schema_json_ld: l.schema_json_ld || tax.schemaJsonLd,
            template_ready: tax.templateReady,
            opportunity_score: opp.score,
            opportunity_reasons: opp.reasons,
          };
        });
        sendJson(res, 200, {
          ok: true,
          niche: niche || "todos",
          leads: enriched,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/config/niches") {
        sendJson(res, 200, {
          ok: true,
          categories: NICHE_CATALOG,
          activeProspectNiches: ACTIVE_PROSPECT_NICHES,
          comidaAutoRotation: COMIDA_AUTO_ROTATION,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/templates") {
        const reg = listTemplateRegistryWithStatus(config.rootDir);
        sendJson(res, 200, { ok: true, ...reg });
        return;
      }

      // --- Evolução Comercial: Handoff Queue, Conversation State, Sales Engine & Follow-ups ---
      if (method === "GET" && pathname === "/api/sales/handoff-queue") {
        sendJson(res, 200, { ok: true, queue: listHandoffQueue(db) });
        return;
      }

      if (method === "GET" && pathname === "/api/sales/followups") {
        const leadId = url.searchParams.get("leadId") || "";
        sendJson(res, 200, { ok: true, followups: listLeadFollowups(db, leadId) });
        return;
      }

      if (method === "POST" && pathname === "/api/sales/followups/tick") {
        const body = await readJsonBody(req);
        const out = await processDueFollowups(db, {
          ignoreBusinessHours: Boolean(body?.ignoreBusinessHours),
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/sales/incoming") {
        const body = await readJsonBody(req);
        const lead = getLeadById(db, String(body?.leadId || ""));
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const out = await handleSalesIncomingMessage(db, {
          lead,
          messageId: body?.messageId || "",
          incomingText: body?.text || "",
          demoUrl: body?.demoUrl || lead.demo_url || "",
          apiKey: config.geminiApiKey || "",
          model: config.geminiModel || "gemini-3.5-flash-lite",
        });
        sendJson(res, 200, out);
        return;
      }

      const convStateMatch = pathname.match(/^\/api\/leads\/([^/]+)\/conversation-state$/);
      if (method === "POST" && convStateMatch) {
        const leadId = decodeURIComponent(convStateMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const nextState = body?.state === "paused_manual"
          ? registerManualIntervention(db, leadId, body?.source || "dashboard_panel")
          : setConversationState(db, leadId, {
              state: body?.state,
              score: body?.score,
              reason: body?.reason || "Alterado manualmente no painel",
              source: body?.source || "dashboard_panel",
            });
        // Sincroniza flag bot_paused na tabela leads para compatibilidade com painel existente
        updateLeadState(db, leadId, {
          bot_paused: nextState.state !== "active_ai" ? 1 : 0,
          ...(nextState.state === "optout" ? { opt_out: 1 } : {}),
          ...(nextState.state === "closed"
            ? { stage: "venda_concluida", closed_outcome: "venda_concluida", delivered_at: new Date().toISOString() }
            : {}),
        });
        sendJson(res, 200, { ok: true, conversationState: nextState });
        return;
      }

      if (method === "GET" && convStateMatch) {
        const leadId = decodeURIComponent(convStateMatch[1]);
        sendJson(res, 200, { ok: true, conversationState: getConversationState(db, leadId) });
        return;
      }

      // --- Sprint 1: Limpeza Segura, Arquivamento, Proteção, Cidades-Alvo & Oferta Comercial ---
      if (method === "POST" && pathname === "/api/maintenance/cleanup") {
        const body = await readJsonBody(req);
        const result = executeCleanup(db, {
          workspaceRoot: config.rootDir,
          dryRun: Boolean(body?.dryRun),
          outsideActiveCities: Boolean(body?.outsideActiveCities),
          discarded: Boolean(body?.discarded),
          oldRuns: Boolean(body?.oldRuns),
          orphanDemos: Boolean(body?.orphanDemos),
          selectedLeadIds: Array.isArray(body?.selectedLeadIds) ? body.selectedLeadIds : [],
        });
        sendJson(res, 200, result);
        return;
      }

      const archiveMatch = pathname.match(/^\/api\/leads\/([^/]+)\/archive$/);
      if (method === "POST" && archiveMatch) {
        const leadId = decodeURIComponent(archiveMatch[1]);
        const body = await readJsonBody(req);
        const archived = body?.archived !== undefined ? Boolean(body.archived) : true;
        const result = archiveLead(db, leadId, archived);
        if (!result.ok) {
          const status = result.error === "not_found" ? 404 : 409;
          sendJson(res, status, result);
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      const protectMatch = pathname.match(/^\/api\/leads\/([^/]+)\/protect$/);
      if (method === "POST" && protectMatch) {
        const leadId = decodeURIComponent(protectMatch[1]);
        const body = await readJsonBody(req);
        const existing = getLeadById(db, leadId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: "not_found" });
          return;
        }
        const nextProt = body?.protected !== undefined ? Boolean(body.protected) : !existing.protected;
        const updated = setLeadProtected(db, leadId, nextProt);
        sendJson(res, 200, { ok: true, lead: updated });
        return;
      }

      const readyForSaleMatch = pathname.match(/^\/api\/leads\/([^/]+)\/ready-for-sale$/);
      if (method === "POST" && readyForSaleMatch) {
        const leadId = decodeURIComponent(readyForSaleMatch[1]);
        const body = await readJsonBody(req);
        const existing = getLeadById(db, leadId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: "not_found" });
          return;
        }
        const nextReady = body?.ready_for_sale !== undefined ? Boolean(body.ready_for_sale) : !existing.ready_for_sale;
        const updated = setLeadReadyForSale(db, leadId, nextReady);
        sendJson(res, 200, { ok: true, lead: updated });
        return;
      }

      if (method === "GET" && pathname === "/api/config/target-cities") {
        sendJson(res, 200, { ok: true, cities: getTargetCities(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/config/target-cities") {
        const body = await readJsonBody(req);
        const cities = setTargetCities(db, Array.isArray(body?.cities) ? body.cities : []);
        addAuditLog(db, {
          level: "info",
          category: "config",
          message: `Cidades-alvo do Scraper atualizadas (${cities.length}): ${cities.join(", ")}`,
        });
        sendJson(res, 200, { ok: true, cities });
        return;
      }

      if (method === "GET" && pathname === "/api/config/offer") {
        sendJson(res, 200, { ok: true, offer: getCommercialConfig(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/config/offer") {
        const body = await readJsonBody(req);
        const offer = setCommercialConfig(db, body || {});
        addAuditLog(db, {
          level: "info",
          category: "config",
          message: `Oferta comercial atualizada: R$ ${offer.defaultValueBrl}, teto diário ${offer.dailyCap}/dia.`,
        });
        sendJson(res, 200, { ok: true, offer });
        return;
      }

      // --- Sprint 3: Importador Mágico IA, Presets Visuais Reutilizáveis & Promover para Produção ---
      if (method === "GET" && pathname === "/api/config/visual-presets") {
        sendJson(res, 200, { ok: true, presets: getVisualPresets(db) });
        return;
      }

      if (method === "POST" && pathname === "/api/config/visual-presets") {
        const body = await readJsonBody(req);
        const saved = saveVisualPreset(db, body || {});
        if (!saved.ok) {
          sendJson(res, 400, saved);
          return;
        }
        sendJson(res, 200, saved);
        return;
      }

      const presetDelMatch = pathname.match(/^\/api\/config\/visual-presets\/([^/]+)$/);
      if (method === "DELETE" && presetDelMatch) {
        const del = deleteVisualPreset(db, decodeURIComponent(presetDelMatch[1]));
        sendJson(res, 200, del);
        return;
      }

      const importTextMatch = pathname.match(/^\/api\/leads\/([^/]+)\/import-text$/);
      if (method === "POST" && importTextMatch) {
        const leadId = decodeURIComponent(importTextMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const result = await structureRawTextWithAi({
          rawText: body?.rawText || "",
          niche: body?.niche || lead.niche || "barbearia",
          apiKey: config.geminiApiKey || "",
          model: config.geminiModel || "gemini-3.5-flash-lite",
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const promoteMatch = pathname.match(/^\/api\/leads\/([^/]+)\/promote$/);
      if (method === "POST" && promoteMatch) {
        const leadId = decodeURIComponent(promoteMatch[1]);
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found" });
          return;
        }
        const body = await readJsonBody(req);
        const existingContent = getLeadSiteContent(db, leadId)?.content || {};
        const nextContent = {
          ...existingContent,
          seo: {
            ...(existingContent.seo || {}),
            indexMode: "index",
            officialSiteConfirmed: true,
          },
        };
        saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: "Promovido para produção (index, follow oficial)",
          updatedBy: "admin",
        });
        const promotedLead = updateLeadState(db, leadId, {
          stage: "venda_concluida",
          closed_outcome: "venda_concluida",
          delivered_at: lead.delivered_at || new Date().toISOString(),
          closed_at: new Date().toISOString(),
          protected: 1,
        });

        let rebuilt = null;
        try {
          rebuilt = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            playbook,
            allowOverwriteExisting: true,
          });
        } catch (err) {
          rebuilt = { ok: false, error: String(err?.message || err) };
        }

        let published = { ok: false, skipped: true, reason: "auto_publish_disabled" };
        if (config.autoPublishCloudflare || body?.publishNow === true) {
          if (config.autoPublishCloudflare) {
            try {
              const targetFolder = rebuilt?.demoFolderName || resolveDemoFolderName(promotedLead);
              published = await publishDemoToCloudflarePages({
                db,
                workspaceRoot: config.rootDir,
                lead: promotedLead,
                demoFolderName: targetFolder,
                dryRun: Boolean(body?.dryRun),
              });
            } catch (err) {
              published = { ok: false, error: String(err?.message || err) };
            }
          }
        }

        const finalUrl = published?.publicUrl || rebuilt?.demoUrl || promotedLead?.demo_url || "";
        const deliveryMessage = `Parabéns! O site oficial da ${promotedLead.nome} já está no ar e indexável no Google:\n${finalUrl}\nQualquer ajuste que precisar, é só chamar por aqui!`;
        addAuditLog(db, {
          level: "info",
          category: "promote",
          lead_id: leadId,
          message: `Lead promovido para produção (${finalUrl || "build local"}).`,
        });

        sendJson(res, 200, {
          ok: true,
          lead: promotedLead,
          rebuilt: Boolean(rebuilt?.ok),
          published,
          finalUrl,
          deliveryMessage,
        });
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
        const tax = resolveLeadTaxonomy({
          categoria: body?.categoria || "comida",
          subcategoria: body?.subcategoria || "",
          niche: body?.niche || "delivery",
        });
        if (!isNicheProspectingEnabled(tax.categoria)) {
          sendJson(res, 400, {
            ok: false,
            error: "niche_locked",
            message: `O nicho "${tax.categoriaLabel}" está bloqueado no momento. Apenas "Comida" está ativo na prospecção.`,
          });
          return;
        }
        const mode =
          body?.mode === "simulacao"
            ? "simulacao"
            : body?.mode === "google_maps_web" || body?.mode === "google_places"
              ? "google_maps_web"
              : "auto";
        const cityStr = String(body?.city || "").trim();
        const activeCities = getTargetCities(db);
        // Nunca enviar query sem cidade (evita Google Maps cair na geolocalização do IP em PE).
        const explicitQuery = String(body?.query || "").trim();
        const subKey = String(body?.subcategoria || tax.subcategoria || "").trim().toLowerCase();
        const defaultQuery = explicitQuery
          ? explicitQuery
          : cityStr && tax.termosBusca?.[0]
            ? `${tax.termosBusca[0]} em ${cityStr}`
            : subKey && tax.termosBusca?.[0]
              ? tax.termosBusca[0]
              : "";
        const result = await runProspectingBatch({
          db,
          playbook: { ...playbook, regioes_permitidas: activeCities },
          mode,
          niche: tax.legacyNiche || String(body?.niche || "barbearia").trim(),
          subcategoria: subKey,
          city: cityStr,
          limit: Number(body?.limit ?? config.prospectDailyTarget ?? playbook?.guardrails?.limite_prospeccao_dia_max ?? 15),
          query: defaultQuery,
          chromiumExecutablePath: config.chromiumExecutablePath || "",
          provider,
          geminiApiKey: config.geminiApiKey || "",
          geminiModel: config.geminiModel || "gemini-3.5-flash-lite",
          workspaceRoot: config.rootDir,
          dryRun: Boolean(body?.dryRun),
        });
        if (result.ok && Array.isArray(result.inserted)) {
          for (const item of result.inserted) {
            if (item?.id) {
              updateLeadState(db, item.id, {
                categoria: tax.categoria,
                subcategoria: tax.subcategoria,
                builder_key: tax.builderKey,
                schema_json_ld: tax.schemaJsonLd,
              });
            }
          }
        }
        sendJson(res, result.ok ? 200 : 400, { ...result, taxonomy: tax });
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
        const tax = resolveLeadTaxonomy({
          categoria: body?.categoria || "comida",
          subcategoria: body?.subcategoria || "",
          niche: body?.niche || "delivery",
        });
        if (!isNicheProspectingEnabled(tax.categoria)) {
          sendJson(res, 400, {
            ok: false,
            error: "niche_locked",
            message: `O nicho "${tax.categoriaLabel}" está bloqueado no momento. Apenas "Comida" está ativo na prospecção.`,
          });
          return;
        }
        const cityStr = String(body?.city || "").trim();
        const explicitQuery = String(body?.query || "").trim();
        const resolvedQuery = explicitQuery
          ? explicitQuery
          : tax.subcategoria && tax.termosBusca?.[0]
            ? (cityStr ? `${tax.termosBusca[0]} em ${cityStr}` : tax.termosBusca[0])
            : "";
        const result = await runProspectingBatch({
          db,
          playbook: { ...playbook, regioes_permitidas: getTargetCities(db) },
          mode,
          niche: tax.legacyNiche || String(body?.niche || "barbearia").trim(),
          subcategoria: tax.subcategoria || "",
          city: cityStr,
          limit: Number(body?.limit ?? config.prospectDailyTarget ?? playbook?.guardrails?.limite_prospeccao_dia_max ?? 15),
          query: resolvedQuery,
          chromiumExecutablePath: config.chromiumExecutablePath || "",
          provider,
          geminiApiKey: config.geminiApiKey || "",
          geminiModel: config.geminiModel || "gemini-3.5-flash-lite",
          workspaceRoot: config.rootDir,
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, result.ok ? 200 : 400, { ...result, taxonomy: tax });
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
          if (mapped.role !== "logo" && typeof sharp === "function") {
            try {
              const meta = await sharp(buf).metadata();
              if (meta?.format && meta.format !== "svg" && meta.format !== "gif") {
                const pipe = sharp(buf).rotate();
                if ((meta.width || 0) > 1600) {
                  pipe.resize({ width: 1600, withoutEnlargement: true });
                }
                const webpBuf = await pipe.webp({ quality: 82 }).toBuffer();
                if (webpBuf && webpBuf.length > 0 && webpBuf.length < buf.length * 1.15) {
                  buf = webpBuf;
                  const baseName = String(f.filename || "upload").replace(/\.[a-z0-9]+$/i, "");
                  f.filename = `${baseName}.webp`;
                }
              }
            } catch {
              // Fallback seguro: mantém buffer original caso sharp falhe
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
        const resolvePhotoPublicUrl = (pObj, roleKey = "") => {
          const raw = String(pObj?.rawFile || pObj?.localPath || pObj?.relativePath || pObj?.src || pObj?.filename || "").trim();
          if (!raw) return "";
          if (/^https?:\/\//i.test(raw)) return raw;
          const absSrc = path.isAbsolute(raw) ? raw : path.join(demoDir, raw);
          if (fs.existsSync(absSrc)) {
            const ext = path.extname(absSrc).toLowerCase() || ".jpg";
            const publicName = roleKey === "hero" ? `hero-custom${ext}` : roleKey === "logo" ? `logo-custom${ext}` : path.basename(absSrc);
            const publicAbs = path.join(demoDir, "assets", publicName);
            fs.mkdirSync(path.dirname(publicAbs), { recursive: true });
            try { fs.copyFileSync(absSrc, publicAbs); } catch {}
            return `./assets/${publicName}`;
          }
          if (raw.startsWith("./") || raw.startsWith("/")) return raw;
          if (raw.includes("assets/")) return `./${raw.slice(raw.indexOf("assets/"))}`;
          return `./assets/${path.basename(raw)}`;
        };

        if (mapped.role === "hero" || mapped.role === "logo") {
          const pickedPhoto = firstPhoto || (result.dossier?.photos || []).find((p) => p.id === boundPhotoId) || null;
          const pubUrl = resolvePhotoPublicUrl(pickedPhoto, mapped.role);
          if (pubUrl) {
            const prevSite = getLeadSiteContent(db, leadId);
            const cur = normalizeEditableContent({ ...(prevSite?.content || {}), niche: detectLeadTemplateNiche(lead) });
            const patchContent = mapped.role === "hero" ? { ...cur, heroImageUrl: pubUrl } : { ...cur, logoUrl: pubUrl };
            const saved = saveLeadSiteContent(db, {
              leadId,
              content: patchContent,
              summary: mapped.role === "hero" ? "Foto da Hero atualizada via upload" : "Logo da marca atualizada via upload",
              updatedBy: "assets_upload",
            });
            updatedEditable = saved?.content || null;
            if (mapped.role === "logo") updateLeadState(db, leadId, { logo_url: pubUrl });
          }
        } else if (mapped.role === "product" || mapped.role === "team") {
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
        const resolvePhotoPublicUrl = (pObj, roleKey = "") => {
          const raw = String(pObj?.rawFile || pObj?.localPath || pObj?.relativePath || pObj?.src || pObj?.filename || "").trim();
          if (!raw) return "";
          if (/^https?:\/\//i.test(raw)) return raw;
          const absSrc = path.isAbsolute(raw) ? raw : path.join(demoDir, raw);
          if (fs.existsSync(absSrc)) {
            const ext = path.extname(absSrc).toLowerCase() || ".jpg";
            const publicName = roleKey === "hero" ? `hero-custom${ext}` : roleKey === "logo" ? `logo-custom${ext}` : path.basename(absSrc);
            const publicAbs = path.join(demoDir, "assets", publicName);
            fs.mkdirSync(path.dirname(publicAbs), { recursive: true });
            try { fs.copyFileSync(absSrc, publicAbs); } catch {}
            return `./assets/${publicName}`;
          }
          if (raw.startsWith("./") || raw.startsWith("/")) return raw;
          if (raw.includes("assets/")) return `./${raw.slice(raw.indexOf("assets/"))}`;
          return `./assets/${path.basename(raw)}`;
        };

        if (mapped.role === "hero" || mapped.role === "logo") {
          const pickedPhoto = (updatedDossier?.photos || []).find((p) => p.id === photoId) || null;
          const pubUrl = resolvePhotoPublicUrl(pickedPhoto, mapped.role);
          if (pubUrl) {
            const prevSite = getLeadSiteContent(db, leadId);
            const cur = normalizeEditableContent({ ...(prevSite?.content || {}), niche: detectLeadTemplateNiche(lead) });
            const patchContent = mapped.role === "hero" ? { ...cur, heroImageUrl: pubUrl } : { ...cur, logoUrl: pubUrl };
            const saved = saveLeadSiteContent(db, {
              leadId,
              content: patchContent,
              summary: mapped.role === "hero" ? "Foto da Hero atribuída" : "Logo da marca atribuída",
              updatedBy: "assets_assign",
            });
            updatedEditable = saved?.content || null;
            if (mapped.role === "logo") updateLeadState(db, leadId, { logo_url: pubUrl });
          }
        } else if (mapped.role === "product" || mapped.role === "team") {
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

      const previewCardMatch = pathname.match(/^\/api\/leads\/([^/]+)\/(?:preview-card|whatsapp-card)$/);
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
        try {
          const forceCapture = reqUrl.searchParams.get("refresh") === "1";
          const result = await generateWhatsAppCardPng({
            workspaceRoot: config.rootDir,
            lead,
            forceCapture,
          });
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            "Content-Type": "image/png",
            "Content-Disposition": `attachment; filename="${result.filename}"`,
            "Cache-Control": "no-store",
          });
          res.end(result.buffer);
          return;
        } catch (err) {
          sendJson(res, 500, { ok: false, error: "preview_card_failed", message: err?.message || "Erro ao gerar card WhatsApp." });
          return;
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
        const isFoodLead = /comida|food|delivery|burger|pizza|sushi/i.test(
          `${existing?.nicho || ""} ${existing?.subnicho || ""} ${existing?.nome || ""}`
        );
        const nextDir =
          !rawDir || rawDir === "auto"
            ? null
            : normalizeArtDirection(rawDir) || normalizeFoodArtDirection(rawDir);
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
        const inferredArtDirection = isFoodLead
          ? selectFoodArtDirection({ ...updated, art_direction: null }).key
          : selectBarbeariaArtDirection({ lead: { ...updated, art_direction: null } }).key;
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
          let updatedLead = updateLeadState(db, leadId, { instagram: normalized.handle });
          const confRes = confirmInstagramProfile({
            lead: updatedLead,
            demoDir,
            instagramInput: rawIg,
            profileName: body?.profileName || "",
            avatarUrl: body?.avatarUrl || "",
          });
          // Tenta capturar automaticamente a logo do Instagram (fallback silencioso se bloqueado)
          const logoRes = await fetchAndSaveInstagramLogo({
            instagramInput: rawIg,
            demoDir,
            avatarHintUrl: body?.avatarUrl || confRes?.dossier?.profile?.avatarUrl || "",
          });
          if (logoRes.logoFetched && logoRes.logoUrl) {
            updatedLead = updateLeadState(db, leadId, { logo_url: logoRes.logoUrl });
            const prevSite = getLeadSiteContent(db, leadId);
            const nextContent = {
              ...normalizeEditableContent(prevSite?.content || {}),
              logoUrl: logoRes.logoUrl,
            };
            saveLeadSiteContent(db, {
              leadId,
              content: nextContent,
              summary: "Logo capturada automaticamente do Instagram",
              updatedBy: "instagram_logo",
            });
          }
          addAuditLog(db, {
            level: "info",
            category: "instagram_confirmed",
            lead_id: leadId,
            message: `Perfil Instagram confirmado: ${normalized.handle} (logo: ${logoRes.logoFetched ? "capturada" : "fallback manual"}).`,
          });
          sendJson(res, 200, {
            ok: true,
            dossier: confRes.dossier,
            lead: updatedLead,
            logoFetched: Boolean(logoRes.logoFetched),
            logoUrl: logoRes.logoUrl || updatedLead.logo_url || "",
            logoMessage: logoRes.message || "",
          });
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

        // Tenta capturar a logo automaticamente junto à coleta do Instagram
        const logoRes = await fetchAndSaveInstagramLogo({
          instagramInput: rawIg,
          demoDir,
          avatarHintUrl: dossier?.profile?.avatarUrl || "",
        });
        if (logoRes.logoFetched && logoRes.logoUrl) {
          updatedLead = updateLeadState(db, leadId, { logo_url: logoRes.logoUrl });
          const latestSite = getLeadSiteContent(db, leadId);
          saveLeadSiteContent(db, {
            leadId,
            content: { ...normalizeEditableContent(latestSite?.content || {}), logoUrl: logoRes.logoUrl },
            summary: "Logo capturada automaticamente do Instagram",
            updatedBy: "instagram_logo",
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
          logoFetched: Boolean(logoRes?.logoFetched),
          logoUrl: logoRes?.logoUrl || updatedLead?.logo_url || "",
          logoMessage: logoRes?.message || "",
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
        const rawSavePayload = body?.content || body || {};
        const validation = validateEditableContentPayload(
          { ...rawSavePayload, niche: detectLeadTemplateNiche(lead) },
          { allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest) }
        );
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
        const explicitBodyTplId = String(body?.templateId || body?.content?.templateId || "").trim();
        const validExplicitTpl = explicitBodyTplId ? getTemplateById(explicitBodyTplId) : null;
        const contentToSave = {
          ...validation.content,
          ...(validExplicitTpl ? { templateId: validExplicitTpl.id } : {}),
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
        if (validExplicitTpl) {
          leadPatch.builder_key = validExplicitTpl.id;
        }
        if (contentToSave.appearance?.artDirection && nextLocks.artDirection) {
          const normDir =
            normalizeArtDirection(contentToSave.appearance.artDirection) ||
            normalizeFoodArtDirection(contentToSave.appearance.artDirection);
          if (normDir) leadPatch.art_direction = normDir;
        }
        if (contentToSave.appearance?.brandAccent && nextLocks.palette) {
          leadPatch.brand_accent = contentToSave.appearance.brandAccent;
        }
        if (Object.keys(leadPatch).length > 0) {
          updatedLead = updateLeadState(db, leadId, leadPatch);
        }

        let buildResult = null;
        let deployResult = null;
        let demoTarget = "local";
        const cacheBust = String(Date.now());
        if (body?.regenerate === true) {
          buildResult = await buildDemoForLead({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            templateId: validExplicitTpl?.id || contentToSave.templateId || "",
            playbook: playbook || {},
          });
          if (buildResult?.ok && buildResult.lead) {
            updatedLead = buildResult.lead;
          }
          const isPublishedCf =
            buildResult?.ok &&
            /^https:\/\/[a-z0-9.-]+\.pages\.dev/i.test(updatedLead?.demo_url || "");
          if (isPublishedCf && config.cloudflareApiToken && config.cloudflareAccountId) {
            deployResult = await publishDemoToCloudflarePages({
              db,
              workspaceRoot: config.rootDir,
              leadId,
              apiToken: config.cloudflareApiToken,
              accountId: config.cloudflareAccountId,
              dryRun: false,
            });
            if (deployResult?.ok) {
              demoTarget = "cloudflare";
              if (deployResult.lead) updatedLead = deployResult.lead;
            }
          } else if (isPublishedCf) {
            demoTarget = "local";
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
          deployResult,
          demoTarget,
          cacheBust,
          templateId: validExplicitTpl?.id || contentToSave.templateId || updatedLead?.builder_key || "",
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

      // === Sincronizador de Cardápio Digital (nicho food: Goomer, InstaDelivery, Brendi, Anota AI, Cardápio Web, OlaClick) ===
      // Public tracked preview redirect: /p/:slug -> logs view & 302 redirects to live site
      const trackedPreviewMatch = pathname.match(/^\/p\/([^/]+)\/?$/);
      if (method === "GET" && trackedPreviewMatch) {
        const slug = decodeURIComponent(trackedPreviewMatch[1]).trim();
        const lead = getLeadById(db, slug) || getLeadById(db, slug.replace(/^demo-/, ""));
        if (!lead) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Prévia não encontrada.");
          return;
        }
        try {
          recordPreviewView(db, {
            leadId: lead.id,
            slug,
            userAgent: req.headers["user-agent"] || "",
            referer: req.headers.referer || "",
          });
          // Send real-time WhatsApp alert to owner (10-min cooldown per lead)
          const alertTo = String(config.handoffWhatsapp || process.env.HANDOFF_WHATSAPP || "").replace(/\D/g, "");
          const lastAlert = previewAlertCooldown.get(lead.id) || 0;
          if (alertTo && provider?.sendText && Date.now() - lastAlert > PREVIEW_ALERT_COOLDOWN_MS) {
            previewAlertCooldown.set(lead.id, Date.now());
            const alertMsg = `👀 *${lead.nome}* acabou de abrir sua prévia!\n\nHora de chamar no WhatsApp enquanto ele está olhando.`;
            Promise.resolve(provider.sendText(alertTo, alertMsg)).catch(() => {});
          }
        } catch {}
        const target =
          lead.demo_url && /^https?:\/\//i.test(String(lead.demo_url))
            ? String(lead.demo_url)
            : lead.demo_url || `/demos/${lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`}/`;
        res.writeHead(302, { Location: target, "Cache-Control": "no-store" });
        res.end();
        return;
      }

      const salesKitMatch = pathname.match(/^\/api\/leads\/([^/]+)\/sales-kit$/);
      if (method === "GET" && salesKitMatch) {
        const leadId = decodeURIComponent(salesKitMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const host = req.headers.host || `127.0.0.1:${config.port}`;
        const proto = req.headers["x-forwarded-proto"] || "http";
        const baseOrigin = `${proto}://${host}`;
        sendJson(res, 200, buildSalesKit({ lead, baseOrigin, db }));
        return;
      }

      const qaAuditMatch = pathname.match(/^\/api\/leads\/([^/]+)\/qa-audit$/);
      if ((method === "POST" || method === "GET") && qaAuditMatch) {
        const leadId = decodeURIComponent(qaAuditMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        try {
          const report = await runSiteQaAudit({
            workspaceRoot: config.rootDir,
            lead,
          });
          if (report.ok) {
            addAuditLog(db, {
              level: report.approved ? "info" : "warn",
              category: "qa_audit",
              lead_id: leadId,
              message: `QA visual: ${report.overallScore}/100 (${report.verdict}).`,
              details: report,
            });
          }
          sendJson(res, report.ok ? 200 : 422, report);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: "qa_audit_failed", message: err.message });
        }
        return;
      }

      if (method === "GET" && pathname === "/api/dashboard/sales-summary") {
        sendJson(res, 200, getDashboardSalesSummary(db));
        return;
      }

      const proposalPageMatch = pathname.match(/^\/proposta\/([^/]+)\/?$/);
      if (method === "GET" && proposalPageMatch) {
        const slug = decodeURIComponent(proposalPageMatch[1]).trim();
        const lead = getLeadById(db, slug) || getLeadById(db, slug.replace(/^demo-/, ""));
        if (!lead) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Proposta não encontrada.");
          return;
        }
        const host = req.headers.host || `127.0.0.1:${config.port}`;
        const proto = req.headers["x-forwarded-proto"] || "http";
        const baseOrigin = `${proto}://${host}`;
        const valueNum = Number(lead.negotiated_value_brl || 0);
        const valueBrl = valueNum > 0
          ? valueNum.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
          : "R$ 297";
        const html = renderProposalPageHtml({
          lead,
          valueBrl,
          ownerWhatsapp: config.handoffWhatsapp || process.env.HANDOFF_WHATSAPP || "",
          baseOrigin,
        });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(html);
        return;
      }

      const promoteOfficialMatch = pathname.match(/^\/api\/leads\/([^/]+)\/promote-official$/);
      if (method === "POST" && promoteOfficialMatch) {
        const leadId = decodeURIComponent(promoteOfficialMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const result = promoteLeadToOfficialSite({
          db,
          workspaceRoot: config.rootDir,
          lead,
          domain: String(body?.domain || "").trim(),
        });
        sendJson(res, result.statusCode || (result.ok ? 200 : 500), result);
        return;
      }

      const beforeAfterMatch = pathname.match(/^\/api\/leads\/([^/]+)\/before-after-card$/);
      if (method === "GET" && beforeAfterMatch) {
        const leadId = decodeURIComponent(beforeAfterMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        try {
          const forceRefresh = url.searchParams.get("refresh") === "1";
          const result = await generateBeforeAfterCardPng({
            workspaceRoot: config.rootDir,
            lead,
            forceRefresh,
          });
          res.writeHead(200, {
            "Content-Type": "image/png",
            "Cache-Control": "no-store",
            "Content-Disposition": `inline; filename="antes-depois-${leadId.replace(/[^a-z0-9-_]/gi, "-")}.png"`,
          });
          res.end(result.buffer);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: "before_after_failed", message: err.message });
        }
        return;
      }

      const previewStatsMatch = pathname.match(/^\/api\/leads\/([^/]+)\/preview-stats$/);
      if (method === "GET" && previewStatsMatch) {
        const leadId = decodeURIComponent(previewStatsMatch[1]).trim();
        sendJson(res, 200, { ok: true, leadId, ...getPreviewViewStats(db, leadId) });
        return;
      }

      const oneClickMatch = pathname.match(/^\/api\/leads\/([^/]+)\/one-click-build$/);
      if (method === "POST" && oneClickMatch) {
        const leadId = decodeURIComponent(oneClickMatch[1]).trim();
        const body = await readJsonBody(req).catch(() => ({}));
        const result = await runOneClickBuild({
          db,
          config,
          workspaceRoot: config.rootDir,
          leadId,
          playbook: playbook || {},
          forceSyncMenu: Boolean(body?.forceSyncMenu),
          skipPublish: Boolean(body?.skipPublish),
          skipCard: Boolean(body?.skipCard),
        });
        sendJson(res, result.statusCode || (result.ok ? 200 : 500), result);
        return;
      }

      const syncMenuMatch = pathname.match(/^\/api\/leads\/([^/]+)\/sync-menu$/);
      if (method === "POST" && syncMenuMatch) {
        const leadId = decodeURIComponent(syncMenuMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const menuUrl = String(body?.url || lead.order_url || "").trim();
        if (!menuUrl) {
          sendJson(res, 400, { ok: false, error: "missing_menu_url", message: "Informe a URL pública do cardápio digital." });
          return;
        }
        const result = await syncFoodMenuFromUrl({
          url: menuUrl,
          allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
        });
        // Sempre salva order_url + dados reais da loja (logo, endereço, horários, entrega) se retornados
        const leadPatch = {};
        if (result.orderUrl) leadPatch.order_url = result.orderUrl;
        if (result.storeInfo?.logoUrl && !lead.logo_url) leadPatch.logo_url = result.storeInfo.logoUrl;
        if (result.storeInfo?.address && !lead.endereco) leadPatch.endereco = result.storeInfo.address;
        if (Object.keys(leadPatch).length > 0) {
          updateLeadState(db, leadId, leadPatch);
        }
        const prevContent = normalizeEditableContent({
          ...(getLeadSiteContent(db, leadId)?.content || {}),
          niche: detectLeadTemplateNiche(lead),
        });
        const nextContent = {
          ...prevContent,
          ...(result.orderUrl ? { orderUrl: result.orderUrl } : {}),
          ...(result.storeInfo?.logoUrl && !prevContent.logoUrl ? { logoUrl: result.storeInfo.logoUrl } : {}),
          ...(result.storeInfo?.hoursSummary
            ? { location: { ...(prevContent.location || {}), hoursSummary: result.storeInfo.hoursSummary, address: result.storeInfo.address || prevContent.location?.address || "" } }
            : {}),
        };
        if (result.ok && Array.isArray(result.items) && result.items.length > 0) {
          nextContent.services = result.items;
          nextContent.categories = Array.isArray(result.categories) ? result.categories : [];
        }
        const saved = saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: result.ok
            ? `Cardápio sincronizado via ${result.platformLabel} (${result.totalItems} itens)`
            : `URL do cardápio salva (${result.platformLabel || "food"})`,
          updatedBy: "menu_sync",
        });
        addAuditLog(db, {
          level: result.ok ? "info" : "warn",
          category: "food_menu_sync",
          lead_id: leadId,
          message: result.ok
            ? `Cardápio sincronizado (${result.platformLabel}): ${result.totalItems} itens.`
            : `Falha na extração de cardápio (${menuUrl}): ${result.message}`,
        });
        sendJson(res, result.ok ? 200 : 422, {
          ...result,
          revision: saved.revision,
          editable: saved.content,
          lead: getLeadById(db, leadId),
        });
        return;
      }

      // === Kit de Entrega com QR Code + Regras + Pós-venda (15 dias) ===
      const deliveryKitMatch = pathname.match(/^\/api\/leads\/([^/]+)\/delivery-kit$/);
      if (method === "GET" && deliveryKitMatch) {
        const leadId = decodeURIComponent(deliveryKitMatch[1]).trim();
        const lead = getLeadById(db, leadId);
        if (!lead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const officialUrl = String(
          lead.demo_url && /^https?:\/\//i.test(lead.demo_url)
            ? lead.demo_url
            : `http://127.0.0.1:${config.port || 8790}${lead.demo_url || `/demo/${encodeURIComponent(lead.id)}`}`
        );
        let qrDataUrl = "";
        try {
          const qrMod = await import("qrcode");
          const QRCode = qrMod.default || qrMod;
          qrDataUrl = await QRCode.toDataURL(officialUrl, {
            width: 360,
            margin: 2,
            color: { dark: "#111111", light: "#FFFFFF" },
          });
        } catch {
          qrDataUrl = "";
        }
        const deliveredBase = lead.delivered_at || lead.closed_at || lead.updated_at || new Date().toISOString();
        const deliveredMs = Date.parse(deliveredBase) || Date.now();
        const followUp15Ms = deliveredMs + 15 * 24 * 60 * 60 * 1000;
        const followUp15Date = new Date(followUp15Ms).toISOString().slice(0, 10);
        const followUp15Due = Date.now() >= followUp15Ms;

        sendJson(res, 200, {
          ok: true,
          leadId: lead.id,
          nome: lead.nome || lead.id,
          officialUrl,
          qrDataUrl,
          tip: "Cole o link na bio do Instagram e no perfil do Google Maps para converter visitas em pedidos.",
          rules: "2 ajustes grátis na entrega · Depois: R$ 30 avulso por alteração ou R$ 50/mês opcional (até 7 alterações de itens, preços ou fotos, sem mudança de layout).",
          deliveredAt: deliveredBase,
          followUp15Date,
          followUp15Due,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/post-sale/due") {
        const all = listLeads(db, { includeArchived: false });
        const nowMs = Date.now();
        const items = all
          .filter((l) => ["cliente", "venda_concluida", "fechado"].includes(String(l.stage || "").toLowerCase()) || String(l.closed_outcome || "").toLowerCase() === "fechado")
          .map((l) => {
            const base = l.delivered_at || l.closed_at || l.updated_at || new Date().toISOString();
            const baseMs = Date.parse(base) || nowMs;
            const daysSince = Math.floor((nowMs - baseMs) / (24 * 60 * 60 * 1000));
            return {
              id: l.id,
              nome: l.nome || l.id,
              whatsapp: l.whatsapp || "",
              whatsapp_digits: l.whatsapp_digits || "",
              demo_url: l.demo_url || "",
              deliveredAt: base,
              daysSince,
              due15Days: daysSince >= 15,
            };
          })
          .sort((a, b) => b.daysSince - a.daysSince);
        sendJson(res, 200, { ok: true, items, dueCount: items.filter((i) => i.due15Days).length });
        return;
      }

      const leadTemplateMatch = pathname.match(/^\/api\/leads\/([^/]+)\/template$/);
      if (method === "POST" && leadTemplateMatch) {
        const leadId = decodeURIComponent(leadTemplateMatch[1]).trim();
        const targetLead = getLeadById(db, leadId);
        if (!targetLead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const requestedTemplateId = String(body?.templateId || "").trim();
        const tpl = getTemplateById(requestedTemplateId);
        if (!tpl) {
          sendJson(res, 400, { ok: false, error: "invalid_template_id", message: `Template inválido: ${requestedTemplateId || "(vazio)"}.` });
          return;
        }
        const prevContent = normalizeEditableContent(getLeadSiteContent(db, leadId)?.content || {});
        const nextContent = { ...prevContent, templateId: tpl.id };
        if (nextContent.appearance) delete nextContent.appearance.theme;
        saveLeadSiteContent(db, {
          leadId,
          content: nextContent,
          summary: `Template alterado para ${tpl.label} (${tpl.id})`,
          updatedBy: "admin",
        });
        const updatedLead = updateLeadState(db, leadId, { builder_key: tpl.id });
        sendJson(res, 200, {
          ok: true,
          templateId: tpl.id,
          label: tpl.label,
          lead: updatedLead,
        });
        return;
      }

      const demoGenMatch = pathname.match(/^\/api\/leads\/([^/]+)\/(?:demo\/generate|regenerate)$/);
      if (method === "POST" && demoGenMatch) {
        const leadId = decodeURIComponent(demoGenMatch[1]);
        const targetLead = getLeadById(db, leadId);
        if (!targetLead) {
          sendJson(res, 404, { ok: false, error: "lead_not_found", message: "Lead não encontrado." });
          return;
        }
        const tax = resolveLeadTaxonomy(targetLead);
        if (!tax.templateReady) {
          sendJson(res, 422, {
            ok: false,
            error: "template_pending",
            message: `Template pendente para este nicho (${tax.categoriaLabel} · ${tax.subcategoriaLabel}).`,
            taxonomy: tax,
          });
          return;
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const requestedTemplateId = String(body?.templateId || "").trim();
        const explicitTpl = requestedTemplateId ? getTemplateById(requestedTemplateId) : null;
        if (explicitTpl) {
          const prevContent = normalizeEditableContent(getLeadSiteContent(db, leadId)?.content || {});
          const nextContent = { ...prevContent, templateId: explicitTpl.id };
          if (nextContent.appearance) delete nextContent.appearance.theme;
          saveLeadSiteContent(db, {
            leadId,
            content: nextContent,
            summary: `Template selecionado para regeneração: ${explicitTpl.label} (${explicitTpl.id})`,
            updatedBy: "admin",
          });
          updateLeadState(db, leadId, { builder_key: explicitTpl.id });
        }

        // Auto-sync: se o lead já tem order_url e ainda não tem itens no cardápio, sincroniza antes de gerar a demo
        const existingSiteForSync = getLeadSiteContent(db, leadId)?.content || {};
        const latestLeadForSync = getLeadById(db, leadId);
        if (
          latestLeadForSync?.order_url &&
          detectLeadTemplateNiche(latestLeadForSync) === "food" &&
          (!Array.isArray(existingSiteForSync.services) || existingSiteForSync.services.length === 0)
        ) {
          try {
            const autoMenu = await syncFoodMenuFromUrl({
              url: latestLeadForSync.order_url,
              allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
            });
            if (autoMenu?.ok && Array.isArray(autoMenu.items) && autoMenu.items.length > 0) {
              const patch = {};
              if (autoMenu.storeInfo?.logoUrl && !latestLeadForSync.logo_url) patch.logo_url = autoMenu.storeInfo.logoUrl;
              if (autoMenu.storeInfo?.address && !latestLeadForSync.endereco) patch.endereco = autoMenu.storeInfo.address;
              if (Object.keys(patch).length > 0) updateLeadState(db, leadId, patch);
              const nextSyncContent = {
                ...normalizeEditableContent({ ...existingSiteForSync, niche: "food" }),
                orderUrl: autoMenu.orderUrl || latestLeadForSync.order_url,
                ...(autoMenu.storeInfo?.logoUrl && !existingSiteForSync.logoUrl ? { logoUrl: autoMenu.storeInfo.logoUrl } : {}),
                categories: autoMenu.categories || [],
                services: autoMenu.items,
              };
              saveLeadSiteContent(db, {
                leadId,
                content: nextSyncContent,
                summary: `Auto-sync de cardápio ao gerar site (${autoMenu.totalItems} itens)`,
                updatedBy: "auto_sync",
              });
            }
          } catch {}
        }

        const result = await buildDemoForLead({
          db,
          workspaceRoot: config.rootDir,
          leadId,
          templateId: explicitTpl?.id || "",
          playbook,
        });

        let deployResult = null;
        let demoTarget = "local";
        let finalLead = result.lead || getLeadById(db, leadId);
        const isPublishedCf =
          result.ok && /^https:\/\/[a-z0-9.-]+\.pages\.dev/i.test(finalLead?.demo_url || "");
        if (isPublishedCf && config.cloudflareApiToken && config.cloudflareAccountId) {
          deployResult = await publishDemoToCloudflarePages({
            db,
            workspaceRoot: config.rootDir,
            leadId,
            apiToken: config.cloudflareApiToken,
            accountId: config.cloudflareAccountId,
            dryRun: false,
          });
          if (deployResult?.ok) {
            demoTarget = "cloudflare";
            if (deployResult.lead) finalLead = deployResult.lead;
          }
        }
        const cacheBust = result.cacheBust || String(Date.now());
        sendJson(res, result.ok ? 200 : 400, {
          ...result,
          lead: finalLead,
          taxonomy: tax,
          demoTarget,
          redeployedCloudflare: Boolean(deployResult?.ok),
          deployResult,
          cacheBust,
        });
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

      if (method === "GET" && pathname === "/api/cloudflare/demos") {
        if (!config.cloudflareApiToken || !config.cloudflareAccountId) {
          sendJson(res, 200, {
            ok: false,
            error: "cloudflare_not_configured",
            message: "CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID não estão configurados no .env.",
            projects: [],
          });
          return;
        }
        try {
          const cfRes = await listCloudflarePagesProjects({
            accountId: config.cloudflareAccountId,
            apiToken: config.cloudflareApiToken,
          });
          const allLeads = listLeads(db, { includeArchived: true });
          const APPROVED_STAGES = new Set(["closed", "venda_concluida", "aprovado", "em_producao"]);
          const classifyProject = (p) => {
            const pName = String(p.name || "").toLowerCase();
            const isDemoPrefix = pName.startsWith("demo-");
            const matchedLeads = allLeads.filter((l) => {
              const demoUrl = String(l.demo_url || "").toLowerCase();
              const officialUrl = String(l.official_url || "").toLowerCase();
              return (
                (demoUrl && demoUrl.includes(`//${pName}.pages.dev`)) ||
                (officialUrl && officialUrl.includes(`//${pName}.pages.dev`))
              );
            });
            const approvedLead = matchedLeads.find(
              (l) =>
                APPROVED_STAGES.has(String(l.stage || "").toLowerCase()) ||
                Boolean(l.delivered_at) ||
                (String(l.official_url || "").toLowerCase().includes(`//${pName}.pages.dev`))
            );
            let status = "orphan";
            let reason = "Nenhum lead aponta mais para esta demo.";
            let deletable = isDemoPrefix;
            if (!isDemoPrefix) {
              status = "protected";
              reason = "Projeto oficial (não começa com demo-).";
              deletable = false;
            } else if (approvedLead) {
              status = "protected";
              reason = `Em uso/aprovado por ${approvedLead.nome}.`;
              deletable = false;
            } else if (matchedLeads.length > 0) {
              status = "unapproved";
              const l = matchedLeads[0];
              reason = `Vinculada a ${l.nome} (status: ${l.stage || "rascunho"}).`;
              deletable = true;
            }
            return {
              ...p,
              status,
              deletable,
              reason,
              leadId: matchedLeads[0]?.id || null,
              leadName: matchedLeads[0]?.nome || null,
              leadStage: matchedLeads[0]?.stage || null,
            };
          };
          const projects = (cfRes.projects || []).map(classifyProject).sort((a, b) => {
            const ord = { orphan: 0, unapproved: 1, protected: 2 };
            return (ord[a.status] ?? 9) - (ord[b.status] ?? 9) || a.name.localeCompare(b.name);
          });
          sendJson(res, 200, {
            ok: true,
            total: projects.length,
            orphanCount: projects.filter((p) => p.status === "orphan").length,
            unapprovedCount: projects.filter((p) => p.status === "unapproved").length,
            protectedCount: projects.filter((p) => p.status === "protected").length,
            deletableCount: projects.filter((p) => p.deletable).length,
            projects,
          });
        } catch (err) {
          sendJson(res, 502, {
            ok: false,
            error: "cloudflare_list_failed",
            message: err.message,
            projects: [],
          });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/cloudflare/demos/cleanup") {
        if (!config.cloudflareApiToken || !config.cloudflareAccountId) {
          sendJson(res, 400, {
            ok: false,
            error: "cloudflare_not_configured",
            message: "CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID não estão configurados no .env.",
          });
          return;
        }
        const body = await readJsonBody(req);
        const requested = Array.isArray(body?.projectNames)
          ? body.projectNames.map((n) => String(n || "").trim().toLowerCase()).filter(Boolean)
          : [];
        if (requested.length === 0) {
          sendJson(res, 400, { ok: false, error: "no_projects_selected", message: "Nenhuma demo selecionada." });
          return;
        }
        const allLeads = listLeads(db, { includeArchived: true });
        const APPROVED_STAGES = new Set(["closed", "venda_concluida", "aprovado", "em_producao"]);
        const deleted = [];
        const failed = [];
        const skipped = [];

        for (const pName of [...new Set(requested)]) {
          if (!/^demo-[a-z0-9-]+$/i.test(pName)) {
            skipped.push({ name: pName, reason: "Não começa com demo- (protegido)." });
            continue;
          }
          const matchedLeads = allLeads.filter((l) => {
            const demoUrl = String(l.demo_url || "").toLowerCase();
            const officialUrl = String(l.official_url || "").toLowerCase();
            return (
              (demoUrl && demoUrl.includes(`//${pName}.pages.dev`)) ||
              (officialUrl && officialUrl.includes(`//${pName}.pages.dev`))
            );
          });
          const isApproved = matchedLeads.some(
            (l) =>
              APPROVED_STAGES.has(String(l.stage || "").toLowerCase()) ||
              Boolean(l.delivered_at) ||
              String(l.official_url || "").toLowerCase().includes(`//${pName}.pages.dev`)
          );
          if (isApproved) {
            skipped.push({ name: pName, reason: "Lead aprovado/em produção (protegido)." });
            continue;
          }
          const delRes = await deleteCloudflarePagesProject({
            accountId: config.cloudflareAccountId,
            apiToken: config.cloudflareApiToken,
            projectName: pName,
          });
          if (delRes.ok) {
            for (const l of matchedLeads) {
              updateLeadState(db, l.id, { demo_url: "" });
            }
            deleted.push({ name: pName, alreadyGone: Boolean(delRes.alreadyGone), clearedLeads: matchedLeads.length });
          } else {
            failed.push({ name: pName, message: delRes.message || delRes.error });
          }
        }
        sendJson(res, 200, {
          ok: true,
          deletedCount: deleted.length,
          failedCount: failed.length,
          skippedCount: skipped.length,
          deleted,
          failed,
          skipped,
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
        const nextPaused = !lead.bot_paused;
        const updated = updateLeadState(db, leadId, { bot_paused: nextPaused });
        // Mantém conversation_states sincronizado com o botão IA: Ligada / Pausada
        const convState = nextPaused
          ? registerManualIntervention(db, leadId, "dashboard_toggle_pause")
          : setConversationState(db, leadId, {
              state: "active_ai",
              reason: "IA religada manualmente no painel",
              source: "dashboard_toggle_pause",
            });
        sendJson(res, 200, { ok: true, lead: updated, conversationState: convState });
        return;
      }

      const outreachMatch = pathname.match(/^\/api\/leads\/([^/]+)\/(?:outreach|send)$/);
      if (method === "POST" && outreachMatch) {
        const leadId = decodeURIComponent(outreachMatch[1]);
        const body = await readJsonBody(req);
        const wantsForce = body?.force === true || body?.ignoreHours === true;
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
        if (result.ok) {
          try {
            if (result.providerMsgId && typeof provider.markAutomatedSend === "function") {
              provider.markAutomatedSend(result.providerMsgId);
            }
            registerManualIntervention(db, leadId, "dashboard_panel");
          } catch {}
        }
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
        const simMsgId = `sim-in-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        addMessage(db, {
          lead_id: leadId,
          direction: "in",
          body: text,
          provider_msg_id: simMsgId,
          author: lead.nome || "Cliente (simulação)",
          simulated: 1,
        });
        const decision = await handleSalesIncomingMessage(db, {
          lead,
          messageId: simMsgId,
          incomingText: text,
          demoUrl: lead.demo_url || "",
          apiKey: config.geminiApiKey || "",
          model: config.geminiModel || "gemini-3.5-flash-lite",
        });
        if (decision?.reply) {
          addMessage(db, {
            lead_id: leadId,
            direction: "out",
            body: decision.reply,
            provider_msg_id: `sim-out-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
            author: "sales_engine_sim",
            simulated: 1,
          });
        }
        if (decision?.state === "handoff" || decision?.state === "optout") {
          updateLeadState(db, leadId, {
            bot_paused: 1,
            ...(decision.state === "optout" ? { opt_out: 1 } : {}),
          });
        }
        sendJson(res, 200, { ok: true, simulated: true, result: decision, messages: getMessages(db, leadId, 100) });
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

/**
 * Conecta o Baileys ao Debouncer (9.5s), sendPresenceComposing, novo motor comercial
 * (handleSalesIncomingMessage) e onManualFromMe (sem rodar o negociador legado junto).
 */
export function wireBaileysSalesHandlers({ db, provider, config = {}, debounceMs = 9500, fetchFn = fetch }) {
  ensureSalesAutomationSchema(db);
  const LOCKED_STATES = new Set(["handoff", "optout", "closed", "paused_manual"]);

  function findUniqueLeadByJid(rawJidOrPhone) {
    const keys = phoneMatchKeys(rawJidOrPhone);
    if (keys.length === 0) return null;
    const placeholders = keys.map(() => "?").join(", ");
    const matches = db
      .prepare(`SELECT * FROM leads WHERE whatsapp_digits IN (${placeholders})`)
      .all(...keys);
    return matches.length === 1 ? matches[0] : null; // Nunca associa se for ambíguo
  }

  const debouncer = createMessageDebouncer({
    delayMs: debounceMs,
    onFlush: async (leadId, combinedText, meta = {}) => {
      const lead = getLeadById(db, leadId);
      if (!lead) return;
      const curState = getConversationState(db, lead.id);
      if (LOCKED_STATES.has(curState.state)) return;

      if (meta.remoteJid && typeof provider.sendPresenceComposing === "function") {
        await provider.sendPresenceComposing(meta.remoteJid, 1200);
      }

      const decision = await handleSalesIncomingMessage(db, {
        lead,
        messageId: meta.msgId || "",
        incomingText: combinedText,
        demoUrl: lead.demo_url || "",
        apiKey: config.geminiApiKey || "",
        model: config.geminiModel || "gemini-3.5-flash-lite",
        fetchFn,
      });

      if (decision?.reply && decision.state !== "optout") {
        const targetPhone = meta.remoteJid || lead.whatsapp_jid || lead.whatsapp_digits;
        if (!targetPhone) return;
        try {
          const sent = await provider.sendText(targetPhone, decision.reply);
          if (sent?.ok && sent.id) {
            if (typeof provider.markAutomatedSend === "function") {
              provider.markAutomatedSend(sent.id);
            }
            addMessage(db, {
              lead_id: lead.id,
              direction: "out",
              body: decision.reply,
              provider_msg_id: sent.id,
              author: "sales_engine",
              simulated: sent.simulatedGuard ? 1 : 0,
            });
          }
        } catch (err) {
          addAuditLog(db, {
            level: "error",
            category: "whatsapp_sales_send",
            lead_id: lead.id,
            message: `Falha ao enviar resposta comercial: ${err.message}`,
          });
        }
      }
    },
  });

  const onIncomingMessage = async (incoming) => {
    const rawTarget = incoming?.remoteJid || incoming?.phone || "";
    const lead = findUniqueLeadByJid(rawTarget) || findLeadByPhone(db, rawTarget);
    if (!lead) return { ok: true, skipped: "lead_not_found" };

    // Salva histórico antes do debounce para não perder nenhuma mensagem
    addMessage(db, {
      lead_id: lead.id,
      direction: "in",
      body: String(incoming.text || "").trim(),
      provider_msg_id: incoming.msgId || null,
    });

    const curState = getConversationState(db, lead.id);
    if (LOCKED_STATES.has(curState.state)) {
      return { ok: true, skipped: `state_locked_${curState.state}` };
    }

    debouncer.push(lead.id, incoming.text, {
      remoteJid: incoming.remoteJid || "",
      phone: incoming.phone || "",
      msgId: incoming.msgId || "",
    });
    return { ok: true, queued: true, leadId: lead.id };
  };

  const onManualFromMe = async ({ remoteJid, messageId } = {}) => {
    const msgId = String(messageId || "").trim();
    if (msgId && provider._sentByAutomationIds?.has(msgId)) {
      return { ok: true, skipped: "automated_send" };
    }
    const lead = findUniqueLeadByJid(remoteJid);
    if (!lead) {
      return { ok: true, skipped: "lead_not_found_or_ambiguous" };
    }
    debouncer.cancel(lead.id);
    const updatedState = registerManualIntervention(db, lead.id, "whatsapp_fromMe");
    updateLeadState(db, lead.id, { bot_paused: 1 });
    return { ok: true, leadId: lead.id, state: updatedState.state };
  };

  provider.onIncomingMessage = onIncomingMessage;
  provider.onManualFromMe = onManualFromMe;

  return { debouncer, onIncomingMessage, onManualFromMe };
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
  provider = createWhatsAppProvider(config, {});
  wireBaileysSalesHandlers({ db, provider, config, debounceMs: 9500 });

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

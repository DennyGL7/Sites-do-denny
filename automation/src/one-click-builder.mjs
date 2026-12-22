import fs from "node:fs";
import path from "node:path";
import {
  addAuditLog,
  getLeadById,
  getLeadSiteContent,
  saveLeadSiteContent,
  updateLeadState,
} from "./db.mjs";
import {
  buildDemoForLead,
  publishDemoToCloudflarePages,
  resolveLeadAndDemoDir,
} from "./demo-builder.mjs";
import { syncFoodMenuFromUrl } from "./menu-sync.mjs";
import {
  selectBarbeariaArtDirection,
  selectFoodArtDirection,
} from "./art-direction.mjs";
import {
  detectLeadTemplateNiche,
} from "./template-registry.mjs";
import { normalizeEditableContent } from "./editorial-v3.mjs";
import { generateWhatsAppCardPng } from "./whatsapp-card.mjs";
import { extractLeadDataFromExistingHtml } from "./food-layout-renderer.mjs";
import { applyLocalAssetMapToHtml, cacheRemoteImagesLocally } from "./asset-cache.mjs";

const inFlightBuilds = new Map();

export function isOneClickBuildInFlight(leadId) {
  return inFlightBuilds.has(String(leadId || "").trim());
}

function nowMs() {
  return Date.now();
}

function makeStep(key, label, status, startedAt, detail = "") {
  return {
    key,
    label,
    status, // "ok" | "skipped" | "warn" | "error"
    durationMs: Math.max(0, nowMs() - startedAt),
    detail: String(detail || ""),
  };
}

function checkLocalHtmlQuality(html, { isFood = false, isPublished = false } = {}) {
  const raw = String(html || "");
  const warnings = [];
  let score = 0;

  if (raw.length > 500) {
    score += 20;
  } else {
    warnings.push("HTML gerado parece curto demais.");
  }

  if (/<script[^>]*type=["']application\/ld\+json["']/i.test(raw)) {
    score += 15;
  } else {
    warnings.push("Schema JSON-LD ausente.");
  }

  const imgMatches = [...raw.matchAll(/<img\b[^>]*src=["']([^"']*)["']/gi)];
  const nonEmptyImgs = imgMatches.filter((m) => String(m[1] || "").trim().length > 0);
  if (nonEmptyImgs.length > 0) {
    score += 20;
  } else {
    warnings.push("Nenhuma imagem encontrada no HTML.");
  }

  if (isFood) {
    if (raw.includes('data-food-v2="true"')) {
      score += 15;
    } else {
      warnings.push("Layout novo data-food-v2 não detectado.");
    }
    const embedded = extractLeadDataFromExistingHtml(raw);
    const itemCount = Array.isArray(embedded?.services) ? embedded.services.length : 0;
    if (itemCount > 0) {
      score += 15;
    } else {
      warnings.push("Cardápio sem itens estruturados em lead-data.");
    }
  } else {
    score += 30;
  }

  if (isPublished) {
    score += 15;
  } else {
    warnings.push("Site ainda não confirmado em URL pública.");
  }

  return { score: Math.min(100, score), warnings };
}

/**
 * 1-click end-to-end build pipeline for any niche (`food`, `barber`, `auto`, `beauty`).
 * Enforces per-lead concurrency lock (`409 Conflict` when duplicate click hits).
 */
export async function runOneClickBuild({
  db,
  config = {},
  workspaceRoot = "",
  leadId = "",
  playbook = {},
  forceSyncMenu = false,
  skipPublish = false,
  skipCard = false,
  fetchFn = fetch,
} = {}) {
  const cleanId = String(leadId || "").trim();
  if (!cleanId) {
    return { ok: false, statusCode: 400, error: "missing_lead_id", message: "Informe o leadId." };
  }

  if (inFlightBuilds.has(cleanId)) {
    return {
      ok: false,
      statusCode: 409,
      error: "build_in_progress",
      message: "Já existe uma geração em andamento para este lead. Aguarde concluir.",
    };
  }

  const startedTotal = nowMs();
  const promise = (async () => {
    const steps = [];
    const warnings = [];

    let lead = getLeadById(db, cleanId);
    if (!lead) {
      return { ok: false, statusCode: 404, error: "lead_not_found", message: "Lead não encontrado." };
    }

    const rootDir = workspaceRoot || config.rootDir || process.cwd();
    const tplNiche = detectLeadTemplateNiche(lead);
    const isFood = tplNiche === "food";

    // -------------------------------------------------------------------------
    // Step 1: Sync Menu (food only, preserves existing menu unless forceSyncMenu)
    // -------------------------------------------------------------------------
    const tSync = nowMs();
    if (!isFood) {
      steps.push(makeStep("sync_menu", "Sincronizar cardápio", "skipped", tSync, "Nicho não utiliza cardápio online"));
    } else {
      const existingContent = normalizeEditableContent({
        ...(getLeadSiteContent(db, cleanId)?.content || {}),
        niche: tplNiche,
      });
      const existingCount = Array.isArray(existingContent.services) ? existingContent.services.length : 0;
      const menuUrl = String(lead.order_url || existingContent.orderUrl || "").trim();

      if (!menuUrl) {
        steps.push(makeStep("sync_menu", "Sincronizar cardápio", "skipped", tSync, "Lead sem URL de cardápio digital"));
      } else if (existingCount > 0 && !forceSyncMenu) {
        steps.push(makeStep("sync_menu", "Sincronizar cardápio", "skipped", tSync, `Cardápio preservado (${existingCount} itens)`));
      } else {
        try {
          const syncRes = await syncFoodMenuFromUrl({
            url: menuUrl,
            allowPrivateRemoteInTest: Boolean(config.allowPrivateRemoteInTest),
            fetchFn,
          });
          if (syncRes?.ok && Array.isArray(syncRes.items) && syncRes.items.length > 0) {
            const leadPatch = {};
            if (syncRes.orderUrl && !lead.order_url) leadPatch.order_url = syncRes.orderUrl;
            if (syncRes.storeInfo?.logoUrl && !lead.logo_url) leadPatch.logo_url = syncRes.storeInfo.logoUrl;
            if (syncRes.storeInfo?.address && !lead.endereco) leadPatch.endereco = syncRes.storeInfo.address;
            if (Object.keys(leadPatch).length > 0) {
              lead = updateLeadState(db, cleanId, leadPatch);
            }
            const nextContent = {
              ...existingContent,
              orderUrl: syncRes.orderUrl || existingContent.orderUrl || menuUrl,
              logoUrl: existingContent.logoUrl || syncRes.storeInfo?.logoUrl || "",
              services: syncRes.items,
              categories: Array.isArray(syncRes.categories) ? syncRes.categories : existingContent.categories || [],
              location: {
                ...(existingContent.location || {}),
                hoursSummary: syncRes.storeInfo?.hoursSummary || existingContent.location?.hoursSummary || "",
                address: existingContent.location?.address || syncRes.storeInfo?.address || "",
              },
            };
            saveLeadSiteContent(db, {
              leadId: cleanId,
              content: nextContent,
              summary: `Sync 1-clique via ${syncRes.platformLabel || syncRes.platform} (${syncRes.items.length} itens)`,
              updatedBy: "one_click_build",
            });
            steps.push(
              makeStep("sync_menu", "Sincronizar cardápio", "ok", tSync, `${syncRes.items.length} itens via ${syncRes.platformLabel || syncRes.platform}`)
            );
          } else {
            const msg = syncRes?.message || "Não foi possível extrair itens do cardápio.";
            warnings.push(msg);
            steps.push(makeStep("sync_menu", "Sincronizar cardápio", "warn", tSync, msg));
          }
        } catch (err) {
          const msg = `Erro ao sincronizar cardápio: ${err.message}`;
          warnings.push(msg);
          steps.push(makeStep("sync_menu", "Sincronizar cardápio", "warn", tSync, msg));
        }
      }
    }

    // -------------------------------------------------------------------------
    // Step 2: Art Direction
    // -------------------------------------------------------------------------
    const tDir = nowMs();
    lead = getLeadById(db, cleanId) || lead;
    const chosenDir = isFood
      ? selectFoodArtDirection({
          nome: lead.nome,
          subnicho: lead.subcategoria || lead.subnicho,
          slug: lead.id,
          art_direction: lead.art_direction,
        })
      : selectBarbeariaArtDirection({ lead });
    steps.push(makeStep("art_direction", "Direção visual", "ok", tDir, `${chosenDir.key} (${chosenDir.mode})`));

    // -------------------------------------------------------------------------
    // Step 3: Build Demo HTML (abort pipeline if this fails)
    // -------------------------------------------------------------------------
    const tBuild = nowMs();
    let buildRes = null;
    try {
      buildRes = await buildDemoForLead({
        db,
        workspaceRoot: rootDir,
        leadId: cleanId,
        playbook: playbook || {},
        fetchFn,
      });
    } catch (err) {
      buildRes = { ok: false, error: err.message };
    }

    if (!buildRes?.ok) {
      const msg = buildRes?.message || buildRes?.error || "Falha ao gerar o HTML da demo.";
      steps.push(makeStep("build_demo", "Gerar site HTML", "error", tBuild, msg));
      steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "skipped", nowMs(), "Interrompido após falha no build"));
      steps.push(makeStep("qa_check", "QA automático", "skipped", nowMs(), "Interrompido após falha no build"));
      steps.push(makeStep("whatsapp_card", "Card WhatsApp", "skipped", nowMs(), "Interrompido após falha no build"));
      return {
        ok: false,
        statusCode: 500,
        error: "build_demo_failed",
        message: msg,
        readyToSend: false,
        qaScore: 0,
        warnings: [msg, ...warnings],
        steps,
        durationMs: nowMs() - startedTotal,
      };
    }

    lead = buildRes.lead || getLeadById(db, cleanId) || lead;
    const { demoDir } = resolveLeadAndDemoDir(db, rootDir, cleanId);
    const localDemoUrl = buildRes.demoUrl || lead.demo_url || "";
    steps.push(makeStep("build_demo", "Gerar site HTML", "ok", tBuild, path.basename(demoDir || cleanId)));

    // -------------------------------------------------------------------------
    // Step 3b: Cache remote menu images locally (zero broken external CDNs)
    // -------------------------------------------------------------------------
    const tCache = nowMs();
    const indexPathForCache = demoDir ? path.join(demoDir, "index.html") : "";
    if (!isFood || !indexPathForCache || !fs.existsSync(indexPathForCache)) {
      steps.push(makeStep("cache_assets", "Cache local de fotos", "skipped", tCache, "Não aplicável"));
    } else {
      try {
        const htmlRaw = fs.readFileSync(indexPathForCache, "utf8");
        const embedded = extractLeadDataFromExistingHtml(htmlRaw);
        const urls = [
          embedded?.heroImageUrl,
          embedded?.logoUrl,
          ...(Array.isArray(embedded?.services) ? embedded.services.map((s) => s?.imageUrl) : []),
        ].filter(Boolean);
        const cacheRes = await cacheRemoteImagesLocally({ siteDir: demoDir, urls, fetchFn });
        if (cacheRes.ok && Object.keys(cacheRes.urlMap).length > 0) {
          const updatedHtml = applyLocalAssetMapToHtml(htmlRaw, cacheRes.urlMap);
          fs.writeFileSync(indexPathForCache, updatedHtml, "utf8");
        }
        steps.push(
          makeStep(
            "cache_assets",
            "Cache local de fotos",
            cacheRes.failed > 0 && cacheRes.cached === 0 && cacheRes.skipped === 0 ? "warn" : "ok",
            tCache,
            `${cacheRes.cached} novas · ${cacheRes.skipped} em cache${cacheRes.failed ? ` · ${cacheRes.failed} falhas` : ""}`
          )
        );
      } catch (err) {
        steps.push(makeStep("cache_assets", "Cache local de fotos", "warn", tCache, err.message));
      }
    }

    // -------------------------------------------------------------------------
    // Step 4: Publish to Cloudflare Pages
    // -------------------------------------------------------------------------
    const tPub = nowMs();
    const apiToken = config.cloudflareApiToken || process.env.CLOUDFLARE_API_TOKEN || "";
    const accountId = config.cloudflareAccountId || process.env.CLOUDFLARE_ACCOUNT_ID || "";
    let publicUrl = "";
    let publishOk = false;

    if (skipPublish) {
      steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "skipped", tPub, "Ignorado nesta execução"));
    } else if (!apiToken || !accountId) {
      warnings.push("CLOUDFLARE_API_TOKEN/ACCOUNT_ID não configurados; publicação pulada.");
      steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "skipped", tPub, "Credenciais Cloudflare ausentes"));
    } else {
      try {
        const pubRes = await publishDemoToCloudflarePages({
          db,
          workspaceRoot: rootDir,
          leadId: cleanId,
          apiToken,
          accountId,
        });
        if (pubRes?.ok) {
          publishOk = true;
          lead = pubRes.lead || getLeadById(db, cleanId) || lead;
          publicUrl = String(pubRes.demoUrl || pubRes.url || lead.demo_url || "").trim();
          steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "ok", tPub, publicUrl || "Publicado"));
        } else {
          const msg = pubRes?.message || pubRes?.error || "Falha ao publicar no Cloudflare Pages.";
          warnings.push(msg);
          steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "warn", tPub, msg));
        }
      } catch (err) {
        const msg = `Erro Cloudflare: ${err.message}`;
        warnings.push(msg);
        steps.push(makeStep("publish_cloudflare", "Publicar Cloudflare", "warn", tPub, msg));
      }
    }

    // -------------------------------------------------------------------------
    // Step 5: Automated QA Check (uses live URL if published, otherwise local HTML)
    // -------------------------------------------------------------------------
    const tQa = nowMs();
    const localIndexPath = demoDir ? path.join(demoDir, "index.html") : "";
    let htmlToCheck = localIndexPath && fs.existsSync(localIndexPath)
      ? fs.readFileSync(localIndexPath, "utf8")
      : "";
    let liveHttpOk = false;

    if (publishOk && publicUrl && /^https?:\/\//i.test(publicUrl)) {
      try {
        const qaRes = await fetchFn(publicUrl, { signal: AbortSignal.timeout(10000) });
        liveHttpOk = qaRes.ok;
        if (qaRes.ok) {
          htmlToCheck = await qaRes.text();
        } else {
          warnings.push(`URL pública respondeu HTTP ${qaRes.status}.`);
        }
      } catch (err) {
        warnings.push(`Falha ao validar URL pública: ${err.message}`);
      }
    }

    const qa = checkLocalHtmlQuality(htmlToCheck, { isFood, isPublished: publishOk && liveHttpOk });
    warnings.push(...qa.warnings);
    const qaStatus = qa.score >= 85 ? "ok" : "warn";
    steps.push(makeStep("qa_check", "QA automático", qaStatus, tQa, `Score ${qa.score}%${liveHttpOk ? " · HTTP 200" : " · Local"}`));

    // -------------------------------------------------------------------------
    // Step 6: WhatsApp Preview Card (always captures fresh 390×844 mobile screenshot)
    // -------------------------------------------------------------------------
    const tCard = nowMs();
    let whatsappCardUrl = "";
    if (skipCard) {
      steps.push(makeStep("whatsapp_card", "Card WhatsApp", "skipped", tCard, "Ignorado nesta execução"));
    } else {
      try {
        const cardRes = await generateWhatsAppCardPng({
          workspaceRoot: rootDir,
          lead,
          siteDir: demoDir,
          siteUrl: publishOk && publicUrl ? publicUrl : "",
          forceCapture: true,
        });
        const cardTs = Date.now();
        whatsappCardUrl = `/api/leads/${encodeURIComponent(cleanId)}/whatsapp-card?v=${cardTs}`;
        steps.push(makeStep("whatsapp_card", "Card WhatsApp", "ok", tCard, cardRes?.outputPath ? "Screenshot mobile atualizado" : "Gerado"));
      } catch (err) {
        const msg = `Falha ao gerar card do WhatsApp: ${err.message}`;
        warnings.push(msg);
        steps.push(makeStep("whatsapp_card", "Card WhatsApp", "warn", tCard, msg));
      }
    }

    const readyToSend = (publishOk || skipPublish) && qa.score >= 70;
    const cacheTs = Date.now();

    addAuditLog(db, {
      level: readyToSend ? "info" : "warn",
      category: "one_click_build",
      lead_id: cleanId,
      message: `Build 1-clique ${readyToSend ? "pronto" : "com alertas"} (score=${qa.score}%, dir=${chosenDir.key}, cf=${publishOk}).`,
      details: { steps, warnings, publicUrl, qaScore: qa.score, readyToSend },
    });

    return {
      ok: true,
      statusCode: 200,
      lead: getLeadById(db, cleanId) || lead,
      artDirection: chosenDir.key,
      demoUrl: localDemoUrl,
      publicUrl: publicUrl || "",
      whatsappCardUrl,
      qaScore: qa.score,
      readyToSend,
      warnings,
      steps,
      cacheTs,
      durationMs: nowMs() - startedTotal,
    };
  })();

  inFlightBuilds.set(cleanId, promise);
  try {
    return await promise;
  } finally {
    inFlightBuilds.delete(cleanId);
  }
}

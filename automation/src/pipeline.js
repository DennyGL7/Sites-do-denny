import {
  addAuditLog,
  countOutreachToday,
  countProspectedToday,
  getAutomationSettings,
  getLeadById,
  getSetting,
  listLeads,
  normalizeNiche,
  setSetting,
  updateLeadState,
  upsertLeadToLeadsJson,
} from "./db.mjs";
import { buildDemoForLead, publishDemoToCloudflarePages } from "./demo-builder.mjs";
import {
  generateCopywriterMessage,
  isWithinBusinessHours,
  loadLeadDossie,
  startLeadOutreach,
} from "./negotiator.mjs";
import { COMIDA_AUTO_ROTATION, getNicheSubcategory } from "./niche-catalog.mjs";
import { runProspectingBatch } from "./prospector.mjs";

/**
 * Computes a random anti-blocking delay in seconds between [minSec, maxSec] (default 45s-90s).
 */
export function computeRandomAutoDelaySeconds(minSec = 45, maxSec = 90) {
  const min = Math.max(1, Number(minSec) || 45);
  const max = Math.max(min, Number(maxSec) || 90);
  return Math.floor(min + Math.random() * (max - min + 1));
}

function formatLocalDay(date = new Date(), timeZone = "America/Sao_Paulo") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Executes one non-overlapping chained pipeline tick across the 4 agent roles:
 * 1. Agente Prospector (daily 5-10 barbershops between 09h-18h)
 * 2. Agente Construtor (qualificado -> demo criada -> site_pronto)
 * 3. Agente Copywriter (site_pronto -> personalized first-contact message)
 * 4. Auto-Dispatch (ONLY in piloto_automatico mode, respecting 45s-90s delay & 09h-18h)
 */
export async function runPipelineTick({
  db,
  provider,
  playbook,
  config,
  now = new Date(),
  forceBusinessHours = false,
}) {
  const settings = getAutomationSettings(db);
  if (settings.globalPaused) {
    return {
      ok: true,
      skipped: true,
      reason: "automation_paused",
      operationMode: settings.operationMode,
      actions: [],
    };
  }

  const guardrails = playbook?.guardrails ?? {};
  const tz = guardrails.timezone || "America/Sao_Paulo";
  const inHours = forceBusinessHours || isWithinBusinessHours(playbook, now);
  const actions = [];

  // 1. Agente Prospector (somente quando a chavinha auto_prospect_enabled estiver LIGADA)
  // Apenas o nicho "comida" está ativo; outros 3 nichos ficam bloqueados.
  const todayStr = formatLocalDay(now, tz);
  const autoDailyLimit = Math.max(1, Math.min(15, Number(settings.autoProspectDailyLimit || 6)));
  const lastComidaDay = getSetting(db, "last_auto_prospect_day_comida", "");
  const prospectedToday = countProspectedToday(db, tz, "delivery");
  const remainingToday = Math.max(0, autoDailyLimit - prospectedToday);

  if (inHours && settings.autoProspectEnabled && lastComidaDay !== todayStr && remainingToday > 0) {
    const startIdx = Number(settings.autoProspectSubIndex || 0) % COMIDA_AUTO_ROTATION.length;
    const pickedSubs = [0, 1, 2].map(
      (offset) => COMIDA_AUTO_ROTATION[(startIdx + offset) % COMIDA_AUTO_ROTATION.length]
    );
    const prospectMode = config?.prospectMode || "google_maps_web";
    const totalPerRun = Math.min(autoDailyLimit, remainingToday);
    const baseQuota = Math.floor(totalPerRun / pickedSubs.length);
    const remainder = totalPerRun % pickedSubs.length;
    let totalQualified = 0;
    let anyOk = false;

    for (let i = 0; i < pickedSubs.length; i += 1) {
      const subId = pickedSubs[i];
      const quota = baseQuota + (i < remainder ? 1 : 0);
      if (quota <= 0) continue;
      const subInfo = getNicheSubcategory("comida", subId);
      const queryTerm = subInfo?.termosBusca?.[0] || subId;

      const pRes = await runProspectingBatch({
        db,
        playbook,
        mode: prospectMode,
        niche: "delivery",
        subcategoria: subId,
        query: queryTerm,
        limit: quota,
        chromiumExecutablePath: config?.chromiumExecutablePath || "",
        provider,
        geminiApiKey: config?.geminiApiKey || "",
        geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
        workspaceRoot: config?.rootDir || "",
      });
      if (pRes.ok) {
        anyOk = true;
        totalQualified += Number(pRes.qualifiedCount || 0);
        if (Array.isArray(pRes.inserted)) {
          for (const item of pRes.inserted) {
            if (item?.id) {
              updateLeadState(db, item.id, {
                categoria: "comida",
                subcategoria: subId,
                builder_key: subInfo?.builderKey || "delivery",
                schema_json_ld: subInfo?.schemaJsonLd || "Restaurant",
              });
            }
          }
        }
      }
    }

    if (anyOk) {
      setSetting(db, "last_auto_prospect_day_comida", todayStr);
      setSetting(db, "auto_prospect_sub_index", String((startIdx + 1) % COMIDA_AUTO_ROTATION.length));
      actions.push({
        agent: "prospector",
        pillar: "comida",
        niche: "delivery",
        subcategorias: pickedSubs,
        mode: prospectMode,
        qualifiedCount: totalQualified,
      });
    }
  }

  // 2. Agente Construtor (1 qualificado -> demo criada -> site_pronto)
  const toBuild = db
    .prepare(
      `SELECT id, nome
         FROM leads
        WHERE stage = 'qualificado'
          AND qualified = 1
          AND opt_out = 0
          AND demo_status = 'pendente'
        ORDER BY created_at ASC
        LIMIT 1`
    )
    .get();

  if (toBuild) {
    const buildRes = await buildDemoForLead({
      db,
      workspaceRoot: config.rootDir,
      leadId: toBuild.id,
      playbook,
    });
    if (buildRes.ok) {
      let publishedUrl = null;
      if (config?.autoPublishCloudflare && config?.cloudflareApiToken && config?.cloudflareAccountId) {
        const pubRes = await publishDemoToCloudflarePages({
          db,
          workspaceRoot: config.rootDir,
          leadId: toBuild.id,
          apiToken: config.cloudflareApiToken,
          accountId: config.cloudflareAccountId,
          dryRun: false,
        });
        if (pubRes.ok && pubRes.publicUrl) {
          publishedUrl = pubRes.publicUrl;
        }
      }
      addAuditLog(db, {
        level: "info",
        category: "pipeline_construtor",
        lead_id: toBuild.id,
        message: publishedUrl
          ? `Demo construída e publicada: ${publishedUrl}`
          : `Demo construída em ${buildRes.demoUrl} (status: site_pronto).`,
      });
      actions.push({
        agent: "construtor",
        leadId: toBuild.id,
        demoUrl: publishedUrl || buildRes.demoUrl,
      });
    }
  }

  // 3. Agente Copywriter (1 site_pronto without copy_generated_at -> personalized message)
  const toCopy = db
    .prepare(
      `SELECT *
         FROM leads
        WHERE stage = 'site_pronto'
          AND opt_out = 0
          AND (copy_generated_at IS NULL OR copy_generated_at = '')
        ORDER BY updated_at ASC
        LIMIT 1`
    )
    .get();

  if (toCopy) {
    const dossie = loadLeadDossie(config.rootDir, toCopy);
    const copyRes = await generateCopywriterMessage({
      db,
      lead: toCopy,
      dossie,
      playbook,
      workspaceRoot: config.rootDir,
      geminiApiKey: config?.geminiApiKey || "",
      geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
    });

    const nextPropStatus =
      toCopy.proposal_status === "rascunho" ? "pendente_aprovacao" : toCopy.proposal_status;
    updateLeadState(db, toCopy.id, {
      proposal_text: copyRes.text,
      proposal_status: nextPropStatus,
      copy_generated_at: now.toISOString(),
    });
    addAuditLog(db, {
      level: "info",
      category: "pipeline_copywriter",
      lead_id: toCopy.id,
      message: `Copy de 1º contato gerada (${copyRes.source}).`,
    });
    actions.push({
      agent: "copywriter",
      leadId: toCopy.id,
      source: copyRes.source,
    });
  }

  // 4. Auto-Dispatch (ONLY in piloto_automatico mode, 09h-18h, 45s-90s spacing)
  if (settings.operationMode === "piloto_automatico" && inHours) {
    const nextAllowedMs = settings.nextAllowedOutboundAt
      ? new Date(settings.nextAllowedOutboundAt).getTime()
      : 0;
    const dailyLimit = Number(guardrails.limite_novos_contatos_dia ?? 6);
    const outreachToday = countOutreachToday(db, tz);

    if (now.getTime() >= nextAllowedMs && outreachToday < dailyLimit) {
      // TRAVA DE SEGURANÇA: nunca auto-aprovar a 1ª proposta e só disparar leads marcados com ★ Pronto (ready_for_sale = 1).
      const requireHumanApproval = guardrails.aprovacao_humana_obrigatoria !== false;
      const toSend = db
        .prepare(
          `SELECT *
             FROM leads
            WHERE stage = 'site_pronto'
              AND ready_for_sale = 1
              AND copy_generated_at IS NOT NULL
              AND copy_generated_at != ''
              AND opt_out = 0
              AND bot_paused = 0
              AND outreach_count = 0
              ${requireHumanApproval ? "AND proposal_status = 'aprovada'" : "AND proposal_status != 'rejeitada'"}
            ORDER BY updated_at ASC
            LIMIT 1`
        )
        .get();

      if (toSend) {
        if (!requireHumanApproval && toSend.proposal_status !== "aprovada") {
          updateLeadState(db, toSend.id, {
            proposal_status: "aprovada",
            proposal_approved_at: now.toISOString(),
          });
        }

        const sendRes = await startLeadOutreach({
          db,
          provider,
          playbook,
          workspaceRoot: config.rootDir,
          leadId: toSend.id,
          force: forceBusinessHours,
          skipCooldown: false,
        });

        if (sendRes.ok) {
          const delaySec = computeRandomAutoDelaySeconds(45, 90);
          const nextAt = new Date(now.getTime() + delaySec * 1000).toISOString();
          setSetting(db, "next_allowed_outbound_at", nextAt);
          addAuditLog(db, {
            level: "info",
            category: "pipeline_autopilot",
            lead_id: toSend.id,
            message: `Piloto Automático enviou 1º contato (próximo disparo liberado após ${delaySec}s).`,
          });
          actions.push({
            agent: "autopilot_dispatch",
            leadId: toSend.id,
            delaySec,
            nextAllowedOutboundAt: nextAt,
          });
        } else {
          actions.push({
            agent: "autopilot_dispatch",
            leadId: toSend.id,
            blocked: sendRes.error,
          });
        }
      }
    }
  }

  const summary =
    actions.length > 0
      ? actions.map((a) => `${a.agent}(${a.leadId || a.qualifiedCount || "ok"})`).join(", ")
      : "Nenhuma transição pendente neste ciclo.";

  setSetting(db, "last_pipeline_tick_at", now.toISOString());
  setSetting(db, "last_pipeline_summary", summary);

  return {
    ok: true,
    skipped: false,
    operationMode: settings.operationMode,
    inBusinessHours: inHours,
    actions,
    summary,
  };
}

/**
 * Starts the 30s background pipeline worker with overlap protection.
 */
export function startPipelineWorker({ db, provider, playbook, config, intervalMs = 30000 }) {
  let running = false;
  let stopped = false;

  const triggerNow = async (opts = {}) => {
    if (running || stopped) {
      return { ok: true, skipped: true, reason: running ? "tick_in_progress" : "stopped", actions: [] };
    }
    running = true;
    try {
      return await runPipelineTick({ db, provider, playbook, config, ...opts });
    } catch (err) {
      console.error("[pipeline] tick error:", err.message);
      try {
        addAuditLog(db, {
          level: "error",
          category: "pipeline",
          message: `Erro no ciclo do pipeline: ${err.message}`,
        });
      } catch {
        // ignore secondary logging errors
      }
      return { ok: false, error: err.message, actions: [] };
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    triggerNow().catch(() => {});
  }, intervalMs);

  if (typeof timer.unref === "function") {
    timer.unref();
  }

  return {
    intervalMs,
    triggerNow,
    getState: () => ({ running, stopped, intervalMs }),
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/**
 * Runs a complete batch:
 * 1. Prospect up to `limit` (default 10) new barbershops without a website
 * 2. Build unofficial demo site for each lead
 * 3. Publish to Cloudflare Pages when CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID are configured
 * 4. Generate personalized first-contact copy keeping Modo Seguro (pending human approval)
 */
export async function runProspectBuildAndPublishBatch({
  db,
  playbook,
  config,
  provider = null,
  mode = "google_maps_web",
  niche = "barbearia",
  city = "",
  limit = 10,
  publishCloudflare = true,
  dryRun = false,
  mapsScraperFn,
}) {
  const resolvedNiche = normalizeNiche(niche, "barbearia");
  const prospectRes = await runProspectingBatch({
    db,
    playbook,
    mode,
    niche: resolvedNiche,
    city,
    limit,
    chromiumExecutablePath: config?.chromiumExecutablePath || "",
    mapsScraperFn,
    provider,
    geminiApiKey: config?.geminiApiKey || "",
    geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
    workspaceRoot: config?.rootDir || "",
    dryRun,
  });

  if (!prospectRes.ok) {
    return prospectRes;
  }

  const cloudflareConfigured = Boolean(config?.cloudflareApiToken && config?.cloudflareAccountId);
  const geminiConfigured = Boolean(config?.geminiApiKey);
  const results = [];
  let builtCount = 0;
  let publishedCount = 0;

  for (const lead of prospectRes.added) {
    const buildRes = await buildDemoForLead({
      db,
      workspaceRoot: config.rootDir,
      leadId: lead.id,
      playbook,
    });

    if (!buildRes.ok) {
      results.push({ id: lead.id, nome: lead.nome, built: false, published: false, error: buildRes.error });
      continue;
    }

    builtCount += 1;
    let finalDemoUrl = buildRes.demoUrl;
    let published = false;
    let publishError = null;

    if (publishCloudflare && !dryRun && cloudflareConfigured) {
      const pubRes = await publishDemoToCloudflarePages({
        db,
        workspaceRoot: config.rootDir,
        leadId: lead.id,
        apiToken: config.cloudflareApiToken,
        accountId: config.cloudflareAccountId,
        dryRun: false,
      });
      if (pubRes.ok && pubRes.publicUrl) {
        published = true;
        publishedCount += 1;
        finalDemoUrl = pubRes.publicUrl;
      } else {
        publishError = pubRes.message || pubRes.error || "cloudflare_publish_failed";
      }
    }

    const updatedLead = getLeadById(db, lead.id) || { ...lead, demo_url: finalDemoUrl };
    const dossie = loadLeadDossie(config.rootDir, updatedLead);
    const copyRes = await generateCopywriterMessage({
      db,
      lead: updatedLead,
      dossie,
      playbook,
      workspaceRoot: config.rootDir,
      geminiApiKey: config?.geminiApiKey || "",
      geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
    });

    const finalLead = updateLeadState(db, lead.id, {
      proposal_text: copyRes.text,
      proposal_status: "pendente_aprovacao",
      copy_generated_at: new Date().toISOString(),
    });

    if (!dryRun && config?.rootDir && finalLead) {
      upsertLeadToLeadsJson(config.rootDir, finalLead);
    }

    results.push({
      id: lead.id,
      nome: lead.nome,
      niche: resolvedNiche,
      cidade: lead.cidade,
      whatsapp: lead.whatsapp,
      whatsapp_jid: finalLead?.whatsapp_jid || lead.whatsapp_jid || null,
      demoUrl: finalDemoUrl,
      built: true,
      published,
      publishError,
      copySource: copyRes.source,
    });
  }

  return {
    ok: true,
    mode: prospectRes.mode,
    niche: resolvedNiche,
    qualifiedCount: prospectRes.qualifiedCount,
    builtCount,
    publishedCount,
    cloudflareConfigured,
    geminiConfigured,
    results,
  };
}

/**
 * Regenerates all qualified barbershop demos (preserving barbearia-matheus-correia untouched),
 * optionally publishes them to Cloudflare Pages, and refreshes pending WhatsApp proposals via Gemini.
 */
export async function regenerateAllDemosAndProposals({
  db,
  playbook,
  config,
  publishCloudflare = true,
}) {
  const leads = listLeads(db).filter((l) => l.qualified && !l.opt_out);
  const cloudflareConfigured = Boolean(config?.cloudflareApiToken && config?.cloudflareAccountId);
  const geminiConfigured = Boolean(config?.geminiApiKey);
  const results = [];
  let rebuiltCount = 0;
  let publishedCount = 0;

  for (const lead of leads) {
    const buildRes = await buildDemoForLead({
      db,
      workspaceRoot: config.rootDir,
      leadId: lead.id,
      playbook,
    });

    if (!buildRes.ok) {
      results.push({ id: lead.id, nome: lead.nome, rebuilt: false, error: buildRes.error });
      continue;
    }

    if (!buildRes.preservedExisting) {
      rebuiltCount += 1;
    }

    let finalDemoUrl = buildRes.demoUrl;
    let published = lead.demo_status === "publicada";
    let publishError = null;

    if (publishCloudflare && cloudflareConfigured && !buildRes.preservedExisting) {
      const pubRes = await publishDemoToCloudflarePages({
        db,
        workspaceRoot: config.rootDir,
        leadId: lead.id,
        apiToken: config.cloudflareApiToken,
        accountId: config.cloudflareAccountId,
        dryRun: false,
      });
      if (pubRes.ok && pubRes.publicUrl) {
        published = true;
        publishedCount += 1;
        finalDemoUrl = pubRes.publicUrl;
      } else {
        publishError = pubRes.message || pubRes.error || "cloudflare_publish_failed";
      }
    }

    let copySource = null;
    if ((lead.proposal_status === "rascunho" || lead.proposal_status === "pendente_aprovacao") && lead.outreach_count === 0) {
      const updatedLead = getLeadById(db, lead.id) || { ...lead, demo_url: finalDemoUrl };
      const dossie = loadLeadDossie(config.rootDir, updatedLead);
      const copyRes = await generateCopywriterMessage({
        db,
        lead: updatedLead,
        dossie,
        playbook,
        workspaceRoot: config.rootDir,
        geminiApiKey: config?.geminiApiKey || "",
        geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
      });
      updateLeadState(db, lead.id, {
        proposal_text: copyRes.text,
        copy_generated_at: new Date().toISOString(),
      });
      copySource = copyRes.source;
    }

    results.push({
      id: lead.id,
      nome: lead.nome,
      preservedExisting: Boolean(buildRes.preservedExisting),
      demoUrl: finalDemoUrl,
      brandAccent: buildRes.palette?.accent || lead.brand_accent || null,
      realPhotoCount: buildRes.realPhotoCount ?? 0,
      servicesCount: buildRes.servicesCount ?? null,
      published,
      publishError,
      copySource,
    });
  }

  return {
    ok: true,
    totalProcessed: results.length,
    rebuiltCount,
    publishedCount,
    cloudflareConfigured,
    geminiConfigured,
    results,
  };
}

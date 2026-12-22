import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { addAuditLog, detectLeadNiche, getLeadById, isSupportedLead, updateLeadState } from "./db.mjs";
import { buildPersonalizedProposal } from "./negotiator.mjs";
import { buildBarbeariaDemoForLead, filterServicesForLead } from "./builders/barbearia.mjs";
import { buildDeliveryDemoForLead, buildDeliveryMenuForLead, detectDeliverySubtype } from "./builders/delivery.mjs";
import {
  buildLandingContentForLead,
  buildLandingDemoForLead,
  buildLandingDemoHtml,
  detectLandingSegment,
} from "./builders/landing.mjs";
import { resolveLeadTaxonomy } from "./niche-catalog.mjs";
import { injectFoodThemeLayer } from "./art-direction.mjs";
import { renderFoodLayoutHtml } from "./food-layout-renderer.mjs";
import {
  buildFaithfulTemplateHtml,
  detectLeadTemplateNiche,
  getTemplateById,
  getTemplatesByNiche,
} from "./template-registry.mjs";
import { getLeadSiteContent } from "./db.mjs";
import {
  generateMonogramSvg,
  isProtectedSiteFolder,
  isSafeDemoSegment,
  resolveDemoFolderName,
  sanitizeWorkerName,
} from "./builders/shared.mjs";

const execFileAsync = promisify(execFile);

export {
  generateMonogramSvg,
  filterServicesForLead,
  detectDeliverySubtype,
  buildDeliveryMenuForLead,
  detectLandingSegment,
  buildLandingContentForLead,
  buildLandingDemoHtml,
};

/**
 * Generates a responsive, non-official demo site in sites/demo-<slug>/ for barbershop or delivery leads.
 */
export async function buildDemoForLead({ db, workspaceRoot, leadId, templateId = "", playbook = {}, fetchFn = fetch }) {
  const lead = getLeadById(db, leadId);
  if (!lead) {
    return { ok: false, error: "lead_not_found", message: "Lead não encontrado." };
  }
  if (!String(lead.nome || "").trim()) {
    return {
      ok: false,
      error: "missing_required_fields",
      message: "Dados mínimos insuficientes para gerar demonstração: informe o nome do negócio.",
    };
  }
  if (!lead.qualified || lead.opt_out || !isSupportedLead(lead)) {
    return {
      ok: false,
      error: "lead_not_qualified",
      message: "Demonstração bloqueada: apenas leads qualificados e ativos dos nichos suportados podem gerar demo.",
    };
  }

  // Validate path safety (reject traversal ../ or separators) and protect portfolio/manual pilot folders
  const requestedFolder = resolveDemoFolderName(lead, "demo-", workspaceRoot);
  const sitesRoot = path.resolve(workspaceRoot, "sites");
  const resolvedTargetDir = path.resolve(sitesRoot, requestedFolder);
  const relTarget = path.relative(sitesRoot, resolvedTargetDir);
  if (
    !isSafeDemoSegment(lead.id) ||
    !isSafeDemoSegment(requestedFolder) ||
    !relTarget ||
    relTarget.startsWith("..") ||
    path.isAbsolute(relTarget)
  ) {
    return {
      ok: false,
      error: "invalid_demo_path",
      message: "Identificador de lead inválido para geração de diretório.",
    };
  }
  if (
    isProtectedSiteFolder(lead.demo_folder) ||
    isProtectedSiteFolder(requestedFolder) ||
    (isProtectedSiteFolder(lead.id) && lead.id !== "barbearia-matheus-correia")
  ) {
    return {
      ok: false,
      error: "protected_site_folder",
      message: "Operação bloqueada: diretórios de portfólio (sites/modelo-* e sites/portfolio) não podem ser sobrescritos pelo gerador de leads.",
    };
  }

  // Preserve existing hand-crafted pilot site (e.g. barbearia-matheus-correia) untouched
  const directSiteDir = path.join(workspaceRoot, "sites", lead.id);
  if (!lead.id.startsWith("demo-") && fs.existsSync(path.join(directSiteDir, "index.html"))) {
    const previewUrl = `/demos/${lead.id}/`;
    const updated = updateLeadState(db, lead.id, {
      demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
      demo_url: lead.demo_url || previewUrl,
      stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
    });
    return { ok: true, preservedExisting: true, dir: directSiteDir, demoUrl: updated.demo_url, lead: updated };
  }

  // Onda 1: Clonagem fiel de um dos 10 templates aprovados em templates/{templateId}/index.html
  const editableRecord = db ? getLeadSiteContent(db, lead.id) : null;
  const editable = editableRecord?.content || {};
  const tplNiche = detectLeadTemplateNiche(lead);
  const candidateTplId = [
    String(templateId || "").trim(),
    String(editable.templateId || "").trim(),
    String(lead.builder_key || "").trim(),
  ].find((id) => id && getTemplateById(id));
  const tpl = (candidateTplId ? getTemplateById(candidateTplId) : null) || getTemplatesByNiche(tplNiche)[0];
  const tplAbsPath = tpl ? path.join(workspaceRoot, tpl.entryPath) : "";

  if (tpl && tplAbsPath && fs.existsSync(tplAbsPath)) {
    const demoFolderName = resolveDemoFolderName(lead);
    const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
    const templateDir = path.dirname(tplAbsPath);
    // Preserva assets locais já salvos (ex.: logo-ig.jpg / fotos enviadas) ao limpar a demo anterior
    const safeCheckDir = path.resolve(demoDir);
    const safeRel = path.relative(sitesRoot, safeCheckDir);
    const existingAssetsDir = path.join(safeCheckDir, "assets");
    let preservedAssetsBackup = "";
    if (safeRel && !safeRel.startsWith("..") && !path.isAbsolute(safeRel) && !isProtectedSiteFolder(demoFolderName)) {
      if (fs.existsSync(existingAssetsDir)) {
        preservedAssetsBackup = path.join(os.tmpdir(), `sd-assets-bak-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        fs.cpSync(existingAssetsDir, preservedAssetsBackup, { recursive: true, force: true });
      }
      fs.rmSync(safeCheckDir, { recursive: true, force: true });
    }
    fs.mkdirSync(demoDir, { recursive: true });
    // Copia recursivamente todos os arquivos do template (CSS, JS, imagens, fontes, subpastas)
    fs.cpSync(templateDir, demoDir, { recursive: true, force: true });
    if (preservedAssetsBackup && fs.existsSync(preservedAssetsBackup)) {
      fs.cpSync(preservedAssetsBackup, path.join(demoDir, "assets"), { recursive: true, force: true });
      fs.rmSync(preservedAssetsBackup, { recursive: true, force: true });
    }

    const tax = resolveLeadTaxonomy(lead);
    const isOfficial = Boolean(
      editable?.seo?.officialSiteConfirmed && editable?.seo?.indexMode === "index"
    );
    const rawHtml = fs.readFileSync(tplAbsPath, "utf8");
    const leadPayload = {
      id: lead.id,
      templateId: tpl.id,
      niche: tplNiche,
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
      logoUrl: lead.logo_url || editable.logoUrl || "",
      orderUrl: lead.order_url || editable.orderUrl || "",
      heroImageUrl: editable.heroImageUrl || "",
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
      booking: editable.booking || (tplNiche === "barber" ? { mode: "micro", appBarberUrl: "" } : undefined),
      delivery: editable.delivery || (tplNiche === "food" ? { fee: "", eta: "" } : undefined),
      couponCode: editable.couponCode || "",
      vehicleSizes: editable.vehicleSizes || [],
      specialists: editable.specialists || [],
    };
    let finalHtml;
    if (tplNiche === "food") {
      const indexPath = path.join(demoDir, "index.html");
      const existingHtml = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
      finalHtml = renderFoodLayoutHtml({
        leadPayload: {
          ...leadPayload,
          slug: demoFolderName,
          templateId: tpl.id,
          art_direction: lead.art_direction || editable.appearance?.artDirection || "",
        },
        existingHtml,
        rawHtml,
        templateId: tpl.id,
        isOfficial,
        artDirectionOverride: lead.art_direction || editable.appearance?.artDirection || "",
        appearanceOverride: editable.appearance || {},
      });
    } else {
      finalHtml = buildFaithfulTemplateHtml({
        rawHtml,
        templateId: tpl.id,
        leadPayload,
        appearance: editable.appearance || {},
        isOfficial,
        schemaJsonLd: tax.schemaJsonLd,
      });
    }
    fs.writeFileSync(path.join(demoDir, "index.html"), finalHtml, "utf8");

    const robotsTxt = isOfficial ? "User-agent: *\nAllow: /\n" : "User-agent: *\nDisallow: /\n";
    fs.writeFileSync(path.join(demoDir, "robots.txt"), robotsTxt, "utf8");
    const demoUrl = lead.demo_status === "publicada" && /^https?:\/\//i.test(lead.demo_url || "")
      ? lead.demo_url
      : `/demos/${demoFolderName}/`;

    const updated = updateLeadState(db, lead.id, {
      demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
      demo_url: demoUrl,
      stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
      categoria: tax.categoria,
      subcategoria: tax.subcategoria,
      builder_key: tpl.id,
      schema_json_ld: tax.schemaJsonLd,
    });
    const cacheBust = String(Date.now());
    const isPublishedCloudflare =
      lead.demo_status === "publicada" && /^https:\/\/[a-z0-9.-]+\.pages\.dev/i.test(lead.demo_url || "");
    const demoTarget = isPublishedCloudflare ? "cloudflare" : "local";
    return {
      ok: true,
      faithfulClone: true,
      templateId: tpl.id,
      isOfficial,
      dir: demoDir,
      demoFolderName,
      demoUrl,
      demoTarget,
      requiresRedeploy: isPublishedCloudflare,
      cacheBust,
      lead: updated,
    };
  }

  const niche =
    lead.niche === "delivery"
      ? "delivery"
      : lead.niche === "landing"
        ? "landing"
        : detectLeadNiche(lead) || "barbearia";
  if (niche === "landing") {
    return buildLandingDemoForLead({ db, workspaceRoot, lead, playbook, fetchFn });
  }
  if (niche === "delivery") {
    return buildDeliveryDemoForLead({ db, workspaceRoot, lead, playbook, fetchFn });
  }

  return buildBarbeariaDemoForLead({ db, workspaceRoot, lead, playbook, fetchFn });
}

const ALLOWED_PUBLIC_ASSET_EXTS = new Set([
  ".webp",
  ".png",
  ".jpg",
  ".jpeg",
  ".avif",
  ".svg",
  ".gif",
  ".ico",
]);

const FORBIDDEN_ASSET_DIR_NAMES = new Set(["intel-raw", "node_modules", ".git", ".wrangler"]);
const FORBIDDEN_ASSET_FILE_NAMES = new Set([
  "thumbs.db",
  "desktop.ini",
  ".ds_store",
  "photo-manifest.json",
  "intel-dossier.json",
  "build-manifest.json",
  "demo-config.json",
]);

function isAllowedPublicAssetFile(name = "") {
  const lower = String(name || "").toLowerCase();
  if (!lower || lower.startsWith(".")) return false;
  if (FORBIDDEN_ASSET_FILE_NAMES.has(lower)) return false;
  if (lower.endsWith(".tmp") || lower.endsWith(".bak") || lower.endsWith(".md") || lower.includes(".sqlite") || lower.startsWith(".env")) {
    return false;
  }
  const ext = path.extname(lower);
  return ALLOWED_PUBLIC_ASSET_EXTS.has(ext);
}

function isSafePublicRootFile(name = "") {
  const lower = String(name || "").toLowerCase();
  if (!lower) return false;
  if (lower === "_headers" || lower === "_redirects" || lower === "robots.txt" || lower === "sitemap.xml") {
    return true;
  }
  if (lower.startsWith(".")) return false;
  if (FORBIDDEN_ASSET_FILE_NAMES.has(lower)) return false;
  if (
    lower.endsWith(".json") ||
    lower.endsWith(".md") ||
    lower.endsWith(".tmp") ||
    lower.endsWith(".bak") ||
    lower.endsWith(".sqlite") ||
    lower.endsWith(".sqlite3") ||
    lower.endsWith(".db") ||
    lower.startsWith(".env")
  ) {
    return false;
  }
  return true;
}

export function stagePublicDemoFiles(demoDir, stageDir) {
  const stagedFiles = [];
  if (!fs.existsSync(demoDir)) return stagedFiles;

  const walkPublic = (currentSrcDir, currentDstDir, relPrefix) => {
    for (const entry of fs.readdirSync(currentSrcDir, { withFileTypes: true })) {
      const name = entry.name;
      if (!name) continue;
      const srcPath = path.join(currentSrcDir, name);
      const dstPath = path.join(currentDstDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (entry.isDirectory()) {
        if (name.startsWith(".") || FORBIDDEN_ASSET_DIR_NAMES.has(name.toLowerCase())) continue;
        fs.mkdirSync(dstPath, { recursive: true });
        walkPublic(srcPath, dstPath, relPath);
      } else if (entry.isFile()) {
        const allowed = relPrefix ? isAllowedPublicAssetFile(name) || /\.(css|js|woff2?|ttf|otf|html)$/i.test(name) : isSafePublicRootFile(name);
        if (allowed) {
          fs.copyFileSync(srcPath, dstPath);
          stagedFiles.push(relPath);
        }
      }
    }
  };

  walkPublic(demoDir, stageDir, "");
  return stagedFiles;
}

async function ensureCloudflarePagesProject({ accountId, apiToken, projectName }) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: projectName,
        production_branch: "main",
      }),
      signal: AbortSignal.timeout(15000),
    }
  );
  if (res.ok || res.status === 409) {
    return { ok: true };
  }
  const text = await res.text();
  if (/already exists/i.test(text)) {
    return { ok: true };
  }
  throw new Error(`Cloudflare Pages project create HTTP ${res.status}: ${text}`);
}

/**
 * Replaces relative /demos/.../ paths or previous *.pages.dev URLs inside proposal_text with canonical publicUrl.
 */
export function replaceDemoUrlInProposal(proposalText, { projectName = "", publicUrl } = {}) {
  const raw = String(proposalText || "").trim();
  if (!raw || !publicUrl) return raw;

  let next = raw.replace(/\/demos\/[a-z0-9-_]+\/?/gi, publicUrl);
  if (projectName) {
    const escaped = projectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    next = next.replace(new RegExp(`https:\\/\\/(?:[a-z0-9-]+\\.)?${escaped}\\.pages\\.dev\\/?`, "gi"), publicUrl);
  }
  next = next.replace(/\(link da demonstração em preparo\)/gi, publicUrl);
  return next;
}

/**
 * Safely updates demo_url / public_url / proposal_text in prospects/leads.json when the lead exists there.
 */
export function syncPublicUrlToLeadsJson(workspaceRoot, { leadId, publicUrl, proposalText = "" }) {
  if (!workspaceRoot || !leadId || !publicUrl) return false;
  const leadsJsonPath = path.join(workspaceRoot, "prospects", "leads.json");
  if (!fs.existsSync(leadsJsonPath)) return false;

  try {
    const raw = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
    const items = Array.isArray(raw?.leads) ? raw.leads : [];
    const target = items.find((item) => item?.id === leadId);
    if (!target) return false;

    target.demo_url = publicUrl;
    target.public_url = publicUrl;
    if (proposalText) {
      target.proposal_text = proposalText;
    }
    raw.atualizado_em = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(leadsJsonPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a lead and its generated/pilot demo directory from either lead.id or demo folder slug.
 */
export function resolveLeadAndDemoDir(db, workspaceRoot, leadIdOrSlug) {
  const clean = String(leadIdOrSlug || "").replace(/^\/+|\/+$/g, "");
  let lead = getLeadById(db, clean);
  if (!lead && clean.startsWith("demo-")) {
    lead = getLeadById(db, clean.slice(5));
  }

  const candidates = [
    path.join(workspaceRoot, "sites", clean),
    path.join(workspaceRoot, "demos", clean),
  ];
  if (lead) {
    const urlSlug = String(lead.demo_url || "").match(/^\/demos\/([^/]+)\/?$/i)?.[1];
    const leadSlug = String(lead.demo_slug || "").trim();
    const baseDemo = lead.id.startsWith("demo-") ? lead.id : `demo-${lead.id}`;
    const v3Demo = baseDemo.endsWith("-v3") ? baseDemo : `${baseDemo}-v3`;
    const leadCandidates = [
      path.join(workspaceRoot, "sites", v3Demo),
      path.join(workspaceRoot, "sites", lead.id),
      path.join(workspaceRoot, "sites", baseDemo),
      path.join(workspaceRoot, "demos", lead.id),
      path.join(workspaceRoot, "demos", baseDemo),
    ];
    if (leadSlug && isSafeDemoSegment(leadSlug)) {
      leadCandidates.unshift(path.join(workspaceRoot, "sites", leadSlug));
    }
    if (urlSlug && isSafeDemoSegment(urlSlug)) {
      leadCandidates.unshift(path.join(workspaceRoot, "sites", urlSlug));
    }
    candidates.unshift(...leadCandidates);
  }

  const demoDir =
    candidates.find(
      (dir) =>
        fs.existsSync(path.join(dir, "index.html")) ||
        fs.existsSync(path.join(dir, "intel-dossier.json"))
    ) || candidates[0];
  return { lead, demoDir, cleanSlug: clean };
}

/**
 * Validates that a resolved demo directory is strictly inside <workspaceRoot>/sites,
 * not a protected portfolio/pilot folder, and contains index.html.
 */
export function validatePublishTargetDir(workspaceRoot, demoDir) {
  const sitesRoot = path.resolve(workspaceRoot, "sites");
  const resolvedDir = path.resolve(demoDir);
  const rel = path.relative(sitesRoot, resolvedDir);
  const folderName = rel.split(path.sep)[0] || "";

  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep) || !isSafeDemoSegment(folderName)) {
    return {
      ok: false,
      error: "invalid_demo_path",
      message: "Diretório de demonstração fora de sites/ ou inválido para publicação.",
    };
  }
  if (isProtectedSiteFolder(folderName)) {
    return {
      ok: false,
      error: "protected_site_folder",
      message: `Publicação bloqueada: ${folderName} é um diretório protegido.`,
    };
  }
  if (!fs.existsSync(path.join(resolvedDir, "index.html"))) {
    return {
      ok: false,
      error: "demo_not_generated",
      message: "Gere a demonstração antes de validar/publicar na Cloudflare Pages.",
    };
  }
  return { ok: true, resolvedDir, folderName };
}

/**
 * Stages only public assets and deploys a barbershop demo to Cloudflare Pages
 * using CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
 */
export async function publishDemoToCloudflarePages({
  db,
  workspaceRoot,
  leadId = "",
  slug = "",
  apiToken = "",
  accountId = "",
  dryRun = false,
  deployExecutor = null,
}) {
  const lookupKey = leadId || slug;
  const { lead, demoDir, cleanSlug } = resolveLeadAndDemoDir(db, workspaceRoot, lookupKey);
  if (!lead && !fs.existsSync(path.join(demoDir, "index.html"))) {
    return { ok: false, error: "lead_not_found" };
  }

  if (!fs.existsSync(path.join(demoDir, "index.html"))) {
    return {
      ok: false,
      error: "demo_not_generated",
      message: "Gere a demonstração antes de validar/publicar na Cloudflare Pages.",
    };
  }

  if (!dryRun) {
    const pathCheck = validatePublishTargetDir(workspaceRoot, demoDir);
    if (!pathCheck.ok) {
      return pathCheck;
    }
  }

  const staticChecks = {
    hasIndex: fs.existsSync(path.join(demoDir, "index.html")),
    hasHeaders: fs.existsSync(path.join(demoDir, "_headers")),
    hasAssetsIgnore: fs.existsSync(path.join(demoDir, ".assetsignore")),
  };

  const baseId = lead?.id || cleanSlug;
  const projectName = (baseId.startsWith("demo-") ? sanitizeWorkerName(baseId.slice(5)) : sanitizeWorkerName(baseId))
    .slice(0, 58)
    .replace(/-+$/g, "");
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-pages-stage-"));

  try {
    const stagedFiles = stagePublicDemoFiles(demoDir, stageDir);

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        projectName,
        stagedFiles,
        staticChecks,
        dossieExcluded: !fs.existsSync(path.join(stageDir, "dossie.md")),
        configExcluded: !fs.existsSync(path.join(stageDir, "demo-config.json")),
        needsConfig: !apiToken || !accountId,
        message:
          !apiToken || !accountId
            ? "Staging validado localmente. Configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env para publicar na Cloudflare Pages."
            : "Staging validado e pronto para publicação na Cloudflare Pages.",
      };
    }

    if (!apiToken || !accountId) {
      return {
        ok: false,
        needsConfig: true,
        projectName,
        staticChecks,
        message: "Configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID no .env para publicar na Cloudflare Pages.",
      };
    }

    let deploymentUrl = `https://${projectName}.pages.dev`;
    let publicUrl = `https://${projectName}.pages.dev`;

    if (typeof deployExecutor === "function") {
      const customRes = await deployExecutor({ stageDir, projectName, demoDir, lead, accountId });
      if (!customRes || customRes.ok === false) {
        throw new Error(customRes?.message || customRes?.error || "deploy_executor_failed");
      }
      deploymentUrl = customRes.deploymentUrl || customRes.publicUrl || deploymentUrl;
      publicUrl = customRes.publicUrl || publicUrl;
    } else {
      await ensureCloudflarePagesProject({ accountId, apiToken, projectName });

      const wranglerBin = path.join(
        workspaceRoot,
        "node_modules",
        ".bin",
        process.platform === "win32" ? "wrangler.cmd" : "wrangler"
      );
      const cmd = fs.existsSync(wranglerBin)
        ? wranglerBin
        : process.platform === "win32"
          ? "npx.cmd"
          : "npx";
      const args = fs.existsSync(wranglerBin)
        ? ["pages", "deploy", stageDir, "--project-name", projectName, "--branch", "main", "--commit-dirty=true"]
        : ["wrangler", "pages", "deploy", stageDir, "--project-name", projectName, "--branch", "main", "--commit-dirty=true"];

      const { stdout, stderr } = await execFileAsync(cmd, args, {
        cwd: stageDir,
        timeout: 60000,
        shell: process.platform === "win32",
        env: {
          ...process.env,
          CLOUDFLARE_API_TOKEN: apiToken,
          CLOUDFLARE_ACCOUNT_ID: accountId,
        },
      });

      const combined = `${stdout || ""}\n${stderr || ""}`;
      const pagesMatch = combined.match(/https:\/\/[a-z0-9.-]+\.pages\.dev/i);
      deploymentUrl = pagesMatch?.[0] || deploymentUrl;
    }

    let updated = lead;
    if (lead) {
      const nextProposal = lead.proposal_text
        ? replaceDemoUrlInProposal(lead.proposal_text, { projectName, publicUrl })
        : buildPersonalizedProposal({ ...lead, demo_url: publicUrl }, "", {});

      updated = updateLeadState(db, lead.id, {
        demo_status: "publicada",
        demo_url: publicUrl,
        stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
        proposal_text: nextProposal,
      });

      syncPublicUrlToLeadsJson(workspaceRoot, {
        leadId: lead.id,
        publicUrl,
        proposalText: nextProposal,
      });

      addAuditLog(db, {
        level: "info",
        category: "cloudflare_pages_deploy",
        lead_id: lead.id,
        message: `Demo publicada na Cloudflare Pages: ${publicUrl}`,
      });
    }

    return {
      ok: true,
      dryRun: false,
      projectName,
      publicUrl,
      deploymentUrl,
      stagedFiles,
      staticChecks,
      lead: updated,
    };
  } catch (err) {
    return {
      ok: false,
      dryRun,
      projectName,
      staticChecks,
      message: `Erro Cloudflare Pages: ${err.message}`,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

/**
 * Lists Cloudflare Pages projects for cleanup inspection.
 */
export async function listCloudflarePagesProjects({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "",
  apiToken = process.env.CLOUDFLARE_API_TOKEN || "",
} = {}) {
  if (!accountId || !apiToken) {
    return { ok: false, error: "cloudflare_not_configured", projects: [] };
  }
  const projects = [];
  for (let page = 1; page <= 30; page += 1) {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects?page=${page}&per_page=10`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      const msg = Array.isArray(data?.errors) ? data.errors.map((e) => e.message).join("; ") : `HTTP ${res.status}`;
      throw new Error(`Cloudflare Pages list HTTP ${res.status}: ${msg}`);
    }
    const batch = Array.isArray(data?.result) ? data.result : [];
    for (const p of batch) {
      const name = String(p?.name || "").trim();
      if (!name) continue;
      const subdomain = String(p?.subdomain || `${name}.pages.dev`).trim();
      projects.push({
        name,
        subdomain,
        url: `https://${subdomain}`,
        createdOn: p?.created_on || null,
        latestDeployedAt: p?.latest_deployment?.created_on || p?.created_on || null,
      });
    }
    if (batch.length < 10) break;
  }
  return { ok: true, projects };
}

/**
 * Deletes a Cloudflare Pages demo project.
 * Hard safety rail: ONLY allows projects starting with "demo-".
 */
export async function deleteCloudflarePagesProject({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "",
  apiToken = process.env.CLOUDFLARE_API_TOKEN || "",
  projectName = "",
} = {}) {
  const name = String(projectName || "").trim().toLowerCase();
  if (!/^demo-[a-z0-9-]+$/i.test(name)) {
    return {
      ok: false,
      error: "protected_project_name",
      message: `Por segurança, apenas projetos que começam com "demo-" podem ser excluídos (${name || "vazio"}).`,
    };
  }
  if (!accountId || !apiToken) {
    return { ok: false, error: "cloudflare_not_configured", message: "Credenciais Cloudflare não configuradas." };
  }
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(name)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (res.status === 404) {
    return { ok: true, projectName: name, alreadyGone: true };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    const msg = Array.isArray(data?.errors) ? data.errors.map((e) => e.message).join("; ") : `HTTP ${res.status}`;
    return { ok: false, projectName: name, error: "cloudflare_delete_failed", message: msg };
  }
  return { ok: true, projectName: name, alreadyGone: false };
}

/**
 * Backwards-compatible wrapper for Cloudflare publishing.
 */
export async function publishDemoToCloudflare({
  db,
  workspaceRoot,
  leadId,
  apiToken = process.env.CLOUDFLARE_API_TOKEN || "",
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "",
  dryRun = true,
}) {
  return publishDemoToCloudflarePages({
    db,
    workspaceRoot,
    leadId,
    apiToken,
    accountId,
    dryRun,
  });
}

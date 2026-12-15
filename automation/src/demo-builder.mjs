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
export async function buildDemoForLead({ db, workspaceRoot, leadId, playbook = {}, fetchFn = fetch }) {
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

export function stagePublicDemoFiles(demoDir, stageDir) {
  const allowedTopFiles = [
    "index.html",
    "styles.css",
    "brand-theme.css",
    "script.js",
    "demo-config.js",
    "_headers",
    "robots.txt",
    "sitemap.xml",
  ];
  const stagedFiles = [];
  for (const file of allowedTopFiles) {
    const src = path.join(demoDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageDir, file));
      stagedFiles.push(file);
    }
  }

  const assetsSrc = path.join(demoDir, "assets");
  if (fs.existsSync(assetsSrc)) {
    const assetsDst = path.join(stageDir, "assets");
    fs.mkdirSync(assetsDst, { recursive: true });

    const walkAssets = (currentSrcDir, currentDstDir, relPrefix) => {
      for (const entry of fs.readdirSync(currentSrcDir, { withFileTypes: true })) {
        if (!entry.name || entry.name.startsWith(".")) continue;
        const srcPath = path.join(currentSrcDir, entry.name);
        const dstPath = path.join(currentDstDir, entry.name);
        const relPath = `${relPrefix}/${entry.name}`;
        if (entry.isDirectory()) {
          if (FORBIDDEN_ASSET_DIR_NAMES.has(entry.name.toLowerCase())) continue;
          fs.mkdirSync(dstPath, { recursive: true });
          walkAssets(srcPath, dstPath, relPath);
        } else if (entry.isFile() && isAllowedPublicAssetFile(entry.name)) {
          fs.copyFileSync(srcPath, dstPath);
          stagedFiles.push(relPath);
        }
      }
    };

    walkAssets(assetsSrc, assetsDst, "assets");
  }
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

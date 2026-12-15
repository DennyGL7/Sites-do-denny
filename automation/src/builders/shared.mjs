import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Safely copies an editorial/illustrative asset to destPath.
 * - Never overwrites protected real/logo files.
 * - Skips copying if destination already exists with identical size & SHA-256.
 * - Falls back from copyFileSync to unlink + writeFileSync when Docker/Windows bind mounts throw EPERM/EACCES.
 */
export function safeCopyEditorialAsset(srcPath, destPath, { protectedFiles = new Set() } = {}) {
  const baseName = path.basename(destPath).toLowerCase();
  if (
    protectedFiles.has(baseName) ||
    protectedFiles.has(path.resolve(destPath)) ||
    /^real-photo-|^header-logo\.|^favicon-|^apple-touch-icon\./i.test(baseName)
  ) {
    return { ok: true, action: "skipped_protected", destPath };
  }

  if (!srcPath || !fs.existsSync(srcPath)) {
    return { ok: false, action: "missing_source", error: `Arquivo de origem não encontrado: ${srcPath}` };
  }

  const srcBuf = fs.readFileSync(srcPath);
  const srcHash = crypto.createHash("sha256").update(srcBuf).digest("hex");

  if (fs.existsSync(destPath)) {
    try {
      const destStat = fs.statSync(destPath);
      if (destStat.size === srcBuf.length && destStat.size > 0) {
        const destHash = crypto.createHash("sha256").update(fs.readFileSync(destPath)).digest("hex");
        if (destHash === srcHash) {
          return { ok: true, action: "skipped_intact", destPath, sha256: srcHash };
        }
      }
    } catch {
      // Proceed to resilient overwrite below
    }
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  try {
    fs.copyFileSync(srcPath, destPath);
    return { ok: true, action: "copied", destPath, sha256: srcHash };
  } catch (copyErr) {
    if (!["EPERM", "EACCES", "EROFS"].includes(copyErr?.code)) {
      throw Object.assign(
        new Error(`Falha ao copiar asset editorial (${srcPath} -> ${destPath}): [${copyErr?.code || "ERR"}] ${copyErr?.message}`),
        { code: copyErr?.code || "COPY_FAILED", cause: copyErr }
      );
    }
    try {
      if (fs.existsSync(destPath)) {
        try { fs.chmodSync(destPath, 0o666); } catch { /* ignore on 9p/drvfs */ }
        try { fs.unlinkSync(destPath); } catch { /* ignore if unlink not needed */ }
      }
      fs.writeFileSync(destPath, srcBuf);
      const writtenSize = fs.statSync(destPath).size;
      if (writtenSize !== srcBuf.length) {
        throw new Error(`Tamanho gravado divergente (${writtenSize} !== ${srcBuf.length})`);
      }
      return { ok: true, action: "copied_fallback_write", destPath, sha256: srcHash };
    } catch (fallbackErr) {
      const uid = typeof process.getuid === "function" ? process.getuid() : "win";
      throw Object.assign(
        new Error(
          `EPERM/permissão ao gravar asset editorial (${srcPath} -> ${destPath}, uid=${uid}): ` +
            `copyFile=${copyErr?.code || copyErr?.message}; fallback=${fallbackErr?.code || fallbackErr?.message}`
        ),
        { code: fallbackErr?.code || copyErr?.code || "EPERM", cause: fallbackErr }
      );
    }
  }
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function serializeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

export function getInitials(nome) {
  const words = String(nome || "BB")
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1 && !/^(de|da|do|dos|das|e)$/i.test(w));
  if (words.length === 0) return "BB";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function generateMonogramSvg(nome, palette) {
  const initials = escapeHtml(getInitials(nome));
  const accent = palette?.accent || "#FACC15";
  const soft = palette?.soft || "#CA8A04";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" role="img" aria-label="Emblema demonstrativo">
  <rect width="160" height="160" rx="28" fill="#131316"/>
  <rect x="8" y="8" width="144" height="144" rx="22" fill="none" stroke="${accent}" stroke-width="3" stroke-opacity="0.75"/>
  <circle cx="80" cy="80" r="52" fill="#0A0A0B" stroke="${soft}" stroke-width="1.8" stroke-opacity="0.65"/>
  <text x="80" y="94" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="800" fill="${accent}" letter-spacing="2">${initials}</text>
</svg>\n`;
}

export function sanitizeWorkerName(slug) {
  const clean = String(slug || "barbearia")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `demo-${clean}`.slice(0, 60).replace(/-+$/g, "");
}

export function isSafeDemoSegment(segment) {
  const s = String(segment || "").trim();
  return Boolean(s) && /^[a-z0-9][a-z0-9._-]*$/i.test(s) && !s.includes("..");
}

export function resolveDemoFolderName(lead, fallbackPrefix = "demo-", workspaceRoot = null) {
  const custom = String(lead?.demo_folder || "").trim().toLowerCase();
  if (custom && /^[a-z0-9-]+$/.test(custom)) {
    return custom;
  }

  const id = String(lead?.id || "site").trim();
  const baseName = id.startsWith("demo-") ? id : `${fallbackPrefix}${id}`;

  if (workspaceRoot) {
    const sitesRoot = path.join(workspaceRoot, "sites");
    const urlSlug = String(lead?.demo_url || "").match(/^\/demos\/([^/]+)\/?$/i)?.[1];
    if (urlSlug && isSafeDemoSegment(urlSlug) && !isProtectedSiteFolder(urlSlug)) {
      if (fs.existsSync(path.join(sitesRoot, urlSlug))) {
        return urlSlug;
      }
    }
    const leadSlug = String(lead?.demo_slug || "").trim();
    if (leadSlug && isSafeDemoSegment(leadSlug) && !isProtectedSiteFolder(leadSlug)) {
      if (fs.existsSync(path.join(sitesRoot, leadSlug))) {
        return leadSlug;
      }
    }
    const v3Name = baseName.endsWith("-v3") ? baseName : `${baseName}-v3`;
    if (isSafeDemoSegment(v3Name) && fs.existsSync(path.join(sitesRoot, v3Name))) {
      return v3Name;
    }
  }

  return baseName;
}

export function isProtectedSiteFolder(folderName) {
  const clean = String(folderName || "").trim().toLowerCase();
  return clean === "barbearia-matheus-correia" || clean === "portfolio" || clean.startsWith("modelo-");
}

export function buildBrandThemeCss(palette) {
  const extraLines = [];
  if (palette.brandRaw) extraLines.push(`  --b-brand-raw: ${palette.brandRaw};`);
  if (palette.accentRaw) extraLines.push(`  --b-accent-raw: ${palette.accentRaw};`);
  if (palette.accentAccessible) extraLines.push(`  --b-accent-accessible: ${palette.accentAccessible};`);
  if (palette.accentOnLight) extraLines.push(`  --b-accent-on-light: ${palette.accentOnLight};`);
  if (palette.onAccentOnLight) extraLines.push(`  --b-ink-on-accent-light: ${palette.onAccentOnLight};`);
  if (palette.onAccent) extraLines.push(`  --b-ink-on-accent: ${palette.onAccent};`);
  if (palette.surfaceDark) extraLines.push(`  --b-surface-dark: ${palette.surfaceDark};`);
  if (palette.surfaceCard) extraLines.push(`  --b-surface-card: ${palette.surfaceCard};`);
  if (palette.surfaceLight) extraLines.push(`  --b-surface-light: ${palette.surfaceLight};`);
  if (palette.surfaceStone) extraLines.push(`  --b-surface-stone: ${palette.surfaceStone};`);
  if (palette.inkDark) extraLines.push(`  --b-ink-dark: ${palette.inkDark};`);
  if (palette.inkLight) extraLines.push(`  --b-ink-light: ${palette.inkLight};`);

  return `:root {
  --brand-accent: ${palette.accent};
  --brand-accent-hover: ${palette.hover};
  --brand-accent-soft: ${palette.soft};
  --brand-accent-light: ${palette.light};
  --brand-accent-rgb: ${palette.rgb};
  --brand-accent-ink: ${palette.accentInk || palette.soft || palette.accent};
  --brand-on-accent: ${palette.onAccent || "#0A0A0B"};
  --accent-ink: ${palette.onAccent || "#0A0A0B"};
${extraLines.length ? `${extraLines.join("\n")}\n` : ""}}
`;
}

export function renderSeoHeadTags(seoBundle = {}) {
  const lines = [];
  if (seoBundle.title) {
    lines.push(`  <title>${escapeHtml(seoBundle.title)}</title>`);
  }
  if (seoBundle.description) {
    lines.push(`  <meta name="description" content="${escapeHtml(seoBundle.description)}">`);
  }
  if (seoBundle.robots) {
    lines.push(`  <meta name="robots" content="${escapeHtml(seoBundle.robots)}">`);
  }
  if (seoBundle.leadId) {
    lines.push(`  <meta name="site-denny-lead" content="${escapeHtml(seoBundle.leadId)}">`);
  }
  if (seoBundle.googleSiteVerification) {
    lines.push(
      `  <meta name="google-site-verification" content="${escapeHtml(seoBundle.googleSiteVerification)}">`
    );
  }
  if (seoBundle.canonicalUrl) {
    lines.push(`  <link rel="canonical" href="${escapeHtml(seoBundle.canonicalUrl)}">`);
  }
  const og = seoBundle.og || {};
  if (og.title) lines.push(`  <meta property="og:title" content="${escapeHtml(og.title)}">`);
  if (og.description) lines.push(`  <meta property="og:description" content="${escapeHtml(og.description)}">`);
  if (og.url) lines.push(`  <meta property="og:url" content="${escapeHtml(og.url)}">`);
  if (og.type) lines.push(`  <meta property="og:type" content="${escapeHtml(og.type)}">`);
  if (og.locale) lines.push(`  <meta property="og:locale" content="${escapeHtml(og.locale)}">`);
  if (og.image) lines.push(`  <meta property="og:image" content="${escapeHtml(og.image)}">`);

  const tw = seoBundle.twitter || {};
  if (tw.card) lines.push(`  <meta name="twitter:card" content="${escapeHtml(tw.card)}">`);
  if (tw.title) lines.push(`  <meta name="twitter:title" content="${escapeHtml(tw.title)}">`);
  if (tw.description) lines.push(`  <meta name="twitter:description" content="${escapeHtml(tw.description)}">`);
  if (tw.image) lines.push(`  <meta name="twitter:image" content="${escapeHtml(tw.image)}">`);

  if (seoBundle.ldJson) {
    lines.push(`  <script type="application/ld+json">${serializeJsonLd(seoBundle.ldJson)}</script>`);
  }
  return lines.join("\n");
}

export function writeCommonDemoInfraFiles({ demoDir, workerName, seoBundle = null }) {
  const headers = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-src https://maps.google.com https://www.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests
`;
  fs.writeFileSync(path.join(demoDir, "_headers"), headers, "utf8");

  const robotsContent =
    seoBundle?.robotsTxt || "User-agent: *\nAllow: /\n";
  fs.writeFileSync(path.join(demoDir, "robots.txt"), robotsContent, "utf8");

  const sitemapContent =
    seoBundle?.sitemapXml ||
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n`;
  fs.writeFileSync(path.join(demoDir, "sitemap.xml"), sitemapContent, "utf8");

  const assetsIgnore = `/dossie.md
/demo-config.json
/cloudflare.config.ts
/intel-dossier.json
/build-manifest.json
/intel-raw/
/.assetsignore
/package.json
/package-lock.json
/tsconfig.json
/node_modules
/.cloudflare
/.env*
/.git*
`;
  fs.writeFileSync(path.join(demoDir, ".assetsignore"), assetsIgnore, "utf8");

  const today = new Date().toISOString().slice(0, 10);
  const cfConfig = `import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "${workerName}",
    compatibilityDate: "${today}",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
`;
  fs.writeFileSync(path.join(demoDir, "cloudflare.config.ts"), cfConfig, "utf8");
}

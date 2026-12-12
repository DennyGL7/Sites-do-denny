import fs from "node:fs";
import path from "node:path";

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

export function resolveDemoFolderName(lead, fallbackPrefix = "demo-") {
  const custom = String(lead?.demo_folder || "").trim().toLowerCase();
  if (custom && /^[a-z0-9-]+$/.test(custom)) {
    return custom;
  }
  const id = String(lead?.id || "site").trim();
  return id.startsWith("demo-") ? id : `${fallbackPrefix}${id}`;
}

export function isProtectedSiteFolder(folderName) {
  const clean = String(folderName || "").trim().toLowerCase();
  return clean === "barbearia-matheus-correia" || clean === "portfolio" || clean.startsWith("modelo-");
}

export function buildBrandThemeCss(palette) {
  return `:root {
  --brand-accent: ${palette.accent};
  --brand-accent-hover: ${palette.hover};
  --brand-accent-soft: ${palette.soft};
  --brand-accent-light: ${palette.light};
  --brand-accent-rgb: ${palette.rgb};
  --brand-accent-ink: ${palette.accentInk || palette.soft || palette.accent};
  --brand-on-accent: ${palette.onAccent || "#0A0A0B"};
}
`;
}

export function writeCommonDemoInfraFiles({ demoDir, workerName }) {
  const headers = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-src https://maps.google.com https://www.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests
`;
  fs.writeFileSync(path.join(demoDir, "_headers"), headers, "utf8");

  const assetsIgnore = `/dossie.md
/demo-config.json
/cloudflare.config.ts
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

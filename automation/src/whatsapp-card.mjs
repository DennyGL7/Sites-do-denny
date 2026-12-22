import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import { resolveChromiumExecutablePath } from "./maps-scraper.mjs";
import { getWhatsappCardCopy, WHATSAPP_CARD_FOOTER } from "./niche-catalog.mjs";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function isValidHex(color) {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(color || "").trim());
}

function normalizeHex(color) {
  const s = String(color || "").trim();
  if (!isValidHex(s)) return "";
  if (s.length === 4) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  return s.toUpperCase();
}

function hexToRgb(hex) {
  const norm = normalizeHex(hex) || "#E5E7EB";
  const num = Number.parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function relativeLuminance({ r, g, b }) {
  const toLinear = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Ensures the eyebrow/accent color stays readable on a dark editorial background (#09090B).
 */
function ensureReadableOnDark(hex) {
  const norm = normalizeHex(hex);
  if (!norm) return "#E4E4E7";
  const rgb = hexToRgb(norm);
  const lum = relativeLuminance(rgb);
  if (lum >= 0.14) return norm;
  // Lighten dark brand colors subtly so the eyebrow stays crisp on obsidian background
  const lift = (c) => Math.min(255, Math.round(c + (255 - c) * 0.35));
  const toHex = (c) => c.toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(lift(rgb.r))}${toHex(lift(rgb.g))}${toHex(lift(rgb.b))}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeCardSlug(idOrFolder) {
  return String(idOrFolder || "preview")
    .replace(/^demo-/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "preview";
}

/**
 * Resolves the local site directory under `sites/` for a lead or folder name.
 */
export function resolveSiteDir(workspaceRoot, { lead = null, siteFolder = "", siteDir = "" } = {}) {
  if (siteDir && fs.existsSync(path.join(siteDir, "index.html"))) {
    return path.resolve(siteDir);
  }
  const sitesRoot = path.join(workspaceRoot, "sites");
  const candidates = [];
  if (siteFolder) candidates.push(siteFolder);
  if (lead?.demo_url && String(lead.demo_url).startsWith("/demos/")) {
    const slug = String(lead.demo_url).replace(/^\/demos\//, "").split(/[/?#]/)[0];
    if (slug) candidates.push(decodeURIComponent(slug));
  }
  if (lead?.id) {
    const rawId = String(lead.id).trim();
    candidates.push(rawId.startsWith("demo-") ? rawId : `demo-${rawId}`);
    candidates.push(rawId);
  }

  for (const name of candidates) {
    const full = path.join(sitesRoot, name);
    if (fs.existsSync(path.join(full, "index.html"))) {
      return path.resolve(full);
    }
  }
  return "";
}

/**
 * Extracts the client's real primary brand color from lead fields, site CSS tokens, or fallback.
 */
export function resolveClientPrimaryColor({ lead = null, siteDir = "", primaryColor = "" } = {}) {
  if (isValidHex(primaryColor)) return normalizeHex(primaryColor);

  const leadAccent = normalizeHex(lead?.brand_accent || lead?.palette?.accent || "");
  if (leadAccent) return leadAccent;

  if (siteDir) {
    const indexPath = path.join(siteDir, "index.html");
    if (fs.existsSync(indexPath)) {
      const html = fs.readFileSync(indexPath, "utf8");
      const tokenOrder = [
        "--brand-primary",
        "--brand-accent",
        "--bf-gold",
        "--brand-gold",
        "--primary",
        "--accent",
        "--brand",
        "--color-primary",
        "--color-accent",
        "--gold",
        "--red",
        "--crimson",
        "--terracotta",
        "--emerald",
        "--blue",
      ];
      for (const token of tokenOrder) {
        const re = new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{3,6})`, "gi");
        const matches = [...html.matchAll(re)];
        const last = matches[matches.length - 1];
        if (last && isValidHex(last[1])) {
          return normalizeHex(last[1]);
        }
      }
      const themeMeta = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-fA-F]{3,6})["']/i);
      if (themeMeta && isValidHex(themeMeta[1])) {
        return normalizeHex(themeMeta[1]);
      }
    }
  }

  // Neutral editorial fallback if no real client color was found
  return "#A1A1AA";
}

/**
 * Starts a minimal ephemeral HTTP server serving a single static site directory.
 */
function startStaticSiteServer(siteDir) {
  const root = path.resolve(siteDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqPath = decodeURIComponent(String(req.url || "/").split("?")[0]);
        let rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
        let target = path.resolve(root, rel);
        if (!target.startsWith(root)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
          target = path.join(target, "index.html");
        }
        if (!fs.existsSync(target)) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        fs.createReadStream(target).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(err?.message || "Server error");
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

/**
 * Captures a real mobile viewport screenshot (390x844) of the generated site.
 */
export async function captureMobileSiteScreenshot({
  url = "",
  siteDir = "",
  outputPath = "",
  viewport = { width: 390, height: 844 },
  deviceScaleFactor = 2,
  browser = null,
} = {}) {
  const executablePath = resolveChromiumExecutablePath();
  if (!browser && !executablePath) {
    throw new Error("Chromium/Chrome não encontrado para capturar o screenshot mobile.");
  }

  let ownServer = null;
  let targetUrl = url;
  if (!targetUrl && siteDir) {
    ownServer = await startStaticSiteServer(siteDir);
    targetUrl = ownServer.url;
  }
  if (!targetUrl) {
    throw new Error("Nenhuma URL ou pasta local informada para captura do screenshot mobile.");
  }

  let ownBrowser = null;
  try {
    const activeBrowser =
      browser ||
      (ownBrowser = await chromium.launch({
        executablePath,
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      }));

    const context = await activeBrowser.newContext({
      viewport,
      deviceScaleFactor,
      isMobile: true,
      hasTouch: true,
      locale: "pt-BR",
    });
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 25000 }).catch(async () => {
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
    });
    // Wait for fonts and images to settle
    await page.evaluate(async () => {
      if (document.fonts?.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
      }
    }).catch(() => {});
    await page.waitForTimeout(450);

    const buffer = await page.screenshot({ type: "png", fullPage: false });
    if (outputPath) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, buffer);
    }
    await context.close().catch(() => {});
    return buffer;
  } finally {
    if (ownBrowser) await ownBrowser.close().catch(() => {});
    if (ownServer) await new Promise((r) => ownServer.server.close(r));
  }
}

/**
 * Builds the 1080x1920 HTML template for the WhatsApp preview card.
 * - Dark obsidian background with subtle radial glow in the client's REAL primary color.
 * - Eyebrow, business name (ONLY here), niche benefit subtitle.
 * - Realistic phone mockup containing the REAL mobile homepage screenshot (no fake button, no repeated name).
 * - Footer: "Site pronto · Acesse o link abaixo para testar".
 */
export function buildWhatsAppCardHtml({
  nome = "Seu Negócio",
  eyebrow = "PRÉVIA DO SEU NOVO SITE",
  subtitle = "Agendamento rápido · Direto no WhatsApp",
  footer = WHATSAPP_CARD_FOOTER,
  primaryColor = "#C6281E",
  screenshotDataUrl = "",
} = {}) {
  const glowRgb = hexToRgb(primaryColor);
  const eyebrowColor = ensureReadableOnDark(primaryColor);
  const cleanName = String(nome || "Seu Negócio").trim();
  const nameLen = cleanName.length;
  const titleSize = nameLen > 24 ? 54 : nameLen > 18 ? 64 : 76;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1080px;
    height: 1920px;
    overflow: hidden;
    background: #09090B;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 1080px;
    height: 1920px;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 96px 64px 72px;
    background:
      radial-gradient(ellipse 760px 540px at 50% 24%, rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.24) 0%, rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.06) 48%, rgba(9, 9, 11, 0) 78%),
      radial-gradient(ellipse 680px 420px at 50% 82%, rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.10) 0%, rgba(9, 9, 11, 0) 72%),
      linear-gradient(180deg, #09090B 0%, #101014 54%, #09090B 100%);
  }
  .header {
    width: 100%;
    text-align: center;
    margin-bottom: 54px;
    z-index: 2;
  }
  .eyebrow {
    font-size: 26px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: ${eyebrowColor};
    margin-bottom: 20px;
  }
  .title {
    font-size: ${titleSize}px;
    font-weight: 800;
    line-height: 1.04;
    letter-spacing: -0.03em;
    color: #F5F3EF;
    margin-bottom: 22px;
  }
  .subtitle {
    font-size: 33px;
    font-weight: 500;
    line-height: 1.28;
    color: #B4B4BC;
  }
  .phone-stage {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    z-index: 2;
  }
  .phone-ambient {
    position: absolute;
    width: 620px;
    height: 1120px;
    border-radius: 120px;
    background: radial-gradient(circle, rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0.22) 0%, rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, 0) 72%);
    filter: blur(46px);
    pointer-events: none;
  }
  .phone-frame {
    position: relative;
    width: 616px;
    height: 1300px;
    padding: 16px;
    border-radius: 72px;
    background: linear-gradient(155deg, #2D2D32 0%, #151518 45%, #232328 100%);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.14),
      0 42px 96px rgba(0, 0, 0, 0.72),
      0 14px 36px rgba(0, 0, 0, 0.45);
  }
  .phone-screen {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 56px;
    overflow: hidden;
    background: #0D0C0B;
    display: flex;
    flex-direction: column;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
  }
  .status-bar {
    position: relative;
    flex: 0 0 46px;
    width: 100%;
    background: #0A0A0C;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 34px;
    color: rgba(255, 255, 255, 0.88);
    font-size: 16px;
    font-weight: 600;
    letter-spacing: 0.01em;
    z-index: 4;
  }
  .dynamic-island {
    position: absolute;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    width: 126px;
    height: 30px;
    border-radius: 999px;
    background: #000000;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.06);
  }
  .status-icons {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .battery {
    width: 24px;
    height: 11px;
    border: 1.5px solid rgba(255, 255, 255, 0.78);
    border-radius: 3px;
    padding: 1.5px;
    display: flex;
    align-items: center;
  }
  .battery-fill {
    width: 100%;
    height: 100%;
    background: rgba(255, 255, 255, 0.88);
    border-radius: 1px;
  }
  .phone-viewport {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    overflow: hidden;
  }
  .phone-viewport img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
  }
  .footer {
    width: 100%;
    text-align: center;
    margin-top: 50px;
    z-index: 2;
  }
  .footer-text {
    font-size: 30px;
    font-weight: 500;
    color: #9CA3AF;
    letter-spacing: -0.01em;
  }
  .footer-dot {
    color: ${eyebrowColor};
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="header">
      <div class="eyebrow">${escapeHtml(eyebrow)}</div>
      <div class="title">${escapeHtml(cleanName)}</div>
      <div class="subtitle">${escapeHtml(subtitle)}</div>
    </div>

    <div class="phone-stage">
      <div class="phone-ambient"></div>
      <div class="phone-frame">
        <div class="phone-screen">
          <div class="status-bar">
            <span>9:41</span>
            <div class="dynamic-island"></div>
            <div class="status-icons">
              <div class="battery"><div class="battery-fill"></div></div>
            </div>
          </div>
          <div class="phone-viewport">
            ${screenshotDataUrl ? `<img src="${screenshotDataUrl}" alt="" />` : ""}
          </div>
        </div>
      </div>
    </div>

    <div class="footer">
      <div class="footer-text">${escapeHtml(footer).replace("·", '<span class="footer-dot">·</span>')}</div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates the global 1080x1920 WhatsApp preview card PNG (`card-whatsapp-*.png`)
 * for ANY niche (barbearia, comida, automotivo, estetica-feminina).
 */
export async function generateWhatsAppCardPng({
  workspaceRoot = process.cwd(),
  lead = null,
  siteFolder = "",
  siteDir = "",
  siteUrl = "",
  nome = "",
  primaryColor = "",
  categoria = "",
  subcategoria = "",
  niche = "",
  subnicho = "",
  outputPath = "",
  forceCapture = false,
} = {}) {
  const resolvedSiteDir = resolveSiteDir(workspaceRoot, { lead, siteFolder, siteDir });
  const resolvedName = String(nome || lead?.nome || "").trim() || "Seu Negócio";
  const resolvedUrl =
    siteUrl ||
    (lead?.demo_url && /^https?:\/\//i.test(String(lead.demo_url)) ? String(lead.demo_url) : "");

  if (!resolvedSiteDir && !resolvedUrl) {
    throw new Error("Não foi possível localizar a pasta local ou URL do site para gerar o card do WhatsApp.");
  }

  const resolvedColor = resolveClientPrimaryColor({
    lead,
    siteDir: resolvedSiteDir,
    primaryColor,
  });

  const copy = getWhatsappCardCopy({
    categoria: categoria || lead?.categoria || "",
    subcategoria: subcategoria || lead?.subcategoria || "",
    niche: niche || lead?.niche || lead?.nicho || "",
    subnicho: subnicho || lead?.subnicho || "",
  });

  const screenshotPath = resolvedSiteDir
    ? path.join(resolvedSiteDir, "assets", "mobile-preview.png")
    : "";

  const slug = sanitizeCardSlug(lead?.id || siteFolder || path.basename(resolvedSiteDir || "preview"));
  const finalOutputPath =
    outputPath ||
    (resolvedSiteDir
      ? path.join(resolvedSiteDir, `card-whatsapp-${slug}.png`)
      : path.join(workspaceRoot, "sites", `card-whatsapp-${slug}.png`));

  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) {
    throw new Error("Chromium/Chrome não encontrado para renderizar o card do WhatsApp.");
  }

  let browser;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    let screenshotBuffer = null;
    if (!forceCapture && screenshotPath && fs.existsSync(screenshotPath)) {
      const stat = fs.statSync(screenshotPath);
      if (stat.size > 1024) {
        screenshotBuffer = fs.readFileSync(screenshotPath);
      }
    }

    if (!screenshotBuffer) {
      screenshotBuffer = await captureMobileSiteScreenshot({
        url: resolvedSiteDir ? "" : resolvedUrl,
        siteDir: resolvedSiteDir,
        outputPath: screenshotPath,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        browser,
      });
    }

    const screenshotDataUrl = `data:image/png;base64,${screenshotBuffer.toString("base64")}`;
    const cardHtml = buildWhatsAppCardHtml({
      nome: resolvedName,
      eyebrow: copy.eyebrow,
      subtitle: copy.subtitle,
      footer: copy.footer,
      primaryColor: resolvedColor,
      screenshotDataUrl,
    });

    const page = await browser.newPage({
      viewport: { width: 1080, height: 1920 },
      deviceScaleFactor: 1,
    });
    await page.setContent(cardHtml, { waitUntil: "load", timeout: 15000 });
    await page.waitForTimeout(250);
    const pngBuffer = await page.screenshot({ type: "png", fullPage: false });

    fs.mkdirSync(path.dirname(finalOutputPath), { recursive: true });
    fs.writeFileSync(finalOutputPath, pngBuffer);

    return {
      ok: true,
      buffer: pngBuffer,
      outputPath: finalOutputPath,
      screenshotPath,
      primaryColor: resolvedColor,
      copy,
      siteDir: resolvedSiteDir,
      filename: `card-whatsapp-${slug}.png`,
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

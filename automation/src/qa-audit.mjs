import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import { resolveChromiumExecutablePath } from "./maps-scraper.mjs";
import { resolveSiteDir } from "./whatsapp-card.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const fp = path.join(rootDir, rel);
      if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream" });
      fs.createReadStream(fp).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

function clamp(n) {
  return Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
}

/**
 * Runs a real headless Chromium QA audit across Mobile (390×844) and Desktop (1440×900).
 * Scores 5 independent categories (0–100):
 *  - responsividade
 *  - imagens
 *  - navegacao
 *  - seo
 *  - performance
 */
export async function runSiteQaAudit({
  workspaceRoot = process.cwd(),
  lead = null,
  siteDir = "",
  targetUrl = "",
} = {}) {
  const resolvedSiteDir = resolveSiteDir(workspaceRoot, { lead, siteDir });
  let localSrv = null;
  let browser = null;
  const startedAt = Date.now();

  try {
    let url = String(targetUrl || "").trim();
    if (!url && lead?.demo_url && /^https?:\/\//i.test(String(lead.demo_url))) {
      url = String(lead.demo_url).trim();
    }
    if (!url && resolvedSiteDir && fs.existsSync(path.join(resolvedSiteDir, "index.html"))) {
      localSrv = await startStaticServer(resolvedSiteDir);
      url = localSrv.url;
    }
    if (!url) {
      return { ok: false, error: "site_not_found", message: "Nenhuma URL ou pasta local encontrada para auditar." };
    }

    const execPath = resolveChromiumExecutablePath();
    browser = await chromium.launch({
      ...(execPath ? { executablePath: execPath } : {}),
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
    });

    const jsErrors = [];
    const results = {};

    for (const [label, vp] of [
      ["mobile", { width: 390, height: 844 }],
      ["desktop", { width: 1440, height: 900 }],
    ]) {
      const ctx = await browser.newContext({ viewport: vp, locale: "pt-BR" });
      const page = await ctx.newPage();
      page.on("pageerror", (err) => jsErrors.push(`[${label}] ${err.message}`));
      page.on("console", (msg) => {
        if (msg.type() === "error") jsErrors.push(`[${label}] ${msg.text().slice(0, 140)}`);
      });

      const t0 = Date.now();
      const resp = await page.goto(url, { waitUntil: "networkidle", timeout: 25000 }).catch(() => null);
      const loadMs = Date.now() - t0;
      await page.waitForTimeout(350);

      const metrics = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll("img")].filter((i) => {
          const s = (i.getAttribute("src") || "").trim();
          return s.length > 0 && !s.startsWith("data:");
        });
        const eagerImgs = imgs.filter((i) => i.getAttribute("loading") !== "lazy");
        const brokenEager = eagerImgs.filter((i) => i.naturalWidth === 0).length;
        const missingAlt = imgs.filter((i) => !i.hasAttribute("alt") || !(i.getAttribute("alt") || "").trim()).length;

        const links = [...document.querySelectorAll("a[href]")];
        const deadLinks = links.filter((a) => {
          const h = (a.getAttribute("href") || "").trim();
          return h === "" || h === "#";
        }).length;

        const hasCartBtn = Boolean(document.querySelector("#open-cart, #send-app, #send-wa, .btn-plus, .cart-pill"));
        const hasTitle = Boolean((document.title || "").trim().length >= 3);
        const hasViewport = Boolean(document.querySelector('meta[name="viewport"]'));
        const hasJsonLd = Boolean(document.querySelector('script[type="application/ld+json"]'));
        const hasH1 = Boolean(document.querySelector("h1"));
        const smallButtons = [...document.querySelectorAll("button, a.btn-primary, a.btn-ghost")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.height < 36;
        }).length;

        return {
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          totalImgs: imgs.length,
          eagerImgs: eagerImgs.length,
          brokenEager,
          missingAlt,
          totalLinks: links.length,
          deadLinks,
          hasCartBtn,
          hasTitle,
          hasViewport,
          hasJsonLd,
          hasH1,
          smallButtons,
          htmlBytes: document.documentElement.outerHTML.length,
        };
      });

      results[label] = { status: resp ? resp.status() : 0, loadMs, ...metrics };
      await ctx.close();
    }

    const mob = results.mobile;
    const desk = results.desktop;
    const issues = [];

    // 1. Responsividade
    let respScore = 100;
    if (mob.overflow) { respScore -= 40; issues.push(`Overflow horizontal no mobile (${mob.scrollW}px > ${mob.innerW}px).`); }
    if (desk.overflow) { respScore -= 30; issues.push(`Overflow horizontal no desktop (${desk.scrollW}px > ${desk.innerW}px).`); }
    if (!mob.hasViewport) { respScore -= 25; issues.push("Meta viewport ausente."); }
    if (mob.smallButtons > 0) { respScore -= Math.min(20, mob.smallButtons * 4); issues.push(`${mob.smallButtons} botão(ões) abaixo de 36px no mobile.`); }

    // 2. Imagens e assets
    let imgScore = 100;
    const brokenTotal = Math.max(mob.brokenEager, desk.brokenEager);
    if (mob.totalImgs === 0) { imgScore -= 50; issues.push("Nenhuma imagem detectada na página."); }
    if (brokenTotal > 0) { imgScore -= Math.min(60, brokenTotal * 20); issues.push(`${brokenTotal} imagem(ns) visível(is) não carregaram.`); }
    if (mob.missingAlt > 0) { imgScore -= Math.min(20, mob.missingAlt * 5); issues.push(`${mob.missingAlt} imagem(ns) sem texto alt.`); }

    // 3. Navegação e links
    let navScore = 100;
    if (mob.status !== 200) { navScore -= 50; issues.push(`HTTP inesperado: ${mob.status}.`); }
    if (jsErrors.length > 0) { navScore -= Math.min(40, jsErrors.length * 15); issues.push(`${jsErrors.length} erro(s) JS/console detectados.`); }
    if (!mob.hasCartBtn) { navScore -= 20; issues.push("Nenhum botão principal de pedido/comanda detectado."); }
    if (mob.deadLinks > 0) { navScore -= Math.min(20, mob.deadLinks * 5); issues.push(`${mob.deadLinks} link(s) vazios ou '#'.`); }

    // 4. SEO técnico
    let seoScore = 100;
    if (!desk.hasTitle) { seoScore -= 30; issues.push("Tag <title> ausente ou muito curta."); }
    if (!desk.hasH1) { seoScore -= 25; issues.push("Tag <h1> principal ausente."); }
    if (!desk.hasJsonLd) { seoScore -= 30; issues.push("Schema JSON-LD ausente."); }

    // 5. Performance
    let perfScore = 100;
    if (mob.loadMs > 5000) { perfScore -= 35; issues.push(`Carregamento mobile lento (${(mob.loadMs / 1000).toFixed(1)}s).`); }
    else if (mob.loadMs > 3000) { perfScore -= 18; issues.push(`Carregamento mobile moderado (${(mob.loadMs / 1000).toFixed(1)}s).`); }
    if (mob.htmlBytes > 250000) { perfScore -= 15; issues.push("HTML pesado (> 250KB)."); }

    const categories = {
      responsividade: clamp(respScore),
      imagens: clamp(imgScore),
      navegacao: clamp(navScore),
      seo: clamp(seoScore),
      performance: clamp(perfScore),
    };

    const overallScore = clamp(
      (categories.responsividade + categories.imagens + categories.navegacao + categories.seo + categories.performance) / 5
    );
    const approved = overallScore >= 85 && brokenTotal === 0 && !mob.overflow && mob.status === 200;

    return {
      ok: true,
      url,
      overallScore,
      approved,
      verdict: approved ? "Aprovado" : overallScore >= 70 ? "Aprovado com alertas" : "Requer ajuste",
      categories,
      issues: issues.slice(0, 8),
      mobileLoadMs: mob.loadMs,
      desktopLoadMs: desk.loadMs,
      totalImgs: mob.totalImgs,
      jsErrorsCount: jsErrors.length,
      durationMs: Date.now() - startedAt,
      auditedAt: new Date().toISOString(),
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (localSrv?.server) localSrv.server.close();
  }
}

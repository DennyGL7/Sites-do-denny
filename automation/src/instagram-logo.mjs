import fs from "node:fs";
import path from "node:path";

/**
 * Captura a foto de perfil (og:image ou avatar) do Instagram e salva em
 * `{demoDir}/assets/logo-ig.jpg`. Nunca lança exceção fatal: se o Instagram
 * bloquear, retorna `{ ok: true, logoFetched: false, reason, message }`.
 */

function decodeHtmlAttr(raw = "") {
  return String(raw || "")
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'");
}

function normalizeIgUrl(input = "") {
  const s = String(input || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  const handle = s.replace(/^@+/, "").replace(/[^a-zA-Z0-9._]/g, "");
  return handle ? `https://www.instagram.com/${handle}/` : "";
}

function extractOgImageFromHtml(html = "") {
  const m1 = String(html || "").match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (m1?.[1]) return decodeHtmlAttr(m1[1]);
  const m2 = String(html || "").match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (m2?.[1]) return decodeHtmlAttr(m2[1]);
  return "";
}

export async function fetchAndSaveInstagramLogo({
  instagramInput = "",
  demoDir = "",
  avatarHintUrl = "",
  fetchFn = fetch,
  timeoutMs = 12000,
} = {}) {
  const igUrl = normalizeIgUrl(instagramInput);
  if (!igUrl && !avatarHintUrl) {
    return { ok: false, logoFetched: false, reason: "missing_instagram", message: "Instagram não informado." };
  }
  if (!demoDir) {
    return { ok: false, logoFetched: false, reason: "missing_demo_dir", message: "Diretório da demo não informado." };
  }

  let imageUrl = /^https?:\/\//i.test(String(avatarHintUrl || "")) ? String(avatarHintUrl).trim() : "";
  let method = imageUrl ? "hint" : "";

  // 1) Tenta extrair og:image via fetch leve
  if (!imageUrl && igUrl) {
    try {
      const resp = await fetchFn(igUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; facebookexternalhit/1.1; +http://www.facebook.com/externalhit_uatext.php)",
          Accept: "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const html = await resp.text();
        const found = extractOgImageFromHtml(html);
        if (found && /^https?:\/\//i.test(found) && !/static\.cdninstagram\.com\/rsrc/i.test(found)) {
          imageUrl = found;
          method = "fetch-og-image";
        }
      }
    } catch {
      // Fallback para Playwright abaixo
    }
  }

  // 2) Fallback via Playwright (caso fetch seja bloqueado)
  if (!imageUrl && igUrl) {
    let browser = null;
    try {
      const pw = await import("playwright-core");
      const chromium = pw.chromium || pw.default?.chromium;
      const launchOpts = {
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      };
      if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
        launchOpts.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
      }
      browser = await chromium.launch(launchOpts);
      const context = await browser.newContext({
        locale: "pt-BR",
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      });
      const page = await context.newPage();
      await page.goto(igUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      await page.waitForTimeout(2000);
      const found = await page.evaluate(() => {
        const og = document.querySelector('meta[property="og:image"]');
        if (og && og.content) return og.content;
        const avatar = document.querySelector('header img[src*="instagram"], header img[src*="fbcdn"]');
        return avatar ? avatar.src : "";
      });
      if (found && /^https?:\/\//i.test(found) && !/static\.cdninstagram\.com\/rsrc/i.test(found)) {
        imageUrl = found;
        method = "playwright";
      }
    } catch {
      // Sem erro fatal — fallback manual
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  }

  if (!imageUrl) {
    return {
      ok: true,
      logoFetched: false,
      reason: "instagram_blocked_or_no_avatar",
      message: "Perfil confirmado, mas o Instagram bloqueou a captura automática da logo. Envie a logo manualmente se desejar.",
    };
  }

  // 3) Baixa a imagem localmente em {demoDir}/assets/logo-ig.jpg
  try {
    const imgResp = await fetchFn(imageUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SiteDennyLogoBot/1.0)",
        Accept: "image/*,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!imgResp.ok) {
      return {
        ok: true,
        logoFetched: false,
        reason: `image_http_${imgResp.status}`,
        sourceUrl: imageUrl,
        message: "Perfil confirmado, mas não foi possível baixar a imagem da logo.",
      };
    }
    const contentType = String(imgResp.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("image/")) {
      return {
        ok: true,
        logoFetched: false,
        reason: "invalid_content_type",
        sourceUrl: imageUrl,
        message: "Perfil confirmado, mas a URL retornada não é uma imagem válida.",
      };
    }
    const arr = await imgResp.arrayBuffer();
    const buf = Buffer.from(arr);
    if (buf.length < 512 || buf.length > 8 * 1024 * 1024) {
      return {
        ok: true,
        logoFetched: false,
        reason: "invalid_image_size",
        sourceUrl: imageUrl,
        message: "Perfil confirmado, mas a imagem da logo está vazia ou grande demais.",
      };
    }

    const assetsDir = path.join(demoDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const fileName = "logo-ig.jpg";
    const localPath = path.join(assetsDir, fileName);
    fs.writeFileSync(localPath, buf);

    return {
      ok: true,
      logoFetched: true,
      method,
      logoUrl: `./assets/${fileName}`,
      localPath,
      sourceUrl: imageUrl,
      bytes: buf.length,
    };
  } catch (err) {
    return {
      ok: true,
      logoFetched: false,
      reason: "download_failed",
      sourceUrl: imageUrl,
      message: `Perfil confirmado, mas falha ao salvar a logo: ${err.message}`,
    };
  }
}

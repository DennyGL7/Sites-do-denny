import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EXT_BY_CT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
};

function guessExt(url, contentType = "") {
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (EXT_BY_CT[ct]) return EXT_BY_CT[ct];
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".avif"].includes(ext)) return ext === ".jpeg" ? ".jpg" : ext;
  } catch {}
  return ".jpg";
}

function isRemoteHttpUrl(u) {
  return /^https?:\/\//i.test(String(u || "").trim());
}

/**
 * Downloads remote menu/brand images into `<siteDir>/assets/menu/` and returns a URL map
 * `{ [remoteUrl]: "./assets/menu/<hash>.<ext>" }` so sites stay fast on 4G and never break
 * if a third-party CDN changes or expires URLs. Safe fallback: skips any failed download.
 */
export async function cacheRemoteImagesLocally({
  siteDir,
  urls = [],
  fetchFn = fetch,
  timeoutMs = 8000,
  maxImages = 60,
} = {}) {
  if (!siteDir || !fs.existsSync(siteDir)) {
    return { ok: false, cached: 0, skipped: 0, failed: 0, urlMap: {} };
  }

  const unique = [...new Set(urls.map((u) => String(u || "").trim()).filter(isRemoteHttpUrl))].slice(0, maxImages);
  if (unique.length === 0) {
    return { ok: true, cached: 0, skipped: 0, failed: 0, urlMap: {} };
  }

  const cacheDir = path.join(siteDir, "assets", "menu");
  fs.mkdirSync(cacheDir, { recursive: true });

  const urlMap = {};
  let cached = 0;
  let skipped = 0;
  let failed = 0;

  for (const rawUrl of unique) {
    const hash = crypto.createHash("sha1").update(rawUrl).digest("hex").slice(0, 12);
    const existing = fs
      .readdirSync(cacheDir)
      .find((f) => f.startsWith(hash + "."));

    if (existing) {
      urlMap[rawUrl] = `./assets/menu/${existing}`;
      skipped += 1;
      continue;
    }

    try {
      const res = await fetchFn(rawUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        failed += 1;
        continue;
      }
      const ct = res.headers?.get?.("content-type") || "";
      if (ct && !ct.toLowerCase().startsWith("image/")) {
        failed += 1;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 256 || buf.length > 8 * 1024 * 1024) {
        failed += 1;
        continue;
      }
      const ext = guessExt(rawUrl, ct);
      const filename = `${hash}${ext}`;
      fs.writeFileSync(path.join(cacheDir, filename), buf);
      urlMap[rawUrl] = `./assets/menu/${filename}`;
      cached += 1;
    } catch {
      failed += 1;
    }
  }

  return { ok: true, cached, skipped, failed, urlMap };
}

/**
 * Rewrites exact remote image URLs in HTML to their locally cached `./assets/menu/...` paths.
 */
export function applyLocalAssetMapToHtml(html, urlMap = {}) {
  let out = String(html || "");
  for (const [remote, local] of Object.entries(urlMap || {})) {
    if (!remote || !local) continue;
    out = out.split(remote).join(local);
  }
  return out;
}

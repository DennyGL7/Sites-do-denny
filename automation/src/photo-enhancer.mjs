import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const SLOT_SPECS = {
  hero: {
    desktop: { width: 1600, height: 900 },
    mobile: { width: 820, height: 520 },
    minWidth: 800,
    minHeight: 450,
    minAspectRatio: 1.05,
    fit: "cover",
    position: "attention",
    sharpenSigma: 0.9,
  },
  gallery: {
    desktop: { width: 1080, height: 1350 },
    mobile: { width: 640, height: 800 },
    minWidth: 400,
    minHeight: 400,
    minAspectRatio: 0.4,
    fit: "cover",
    position: "attention",
    sharpenSigma: 0.85,
  },
  services: {
    desktop: { width: 800, height: 600 },
    mobile: { width: 520, height: 390 },
    minWidth: 480,
    minHeight: 360,
    minAspectRatio: 0.5,
    fit: "cover",
    position: "attention",
    sharpenSigma: 0.85,
  },
  team: {
    desktop: { width: 800, height: 1066 },
    mobile: { width: 480, height: 640 },
    minWidth: 360,
    minHeight: 420,
    minAspectRatio: 0.4,
    fit: "inside",
    position: "top",
    sharpenSigma: 0.55,
  },
  products: {
    desktop: { width: 900, height: 1200 },
    mobile: { width: 540, height: 720 },
    minWidth: 400,
    minHeight: 400,
    minAspectRatio: 0.4,
    fit: "inside",
    position: "attention",
    sharpenSigma: 0.9,
  },
  experience: {
    desktop: { width: 1200, height: 900 },
    mobile: { width: 640, height: 480 },
    minWidth: 400,
    minHeight: 400,
    minAspectRatio: 0.4,
    fit: "inside",
    position: "attention",
    sharpenSigma: 0.85,
  },
  commercial_info: {
    desktop: { width: 900, height: 1350 },
    mobile: { width: 540, height: 810 },
    minWidth: 360,
    minHeight: 360,
    minAspectRatio: 0.35,
    fit: "inside",
    position: "centre",
    sharpenSigma: 0.65,
  },
};

export function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function rgbToSat(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  if (max === min) return 0;
  const l = (max + min) / 2;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}

/**
 * Analyzes dimensions, aspect ratio, perceptual luminance, contrast, warm/cool bias,
 * saturation and highlight/shadow clipping using Sharp.
 */
export async function analyzeImageMetrics(buffer) {
  const meta = await sharp(buffer).metadata();
  const stats = await sharp(buffer).stats();
  const raw = await sharp(buffer)
    .ensureAlpha()
    .resize(32, 32, { fit: "inside" })
    .raw()
    .toBuffer();

  const ch = stats.channels || [];
  const rMean = ch[0]?.mean ?? 128;
  const gMean = ch[1]?.mean ?? 128;
  const bMean = ch[2]?.mean ?? 128;
  const luminanceMean = 0.2126 * rMean + 0.7152 * gMean + 0.0722 * bMean;
  const contrastStd = ((ch[0]?.stdev ?? 30) + (ch[1]?.stdev ?? 30) + (ch[2]?.stdev ?? 30)) / 3;
  const warmBias = rMean - bMean;

  let satSum = 0;
  let highClip = 0;
  let shadowClip = 0;
  const pxCount = Math.max(1, raw.length / 4);
  for (let i = 0; i < raw.length; i += 4) {
    const r = raw[i];
    const g = raw[i + 1];
    const b = raw[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    satSum += rgbToSat(r, g, b);
    if (lum >= 248) highClip += 1;
    if (lum <= 10) shadowClip += 1;
  }

  return {
    format: meta.format || "unknown",
    width: meta.width || 0,
    height: meta.height || 0,
    aspectRatio: meta.width && meta.height ? Number((meta.width / meta.height).toFixed(3)) : 0,
    luminanceMean: Number(luminanceMean.toFixed(2)),
    contrastStd: Number(contrastStd.toFixed(2)),
    warmBias: Number(warmBias.toFixed(2)),
    saturationMean: Number((satSum / pxCount).toFixed(3)),
    highlightClipRatio: Number((highClip / pxCount).toFixed(3)),
    shadowClipRatio: Number((shadowClip / pxCount).toFixed(3)),
  };
}

/**
 * Validates whether a photo meets minimum quality & aspect ratio for the target layout slot.
 */
export function validatePhotoForSlot(metrics, slot = "gallery") {
  const spec = SLOT_SPECS[slot] || SLOT_SPECS.gallery;
  if (!metrics || !metrics.width || !metrics.height) {
    return { ok: false, reason: "invalid_image_metadata" };
  }
  if (metrics.width < spec.minWidth || metrics.height < spec.minHeight) {
    return {
      ok: false,
      reason: "resolution_too_low",
      detail: `${metrics.width}x${metrics.height} < mínimo ${spec.minWidth}x${spec.minHeight}`,
    };
  }
  if (slot === "hero" && metrics.aspectRatio < spec.minAspectRatio) {
    return {
      ok: false,
      reason: "invalid_aspect_ratio_for_hero",
      detail: `Proporção ${metrics.aspectRatio} inadequada para hero horizontal (mínimo ${spec.minAspectRatio})`,
    };
  }
  if (metrics.luminanceMean < 18) {
    return { ok: false, reason: "severely_underexposed" };
  }
  if (metrics.luminanceMean > 242 || metrics.highlightClipRatio > 0.65) {
    return { ok: false, reason: "severely_overexposed" };
  }
  if (metrics.contrastStd < 8) {
    return { ok: false, reason: "flat_or_blurry_low_contrast" };
  }
  return { ok: true };
}

function buildConservativePipeline(buffer, metrics, spec) {
  const ops = [];
  let pipeline = sharp(buffer).rotate();

  if (metrics.luminanceMean < 75) {
    pipeline = pipeline.median(3).modulate({ brightness: 1.12, saturation: 1.03 });
    ops.push("low_light_denoise", "brightness_+12%");
  } else if (metrics.luminanceMean > 195) {
    pipeline = pipeline.modulate({ brightness: 0.92, saturation: 1.0 });
    ops.push("high_exposure_pull_-8%");
  }

  if (metrics.warmBias > 22) {
    // Subtle neutral white-balance cooling for overly warm indoor tungsten bulbs
    pipeline = pipeline.recomb([
      [0.95, 0.02, 0.03],
      [0.0, 0.99, 0.01],
      [0.02, 0.03, 1.02],
    ]);
    ops.push("subtle_wb_cool");
  } else if (metrics.warmBias < -22) {
    pipeline = pipeline.recomb([
      [1.02, 0.02, 0.0],
      [0.01, 0.99, 0.0],
      [0.03, 0.02, 0.95],
    ]);
    ops.push("subtle_wb_warm");
  }

  if (metrics.contrastStd < 38) {
    pipeline = pipeline.linear(1.07, -7);
    ops.push("balanced_contrast_+7%");
  }

  if (metrics.saturationMean < 0.22) {
    pipeline = pipeline.modulate({ saturation: 1.06 });
    ops.push("natural_saturation_+6%");
  }

  pipeline = pipeline.sharpen({ sigma: spec.sharpenSigma });
  ops.push(`sharpen_${spec.sharpenSigma}`);

  return { pipeline, ops };
}

function loadManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) return { items: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return parsed && typeof parsed.items === "object" ? parsed : { items: {} };
  } catch {
    return { items: {} };
  }
}

/**
 * Enhances an approved photo conservatively and writes desktop/mobile WebP + JPEG variants
 * with SHA-256 caching and post-processing QC rollback.
 */
export async function enhanceAndBuildResponsiveAssets({
  sourceBuffer = null,
  sourcePath = "",
  outDir,
  slot = "gallery",
  baseName = "photo",
  force = false,
} = {}) {
  const spec = SLOT_SPECS[slot] || SLOT_SPECS.gallery;
  const rawBuffer = sourceBuffer || (sourcePath && fs.existsSync(sourcePath) ? fs.readFileSync(sourcePath) : null);
  if (!rawBuffer) {
    return { ok: false, error: "missing_source_image" };
  }

  const sha256 = sha256Buffer(rawBuffer);
  const cacheKey = `${sha256}:${slot}:${baseName}`;
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, "photo-manifest.json");
  const manifest = loadManifest(manifestPath);

  const fileNames = {
    desktopWebp: `${baseName}-desktop.webp`,
    desktopJpg: `${baseName}-desktop.jpg`,
    mobileWebp: `${baseName}-mobile.webp`,
    mobileJpg: `${baseName}-mobile.jpg`,
  };

  if (!force && manifest.items[cacheKey]) {
    const allExist = Object.values(fileNames).every((f) => fs.existsSync(path.join(outDir, f)));
    if (allExist) {
      return { ...manifest.items[cacheKey], cached: true };
    }
  }

  const beforeMetrics = await analyzeImageMetrics(rawBuffer);
  const preCheck = validatePhotoForSlot(beforeMetrics, slot);
  if (!preCheck.ok) {
    return {
      ok: false,
      error: preCheck.reason,
      detail: preCheck.detail || "",
      beforeMetrics,
    };
  }

  const { pipeline, ops } = buildConservativePipeline(rawBuffer, beforeMetrics, spec);
  const enhancedFullBuf = await pipeline.png().toBuffer();
  const afterMetrics = await analyzeImageMetrics(enhancedFullBuf);

  // Post-processing QC: roll back to pure resize + light sharpen if overexposed or oversaturated
  let finalBaseBuffer = enhancedFullBuf;
  let appliedOps = ops;
  let rolledBack = false;
  if (
    afterMetrics.luminanceMean > 238 ||
    afterMetrics.highlightClipRatio > Math.max(0.55, beforeMetrics.highlightClipRatio + 0.18) ||
    afterMetrics.saturationMean > Math.max(0.82, beforeMetrics.saturationMean + 0.25)
  ) {
    rolledBack = true;
    appliedOps = ["qc_rollback_resize_only", "light_sharpen"];
    finalBaseBuffer = await sharp(rawBuffer).rotate().sharpen({ sigma: 0.5 }).png().toBuffer();
  }

  const finalMetrics = rolledBack ? await analyzeImageMetrics(finalBaseBuffer) : afterMetrics;

  const resizeFit = spec.fit || "cover";
  const desktopBase = sharp(finalBaseBuffer).resize(spec.desktop.width, spec.desktop.height, {
    fit: resizeFit,
    position: spec.position,
    withoutEnlargement: true,
  });
  const mobileBase = sharp(finalBaseBuffer).resize(spec.mobile.width, spec.mobile.height, {
    fit: resizeFit,
    position: spec.position,
    withoutEnlargement: true,
  });

  await desktopBase.clone().webp({ quality: 84 }).toFile(path.join(outDir, fileNames.desktopWebp));
  await desktopBase.clone().jpeg({ quality: 84 }).toFile(path.join(outDir, fileNames.desktopJpg));
  await mobileBase.clone().webp({ quality: 82 }).toFile(path.join(outDir, fileNames.mobileWebp));
  await mobileBase.clone().jpeg({ quality: 82 }).toFile(path.join(outDir, fileNames.mobileJpg));

  const record = {
    ok: true,
    cached: false,
    slot,
    sha256,
    rolledBack,
    operations: appliedOps,
    beforeMetrics,
    afterMetrics: finalMetrics,
    files: fileNames,
  };

  manifest.items[cacheKey] = record;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return record;
}

/**
 * Generates headerLogo (PNG with safe uniform border background removal when suitable),
 * favicon (32x32, 48x48) and apple-touch-icon (180x180) from an intact original logo buffer.
 */
export async function generateLogoVariants({ logoBuffer, outDir } = {}) {
  if (!logoBuffer || !outDir) return null;
  fs.mkdirSync(outDir, { recursive: true });

  const meta = await sharp(logoBuffer).metadata();
  const origExt = meta.format === "jpeg" ? "jpg" : meta.format || "png";
  const originalName = `brand-logo-original.${origExt}`;
  fs.writeFileSync(path.join(outDir, originalName), logoBuffer);

  // Safely remove uniform opaque border background if present
  const { data, info } = await sharp(logoBuffer)
    .ensureAlpha()
    .resize({ height: 220, width: 520, fit: "inside", withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  const cornerOpaque = corners.filter((idx) => data[idx + 3] >= 240);
  let removedBg = false;
  if (cornerOpaque.length === 4) {
    const ref = { r: data[corners[0]], g: data[corners[0] + 1], b: data[corners[0] + 2] };
    const allMatch = cornerOpaque.every((idx) => {
      const dist = Math.hypot(data[idx] - ref.r, data[idx + 1] - ref.g, data[idx + 2] - ref.b);
      return dist < 24;
    });
    if (allMatch) {
      for (let i = 0; i < data.length; i += 4) {
        const dist = Math.hypot(data[i] - ref.r, data[i + 1] - ref.g, data[i + 2] - ref.b);
        if (dist < 24) {
          data[i + 3] = 0;
        }
      }
      removedBg = true;
    }
  }

  let cleanPng = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  let effectiveW = w;
  let effectiveH = h;
  let trimmedMargins = false;

  try {
    const trimmed = await sharp(cleanPng).ensureAlpha().trim({ threshold: 18 }).toBuffer({ resolveWithObject: true });
    if (trimmed?.info?.width > 0 && trimmed?.info?.height > 0) {
      const tw = trimmed.info.width;
      const th = trimmed.info.height;
      if (tw < w * 0.92 || th < h * 0.92) {
        const pad = Math.max(4, Math.round(Math.min(tw, th) * 0.04));
        cleanPng = await sharp(trimmed.data)
          .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png()
          .toBuffer();
        effectiveW = tw + pad * 2;
        effectiveH = th + pad * 2;
        trimmedMargins = true;
      }
    }
  } catch {
    // Ignore trim errors on uniform buffers
  }

  const aspectRatio = Number((effectiveW / Math.max(1, effectiveH)).toFixed(3));
  let format = "square";
  if (aspectRatio > 1.35) format = "horizontal";
  else if (aspectRatio < 0.82) format = "vertical";
  else if (effectiveW <= 140 && effectiveH <= 140 && aspectRatio >= 0.85 && aspectRatio <= 1.18) format = "symbol";

  await sharp(cleanPng)
    .resize({ width: 440, height: 160, fit: "inside", withoutEnlargement: true })
    .png()
    .toFile(path.join(outDir, "header-logo.png"));

  await sharp(cleanPng)
    .resize({ width: 360, height: 130, fit: "inside", withoutEnlargement: true })
    .png()
    .toFile(path.join(outDir, "footer-logo.png"));

  await sharp(cleanPng).resize(32, 32, { fit: "contain", background: { r: 22, g: 23, b: 26, alpha: 1 } }).png().toFile(path.join(outDir, "favicon-32.png"));
  await sharp(cleanPng).resize(48, 48, { fit: "contain", background: { r: 22, g: 23, b: 26, alpha: 1 } }).png().toFile(path.join(outDir, "favicon-48.png"));
  await sharp(cleanPng).resize(180, 180, { fit: "contain", background: { r: 22, g: 23, b: 26, alpha: 1 } }).png().toFile(path.join(outDir, "apple-touch-icon.png"));

  const logoSha = sha256Buffer(logoBuffer);
  return {
    original: `./assets/${originalName}`,
    headerLogo: "./assets/header-logo.png",
    footerLogo: "./assets/footer-logo.png",
    favicon32: "./assets/favicon-32.png",
    favicon48: "./assets/favicon-48.png",
    appleTouchIcon: "./assets/apple-touch-icon.png",
    removedSolidBorderBg: removedBg,
    trimmedMargins,
    format,
    aspectRatio,
    width: effectiveW,
    height: effectiveH,
    sha256: logoSha,
    version: logoSha.slice(0, 8),
  };
}

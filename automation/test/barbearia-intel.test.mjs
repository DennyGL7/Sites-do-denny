import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  analyzeAndClassifyLogo,
  applyIntelReview,
  classifyPhotoCategory,
  collectInstagramIntel,
  discoverInstagramCandidatesForLead,
  extractCommercialFromText,
  loadIntelDossier,
  normalizeInstagramProfile,
  prepareApprovedV3Assets,
  scoreInstagramCandidate,
} from "../src/barbearia-intel.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { initDb, upsertLead } from "../src/db.mjs";
import { safeCopyEditorialAsset } from "../src/builders/shared.mjs";
import { extractPaletteFromLogoBuffer } from "../src/logo-palette.mjs";
import {
  analyzeImageMetrics,
  enhanceAndBuildResponsiveAssets,
  generateLogoVariants,
  sha256Buffer,
  validatePhotoForSlot,
} from "../src/photo-enhancer.mjs";
import { createAutomationServer } from "../src/server.mjs";
import { MockWhatsAppProvider } from "../src/whatsapp-provider.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-ig-intel-"));
const TOKEN = "ig-intel-test-token-123456";

async function makePhotoBuffer({
  width = 1200,
  height = 800,
  bg = { r: 90, g: 92, b: 96 },
  accent = { r: 210, g: 165, b: 85 },
  noise = false,
} = {}) {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      const inBox = x > width * 0.25 && x < width * 0.75 && y > height * 0.2 && y < height * 0.8;
      const base = inBox ? accent : bg;
      const delta = noise ? (((x * 13 + y * 7) % 31) - 15) : ((x + y) % 9) - 4;
      raw[idx] = Math.max(0, Math.min(255, base.r + delta));
      raw[idx + 1] = Math.max(0, Math.min(255, base.g + delta));
      raw[idx + 2] = Math.max(0, Math.min(255, base.b + delta));
    }
  }
  return sharp(raw, { raw: { width, height, channels } }).jpeg({ quality: 92 }).toBuffer();
}

async function makeLogoPng({ bg = "#111318", fg = "#D4A359" } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <rect width="256" height="256" fill="${bg}"/>
    <circle cx="128" cy="128" r="70" fill="${fg}"/>
    <rect x="96" y="114" width="64" height="28" fill="${bg}"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

let db;
let server;

try {
  // 1. Profile normalization & category classification
  assert.deepEqual(normalizeInstagramProfile("@Barbearia.Teste"), {
    handle: "@barbearia.teste",
    url: "https://www.instagram.com/barbearia.teste/",
  });
  assert.equal(normalizeInstagramProfile("https://www.instagram.com/p/ABC123/"), null);
  assert.equal(classifyPhotoCategory("Antes e depois da transformação no corte"), "transformacoes");
  assert.equal(classifyPhotoCategory("Barboterapia com toalha quente e navalha"), "barbas");
  assert.equal(classifyPhotoCategory("Nosso espaço e cadeiras de atendimento"), "ambiente");
  assert.equal(classifyPhotoCategory("Pomada modeladora efeito matte"), "produtos");

  // 2. Commercial extraction: undated/old -> needsConfirmation: true; recent -> confirmed: false, needsConfirmation: false
  const recentIso = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  const oldIso = "2023-01-10T10:00:00.000Z";
  const undatedCom = extractCommercialFromText({
    text: "Corte Degradê R$ 45\nClube Mensal Ilimitado R$ 119\nPomada Matte R$ 55\nPromoção de terça 20% off",
    sourceUrl: "https://www.instagram.com/p/undated/",
  });
  assert.ok(undatedCom.services.length >= 1);
  assert.ok(undatedCom.plans.length >= 1);
  assert.ok(undatedCom.products.length >= 1);
  assert.ok(undatedCom.promotions.length >= 1);
  assert.equal(undatedCom.services[0].needsConfirmation, true);
  assert.equal(undatedCom.plans[0].needsConfirmation, true);
  assert.equal(undatedCom.promotions[0].needsConfirmation, true);

  const oldCom = extractCommercialFromText({
    text: "Corte + Barba R$ 70",
    sourceUrl: "https://www.instagram.com/p/old/",
    publishedAt: oldIso,
  });
  assert.equal(oldCom.services[0].needsConfirmation, true);

  const recentCom = extractCommercialFromText({
    text: "Barba Completa R$ 35",
    sourceUrl: "https://www.instagram.com/p/recent/",
    publishedAt: recentIso,
  });
  assert.equal(recentCom.services[0].needsConfirmation, false);

  // 2b. Anti-leakage: reject bolão/Seleção/hashtags/feriado irrelevant texts
  const junkCom = extractCommercialFromText({
    text: [
      "Com a eliminação da Seleção, encerramos por aqui a nossa rodada de palpites. Corte e Barboterapia.",
      "O placar do jogo entre Brasil e Noruega teve dois acertadores em nosso Bolão de Elite com 20% de desconto.",
      "#MonsieurBarbearia #Barbearia #Barbeiro #CorteMasculino",
      "Feriado: não abriremos amanhã.",
    ].join("\n"),
    sourceUrl: "https://www.instagram.com/monsieur.barbearia/",
  });
  assert.equal(junkCom.services.length, 0);
  assert.equal(junkCom.promotions.length, 0);

  // 3. Synthetic photo enhancement + validation + QC rollback + SHA-256 cache
  const photoDir = path.join(TMP, "enhancer-test");
  fs.mkdirSync(photoDir, { recursive: true });

  // 3a. Low-light + noise
  const darkNoisyBuf = await makePhotoBuffer({
    width: 1200,
    height: 800,
    bg: { r: 22, g: 24, b: 28 },
    accent: { r: 65, g: 60, b: 55 },
    noise: true,
  });
  const darkOriginalSha = sha256Buffer(darkNoisyBuf);
  const darkRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: darkNoisyBuf,
    outDir: photoDir,
    slot: "hero",
    baseName: "dark-hero",
  });
  assert.equal(darkRes.ok, true);
  assert.equal(darkRes.sha256, darkOriginalSha);
  assert.ok(darkRes.operations.includes("brightness_+12%"));
  assert.ok(darkRes.operations.includes("low_light_denoise"));
  assert.ok(fs.existsSync(path.join(photoDir, darkRes.files.desktopWebp)));
  assert.ok(fs.existsSync(path.join(photoDir, darkRes.files.desktopJpg)));
  assert.ok(fs.existsSync(path.join(photoDir, darkRes.files.mobileWebp)));
  assert.ok(fs.existsSync(path.join(photoDir, darkRes.files.mobileJpg)));

  // Cache hit test (must reuse existing files without duplicating)
  const cachedRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: darkNoisyBuf,
    outDir: photoDir,
    slot: "hero",
    baseName: "dark-hero",
  });
  assert.equal(cachedRes.ok, true);
  assert.equal(cachedRes.cached, true);

  // 3b. High exposure
  const brightBuf = await makePhotoBuffer({
    width: 1200,
    height: 800,
    bg: { r: 192, g: 192, b: 192 },
    accent: { r: 235, g: 230, b: 220 },
  });
  const brightRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: brightBuf,
    outDir: photoDir,
    slot: "gallery",
    baseName: "bright-gal",
  });
  assert.equal(brightRes.ok, true);
  assert.ok(brightRes.operations.includes("high_exposure_pull_-8%"));

  // 3c. Warm tungsten bias
  const warmBuf = await makePhotoBuffer({
    width: 1200,
    height: 800,
    bg: { r: 145, g: 105, b: 60 },
    accent: { r: 195, g: 140, b: 80 },
  });
  const warmRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: warmBuf,
    outDir: photoDir,
    slot: "gallery",
    baseName: "warm-gal",
  });
  assert.equal(warmRes.ok, true);
  assert.ok(warmRes.operations.includes("subtle_wb_cool"));

  // 3d. Balanced normal photo
  const balancedBuf = await makePhotoBuffer({
    width: 1200,
    height: 800,
    bg: { r: 95, g: 98, b: 102 },
    accent: { r: 175, g: 165, b: 150 },
  });
  const balancedRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: balancedBuf,
    outDir: photoDir,
    slot: "services",
    baseName: "balanced-srv",
  });
  assert.equal(balancedRes.ok, true);
  assert.ok(balancedRes.operations.some((op) => op.startsWith("sharpen_")));

  // 3e. Low resolution rejection & narrow vertical rejected for hero
  const lowResBuf = await makePhotoBuffer({ width: 320, height: 240 });
  const lowMetrics = await analyzeImageMetrics(lowResBuf);
  assert.equal(validatePhotoForSlot(lowMetrics, "hero").ok, false);
  assert.equal(validatePhotoForSlot(lowMetrics, "hero").reason, "resolution_too_low");

  const narrowVertBuf = await makePhotoBuffer({ width: 820, height: 1400 });
  const narrowMetrics = await analyzeImageMetrics(narrowVertBuf);
  assert.equal(validatePhotoForSlot(narrowMetrics, "hero").ok, false);
  assert.equal(validatePhotoForSlot(narrowMetrics, "hero").reason, "invalid_aspect_ratio_for_hero");

  // 3f. QC guardrail on high-contrast checkerboard near highlight threshold
  const qcWidth = 800;
  const qcHeight = 800;
  const qcRaw = Buffer.alloc(qcWidth * qcHeight * 3);
  for (let y = 0; y < qcHeight; y += 1) {
    for (let x = 0; x < qcWidth; x += 1) {
      const idx = (y * qcWidth + x) * 3;
      const v = ((x + y) % 5 < 3) ? 245 : 115;
      qcRaw[idx] = v;
      qcRaw[idx + 1] = v;
      qcRaw[idx + 2] = v;
    }
  }
  const extremeBuf = await sharp(qcRaw, { raw: { width: qcWidth, height: qcHeight, channels: 3 } })
    .png()
    .toBuffer();
  const extremeRes = await enhanceAndBuildResponsiveAssets({
    sourceBuffer: extremeBuf,
    outDir: photoDir,
    slot: "gallery",
    baseName: "extreme-qc",
  });
  assert.equal(extremeRes.ok, true);
  assert.ok(
    extremeRes.rolledBack === true || extremeRes.afterMetrics.luminanceMean <= 238,
    "QC must roll back or keep luminance within safe non-clipped bounds"
  );

  // 4. Logo variants + palette extraction
  const logoBuf = await makeLogoPng({ bg: "#14161A", fg: "#D4A359" });
  const logoOutDir = path.join(TMP, "logo-variants");
  const variants = await generateLogoVariants({ logoBuffer: logoBuf, outDir: logoOutDir });
  assert.ok(fs.existsSync(path.join(logoOutDir, path.basename(variants.original))));
  assert.ok(fs.existsSync(path.join(logoOutDir, "header-logo.png")));
  assert.ok(fs.existsSync(path.join(logoOutDir, "favicon-32.png")));
  assert.ok(fs.existsSync(path.join(logoOutDir, "favicon-48.png")));
  assert.ok(fs.existsSync(path.join(logoOutDir, "apple-touch-icon.png")));
  assert.equal(sha256Buffer(fs.readFileSync(path.join(logoOutDir, path.basename(variants.original)))), sha256Buffer(logoBuf));
  const logoPal = await extractPaletteFromLogoBuffer(logoBuf);
  assert.equal(logoPal.source, "logo_chromatic");

  // 5. Instagram collection scenarios: rich, sparse, login_wall, private_profile
  const heroPng = await makePhotoBuffer({ width: 1280, height: 720 });
  const galPng = await makePhotoBuffer({ width: 900, height: 900, bg: { r: 60, g: 70, b: 80 } });
  const blobUrls = {
    "https://cdn.example.com/logo.png": { buf: logoBuf, ct: "image/png" },
    "https://cdn.example.com/hero.jpg": { buf: heroPng, ct: "image/jpeg" },
    "https://cdn.example.com/gal1.jpg": { buf: galPng, ct: "image/jpeg" },
    "https://cdn.example.com/gal1-dup.jpg": { buf: galPng, ct: "image/jpeg" },
  };
  const mockFetch = async (url) => {
    const hit = blobUrls[url];
    if (!hit) return { ok: false, status: 404, headers: { get: () => "text/plain" }, arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true,
      status: 200,
      headers: { get: () => hit.ct },
      arrayBuffer: async () => hit.buf.buffer.slice(hit.buf.byteOffset, hit.buf.byteOffset + hit.buf.byteLength),
    };
  };

  // 5a. Rich profile with duplicate image SHA-256
  const richDemoDir = path.join(TMP, "rich-demo");
  const richHtml = `
    <html><head>
      <meta property="og:title" content="Barbearia Fictícia (@barbeariaficticia)" />
      <meta property="og:description" content="Cortes modernos e barboterapia em Olinda. Corte R$ 45 | Clube Mensal R$ 119" />
      <meta property="og:image" content="https://cdn.example.com/logo.png" />
    </head><body>
      <img src="https://cdn.example.com/hero.jpg" alt="Nosso ambiente amplo e cadeiras clássicas. Barba Completa R$ 35" />
      <img src="https://cdn.example.com/gal1.jpg" alt="Barboterapia com toalha quente" />
      <img src="https://cdn.example.com/gal1-dup.jpg" alt="Foto repetida" />
    </body></html>`;
  const richDossier = await collectInstagramIntel({
    lead: { id: "lead-rich", nome: "Barbearia Fictícia", instagram: "@barbeariaficticia" },
    demoDir: richDemoDir,
    fetchFn: mockFetch,
    htmlFetcher: async () => ({ status: 200, html: richHtml }),
    allowPrivateRemoteInTest: true,
  });
  assert.equal(richDossier.profile.accessStatus, "accessible");
  // gal1 and gal1-dup share the same SHA-256 -> deduplicated! Plus persisted og:image logo entry -> 3 total.
  assert.equal(richDossier.photos.length, 3);
  const autoLogo = richDossier.photos.find((p) => p.category === "logo");
  assert.ok(autoLogo && autoLogo.approved === true && autoLogo.autoApproved === true);
  assert.equal(richDossier.logo.sourceUrl, "https://cdn.example.com/logo.png");
  assert.ok(richDossier.logo.rawFile && richDossier.logo.rawFile.startsWith("intel-raw/ig-logo-"));
  assert.ok(fs.existsSync(path.join(richDemoDir, richDossier.logo.rawFile)));
  const nonLogoPhotos = richDossier.photos.filter((p) => p.category !== "logo");
  assert.equal(nonLogoPhotos.length, 2);
  assert.ok(nonLogoPhotos.every((p) => p.approved === true && p.autoApproved === true));

  // Unapproved photos MUST NOT enter V3 output
  const forcedUnapprovedDossier = {
    ...richDossier,
    photos: richDossier.photos.map((p) => ({ ...p, approved: false })),
  };
  const unapprovedAssets = await prepareApprovedV3Assets({ dossier: forcedUnapprovedDossier, demoDir: richDemoDir });
  assert.equal(unapprovedAssets.hero, null);
  assert.equal(unapprovedAssets.gallery.length, 0);

  // 5b. Sparse profile (accessible but 0 photos)
  const sparseDemoDir = path.join(TMP, "sparse-demo");
  const sparseDossier = await collectInstagramIntel({
    lead: { id: "lead-sparse", nome: "Barbearia Esparsa", instagram: "@barbeariaesparsa" },
    demoDir: sparseDemoDir,
    fetchFn: mockFetch,
    htmlFetcher: async () => ({
      status: 200,
      html: `<html><head><meta property="og:description" content="Barbearia tradicional" /></head></html>`,
    }),
    allowPrivateRemoteInTest: true,
  });
  assert.equal(sparseDossier.profile.accessStatus, "accessible");
  assert.equal(sparseDossier.photos.length, 0);

  // 5c. Login wall
  const wallDossier = await collectInstagramIntel({
    lead: { id: "lead-wall", nome: "Barbearia Wall", instagram: "@barbeariawall" },
    demoDir: path.join(TMP, "wall-demo"),
    fetchFn: mockFetch,
    htmlFetcher: async () => ({
      status: 200,
      html: `<html><title>Login • Instagram</title><body>Log in to continue</body></html>`,
    }),
  });
  assert.equal(wallDossier.profile.accessStatus, "login_wall");

  // 5d. Private profile
  const privDossier = await collectInstagramIntel({
    lead: { id: "lead-priv", nome: "Barbearia Privada", instagram: "@barbeariapriv" },
    demoDir: path.join(TMP, "priv-demo"),
    fetchFn: mockFetch,
    htmlFetcher: async () => ({
      status: 200,
      html: `<html><body>This Account is Private</body></html>`,
    }),
  });
  assert.equal(privDossier.profile.accessStatus, "private_profile");
  assert.equal(privDossier.access_status, "private_profile");
  assert.ok(privDossier.limitation_reason.length > 0);

  // 6. Approve rich dossier items + commercial items -> buildBarbeariaDemoForLead
  let nonLogoIdx = 0;
  const updatedDossier = await applyIntelReview({
    demoDir: richDemoDir,
    photoUpdates: richDossier.photos.map((p) => {
      if (p.category === "logo") {
        return { id: p.id, approved: true, category: "logo" };
      }
      const idx = nonLogoIdx++;
      return {
        id: p.id,
        approved: true,
        slot: idx === 0 ? "hero" : "gallery",
        category: idx === 0 ? "ambiente" : "barbas",
      };
    }),
    commercialUpdates: {
      plans: (richDossier.commercial.plans || []).map((c) => ({ ...c, confirmed: true })),
    },
  });
  assert.equal(updatedDossier.photos.filter((p) => p.approved).length, 3);

  const wsRoot = path.join(TMP, "ws");
  fs.mkdirSync(path.join(wsRoot, "sites"), { recursive: true });
  // Copy template files so builder works in isolated wsRoot
  const repoRoot = path.resolve(import.meta.dirname, "..", "..");
  const tplTarget = path.join(wsRoot, "templates", "barbearia-padrao");
  fs.mkdirSync(tplTarget, { recursive: true });
  fs.copyFileSync(path.join(repoRoot, "templates", "barbearia-padrao", "styles.css"), path.join(tplTarget, "styles.css"));
  fs.copyFileSync(path.join(repoRoot, "templates", "barbearia-padrao", "script.js"), path.join(tplTarget, "script.js"));

  // Copy rich-demo dossier into wsRoot/sites/demo-barbearia-ficticia
  const wsDemoDir = path.join(wsRoot, "sites", "demo-barbearia-ficticia");
  fs.cpSync(richDemoDir, wsDemoDir, { recursive: true });

  db = initDb(path.join(TMP, "intel-api.db"));
  const ficticiaLead = {
    id: "barbearia-ficticia",
    nome: "Barbearia Fictícia",
    niche: "barbearia",
    bairro: "Casa Caiada",
    cidade: "Olinda",
    whatsapp: "5581999998888",
    instagram: "@barbeariaficticia",
    demo_slug: "demo-barbearia-ficticia",
    status: "novo",
  };
  upsertLead(db, ficticiaLead);

  const built = await buildBarbeariaDemoForLead({
    db,
    workspaceRoot: wsRoot,
    lead: ficticiaLead,
    fetchFn: mockFetch,
  });
  assert.equal(built.ok, true);

  const builtHtml = fs.readFileSync(path.join(built.dir, "index.html"), "utf8");
  assert.ok(builtHtml.includes("<picture>"), "V3 HTML must render <picture> WebP/JPEG tags");
  assert.ok(builtHtml.includes('id="ofertas"'), "Confirmed plans/offers must render #ofertas section");
  assert.ok(fs.existsSync(path.join(built.dir, "build-manifest.json")));
  assert.ok(fs.existsSync(path.join(built.dir, "assets", "favicon-32.png")));

  // 7. HTTP API routes (/api/leads/:id/intel, /intel/collect, /intel/review)
  upsertLead(db, {
    id: "api-barber",
    nome: "Barbearia API Teste",
    niche: "barbearia",
    bairro: "Centro",
    cidade: "Olinda",
    whatsapp: "5581988887777",
    instagram: "@barbeariaapi",
    demo_slug: "demo-barbearia-api",
    demo_url: "/demos/demo-barbearia-api/",
    status: "novo",
  });
  server = createAutomationServer({
    config: {
      rootDir: wsRoot,
      port: 0,
      whatsappProvider: "mock",
      allowRealWhatsAppSend: false,
      autoPublishCloudflare: false,
      dashboardAuthToken: TOKEN,
      enableEvolutionWebhook: false,
      webhookSecret: "",
      prospectMode: "simulacao",
    },
    db,
    provider: new MockWhatsAppProvider(),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const r1 = await fetch(`${baseUrl}/api/leads/api-barber/intel`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.dossier, null);

  // Save a synthetic photo into the API dossier and review it via HTTP POST
  const apiDemoDir = path.join(wsRoot, "sites", "demo-barbearia-api");
  fs.mkdirSync(path.join(apiDemoDir, "intel-raw"), { recursive: true });
  const apiPhotoPath = path.join(apiDemoDir, "intel-raw", "sample.jpg");
  fs.writeFileSync(apiPhotoPath, galPng);
  fs.writeFileSync(
    path.join(apiDemoDir, "intel-dossier.json"),
    JSON.stringify({
      version: 1,
      leadId: "api-barber",
      profile: { handle: "@barbeariaapi", url: "https://www.instagram.com/barbeariaapi/", accessible: true, accessStatus: "accessible" },
      photos: [{ id: "p-api-1", rawFile: "intel-raw/sample.jpg", category: "cortes", slot: "gallery", approved: false }],
      commercial: { services: [], plans: [], products: [], promotions: [] },
    }),
    "utf8"
  );

  const r2 = await fetch(`${baseUrl}/api/leads/api-barbearia-api/intel`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  }).catch(() => null);
  assert.ok(r2 === null || r2.status === 404);

  const r3 = await fetch(`${baseUrl}/api/leads/api-barber/intel/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      photoUpdates: [{ id: "p-api-1", approved: true, slot: "gallery", category: "barbas" }],
    }),
  });
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.ok, true);
  assert.equal(j3.dossier.photos[0].approved, true);
  assert.equal(j3.dossier.photos[0].category, "barbas");
  assert.ok(loadIntelDossier(apiDemoDir).photos[0].approved);

  // 8. Full HTTP flow on a -v3 lead (Esthilion-style): upload PNG/JPG/WebP, reject fake/traversal/oversized,
  //    serve authenticated thumbnails, approve/reject, refuse missing file approval, isolate from Lead B,
  //    and build V3 demo in the exact -v3 directory without creating duplicate folders.
  const v3Slug = "demo-esthilion-teste-v3";
  const v3Dir = path.join(wsRoot, "sites", v3Slug);
  fs.mkdirSync(v3Dir, { recursive: true });
  fs.writeFileSync(path.join(v3Dir, "index.html"), "<html><body>old v3</body></html>", "utf8");

  upsertLead(db, {
    id: "esthilion-teste",
    nome: "Esthilion Barber Teste",
    niche: "barbearia",
    bairro: "Parnamirim",
    cidade: "Recife",
    whatsapp: "5581994123333",
    demo_url: "https://demo-esthilion-teste.pages.dev",
    demo_status: "publicada",
    qualified: 1,
    status: "novo",
  });
  upsertLead(db, {
    id: "outro-lead-b",
    nome: "Barbearia Outro B",
    niche: "barbearia",
    bairro: "Centro",
    cidade: "Olinda",
    whatsapp: "5581988881111",
    qualified: 1,
    status: "novo",
  });

  // 8a. Multipart upload of valid PNG + WebP + JPG into -v3 directory
  const webpBuf = await sharp(galPng).webp({ quality: 85 }).toBuffer();
  const pngHeroBuf = await sharp(heroPng).png().toBuffer();
  const fd = new FormData();
  fd.append("category", "cortes");
  fd.append("origin", "client_upload");
  fd.append("files", new Blob([webpBuf], { type: "image/webp" }), "corte-real.webp");
  fd.append("files", new Blob([pngHeroBuf], { type: "image/png" }), "espaco-real.png");

  const upRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: fd,
  });
  assert.equal(upRes.status, 200);
  const upJson = await upRes.json();
  assert.equal(upJson.ok, true);
  assert.equal(upJson.importedCount, 2);
  assert.ok(fs.existsSync(path.join(v3Dir, "intel-dossier.json")), "Must save dossier inside existing -v3 dir");
  assert.equal(fs.existsSync(path.join(wsRoot, "sites", "demo-esthilion-teste")), false, "Must NOT create duplicate dir");

  // 8b. Deduplicate identical file upload
  const fdDup = new FormData();
  fdDup.append("category", "cortes");
  fdDup.append("origin", "client_upload");
  fdDup.append("files", new Blob([webpBuf], { type: "image/webp" }), "corte-real-copia.webp");
  const dupRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: fdDup,
  });
  const dupJson = await dupRes.json();
  assert.equal(dupJson.ok, true);
  assert.equal(dupJson.importedCount, 0);
  assert.equal(dupJson.duplicateCount, 1);

  // 8c. Reject fake .jpg executable, path traversal & oversized (>8MB)
  const fdFake = new FormData();
  fdFake.append("files", new Blob([Buffer.from("MZ\x90\x00fake-exe")], { type: "image/jpeg" }), "virus.jpg");
  const fakeRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: fdFake,
  });
  assert.equal(fakeRes.status, 400);

  const fdTrav = new FormData();
  fdTrav.append("files", new Blob([webpBuf], { type: "image/webp" }), "../../evil.webp");
  const travRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: fdTrav,
  });
  assert.equal(travRes.status, 400);

  const bigJsonRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      files: [{ filename: "huge.jpg", dataBase64: Buffer.alloc(8 * 1024 * 1024 + 64, 65).toString("base64") }],
    }),
  });
  assert.equal(bigJsonRes.status, 400);

  // 8d. Authenticated thumbnail serving & strict isolation between Lead A and Lead B
  const uploadedPhotoId = upJson.imported[0].id;
  const thumbUnauth = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/media/${uploadedPhotoId}`);
  assert.equal(thumbUnauth.status, 401);
  const thumbOk = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/media/${uploadedPhotoId}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(thumbOk.status, 200);
  assert.match(thumbOk.headers.get("content-type") || "", /^image\/webp/);

  const thumbCrossLead = await fetch(`${baseUrl}/api/leads/outro-lead-b/intel/media/${uploadedPhotoId}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(thumbCrossLead.status, 404, "Lead B must NEVER access Lead A media");

  // 8e. Approve first photo, reject second photo, then test missing-file approval refusal
  const secondPhotoId = upJson.imported[1].id;
  const revOk = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      photoUpdates: [
        { id: uploadedPhotoId, approved: true, category: "cortes" },
        { id: secondPhotoId, approved: false, rejected: true },
      ],
    }),
  });
  assert.equal(revOk.status, 200);
  const revJson = await revOk.json();
  assert.equal(revJson.dossier.photos.find((p) => p.id === uploadedPhotoId).approved, true);
  assert.equal(revJson.dossier.photos.find((p) => p.id === secondPhotoId).rejected, true);

  // Delete second photo from disk and attempt to approve -> must fail 400!
  fs.unlinkSync(path.join(v3Dir, upJson.imported[1].rawFile));
  const revMissing = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      photoUpdates: [{ id: secondPhotoId, approved: true }],
    }),
  });
  assert.equal(revMissing.status, 400);
  assert.equal((await revMissing.json()).error, "media_file_missing_or_invalid");

  // 8f. Generate V3 demo via HTTP POST /demo/generate -> must update v3Dir & record client_upload in build-manifest.json
  const genRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: "{}",
  });
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.ok, true);
  assert.equal(genJson.demoFolderName, v3Slug);
  assert.equal(fs.existsSync(path.join(wsRoot, "sites", "demo-esthilion-teste")), false);

  const v3Html = fs.readFileSync(path.join(v3Dir, "index.html"), "utf8");
  assert.ok(v3Html.includes("<picture>"), "V3 HTML must render <picture> for approved uploaded photo");
  assert.ok(v3Html.includes("Registro real"), "V3 HTML must mark approved photo as Registro real");

  const v3Manifest = JSON.parse(fs.readFileSync(path.join(v3Dir, "build-manifest.json"), "utf8"));
  assert.equal(v3Manifest.demoFolderName, v3Slug);
  assert.equal(v3Manifest.approvedRealPhotos.length, 1);
  assert.equal(v3Manifest.approvedRealPhotos[0].origin, "client_upload");
  assert.equal(v3Manifest.approvedRealPhotos[0].approved, true);
  assert.ok(v3Manifest.illustrativeFallbacks.some((f) => f.origin === "illustrative_fallback" && f.approved === false));

  // 8g. Generate V3 demo for Lead B (no real photos) -> must use illustrative_fallback & never leak Lead A photos
  const genBRes = await fetch(`${baseUrl}/api/leads/outro-lead-b/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: "{}",
  });
  assert.equal(genBRes.status, 200);
  const bManifest = JSON.parse(fs.readFileSync(path.join(wsRoot, "sites", "demo-outro-lead-b", "build-manifest.json"), "utf8"));
  assert.equal(bManifest.approvedRealPhotos.length, 0);
  assert.ok(bManifest.illustrativeFallbacks.length > 0);

  // 9. safeCopyEditorialAsset: intact skip, protected skip, and EPERM/read-only resilient fallback
  const copyDir = path.join(TMP, "safe-copy");
  fs.mkdirSync(copyDir, { recursive: true });
  const srcImg = path.join(copyDir, "src.jpg");
  const dstImg = path.join(copyDir, "pexels-test.jpg");
  const protImg = path.join(copyDir, "real-photo-1.jpg");
  fs.writeFileSync(srcImg, galPng);
  fs.writeFileSync(protImg, Buffer.from("REAL_PHOTO_BYTES"));

  const c1 = safeCopyEditorialAsset(srcImg, dstImg);
  assert.equal(c1.ok, true);
  assert.equal(c1.action, "copied");

  const c2 = safeCopyEditorialAsset(srcImg, dstImg);
  assert.equal(c2.ok, true);
  assert.equal(c2.action, "skipped_intact");

  const cProt = safeCopyEditorialAsset(srcImg, protImg);
  assert.equal(cProt.ok, true);
  assert.equal(cProt.action, "skipped_protected");
  assert.equal(fs.readFileSync(protImg, "utf8"), "REAL_PHOTO_BYTES");

  // Simulate read-only/locked destination file -> must overwrite via resilient fallback
  fs.writeFileSync(dstImg, Buffer.from("STALE_CORRUPT"));
  fs.chmodSync(dstImg, 0o444);
  const c3 = safeCopyEditorialAsset(srcImg, dstImg);
  assert.equal(c3.ok, true);
  assert.ok(["copied", "copied_fallback_write"].includes(c3.action));
  assert.equal(sha256Buffer(fs.readFileSync(dstImg)), sha256Buffer(galPng));

  // 10. Automatic Instagram Discovery: already confirmed, high confidence match, city-conflict penalty,
  //     multiple candidates, empty result, confirm/replace persistence & lead isolation.
  let externalSearchCalls = 0;
  const confirmedLeadDir = path.join(TMP, "disc-confirmed");
  const discAlready = await discoverInstagramCandidatesForLead({
    lead: { id: "lead-conf", nome: "Barbearia Confirmada", cidade: "Recife", instagram: "@barbeariaconfirmada" },
    demoDir: confirmedLeadDir,
    searchFetcher: async () => {
      externalSearchCalls += 1;
      return { html: "" };
    },
  });
  assert.equal(discAlready.status, "already_confirmed");
  assert.equal(externalSearchCalls, 0, "Must not call external search when lead already has Instagram");

  // City conflict vs matching city scoring
  const scoreRightCity = scoreInstagramCandidate({
    lead: { nome: "Barbearia Imperial", cidade: "Olinda", bairro: "Casa Caiada" },
    candidate: { handle: "@barbeariaimperialolinda", profileName: "Barbearia Imperial", snippet: "Cortes em Casa Caiada, Olinda - PE" },
  });
  assert.equal(scoreRightCity.confidence, "alta");
  assert.equal(scoreRightCity.hasCityConflict, false);

  const scoreWrongCity = scoreInstagramCandidate({
    lead: { nome: "Barbearia Imperial", cidade: "Olinda", bairro: "Casa Caiada" },
    candidate: { handle: "@barbeariaimperialsp", profileName: "Barbearia Imperial", snippet: "A melhor barbearia de São Paulo" },
  });
  assert.equal(scoreWrongCity.hasCityConflict, true);
  assert.ok(scoreWrongCity.score < scoreRightCity.score);

  // Discovery with multiple plausible candidates + empty search
  const discMultiDir = path.join(TMP, "disc-multi");
  const ddgMockHtml = `
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.instagram.com/esthilionbarberrecife/")}">Esthilion Barber Club (@esthilionbarberrecife)</a>
    <div class="result__snippet">Barbearia em Parnamirim, Recife. Agendamentos no WhatsApp.</div>
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.instagram.com/esthilionstudio/")}">Esthilion Studio</a>
    <div class="result__snippet">Estúdio masculino.</div>
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.instagram.com/esthilionsp/")}">Esthilion SP</a>
    <div class="result__snippet">Unidade São Paulo centro.</div>
    <a class="result__a" href="https://www.instagram.com/p/POST123/">Post qualquer</a>
  `;
  const discFound = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-esth", nome: "Esthilion Barber Club", cidade: "Recife", bairro: "Parnamirim" },
    demoDir: discMultiDir,
    searchFetcher: async () => ({ html: ddgMockHtml }),
  });
  assert.equal(discFound.status, "candidates_found");
  assert.equal(discFound.candidates[0].handle, "@esthilionbarberrecife");
  assert.equal(discFound.candidates[0].confidence, "alta");
  assert.ok(!discFound.candidates.some((c) => c.handle === "@esthilionsp"), "Conflicting city must be excluded");
  assert.ok(!discFound.candidates.some((c) => /POST123/i.test(c.handle)), "Non-profile /p/ route must be excluded");

  const discEmpty = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-empty", nome: "Barbearia Inexistente XYZ", cidade: "Igarassu" },
    demoDir: path.join(TMP, "disc-empty"),
    searchFetcher: async () => ({ html: "<html><body>Nenhum resultado</body></html>" }),
  });
  assert.equal(discEmpty.status, "no_results");
  assert.equal(discEmpty.candidates.length, 0);

  // Explicit differentiation: search_blocked, network_error, extraction_failed
  const discBlocked = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-blk", nome: "Barbearia Bloqueada", cidade: "Recife" },
    demoDir: path.join(TMP, "disc-blk"),
    searchFetcher: async () => ({ status: 202, html: '<div class="anomaly-modal">challenge</div>' }),
  });
  assert.equal(discBlocked.status, "search_blocked");

  const discNetErr = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-net", nome: "Barbearia Timeout", cidade: "Recife" },
    demoDir: path.join(TMP, "disc-net"),
    searchFetcher: async () => { throw new Error("ETIMEDOUT"); },
  });
  assert.equal(discNetErr.status, "network_error");

  const discExtFail = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-ext", nome: "Barbearia Sem Perfil", cidade: "Recife" },
    demoDir: path.join(TMP, "disc-ext"),
    searchFetcher: async () => ({ html: '<html><body>Veja instagram.com/p/ABC/ ou instagram.com/explore/</body></html>' }),
  });
  assert.equal(discExtFail.status, "extraction_failed");

  // Strong @handle match without city in snippet + fallback to direct_handle_probe when search is blocked
  const noCityScore = scoreInstagramCandidate({
    lead: { nome: "Esthilion Barber Club", cidade: "Recife" },
    candidate: { handle: "@esthilionbarberclub", profileName: "Esthilion Barber Club", snippet: "73 Posts" },
  });
  assert.equal(noCityScore.confidence, "media");

  const discFallbackProbe = await discoverInstagramCandidatesForLead({
    lead: { id: "disc-probe", nome: "Esthilion Barber Club", cidade: "Recife" },
    demoDir: path.join(TMP, "disc-probe"),
    searchFetcher: async () => ({ status: 202, blocked: true, html: "anomaly-modal" }),
    enableDirectProbeInTest: true,
    metadataFetcher: async (url) => {
      if (url.includes("/esthilionbarberclub/")) {
        return {
          html: '<meta property="og:title" content="Esthilion Barber Club | Recife (@esthilionbarberclub)" /><meta property="og:description" content="1,136 Followers - Recife" />',
        };
      }
      return { html: "" };
    },
  });
  assert.equal(discFallbackProbe.status, "candidates_found");
  assert.equal(discFallbackProbe.source, "direct_handle_probe");
  assert.equal(discFallbackProbe.candidates[0].handle, "@esthilionbarberclub");
  assert.equal(discFallbackProbe.candidates[0].confidence, "alta");

  // HTTP discovery, confirmOnly, clear/replace, and isolation on server
  upsertLead(db, {
    id: "disc-api-lead",
    nome: "Barbearia Descoberta API",
    niche: "barbearia",
    bairro: "Parnamirim",
    cidade: "Recife",
    whatsapp: "5581991234567",
    qualified: 1,
    status: "novo",
  });
  const discApiRes = await fetch(`${baseUrl}/api/leads/disc-api-lead/intel/discover-instagram`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ force: true }),
  });
  assert.equal(discApiRes.status, 200);
  const confApiRes = await fetch(`${baseUrl}/api/leads/disc-api-lead/intel/collect`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ instagram: "@barbeariadescoberta", confirmOnly: true, profileName: "Barbearia Descoberta" }),
  });
  assert.equal(confApiRes.status, 200);
  const confApiJson = await confApiRes.json();
  assert.equal(confApiJson.lead.instagram, "@barbeariadescoberta");
  assert.equal(confApiJson.dossier.profile.confirmed, true);

  // Replace/clear profile
  const clearApiRes = await fetch(`${baseUrl}/api/leads/disc-api-lead/intel/collect`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ clear: true }),
  });
  assert.equal(clearApiRes.status, 200);
  const clearApiJson = await clearApiRes.json();
  assert.equal(clearApiJson.lead.instagram, "");
  assert.equal(clearApiJson.dossier.profile.confirmed, false);

  // Isolated second lead was untouched
  const otherGetRes = await fetch(`${baseUrl}/api/leads/outro-lead-b/intel`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const otherGetJson = await otherGetRes.json();
  assert.equal(otherGetJson.instagram, "");

  // 11. Strict separation: origin (clipboard/file_upload/drag_drop) vs category (cortes/barbas/outros/etc.)
  const sepRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      category: "clipboard", // origin token passed as category must be sanitized to "outros"
      origin: "clipboard",
      files: [{
        filename: "clip-test.png",
        dataBase64: (await sharp({ create: { width: 640, height: 640, channels: 3, background: { r: 90, g: 120, b: 150 } } }).png().toBuffer()).toString("base64"),
      }],
    }),
  });
  assert.equal(sepRes.status, 200);
  const sepJson = await sepRes.json();
  assert.equal(sepJson.imported[0].origin, "clipboard");
  assert.equal(sepJson.imported[0].category, "outros");

  // 12. Approved logo in dossier overrides legacy brand_accent / logoUrl, updates favicon & ?v=<sha8>,
  //     recalculates palette in brand-theme.json/css, and records appliedLogo + ignoredMedia in build-manifest.json
  const newLogoBuf = await makeLogoPng({ bg: "#101419", fg: "#2E86DE" });
  const logoUpRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      category: "logo",
      origin: "clipboard",
      files: [{ filename: "nova-logo.png", dataBase64: newLogoBuf.toString("base64") }],
    }),
  });
  assert.equal(logoUpRes.status, 200);
  const logoUpJson = await logoUpRes.json();
  const newLogoId = logoUpJson.imported[0].id;

  const logoRevRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/intel/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ photoUpdates: [{ id: newLogoId, approved: true, category: "logo" }] }),
  });
  assert.equal(logoRevRes.status, 200);

  const regenLogoRes = await fetch(`${baseUrl}/api/leads/esthilion-teste/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: "{}",
  });
  assert.equal(regenLogoRes.status, 200);
  const regenLogoJson = await regenLogoRes.json();
  assert.ok(regenLogoJson.appliedLogo);
  assert.equal(regenLogoJson.appliedLogo.id, newLogoId);
  assert.equal(regenLogoJson.appliedLogo.source, "clipboard");

  const newSha8 = regenLogoJson.appliedLogo.version;
  assert.ok(newSha8 && newSha8.length === 8);
  const v3HtmlWithLogo = fs.readFileSync(path.join(v3Dir, "index.html"), "utf8");
  assert.ok(v3HtmlWithLogo.includes(`./assets/header-logo.png?v=${newSha8}`), "Header must use cache-busted new logo");
  assert.ok(v3HtmlWithLogo.includes(`./assets/favicon-32.png?v=${newSha8}`), "Favicon must use cache-busted new logo");
  const v3ManifestWithLogo = JSON.parse(fs.readFileSync(path.join(v3Dir, "build-manifest.json"), "utf8"));
  assert.equal(v3ManifestWithLogo.paletteSource, "logo_chromatic");
  assert.equal(v3ManifestWithLogo.appliedLogo.id, newLogoId);
  assert.ok(Array.isArray(v3ManifestWithLogo.ignoredMedia));
  assert.ok(v3ManifestWithLogo.ignoredMedia.some((m) => m.reason === "not_approved" || m.reason === "rejected_by_user"));

  // 13. Global Adaptive Logo System: horizontal, square, vertical, excessive transparent margin trim,
  //     fallback without logo, and zero shop-specific CSS selectors in barbearia-padrao/styles.css.
  const makeSizedLogo = async (w, h, inner = null) => {
    const rect = inner
      ? `<rect x="${inner.x}" y="${inner.y}" width="${inner.w}" height="${inner.h}" rx="12" fill="#D4A359"/>`
      : `<rect x="10" y="10" width="${w - 20}" height="${h - 20}" rx="16" fill="#D4A359"/>`;
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rect}</svg>`))
      .png()
      .toBuffer();
  };

  const horizBuf = await makeSizedLogo(600, 180);
  const horizCls = await analyzeAndClassifyLogo(horizBuf);
  assert.equal(horizCls.format, "horizontal");
  assert.ok(horizCls.aspectRatio > 1.35);

  const sqBuf = await makeSizedLogo(500, 500);
  const sqCls = await analyzeAndClassifyLogo(sqBuf);
  assert.equal(sqCls.format, "square");
  assert.ok(sqCls.aspectRatio >= 0.82 && sqCls.aspectRatio <= 1.35);

  const vertBuf = await makeSizedLogo(260, 480);
  const vertCls = await analyzeAndClassifyLogo(vertBuf);
  assert.equal(vertCls.format, "vertical");
  assert.ok(vertCls.aspectRatio < 0.82);

  const paddedBuf = await makeSizedLogo(600, 600, { x: 190, y: 240, w: 220, h: 120 });
  const paddedCls = await analyzeAndClassifyLogo(paddedBuf);
  assert.equal(paddedCls.hasExcessMargins, true);
  assert.equal(paddedCls.format, "horizontal");

  const trimDir = path.join(TMP, "logo-trim-out");
  const trimVar = await generateLogoVariants({ logoBuffer: paddedBuf, outDir: trimDir });
  assert.equal(trimVar.trimmedMargins, true);
  assert.equal(trimVar.format, "horizontal");
  assert.ok(fs.existsSync(path.join(trimDir, "footer-logo.png")));
  assert.equal(sha256Buffer(fs.readFileSync(path.join(trimDir, path.basename(trimVar.original)))), sha256Buffer(paddedBuf));

  // Fallback without approved logo -> data-logo-format="fallback" + .b-emblem
  const noLogoBuild = await buildBarbeariaDemoForLead({
    db,
    workspaceRoot: wsRoot,
    lead: {
      id: "barber-no-logo",
      nome: "Barbearia Sem Logo",
      niche: "barbearia",
      bairro: "Centro",
      cidade: "Olinda",
      whatsapp: "5581999994444",
      status: "novo",
    },
  });
  const noLogoHtml = fs.readFileSync(path.join(noLogoBuild.dir, "index.html"), "utf8");
  assert.ok(noLogoHtml.includes('data-logo-format="fallback"'));
  assert.ok(noLogoHtml.includes("b-emblem"));

  // Zero shop-specific CSS rules in templates/barbearia-padrao/styles.css
  const tplCss = fs.readFileSync(path.join(repoRoot, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.doesNotMatch(tplCss, /monsieur|esthilion|voltz|imperador|calunga|london|patrao/i);

  console.log("barbearia-intel.test.mjs: ALL PASSED");
} finally {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (db && typeof db.close === "function") {
    db.close();
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}

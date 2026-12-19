import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

import { initDb, upsertLead } from "../src/db.mjs";
import { collectInstagramIntel, applyIntelReview, prepareApprovedV3Assets } from "../src/barbearia-intel.mjs";
import { collectAppBarberData, isServiceThumbnailCandidate, parseAppBarberPublicHtml, selectTopAppBarberServices, syncAppBarberAssetsToDossier } from "../src/appbarber.mjs";
import { buildAccentPaletteFromHex, contrastRatio } from "../src/brand-assets.mjs";
import { buildBrandThemeCss } from "../src/builders/shared.mjs";
import {
  buildBarbeariaDemoForLead,
  buildBarbeariaDemoHtml,
  buildBarbeariaPreviewPayload,
  buildContextualBarbeariaCopy,
  extractReviewsFromGoogleMapsText,
  normalizeBarbeariaConfig,
  renderServiceCategoryIcon,
} from "../src/builders/barbearia.mjs";
import {
  LOCKABLE_FIELDS,
  detectModifiedLockedFields,
  mergeWithLockedFields,
  normalizeEditableContent,
} from "../src/editorial-v3.mjs";
import { createAutomationServer } from "../src/server.mjs";

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, "..", "..");

async function makeNoisePhoto(width, height, seed = 1) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      buf[idx] = (x * 7 + y * 3 + seed * 41) % 256;
      buf[idx + 1] = (x * 5 + y * 11 + seed * 29) % 256;
      buf[idx + 2] = (x * 13 + y * 2 + seed * 17) % 256;
    }
  }
  return sharp(buf, { raw: { width, height, channels: 3 } }).jpeg({ quality: 88 }).toBuffer();
}

async function makeFlatFlyer(width, height) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 245, g: 245, b: 245 } },
  }).png().toBuffer();
}

async function makeLogoPng(size = 240) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="100%" height="100%" fill="#16171A"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${Math.round(size * 0.34)}" fill="#C83E2B"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

test("1. Instagram og:image persistence, autoApproved rules, rejection preservation & Playwright SPA fallback", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-ig-auto-"));
  try {
    const logoBuf = await makeLogoPng(240);
    const corteBuf = await makeNoisePhoto(900, 900, 2);
    const flyerBuf = await makeFlatFlyer(900, 900);
    const spaBuf = await makeNoisePhoto(1200, 800, 5);

    const assets = {
      "https://cdn.example.com/logo.png": logoBuf,
      "https://cdn.example.com/corte.jpg": corteBuf,
      "https://cdn.example.com/horarios-flyer.png": flyerBuf,
      "https://cdn.example.com/spa-ambiente.jpg": spaBuf,
    };
    const mockFetch = async (url) => {
      const b = assets[url];
      if (!b) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    };

    const html = `<html><head>
      <meta property="og:title" content="Barbearia Atlas (@barbeariaatlas)" />
      <meta property="og:description" content="Cortes e barba em Paulista" />
      <meta property="og:image" content="https://cdn.example.com/logo.png" />
    </head><body>
      <img src="https://cdn.example.com/corte.jpg" alt="Degradê navalhado e acabamento perfeito" />
      <img src="https://cdn.example.com/horarios-flyer.png" alt="Horário de funcionamento: Seg a Sáb 8h às 19h" />
    </body></html>`;

    const d1 = await collectInstagramIntel({
      lead: { id: "atlas-1", nome: "Barbearia Atlas", instagram: "@barbeariaatlas" },
      demoDir: tmpDir,
      fetchFn: mockFetch,
      htmlFetcher: async () => ({ status: 200, html }),
      allowPrivateRemoteInTest: true,
    });

    // Physical logo persisted
    assert.ok(d1.logo.rawFile.startsWith("intel-raw/ig-logo-"));
    assert.equal(d1.logo.localPath, d1.logo.rawFile);
    assert.ok(fs.existsSync(path.join(tmpDir, d1.logo.rawFile)));

    const logoEntry = d1.photos.find((p) => p.category === "logo");
    assert.ok(logoEntry && logoEntry.approved === true && logoEntry.autoApproved === true);

    const corteEntry = d1.photos.find((p) => p.imageUrl === "https://cdn.example.com/corte.jpg");
    assert.ok(corteEntry && corteEntry.approved === true && corteEntry.autoApproved === true);

    const flyerEntry = d1.photos.find((p) => p.imageUrl === "https://cdn.example.com/horarios-flyer.png");
    assert.ok(flyerEntry && flyerEntry.approved === false && flyerEntry.autoApproved === false);

    // Reject corte manually, then re-collect -> rejection MUST be preserved
    await applyIntelReview({
      demoDir: tmpDir,
      photoUpdates: [{ id: corteEntry.id, approved: false, rejected: true }],
    });

    const d2 = await collectInstagramIntel({
      lead: { id: "atlas-1", nome: "Barbearia Atlas", instagram: "@barbeariaatlas" },
      demoDir: tmpDir,
      fetchFn: mockFetch,
      htmlFetcher: async () => ({ status: 200, html }),
      allowPrivateRemoteInTest: true,
    });
    const corteAfter = d2.photos.find((p) => p.id === corteEntry.id);
    assert.equal(corteAfter.rejected, true);
    assert.equal(corteAfter.approved, false);

    // Playwright SPA fallback when HTTP HTML has 0 posts
    const spaDir = path.join(tmpDir, "spa-fallback");
    let spaCalled = false;
    const dSpa = await collectInstagramIntel({
      lead: { id: "spa-1", nome: "Barbearia SPA", instagram: "@barbeariaspa" },
      demoDir: spaDir,
      fetchFn: mockFetch,
      htmlFetcher: async () => ({ status: 200, html: `<html><head><meta property="og:description" content="Barbearia em Olinda" /></head><body></body></html>` }),
      playwrightCollector: async (url) => {
        spaCalled = true;
        return {
          isLoginWall: false,
          isPrivate: false,
          ogImage: "https://cdn.example.com/logo.png",
          bio: "Barbearia em Olinda",
          posts: [{ imageUrl: "https://cdn.example.com/spa-ambiente.jpg", caption: "Nosso ambiente amplo e climatizado", sourceUrl: url, publishedAt: null }],
        };
      },
      allowPrivateRemoteInTest: true,
    });
    assert.equal(spaCalled, true);
    assert.ok(dSpa.photos.some((p) => p.imageUrl === "https://cdn.example.com/spa-ambiente.jpg" && p.approved === true && p.autoApproved === true));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("2. Google Maps reviews_text extraction filters noise & avoids inventing authors/ratings", () => {
  const raw = [
    "Avaliações",
    "Rotas",
    "Compartilhar",
    "(81) 99999-1234",
    "08:00 às 19:00",
    "Rua das Flores, 120 - Centro",
    "Excelente atendimento, ambiente limpo e corte impecável! há 2 meses",
    "Profissionais muito educados e pontuais, recomendo demais.",
    "Ótimo degradê e barba muito bem feita, voltarei sempre.",
    "Quarta avaliação que não deve entrar pois o limite é 3.",
  ].join("\n");

  const extracted = extractReviewsFromGoogleMapsText(raw, { leadRating: 4.9 });
  assert.equal(extracted.length, 3);
  assert.ok(extracted[0].text.includes("Excelente atendimento"));
  assert.ok(!extracted[0].text.includes("há 2 meses"));
  assert.equal(extracted[0].author, "Cliente no Google Maps");
  assert.equal(extracted[0].source, "Google Maps");
  assert.equal(extracted[0].rating, 5);

  const withoutRating = extractReviewsFromGoogleMapsText("Corte excelente e atendimento de qualidade superior.", { leadRating: null });
  assert.equal(withoutRating.length, 1);
  assert.equal(withoutRating[0].rating, 0);
});

test("3. Contextual copy differs across leads, Brand Emblem Card, Glass Proof Strip & Architectural Location Card (no iframe)", () => {
  const copyA = buildContextualBarbeariaCopy({
    lead: { bairro: "Centro", cidade: "Paulista" },
    brandName: "Barbearia Horizonte",
    unitLabel: "Centro, Paulista",
    foundedYear: "2018",
    rating: "4.9",
    reviewsCount: 142,
    dirKey: "heritage",
  });
  const copyB = buildContextualBarbeariaCopy({
    lead: { bairro: "Janga", cidade: "Paulista" },
    brandName: "Navalha Urbana",
    unitLabel: "Janga, Paulista",
    foundedYear: "",
    rating: "4.8",
    reviewsCount: 64,
    dirKey: "street-dark",
  });
  assert.notEqual(copyA.subtitle, copyB.subtitle);
  assert.ok(copyA.subtitle.includes("Centro"));
  assert.ok(copyB.subtitle.includes("Janga"));

  const cfg = normalizeBarbeariaConfig({
    lead: {
      id: "lead-copy",
      nome: "Barbearia Horizonte",
      bairro: "Centro",
      cidade: "Paulista",
      endereco: "Av. Marechal Floriano, 450 - Centro, Paulista - PE",
      whatsapp: "(81) 98888-1111",
      whatsapp_digits: "5581988881111",
      rating: 4.9,
      reviews_count: 142,
      reviews_text: "Avaliações\nRotas\nExcelente atendimento e corte impecável, recomendo muito!",
    },
    palette: { name: "Ouro", accent: "#C8A46B", surfaceDark: "#16171A", onAccent: "#141518" },
  });
  assert.equal(cfg.testimonials.length, 1);

  const html = buildBarbeariaDemoHtml(cfg);
  assert.ok(!html.includes("b-hero-brand-card"), "Hero must not duplicate Brand Emblem Card");
  assert.ok(!html.includes("b-hero-proof-strip"), "Hero must not render Proof Strip");
  assert.ok(html.includes("b-hero-hospitality"), "Hero must render 3 hospitality seals");
  assert.ok(html.includes("b-location-card"), "Must render Architectural Location Card");
  assert.ok(html.includes("Atendimento Rápido &amp; Canais"), "Must render Atendimento Rápido & Canais card");
  assert.ok(!html.includes("<iframe"), "Must NOT render external Maps iframe");
  assert.ok(html.includes("Excelente atendimento e corte impecável"), "Must render extracted Google Maps review");
});

test("4. Hybrid lockedFields protects manual edits across regeneration and HTTP API routes", async () => {
  const prev = normalizeEditableContent({
    identity: { brandName: "Barbearia Manual" },
    lockedFields: { identity: true },
  });
  const next = normalizeEditableContent({
    identity: { brandName: "Barbearia Manual" },
    services: [{ id: "s1", name: "Corte VIP", price: 55 }],
  });
  const locks = detectModifiedLockedFields(prev, next);
  assert.equal(locks.identity, true);
  assert.equal(locks.services, true);
  assert.equal(locks.location, false);
  assert.equal(locks.seo, false);
  assert.equal(LOCKABLE_FIELDS.length, 11);

  const merged = mergeWithLockedFields(
    { ...next, lockedFields: locks },
    {
      identity: { brandName: "Auto Sobrescrito" },
      location: { instagram: "@auto_handle" },
    }
  );
  assert.equal(merged.identity.brandName, "Barbearia Manual", "Locked identity must NOT be overwritten");
  assert.equal(merged.location.instagram, "@auto_handle", "Unlocked location receives auto update");

  // Full HTTP integration test with isolated temp workspace & DB
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-hybrid-http-"));
  const dbPath = path.join(tmpWs, "test.db");
  fs.mkdirSync(path.join(tmpWs, "templates", "barbearia-padrao"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "automation", "config"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "automation", "dashboard"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "sites"), { recursive: true });
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), path.join(tmpWs, "templates", "barbearia-padrao", "styles.css"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"), path.join(tmpWs, "templates", "barbearia-padrao", "script.js"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json"), path.join(tmpWs, "automation", "config", "playbook.json"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), path.join(tmpWs, "automation", "dashboard", "index.html"));

  const db = initDb(dbPath);
  const leadId = "hybrid-barber-1";
  upsertLead(db, {
    id: leadId,
    nome: "Barbearia Híbrida",
    nicho: "Barbearia",
    niche: "barbearia",
    cidade: "Paulista",
    bairro: "Janga",
    endereco: "Av. Cláudio Gueiros, 100 - Janga, Paulista - PE",
    whatsapp: "(81) 99999-0001",
    whatsapp_digits: "5581999990001",
    rating: 4.9,
    reviews_count: 88,
    stage: "qualificado",
  });
  const lead = { id: leadId };

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: tmpWs,
      host: "127.0.0.1",
      port: 0,
      whatsappProvider: "mock",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      dashboardAuthToken: "",
      enableEvolutionWebhook: false,
      pipelineIntervalMs: 600000,
      allowPrivateRemoteInTest: true,
      instagramHtmlFetcher: async () => ({
        status: 200,
        html: `<html><head><meta property="og:title" content="Híbrida (@hibrida)" /><meta property="og:description" content="Cortes em Janga" /></head><body></body></html>`,
      }),
    },
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  try {
    const base = `http://127.0.0.1:${port}`;

    // 1. Save manual identity & lock palette via brand-accent
    const putRes = await fetch(`${base}/api/leads/${lead.id}/site-editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          identity: { brandName: "Barbearia Híbrida Oficial", heroSubtitle: "Texto manual blindado." },
        },
        regenerate: true,
      }),
    }).then((r) => r.json());
    assert.equal(putRes.ok, true, `PUT /site-editor failed: ${JSON.stringify(putRes)}`);
    assert.equal(putRes.lockedFields.identity, true);
    assert.equal(putRes.buildResult.ok, true, `buildResult failed: ${JSON.stringify(putRes.buildResult)}`);

    const accentRes = await fetch(`${base}/api/leads/${lead.id}/brand-accent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brandAccent: "#2E7D32", rebuild: true }),
    }).then((r) => r.json());
    assert.equal(accentRes.ok, true);
    assert.equal(accentRes.lockedFields.palette, true);
    assert.equal(accentRes.buildResult.palette.source, "manual_hex");

    // 2. Run auto-fill Instagram -> locked identity & palette MUST remain intact!
    const igRes = await fetch(`${base}/api/leads/${lead.id}/intel/collect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instagram: "@hibrida", autoRebuild: true }),
    }).then((r) => r.json());
    assert.equal(igRes.ok, true);
    assert.equal(igRes.lockedFields.identity, true);
    assert.equal(igRes.lockedFields.palette, true);
    assert.equal(igRes.buildResult.palette.source, "manual_hex");

    const builtHtml = fs.readFileSync(path.join(igRes.buildResult.dir, "index.html"), "utf8");
    assert.ok(builtHtml.includes("Texto manual blindado."));

    // 3. Restore logo color unlocks palette
    const restoreRes = await fetch(`${base}/api/leads/${lead.id}/brand-accent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restoreFromLogo: true, rebuild: true }),
    }).then((r) => r.json());
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.lockedFields.palette, false);
    assert.notEqual(restoreRes.buildResult.palette.source, "manual_hex");

    // 4. Verify Dashboard HTML has quick controls, Split-Screen Visual Studio and preserves all 119 unique IDs
    const dashHtml = fs.readFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), "utf8");
    assert.ok(dashHtml.includes('data-v3-quick="autofill-ig"'));
    assert.ok(dashHtml.includes('data-v3-quick="brand-accent"'));
    assert.ok(dashHtml.includes('data-v3-quick="restore-logo-color"'));
    assert.ok(dashHtml.includes('data-v3-action="save-and-regen"'));
    assert.ok(dashHtml.includes('data-v3-editor="quick-slots"'));
    assert.ok(dashHtml.includes('data-studio="overlay"'));
    assert.ok(dashHtml.includes('data-studio-tab="visual"'));
    assert.ok(dashHtml.includes('data-studio-tab="media"'));
    assert.ok(dashHtml.includes('data-studio-tab="catalog"'));
    assert.ok(dashHtml.includes('data-studio-tab="location"'));
    assert.ok(dashHtml.includes('data-studio="preview-frame"'));
    assert.ok(dashHtml.includes('data-studio="bulk-services-apply"'));

    const spaceIds = [...dashHtml.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(spaceIds).size, spaceIds.length, "Dashboard must have zero duplicate IDs");
    assert.equal(spaceIds.length, 119, `Dashboard must preserve exact 119 unique IDs (got ${spaceIds.length})`);

    // 5. Verify /api/leads/:id/site-preview alias returns live HTML with custom accent & direction
    const prevRes = await fetch(`${base}/api/leads/${lead.id}/site-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: { identity: { brandName: "Studio Preview Live" } },
        artDirection: "street-dark",
        brandAccent: "#D4AF37",
      }),
    }).then((r) => r.json());
    assert.equal(prevRes.ok, true, `site-preview failed: ${JSON.stringify(prevRes)}`);
    assert.ok(prevRes.html.includes("Studio Preview Live"));
    assert.ok(prevRes.html.includes('data-art-direction="street-dark"'));
    assert.ok(prevRes.html.includes("--brand-accent:"));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

test("7. Global section order (01 Serviços -> 02 Galeria), compact gallery, elastic team (1 vs 3) & 4-direction redesign", async () => {
  const palette = { name: "Ouro", accent: "#C8A46B", surfaceDark: "#16171A", onAccent: "#141518" };
  const baseLead = {
    id: "global-polish-1",
    nome: "Barbearia Elite",
    bairro: "Centro",
    cidade: "Paulista",
    endereco: "Av. Principal, 100 - Centro, Paulista - PE",
    whatsapp: "(81) 99999-2222",
    whatsapp_digits: "5581999992222",
    rating: 4.9,
    reviews_count: 80,
  };

  for (const dir of ["heritage", "street-dark", "grooming-minimal", "industrial-craft"]) {
    const cfg = normalizeBarbeariaConfig({
      lead: { ...baseLead, art_direction: dir },
      palette,
      artDirection: { key: dir, label: dir, fontPreset: dir === "heritage" ? "classic" : dir === "grooming-minimal" ? "modern" : "editorial", mode: "manual", criteria: [] },
      services: [{ id: "s1", name: "Corte Degradê", category: "cabelo", price: 40, duration: 35 }],
      editableContent: {
        team: [
          { id: "t1", name: "Carlos", role: "Barbeiro Master", bio: "Especialista em degradê." },
        ],
      },
    });
    const html = buildBarbeariaDemoHtml(cfg);
    const idxServ = html.indexOf('id="servicos"');
    const idxGal = html.indexOf('id="galeria"');
    const idxEq = html.indexOf('id="equipe"');
    assert.ok(idxServ > 0 && idxGal > idxServ && idxEq > idxGal, `${dir}: order must be Serviços -> Galeria -> Equipe`);
    assert.ok(html.includes("01 · Serviços"), `${dir}: must number Serviços as 01`);
    assert.ok(html.includes("02 · Galeria"), `${dir}: must number Galeria as 02`);
    assert.ok(html.includes("03 · Equipe"), `${dir}: must number Equipe as 03`);
    assert.ok(html.includes("Registros de quem já passou pela cadeira."), `${dir}: compact gallery copy`);
    assert.ok(html.includes("b-team-solo") && html.includes('data-count="1"'), `${dir}: 1 barber must use .b-team-solo`);
    assert.ok(html.includes("Especialista da Casa"), `${dir}: solo barber badge`);
    assert.ok(html.includes("Agendar com Carlos"), `${dir}: solo barber CTA`);
    assert.ok(html.includes("Selecionado ✓"), `${dir}: service selection badge`);
    if (dir === "grooming-minimal") {
      assert.ok(html.includes("b-hero-minimal-grid") && !html.includes("b-hero-minimal-strip"), "grooming-minimal uses 2-col hero");
    }
  }

  // 3 barbers -> multi-column grid without .b-team-solo
  const cfg3 = normalizeBarbeariaConfig({
    lead: baseLead,
    palette,
    editableContent: {
      team: [
        { id: "t1", name: "Carlos", role: "Barbeiro" },
        { id: "t2", name: "Bruno", role: "Barbeiro" },
        { id: "t3", name: "Rafael", role: "Barbeiro" },
      ],
    },
  });
  const html3 = buildBarbeariaDemoHtml(cfg3);
  assert.ok(!html3.includes("b-team-solo"), "3 barbers must NOT use .b-team-solo");
  assert.ok(html3.includes('data-count="3"'), "3 barbers must have data-count=3");
  assert.ok(html3.includes("Agendar com Bruno"));

  // CSS & JS checks
  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.ok(css.includes("scroll-snap-type: x mandatory;"));
  assert.ok(css.includes("#F5F0E6") && css.includes("#1A1614"));
  assert.ok(css.includes("#F8F8F7"));
  assert.ok(css.includes("#18191C") && css.includes("#E7E5E0"));
  assert.ok(css.includes(".b-reveal.is-revealed"));

  const js = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"), "utf8");
  assert.ok(js.includes("IntersectionObserver"));
  assert.ok(js.includes("data-select-barber"));
});

test("5. buildBarbeariaPreviewPayload loads real approved logoVariants, materializes assets & rewrites src/srcset for srcdoc", async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-preview-real-"));
  const dbPath = path.join(tmpWs, "preview.db");
  fs.mkdirSync(path.join(tmpWs, "templates", "barbearia-padrao"), { recursive: true });
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), path.join(tmpWs, "templates", "barbearia-padrao", "styles.css"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"), path.join(tmpWs, "templates", "barbearia-padrao", "script.js"));

  const demoFolder = "demo-preview-real-1";
  const demoDir = path.join(tmpWs, "sites", demoFolder);
  const rawDir = path.join(demoDir, "intel-raw");
  fs.mkdirSync(rawDir, { recursive: true });

  const logoBuf = await makeLogoPng(240);
  const heroBuf = await makeNoisePhoto(1280, 720, 1);
  const corteBuf = await makeNoisePhoto(900, 900, 2);
  const teamBuf = await makeNoisePhoto(800, 1000, 3);
  const prodBuf = await makeNoisePhoto(800, 800, 4);

  fs.writeFileSync(path.join(rawDir, "logo.png"), logoBuf);
  fs.writeFileSync(path.join(rawDir, "hero.jpg"), heroBuf);
  fs.writeFileSync(path.join(rawDir, "corte.jpg"), corteBuf);
  fs.writeFileSync(path.join(rawDir, "team.jpg"), teamBuf);
  fs.writeFileSync(path.join(rawDir, "prod.jpg"), prodBuf);

  fs.writeFileSync(
    path.join(demoDir, "intel-dossier.json"),
    JSON.stringify({
      leadId: "preview-real-1",
      nome: "Barbearia Real Preview",
      photos: [
        { id: "p-logo", category: "logo", origin: "instagram", rawFile: "intel-raw/logo.png", width: 240, height: 240, approved: true },
        { id: "p-hero", category: "ambiente", slot: "hero", origin: "instagram", rawFile: "intel-raw/hero.jpg", width: 1280, height: 720, approved: true, caption: "Ambiente principal" },
        { id: "p-corte", category: "cortes", origin: "instagram", rawFile: "intel-raw/corte.jpg", width: 900, height: 900, approved: true, caption: "Degradê navalhado" },
        { id: "p-team", category: "equipe", origin: "instagram", rawFile: "intel-raw/team.jpg", width: 800, height: 1000, approved: true, caption: "Carlos" },
        { id: "p-prod", category: "produtos", origin: "instagram", rawFile: "intel-raw/prod.jpg", width: 800, height: 800, approved: true, caption: "Pomada Matte" },
      ],
    }, null, 2)
  );

  const db = initDb(dbPath);
  const leadId = "preview-real-1";
  upsertLead(db, {
    id: leadId,
    nome: "Barbearia Real Preview",
    nicho: "Barbearia",
    niche: "barbearia",
    demo_url: `/demos/${demoFolder}/`,
    cidade: "Paulista",
    bairro: "Centro",
    whatsapp: "(81) 99999-1111",
    whatsapp_digits: "5581999991111",
    stage: "qualificado",
  });

  try {
    const lead = db.prepare("SELECT * FROM leads WHERE id = ?").get(leadId);
    const payload = await buildBarbeariaPreviewPayload({ db, workspaceRoot: tmpWs, lead });
    assert.equal(payload.ok, true);
    assert.ok(payload.logoVariants && payload.logoVariants.headerLogo, "Preview must generate/load real logoVariants");
    assert.ok(payload.palette.source.startsWith("logo_"), `Palette must be extracted from logo, got ${payload.palette.source}`);
    assert.ok(payload.html.includes(`<base href="/demos/${demoFolder}/">`), "Preview HTML must inject <base href>");
    assert.ok(payload.html.includes('class="b-brand-logo"'), "Preview HTML must render real logo <img> instead of fallback monogram");
    assert.ok(!payload.html.includes('src="./assets/'), "All src='./assets/' must be rewritten");
    assert.ok(!payload.html.includes('srcset="./assets/'), "All srcset='./assets/' must be rewritten");
    assert.ok(payload.html.includes(`/demos/${demoFolder}/assets/header-logo.png`), "Header logo src must point to /demos/<slug>/assets/");
    assert.ok(payload.html.includes(`/demos/${demoFolder}/assets/enhanced/`), "Enhanced photos must point to /demos/<slug>/assets/enhanced/");
    assert.ok(fs.existsSync(path.join(demoDir, "assets", "header-logo.png")), "header-logo.png must exist on disk");
    assert.ok(fs.existsSync(path.join(demoDir, "assets", "enhanced")), "assets/enhanced/ must be materialized");
  } finally {
    db.close();
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

test("6. AppBarber media extraction, SPA fallback, syncAppBarberAssetsToDossier, 3 visual polishes & /sources/appbarber sync", async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-ab-full-"));
  const dbPath = path.join(tmpWs, "ab.db");
  fs.mkdirSync(path.join(tmpWs, "templates", "barbearia-padrao"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "automation", "config"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "automation", "dashboard"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "sites"), { recursive: true });
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), path.join(tmpWs, "templates", "barbearia-padrao", "styles.css"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"), path.join(tmpWs, "templates", "barbearia-padrao", "script.js"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json"), path.join(tmpWs, "automation", "config", "playbook.json"));
  fs.copyFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), path.join(tmpWs, "automation", "dashboard", "index.html"));

  const logoBuf = await makeLogoPng(240);
  const coverBuf = await makeNoisePhoto(1280, 720, 1);
  const proBuf = await makeNoisePhoto(800, 1000, 2);
  const corteBuf = await makeNoisePhoto(900, 900, 3);

  const blobMap = {
    "https://cdn.appbarber.test/logo.png": logoBuf,
    "https://cdn.appbarber.test/cover.jpg": coverBuf,
    "https://cdn.appbarber.test/pro-lucas.jpg": proBuf,
    "https://cdn.appbarber.test/corte-fade.jpg": corteBuf,
  };

  const abHtml = `<!doctype html><html><head>
    <title>Barbearia Imperial - AppBarber</title>
    <meta property="og:image" content="https://cdn.appbarber.test/logo.png">
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          shop: {
            name: "Barbearia Imperial",
            address: "Av. Central, 500 - Centro, Paulista - PE",
            hoursSummary: "Seg a Sáb: 09h às 20h",
            coverUrl: "https://cdn.appbarber.test/cover.jpg",
            services: [
              { name: "Corte Degradê", category: "cabelo", price: 40, duration: 35 },
              { name: "Barba Navalhada", category: "barba", price: 30, duration: 25 },
              { name: "Corte + Barba Combo", category: "combo", price: 65, duration: 60 },
              { name: "Sobrancelha na Navalha", category: "acabamento", price: 15, duration: 15 },
            ],
            professionals: [
              { name: "Lucas Silva", role: "Barbeiro Master", bio: "Especialista em fade", photoUrl: "https://cdn.appbarber.test/pro-lucas.jpg" },
            ],
            gallery: [
              { url: "https://cdn.appbarber.test/corte-fade.jpg", caption: "Degradê navalhado" },
            ],
          },
        },
      },
    })}</script>
  </head><body></body></html>`;

  const abMockFetch = async (url) => {
    if (url.startsWith("https://sites.appbarber.com.br/")) {
      return { ok: true, status: 200, text: async () => abHtml };
    }
    const b = blobMap[url];
    if (!b) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
  };

  // 1. parseAppBarberPublicHtml media extraction
  const parsed = parseAppBarberPublicHtml(abHtml, "https://sites.appbarber.com.br/barbeariaimperial", { allowPrivateRemoteInTest: true });
  assert.equal(parsed.logoUrl, "https://cdn.appbarber.test/logo.png");
  assert.equal(parsed.coverUrl, "https://cdn.appbarber.test/cover.jpg");
  assert.equal(parsed.galleryPhotos.length, 2);

  // 2. SPA fallback when static HTML has 0 services/professionals
  let spaTriggered = false;
  const spaRes = await collectAppBarberData({
    lead: { nome: "Barbearia SPA" },
    url: "https://sites.appbarber.com.br/barbeariaspa",
    fetchFn: async () => ({ ok: true, status: 200, text: async () => "<html><title>Barbearia SPA</title><body><div id='root'></div></body></html>" }),
    spaCollector: async (targetUrl) => {
      spaTriggered = true;
      return {
        businessName: "Barbearia SPA",
        hoursSummary: "Ter a Sáb 09h às 19h",
        services: [{ id: "ab-svc-1", name: "Corte Social", category: "cabelo", price: 35, duration: 30, bookingUrl: targetUrl, source: "appbarber", status: "collected" }],
        professionals: [],
        galleryPhotos: [],
      };
    },
    allowPrivateRemoteInTest: true,
  });
  assert.equal(spaTriggered, true);
  assert.equal(spaRes.ok, true);
  assert.equal(spaRes.data.services.length, 1);

  // 3. syncAppBarberAssetsToDossier saves ab-<hash12>.jpg & auto-approves
  const syncTestDir = path.join(tmpWs, "sites", "demo-sync-test");
  const syncOut = await syncAppBarberAssetsToDossier({
    lead: { id: "sync-1", nome: "Barbearia Imperial" },
    demoDir: syncTestDir,
    appbarberData: parsed,
    fetchFn: abMockFetch,
    allowPrivateRemoteInTest: true,
  });
  assert.equal(syncOut.ok, true);
  assert.equal(syncOut.downloadedCount, 4);
  assert.ok(syncOut.dossier.photos.every((p) => p.origin === "appbarber" && p.approved === true && p.autoApproved === true && p.rawFile.startsWith("intel-raw/ab-")));

  // 4. Full HTTP integration: /sources/appbarber -> site built with real services, categoryLabels, sequential numbers, right panel without duplicated address
  const db = initDb(dbPath);
  const leadId = "ab-lead-1";
  upsertLead(db, {
    id: leadId,
    nome: "Barbearia Imperial",
    nicho: "Barbearia",
    niche: "barbearia",
    cidade: "Paulista",
    bairro: "Centro",
    endereco: "Av. Central, 500 - Centro, Paulista - PE",
    whatsapp: "(81) 98888-7777",
    whatsapp_digits: "5581988887777",
    instagram: "@barbeariaimperial",
    art_direction: "street-dark",
    motivo_selecao: "Agendamento via https://sites.appbarber.com.br/barbeariaimperial",
    stage: "qualificado",
  });

  const srv = createAutomationServer({
    db,
    provider: { mode: "mock", allowRealSend: false, healthCheck: async () => ({ ok: true, mode: "mock", connected: true }) },
    config: {
      rootDir: tmpWs,
      host: "127.0.0.1",
      port: 0,
      whatsappProvider: "mock",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      dashboardAuthToken: "",
      enableEvolutionWebhook: false,
      pipelineIntervalMs: 600000,
      allowPrivateRemoteInTest: true,
      appbarberFetchFn: abMockFetch,
    },
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();

  try {
    await fetch(`http://127.0.0.1:${port}/api/leads/${leadId}/art-direction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artDirection: "street-dark" }),
    });
    const syncRes = await fetch(`http://127.0.0.1:${port}/api/leads/${leadId}/sources/appbarber`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rebuild: true }),
    }).then((r) => r.json());

    assert.equal(syncRes.ok, true, `sources/appbarber failed: ${JSON.stringify(syncRes)}`);
    assert.equal(syncRes.collection.data.services.length, 4);
    assert.equal(syncRes.buildResult.ok, true);

    const html = fs.readFileSync(path.join(syncRes.buildResult.dir, "index.html"), "utf8");
    // Polish 1: specific categoryLabels preserved
    assert.ok(html.includes("Combo Completo"), "Must preserve Combo Completo categoryLabel");
    assert.ok(html.includes("Barba &amp; Combo"), "Must preserve Barba & Combo categoryLabel");
    assert.ok(html.includes("Agendar no AppBarber ↗"), "Must render AppBarber CTA");
    assert.ok(html.includes("Lucas Silva"), "Must render AppBarber professional");

    // Polish 2: sequential numbering 01, 02, 03...
    const indexNums = [...html.matchAll(/<span class="b-index-num[^"]*">(\d{2})\s*·/g)].map((m) => m[1]);
    assert.ok(indexNums.length >= 5);
    indexNums.forEach((num, idx) => {
      assert.equal(num, String(idx + 1).padStart(2, "0"), `Section ${idx + 1} must have sequential number`);
    });

    // Polish 3: right panel in #localizacao has Atendimento Rápido & Canais without duplicating full address
    const locSection = html.slice(html.indexOf('id="localizacao"'));
    assert.ok(locSection.includes("Atendimento Rápido &amp; Canais"));
    const locEnd = locSection.indexOf("</section>");
    const rightCard = locSection.slice(locSection.indexOf('class="b-location-card'), locEnd > 0 ? locEnd : undefined);
    assert.ok(!rightCard.includes("Av. Central, 500"), "Right card must NOT duplicate full street address");

    // Dashboard sync-appbarber button & exact 119 unique IDs
    const dashHtml = fs.readFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), "utf8");
    assert.ok(dashHtml.includes('data-studio="sync-appbarber"'));
    const spaceIds = [...dashHtml.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(spaceIds.length, 119);
    assert.equal(new Set(spaceIds).size, 119);
  } finally {
    await new Promise((r) => srv.close(r));
    db.close();
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

test("gallery horizontal carousel structure, object-fit cover framing CSS, and JS controls are intact", () => {
  const lead = {
    id: 9921,
    name: "Barbearia Carousel Test",
    cidade: "São Paulo",
    bairro: "Pinheiros",
    telefone: "11999999999",
    rating: 4.9,
    reviews_count: 85,
  };
  const cfg = normalizeBarbeariaConfig({ lead });
  const html = buildBarbeariaDemoHtml(cfg);

  assert.ok(html.includes('class="b-gallery-carousel"'));
  assert.ok(html.includes('id="b-gallery-counter"'));
  assert.ok(html.includes('data-gallery-prev'));
  assert.ok(html.includes('data-gallery-next'));
  assert.ok(html.includes('id="b-gallery-grid"'));

  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.ok(css.includes("scroll-snap-type: x mandatory;"));
  assert.ok(css.includes("flex: 0 0 clamp(200px, 22vw, 250px);"));
  assert.ok(!css.includes(".b-gallery-lookbook .b-gallery-item:first-child"));
  assert.match(css, /\.b-gallery-item img\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*5;[^}]*object-fit:\s*cover;[^}]*object-position:\s*center 20%;/s);
  assert.match(css, /\.b-team-media\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*5;/s);
  assert.match(css, /\.b-team-media img\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*cover;[^}]*object-position:\s*center 15%;/s);
  assert.match(css, /#b-products-grid \.b-product-media\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1;[^}]*max-height:\s*170px;[^}]*border-radius:\s*14px;[^}]*background:\s*#f3f4f6;/s);

  const js = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"), "utf8");
  assert.ok(js.includes("data-gallery-prev"));
  assert.ok(js.includes("data-gallery-next"));
  assert.ok(js.includes("b-gallery-counter"));
  assert.ok(js.includes("galleryGrid.scrollTo({ left: 0"));
});

test("9. Global pipeline hardening: AppBarber service extraction & thumbnail quarantine, legacy dossier sanitization, team name fallback & clean header", async () => {
  // 1. AppBarber HTML with service card ("0 - PRIMEIRO CORTE" + "R$ 19,99" + "30 min")
  const sampleHtml = `
    <html><head><title>Barbearia Alpha - AppBarber</title></head><body>
      <div class="card">
        <img src="https://cdn.example.com/svc-0.jpg" alt="0 - PRIMEIRO CORTE" />
        <strong>0 - PRIMEIRO CORTE</strong>
        <span>30 min</span>
        <span>R$ 19,99</span>
      </div>
      <div class="card">
        <img src="https://cdn.example.com/svc-4.jpg" alt="4 - CORTE + BARBA" />
        <strong>4 - CORTE + BARBA</strong>
        <span>45 min</span>
        <span>R$ 55,00</span>
      </div>
      <img src="https://cdn.example.com/real-fade.jpg" alt="Fade navalhado no cliente" />
    </body></html>
  `;
  const parsed = parseAppBarberPublicHtml(sampleHtml, "https://sites.appbarber.com.br/barbearia-alpha", { allowPrivateRemoteInTest: true });
  assert.equal(parsed.services.length, 2);
  assert.equal(parsed.services[0].name, "Primeiro Corte");
  assert.equal(parsed.services[0].price, 19.99);
  assert.equal(parsed.services[0].duration, 30);
  assert.equal(parsed.services[1].name, "Corte + Barba");
  assert.equal(parsed.services[1].price, 55);
  assert.equal(parsed.services[1].categoryLabel, "Combo Completo");
  assert.equal(parsed.galleryPhotos.length, 1, "Service thumbnails must be quarantined from galleryPhotos");
  assert.equal(parsed.galleryPhotos[0].imageUrl, "https://cdn.example.com/real-fade.jpg");
  assert.equal(isServiceThumbnailCandidate({ alt: "0 - PRIMEIRO CORTE" }), true);
  assert.equal(isServiceThumbnailCandidate({ caption: "Primeiro Corte", knownServiceNames: ["Primeiro Corte"] }), true);

  // 2. Legacy dossier auto-sanitization via syncAppBarberAssetsToDossier & prepareApprovedV3Assets
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-sanitize-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "intel-raw"), { recursive: true });
    const sampleBuf = await makeNoisePhoto(500, 500, 12);
    fs.writeFileSync(path.join(tmpDir, "intel-raw", "legacy-svc.jpg"), sampleBuf);
    fs.writeFileSync(path.join(tmpDir, "intel-raw", "real-cut.jpg"), sampleBuf);
    const legacyDossier = {
      leadId: "legacy-1",
      nome: "Barbearia Alpha",
      photos: [
        { id: "old-svc", category: "cortes", caption: "0 - PRIMEIRO CORTE", rawFile: "intel-raw/legacy-svc.jpg", width: 500, height: 500, approved: true, rejected: false },
        { id: "old-real", category: "cortes", caption: "Corte degradê cliente", rawFile: "intel-raw/real-cut.jpg", width: 500, height: 500, approved: true, rejected: false },
      ],
      commercial: { services: [{ name: "Primeiro Corte" }], plans: [], products: [], promotions: [] },
    };
    fs.writeFileSync(path.join(tmpDir, "intel-dossier.json"), JSON.stringify(legacyDossier, null, 2));

    const syncRes = await syncAppBarberAssetsToDossier({
      lead: { id: "legacy-1", nome: "Barbearia Alpha" },
      demoDir: tmpDir,
      appbarberData: { url: "https://sites.appbarber.com.br/barbearia-alpha", services: parsed.services, professionals: [], galleryPhotos: [] },
      allowPrivateRemoteInTest: true,
    });
    const sanitizedOldSvc = syncRes.dossier.photos.find((p) => p.id === "old-svc");
    const keptReal = syncRes.dossier.photos.find((p) => p.id === "old-real");
    assert.equal(sanitizedOldSvc.approved, false);
    assert.equal(sanitizedOldSvc.rejected, true);
    assert.equal(keptReal.approved, true);

    // Also test prepareApprovedV3Assets directly on an uncleaned legacy dossier
    const dirtyDossier = {
      leadId: "legacy-2",
      photos: [
        { id: "old-svc-2", category: "cortes", caption: "4 - CORTE + BARBA", rawFile: "intel-raw/legacy-svc.jpg", width: 500, height: 500, approved: true, rejected: false },
      ],
      commercial: { services: [] },
    };
    const prepared = await prepareApprovedV3Assets({ dossier: dirtyDossier, demoDir: tmpDir });
    assert.equal(dirtyDossier.photos[0].approved, false);
    assert.equal(dirtyDossier.photos[0].rejected, true);
    assert.equal(prepared.gallery.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. Team name fallback: "Barbeiro Matheus" -> "Matheus", empty/no clue -> "Especialista da Casa"
  const slotTeamCfg = normalizeBarbeariaConfig({
    lead: { id: "team-slot-1", nome: "Barbearia Alpha", cidade: "Recife", bairro: "Centro", telefone: "81999990000" },
    assets: {
      approvedSlots: {
        team: [
          {
            photo: { id: "tp1", caption: "Barbeiro Matheus", rawFile: "intel-raw/ig-abc123.jpg", width: 800, height: 1000 },
            files: { desktopJpg: "team-tp1.jpg", mobileWebp: "team-tp1.webp", desktopWebp: "team-tp1.webp" },
          },
          {
            photo: { id: "tp2", caption: "", rawFile: "intel-raw/ab-1234567890.jpg", width: 800, height: 1000 },
            files: { desktopJpg: "team-tp2.jpg", mobileWebp: "team-tp2.webp", desktopWebp: "team-tp2.webp" },
          },
        ],
      },
    },
  });
  assert.equal(slotTeamCfg.team[0].name, "Matheus");
  assert.equal(slotTeamCfg.team[1].name, "Especialista da Casa");

  const teamCfg = normalizeBarbeariaConfig({
    lead: { id: "team-1", nome: "Barbearia Alpha", cidade: "Recife", bairro: "Centro", telefone: "81999990000" },
    editableContent: {
      team: [
        { id: "t1", name: "", photoSrc: "./assets/enhanced/barbeiro-matheus.jpg", role: "Barbeiro" },
        { id: "t2", name: "", photoSrc: "./assets/enhanced/ab-1234567890.jpg", role: "Barbeiro" },
        { id: "t3", name: "", photoSrc: "assets/team-photo-9e75dc4ede-desktop.jpg", role: "Barbeiro" },
        { id: "t4", name: "", photoSrc: "assets/whatsapp-image-2026-12-14-at-22-10-a1b2c3d4.jpeg", role: "Barbeiro" },
      ],
    },
  });
  assert.equal(teamCfg.team[0].name, "Matheus");
  assert.equal(teamCfg.team[1].name, "Especialista da Casa");
  assert.equal(teamCfg.team[2].name, "Especialista da Casa");
  assert.equal(teamCfg.team[3].name, "Especialista da Casa");
  const teamHtml = buildBarbeariaDemoHtml(teamCfg);
  assert.ok(!teamHtml.includes("Agendar com <"), "Must never render empty 'Agendar com '");
  assert.ok(teamHtml.includes("Agendar com Matheus"));
  assert.ok(teamHtml.includes("Agendar com Especialista da Casa"));

  // 4. Clean header: omit b-brand-short when logoVariants is present
  const logoCfg = normalizeBarbeariaConfig({
    lead: { id: "hdr-1", nome: "Barbearia Alpha", cidade: "Recife", bairro: "Centro", telefone: "81999990000" },
    assets: {
      logoVariants: {
        headerLogo: "header-logo.png",
        favicon32: "favicon-32.png",
        format: "square",
      },
    },
  });
  const logoHtml = buildBarbeariaDemoHtml(logoCfg);
  assert.ok(logoHtml.includes("b-brand-full"));
  assert.ok(!logoHtml.includes("b-brand-short"), "b-brand-short must be omitted when logoVariants is present");
});

test("10. Editorial polish & universal asset upload: SVG icons, Top 10 + vipPlan, /assets/upload + /assets/assign & WCAG --accent-ink", async () => {
  // 1. renderServiceCategoryIcon
  const scissorsSvg = renderServiceCategoryIcon({ name: "Corte Social na Tesoura", category: "cabelo" });
  const razorSvg = renderServiceCategoryIcon({ name: "Barba Completa na Navalha", category: "barba" });
  const comboSvg = renderServiceCategoryIcon({ name: "Combo Corte + Barboterapia", category: "combo" });
  const clipperSvg = renderServiceCategoryIcon({ name: "Degradê Fade Navalhado", category: "cabelo" });
  assert.ok(scissorsSvg.includes('data-icon-type="scissors"') && scissorsSvg.includes('stroke-width="1.6"'));
  assert.ok(razorSvg.includes('data-icon-type="razor"') && razorSvg.includes('fill="none"'));
  assert.ok(comboSvg.includes('data-icon-type="bearded-profile"'));
  assert.ok(clipperSvg.includes('data-icon-type="clipper"'));

  // 2. selectTopAppBarberServices(services, 10) deduplication + limit + vipPlan separation
  const manyServices = [
    { name: "Corte Degradê", price: 35, duration: 30, featured: true },
    { name: "corte degrade", price: 35, duration: 30 }, // duplicate
    { name: "Plano Mensal Ilimitado", price: 129, duration: 30 },
    ...Array.from({ length: 14 }, (_, i) => ({ name: `Serviço Extra ${i + 1}`, price: 25 + i, duration: 30 })),
  ];
  const top = selectTopAppBarberServices(manyServices, 10);
  assert.equal(top.services.length, 10);
  assert.ok(top.vipPlan && top.vipPlan.name === "Plano Mensal Ilimitado");
  assert.ok(!top.services.some((s) => /plano/i.test(s.name)));

  // 3. WCAG --accent-ink for light and dark accents
  const lightPalette = buildAccentPaletteFromHex("#FACC15", "Amarelo Claro", { theme: "dark" });
  const darkPalette = buildAccentPaletteFromHex("#1E3987", "Azul Escuro", { theme: "dark" });
  const hexToRgb = (hex) => {
    const clean = hex.replace("#", "");
    return { r: parseInt(clean.slice(0, 2), 16), g: parseInt(clean.slice(2, 4), 16), b: parseInt(clean.slice(4, 6), 16) };
  };
  assert.ok(contrastRatio(hexToRgb(lightPalette.accent), hexToRgb(lightPalette.onAccent)) >= 4.5);
  assert.ok(contrastRatio(hexToRgb(darkPalette.accent), hexToRgb(darkPalette.onAccent)) >= 4.5);
  const themeCss = buildBrandThemeCss(lightPalette);
  assert.ok(themeCss.includes(`--accent-ink: ${lightPalette.onAccent};`));

  // 4. POST /api/leads/:id/assets/upload (role: product, targetIndex: 0) & POST /api/leads/:id/assets/assign
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-assets-api-"));
  const dbPath = path.join(tmpRoot, "test.db");
  fs.mkdirSync(path.join(tmpRoot, "sites", "demo-barbearia-assets"), { recursive: true });
  fs.mkdirSync(path.join(tmpRoot, "prospects"), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, "prospects", "leads.json"), JSON.stringify({ leads: [] }));

  const db = initDb(dbPath);
  upsertLead(db, {
    id: "barbearia-assets",
    nome: "Barbearia Assets",
    niche: "barbearia",
    cidade: "Recife",
    bairro: "Boa Viagem",
    telefone: "81999990001",
    whatsapp: "5581999990001",
  });

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: tmpRoot,
      port: 0,
      host: "127.0.0.1",
      dashboardAuthToken: "",
      allowRealWhatsAppSend: false,
      autoPublishCloudflare: false,
      enableEvolutionWebhook: false,
      whatsappProvider: "mock",
    },
    provider: { mode: "mock", healthCheck: async () => ({ ok: true, status: "mock" }) },
    playbook: { meta: {}, guardrails: {} },
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    // Image with white border around a dark center to test sharp().trim()
    const borderedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#FFFFFF"/><rect x="60" y="60" width="280" height="280" fill="#1F2937"/></svg>`;
    const borderedPng = await sharp(Buffer.from(borderedSvg)).png().toBuffer();

    const upResp = await fetch(`${baseUrl}/api/leads/barbearia-assets/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role: "product",
        targetIndex: 0,
        files: [{ filename: "pomada.png", dataBase64: borderedPng.toString("base64") }],
      }),
    });
    assert.equal(upResp.status, 200);
    const upData = await upResp.json();
    assert.equal(upData.ok, true);
    assert.equal(upData.role, "product");
    assert.equal(upData.targetIndex, 0);
    assert.ok(upData.photoId);
    assert.ok(upData.editable?.products?.[0]?.imageUrl?.includes(upData.photoId));
    assert.equal(upData.editable?.lockedFields?.products, true);

    const assignResp = await fetch(`${baseUrl}/api/leads/barbearia-assets/assets/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoId: upData.photoId, role: "team", targetIndex: 0 }),
    });
    assert.equal(assignResp.status, 200);
    const assignData = await assignResp.json();
    assert.equal(assignData.ok, true);
    assert.equal(assignData.role, "team");
    assert.ok(assignData.editable?.team?.[0]?.imageUrl?.includes(upData.photoId));
    assert.equal(assignData.editable?.lockedFields?.team, true);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("11. Cumulative unlimited product photos: 3 sequential uploads/assigns stay approved and render together in #produtos", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-cum-prod-"));
  const dbPath = path.join(tmpRoot, "test.db");
  fs.mkdirSync(path.join(tmpRoot, "sites", "demo-barbearia-cumprod"), { recursive: true });
  fs.mkdirSync(path.join(tmpRoot, "prospects"), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, "prospects", "leads.json"), JSON.stringify({ leads: [] }));
  fs.cpSync(path.join(WORKSPACE_ROOT, "templates"), path.join(tmpRoot, "templates"), { recursive: true });

  const db = initDb(dbPath);
  upsertLead(db, {
    id: "barbearia-cumprod",
    nome: "Barbearia Cumulativa",
    niche: "barbearia",
    cidade: "Recife",
    bairro: "Centro",
    telefone: "81999990002",
    whatsapp: "5581999990002",
  });

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: tmpRoot,
      port: 0,
      host: "127.0.0.1",
      dashboardAuthToken: "",
      allowRealWhatsAppSend: false,
      autoPublishCloudflare: false,
      enableEvolutionWebhook: false,
      whatsappProvider: "mock",
    },
    provider: { mode: "mock", healthCheck: async () => ({ ok: true, status: "mock" }) },
    playbook: { meta: {}, guardrails: {} },
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const p1 = await makeNoisePhoto(600, 600, 11);
    const p2 = await makeNoisePhoto(600, 600, 22);
    const p3 = await makeNoisePhoto(600, 600, 33);

    // 1. Upload product #1 without targetIndex
    const r1 = await fetch(`${baseUrl}/api/leads/barbearia-cumprod/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "product", files: [{ filename: "pomada-1.jpg", dataBase64: p1.toString("base64") }] }),
    }).then((r) => r.json());
    assert.equal(r1.ok, true);

    // 2. Upload product #2 without targetIndex
    const r2 = await fetch(`${baseUrl}/api/leads/barbearia-cumprod/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "product", files: [{ filename: "balm-2.jpg", dataBase64: p2.toString("base64") }] }),
    }).then((r) => r.json());
    assert.equal(r2.ok, true);

    // 3. Upload as gallery, then assign to product without targetIndex
    const r3Up = await fetch(`${baseUrl}/api/leads/barbearia-cumprod/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "gallery", files: [{ filename: "oleo-3.jpg", dataBase64: p3.toString("base64") }] }),
    }).then((r) => r.json());
    assert.equal(r3Up.ok, true);
    const r3Assign = await fetch(`${baseUrl}/api/leads/barbearia-cumprod/assets/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoId: r3Up.photoId, role: "product" }),
    }).then((r) => r.json());
    assert.equal(r3Assign.ok, true);

    // All 3 photos in dossier must remain approved === true and rejected === false
    const prodPhotos = (r3Assign.dossier?.photos || []).filter((p) => p.category === "produtos");
    assert.equal(prodPhotos.length, 3);
    assert.ok(prodPhotos.every((p) => p.approved === true && !p.rejected));

    // All 3 must be in editable.products
    assert.equal(r3Assign.editable?.products?.length, 3);
    assert.ok(r3Assign.editable.products.every((pr) => pr.imageUrl && pr.photoSrc));

    // Preview HTML must render all 3 product cards inside #produtos
    const prev = await fetch(`${baseUrl}/api/leads/barbearia-cumprod/site-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    assert.equal(prev.ok, true);
    const prodCardMatches = prev.html.match(/class="b-product-card"/g) || [];
    assert.equal(prodCardMatches.length, 3, `Expected 3 product cards in preview HTML, got ${prodCardMatches.length}`);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("12. Mobile compact polish (<= 767px): .b-service-combo-btn contrast, is-generic-desc & compact CSS rules", () => {
  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.ok(css.includes(".b-service-combo-btn"));
  assert.ok(css.includes("rgba(0, 0, 0, 0.06)"));
  assert.ok(css.includes("rgba(255, 255, 255, 0.09)"));
  assert.ok(css.includes(".b-service-combo-btn.is-selected"));
  assert.ok(css.includes("@media (max-width: 767px)"));
  assert.ok(css.includes(".b-service-combo-btn.is-selected"));
  assert.ok(css.includes("padding: 12px 14px"));
  assert.ok(css.includes("max-height: 230px"));
  assert.ok(css.includes("repeat(3, minmax(0, 1fr))"));
  assert.ok(css.includes("padding-block: 36px"));

  const cfg = normalizeBarbeariaConfig({
    lead: { id: "mob-1", nome: "Barbearia Mobile", cidade: "Recife", bairro: "Centro", telefone: "81999990003" },
    services: [
      { name: "Corte Social", price: 35, duration: 30, category: "cabelo" },
      { name: "Corte Custom", price: 45, duration: 40, category: "cabelo", description: "Inclui lavagem e finalização." },
    ],
  });
  const html = buildBarbeariaDemoHtml(cfg);
  assert.ok(!html.includes("Atendimento personalizado na unidade."));
  assert.ok(html.includes('class="b-service-desc">Inclui lavagem e finalização.'));
  assert.ok(html.includes("b-service-combo-btn"));
});

test("13. Asset deletion (individual & pruneUnapproved), 4-direction full parity, circular products + Detalhes & editable persistence", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-bloco4-"));
  const dbPath = path.join(tmpRoot, "test.db");
  const demoDir = path.join(tmpRoot, "sites", "demo-barbearia-parity");
  fs.mkdirSync(demoDir, { recursive: true });
  fs.mkdirSync(path.join(tmpRoot, "prospects"), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, "prospects", "leads.json"), JSON.stringify({ leads: [] }));
  fs.cpSync(path.join(WORKSPACE_ROOT, "templates"), path.join(tmpRoot, "templates"), { recursive: true });

  const db = initDb(dbPath);
  upsertLead(db, {
    id: "barbearia-parity",
    nome: "Barbearia Parity",
    niche: "barbearia",
    cidade: "Recife",
    bairro: "Centro",
    telefone: "81999990009",
    whatsapp: "5581999990009",
  });

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: tmpRoot,
      port: 0,
      host: "127.0.0.1",
      dashboardAuthToken: "",
      allowRealWhatsAppSend: false,
      autoPublishCloudflare: false,
      enableEvolutionWebhook: false,
      whatsappProvider: "mock",
    },
    provider: { mode: "mock", healthCheck: async () => ({ ok: true, status: "mock" }) },
    playbook: { meta: {}, guardrails: {} },
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const imgActive = await makeNoisePhoto(600, 600, 1);
    const imgTrash1 = await makeNoisePhoto(600, 600, 2);
    const imgTrash2 = await makeNoisePhoto(600, 600, 3);

    const rActive = await fetch(`${baseUrl}/api/leads/barbearia-parity/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "product", files: [{ filename: "ativo.jpg", dataBase64: imgActive.toString("base64") }] }),
    }).then((r) => r.json());
    assert.equal(rActive.ok, true);

    // Upload 2 photos via /intel/upload (unapproved by default)
    const rUnapproved = await fetch(`${baseUrl}/api/leads/barbearia-parity/intel/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "cortes",
        files: [
          { filename: "lixo1.jpg", dataBase64: imgTrash1.toString("base64") },
          { filename: "lixo2.jpg", dataBase64: imgTrash2.toString("base64") },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(rUnapproved.ok, true);
    const [trash1, trash2] = rUnapproved.imported;
    const sitesEntries = fs.readdirSync(path.join(tmpRoot, "sites")).map((d) => path.join(tmpRoot, "sites", d));
    const resolvedDemoDir = sitesEntries.find((d) => fs.existsSync(path.join(d, "intel-dossier.json"))) || demoDir;
    const intelRes = await fetch(`${baseUrl}/api/leads/barbearia-parity/intel`).then((r) => r.json());
    const raw1 = intelRes.dossier.photos.find((p) => p.id === trash1.id)?.rawFile;
    const raw2 = intelRes.dossier.photos.find((p) => p.id === trash2.id)?.rawFile;
    assert.ok(raw1 && fs.existsSync(path.join(resolvedDemoDir, raw1)));
    assert.ok(raw2 && fs.existsSync(path.join(resolvedDemoDir, raw2)));

    // 1. Delete individual unapproved photo -> file removed from disk, active photo preserved
    const delOne = await fetch(`${baseUrl}/api/leads/barbearia-parity/assets/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetIds: [trash1.id] }),
    }).then((r) => r.json());
    assert.equal(delOne.ok, true);
    assert.equal(delOne.deletedCount, 1);
    assert.ok(!fs.existsSync(path.join(resolvedDemoDir, raw1)));
    assert.ok(fs.existsSync(path.join(resolvedDemoDir, raw2)));

    // 2. Prune remaining unapproved -> trash2 removed, active product preserved
    const delBatch = await fetch(`${baseUrl}/api/leads/barbearia-parity/assets/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pruneUnapproved: true }),
    }).then((r) => r.json());
    assert.equal(delBatch.ok, true);
    assert.equal(delBatch.deletedCount, 1);
    assert.ok(!fs.existsSync(path.join(resolvedDemoDir, raw2)));
    assert.equal(delBatch.dossier.photos.length, 1);
    assert.equal(delBatch.dossier.photos[0].id, rActive.photoId);

    // 3. Persist product name/description & gallery title/tag in lead_site_content
    const putRes = await fetch(`${baseUrl}/api/leads/barbearia-parity/site-editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          products: [
            { id: "prod-1", name: "Pomada Matte Pro", category: "Finalização", description: "Fixação seca e natural o dia todo.", photoSrc: "./assets/enhanced/prod1.jpg" },
          ],
          gallery: [
            { id: "gal-1", title: "Fade Navalhado", caption: "Fade Navalhado", category: "navalhado", order: 0 },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(putRes.ok, true);
    assert.equal(putRes.editable.products[0].name, "Pomada Matte Pro");
    assert.equal(putRes.editable.products[0].description, "Fixação seca e natural o dia todo.");
    assert.equal(putRes.editable.gallery[0].category, "navalhado");

    // 4. Verify full parity across all 4 directions
    const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
    assert.ok(css.includes("border-radius: 14px"));
    for (const dir of ["heritage", "street-dark", "grooming-minimal", "industrial-craft"]) {
      const prev = await fetch(`${baseUrl}/api/leads/barbearia-parity/site-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artDirection: dir }),
      }).then((r) => r.json());
      assert.equal(prev.ok, true);
      assert.ok(prev.html.includes(`data-art-direction="${dir}"`));
      assert.ok(prev.html.includes("b-hero-hospitality"));
      assert.ok(prev.html.includes("b-services-editorial-layout"));
      assert.ok(prev.html.includes("b-gallery-carousel"));
      assert.ok(prev.html.includes("b-products-carousel"));
      assert.ok(prev.html.includes("data-product-details-toggle"));
      assert.ok(prev.html.includes("Pomada Matte Pro"));
      assert.ok(prev.html.includes("Fixação seca e natural o dia todo."));
      assert.ok(prev.html.includes("b-closing-banner"));
    }
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});


test("14. Final Productivity Pack: permanent product removal, Sharp /assets/enhance, heroObjectPosition, Hero review, Waze/Uber & Quick Price Table across 4 themes", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-final-pack-"));
  const tplSrc = path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao");
  const tplDst = path.join(tmpRoot, "templates", "barbearia-padrao");
  fs.mkdirSync(tplDst, { recursive: true });
  fs.copyFileSync(path.join(tplSrc, "styles.css"), path.join(tplDst, "styles.css"));
  fs.copyFileSync(path.join(tplSrc, "script.js"), path.join(tplDst, "script.js"));

  fs.mkdirSync(path.join(tmpRoot, "prospects"), { recursive: true });
  fs.writeFileSync(path.join(tmpRoot, "prospects", "leads.json"), JSON.stringify({ leads: [] }));

  const dbPath = path.join(tmpRoot, "test.db");
  const db = initDb(dbPath);
  upsertLead(db, {
    id: "barbearia-pack",
    niche: "barbearia",
    nome: "Barbearia Pack Final",
    cidade: "Paulista",
    bairro: "Janga",
    endereco: "Av. Cláudio José Gueiros Leite, 1000 - Janga, Paulista - PE",
    telefone: "81988887777",
    whatsapp: "5581988887777",
    rating: 4.9,
    reviews_count: 148,
    reviews_text: "Atendimento impecável, degradê perfeito e ambiente muito limpo!",
    stage: "qualificado",
    proposal_status: "pendente_aprovacao",
  });

  const config = {
    rootDir: tmpRoot,
    host: "127.0.0.1",
    port: 0,
    allowRealWhatsappSend: false,
    autoPublishCloudflare: false,
    whatsappProvider: "mock",
    enableEvolutionWebhook: false,
    dashboardAuthToken: "",
  };
  const srv = createAutomationServer({ db, config, playbook: {} });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const addr = srv.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Small 400x300 JPEG to test Sharp Auto-Enhance upscale (<900px -> ~1000px) & product upload
    const smallBuf = await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 70, g: 55, b: 40 } },
    }).jpeg({ quality: 85 }).toBuffer();

    const upProd = await fetch(`${baseUrl}/api/leads/barbearia-pack/assets/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role: "product",
        files: [{ filename: "pomada-pack.jpg", dataBase64: smallBuf.toString("base64") }],
      }),
    }).then((r) => r.json());
    assert.equal(upProd.ok, true);
    assert.ok(upProd.photoId);

    // 1. Sharp Auto-Enhance endpoint
    const enhRes = await fetch(`${baseUrl}/api/leads/barbearia-pack/assets/enhance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoId: upProd.photoId }),
    }).then((r) => r.json());
    assert.equal(enhRes.ok, true);
    assert.equal(enhRes.width, 1000, "Sharp Auto-Enhance should upscale <900px width to 1000px");
    assert.ok(enhRes.enhancedFile.includes(`enhanced-${upProd.photoId}.webp`));
    const enhFolder = enhRes.enhancedUrl.split("/")[2];
    assert.ok(fs.existsSync(path.join(tmpRoot, "sites", enhFolder, enhRes.enhancedFile)));

    // 2. Permanent product removal via POST /api/leads/:id/products/remove
    const remRes = await fetch(`${baseUrl}/api/leads/barbearia-pack/products/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoId: upProd.photoId, index: 0 }),
    }).then((r) => r.json());
    assert.equal(remRes.ok, true);
    assert.equal(remRes.editable.products.length, 0);
    assert.ok(remRes.editable.hiddenAssets.includes(upProd.photoId));

    // Regenerate site with buildBarbeariaDemoForLead and verify removed product NEVER reappears
    const built = await buildBarbeariaDemoForLead({
      db,
      workspaceRoot: tmpRoot,
      lead: {
        id: "barbearia-pack",
        niche: "barbearia",
        nome: "Barbearia Pack Final",
        cidade: "Paulista",
        bairro: "Janga",
        endereco: "Av. Cláudio José Gueiros Leite, 1000 - Janga, Paulista - PE",
        telefone: "81988887777",
        rating: 4.9,
        reviews_count: 148,
        reviews_text: "Atendimento impecável, degradê perfeito e ambiente muito limpo!",
      },
      playbook: {},
    });
    assert.equal(built.ok, true);
    const builtHtml = fs.readFileSync(path.join(built.outputDir || path.join(tmpRoot, "sites", enhFolder), "index.html"), "utf8");
    assert.ok(!builtHtml.includes("b-product-card"), "Removed product must not reappear after buildBarbeariaDemoForLead");

    // 3. Save heroObjectPosition: "top" and verify all 4 art directions render Hero review, Waze/Uber, heroObjectPosition, and Quick Price Modal
    const putPos = await fetch(`${baseUrl}/api/leads/barbearia-pack/site-editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          identity: {
            brandName: "Barbearia Pack Final",
            heroObjectPosition: "top",
          },
          reviews: [
            { id: "r1", author: "Carlos Silva", text: "Melhor degradê da região, atendimento nota 10!", rating: 5, source: "Google" },
          ],
          services: [
            { id: "s1", name: "Corte Degradê", price: 35, duration: 30, category: "cabelo" },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(putPos.ok, true);
    assert.equal(putPos.editable.identity.heroObjectPosition, "top");

    for (const dir of ["heritage", "street-dark", "grooming-minimal", "industrial-craft"]) {
      const prev = await fetch(`${baseUrl}/api/leads/barbearia-pack/site-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artDirection: dir }),
      }).then((r) => r.json());
      assert.equal(prev.ok, true);
      assert.ok(prev.html.includes(`data-art-direction="${dir}"`));
      assert.ok(prev.html.includes("--b-hero-object-position: top;"), `${dir} must apply heroObjectPosition`);
      assert.ok(!prev.html.includes('class="b-hero-review-micro"'), `${dir} must NOT render review micro-card inside Hero`);
      assert.ok(prev.html.includes('id="avaliacoes"'), `${dir} must render #avaliacoes section at bottom`);
      assert.ok(prev.html.includes("Melhor degradê da região"), `${dir} must render real review text in #avaliacoes`);
      assert.ok(prev.html.indexOf('id="agendamento"') < prev.html.indexOf('id="avaliacoes"') && prev.html.indexOf('id="avaliacoes"') < prev.html.indexOf('id="localizacao"'), `${dir} #avaliacoes must sit between #agendamento and #localizacao`);
      assert.ok(!prev.html.includes('class="b-booking-chips"'), `${dir} must NOT duplicate service chips inside #agendamento`);
      assert.ok(prev.html.includes('id="b-booking-summary-card"'), `${dir} must render Central de Fechamento summary card`);
      assert.ok(prev.html.includes('id="b-booking-selected-list"'), `${dir} must render selected services list`);
      assert.ok(prev.html.includes('id="b-booking-total-price"'), `${dir} must render tabular total price`);
      assert.ok(prev.html.includes('id="b-booking-primary-cta"'), `${dir} must render primary CTA in #agendamento`);
      assert.ok(prev.html.includes("https://waze.com/ul?q="), `${dir} must render Waze route link`);
      assert.ok(prev.html.includes("https://m.uber.com/ul/"), `${dir} must render Uber route link`);
      assert.ok(prev.html.includes('id="b-open-price-table"'), `${dir} must render Quick Price Table button`);
      assert.ok(prev.html.includes('id="b-price-table-modal"') && prev.html.includes('role="dialog"') && prev.html.includes('aria-modal="true"'), `${dir} must render accessible Quick Price Table modal`);
    }

    // Verify AppBarber primary CTA + WhatsApp secondary CTA when appbarberUrl is configured
    const putAb = await fetch(`${baseUrl}/api/leads/barbearia-pack/site-editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          booking: { appbarberUrl: "https://sites.appbarber.com.br/pack-final" },
        },
      }),
    }).then((r) => r.json());
    assert.equal(putAb.ok, true);
    const prevAb = await fetch(`${baseUrl}/api/leads/barbearia-pack/site-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artDirection: "street-dark" }),
    }).then((r) => r.json());
    assert.equal(prevAb.ok, true);
    assert.ok(prevAb.html.includes('id="b-booking-primary-cta"') && prevAb.html.includes('data-appbarber-cta'), "Primary CTA should point to AppBarber when configured");
    assert.ok(prevAb.html.includes('id="b-main-wa-cta"') && prevAb.html.includes("Confirmar pelo WhatsApp"), "Secondary WhatsApp CTA should be rendered alongside AppBarber");
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("15. Framing cover, hidden Selecionado badge, no generic desc, modal duration & connected AppBarber booking across all 4 art directions", () => {
  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.match(css, /\.b-selected-badge\s*\{[^}]*display:\s*none;/s);
  assert.match(css, /\.b-service-card\.is-selected\s+\.b-selected-badge[^}]*\{[^}]*display:\s*inline-flex;/s);

  const directions = ["heritage", "street-dark", "grooming-minimal", "industrial-craft"];
  for (const dir of directions) {
    const cfg = normalizeBarbeariaConfig({
      lead: {
        id: `dir-${dir}`,
        nome: `Barbearia ${dir}`,
        cidade: "Recife",
        bairro: "Boa Viagem",
        telefone: "81999991111",
        art_direction: dir,
        appbarber_url: "https://sites.appbarber.com.br/exemplo-dir",
      },
      services: [
        { name: "Corte Degradê", price: 40, duration: 35, confirmedDuration: true, category: "cabelo" },
        { name: "Barba Completa", price: 30, category: "barba", description: "Toalha quente e óleo essencial." },
      ],
    });
    const html = buildBarbeariaDemoHtml(cfg);
    assert.ok(!html.includes('id="avaliacoes"'), `${dir} must omit #avaliacoes when no real reviews exist`);
    assert.ok(!html.includes("Atendimento personalizado na unidade."), `${dir} must not render generic description`);
    assert.ok(html.includes('<span class="b-selected-badge" hidden aria-hidden="true">Selecionado ✓</span>'), `${dir} must hide Selecionado badge by default`);
    assert.ok(html.includes("35 min") && html.includes("30 min"), `${dir} modal must render real/coherent durations`);
    assert.ok(!html.includes("<td>—</td>"), `${dir} modal must not render dash placeholder duration`);
    assert.ok(html.includes('id="b-booking-selected-list"') && html.includes('data-appbarber-cta'), `${dir} must wire #agendamento to AppBarber`);
  }
});

test("16. Global Clean Hero (no duplicate logo/reviews) + Google #avaliacoes at bottom (between #agendamento and #localizacao) across all 4 art directions", () => {
  const directions = ["heritage", "street-dark", "grooming-minimal", "industrial-craft"];
  for (const dir of directions) {
    const cfgWithReviews = normalizeBarbeariaConfig({
      lead: {
        id: `hero-rev-${dir}`,
        nome: `Barbearia ${dir}`,
        cidade: "Recife",
        bairro: "Casa Forte",
        telefone: "81999992222",
        art_direction: dir,
        rating: 5.0,
        reviews_count: 142,
        reviews_text: "João: Melhor degradê da zona norte! · Pedro: Atendimento pontual e ambiente limpo.",
      },
    });
    const htmlWith = buildBarbeariaDemoHtml(cfgWithReviews);
    const heroMatch = htmlWith.match(/<section class="b-hero[\s\S]*?<\/section>/);
    assert.ok(heroMatch, `${dir} must render <section class="b-hero">`);
    const heroHtml = heroMatch[0];
    assert.ok(!heroHtml.includes("b-hero-brand-card"), `${dir} Hero must not contain duplicate logo/brand card`);
    assert.ok(!heroHtml.includes("b-hero-rating-pill"), `${dir} Hero must not contain Google rating pill`);
    assert.ok(!heroHtml.includes("b-hero-proof-strip"), `${dir} Hero must not contain proof strip`);
    assert.ok(!heroHtml.includes("b-hero-review-micro"), `${dir} Hero must not contain review micro-card`);
    assert.ok(heroHtml.includes("b-hero-eyebrow") && heroHtml.includes("b-hero-title") && heroHtml.includes("b-hero-lead") && heroHtml.includes("b-hero-actions") && heroHtml.includes("b-hero-hospitality"), `${dir} Hero must contain eyebrow, H1, subtitle, actions and 3 hospitality seals`);

    const idxAg = htmlWith.indexOf('id="agendamento"');
    const idxAv = htmlWith.indexOf('id="avaliacoes"');
    const idxLoc = htmlWith.indexOf('id="localizacao"');
    assert.ok(idxAg > 0 && idxAv > idxAg && idxLoc > idxAv, `${dir} must place #avaliacoes after #agendamento and before #localizacao`);
    assert.ok(htmlWith.includes("5 ★") || htmlWith.includes("5.0 ★"), `${dir} #avaliacoes must show Google rating`);
    assert.ok(htmlWith.includes("142 avaliações no Google"), `${dir} #avaliacoes must show Google review count`);

    const cfgNoReviews = normalizeBarbeariaConfig({
      lead: {
        id: `hero-norev-${dir}`,
        nome: `Barbearia Sem Aval ${dir}`,
        cidade: "Recife",
        bairro: "Centro",
        telefone: "81999993333",
        art_direction: dir,
      },
    });
    const htmlWithout = buildBarbeariaDemoHtml(cfgNoReviews);
    assert.ok(!htmlWithout.includes('id="avaliacoes"'), `${dir} must omit #avaliacoes when lead has no real reviews`);
  }
});

test("17. Products 1:1 square cards, smart titles, hidden scrollbars, clean subtitles, compact team <=280px, service filters, WhatsApp float & footer IG", () => {
  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.match(css, /#b-products-grid\.b-products-grid\s*\{[^}]*scrollbar-width:\s*none;/s);
  assert.match(css, /\.b-gallery-grid\s*\{[^}]*scrollbar-width:\s*none;/s);
  assert.match(css, /#b-products-grid \.b-product-media img\s*\{[^}]*object-fit:\s*cover;/s);
  assert.match(css, /\.b-team-grid:not\(\.b-team-solo\) \.b-team-card\s*\{[^}]*max-width:\s*280px;/s);
  assert.ok(css.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"));

  const cfg = normalizeBarbeariaConfig({
    lead: {
      id: "surgical-1",
      nome: "Barbearia Surgical",
      cidade: "Recife",
      bairro: "Graças",
      whatsapp: "81987654321",
      whatsapp_digits: "5581987654321",
      telefone: "81987654321",
      instagram: "@barbeariasurgical",
      art_direction: "heritage",
    },
    services: [
      { name: "Corte Degradê", price: 40, category: "cabelo" },
      { name: "Barba Completa", price: 30, category: "barba" },
      { name: "Combo Corte + Barba", price: 65, category: "combo" },
    ],
  });
  cfg.products = [
    { name: "", photoSrc: "./assets/pasta-black.jpg" },
    { name: "ab-1234abcd", photoSrc: "./assets/oleo-barba.jpg" },
    { name: "", photoSrc: "./assets/foto-aleatoria.jpg" },
  ];
  // Re-run via siteContent products to exercise resolveProductDisplayName
  const cfg2 = normalizeBarbeariaConfig({
    lead: {
      id: "surgical-2",
      nome: "Barbearia Surgical",
      cidade: "Recife",
      bairro: "Graças",
      whatsapp: "81987654321",
      whatsapp_digits: "5581987654321",
      telefone: "81987654321",
      instagram: "@barbeariasurgical",
      art_direction: "street-dark",
    },
    editableContent: {
      products: [
        { name: "", photoSrc: "./assets/pasta-black.jpg" },
        { name: "ab-1234abcd", photoSrc: "./assets/oleo-barba.jpg" },
        { name: "", photoSrc: "./assets/foto-aleatoria.jpg" },
      ],
    },
    services: [
      { name: "Corte Degradê", price: 40, category: "cabelo" },
      { name: "Barba Completa", price: 30, category: "barba" },
      { name: "Combo Corte + Barba", price: 65, category: "combo" },
    ],
  });
  cfg2.team = [
    { name: "Lucas", role: "Barbeiro", photoSrc: "./assets/lucas.jpg" },
    { name: "Mateus", role: "Barbeiro", photoSrc: "./assets/mateus.jpg" },
  ];
  cfg2.gallery = [
    { src: "./assets/g1.jpg", alt: "Degradê", category: "fade", categoryLabel: "Degradê / Fade", isIllustrative: false },
  ];

  const html = buildBarbeariaDemoHtml(cfg2);
  assert.ok(!html.includes("Registro real"), "Must not include 'Registro real'");
  assert.ok(!html.includes("Corte real"), "Must not include 'Corte real'");
  assert.ok(!html.includes("Time real"), "Must not include 'Time real'");
  assert.ok(!html.includes("Itens reais"), "Must not include 'Itens reais'");
  assert.ok(html.includes("Trabalhos assinados pela nossa equipe."));
  assert.ok(html.includes("Especialistas prontos para cuidar do seu visual."));
  assert.ok(html.includes("Linha selecionada para manter o resultado em casa."));
  assert.ok(html.includes("Pasta Modeladora Black"));
  assert.ok(html.includes("Óleo para Barba"));
  assert.ok(html.includes("Item da Linha"));
  assert.ok(html.includes('data-service-filter="combo"'));
  assert.ok(html.includes('id="b-wa-float"'));
  assert.ok(html.includes('class="b-footer-ig"') && html.includes("https://instagram.com/barbeariasurgical"));
  assert.ok(html.includes("Agendar com Lucas ↗"));
});

test("18. Products popover overlay, align-items start, .b-product-title clamp, word-boundary trim & #experiencia 2x2 differentials across 4 art directions", () => {
  const css = fs.readFileSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  assert.match(css, /#b-products-grid\.b-products-grid\s*\{[^}]*align-items:\s*start;/s);
  assert.match(css, /\.b-product-title\s*\{[^}]*min-height:\s*2\.6em;/s);
  assert.match(css, /\.b-product-details-panel\s*\{[^}]*position:\s*absolute;\s*inset:\s*0;/s);
  assert.match(css, /\.b-exp-differentials\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[^}]*align-items:\s*stretch;/s);
  assert.match(css, /\.b-exp-diff-item \.b-exp-diff-icon\s*\{[^}]*display:\s*flex;\s*align-items:\s*center;\s*justify-content:\s*center;[^}]*width:\s*38px;\s*height:\s*38px;/s);

  const longDesc = "Pomada modeladora efeito matte com fixação forte para manter o visual alinhado durante todo o dia sem ressecar os fios ou deixar resíduos brancos na raiz do cabelo.";
  const directions = ["heritage", "street-dark", "grooming-minimal", "industrial-craft"];
  for (const dir of directions) {
    const cfg = normalizeBarbeariaConfig({
      lead: {
        id: `exp-prod-${dir}`,
        nome: `Barbearia ${dir}`,
        cidade: "Recife",
        bairro: "Espinheiro",
        whatsapp: "81987654321",
        whatsapp_digits: "5581987654321",
        art_direction: dir,
      },
      editableContent: {
        products: [
          { name: "Pomada Matte", description: longDesc, photoSrc: "./assets/p1.jpg" },
        ],
      },
    });
    cfg.team = [
      { name: "Lucas", role: "Barbeiro", photoSrc: "./assets/t1.jpg" },
      { name: "Mateus", role: "Barbeiro", photoSrc: "./assets/t2.jpg" },
    ];
    cfg.images.experience = "./assets/e1.jpg";
    cfg.images.experiencePhotos = [
      { src: "./assets/e1.jpg", alt: "Salão principal", width: 1200, height: 900 },
      { src: "./assets/e2.jpg", alt: "Bancadas", width: 800, height: 600 },
    ];

    const html = buildBarbeariaDemoHtml(cfg);
    assert.ok(html.includes('class="b-product-title"'), `${dir} must render .b-product-title`);
    assert.ok(html.includes('data-product-details-close'), `${dir} must render close button inside popover`);
    assert.ok(html.includes("Reservar na Recepção ↗"), `${dir} must render Reservar na Recepção inside popover`);
    assert.ok(!html.includes("2 profissionais"), `${dir} must NOT render redundant 'N profissionais' card`);
    assert.ok(html.includes('class="b-exp-mosaic"'), `${dir} must render mosaic when >= 2 structure photos`);
    assert.ok(html.includes("Ambiente Climatizado") && html.includes("Bancadas Completas") && html.includes("Wi-Fi &amp; TV na Unidade") && html.includes("Hora Marcada"), `${dir} must render 2x2 differentials`);
    assert.ok(html.includes("Agendar Horário →"), `${dir} must render Agendar Horário CTA in #experiencia`);
  }
});

test("19. Studio Bloco D Ambiente/Estrutura: dashboard UI, 0 duplicate IDs, assign/reorder/remove & .b-exp-mosaic rendering", async () => {
  const dashHtml = fs.readFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), "utf8");
  assert.ok(dashHtml.includes('data-studio="block-d-structure"'));
  assert.ok(dashHtml.includes('data-studio="structure-grid"'));
  assert.ok(dashHtml.includes('data-studio="structure-count-label"'));
  assert.ok(dashHtml.includes('data-studio="block-e-dossier"'));
  assert.ok(dashHtml.includes("+ Ambiente"));
  assert.ok(dashHtml.includes("✕ Remover da Estrutura"));

  const ids = Array.from(dashHtml.matchAll(/\sid="([^"]+)"/g)).map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size, "Dashboard must have 0 duplicate HTML IDs");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-str-"));
  const dbPath = path.join(tmpRoot, "test.db");
  const sitesDir = path.join(tmpRoot, "sites");
  fs.mkdirSync(sitesDir, { recursive: true });
  fs.cpSync(path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao"), path.join(tmpRoot, "templates", "barbearia-padrao"), { recursive: true });
  const db = initDb(dbPath);
  upsertLead(db, {
    id: "str-lead",
    nome: "Barbearia Estrutura",
    cidade: "Recife",
    bairro: "Boa Viagem",
    telefone: "81987654321",
    whatsapp: "81987654321",
    whatsapp_digits: "5581987654321",
    niche: "barbearia",
    art_direction: "heritage",
  });

  const demoDir = path.join(sitesDir, "demo-str-lead");
  const rawDir = path.join(demoDir, "intel-raw");
  fs.mkdirSync(rawDir, { recursive: true });
  const heroBuf = await makeNoisePhoto(1200, 800, 33);
  const p1Buf = await makeNoisePhoto(1200, 900, 11);
  const p2Buf = await makeNoisePhoto(1200, 900, 22);
  fs.writeFileSync(path.join(rawDir, "hero1.jpg"), heroBuf);
  fs.writeFileSync(path.join(rawDir, "amb1.jpg"), p1Buf);
  fs.writeFileSync(path.join(rawDir, "amb2.jpg"), p2Buf);
  fs.writeFileSync(path.join(demoDir, "intel-dossier.json"), JSON.stringify({
    leadId: "str-lead",
    photos: [
      { id: "hero-1", category: "ambiente", slot: "hero", approved: true, rejected: false, rawFile: "intel-raw/hero1.jpg", width: 1200, height: 800, origin: "manual_import" },
      { id: "amb-1", category: "outros", approved: false, rejected: false, rawFile: "intel-raw/amb1.jpg", width: 1200, height: 900, origin: "manual_import" },
      { id: "amb-2", category: "outros", approved: false, rejected: false, rawFile: "intel-raw/amb2.jpg", width: 1200, height: 900, origin: "manual_import" },
    ],
  }), "utf8");

  const srv = createAutomationServer({
    db,
    config: { rootDir: tmpRoot, host: "127.0.0.1", port: 0, whatsappProvider: "mock", allowRealSend: false, allowRealWhatsappSend: false, autoPublishCloudflare: false, enableEvolutionWebhook: false, dashboardAuthToken: "" },
    playbook: {},
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 1. Assign both photos as Ambiente/Estrutura (+ Ambiente)
    const rev1 = await fetch(`${baseUrl}/api/leads/str-lead/intel/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        photoUpdates: [
          { id: "amb-1", approved: true, rejected: false, category: "ambiente", slot: "experience" },
          { id: "amb-2", approved: true, rejected: false, category: "ambiente", slot: "experience" },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(rev1.ok, true);

    // 2. Reorder via /site-editor (amb-2 first as #1 Principal, amb-1 second)
    const put1 = await fetch(`${baseUrl}/api/leads/str-lead/site-editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          structure: [
            { id: "amb-2", src: "intel-raw/amb2.jpg", caption: "Salão VIP", order: 0 },
            { id: "amb-1", src: "intel-raw/amb1.jpg", caption: "Recepção", order: 1 },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(put1.ok, true);

    // 3. Preview must render .b-exp-mosaic with amb-2 first
    const prev1 = await fetch(`${baseUrl}/api/leads/str-lead/site-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artDirection: "heritage" }),
    }).then((r) => r.json());
    assert.equal(prev1.ok, true);
    assert.ok(prev1.html.includes('class="b-exp-mosaic"'), "Preview must render .b-exp-mosaic with 2 structure photos");
    const expSlice = prev1.html.slice(prev1.html.indexOf('id="experiencia"'), prev1.html.indexOf('id="agendamento"'));
    assert.ok(expSlice.indexOf("amb-2") >= 0 && expSlice.indexOf("amb-1") >= 0 && expSlice.indexOf("amb-2") < expSlice.indexOf("amb-1"), "Reordered #1 Principal (amb-2) must appear before amb-1 in #experiencia");

    // 4. Remove amb-1 from Estrutura (approved = false) -> mosaic collapses to single clean photo
    const rev2 = await fetch(`${baseUrl}/api/leads/str-lead/intel/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoUpdates: [{ id: "amb-1", approved: false, slot: "" }] }),
    }).then((r) => r.json());
    assert.equal(rev2.ok, true);
    const prev2 = await fetch(`${baseUrl}/api/leads/str-lead/site-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artDirection: "heritage" }),
    }).then((r) => r.json());
    assert.equal(prev2.ok, true);
    assert.ok(!prev2.html.includes('class="b-exp-mosaic"'), "Single structure photo must render clean figure instead of mosaic");
    assert.ok(prev2.html.includes("amb-2"), "Remaining structure photo amb-2 must still render");
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

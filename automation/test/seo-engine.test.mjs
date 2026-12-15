import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { getLeadSiteContent, initDb, saveLeadSiteContent, upsertLead } from "../src/db.mjs";
import { buildDemoForLead, stagePublicDemoFiles } from "../src/demo-builder.mjs";
import { mergeWithLockedFields } from "../src/editorial-v3.mjs";
import { verifyCustomDomainOwnership } from "../src/seo/domain-verifier.mjs";
import { buildSeoBundle } from "../src/seo/seo-engine.mjs";
import { createAutomationServer } from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");

function makeTmpWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "seo-engine-test-"));
  fs.mkdirSync(path.join(root, "sites"), { recursive: true });
  fs.mkdirSync(path.join(root, "prospects"), { recursive: true });
  fs.mkdirSync(path.join(root, "automation", "data"), { recursive: true });
  fs.mkdirSync(path.join(root, "automation", "config"), { recursive: true });

  fs.cpSync(path.join(WORKSPACE_ROOT, "templates"), path.join(root, "templates"), { recursive: true });
  fs.cpSync(path.join(WORKSPACE_ROOT, "automation", "assets"), path.join(root, "automation", "assets"), { recursive: true });
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json"),
    path.join(root, "automation", "config", "playbook.json")
  );
  fs.writeFileSync(
    path.join(root, "prospects", "leads.json"),
    JSON.stringify({ projeto: "site-denny-test", regioes_permitidas: ["Abreu e Lima"], leads: [] }, null, 2),
    "utf8"
  );
  return root;
}

test("SEO Engine: 3 nichos, trava noindex, liberação oficial, zero dados inventados e preservação de lockedFields", async () => {
  const tmpRoot = makeTmpWorkspace();
  const dbPath = path.join(tmpRoot, "automation", "data", "test.db");
  const db = initDb(dbPath);

  const leads = [
    {
      id: "barber-seo-1",
      nome: "Barbearia Imperial PE",
      cidade: "Abreu e Lima",
      bairro: "Centro",
      estado: "PE",
      endereco: "Rua Sao Jose, 100 - Centro, Abreu e Lima - PE",
      niche: "barbearia",
      whatsapp: "(81) 99999-1111",
      whatsapp_digits: "5581999991111",
      qualified: 1,
    },
    {
      id: "delivery-seo-1",
      nome: "Pizzaria Forno Real",
      cidade: "Paulista",
      bairro: "Janga",
      estado: "PE",
      endereco: "Av. Claudio Gueiros, 500 - Janga, Paulista - PE",
      niche: "delivery",
      whatsapp: "(81) 98888-2222",
      whatsapp_digits: "5581988882222",
      qualified: 1,
    },
    {
      id: "landing-seo-1",
      nome: "TechFrio Assistencia",
      cidade: "Igarassu",
      bairro: "Cruz de Reboucas",
      estado: "PE",
      endereco: "Av. Cruz de Reboucas, 45 - Igarassu - PE",
      niche: "landing",
      subnicho: "Assistencia Tecnica",
      whatsapp: "(81) 97777-3333",
      whatsapp_digits: "5581977773333",
      qualified: 1,
    },
  ];

  for (const l of leads) upsertLead(db, l);

  // 1. Geração inicial em modo demo (noindex obrigatório + sem dados inventados)
  for (const l of leads) {
    const res = await buildDemoForLead({ db, workspaceRoot: tmpRoot, leadId: l.id });
    assert.equal(res.ok, true, `Build failed for ${l.id}`);

    const html = fs.readFileSync(path.join(res.dir, "index.html"), "utf8");
    const robots = fs.readFileSync(path.join(res.dir, "robots.txt"), "utf8");
    const sitemap = fs.readFileSync(path.join(res.dir, "sitemap.xml"), "utf8");

    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<link rel="canonical" href="https:\/\/demo-/);
    assert.match(html, /<meta property="og:locale" content="pt_BR">/);
    assert.match(html, /<meta name="twitter:card" content="/);
    assert.match(html, new RegExp(`<meta name="site-denny-lead" content="${l.id}">`));
    assert.match(html, /class="demo-preview-bar"/);

    // robots.txt sem conflito: Allow: / mas SEM Sitemap enquanto noindex
    assert.match(robots, /User-agent: \*/);
    assert.match(robots, /Allow: \//);
    assert.doesNotMatch(robots, /Sitemap:/);

    // sitemap.xml vazio enquanto noindex
    assert.doesNotMatch(sitemap, /<url>/);

    // Zero dados inventados (sem CEP/GeoCoordinates/openingHours/priceRange ficticios)
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, `Missing JSON-LD for ${l.id}`);
    const ld = JSON.parse(ldMatch[1]);
    assert.equal(ld.geo, undefined);
    assert.equal(ld.openingHoursSpecification, undefined);
    assert.equal(ld.priceRange, undefined);
    assert.equal(ld.address?.postalCode, undefined);

    // Staging inclui robots.txt e sitemap.xml
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "seo-stage-"));
    const staged = stagePublicDemoFiles(res.dir, stageDir);
    assert.ok(staged.includes("robots.txt"));
    assert.ok(staged.includes("sitemap.xml"));
    fs.rmSync(stageDir, { recursive: true, force: true });
  }

  // 2. Tentativa de forcar indexMode="index" sem confirmacao/publicacao cai para noindex
  const fakeOfficialBundle = buildSeoBundle({
    lead: leads[0],
    editableContent: {
      seo: {
        indexMode: "index",
        officialSiteConfirmed: false,
      },
    },
    niche: "barbearia",
  });
  assert.equal(fakeOfficialBundle.robots, "noindex, nofollow");
  assert.equal(fakeOfficialBundle.isOfficialIndexable, false);

  // 3. Liberacao oficial valida + preservacao de lockedFields.seo
  saveLeadSiteContent(db, {
    leadId: "barber-seo-1",
    content: {
      seo: {
        title: "Barbearia Imperial — Site Oficial",
        description: "Cortes clássicos e modernos em Abreu e Lima com agendamento rápido.",
        indexMode: "index",
        officialSiteConfirmed: true,
        officialPublishedAt: "2026-12-15T12:00:00.000Z",
      },
      lockedFields: { seo: true },
    },
    summary: "SEO oficial test",
    updatedBy: "admin",
  });

  // Simula merge automatico: nao pode sobrescrever seo travado
  const savedBefore = getLeadSiteContent(db, "barber-seo-1");
  const merged = mergeWithLockedFields(savedBefore.content, {
    seo: { title: "Titulo Automatico Sobrescrito", indexMode: "noindex" },
  });
  assert.equal(merged.seo.title, "Barbearia Imperial — Site Oficial");
  assert.equal(merged.seo.indexMode, "index");

  const officialBuild = await buildDemoForLead({ db, workspaceRoot: tmpRoot, leadId: "barber-seo-1" });
  const officialHtml = fs.readFileSync(path.join(officialBuild.dir, "index.html"), "utf8");
  const officialRobots = fs.readFileSync(path.join(officialBuild.dir, "robots.txt"), "utf8");
  const officialSitemap = fs.readFileSync(path.join(officialBuild.dir, "sitemap.xml"), "utf8");

  assert.match(officialHtml, /<meta name="robots" content="index, follow">/);
  assert.match(officialHtml, /<title>Barbearia Imperial — Site Oficial<\/title>/);
  assert.doesNotMatch(officialHtml, /class="demo-preview-bar"/);
  assert.match(officialRobots, /Sitemap: https:\/\/demo-barber-seo-1\.pages\.dev\/sitemap\.xml/);
  assert.match(officialSitemap, /<loc>https:\/\/demo-barber-seo-1\.pages\.dev\/<\/loc>/);

  db.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test("SEO HTTP API & verify-domain endurecido (redirects, marcador isolado, tamanho >256KB e invalidação)", async () => {
  const tmpRoot = makeTmpWorkspace();
  const dbPath = path.join(tmpRoot, "automation", "data", "api-test.db");

  // Servidor HTTP local simulando diferentes cenarios de dominio proprio
  let mockMode = "valid";
  const mockSiteServer = http.createServer((req, res) => {
    if (mockMode === "redirect_other_host") {
      res.writeHead(302, { Location: "https://outro-site-qualquer.com.br/" });
      res.end();
      return;
    }
    if (mockMode === "other_site") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>Loja Aleatoria</title></head><body>Outro negocio</body></html>");
      return;
    }
    if (mockMode === "marker_only") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html><head><meta name="site-denny-lead" content="lead-verify-1"><title>Parking Page</title></head><body>Parking</body></html>');
      return;
    }
    if (mockMode === "too_large") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      const bigChunk = "A".repeat(300 * 1024);
      res.end(`<!doctype html><html><head><meta name="site-denny-lead" content="lead-verify-1"><title>Barbearia Alfa</title></head><body>${bigChunk}</body></html>`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><html><head><meta name="site-denny-lead" content="lead-verify-1"><title>Barbearia Alfa — Abreu e Lima</title></head><body><h1>Barbearia Alfa</h1></body></html>');
  });

  await new Promise((resolve) => mockSiteServer.listen(0, "127.0.0.1", resolve));
  const mockPort = mockSiteServer.address().port;
  const mockOrigin = `http://127.0.0.1:${mockPort}`;

  const db = initDb(dbPath);
  const playbook = JSON.parse(
    fs.readFileSync(path.join(tmpRoot, "automation", "config", "playbook.json"), "utf8")
  );
  const server = createAutomationServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      rootDir: tmpRoot,
      dbPath,
      whatsappProvider: "mock",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      allowPrivateRemoteInTest: true,
      dashboardAuthToken: "",
    },
    db,
    provider: { mode: "mock", allowRealSend: false },
    playbook,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const apiPort = server.address().port;
  const apiBase = `http://127.0.0.1:${apiPort}`;

  try {
    upsertLead(db, {
      id: "lead-verify-1",
      nome: "Barbearia Alfa",
      cidade: "Abreu e Lima",
      estado: "PE",
      endereco: "Rua Principal, 10",
      niche: "barbearia",
      whatsapp: "(81) 99999-0000",
      whatsapp_digits: "5581999990000",
      qualified: 1,
    });

    // 1. PUT /api/leads/:id/seo bloqueia index sem confirmacao oficial
    const putBlocked = await fetch(`${apiBase}/api/leads/lead-verify-1/seo`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seo: { indexMode: "index", officialSiteConfirmed: false, customDomain: mockOrigin },
      }),
    });
    assert.equal(putBlocked.status, 200);
    const putBlockedJson = await putBlocked.json();
    assert.equal(putBlockedJson.forcedNoindex, true);
    assert.equal(putBlockedJson.seoBundle.robots, "noindex, nofollow");
    // Ainda nao verificado -> canonical deve permanecer em .pages.dev
    assert.match(putBlockedJson.seoBundle.canonicalUrl, /\.pages\.dev\/$/);

    // 2. verify-domain rejeita outro site (HTTP 200 sem marcador/conteudo)
    mockMode = "other_site";
    const rOther = await fetch(`${apiBase}/api/leads/lead-verify-1/seo/verify-domain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customDomain: mockOrigin }),
    });
    assert.equal(rOther.status, 422);
    const jOther = await rOther.json();
    assert.equal(jOther.ok, false);
    assert.equal(jOther.seo.customDomainVerified, false);

    // 3. verify-domain rejeita redirect para hostname diferente
    mockMode = "redirect_other_host";
    const rRedir = await fetch(`${apiBase}/api/leads/lead-verify-1/seo/verify-domain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customDomain: mockOrigin }),
    });
    assert.equal(rRedir.status, 422);
    const jRedir = await rRedir.json();
    assert.equal(jRedir.reason, "redirect_host_mismatch");

    // 4. verify-domain rejeita marcador isolado sem conteudo do cliente
    mockMode = "marker_only";
    const rMarker = await fetch(`${apiBase}/api/leads/lead-verify-1/seo/verify-domain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customDomain: mockOrigin }),
    });
    assert.equal(rMarker.status, 422);
    const jMarker = await rMarker.json();
    assert.equal(jMarker.reason, "content_mismatch");

    // 5. verify-domain rejeita resposta > 256KB
    mockMode = "too_large";
    const rBig = await fetch(`${apiBase}/api/leads/lead-verify-1/seo/verify-domain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customDomain: mockOrigin }),
    });
    assert.equal(rBig.status, 422);
    const jBig = await rBig.json();
    assert.equal(jBig.reason, "body_too_large");

    // 6. verify-domain aprova quando marcador + titulo + marca correspondem
    mockMode = "valid";
    const rValid = await fetch(`${apiBase}/api/leads/lead-verify-1/seo/verify-domain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customDomain: mockOrigin }),
    });
    assert.equal(rValid.status, 200);
    const jValid = await rValid.json();
    assert.equal(jValid.ok, true);
    assert.equal(jValid.seo.customDomainVerified, true);

    // 7. Alterar customDomain invalida automaticamente customDomainVerified
    const putChanged = await fetch(`${apiBase}/api/leads/lead-verify-1/seo`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seo: { customDomain: "https://novodominio.com.br" },
      }),
    });
    const jChanged = await putChanged.json();
    assert.equal(jChanged.seo.customDomainVerified, false);
    assert.equal(jChanged.seo.customDomainVerifiedAt, null);
    assert.match(jChanged.seoBundle.canonicalUrl, /\.pages\.dev\/$/);

    // 8. GET /api/seo/overview retorna diagnostico global
    const ov = await fetch(`${apiBase}/api/seo/overview`);
    assert.equal(ov.status, 200);
    const ovJson = await ov.json();
    assert.equal(ovJson.ok, true);
    assert.equal(ovJson.total, 1);

    // 9. Unit check direto com HTTPS bloqueado em localhost quando allowLocalTestHttp=false
    const prodBlocked = await verifyCustomDomainOwnership({
      lead: { id: "lead-verify-1", nome: "Barbearia Alfa" },
      customDomain: "https://demo-barbearia.pages.dev",
      allowLocalTestHttp: false,
    });
    assert.equal(prodBlocked.ok, false);
    assert.equal(prodBlocked.reason, "invalid_domain");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => mockSiteServer.close(resolve));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

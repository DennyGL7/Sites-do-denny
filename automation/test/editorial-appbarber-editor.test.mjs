import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { collectAppBarberData, computeSourceDivergences, validateAppBarberUrl } from "../src/appbarber.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import {
  getLeadSiteContent,
  initDb,
  listLeadSiteContentHistory,
  restoreLeadSiteContentRevision,
  saveLeadSiteContent,
  upsertLead,
  upsertLeadSiteSource,
} from "../src/db.mjs";
import { sanitizeEditorialAlt, sanitizeGalleryTagLabel } from "../src/editorial-v3.mjs";
import { createAutomationServer } from "../src/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makeTmpWorkspace(prefix = "site-denny-edv3-") {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(ws, "templates"), { recursive: true });
  fs.mkdirSync(path.join(ws, "automation", "data"), { recursive: true });
  fs.mkdirSync(path.join(ws, "automation", "config"), { recursive: true });
  fs.mkdirSync(path.join(ws, "sites"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "templates", "barbearia-padrao"), path.join(ws, "templates", "barbearia-padrao"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "assets"), path.join(ws, "automation", "assets"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "config", "playbook.json"), path.join(ws, "automation", "config", "playbook.json"));
  fs.cpSync(path.join(REPO_ROOT, "automation", "dashboard"), path.join(ws, "automation", "dashboard"), { recursive: true });
  return ws;
}

test("AppBarber URL validation, public extraction, block/timeout handling and correspondence", async () => {
  assert.equal(validateAppBarberUrl("https://sites.appbarber.com.br/barbeariamatheu-po85").ok, true);
  assert.equal(validateAppBarberUrl("sites.appbarber.com.br/donmurilos").ok, true);
  const deepUrl = validateAppBarberUrl("https://sites.appbarber.com.br/minha-barbearia/?service=12345&utm_source=ig#top");
  assert.equal(deepUrl.ok, true);
  assert.equal(deepUrl.url, "https://sites.appbarber.com.br/minha-barbearia");
  assert.equal(deepUrl.slug, "minha-barbearia");
  assert.equal(validateAppBarberUrl("https://sites.appbarber.com.br/").ok, false);
  assert.equal(validateAppBarberUrl("https://example.com/fake").ok, false);
  assert.equal(validateAppBarberUrl("http://127.0.0.1/appbarber").ok, false);

  const mockHtml = `<!doctype html><html><head><title>Barbearia Alfa - AppBarber</title>
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          shop: {
            name: "Barbearia Alfa",
            address: "Rua Central, 100 - Recife/PE",
            hoursSummary: "Seg a Sáb 08:00 - 19:00",
            services: [
              { name: "Corte Degradê", price: 35, duration: 40, category: "cabelo" },
              { name: "Barba Completa", price: 25, duration: 30, category: "barba" },
            ],
            professionals: [{ name: "Murilo", role: "Barbeiro" }],
          },
        },
      },
    })}</script></head><body></body></html>`;

  const okRes = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa",
    fetchFn: async () => ({ status: 200, ok: true, text: async () => mockHtml }),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, "collected");
  assert.equal(okRes.matchStatus, "matched");
  assert.equal(okRes.data.services.length, 2);
  assert.equal(okRes.data.services[0].source, "appbarber");
  assert.equal(okRes.data.services[0].status, "collected");
  assert.equal(okRes.data.professionals.length, 1);

  const blockedRes = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa",
    fetchFn: async () => ({ status: 403, ok: false, text: async () => "Acesso negado" }),
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.status, "blocked");

  // HTTP 429 with mock fetchFn and no spaCollector -> blocked
  const rateLimitedNoSpa = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa",
    fetchFn: async () => ({ status: 429, ok: false, text: async () => "Too Many Requests" }),
  });
  assert.equal(rateLimitedNoSpa.ok, false);
  assert.equal(rateLimitedNoSpa.status, "blocked");
  assert.equal(rateLimitedNoSpa.httpStatus, 429);

  // HTTP 429 with spaCollector succeeding -> collected
  const rateLimitedWithSpa = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa?service=999",
    fetchFn: async () => ({ status: 429, ok: false, text: async () => "Too Many Requests" }),
    spaCollector: async (targetUrl) => ({
      businessName: "Barbearia Alfa",
      hoursSummary: "Seg a Sáb 09h às 19h",
      services: [{ id: "ab-svc-1", name: "Corte Degradê", price: 40, duration: 35, bookingUrl: targetUrl, source: "appbarber", status: "collected" }],
      professionals: [{ id: "ab-pro-1", name: "Murilo", role: "Barbeiro", photoUrl: "", source: "appbarber", status: "collected" }],
      galleryPhotos: [],
    }),
  });
  assert.equal(rateLimitedWithSpa.ok, true);
  assert.equal(rateLimitedWithSpa.status, "collected");
  assert.equal(rateLimitedWithSpa.data.url, "https://sites.appbarber.com.br/barbeariaalfa");
  assert.equal(rateLimitedWithSpa.data.services.length, 1);

  // HTTP 429 where spaCollector also hits block/null -> blocked
  const rateLimitedSpaBlocked = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa",
    fetchFn: async () => ({ status: 429, ok: false, text: async () => "Too Many Requests" }),
    spaCollector: async () => null,
  });
  assert.equal(rateLimitedSpaBlocked.ok, false);
  assert.equal(rateLimitedSpaBlocked.status, "blocked");

  const timeoutRes = await collectAppBarberData({
    lead: { nome: "Barbearia Alfa" },
    url: "https://sites.appbarber.com.br/barbeariaalfa",
    fetchFn: async () => {
      const e = new Error("aborted");
      e.name = "TimeoutError";
      throw e;
    },
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.status, "network_timeout");
});

test("Sanitization removes generic 'image' alt and 'outros' technical tags", () => {
  assert.equal(sanitizeEditorialAlt("image", "cortes", "Barbearia Don Murilo's"), "Cortes · Barbearia Don Murilo's");
  assert.equal(sanitizeGalleryTagLabel("outros"), "Registro da unidade");
  assert.equal(sanitizeGalleryTagLabel("cortes"), "Cortes");
});

test("9 Editorial Scenarios + 3-Layer Persistence + History/Undo + Lead Isolation + Regeneration", async () => {
  const ws = makeTmpWorkspace();
  const db = initDb(path.join(ws, "automation", "data", "test.db"));
  try {
    upsertLead(db, {
      id: "lead-ed-1",
      nome: "Barbearia Don Teste",
      niche: "barbearia",
      art_direction: "street-dark",
      cidade: "Abreu e Lima",
      bairro: "Centro",
      endereco: "Rua Principal, 50 - Centro, Abreu e Lima - PE",
      telefone: "81999991111",
      whatsapp: "(81) 99999-1111",
      whatsapp_digits: "5581999991111",
      rating: 5.0,
      review_count: 42,
    });
    upsertLead(db, {
      id: "lead-ed-2",
      nome: "Barbearia Isolada Dois",
      niche: "barbearia",
      art_direction: "heritage",
      cidade: "Recife",
      telefone: "81999992222",
      whatsapp_digits: "5581999992222",
    });

    // Scenario: minimal / no team / no products / no AppBarber / no prices
    const b1 = await buildBarbeariaDemoForLead({
      db,
      workspaceRoot: ws,
      lead: db.prepare("SELECT * FROM leads WHERE id = ?").get("lead-ed-1"),
    });
    assert.equal(b1.ok, true);
    const html1 = fs.readFileSync(path.join(b1.dir, "index.html"), "utf8");
    assert.ok(!html1.includes('id="equipe"'), "Empty team must be omitted");
    assert.ok(!html1.includes('id="produtos"'), "Empty products must be omitted");
    assert.ok(!html1.includes('id="avaliacoes"'), "Empty testimonials must be omitted");
    assert.ok(html1.includes("wa.me/5581999991111"), "WhatsApp fallback active without AppBarber");
    assert.ok(b1.completeness && Array.isArray(b1.completeness.modules) && b1.completeness.modules.length === 10);

    // Save Layer 2 manual edits (Rev #1): full content (team, products, prices, AppBarber, custom hero, testimonials)
    const rev1 = saveLeadSiteContent(db, {
      leadId: "lead-ed-1",
      summary: "Personalização completa",
      content: {
        identity: { brandName: "Don Teste Oficial", heroTitle: "Estilo de Respeito", slogan: "Desde 2018", heroSubtitle: "Corte na régua com agendamento online." },
        services: [{ id: "s1", name: "Corte Degradê", price: 40, duration: 45, category: "cabelo", confirmed: true, source: "manual" }],
        team: [{ id: "t1", name: "Murilo", role: "Barbeiro Fundador", bio: "Especialista em degradê." }],
        products: [{ id: "p1", name: "Pomada Matte", category: "Finalização", price: 45 }],
        about: { title: "Nossa História", description: "Tradição real no Centro de Abreu e Lima.", foundedYear: "2018" },
        location: { address: "Rua Principal, 50 - Centro, Abreu e Lima - PE", hoursSummary: "Seg a Sáb 08h às 19h" },
        booking: { appbarberUrl: "https://sites.appbarber.com.br/donteste" },
        reviews: [{ id: "r1", author: "Carlos", text: "Excelente corte!", rating: 5, source: "Google" }],
      },
    });
    assert.equal(rev1.revision, 1);

    // Save Layer 1 AppBarber source with divergent values -> MUST NOT overwrite Layer 2
    upsertLeadSiteSource(db, {
      leadId: "lead-ed-1",
      sourceKey: "appbarber",
      status: "collected",
      payload: {
        ok: true,
        data: {
          bookingUrl: "https://sites.appbarber.com.br/donteste-novo",
          services: [
            { name: "Corte", price: 35 },
            { name: "Barba", price: 25 },
          ],
        },
      },
    });
    const divs = computeSourceDivergences({
      appbarberSource: { payload: { data: { bookingUrl: "https://sites.appbarber.com.br/donteste-novo", services: [{ name: "A" }, { name: "B" }] } } },
      editableContent: getLeadSiteContent(db, "lead-ed-1").content,
    });
    assert.ok(divs.length >= 2, "Divergences between Layer 1 and Layer 2 must be flagged");
    assert.equal(getLeadSiteContent(db, "lead-ed-1").content.booking.appbarberUrl, "https://sites.appbarber.com.br/donteste");

    // Regenerate demo -> Layer 2 edits must appear in generated HTML across all 10 modules!
    const b2 = await buildBarbeariaDemoForLead({
      db,
      workspaceRoot: ws,
      lead: db.prepare("SELECT * FROM leads WHERE id = ?").get("lead-ed-1"),
    });
    assert.equal(b2.ok, true);
    const html2 = fs.readFileSync(path.join(b2.dir, "index.html"), "utf8");
    assert.ok(html2.includes("Estilo de Respeito"));
    assert.ok(html2.includes('id="equipe"') && html2.includes("Murilo"));
    assert.ok(html2.includes('id="produtos"') && html2.includes("Pomada Matte"));
    assert.ok(html2.includes('id="avaliacoes"'), "Bottom #avaliacoes section must be rendered for real testimonials");
  assert.ok(html2.indexOf('id="agendamento"') < html2.indexOf('id="avaliacoes"') && html2.indexOf('id="avaliacoes"') < html2.indexOf('id="localizacao"'));
  assert.ok(!html2.includes('b-hero-review-micro') && html2.includes("Excelente corte!"));
    assert.ok(html2.includes("https://sites.appbarber.com.br/donteste"));
    assert.ok(html2.includes("R$ 40,00") && html2.includes("45 min"));
    assert.ok(html2.includes("Desde 2018"));

    // Save Rev #2 and test Undo/Restore back to Rev #1
    saveLeadSiteContent(db, {
      leadId: "lead-ed-1",
      summary: "Alteração temporária",
      content: { identity: { heroTitle: "Título Temporário" } },
    });
    assert.equal(getLeadSiteContent(db, "lead-ed-1").revision, 2);
    const hist = listLeadSiteContentHistory(db, "lead-ed-1");
    assert.equal(hist.length, 2);

    const restored = restoreLeadSiteContentRevision(db, { leadId: "lead-ed-1", revision: 1 });
    assert.equal(restored.ok, true);
    assert.equal(restored.current.revision, 3);
    assert.equal(restored.current.content.identity.heroTitle, "Estilo de Respeito");

    // Verify strict isolation of lead-ed-2
    assert.equal(getLeadSiteContent(db, "lead-ed-2"), null);
    const bLead2 = await buildBarbeariaDemoForLead({
      db,
      workspaceRoot: ws,
      lead: db.prepare("SELECT * FROM leads WHERE id = ?").get("lead-ed-2"),
    });
    const htmlLead2 = fs.readFileSync(path.join(bLead2.dir, "index.html"), "utf8");
    assert.ok(!htmlLead2.includes("Murilo") && !htmlLead2.includes("Pomada Matte") && !htmlLead2.includes("Estilo de Respeito"));
  } finally {
    db.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("HTTP Server API routes for Site Editor & AppBarber + Dashboard 119 IDs intact", async () => {
  const ws = makeTmpWorkspace("site-denny-ed-http-");
  const db = initDb(path.join(ws, "automation", "data", "http.db"));
  upsertLead(db, { id: "lead-http-1", nome: "Barbearia HTTP Teste", niche: "barbearia", cidade: "Recife", telefone: "81999993333" });

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: ws,
      host: "127.0.0.1",
      port: 0,
      whatsappProvider: "mock",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      appbarberFetchFn: async () => ({
        status: 200,
        ok: true,
        text: async () => `<html><title>Barbearia HTTP Teste - AppBarber</title><div data-service-name="Corte Social" data-service-price="30" data-service-duration="30"></div></html>`,
      }),
    },
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;

  const reqJson = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json() };
  };

  try {
    const g1 = await reqJson("GET", "/api/leads/lead-http-1/site-editor");
    assert.equal(g1.status, 200);
    assert.equal(g1.data.ok, true);
    assert.equal(g1.data.completeness.modules.length, 10);

    // Invalid AppBarber URL rejected on PUT
    const badPut = await reqJson("PUT", "/api/leads/lead-http-1/site-editor", {
      content: { booking: { appbarberUrl: "https://not-appbarber.example/x" } },
    });
    assert.equal(badPut.status, 400);

    // Valid PUT saves Rev #1
    const okPut = await reqJson("PUT", "/api/leads/lead-http-1/site-editor", {
      content: { identity: { heroTitle: "Corte Premium HTTP" }, booking: { appbarberUrl: "https://sites.appbarber.com.br/httpteste" } },
    });
    assert.equal(okPut.status, 200);
    assert.equal(okPut.data.revision, 1);

    // Preview returns rendered HTML with edited title
    const prev = await reqJson("POST", "/api/leads/lead-http-1/site-editor/preview", {
      content: { identity: { heroTitle: "Prévia Ao Vivo" } },
    });
    assert.equal(prev.status, 200);
    assert.ok(prev.data.html.includes("Prévia Ao Vivo"));

    // Collect AppBarber saves Layer 1 without overwriting Layer 2
    const ab = await reqJson("POST", "/api/leads/lead-http-1/appbarber/collect", {
      url: "https://sites.appbarber.com.br/httpteste-coleta",
    });
    assert.equal(ab.status, 200);
    assert.equal(ab.data.ok, true);
    assert.equal(ab.data.collection.data.services.length, 1);
    assert.ok(ab.data.divergences.length >= 1);

    // Check Dashboard HTML has zero duplicate IDs and preserves 119 IDs
    const dashHtml = fs.readFileSync(path.join(REPO_ROOT, "automation", "dashboard", "index.html"), "utf8");
    const ids = [...dashHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, new Set(ids).size, "Dashboard must have zero duplicate IDs");
    assert.ok(ids.length >= 119, `Dashboard must preserve all 119+ IDs (got ${ids.length})`);
  } finally {
    srv.close();
    db.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

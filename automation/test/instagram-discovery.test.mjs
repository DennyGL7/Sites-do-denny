import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  discoverInstagramCandidatesForLead,
  loadIntelDossier,
  manageInstagramDiscoveryCandidates,
  normalizeInstagramProfile,
  parseBingRssResults,
  parseDuckDuckGoHtmlResults,
  validateAndNormalizeInstagramInput,
} from "../src/barbearia-intel.mjs";
import { initDb, upsertLead } from "../src/db.mjs";
import { createAutomationServer } from "../src/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makeTmpDir(prefix = "site-denny-igdisc-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("1. DuckDuckGo normal response extraction & uddg decoding", async () => {
  const demoDir = makeTmpDir();
  try {
    const ddgHtml = `
      <div class="result">
        <a class="result__a" href="/l/?uddg=https%3A%2F%2Fwww.instagram.com%2Fmonsieurbarbearia%2F%3Figsh%3Dabc">Monsieur Barbearia (@monsieurbarbearia) • Instagram</a>
        <div class="result__snippet">Barbearia clássica em Casa Forte, Recife.</div>
      </div>
    `;
    const parsed = parseDuckDuckGoHtmlResults(ddgHtml);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].handle, "@monsieurbarbearia");
    assert.equal(parsed[0].url, "https://www.instagram.com/monsieurbarbearia/");

    const disc = await discoverInstagramCandidatesForLead({
      lead: { id: "lead-ddg-ok", nome: "Monsieur Barbearia", bairro: "Casa Forte", cidade: "Recife" },
      demoDir,
      force: true,
      searchFetcher: async () => ({ status: 200, html: ddgHtml }),
    });
    assert.equal(disc.status, "candidates_found");
    assert.equal(disc.candidates.length, 1);
    assert.equal(disc.candidates[0].handle, "@monsieurbarbearia");
  } finally {
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
});

test("2. DuckDuckGo HTTP 202 anti-bot challenge triggers Bing RSS fallback", async () => {
  const demoDir = makeTmpDir();
  try {
    const bingXml = `<?xml version="1.0" encoding="utf-8" ?>
      <rss version="2.0"><channel>
        <item>
          <title>Voltz Barbearia (@voltzbarbearia) • Instagram</title>
          <link>https://www.instagram.com/voltzbarbearia/</link>
          <description>Barbearia em Casa Amarela, Recife.</description>
        </item>
      </channel></rss>`;

    const rssParsed = parseBingRssResults(bingXml);
    assert.equal(rssParsed.length, 1);
    assert.equal(rssParsed[0].handle, "@voltzbarbearia");

    const fetchFn = async (url) => {
      if (String(url).includes("duckduckgo.com")) {
        return { status: 202, ok: false, text: async () => "<div class='anomaly-modal'>Bot check</div>" };
      }
      if (String(url).includes("bing.com")) {
        return { status: 200, ok: true, text: async () => bingXml };
      }
      return { status: 404, ok: false, text: async () => "" };
    };

    const disc = await discoverInstagramCandidatesForLead({
      lead: { id: "lead-ddg-fallback", nome: "Voltz Barbearia", bairro: "Casa Amarela", cidade: "Recife" },
      demoDir,
      force: true,
      fetchFn,
    });
    assert.equal(disc.status, "candidates_found");
    assert.equal(disc.source, "bing_rss");
    assert.equal(disc.candidates[0].handle, "@voltzbarbearia");
  } finally {
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
});

test("3. Network timeout is reported as network_timeout without falsifying no_results", async () => {
  const demoDir = makeTmpDir();
  try {
    const disc = await discoverInstagramCandidatesForLead({
      lead: { id: "lead-timeout", nome: "Barbearia Timeout Teste", cidade: "Recife" },
      demoDir,
      force: true,
      searchFetcher: async () => {
        const err = new Error("The operation was aborted due to timeout");
        err.name = "TimeoutError";
        throw err;
      },
    });
    assert.equal(disc.status, "network_timeout");
    assert.equal(disc.candidates.length, 0);
    assert.match(disc.reason, /timeout/i);
  } finally {
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
});

test("4. Real absence of results returns no_results", async () => {
  const demoDir = makeTmpDir();
  try {
    const disc = await discoverInstagramCandidatesForLead({
      lead: { id: "lead-nores", nome: "Barbearia Inexistente XYZ", cidade: "Recife" },
      demoDir,
      force: true,
      searchFetcher: async () => ({ status: 200, html: "<html><body><div>Sem resultados</div></body></html>" }),
    });
    assert.equal(disc.status, "no_results");
    assert.equal(disc.candidates.length, 0);
  } finally {
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
});

test("5 & 6. Individual candidate dismiss, dismissedHandles tracking, clear all and restore", async () => {
  const demoDir = makeTmpDir();
  try {
    const lead = { id: "lead-manage", nome: "Barbearia Modelo", cidade: "Recife" };
    const html = `
      <a class="result__a" href="https://www.instagram.com/barbeariamodelo/">Barbearia Modelo</a>
      <a class="result__a" href="https://www.instagram.com/modeloerrado/">Barbearia Modelo Errado</a>
    `;
    const first = await discoverInstagramCandidatesForLead({
      lead,
      demoDir,
      force: true,
      searchFetcher: async () => ({ status: 200, html }),
    });
    assert.equal(first.candidates.length, 2);

    // Dismiss one
    const d1 = manageInstagramDiscoveryCandidates({ lead, demoDir, action: "dismiss", handle: "@modeloerrado" });
    assert.equal(d1.ok, true);
    assert.equal(d1.discovery.candidates.length, 1);
    assert.equal(d1.discovery.candidates[0].handle, "@barbeariamodelo");
    assert.ok(d1.discovery.dismissedHandles.includes("@modeloerrado"));

    // Re-search must keep @modeloerrado suppressed
    const second = await discoverInstagramCandidatesForLead({
      lead,
      demoDir,
      force: true,
      searchFetcher: async () => ({ status: 200, html }),
    });
    assert.equal(second.candidates.length, 1);
    assert.equal(second.candidates[0].handle, "@barbeariamodelo");

    // Clear all
    const cleared = manageInstagramDiscoveryCandidates({ lead, demoDir, action: "clear" });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.discovery.status, "cleared");
    assert.equal(cleared.discovery.candidates.length, 0);

    // Restore dismissed
    const restored = manageInstagramDiscoveryCandidates({ lead, demoDir, action: "restore_dismissed" });
    assert.equal(restored.ok, true);
    assert.equal(restored.discovery.dismissedHandles.length, 0);
  } finally {
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
});

test("8. URL and username normalization & rejection of post/reel/explore links", () => {
  assert.deepEqual(normalizeInstagramProfile("@Barbearia_Teste"), {
    handle: "@barbearia_teste",
    url: "https://www.instagram.com/barbearia_teste/",
  });
  assert.deepEqual(normalizeInstagramProfile("barbearia.teste"), {
    handle: "@barbearia.teste",
    url: "https://www.instagram.com/barbearia.teste/",
  });
  assert.deepEqual(normalizeInstagramProfile("instagram.com/barbearia_recife/?hl=pt-br"), {
    handle: "@barbearia_recife",
    url: "https://www.instagram.com/barbearia_recife/",
  });
  assert.deepEqual(normalizeInstagramProfile("https://www.instagram.com/oficial_barber/?igsh=MzRlODBiNWFlZA=="), {
    handle: "@oficial_barber",
    url: "https://www.instagram.com/oficial_barber/",
  });

  for (const bad of [
    "https://www.instagram.com/p/Cx12345/",
    "https://www.instagram.com/reel/Cy99999/",
    "https://www.instagram.com/explore/tags/barber/",
    "https://facebook.com/barbearia",
    "invalido com espaco",
  ]) {
    const v = validateAndNormalizeInstagramInput(bad);
    assert.equal(v.ok, false, `Expected invalid for ${bad}`);
  }
});

test("7, 9 & 10. Server HTTP integration: manual confirmation, persistence and strict lead isolation", async () => {
  const tmpWs = makeTmpDir("site-denny-ig-srv-");
  fs.mkdirSync(path.join(tmpWs, "automation", "data"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "automation", "config"), { recursive: true });
  fs.mkdirSync(path.join(tmpWs, "sites"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "config", "playbook.json"), path.join(tmpWs, "automation", "config", "playbook.json"));
  fs.cpSync(path.join(REPO_ROOT, "automation", "dashboard"), path.join(tmpWs, "automation", "dashboard"), { recursive: true });

  const dbPath = path.join(tmpWs, "automation", "data", "test.db");
  const db = initDb(dbPath);
  upsertLead(db, { id: "lead-a", nome: "Barbearia Alfa", niche: "barbearia", cidade: "Recife", telefone: "81999991111" });
  upsertLead(db, { id: "lead-b", nome: "Barbearia Beta", niche: "barbearia", cidade: "Olinda", telefone: "81999992222" });

  const srv = createAutomationServer({
    db,
    config: {
      rootDir: tmpWs,
      host: "127.0.0.1",
      port: 0,
      whatsappProvider: "mock",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      instagramSearchFetcher: async () => ({
        status: 200,
        html: `<a class="result__a" href="https://www.instagram.com/alfafake/">Barbearia Alfa Fake</a>`,
      }),
    },
  });

  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const reqJson = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json() };
  };

  try {
    // Discover on lead-a
    const discA = await reqJson("POST", "/api/leads/lead-a/intel/discover-instagram", { force: true });
    assert.equal(discA.status, 200);
    assert.equal(discA.data.discovery.candidates.length, 1);

    // Dismiss on lead-a
    const dismA = await reqJson("POST", "/api/leads/lead-a/intel/discovery-manage", { action: "dismiss", handle: "@alfafake" });
    assert.equal(dismA.status, 200);
    assert.equal(dismA.data.discovery.status, "cleared");

    // Confirm manual on lead-a (rejects invalid /reel/ first)
    const badConf = await reqJson("POST", "/api/leads/lead-a/intel/collect", {
      instagram: "https://www.instagram.com/reel/abc123/",
      confirmOnly: true,
    });
    assert.equal(badConf.status, 400);

    const okConf = await reqJson("POST", "/api/leads/lead-a/intel/collect", {
      instagram: "https://www.instagram.com/alfa_oficial/?igsh=123",
      confirmOnly: true,
    });
    assert.equal(okConf.status, 200);
    assert.equal(okConf.data.lead.instagram, "@alfa_oficial");
    assert.equal(okConf.data.dossier.profile.confirmed, true);

    // Verify persistence via GET /intel
    const getA = await reqJson("GET", "/api/leads/lead-a/intel");
    assert.equal(getA.status, 200);
    assert.equal(getA.data.dossier.profile.handle, "@alfa_oficial");
    assert.equal(getA.data.dossier.profile.confirmed, true);

    // Verify lead-b is completely isolated (still has no dossier, no instagram, no dismissedHandles from lead-a)
    const getB = await reqJson("GET", "/api/leads/lead-b/intel");
    assert.equal(getB.status, 200);
    assert.equal(getB.data.dossier, null);
    const leadBDossier = loadIntelDossier(path.join(tmpWs, "sites", "demo-lead-b"));
    assert.equal(leadBDossier, null);
  } finally {
    srv.close();
    db.close();
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

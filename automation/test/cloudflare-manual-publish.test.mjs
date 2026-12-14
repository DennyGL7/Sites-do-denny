import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getLeadById, initDb, listAuditLogs, upsertLead } from "../src/db.mjs";
import { stagePublicDemoFiles } from "../src/demo-builder.mjs";
import { createAutomationServer } from "../src/server.mjs";
import { MockWhatsAppProvider } from "../src/whatsapp-provider.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-cf-manual-"));
const TOKEN = "cf-manual-publish-test-token-123456";

function createTestDemo(wsRoot, folderName, htmlTitle = "Demo Teste") {
  const dir = path.join(wsRoot, "sites", folderName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), `<!DOCTYPE html><html><title>${htmlTitle}</title><body>OK</body></html>`, "utf8");
  fs.writeFileSync(path.join(dir, "_headers"), "/*\n  X-Content-Type-Options: nosniff\n", "utf8");
  fs.writeFileSync(path.join(dir, ".assetsignore"), "/dossie.md\n", "utf8");
  return dir;
}

async function postJson(baseUrl, route, body) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify(body),
  });
}

let server;
let db;

try {
  const wsRoot = path.join(TMP, "ws");
  fs.mkdirSync(path.join(wsRoot, "sites"), { recursive: true });
  db = initDb(path.join(TMP, "test.db"));

  const leadA = {
    id: "barbearia-alfa-teste",
    nome: "Barbearia Alfa Teste",
    niche: "barbearia",
    subnicho: "Barbearia",
    cidade: "Recife",
    whatsapp: "(81) 99999-1111",
    whatsapp_digits: "5581999991111",
    qualified: 1,
    demo_status: "criada",
    demo_url: "/demos/demo-barbearia-alfa-teste-v3/",
  };
  const leadB = {
    id: "barbearia-beta-teste",
    nome: "Barbearia Beta Teste",
    niche: "barbearia",
    subnicho: "Barbearia",
    cidade: "Olinda",
    whatsapp: "(81) 99999-2222",
    whatsapp_digits: "5581999992222",
    qualified: 1,
    demo_status: "criada",
    demo_url: "/demos/demo-barbearia-beta-teste-v3/",
  };
  const leadProtected = {
    id: "modelo-barbearia",
    nome: "Modelo Protegido",
    niche: "barbearia",
    subnicho: "Barbearia",
    qualified: 1,
    demo_folder: "modelo-barbearia",
  };
  const leadTraversal = {
    id: "traversal-lead",
    nome: "Traversal Lead",
    niche: "barbearia",
    subnicho: "Barbearia",
    qualified: 1,
    demo_url: "/demos/../../etc/",
  };

  upsertLead(db, leadA);
  upsertLead(db, leadB);
  upsertLead(db, leadProtected);
  upsertLead(db, leadTraversal);

  createTestDemo(wsRoot, "demo-barbearia-alfa-teste-v3", "Barbearia Alfa Teste");
  createTestDemo(wsRoot, "demo-barbearia-beta-teste-v3", "Barbearia Beta Teste");
  createTestDemo(wsRoot, "modelo-barbearia", "Modelo Protegido");
  createTestDemo(wsRoot, "barbearia-matheus-correia", "Piloto Protegido");

  let deployCalls = 0;
  let shouldFailDeploy = false;

  const config = {
    rootDir: wsRoot,
    port: 0,
    whatsappProvider: "mock",
    allowRealWhatsAppSend: false,
    autoPublishCloudflare: false,
    cloudflareApiToken: "mock-cf-token",
    cloudflareAccountId: "mock-cf-account",
    dashboardAuthToken: TOKEN,
    enableEvolutionWebhook: false,
    webhookSecret: "",
    prospectMode: "simulacao",
    cloudflareDeployExecutor: async ({ projectName }) => {
      deployCalls += 1;
      if (shouldFailDeploy) {
        throw new Error("Wrangler mock error 502");
      }
      return {
        ok: true,
        publicUrl: `https://${projectName}.pages.dev`,
        deploymentUrl: `https://abc123.${projectName}.pages.dev`,
      };
    },
  };

  server = createAutomationServer({
    config,
    db,
    provider: new MockWhatsAppProvider(),
    playbook: {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. Automatic / unconfirmed deploy remains blocked when AUTO_PUBLISH_CLOUDFLARE=false
  const autoBlocked = await postJson(baseUrl, "/api/demos/demo-barbearia-alfa-teste-v3/deploy", { dryRun: false });
  assert.equal(autoBlocked.status, 403);
  assert.equal((await autoBlocked.json()).error, "auto_publish_disabled");

  const directBlocked = await postJson(baseUrl, `/api/leads/${leadA.id}/demo/publish`, { dryRun: false });
  assert.equal(directBlocked.status, 403);
  assert.equal((await directBlocked.json()).error, "auto_publish_disabled");
  assert.equal(deployCalls, 0);
  console.log("OK (1) unconfirmed and batch/auto deploy remain blocked when AUTO_PUBLISH_CLOUDFLARE=false");

  // 2. Prepare confirmation for Lead A
  const prepA = await postJson(baseUrl, `/api/leads/${leadA.id}/demo/publish-prepare`, {});
  assert.equal(prepA.status, 200);
  const prepAJson = await prepA.json();
  assert.equal(prepAJson.ok, true);
  assert.equal(prepAJson.leadId, leadA.id);
  assert.equal(prepAJson.folderName, "demo-barbearia-alfa-teste-v3");
  assert.equal(prepAJson.relativeDir, "sites/demo-barbearia-alfa-teste-v3");
  assert.ok(prepAJson.confirmToken);

  // 3. Cross-lead token rejection (Lead A token cannot publish Lead B)
  const crossAttempt = await postJson(baseUrl, `/api/leads/${leadB.id}/demo/publish`, {
    dryRun: false,
    confirmToken: prepAJson.confirmToken,
  });
  assert.equal(crossAttempt.status, 403);
  assert.equal((await crossAttempt.json()).error, "invalid_publish_confirmation");
  assert.equal(deployCalls, 0);
  console.log("OK (2) cross-lead confirmation token rejected and consumed");

  // 4. Replay of already-consumed token on Lead A is rejected
  const replayAttempt = await postJson(baseUrl, `/api/leads/${leadA.id}/demo/publish`, {
    dryRun: false,
    confirmToken: prepAJson.confirmToken,
  });
  assert.equal(replayAttempt.status, 403);
  assert.equal((await replayAttempt.json()).error, "invalid_publish_confirmation");
  console.log("OK (3) replay of consumed confirmation token rejected");

  // 5. Protected folders and path traversal are rejected during prepare
  const protPrep = await postJson(baseUrl, `/api/leads/${leadProtected.id}/demo/publish-prepare`, {});
  assert.equal(protPrep.status, 403);
  assert.equal((await protPrep.json()).error, "protected_site_folder");

  const travPrep = await postJson(baseUrl, `/api/leads/${leadTraversal.id}/demo/publish-prepare`, {});
  assert.equal(travPrep.status, 400);
  assert.equal((await travPrep.json()).error, "demo_not_generated");
  console.log("OK (4) protected folder and traversal/unmatched path rejected");

  // 6. Failure in Cloudflare/Wrangler does NOT save fake public URL
  shouldFailDeploy = true;
  const prepFail = await (await postJson(baseUrl, `/api/leads/${leadB.id}/demo/publish-prepare`, {})).json();
  const failRes = await postJson(baseUrl, `/api/leads/${leadB.id}/demo/publish`, {
    dryRun: false,
    confirmToken: prepFail.confirmToken,
  });
  assert.equal(failRes.status, 400);
  const failJson = await failRes.json();
  assert.equal(failJson.ok, false);
  const leadBAfterFail = getLeadById(db, leadB.id);
  assert.equal(leadBAfterFail.demo_status, "criada");
  assert.equal(leadBAfterFail.demo_url, "/demos/demo-barbearia-beta-teste-v3/");
  console.log("OK (5) Cloudflare failure does not persist fake URL or mark lead as published");

  // 7. Valid 2-step individual manual publish succeeds and persists publicUrl + audit log
  shouldFailDeploy = false;
  const prepOk = await (await postJson(baseUrl, `/api/leads/${leadA.id}/demo/publish-prepare`, {})).json();
  const pubOk = await postJson(baseUrl, `/api/leads/${leadA.id}/demo/publish`, {
    dryRun: false,
    confirmToken: prepOk.confirmToken,
    demoDir: "/etc/passwd", // must be ignored by server
  });
  assert.equal(pubOk.status, 200);
  const pubJson = await pubOk.json();
  assert.equal(pubJson.ok, true);
  assert.match(pubJson.publicUrl, /^https:\/\/demo-barbearia-alfa-teste\.pages\.dev$/);
  const leadAAfter = getLeadById(db, leadA.id);
  assert.equal(leadAAfter.demo_status, "publicada");
  assert.equal(leadAAfter.demo_url, pubJson.publicUrl);
  const logs = listAuditLogs(db, 20);
  assert.ok(logs.some((l) => l.category === "cloudflare_pages_deploy" && l.lead_id === leadA.id));
  console.log("OK (6) 2-step manual individual publish succeeded, persisted publicUrl & audit log");

  // 8. Empty/whitespace leadId is refused on prepare and publish
  const emptyPrep = await postJson(baseUrl, "/api/leads/%20%20/demo/publish-prepare", {});
  assert.equal(emptyPrep.status, 400);
  assert.equal((await emptyPrep.json()).error, "invalid_lead_id");

  const emptyPub = await postJson(baseUrl, "/api/leads/%20%20/demo/publish", { dryRun: false, confirmToken: "abc" });
  assert.equal(emptyPub.status, 400);
  assert.equal((await emptyPub.json()).error, "invalid_lead_id");

  // 9. Dashboard HTML includes hidden confirmation modal, disabled initial buttons & loading/error/success flow
  const dashHtml = fs.readFileSync(path.join(ROOT, "automation", "dashboard", "index.html"), "utf8");
  assert.match(dashHtml, /data-cf-pub="modal"[^>]*hidden[^>]*display:none/);
  assert.match(dashHtml, /data-cf-pub="dryrun"[^>]*disabled/);
  assert.match(dashHtml, /data-cf-pub="confirm"[^>]*disabled/);
  assert.match(dashHtml, /data-cf-pub="name"/);
  assert.match(dashHtml, /data-cf-pub="dir"/);
  assert.match(dashHtml, /\/demo\/publish-prepare/);
  assert.match(dashHtml, /Publicando na Cloudflare\.\.\./);
  console.log("OK (7) dashboard UI starts hidden with disabled buttons, loading state & strict field checks");

  // (8) Recursive public asset staging with strict exclusions
  const recDemoDir = path.join(TMP, "sites", "demo-recursive-test");
  const recStageDir = path.join(TMP, "stage-recursive-test");
  fs.mkdirSync(path.join(recDemoDir, "assets", "enhanced"), { recursive: true });
  fs.mkdirSync(path.join(recDemoDir, "assets", "galeria", "2026"), { recursive: true });
  fs.mkdirSync(path.join(recDemoDir, "assets", "intel-raw"), { recursive: true });
  fs.mkdirSync(path.join(recDemoDir, "intel-raw"), { recursive: true });
  fs.mkdirSync(recStageDir, { recursive: true });
  fs.writeFileSync(path.join(recDemoDir, "index.html"), "<!DOCTYPE html><html><body>OK</body></html>");
  fs.writeFileSync(path.join(recDemoDir, "intel-dossier.json"), "{}");
  fs.writeFileSync(path.join(recDemoDir, "build-manifest.json"), "{}");
  fs.writeFileSync(path.join(recDemoDir, "intel-raw", "segredo.jpg"), "raw");
  fs.writeFileSync(path.join(recDemoDir, "assets", "header-logo.png"), "png");
  fs.writeFileSync(path.join(recDemoDir, "assets", "enhanced", "foto.webp"), "webp");
  fs.writeFileSync(path.join(recDemoDir, "assets", "enhanced", "photo-manifest.json"), "{}");
  fs.writeFileSync(path.join(recDemoDir, "assets", "enhanced", "notas.txt"), "txt");
  fs.writeFileSync(path.join(recDemoDir, "assets", "enhanced", "Thumbs.db"), "db");
  fs.writeFileSync(path.join(recDemoDir, "assets", "galeria", "2026", "corte.webp"), "webp");
  fs.writeFileSync(path.join(recDemoDir, "assets", ".hidden.png"), "hidden");
  fs.writeFileSync(path.join(recDemoDir, "assets", "intel-raw", "segredo.jpg"), "secret");

  const staged = stagePublicDemoFiles(recDemoDir, recStageDir);
  assert.ok(staged.includes("assets/header-logo.png"));
  assert.ok(staged.includes("assets/enhanced/foto.webp"));
  assert.ok(staged.includes("assets/galeria/2026/corte.webp"));
  assert.ok(fs.existsSync(path.join(recStageDir, "assets", "enhanced", "foto.webp")));
  assert.ok(fs.existsSync(path.join(recStageDir, "assets", "galeria", "2026", "corte.webp")));
  assert.equal(fs.existsSync(path.join(recStageDir, "intel-dossier.json")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "build-manifest.json")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "intel-raw")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "assets", "intel-raw")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "assets", ".hidden.png")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "assets", "enhanced", "notas.txt")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "assets", "enhanced", "photo-manifest.json")), false);
  assert.equal(fs.existsSync(path.join(recStageDir, "assets", "enhanced", "Thumbs.db")), false);
  console.log("OK (8) recursive assets staging preserves nested dirs and excludes private/hidden/non-image files");

  console.log("ALL CLOUDFLARE MANUAL PUBLISH TESTS PASSED");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

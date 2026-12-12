// Security guardrail tests. Fully isolated: temp dir (os.tmpdir), temp SQLite, mock WhatsApp provider.
// Never touches prospects/leads.json, automation/data, auth_info or the real .env.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDb, listAuditLogs, syncLeadsFromJson, updateLeadState, upsertLead } from "../src/db.mjs";
import { buildDemoForLead } from "../src/demo-builder.mjs";
import { chromium } from "playwright-core";
import { loadPlaybook, startLeadOutreach, buildPersonalizedProposal } from "../src/negotiator.mjs";
import { MockWhatsAppProvider } from "../src/whatsapp-provider.mjs";
import { assertSafeStartup, createAutomationServer, MIN_DASHBOARD_TOKEN_LENGTH, MIN_WEBHOOK_SECRET_LENGTH } from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-sec-"));
const TOKEN = "t".repeat(MIN_DASHBOARD_TOKEN_LENGTH + 8);
const servers = [];
const dbs = [];

function makeWorkspace(name) {
  const ws = path.join(TMP, name);
  fs.mkdirSync(path.join(ws, "prospects"), { recursive: true });
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "prospects", "leads.json"), "utf8"));
  for (const l of raw.leads || []) {
    delete l.demo_url;
    delete l.public_url;
    delete l.proposal_text;
  }
  const leadsJsonPath = path.join(ws, "prospects", "leads.json");
  fs.writeFileSync(leadsJsonPath, JSON.stringify(raw, null, 2), "utf8");
  const db = initDb(path.join(ws, "test.db"));
  dbs.push(db);
  const playbook = loadPlaybook(path.join(ROOT, "automation", "config", "playbook.json"));
  syncLeadsFromJson(db, leadsJsonPath, ws, { playbook, buildProposalFn: buildPersonalizedProposal });
  const ids = db.prepare("SELECT id FROM leads WHERE whatsapp_digits IS NOT NULL AND whatsapp_digits != '' ORDER BY id").all().map((r) => r.id);
  assert.ok(ids.length >= 3, "need >= 3 leads with WhatsApp for tests");
  for (const id of ids) updateLeadState(db, id, { proposal_status: "aprovada", proposal_approved_at: new Date().toISOString() });
  return { ws, db, playbook, ids, leadsJsonPath };
}

async function startServer({ ws, db, playbook }, { token, provider, extra = {} }) {
  const config = { rootDir: ws, port: 0, dashboardAuthToken: token, allowRealSend: false, geminiApiKey: "", prospectMode: "simulacao", ...extra };
  const server = createAutomationServer({ config, db, provider, playbook });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

const post = (base, url, body, token) =>
  fetch(base + url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

const dig2 = (X, id) => X.db.prepare("SELECT whatsapp_digits d FROM leads WHERE id=?").get(id).d;
const auditCats = (db, cat, leadId) => listAuditLogs(db, 500).filter((l) => l.category === cat && (!leadId || l.lead_id === leadId));

try {
  // (a) Startup refusal
  const serverPath = path.join(ROOT, "automation", "src", "server.mjs");
  const emptyCwd = path.join(TMP, "emptycwd");
  fs.mkdirSync(emptyCwd);
  for (const badToken of ["", "curto123"]) {
    const r = spawnSync(process.execPath, [serverPath], {
      cwd: emptyCwd,
      encoding: "utf8",
      timeout: 15000,
      env: {
        ...process.env,
        ALLOW_REAL_WHATSAPP_SEND: "true",
        DASHBOARD_AUTH_TOKEN: badToken,
        WHATSAPP_PROVIDER: "mock",
        PORT: "8799",
        AUTOMATION_DB_PATH: path.join(TMP, "never.db"),
      },
    });
    assert.equal(r.status, 1, `must exit(1) when real send is on and token="${badToken}"`);
    assert.match(r.stderr, /DASHBOARD_AUTH_TOKEN/);
    assert.equal(fs.existsSync(path.join(TMP, "never.db")), false, "must exit before opening DB");
  }
  assert.doesNotThrow(() => assertSafeStartup({ allowRealSend: false, dashboardAuthToken: "" }));
  assert.doesNotThrow(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: TOKEN }));
  assert.throws(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: "" }));
  console.log("OK (a) startup refused without strong token when ALLOW_REAL_WHATSAPP_SEND=true");

  // (b)+(c) Token-protected server
  const A = makeWorkspace("wsA");
  const baseA = await startServer(A, { token: TOKEN, provider: new MockWhatsAppProvider() });
  const [a1, a2] = A.ids;

  for (const body of [{ force: true }, { skipCooldown: true }, { force: true, skipCooldown: true }, {}]) {
    const noAuth = await post(baseA, `/api/leads/${a1}/outreach`, body);
    assert.equal(noAuth.status, 401, `unauthenticated ${JSON.stringify(body)} must be 401`);
    const badAuth = await post(baseA, `/api/leads/${a1}/outreach`, body, "x".repeat(TOKEN.length));
    assert.equal(badAuth.status, 401, "wrong token must be 401");
  }
  assert.equal(A.db.prepare("SELECT COUNT(*) c FROM messages WHERE direction='out'").get().c, 0, "nothing sent without auth");
  assert.equal(auditCats(A.db, "guardrail_override").length, 0);

  const okForce = await post(baseA, `/api/leads/${a1}/outreach`, { force: true, skipCooldown: true }, TOKEN);
  assert.equal(okForce.status, 200, "authenticated override is allowed");
  const ovr = auditCats(A.db, "guardrail_override", a1);
  assert.equal(ovr.length, 1, "override must be audit-logged with lead id");
  assert.match(ovr[0].details, /horario_comercial/);
  assert.match(ovr[0].details, /teto_diario/);
  assert.match(ovr[0].details, /cooldown_entre_envios/);

  // Human approval can never be bypassed, even authenticated + force
  updateLeadState(A.db, a2, { proposal_status: "pendente_aprovacao" });
  const noApproval = await post(baseA, `/api/leads/${a2}/outreach`, { force: true, skipCooldown: true }, TOKEN);
  assert.equal(noApproval.status, 400);
  assert.equal((await noApproval.json()).error, "proposal_not_approved");
  console.log("OK (b)(c) unauthenticated overrides blocked; authenticated overrides allowed + audit logged; approval never bypassable");

  // No token configured + non-mock (real-capable) provider => overrides refused with 403 and logged
  const B = makeWorkspace("wsB");
  const realLike = Object.assign(new MockWhatsAppProvider(), { mode: "baileys" });
  const baseB = await startServer(B, { token: "", provider: realLike });
  for (const body of [{ force: true }, { skipCooldown: true }]) {
    const r = await post(baseB, `/api/leads/${B.ids[0]}/outreach`, body);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error, "override_requires_auth");
  }
  assert.equal(auditCats(B.db, "guardrail_override_denied", B.ids[0]).length, 2);
  assert.equal(B.db.prepare("SELECT COUNT(*) c FROM messages WHERE direction='out'").get().c, 0);
  console.log("OK (b) overrides refused with 403 on non-simulation provider without token");

  // Simulation (mock, no token): dashboard "ignorar horario" keeps working, still audited
  const C = makeWorkspace("wsC");
  const baseC = await startServer(C, { token: "", provider: new MockWhatsAppProvider() });
  const simForce = await post(baseC, `/api/leads/${C.ids[0]}/outreach`, { force: true });
  assert.equal(simForce.status, 200);
  assert.equal(auditCats(C.db, "guardrail_override", C.ids[0]).length, 1);
  console.log("OK simulation-mode override preserved and audited");

  // (d) Default guardrails: business hours, cooldown, daily cap (library level, mock provider)
  const D = makeWorkspace("wsD");
  const prov = new MockWhatsAppProvider();
  const nowHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Recife", hour: "numeric", hour12: false }).format(new Date())) % 24;
  const offStart = (nowHour + 2) % 24;
  const closedPb = structuredClone(D.playbook);
  closedPb.guardrails.horario_inicio = offStart;
  closedPb.guardrails.horario_fim = offStart + 1;
  const closed = await startLeadOutreach({ db: D.db, provider: prov, playbook: closedPb, workspaceRoot: D.ws, leadId: D.ids[0] });
  assert.equal(closed.error, "outside_business_hours");

  const openPb = structuredClone(D.playbook);
  openPb.guardrails.horario_inicio = 0;
  openPb.guardrails.horario_fim = 24;
  openPb.guardrails.limite_novos_contatos_dia = 1;
  openPb.guardrails.intervalo_minimo_segundos_envio = 45;
  const first = await startLeadOutreach({ db: D.db, provider: prov, playbook: openPb, workspaceRoot: D.ws, leadId: D.ids[0] });
  assert.equal(first.ok, true, "first send inside hours succeeds");
  const cool = await startLeadOutreach({ db: D.db, provider: prov, playbook: openPb, workspaceRoot: D.ws, leadId: D.ids[1] });
  assert.equal(cool.error, "cooldown_active");
  const cap = await startLeadOutreach({ db: D.db, provider: prov, playbook: openPb, workspaceRoot: D.ws, leadId: D.ids[1], skipCooldown: true });
  assert.equal(cap.error, "daily_limit_reached");
  console.log("OK (d) business hours, cooldown and daily cap enforced by default");

  // ===== Round 2: Evolution webhook + incoming message protection =====
  const SECRET = "s3cret-" + "w".repeat(MIN_WEBHOOK_SECRET_LENGTH + 4);
  const hook = (base, digits, text, { headers = {}, query = "" } = {}) =>
    fetch(`${base}/webhook/evolution${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        event: "messages.upsert",
        data: { key: { remoteJid: `${digits}@s.whatsapp.net`, fromMe: false, id: `T-${Math.random().toString(36).slice(2)}` }, message: { conversation: text } },
      }),
    });
  const outCount = (db, id) => db.prepare("SELECT COUNT(*) c FROM messages WHERE lead_id=? AND direction='out'").get(id).c;
  const inCount = (db, id) => db.prepare("SELECT COUNT(*) c FROM messages WHERE lead_id=? AND direction='in'").get(id).c;

  // (a) disabled by default -> 404 (even with a correct secret)
  const W0 = makeWorkspace("wsW0");
  const base0 = await startServer(W0, { token: "", provider: new MockWhatsAppProvider(), extra: { webhookSecret: SECRET } });
  const d0 = W0.db.prepare("SELECT whatsapp_digits d FROM leads WHERE id=?").get(W0.ids[0]).d;
  let r = await hook(base0, d0, "oi", { headers: { "x-webhook-secret": SECRET } });
  assert.equal(r.status, 404, "webhook disabled by default must be 404");
  console.log("OK (a) /webhook/evolution disabled by default -> 404");

  // Enabled server with a contacted lead (L1, L3) and an uncontacted lead (L2)
  const W = makeWorkspace("wsW");
  const provW = new MockWhatsAppProvider();
  const [L1, L2, L3] = W.ids;
  const openPb2 = structuredClone(W.playbook);
  openPb2.guardrails.horario_inicio = 0;
  openPb2.guardrails.horario_fim = 24;
  openPb2.guardrails.limite_novos_contatos_dia = 50;
  for (const id of [L1, L3]) {
    const s = await startLeadOutreach({ db: W.db, provider: provW, playbook: openPb2, workspaceRoot: W.ws, leadId: id, skipCooldown: true });
    assert.equal(s.ok, true, "setup outreach must succeed");
  }
  const dig = (id) => W.db.prepare("SELECT whatsapp_digits d FROM leads WHERE id=?").get(id).d;
  const baseW = await startServer(W, { token: "", provider: provW, extra: { enableEvolutionWebhook: true, webhookSecret: SECRET } });

  // (b) wrong / missing secret -> 401 + audit; never logs the secret
  for (const headers of [{}, { "x-webhook-secret": "errado-" + "x".repeat(20) }]) {
    r = await hook(baseW, dig(L1), "parar", { headers });
    assert.equal(r.status, 401);
  }
  // (c) ?secret= in the query string is not accepted
  r = await hook(baseW, dig(L1), "parar", { query: `?secret=${SECRET}` });
  assert.equal(r.status, 401, "query-string secret must be rejected");
  const denied = auditCats(W.db, "webhook_unauthorized");
  assert.equal(denied.length, 3, "every denied attempt is audit logged");
  assert.ok(denied.every((l) => !JSON.stringify(l).includes(SECRET)), "secret value must never be logged");
  assert.ok(denied.some((l) => /"queryAuthAttempt":true/.test(l.details)));
  // (g-1) forged opt-out without auth did not touch the blocklist
  assert.equal(W.db.prepare("SELECT opt_out o FROM leads WHERE id=?").get(L1).o, 0);
  assert.equal(W.db.prepare("SELECT COUNT(*) c FROM blocklist").get().c, 0);
  assert.equal(inCount(W.db, L1), 0, "forged unauthenticated message not stored");
  console.log("OK (b)(c) wrong/missing/query secret -> 401 + audit log, secret never logged");

  // enabled but secret not configured / weak -> 403 + audit
  const W2 = makeWorkspace("wsW2");
  const baseW2 = await startServer(W2, { token: "", provider: new MockWhatsAppProvider(), extra: { enableEvolutionWebhook: true, webhookSecret: "curto" } });
  r = await hook(baseW2, dig2(W2, W2.ids[0]), "oi", { headers: { "x-webhook-secret": "curto" } });
  assert.equal(r.status, 403);
  assert.equal(auditCats(W2.db, "webhook_unauthorized").length, 1);
  console.log("OK (b) enabled with weak/missing WEBHOOK_SECRET -> 403 + audit log");

  // (d) valid header accepted; (f) legit reply for previously contacted lead
  r = await hook(baseW, dig(L1), "Tem mensalidade?", { headers: { "x-webhook-secret": SECRET } });
  assert.equal(r.status, 200);
  const body1 = await r.json();
  assert.equal(body1.handled, true, "contacted lead gets a reply");
  assert.ok(inCount(W.db, L1) >= 1 && outCount(W.db, L1) >= 2);
  console.log("OK (d)(f) valid x-webhook-secret accepted; contacted lead receives automatic reply");

  // (e) authenticated webhook but lead never contacted -> ignored, nothing sent/stored
  const outBefore = outCount(W.db, L2);
  r = await hook(baseW, dig(L2), "Tem mensalidade?", { headers: { "x-webhook-secret": SECRET } });
  assert.equal(r.status, 200);
  const body2 = await r.json();
  assert.equal(body2.handled, false);
  assert.equal(body2.reason, "no_prior_contact");
  assert.equal(outCount(W.db, L2), outBefore, "no automatic reply to uncontacted lead");
  assert.equal(inCount(W.db, L2), 0, "inbound text of uncontacted lead not stored");
  assert.equal(auditCats(W.db, "incoming_ignored_no_prior_contact", L2).length, 1);
  // opt-out for uncontacted lead must not touch the blocklist either
  await hook(baseW, dig(L2), "parar", { headers: { "x-webhook-secret": SECRET } });
  assert.equal(W.db.prepare("SELECT opt_out o FROM leads WHERE id=?").get(L2).o, 0);
  assert.equal(W.db.prepare("SELECT COUNT(*) c FROM blocklist").get().c, 0);
  console.log("OK (e) uncontacted lead: no reply, nothing stored, no opt-out/blocklist change");

  // (g-2) authenticated opt-out works for a contacted lead
  r = await hook(baseW, dig(L3), "parar", { headers: { "x-webhook-secret": SECRET } });
  assert.equal(r.status, 200);
  assert.equal(W.db.prepare("SELECT opt_out o FROM leads WHERE id=?").get(L3).o, 1, "authenticated opt-out applies");
  assert.ok(W.db.prepare("SELECT COUNT(*) c FROM blocklist").get().c >= 1);
  console.log("OK (g) forged opt-out blocked; authenticated opt-out for contacted lead works");

  // (h) startup gate for webhook secret
  assert.throws(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: TOKEN, enableEvolutionWebhook: true, webhookSecret: "" }), /WEBHOOK_SECRET/);
  assert.throws(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: TOKEN, enableEvolutionWebhook: true, webhookSecret: "curto" }), /WEBHOOK_SECRET/);
  assert.doesNotThrow(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: TOKEN, enableEvolutionWebhook: true, webhookSecret: SECRET }));
  assert.doesNotThrow(() => assertSafeStartup({ allowRealSend: true, dashboardAuthToken: TOKEN, enableEvolutionWebhook: false, webhookSecret: "" }), "Baileys must still start with webhook disabled");
  const rs = spawnSync(process.execPath, [serverPath], {
    cwd: emptyCwd,
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, ALLOW_REAL_WHATSAPP_SEND: "true", DASHBOARD_AUTH_TOKEN: TOKEN, ENABLE_EVOLUTION_WEBHOOK: "true", WEBHOOK_SECRET: "", WHATSAPP_PROVIDER: "mock", PORT: "8799", AUTOMATION_DB_PATH: path.join(TMP, "never2.db") },
  });
  assert.equal(rs.status, 1);
  assert.match(rs.stderr, /WEBHOOK_SECRET/);
  assert.equal(fs.existsSync(path.join(TMP, "never2.db")), false);
  console.log("OK (h) startup refused: real send + Evolution webhook enabled without strong WEBHOOK_SECRET");

  // ===== Round 3: Anti-CSRF (Origin/Host), Content-Type 415, Bearer-only auth =====
  // 1) ?token= query string rejected (401), Bearer accepted (200)
  const qTokenRes = await fetch(`${baseA}/api/status?token=${TOKEN}`);
  assert.equal(qTokenRes.status, 401, "?token= query string must be rejected");
  const bearerRes = await fetch(`${baseA}/api/status`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(bearerRes.status, 200, "Authorization: Bearer must succeed");
  console.log("OK (r3-1) ?token= query string rejected (401); Bearer header accepted (200)");

  // 2) External Origin rejected (403); local Origin with matching port accepted (200)
  const portA = new URL(baseA).port;
  for (const badOrigin of ["https://evil.example", `http://127.0.0.1:9999`, "null"]) {
    const oRes = await fetch(`${baseA}/api/status`, {
      headers: { Authorization: `Bearer ${TOKEN}`, Origin: badOrigin },
    });
    assert.equal(oRes.status, 403, `Origin ${badOrigin} must be rejected with 403`);
  }
  const okOriginRes = await fetch(`${baseA}/api/status`, {
    headers: { Authorization: `Bearer ${TOKEN}`, Origin: `http://localhost:${portA}` },
  });
  assert.equal(okOriginRes.status, 200, "matching localhost Origin must be allowed");

  // Non-local Host header rejected (403)
  const badHostStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port: Number(portA), path: "/api/status", method: "GET", headers: { Host: `rebind.evil:${portA}`, Authorization: `Bearer ${TOKEN}` } },
      (res) => { res.resume(); resolve(res.statusCode); }
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(badHostStatus, 403, "non-local Host header must be rejected with 403");
  console.log("OK (r3-2) external Origin & non-local Host rejected (403); local Origin allowed");

  // 3) Invalid Content-Type on POST/PUT/DELETE with body -> 415
  for (const m of ["POST", "PUT", "DELETE"]) {
    const ctRes = await fetch(`${baseA}/api/automation/pause`, {
      method: m,
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "text/plain" },
      body: "{}",
    });
    assert.equal(ctRes.status, 415, `${m} with text/plain body must return 415`);
  }
  const okCtRes = await fetch(`${baseA}/api/automation/resume`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json; charset=utf-8" },
    body: "{}",
  });
  assert.equal(okCtRes.status, 200, "POST with application/json; charset=utf-8 must succeed");
  console.log("OK (r3-3) non-JSON POST/PUT/DELETE with body rejected (415); application/json allowed");

  // ===== Round 4: Demo JSON-LD XSS escaping + /demos/ CSP sandbox isolation =====
  const E = makeWorkspace("wsDemos");
  fs.cpSync(path.join(ROOT, "templates"), path.join(E.ws, "templates"), { recursive: true });
  fs.cpSync(path.join(ROOT, "automation", "assets"), path.join(E.ws, "automation", "assets"), { recursive: true });

  const xssBarberName = "Barbearia </script><script>alert(1)</script> Teste";
  const xssDeliveryName = "Pizzaria </script><script>alert(1)</script> Teste";
  upsertLead(E.db, {
    id: "xss-barber-1",
    place_id: "xss-p1",
    nome: xssBarberName,
    cidade: "Paulista",
    bairro: "Janga",
    estado: "PE",
    subnicho: "Barbearia",
    niche: "barbearia",
    whatsapp_digits: "5581999994001",
    stage: "qualificado",
    qualified: 1,
  });
  upsertLead(E.db, {
    id: "xss-delivery-1",
    place_id: "xss-p2",
    nome: xssDeliveryName,
    cidade: "Paulista",
    bairro: "Janga",
    estado: "PE",
    subnicho: "Pizzaria",
    niche: "delivery",
    whatsapp_digits: "5581999994002",
    stage: "qualificado",
    qualified: 1,
  });

  const demoB = await buildDemoForLead({ db: E.db, workspaceRoot: E.ws, leadId: "xss-barber-1", playbook: E.playbook });
  const demoD = await buildDemoForLead({ db: E.db, workspaceRoot: E.ws, leadId: "xss-delivery-1", playbook: E.playbook });
  assert.equal(demoB.ok, true);
  assert.equal(demoD.ok, true);

  for (const [label, dir, expectedName] of [
    ["barbearia", demoB.dir, xssBarberName],
    ["delivery", demoD.dir, xssDeliveryName],
  ]) {
    const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(ldBlocks.length, 1, `${label} must have exactly 1 intact ld+json script block`);
    assert.equal(ldBlocks[0][1].includes("</script>"), false, `${label} ld+json must not contain raw </script>`);
    assert.equal(ldBlocks[0][1].includes("<"), false, `${label} ld+json must escape all < as \\u003c`);
    const parsedLd = JSON.parse(ldBlocks[0][1]);
    assert.equal(parsedLd.name, expectedName, `${label} ld+json must parse back to exact original name`);
  }
  console.log("OK (r4-1..3) JSON-LD escapes < across all occurrences and preserves valid JSON data");

  const baseE = await startServer(E, { token: TOKEN, provider: new MockWhatsAppProvider() });
  const slugB = path.basename(demoB.dir);
  const demoHtmlRes = await fetch(`${baseE}/demos/${slugB}/`);
  assert.equal(demoHtmlRes.status, 200);
  const csp = demoHtmlRes.headers.get("content-security-policy") || "";
  assert.match(csp, /\bsandbox\b/);
  assert.match(csp, /\ballow-scripts\b/);
  assert.match(csp, /\ballow-popups\b/);
  assert.doesNotMatch(csp, /\ballow-same-origin\b/);
  assert.equal(demoHtmlRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(demoHtmlRes.headers.get("x-frame-options"), "DENY");
  assert.equal(demoHtmlRes.headers.get("referrer-policy"), "no-referrer");
  console.log("OK (r4-4..5) /demos/ HTML has CSP sandbox (allow-scripts allow-popups, no allow-same-origin) + SECURITY_HEADERS");

  for (const [assetPath, ctMatch] of [
    [`/demos/${slugB}/styles.css`, /text\/css/],
    [`/demos/${slugB}/script.js`, /application\/javascript/],
    [`/demos/${slugB}/demo-config.js`, /application\/javascript/],
    [`/demos/${slugB}/assets/hero-bg.jpg`, /image\/jpeg/],
  ]) {
    const aRes = await fetch(`${baseE}${assetPath}`);
    assert.equal(aRes.status, 200, `${assetPath} must return 200`);
    assert.match(aRes.headers.get("content-type") || "", ctMatch);
  }
  const dashOk = await fetch(`${baseE}/`);
  assert.equal(dashOk.status, 200);
  assert.equal((await fetch(`${baseE}/api/status`)).status, 401);
  assert.equal((await fetch(`${baseE}/api/status`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 200);
  console.log("OK (r4-6..7) demo CSS/JS/images served (200); dashboard & Bearer-protected APIs work");

  const browserPath = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((p) => fs.existsSync(p));
  assert.ok(browserPath, "Local Chromium/Chrome/Edge must be available for real browser isolation test");
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${baseE}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate((t) => localStorage.setItem("dashboardAuthToken", t), TOKEN);
    assert.equal(await page.evaluate(() => localStorage.getItem("dashboardAuthToken")), TOKEN);

    await page.goto(`${baseE}/demos/${slugB}/`, { waitUntil: "load" });
    const browserCheck = await page.evaluate(() => {
      let storageError = "";
      let leakedToken = null;
      try {
        leakedToken = window.localStorage.getItem("dashboardAuthToken");
      } catch (err) {
        storageError = err?.name || String(err);
      }
      const heroImg = document.querySelector(".hero-bg-img");
      return {
        origin: window.origin,
        storageError,
        leakedToken,
        hasDemoConfig: Boolean(window.DEMO_CONFIG && window.DEMO_CONFIG.nome),
        stylesheetCount: document.styleSheets.length,
        heroImgLoaded: Boolean(heroImg && heroImg.complete && heroImg.naturalWidth > 0),
        alertRan: Boolean(window.__xssAlertRan),
      };
    });
    assert.equal(browserCheck.origin, "null", "sandboxed demo must have opaque null origin");
    assert.equal(browserCheck.leakedToken, null, "demo must never read dashboardAuthToken");
    assert.equal(browserCheck.storageError, "SecurityError", "localStorage access must throw SecurityError");
    assert.equal(browserCheck.hasDemoConfig, true, "demo JS must execute normally");
    assert.ok(browserCheck.stylesheetCount >= 1, "demo CSS must load normally");
    assert.equal(browserCheck.heroImgLoaded, true, "demo images must load normally");
    assert.equal(browserCheck.alertRan, false);
    console.log("OK (r4-browser) real browser confirmed opaque origin, SecurityError on localStorage, assets/JS working");
  } finally {
    await browser.close();
  }

  console.log("ALL SECURITY TESTS PASSED");
} finally {
  for (const s of servers) await new Promise((r) => s.close(r));
  for (const d of dbs) {
    try {
      d.close();
    } catch {}
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}

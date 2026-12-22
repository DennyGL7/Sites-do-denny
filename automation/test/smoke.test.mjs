import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addMessage,
  addToBlocklist,
  detectLeadNiche,
  getAutomationSettings,
  getLeadById,
  getMessages,
  initDb,
  isBarbershopLead,
  isDeliveryLead,
  isLandingLead,
  isSupportedLead,
  isValidBrMobilePhone,
  listAuditLogs,
  listBlocklist,
  listHandoffs,
  listLeads,
  normalizeNiche,
  recordProspectingRun,
  syncLeadsFromJson,
  syncResolvedWhatsAppToLeadsJson,
  updateLeadState,
  upsertLead,
  VALID_NICHES,
} from "../src/db.mjs";
import sharp from "sharp";
import {
  buildAccentPaletteFromHex,
  contrastRatio,
  extractBrandAccentFromBuffer,
} from "../src/brand-assets.mjs";
import { buildBrandThemeCss } from "../src/builders/shared.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { buildDeliveryDemoForLead } from "../src/builders/delivery.mjs";
import { buildLandingDemoForLead } from "../src/builders/landing.mjs";
import {
  buildDemoForLead,
  detectLandingSegment,
  filterServicesForLead,
  publishDemoToCloudflarePages,
  replaceDemoUrlInProposal,
} from "../src/demo-builder.mjs";
import {
  buildPersonalizedProposal,
  closeLeadOutcome,
  generateCopywriterMessage,
  generateNegotiationDecision,
  handleIncomingMessage,
  listAgentSkills,
  loadAgentSkill,
  loadPlaybook,
  refreshPendingProposals,
  sendManualMessage,
  startLeadOutreach,
  validateAgentReply,
  validateCopywriterMessage,
} from "../src/negotiator.mjs";
import {
  buildMapsQueries,
  detectCaptchaOrBlock,
  extractPlaceIdFromUrl,
  isClosedStatusText,
  parseBrazilAddress,
  parseRatingAndReviews,
  resolveChromiumExecutablePath,
} from "../src/maps-scraper.mjs";
import { computeRandomAutoDelaySeconds, runPipelineTick, runProspectBuildAndPublishBatch } from "../src/pipeline.js";
import {
  classifyWhatsAppAuditRisk,
  evaluateProspectCandidate,
  isAggregatorOrMissingSite,
  runProspectingBatch,
} from "../src/prospector.mjs";
import { createAutomationServer } from "../src/server.mjs";
import {
  BaileysWhatsAppProvider,
  buildBrWhatsAppCandidates,
  createWhatsAppProvider,
  MockWhatsAppProvider,
  parseBaileysMessage,
  parseEvolutionWebhook,
} from "../src/whatsapp-provider.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-smoke-"));
const DB_PATH = path.join(TMP_DIR, "test.db");

// Prepare an isolated temp workspace copy for demo generation tests
const TMP_WS = path.join(TMP_DIR, "ws");
fs.mkdirSync(path.join(TMP_WS, "templates", "barbearia-padrao"), { recursive: true });
fs.mkdirSync(path.join(TMP_WS, "templates", "delivery-padrao"), { recursive: true });
fs.mkdirSync(path.join(TMP_WS, "templates", "landing-padrao"), { recursive: true });
fs.mkdirSync(path.join(TMP_WS, "sites", "barbearia-matheus-correia"), { recursive: true });
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"),
  path.join(TMP_WS, "templates", "barbearia-padrao", "styles.css")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"),
  path.join(TMP_WS, "templates", "barbearia-padrao", "script.js")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "delivery-padrao", "styles.css"),
  path.join(TMP_WS, "templates", "delivery-padrao", "styles.css")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "delivery-padrao", "script.js"),
  path.join(TMP_WS, "templates", "delivery-padrao", "script.js")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "landing-padrao", "styles.css"),
  path.join(TMP_WS, "templates", "landing-padrao", "styles.css")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "templates", "landing-padrao", "script.js"),
  path.join(TMP_WS, "templates", "landing-padrao", "script.js")
);
fs.mkdirSync(path.join(TMP_WS, "automation", "assets", "ai-delivery"), { recursive: true });
for (const imgName of fs.readdirSync(path.join(WORKSPACE_ROOT, "automation", "assets", "ai-delivery"))) {
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "automation", "assets", "ai-delivery", imgName),
    path.join(TMP_WS, "automation", "assets", "ai-delivery", imgName)
  );
}
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "sites", "barbearia-matheus-correia", "index.html"),
  path.join(TMP_WS, "sites", "barbearia-matheus-correia", "index.html")
);
fs.copyFileSync(
  path.join(WORKSPACE_ROOT, "sites", "barbearia-matheus-correia", "dossie.md"),
  path.join(TMP_WS, "sites", "barbearia-matheus-correia", "dossie.md")
);
fs.mkdirSync(path.join(TMP_WS, "automation", "assets", "ai-barber"), { recursive: true });
for (const imgName of ["hero-1.jpg", "hero-2.jpg", "ritual-1.jpg", "ritual-2.jpg", "shop-1.jpg", "products-1.jpg", "barber-1.jpg", "barber-2.jpg"]) {
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "automation", "assets", "ai-barber", imgName),
    path.join(TMP_WS, "automation", "assets", "ai-barber", imgName)
  );
}

fs.mkdirSync(path.join(TMP_WS, "prospects"), { recursive: true });
const FIXTURE_LEADS = {
  projeto: "Fabrica de Sites Locais - Fixture Smoke",
  regioes_permitidas: ["Abreu e Lima", "Igarassu", "Paulista"],
  atualizado_em: "2026-12-11",
  leads: [
    {
      id: "barbearia-matheus-correia",
      nome: "Barbearia Matheus Correia",
      cidade: "Abreu e Lima",
      bairro: "Centro",
      estado: "PE",
      endereco: "Rua Capitão José Primo, 351 - Centro, Abreu e Lima - PE",
      nicho: "Beleza",
      subnicho: "Barbearia",
      niche: "barbearia",
      whatsapp: "+5581986624671",
      status: "piloto_pronto",
      site_proprio: false,
    },
    {
      id: "moraes-burger-e-espetinho",
      nome: "Moraes Burger e Espetinho",
      cidade: "Abreu e Lima",
      bairro: "Timbó",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Hamburgueria e Espetinho",
      niche: "delivery",
      whatsapp: "+5581991669071",
      status: "fila",
      site_proprio: false,
    },
    {
      id: "fernanda-gleice-nails",
      nome: "Fernanda Gleice Nails",
      cidade: "Igarassu",
      bairro: "Centro",
      estado: "PE",
      nicho: "Beleza",
      subnicho: "Unhas, Maquiagem e Sobrancelhas",
      whatsapp: "+5581997578620",
      status: "fila",
      site_proprio: false,
    },
    {
      id: "doces-da-duda",
      nome: "Doces da Duda",
      cidade: "Igarassu",
      bairro: "Tabatinga",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Doceria e Sobremesas",
      whatsapp: "+5581973456116",
      status: "fila",
      site_proprio: false,
    },
    {
      id: "don-joao-barbershop",
      nome: "Don João BarberShop",
      cidade: "Paulista",
      bairro: "Centro",
      estado: "PE",
      nicho: "Beleza",
      subnicho: "Barbearia",
      niche: "barbearia",
      whatsapp: "+5581995260274",
      status: "fila",
      site_proprio: false,
    },
    {
      id: "vaca-burguer",
      nome: "Vaca Burguer",
      cidade: "Paulista",
      bairro: "Nossa Senhora do Ó",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Hamburgueria Artesanal na Brasa",
      niche: "delivery",
      whatsapp: "+558182102076",
      status: "fila",
      site_proprio: false,
    },
    {
      id: "pai-filho-barbearia-cortes",
      nome: "Pai & Filho Barbearia Cortes",
      cidade: "Abreu e Lima",
      bairro: "Timbó",
      estado: "PE",
      nicho: "Beleza",
      subnicho: "Barbearia",
      niche: "barbearia",
      whatsapp: "+5581984102763",
      status: "site_pronto",
      site_proprio: false,
    },
    {
      id: "pizzaria-a-napolitana",
      nome: "Pizzaria A Napolitana",
      cidade: "Abreu e Lima",
      bairro: "Caetés I",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Pizzaria",
      niche: "delivery",
      whatsapp: "+5581981669274",
      status: "site_pronto",
      site_proprio: false,
    },
    {
      id: "ferreira-restaurante-e-pizzaria",
      nome: "Ferreira Restaurante e Pizzaria",
      cidade: "Abreu e Lima",
      bairro: "BR101",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Restaurante",
      niche: "delivery",
      whatsapp: "+5581987076261",
      status: "site_pronto",
      site_proprio: false,
    },
    {
      id: "robinho-pizza",
      nome: "Robinho pizza",
      cidade: "Abreu e Lima",
      bairro: "Caetés II",
      estado: "PE",
      nicho: "Alimentacao",
      subnicho: "Pizzaria",
      niche: "delivery",
      whatsapp: "+5581989670724",
      status: "site_pronto",
      site_proprio: false,
    },
  ],
};
fs.writeFileSync(path.join(TMP_WS, "prospects", "leads.json"), JSON.stringify(FIXTURE_LEADS, null, 2), "utf8");

let db;
let server;
// Fixture: simulates a previously sent (approved) commercial outreach; incoming messages from
// leads without any outbound message are ignored by design (security round 2).
const markContacted = (leadId) =>
  addMessage(db, { lead_id: leadId, direction: "out", body: "(fixture) abordagem comercial previa", author: "Denny" });
const originalFetch = globalThis.fetch;

try {
  db = initDb(DB_PATH);
  const leadsJsonPath = path.join(TMP_WS, "prospects", "leads.json");
  const playbookPath = path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json");
  const playbook = loadPlaybook(playbookPath);

  // 1. Verify revised commercial offer (no 397 package, dominio_incluso=false)
  assert.equal(playbook.oferta.preco_site_brl, 297);
  assert.equal(playbook.oferta.dominio_incluso, false);
  assert.equal(playbook.oferta.hospedagem_inclusa, true);
  assert.equal(playbook.oferta.piso_minimo_pix_brl, 250);
  assert.equal(playbook.oferta.pacote_presenca_local_brl, undefined);
  assert.equal(playbook.oferta.alteracao_avulsa_brl, 30);
  assert.equal(playbook.oferta.mensalidade_opcional_brl, 60);
  assert.equal(playbook.oferta.alteracoes_gratis_na_compra, 2);

  // 2. Strict barbershop filter + auto-proposal + demo_url on pilot
  assert.equal(isBarbershopLead({ nome: "Don João BarberShop", subnicho: "Barbearia" }), true);
  assert.equal(isBarbershopLead({ nome: "Moraes Burger e Espetinho", subnicho: "Hamburgueria" }), false);
  assert.equal(isBarbershopLead({ nome: "Fernanda Gleice Nails", subnicho: "Unhas" }), false);

  const syncRes = syncLeadsFromJson(db, leadsJsonPath, TMP_WS, {
    playbook,
    buildProposalFn: buildPersonalizedProposal,
  });
  assert.ok(syncRes.total >= 6);
  assert.ok(syncRes.inserted >= 2, "Only barbershops should be imported");
  assert.equal(syncRes.skipped_non_barbershop, 4, "Non-barbershop leads must be filtered out");

  const pilot = getLeadById(db, "barbearia-matheus-correia");
  assert.ok(pilot, "Pilot lead should exist");
  assert.equal(pilot.stage, "site_pronto");
  assert.equal(pilot.demo_url, "/demos/barbearia-matheus-correia/");
  assert.equal(pilot.proposal_status, "pendente_aprovacao");
  assert.match(pilot.proposal_text, /Meu nome é Denny/);
  assert.match(pilot.proposal_text, /criação de páginas web/);
  assert.match(pilot.proposal_text, /Barbearia Matheus Correia/);
  assert.doesNotMatch(pilot.proposal_text, /\/demos\/|https?:\/\//i, "1st cold message must NOT include demo link");
  assert.doesNotMatch(pilot.proposal_text, /R\$|297|equipe do|Abreu e Lima|Centro/i);

  // 3. Prospecting simulation batch (5-10/day)
  addToBlocklist(db, {
    whatsapp_digits: "5581900001005",
    nome: "Corte Fino Igarassu (Simulação)",
    reason: "recusa_previa",
  });

  const prospectRes = await runProspectingBatch({
    db,
    playbook,
    mode: "simulacao",
    limit: 10,
  });
  assert.equal(prospectRes.ok, true);
  assert.equal(prospectRes.qualifiedCount, 10);
  assert.ok(prospectRes.skippedUnqualified >= 2);
  assert.ok(prospectRes.skippedBlocklist >= 1);

  const capRes = await runProspectingBatch({ db, playbook, mode: "simulacao", limit: 5 });
  assert.equal(capRes.ok, false);
  assert.equal(capRes.error, "daily_prospect_limit_reached");

  // 4. Demo builder for qualified barbershop (and rejection for unqualified)
  const demoRes = await buildDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    leadId: "sim-barbearia-imperial-abreu",
    playbook,
  });
  assert.equal(demoRes.ok, true);
  assert.equal(demoRes.demoUrl, "/demos/demo-sim-barbearia-imperial-abreu/");
  const generatedHtml = fs.readFileSync(path.join(demoRes.dir, "index.html"), "utf8");
  assert.match(generatedHtml, /DEMONSTRAÇÃO NÃO OFICIAL/);
  assert.ok(fs.existsSync(path.join(demoRes.dir, "_headers")));
  assert.ok(fs.existsSync(path.join(demoRes.dir, ".assetsignore")));
  assert.ok(fs.existsSync(path.join(demoRes.dir, "cloudflare.config.ts")));
  const cfConfigText = fs.readFileSync(path.join(demoRes.dir, "cloudflare.config.ts"), "utf8");
  assert.match(cfConfigText, /workersDev:\s*true/);

  // 5. Proposal approval gate & follow-up cap
  const provider = new MockWhatsAppProvider();
  const config = {
    rootDir: TMP_WS,
    port: 0,
    prospectMode: "simulacao",
    geminiApiKey: "",
    geminiModel: "gemini-2.5-flash",
    handoffWhatsApp: "5581999990000",
    webhookSecret: "smoke-webhook-secret-0123456789",
    enableEvolutionWebhook: true,
    leadsJsonPath,
    playbookPath,
  };

  const blockedByApproval = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "barbearia-matheus-correia",
    force: true,
  });
  assert.equal(blockedByApproval.ok, false);
  assert.equal(blockedByApproval.error, "proposal_not_approved");

  updateLeadState(db, "barbearia-matheus-correia", {
    proposal_status: "aprovada",
    proposal_approved_at: new Date().toISOString(),
  });

  const outreach = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "barbearia-matheus-correia",
    force: true,
    skipCooldown: true,
  });
  assert.equal(outreach.ok, true);
  assert.match(outreach.text, /Meu nome é Denny/);
  assert.doesNotMatch(outreach.text, /R\$|297/);

  const followup1 = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "barbearia-matheus-correia",
    force: true,
    skipCooldown: true,
  });
  assert.equal(followup1.ok, true);

  const followupBlocked = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "barbearia-matheus-correia",
    force: true,
    skipCooldown: true,
  });
  assert.equal(followupBlocked.ok, false);
  assert.equal(followupBlocked.error, "max_followups_reached");

  // 6. Negotiation guardrails & mocked Gemini API (x-goog-api-key header + validation)
  assert.equal(validateAgentReply("Site por R$ 297 com hospedagem gratuita na Cloudflare e alterações R$ 30.", playbook, "Quanto custa?").valid, true);
  assert.equal(validateAgentReply("Site por R$ 297; depois R$ 30 por alteração ou R$ 60/mês opcional.", playbook, "Quanto custa?").valid, true);
  assert.equal(validateAgentReply("Site por R$ 297 com domínio incluso!", playbook, "Quanto custa?").valid, false);
  assert.equal(validateAgentReply("Temos pacote por R$ 397.", playbook, "Quanto custa?").valid, false);
  assert.equal(validateAgentReply("Faço por R$ 150 hoje!", playbook, "Quanto custa?").valid, false);
  assert.equal(validateAgentReply("Consigo por R$ 250 com desconto!", playbook, "Quanto custa?").valid, false);
  assert.equal(validateAgentReply("Consigo por R$ 250 no Pix.", playbook, "Achei caro, tem desconto?").valid, true);

  let capturedHeaderKey = "";
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      capturedHeaderKey = init?.headers?.["x-goog-api-key"] || "";
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      action: "reply",
                      reply: "O Site Profissional sai por R$ 297 em pagamento único com hospedagem gratuita na Cloudflare inclusa e domínio próprio opcional.",
                      summary: "Resposta via Gemini validada.",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return originalFetch(url, init);
  };

  const geminiDecision = await generateNegotiationDecision({
    db,
    lead: pilot,
    dossie: "",
    playbook,
    history: [],
    incomingText: "Quanto custa?",
    geminiApiKey: "fake-test-key",
    geminiModel: "gemini-2.5-flash",
  });
  assert.equal(capturedHeaderKey, "fake-test-key", "Gemini key must be sent in x-goog-api-key header");
  assert.equal(geminiDecision.aiSource, "gemini");
  assert.match(geminiDecision.reply, /297/);
  globalThis.fetch = originalFetch;

  // 7. Handoff, manual takeover & sale closing
  const parsedReply = parseEvolutionWebhook({
    event: "messages.upsert",
    data: {
      key: { remoteJid: "5581986624671@s.whatsapp.net", fromMe: false, id: "MSG-CLOSE-001" },
      message: { conversation: "Gostei, quero fechar, manda o Pix" },
    },
  });
  const closeOutcome = await handleIncomingMessage({
    db,
    provider,
    playbook,
    config,
    workspaceRoot: TMP_WS,
    incoming: parsedReply,
  });
  assert.equal(closeOutcome.action, "handoff");
  assert.equal(listHandoffs(db).length, 1);

  const manualRes = await sendManualMessage({
    db,
    provider,
    leadId: "barbearia-matheus-correia",
    text: "Olá Matheus, segue o Pix!",
  });
  assert.equal(manualRes.ok, true);

  const winRes = closeLeadOutcome({
    db,
    leadId: "barbearia-matheus-correia",
    outcome: "venda_concluida",
    valueBrl: 297,
  });
  assert.equal(winRes.lead.stage, "venda_concluida");

  // 8. Opt-out adds to blocklist
  updateLeadState(db, "don-joao-barbershop", { proposal_status: "aprovada" });
  markContacted("don-joao-barbershop");
  const optOutOutcome = await handleIncomingMessage({
    db,
    provider,
    playbook,
    config,
    workspaceRoot: TMP_WS,
    incoming: { phone: "5581995260274", text: "Não tenho interesse, pode parar", msgId: "MSG-OPTOUT-1" },
  });
  assert.equal(optOutOutcome.action, "opt_out");
  assert.ok(listBlocklist(db).some((b) => b.slug === "don-joao-barbershop"));

  // 9. Circuit breaker auto-pause after 3 errors
  const failingProvider = {
    mode: "mock",
    healthCheck: async () => ({ ok: true, mode: "mock", state: "simulated" }),
    sendText: async () => {
      throw new Error("Simulated timeout");
    },
  };
  updateLeadState(db, "sim-barbearia-imperial-abreu", { proposal_status: "aprovada" });
  for (let i = 0; i < 3; i += 1) {
    await startLeadOutreach({
      db,
      provider: failingProvider,
      playbook,
      workspaceRoot: TMP_WS,
      leadId: "sim-barbearia-imperial-abreu",
      force: true,
      skipCooldown: true,
    });
  }
  assert.equal(getAutomationSettings(db).globalPaused, true);
  assert.ok(listAuditLogs(db).some((l) => l.category === "circuit_breaker"));

  // 10. HTTP server + static demo preview + security block on dossie.md
  assert.equal(isAggregatorOrMissingSite(null), true);
  assert.equal(isAggregatorOrMissingSite("https://barbeariapropria.com.br"), false);

  server = createAutomationServer({ config, db, provider, playbook });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const homeRes = await fetch(`${baseUrl}/`);
  assert.equal(homeRes.status, 200);
  assert.match(await homeRes.text(), /btn-view-demo/);

  const demoHttpRes = await fetch(`${baseUrl}/demos/demo-sim-barbearia-imperial-abreu/`);
  assert.equal(demoHttpRes.status, 200);
  assert.match(await demoHttpRes.text(), /DEMONSTRAÇÃO NÃO OFICIAL/);

  const blockedDossieRes = await fetch(`${baseUrl}/demos/demo-sim-barbearia-imperial-abreu/dossie.md`);
  assert.equal(blockedDossieRes.status, 404, "Internal dossie.md must not be served publicly");

  await fetch(`${baseUrl}/api/automation/resume`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  markContacted("sim-navalha-ouro-igarassu");
  const whRes = await fetch(`${baseUrl}/webhook/evolution`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": config.webhookSecret },
    body: JSON.stringify({
      event: "messages.upsert",
      data: {
        key: { remoteJid: "5581900001002@s.whatsapp.net", fromMe: false, id: "WH-HTTP-1" },
        message: { conversation: "Tem mensalidade?" },
      },
    }),
  });
  assert.equal(whRes.status, 200);
  const whJson = await whRes.json();
  assert.equal(whJson.ok, true);
  assert.equal(whJson.action, "reply");
  assert.match(whJson.reply, /297/);
  assert.ok(getMessages(db, "sim-navalha-ouro-igarassu").length >= 2);

  // 11. Global 45s anti-blocking cooldown across leads
  updateLeadState(db, "sim-barbearia-janga-paulista", { proposal_status: "aprovada" });
  updateLeadState(db, "sim-dom-rafa-caetes", { proposal_status: "aprovada" });
  const firstSend = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "sim-barbearia-janga-paulista",
    force: true,
    skipCooldown: true,
  });
  assert.equal(firstSend.ok, true);

  const secondSendImmediate = await startLeadOutreach({
    db,
    provider,
    playbook,
    workspaceRoot: TMP_WS,
    leadId: "sim-dom-rafa-caetes",
    force: true,
    skipCooldown: false,
  });
  assert.equal(secondSendImmediate.ok, false);
  assert.equal(secondSendImmediate.error, "cooldown_active");

  // 12. parseBaileysMessage & ALLOW_REAL_WHATSAPP_SEND=false safety lock on BaileysWhatsAppProvider
  const directMsg = parseBaileysMessage({
    key: { remoteJid: "5581986624671@s.whatsapp.net", fromMe: false, id: "B-1" },
    message: { conversation: "Oi, gostei do site" },
  });
  assert.equal(directMsg.ignore, false);
  assert.equal(directMsg.phone, "5581986624671");

  const altJidMsg = parseBaileysMessage({
    key: { remoteJid: "123456@lid", remoteJidAlt: "5581995260274@s.whatsapp.net", fromMe: false, id: "B-2" },
    message: { extendedTextMessage: { text: "Quanto custa?" } },
  });
  assert.equal(altJidMsg.ignore, false);
  assert.equal(altJidMsg.phone, "5581995260274");

  assert.equal(
    parseBaileysMessage({ key: { remoteJid: "5581986624671@s.whatsapp.net", fromMe: true }, message: { conversation: "x" } }).reason,
    "from_me"
  );
  assert.equal(
    parseBaileysMessage({ key: { remoteJid: "120363000@g.us", fromMe: false }, message: { conversation: "x" } }).reason,
    "non_direct_chat"
  );

  const guardedBaileys = createWhatsAppProvider({
    whatsappProvider: "baileys",
    baileysAuthDir: path.join(TMP_DIR, "auth_info_test"),
    allowRealSend: false,
  });
  assert.ok(guardedBaileys instanceof BaileysWhatsAppProvider);
  const guardedRes = await guardedBaileys.sendText("5581900001003", "Teste travado");
  assert.equal(guardedRes.ok, true);
  assert.equal(guardedRes.simulatedGuard, true);

  // 13. /health, /api/whatsapp/qr, /api/config/whatsapp (zero secret exposure), and optional DASHBOARD_AUTH_TOKEN
  const healthRes = await fetch(`${baseUrl}/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.status, "healthy");

  const qrStatusRes = await fetch(`${baseUrl}/api/whatsapp/qr`);
  assert.equal(qrStatusRes.status, 200);
  const qrStatusJson = await qrStatusRes.json();
  assert.equal(qrStatusJson.ok, true);

  config.geminiApiKey = "secret-key-test";
  config.dashboardAuthToken = "dash-secret-999";
  const unauthRes = await fetch(`${baseUrl}/api/config/whatsapp`);
  assert.equal(unauthRes.status, 401);

  const authCfgRes = await fetch(`${baseUrl}/api/config/whatsapp`, {
    headers: { Authorization: "Bearer dash-secret-999" },
  });
  assert.equal(authCfgRes.status, 200);
  const cfgText = await authCfgRes.text();
  assert.equal(cfgText.includes("secret-key-test"), false, "Raw API keys must never be exposed");
  assert.equal(cfgText.includes("dash-secret-999"), false, "Dashboard token must never be exposed");
  const cfgJson = JSON.parse(cfgText);
  assert.equal(cfgJson.ok, true);
  assert.equal(cfgJson.allowRealSend, false);
  assert.equal(cfgJson.geminiConfigured, true);

  // 14. Modular agent skills in .agent/skills/
  const skills = listAgentSkills(WORKSPACE_ROOT);
  assert.equal(skills.length, 4);
  assert.ok(skills.every((s) => s.loaded && s.bytes > 100), "All 4 skill files must be loaded");
  assert.match(loadAgentSkill(WORKSPACE_ROOT, "closer"), /297/);

  // 15. Chained Pipeline (Modo Seguro -> Piloto Automático Total) & 45s-90s delay
  const randDelay = computeRandomAutoDelaySeconds(45, 90);
  assert.ok(randDelay >= 45 && randDelay <= 90, "Auto delay must be between 45 and 90 seconds");

  config.dashboardAuthToken = "";
  config.geminiApiKey = "";
  db.prepare("UPDATE automation_settings SET value = '' WHERE key = 'last_global_outbound_at'").run();

  // In Modo Seguro, Construtor + Copywriter advance lead without auto-sending
  const pipeTick1 = await runPipelineTick({
    db,
    provider,
    playbook,
    config,
    forceBusinessHours: true,
  });
  assert.equal(pipeTick1.ok, true);
  assert.equal(pipeTick1.operationMode, "modo_seguro");
  assert.ok(pipeTick1.actions.some((a) => a.agent === "construtor"));
  assert.ok(!pipeTick1.actions.some((a) => a.agent === "autopilot_dispatch"), "Modo Seguro must never auto-dispatch");

  // Second tick runs Copywriter on the newly built site_pronto lead
  const pipeTick2 = await runPipelineTick({
    db,
    provider,
    playbook,
    config,
    forceBusinessHours: true,
  });
  assert.equal(pipeTick2.ok, true);
  assert.ok(pipeTick2.actions.some((a) => a.agent === "copywriter"));

  // Switch to Piloto Automático Total via HTTP and trigger tick
  const modeRes = await fetch(`${baseUrl}/api/automation/mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "piloto_automatico" }),
  });
  assert.equal(modeRes.status, 200);
  assert.equal((await modeRes.json()).operationMode, "piloto_automatico");

  // Without ★ Pronto (ready_for_sale = 1), Piloto Automático must NOT dispatch
  const tickUnstarredRes = await fetch(`${baseUrl}/api/pipeline/tick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forceBusinessHours: true }),
  });
  assert.equal(tickUnstarredRes.status, 200);
  const tickUnstarredJson = await tickUnstarredRes.json();
  assert.equal(tickUnstarredJson.operationMode, "piloto_automatico");
  assert.ok(!tickUnstarredJson.actions.some((a) => a.agent === "autopilot_dispatch"), "Unstarred lead must not be auto-dispatched");

  // Mark the approved site_pronto lead as ★ Pronto (ready_for_sale = 1)
  db.prepare(
    "UPDATE leads SET ready_for_sale = 1 WHERE stage = 'site_pronto' AND proposal_status = 'aprovada' AND outreach_count = 0"
  ).run();

  const tickHttpRes = await fetch(`${baseUrl}/api/pipeline/tick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forceBusinessHours: true }),
  });
  assert.equal(tickHttpRes.status, 200);
  const tickHttpJson = await tickHttpRes.json();
  assert.equal(tickHttpJson.operationMode, "piloto_automatico");
  assert.ok(tickHttpJson.actions.some((a) => a.agent === "autopilot_dispatch" && a.delaySec >= 45));

  // Immediate second tick must respect 45s-90s window and NOT dispatch another message
  const tickHttpRes2 = await fetch(`${baseUrl}/api/pipeline/tick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forceBusinessHours: true }),
  });
  const tickHttpJson2 = await tickHttpRes2.json();
  assert.ok(!tickHttpJson2.actions.some((a) => a.agent === "autopilot_dispatch"));

  const pipeStatusRes = await fetch(`${baseUrl}/api/pipeline/status`);
  assert.equal(pipeStatusRes.status, 200);
  const pipeStatusJson = await pipeStatusRes.json();
  assert.equal(pipeStatusJson.skills.length, 4);

  // 16. Strict empty websiteUri filter, Cloudflare Pages dry-run staging, and 3-col UI elements
  assert.equal(
    evaluateProspectCandidate(
      { nome: "Barber Real", subnicho: "Barbearia", whatsapp: "+5581999991111", websiteUri: "https://instagram.com/x", business_status: "OPERATIONAL" },
      { niche: "barbearia", strictEmptyWebsite: true }
    ).qualified,
    false
  );
  assert.equal(
    evaluateProspectCandidate(
      { nome: "Barber Real", subnicho: "Barbearia", whatsapp: "+5581999991111", websiteUri: null, business_status: "OPERATIONAL" },
      { niche: "barbearia", strictEmptyWebsite: true }
    ).qualified,
    true
  );

  const pagesDry = await publishDemoToCloudflarePages({
    db,
    workspaceRoot: TMP_WS,
    leadId: "sim-barbearia-imperial-abreu",
    dryRun: true,
  });
  assert.equal(pagesDry.ok, true);
  assert.equal(pagesDry.dossieExcluded, true);
  assert.equal(pagesDry.configExcluded, true);
  assert.ok(pagesDry.stagedFiles.includes("index.html"));
  assert.ok(pagesDry.stagedFiles.includes("_headers"));

  const uiHtml = await (await fetch(`${baseUrl}/`)).text();
  for (const elId of ["test-mode-drawer", "btn-win-297", "btn-win-397", "btn-view-demo", "btn-toggle-pause", "btn-run-batch"]) {
    assert.ok(uiHtml.includes(elId), `Dashboard must include #${elId}`);
  }

  // 17. Free Playwright Google Maps Web scraper helpers, CAPTCHA guard, and batch runner
  assert.equal(resolveChromiumExecutablePath({ PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: "/custom/chrome" }, (p) => p === "/custom/chrome"), "/custom/chrome");
  assert.equal(detectCaptchaOrBlock({ url: "https://www.google.com/sorry/index" }), true);
  assert.equal(detectCaptchaOrBlock({ bodyText: "Detectamos tráfego incomum na sua rede" }), true);
  assert.equal(detectCaptchaOrBlock({ url: "https://www.google.com/maps/search/barbearia", bodyText: "Barbearia Central" }), false);

  const parsedAddr = parseBrazilAddress("Av. Duque de Caxias, 412 - Centro, Abreu e Lima - PE, 53510-000");
  assert.equal(parsedAddr.bairro, "Centro");
  assert.equal(parsedAddr.cidade, "Abreu e Lima");
  assert.equal(parsedAddr.estado, "PE");

  assert.equal(extractPlaceIdFromUrl("https://www.google.com/maps/place/Test/data=!4m6!3m5!1s0x7ab1:0x1234!8m2"), "gmaps-0x7ab1:0x1234");
  assert.equal(isClosedStatusText("Permanentemente fechado"), "CLOSED_PERMANENTLY");
  assert.equal(isClosedStatusText("Aberto agora"), "OPERATIONAL");

  const parsedRating = parseRatingAndReviews("4,8 (64)");
  assert.equal(parsedRating.rating, 4.8);
  assert.equal(parsedRating.review_count, 64);

  const qList = buildMapsQueries({ cities: ["Indaiatuba, SP", "Campinas, SP", "Jundiaí"] });
  assert.deepEqual(qList, [
    "barbearia em Indaiatuba, SP",
    "barbearia em Campinas, SP",
    "barbearia em Jundiaí, SP",
  ]);

  // Reset daily prospect count for clean mocked google_maps_web test
  db.prepare("DELETE FROM prospecting_runs").run();
  db.prepare("DELETE FROM leads WHERE id LIKE 'gmaps-%' OR id LIKE 'barbearia-real-%'").run();

  const mockScraper = async () => ({
    ok: true,
    blockedByCaptcha: false,
    candidates: [
      {
        id: "barbearia-real-com-site",
        place_id: "gmaps-0x1:0x1",
        nome: "Barbearia Real Com Site",
        cidade: "Abreu e Lima",
        bairro: "Centro",
        estado: "PE",
        endereco: "Av. A, 10 - Centro, Abreu e Lima - PE",
        subnicho: "Barbearia",
        whatsapp: "+5581991112201",
        whatsapp_formatado: "(81) 99111-2201",
        websiteUri: "https://instagram.com/barbearia",
        business_status: "OPERATIONAL",
        fonte_dados: "Google Maps Web (Playwright)",
        is_simulated: 0,
      },
      {
        id: "barbearia-real-fechada",
        place_id: "gmaps-0x1:0x2",
        nome: "Barbearia Real Fechada",
        cidade: "Igarassu",
        bairro: "Centro",
        estado: "PE",
        endereco: "Rua B, 20 - Centro, Igarassu - PE",
        subnicho: "Barbearia",
        whatsapp: "+5581991112202",
        whatsapp_formatado: "(81) 99111-2202",
        websiteUri: null,
        business_status: "CLOSED_PERMANENTLY",
        fonte_dados: "Google Maps Web (Playwright)",
        is_simulated: 0,
      },
      {
        id: "barbearia-real-sem-site",
        place_id: "gmaps-0x1:0x3",
        nome: "Barbearia Real Sem Site",
        cidade: "Paulista",
        bairro: "Janga",
        estado: "PE",
        endereco: "Av. C, 30 - Janga, Paulista - PE",
        subnicho: "Barbearia",
        whatsapp: "+5581991112203",
        whatsapp_formatado: "(81) 99111-2203",
        websiteUri: null,
        business_status: "OPERATIONAL",
        rating: 4.9,
        review_count: 35,
        fonte_dados: "Google Maps Web (Playwright)",
        is_simulated: 0,
      },
    ],
  });

  const batchRes = await runProspectBuildAndPublishBatch({
    db,
    playbook,
    config,
    mode: "google_maps_web",
    limit: 5,
    publishCloudflare: false,
    mapsScraperFn: mockScraper,
  });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.qualifiedCount, 1);
  assert.equal(batchRes.builtCount, 1);
  assert.equal(batchRes.results[0].demoUrl, "/demos/demo-barbearia-real-sem-site/");
  const realLead = getLeadById(db, "barbearia-real-sem-site");
  assert.equal(realLead.proposal_status, "pendente_aprovacao");

  const captchaRes = await runProspectingBatch({
    db,
    playbook,
    mode: "google_maps_web",
    limit: 5,
    mapsScraperFn: async () => ({
      ok: false,
      blockedByCaptcha: true,
      error: "captcha_detected",
      message: "CAPTCHA detectado.",
      candidates: [],
    }),
  });
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.blockedByCaptcha, true);

  // 18. Copywriter rules: Denny singular persona, zero city/bairro/price, max 4 paragraphs, Gemini validation & refreshPendingProposals
  const demoLead = {
    id: "pai-filho-barbearia-cortes",
    nome: "Pai & Filho Barbearia Cortes",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    demo_url: "https://demo-pai-filho.pages.dev",
  };
  const validCopy =
    "Olá, tudo bem? Meu nome é Denny.\n\nVi no Google Maps que a Pai & Filho Barbearia Cortes tem excelentes avaliações, mas notei que ainda não há um site ou link próprio para agendamento.\n\nComo trabalho com criação de páginas web focadas em trazer mais clientes para barbearias, montei um rascunho gratuito já com botão direto para o WhatsApp.\n\nPosso te mandar o link aqui pra você dar uma olhada sem compromisso?";
  assert.equal(validateCopywriterMessage(validCopy, demoLead).valid, true);
  assert.equal(validateCopywriterMessage(`${validCopy} https://demo-pai-filho.pages.dev`, demoLead).valid, false);
  assert.equal(validateCopywriterMessage(validCopy.replace("Meu nome é Denny", "Aqui é da equipe do Denny"), demoLead).valid, false);
  assert.equal(validateCopywriterMessage(validCopy.replace("sem compromisso", "por apenas R$ 297"), demoLead).valid, false);
  assert.equal(validateCopywriterMessage(validCopy.replace("no Google Maps", "em Abreu e Lima no Google Maps"), demoLead).valid, false);
  assert.equal(validateCopywriterMessage(`${validCopy}\n\nQuinto parágrafo extra.`, demoLead).valid, false);

  // Barbershop whose official name contains a city name must NOT be rejected
  const cityInNameLead = {
    id: "yatos",
    nome: "Barbearia em Abreu e Lima-Yato's barbearia",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    demo_url: "/demos/demo-yatos/",
  };
  assert.equal(validateCopywriterMessage(buildPersonalizedProposal(cityInNameLead, "", playbook), cityInNameLead).valid, true);

  // Mock Gemini returning city leakage -> must fall back to deterministic template
  globalThis.fetch = async (url) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      message:
                        "Olá pessoal da barbearia em Paulista! Aqui é o Denny de criação de páginas web: https://demo-pai-filho.pages.dev",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return originalFetch(url);
  };
  const guardedCopy = await generateCopywriterMessage({
    db,
    lead: demoLead,
    playbook,
    workspaceRoot: WORKSPACE_ROOT,
    geminiApiKey: "fake-key",
  });
  assert.equal(guardedCopy.source, "template_local");
  assert.match(guardedCopy.text, /^Olá, tudo bem\? Meu nome é Denny\./);
  globalThis.fetch = originalFetch;

  const refreshRes = await refreshPendingProposals({ db, playbook, config });
  assert.equal(refreshRes.ok, true);
  assert.ok(refreshRes.updatedCount >= 1);

  // 19. Matheus Correia blueprint: smart service filter, brand accent color extraction, AI image bank & zero AppBarber
  const baseServices = filterServicesForLead({ nome: "Barbearia Clássica", reviews_text: "Ótimo corte e barba" });
  assert.equal(baseServices.length, 5, "Should only include the 5 base services when no extra clues exist");

  const richServices = filterServicesForLead({
    nome: "Pai & Filho Barbearia Cortes",
    reviews_text: "Fazem platinado, limpeza facial com máscara black e depilação nasal.",
  });
  assert.ok(richServices.some((s) => s.id === "corte-infantil"));
  assert.ok(richServices.some((s) => s.id === "platinado"));
  assert.ok(richServices.some((s) => s.id === "limpeza-facial"));
  assert.ok(richServices.some((s) => s.id === "depilacao"));

  const orangePng = await sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 230, g: 115, b: 20 } },
  })
    .png()
    .toBuffer();
  const extractedPalette = await extractBrandAccentFromBuffer(orangePng);
  assert.ok(extractedPalette?.accent, "Should extract vibrant hue from brand image");

  const monoPng = await sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 24, g: 24, b: 24 } },
  })
    .png()
    .toBuffer();
  assert.equal(await extractBrandAccentFromBuffer(monoPng), null, "Monochrome dark image should return null so fallback palette is used");

  const matheusDemoHtml = fs.readFileSync(path.join(demoRes.dir, "index.html"), "utf8");
  assert.match(matheusDemoHtml, /id="servicos"/);
  assert.match(matheusDemoHtml, /class="t-hero"/);
  assert.match(matheusDemoHtml, /DEMONSTRAÇÃO NÃO OFICIAL/);
  assert.doesNotMatch(matheusDemoHtml, /AppBarber/i);
  assert.ok(fs.existsSync(path.join(demoRes.dir, "brand-theme.css")));
  assert.match(fs.readFileSync(path.join(demoRes.dir, "brand-theme.css"), "utf8"), /--brand-accent:/);
  assert.ok(fs.existsSync(path.join(demoRes.dir, "assets", "hero-bg.jpg")));

  // 20. /api/demos/:slug/deploy, replaceDemoUrlInProposal, #btn-deploy-demo & upsertLead HTTPS protection
  const replacedFromRel = replaceDemoUrlInProposal(
    "Veja seu rascunho:\n👉 /demos/demo-pai-filho-barbearia-cortes/",
    { projectName: "demo-pai-filho-barbearia-cortes", publicUrl: "https://demo-pai-filho-barbearia-cortes.pages.dev" }
  );
  assert.match(replacedFromRel, /https:\/\/demo-pai-filho-barbearia-cortes\.pages\.dev/);
  assert.doesNotMatch(replacedFromRel, /\/demos\//);

  const replacedFromHash = replaceDemoUrlInProposal(
    "Veja: https://abc123.demo-x.pages.dev",
    { projectName: "demo-x", publicUrl: "https://demo-x.pages.dev" }
  );
  assert.equal(replacedFromHash, "Veja: https://demo-x.pages.dev");

  const deployDryRes = await fetch(`${baseUrl}/api/demos/demo-sim-barbearia-imperial-abreu/deploy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dryRun: true }),
  });
  assert.equal(deployDryRes.status, 200);
  const deployDryJson = await deployDryRes.json();
  assert.equal(deployDryJson.ok, true);
  assert.equal(deployDryJson.projectName, "demo-sim-barbearia-imperial-abreu");

  assert.ok(uiHtml.includes("btn-deploy-demo"), "Dashboard must include #btn-deploy-demo next to #btn-view-demo");

  updateLeadState(db, "barbearia-matheus-correia", {
    demo_status: "publicada",
    demo_url: "https://demo-barbearia-matheus-correia.pages.dev",
  });
  syncLeadsFromJson(db, leadsJsonPath, TMP_WS, { playbook, buildProposalFn: buildPersonalizedProposal });
  const preservedAfterSync = getLeadById(db, "barbearia-matheus-correia");
  assert.equal(preservedAfterSync.demo_url, "https://demo-barbearia-matheus-correia.pages.dev");
  assert.equal(preservedAfterSync.demo_status, "publicada");

  // 21. Strict BR mobile validation, Baileys onWhatsApp verification & /api/leads/audit-whatsapp
  assert.equal(isValidBrMobilePhone("5581986624671"), true);
  assert.equal(isValidBrMobilePhone("(81) 98662-4671"), true);
  assert.equal(isValidBrMobilePhone("(81) 3542-1234"), false, "PE landline 3xxx must be rejected");
  assert.equal(isValidBrMobilePhone("(81) 2123-4567"), false, "PE landline 2xxx must be rejected");
  assert.equal(isValidBrMobilePhone("8198662467"), false, "Short number must be rejected");

  assert.equal(
    evaluateProspectCandidate(
      { nome: "Barbearia Fixo", subnicho: "Barbearia", whatsapp: "(81) 3542-1234", websiteUri: null, business_status: "OPERATIONAL" },
      { niche: "barbearia", strictEmptyWebsite: true }
    ).qualified,
    false
  );

  assert.equal(
    classifyWhatsAppAuditRisk({
      lead: { nome: "Barbearia X", whatsapp_digits: "5581986624671" },
      waCheck: { checked: true, exists: false },
    }).risk,
    "BLOQUEAR"
  );
  assert.equal(
    classifyWhatsAppAuditRisk({
      lead: { nome: "Barbearia X", whatsapp_digits: "5581986624671" },
      waCheck: { checked: true, exists: true, isBusiness: true, businessCategory: "Barbearia", profileName: "WhatsApp Business · Barbearia" },
    }).risk,
    "SEGURO"
  );
  assert.equal(
    classifyWhatsAppAuditRisk({
      lead: { nome: "Barbearia X", whatsapp_digits: "5581986624671" },
      waCheck: { checked: true, exists: true, isBusiness: false, profileName: "Conta comum" },
    }).risk,
    "REVISAR"
  );
  assert.equal(
    classifyWhatsAppAuditRisk({
      lead: { nome: "Barbearia X", whatsapp_digits: "5581986624671" },
      waCheck: { checked: true, exists: true, isBusiness: true, businessCategory: "Hamburgueria", profileName: "WhatsApp Business · Hamburgueria" },
    }).risk,
    "BLOQUEAR"
  );

  provider.mockVerificationMap.set("5581991113301", { checked: true, exists: false, jid: null, isBusiness: false });
  provider.mockVerificationMap.set("5581991113302", {
    checked: true,
    exists: true,
    jid: "5581991113302@s.whatsapp.net",
    isBusiness: true,
    businessCategory: "Barbearia",
    profileName: "WhatsApp Business · Barbearia",
  });
  db.prepare("DELETE FROM prospecting_runs").run();
  const waGateRes = await runProspectingBatch({
    db,
    playbook,
    mode: "google_maps_web",
    limit: 5,
    provider,
    mapsScraperFn: async () => ({
      ok: true,
      blockedByCaptcha: false,
      candidates: [
        {
          id: "barbearia-sem-wa",
          place_id: "gmaps-wa-1",
          nome: "Barbearia Sem WhatsApp",
          cidade: "Paulista",
          subnicho: "Barbearia",
          whatsapp: "+5581991113301",
          websiteUri: null,
          business_status: "OPERATIONAL",
        },
        {
          id: "barbearia-com-wa",
          place_id: "gmaps-wa-2",
          nome: "Barbearia Com WhatsApp",
          cidade: "Paulista",
          subnicho: "Barbearia",
          whatsapp: "+5581991113302",
          websiteUri: null,
          business_status: "OPERATIONAL",
        },
      ],
    }),
  });
  assert.equal(waGateRes.ok, true);
  assert.equal(waGateRes.qualifiedCount, 1, "Candidate with exists:false on Baileys must be rejected");
  assert.equal(waGateRes.added[0].whatsapp_verified, 1);
  assert.equal(waGateRes.added[0].whatsapp_audit_risk, "SEGURO");

  const auditHttpRes = await fetch(`${baseUrl}/api/leads/audit-whatsapp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(auditHttpRes.status, 200);
  const auditHttpJson = await auditHttpRes.json();
  assert.equal(auditHttpJson.ok, true);
  assert.ok(auditHttpJson.auditedCount >= 1);
  assert.ok(Array.isArray(auditHttpJson.leadsJsonAudit));

  // 22. Baileys 9th-digit JID resolution without store.contacts & leads.json JID sync
  assert.deepEqual(buildBrWhatsAppCandidates("5581986624671"), ["5581986624671", "558186624671"]);
  assert.deepEqual(buildBrWhatsAppCandidates("(81) 8662-4671"), ["5581986624671", "558186624671"]);

  const realBaileysMock = new BaileysWhatsAppProvider({
    authDir: path.join(TMP_DIR, "auth_info_send_test"),
    allowRealSend: true,
  });
  let sentTargetJid = "";
  let sentPayload = null;
  let onWhatsAppArgs = [];
  realBaileysMock.state = "open";
  realBaileysMock.sock = {
    onWhatsApp: async (...nums) => {
      onWhatsAppArgs = nums;
      return nums.map((n) => ({
        jid: `${n}@s.whatsapp.net`,
        exists: n === "558186624671",
      }));
    },
    sendMessage: async (jid, content) => {
      sentTargetJid = jid;
      sentPayload = content;
      return { key: { id: "WA-REAL-MOCK-1" } };
    },
  };

  const sendResolved = await realBaileysMock.sendText("5581986624671", "Olá Matheus!");
  assert.deepEqual(onWhatsAppArgs, ["5581986624671", "558186624671"]);
  assert.equal(sendResolved.ok, true);
  assert.equal(sentTargetJid, "558186624671@s.whatsapp.net");
  assert.equal(sentPayload.text, "Olá Matheus!");

  realBaileysMock.sock.onWhatsApp = async (...nums) => nums.map((n) => ({ jid: `${n}@s.whatsapp.net`, exists: false }));
  await assert.rejects(() => realBaileysMock.sendText("5581900009999", "Teste"), /Número não encontrado no WhatsApp/);

  const syncedJson = syncResolvedWhatsAppToLeadsJson(TMP_WS, {
    leadId: "barbearia-matheus-correia",
    jid: "558186624671@s.whatsapp.net",
    resolvedDigits: "558186624671",
  });
  assert.equal(syncedJson, true);
  const reloadedJson = JSON.parse(fs.readFileSync(leadsJsonPath, "utf8"));
  const matheusEntry = reloadedJson.leads.find((l) => l.id === "barbearia-matheus-correia");
  assert.equal(matheusEntry.whatsapp_jid, "558186624671@s.whatsapp.net");
  assert.equal(matheusEntry.whatsapp_resolved, "558186624671");

  // 23. Multi-niche DB & API filters (barbearia + delivery)
  assert.equal(isDeliveryLead({ nome: "Pizzaria Forno Sul", subnicho: "Pizzaria" }), true);
  assert.equal(isDeliveryLead({ nome: "Barbearia Forno", subnicho: "Barbearia" }), false);
  assert.equal(detectLeadNiche({ nome: "Brasa Prime Burger", subnicho: "Hamburgueria" }), "delivery");
  assert.equal(pilot.niche, "barbearia", "Existing barbershop leads must have niche='barbearia'");

  // 24. Delivery prospecting queries (SP default), iFood/aggregator acceptance & audit risk
  const delQueries = buildMapsQueries({ cities: ["Indaiatuba", "Campinas"], niche: "delivery" });
  assert.deepEqual(delQueries, [
    "pizzaria em Indaiatuba, SP",
    "hamburgueria em Indaiatuba, SP",
    "pizzaria em Campinas, SP",
    "hamburgueria em Campinas, SP",
  ]);
  assert.equal(
    evaluateProspectCandidate(
      {
        nome: "Pizzaria Top",
        subnicho: "Pizzaria",
        whatsapp: "+5581991114401",
        websiteUri: "https://www.ifood.com.br/delivery/pizzaria-top",
        business_status: "OPERATIONAL",
        rating: 4.8,
      },
      { niche: "delivery", strictEmptyWebsite: false }
    ).qualified,
    true
  );
  assert.equal(
    evaluateProspectCandidate(
      {
        nome: "Pizzaria Site Próprio",
        subnicho: "Pizzaria",
        whatsapp: "+5581991114402",
        websiteUri: "https://pizzariasiteproprio.com.br",
        business_status: "OPERATIONAL",
        rating: 4.8,
      },
      { niche: "delivery", strictEmptyWebsite: false }
    ).qualified,
    false
  );
  assert.equal(
    classifyWhatsAppAuditRisk({
      lead: { nome: "Pizzaria Forno", niche: "delivery", whatsapp_digits: "5581991114401" },
      waCheck: { checked: true, exists: true, isBusiness: true, businessCategory: "Pizzaria", profileName: "WhatsApp Business · Pizzaria" },
    }).risk,
    "SEGURO"
  );

  const delProspectRes = await runProspectingBatch({
    db,
    playbook,
    mode: "simulacao",
    niche: "delivery",
    limit: 3,
  });
  assert.equal(delProspectRes.ok, true);
  assert.equal(delProspectRes.niche, "delivery");
  assert.equal(delProspectRes.qualifiedCount, 3);

  const delLeadsApi = await (await fetch(`${baseUrl}/api/leads?niche=delivery`)).json();
  assert.ok(delLeadsApi.leads.length >= 3);
  assert.ok(delLeadsApi.leads.every((l) => l.niche === "delivery"));

  const barberLeadsApi = await (await fetch(`${baseUrl}/api/leads?niche=barbearia`)).json();
  assert.ok(barberLeadsApi.leads.length >= 10);
  assert.ok(barberLeadsApi.leads.every((l) => l.niche === "barbearia"));

  // 25. Delivery interactive menu demo generator
  const delDemoRes = await buildDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    leadId: "sim-pizzaria-forno-norte-abreu",
    playbook,
  });
  assert.equal(delDemoRes.ok, true);
  assert.equal(delDemoRes.demoUrl, "/demos/demo-sim-pizzaria-forno-norte-abreu/");
  const delHtml = fs.readFileSync(path.join(delDemoRes.dir, "index.html"), "utf8");
  assert.match(delHtml, /PRÉVIA ILUSTRATIVA PERSONALIZÁVEL/);
  assert.match(delHtml, /Finalizar Pedido no WhatsApp/);
  assert.match(delHtml, /Entrega \(Delivery\)/);
  assert.match(delHtml, /Retirada no Balcão/);
  assert.match(delHtml, /Troco para quanto/);
  const delCfg = JSON.parse(fs.readFileSync(path.join(delDemoRes.dir, "demo-config.json"), "utf8"));
  assert.equal(delCfg.niche, "delivery");
  assert.equal(delCfg.whatsappDigits, "5581900002001");
  assert.ok(delCfg.items.length >= 6);

  // 26. Delivery copywriter exact template (no link/city/price on 1st cold message), follow-up with URL + R$ 297, and handoff on alterations/deadline/payment
  const delLeadAfterDemo = getLeadById(db, "sim-pizzaria-forno-norte-abreu");
  const expectedDelProposal =
    "Olá, tudo bem? Aqui é o Denny. Falo com o responsável pela Pizzaria Forno do Norte (Simulação)? Montei um modelo de cardápio digital exclusivo para vocês, onde o cliente escolhe os itens, preenche o endereço e o pedido já chega mastigado no seu WhatsApp sem pagar taxa de aplicativo. Posso te mandar o link para você testar sem compromisso?";
  assert.equal(delLeadAfterDemo.proposal_text, expectedDelProposal);
  assert.doesNotMatch(delLeadAfterDemo.proposal_text, /\/demos\/|https?:\/\//i);
  assert.equal(validateCopywriterMessage(delLeadAfterDemo.proposal_text, delLeadAfterDemo).valid, true);

  const delCopyWithKey = await generateCopywriterMessage({
    db,
    lead: delLeadAfterDemo,
    playbook,
    workspaceRoot: WORKSPACE_ROOT,
    geminiApiKey: "fake-key-must-be-bypassed-for-delivery-template",
  });
  assert.equal(delCopyWithKey.text, expectedDelProposal);
  assert.equal(delCopyWithKey.source, "template_delivery");

  updateLeadState(db, "sim-pizzaria-forno-norte-abreu", {
    proposal_status: "aprovada",
    demo_url: "https://demo-sim-pizzaria-forno-norte-abreu.pages.dev",
  });
  markContacted("sim-pizzaria-forno-norte-abreu");
  const delReplyOpen = await handleIncomingMessage({
    db,
    provider,
    playbook,
    config,
    workspaceRoot: TMP_WS,
    incoming: { phone: "5581900002001", text: "Pode mandar o link!", msgId: "DEL-IN-1" },
  });
  assert.equal(delReplyOpen.handled, true);
  assert.equal(delReplyOpen.action, "reply");
  assert.match(delReplyOpen.reply, /https:\/\/demo-sim-pizzaria-forno-norte-abreu\.pages\.dev/);
  assert.match(delReplyOpen.reply, /297/);
  assert.match(delReplyOpen.reply, /sem mensalidade/i);
  assert.match(delReplyOpen.reply, /sem comissão por pedido/i);

  const delReplyIfood = await handleIncomingMessage({
    db,
    provider,
    playbook,
    config,
    workspaceRoot: TMP_WS,
    incoming: { phone: "5581900002001", text: "Já uso iFood, por que teria cardápio próprio?", msgId: "DEL-IN-2" },
  });
  assert.equal(delReplyIfood.handled, true);
  assert.match(delReplyIfood.reply, /297/);

  const delReplyHandoff = await handleIncomingMessage({
    db,
    provider,
    playbook,
    config,
    workspaceRoot: TMP_WS,
    incoming: { phone: "5581900002001", text: "Qual o prazo de entrega e como funciona o pagamento?", msgId: "DEL-IN-3" },
  });
  assert.equal(delReplyHandoff.handled, true);
  assert.equal(delReplyHandoff.action, "handoff");
  assert.equal(getLeadById(db, "sim-pizzaria-forno-norte-abreu").bot_paused, 1);

  // 27. Landing niche domain classification & backwards compatibility (Fase 2B-1)
  assert.deepEqual(VALID_NICHES, ["barbearia", "delivery", "landing"]);
  for (const [nome, subnicho] of [
    ["João Silva Eletricista 24h", "Eletricista"],
    ["Hidráulica Norte Encanador", "Encanador"],
    ["TechFix Assistência Técnica", "Assistência Técnica"],
    ["Oficina Mecânica Paulista", "Oficina"],
    ["Brilho Total Serviços de Limpeza", "Serviço de Limpeza"],
  ]) {
    const item = { nome, subnicho };
    assert.equal(isLandingLead(item), true, `${subnicho} must be classified as landing`);
    assert.equal(detectLeadNiche(item), "landing", `${subnicho} detectLeadNiche must be landing`);
    assert.equal(isSupportedLead(item), true);
    assert.equal(isBarbershopLead(item), false);
    assert.equal(isDeliveryLead(item), false);
  }

  // Barbearias and delivery must never be classified as landing
  assert.equal(isLandingLead({ nome: "Don João BarberShop", subnicho: "Barbearia" }), false);
  assert.equal(detectLeadNiche({ nome: "Don João BarberShop", subnicho: "Barbearia" }), "barbearia");
  assert.equal(isLandingLead({ nome: "Pizzaria Forno Sul", subnicho: "Pizzaria" }), false);
  assert.equal(detectLeadNiche({ nome: "Pizzaria Forno Sul", subnicho: "Pizzaria" }), "delivery");

  // Unsupported categories stay rejected
  for (const unsup of [
    { nome: "Fernanda Gleice Nails", subnicho: "Unhas" },
    { nome: "Padaria Pão Quente", subnicho: "Padaria" },
    { nome: "Farmácia Central", subnicho: "Farmácia" },
  ]) {
    assert.equal(isLandingLead(unsup), false);
    assert.equal(detectLeadNiche(unsup), null);
    assert.equal(isSupportedLead(unsup), false);
  }

  // Explicit niche === "landing" works for generic providers, but never overrides barbershop/delivery
  assert.equal(isLandingLead({ nome: "Silva Serviços Gerais", niche: "landing" }), true);
  assert.equal(detectLeadNiche({ nome: "Silva Serviços Gerais", niche: "landing" }), "landing");
  assert.equal(isLandingLead({ nome: "Barbearia do Zé", niche: "landing" }), false);
  assert.equal(isLandingLead({ nome: "Pizzaria do Zé", niche: "landing" }), false);

  // Backwards compatibility for legacy leads without explicit niche
  assert.equal(normalizeNiche("", "barbearia"), "barbearia");
  assert.equal(normalizeNiche("servicos"), "landing");
  const legacySaved = upsertLead(db, {
    id: "legacy-barber-no-niche",
    nome: "Barbearia Legada",
    whatsapp_digits: "5581999998888",
  });
  assert.equal(legacySaved.lead.niche, "barbearia");
  const landingSaved = upsertLead(db, {
    id: "landing-eletricista-1",
    nome: "Carlos Eletricista",
    subnicho: "Eletricista",
    niche: "landing",
    whatsapp_digits: "5581999997777",
  });
  assert.equal(landingSaved.lead.niche, "landing");

  // Generate landing demos for all 5 segments + validate optional data, XSS, WhatsApp & staging (Fase 6C)
  const landingSegments = [
    { id: "landing-eletricista-1", expectedSegment: "eletricista", nome: "Carlos Eletricista", subnicho: "Eletricista" },
    { id: "landing-encanador-1", expectedSegment: "encanador", nome: "Hidráulica Norte", subnicho: "Encanador" },
    { id: "landing-assistencia-1", expectedSegment: "assistencia", nome: "TechFix Assistência", subnicho: "Assistência Técnica" },
    { id: "landing-oficina-1", expectedSegment: "oficina", nome: "Oficina Paulista", subnicho: "Oficina Mecânica" },
    { id: "landing-limpeza-1", expectedSegment: "limpeza", nome: "Brilho Limpeza", subnicho: "Serviço de Limpeza" },
  ];

  for (const seg of landingSegments) {
    if (seg.id !== "landing-eletricista-1") {
      upsertLead(db, {
        id: seg.id,
        nome: seg.nome,
        subnicho: seg.subnicho,
        niche: "landing",
        whatsapp_digits: "5581999997777",
      });
    }
    assert.equal(detectLandingSegment({ nome: seg.nome, subnicho: seg.subnicho }), seg.expectedSegment);
    const built = await buildDemoForLead({
      db,
      workspaceRoot: TMP_WS,
      leadId: seg.id,
      playbook,
    });
    assert.equal(built.ok, true, `Landing build failed for ${seg.expectedSegment}`);
    assert.equal(built.segment, seg.expectedSegment);
    const demoDir = path.join(TMP_WS, "sites", `demo-${seg.id}`);
    assert.equal(fs.existsSync(path.join(demoDir, "index.html")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "styles.css")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "script.js")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "brand-theme.css")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "demo-config.json")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "demo-config.js")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "assets", "emblem.svg")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "_headers")), true);
    assert.equal(fs.existsSync(path.join(demoDir, ".assetsignore")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "cloudflare.config.ts")), true);
    assert.equal(fs.existsSync(path.join(demoDir, "dossie.md")), true);
  }

  // Optional data absent: gallery, testimonials, location/map, live-status must be omitted
  const minimalHtml = fs.readFileSync(
    path.join(TMP_WS, "sites", "demo-landing-eletricista-1", "index.html"),
    "utf8"
  );
  assert.equal(minimalHtml.includes('id="galeria"'), false, "Gallery must be omitted when no real photos");
  assert.equal(minimalHtml.includes('id="depoimentos"'), false, "Testimonials must be omitted when absent");
  assert.equal(minimalHtml.includes('id="regiao"'), false, "Region/map must be omitted when address/city absent");
  assert.equal(minimalHtml.includes("data-live-status"), false, "Live status must be omitted when hours absent");
  assert.equal(minimalHtml.includes("https://wa.me/5581999997777"), true, "Valid WhatsApp link expected");
  assert.equal(minimalHtml.includes('class="lp-services-grid" data-count="5"'), true, "5-service grid count attribute expected");
  assert.equal(minimalHtml.includes('class="lp-hero-steps"'), true, "Editorial hero steps expected when no hero photo");
  assert.equal(minimalHtml.includes('<div class="lp-mobile-sticky" hidden>'), true, "Mobile sticky bar must start hidden");

  // Stage public demo files: dossie.md and demo-config.json must be excluded
  const landingStage = await publishDemoToCloudflarePages({
    db,
    workspaceRoot: TMP_WS,
    leadId: "landing-eletricista-1",
    dryRun: true,
  });
  assert.equal(landingStage.ok, true);
  assert.equal(landingStage.dossieExcluded, true);
  assert.equal(landingStage.configExcluded, true);
  assert.equal(landingStage.stagedFiles.includes("index.html"), true);
  assert.equal(landingStage.stagedFiles.includes("assets/emblem.svg"), true);

  // Missing/invalid WhatsApp + XSS payload + real photo gallery
  const xssName = 'Eletricista </script><script>alert(1)</script> Norte';
  const validJpeg = await sharp({
    create: { width: 640, height: 480, channels: 3, background: { r: 37, g: 99, b: 235 } },
  })
    .jpeg()
    .toBuffer();
  upsertLead(db, {
    id: "landing-xss-nowa",
    nome: xssName,
    subnicho: "Eletricista",
    niche: "landing",
    whatsapp_digits: "123",
    cidade: "Paulista",
    bairro: "Centro",
    endereco: "Rua Teste, 10 </script><script>alert(2)</script>",
    photo_urls: JSON.stringify(["https://example.com/foto-real-1.jpg"]),
  });
  const xssBuilt = await buildDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    leadId: "landing-xss-nowa",
    playbook,
    fetchFn: async () => new Response(validJpeg, { status: 200, headers: { "content-type": "image/jpeg" } }),
  });
  assert.equal(xssBuilt.ok, true);
  assert.equal(xssBuilt.realPhotoCount, 1);
  const xssHtml = fs.readFileSync(path.join(TMP_WS, "sites", "demo-landing-xss-nowa", "index.html"), "utf8");
  assert.equal(xssHtml.includes("<script>alert(1)</script>"), false, "Raw XSS payload must be escaped");
  assert.equal(xssHtml.includes("<script>alert(2)</script>"), false, "Raw address XSS payload must be escaped");
  assert.equal(xssHtml.includes("https://wa.me/"), false, "Invalid WhatsApp must not generate wa.me links");
  const xssMainMatch = xssHtml.match(/<main>[\s\S]*?<\/main>/);
  assert.ok(xssMainMatch && !/WhatsApp/i.test(xssMainMatch[0]), "Invalid WhatsApp must not promise WhatsApp in main copy");
  assert.equal(xssHtml.includes('id="galeria"'), true, "Gallery must render when real photo exists");
  assert.equal(xssHtml.includes("./assets/real-photo-1.jpg"), true);
  const ldMatch = xssHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, "JSON-LD block must exist");
  const parsedLd = JSON.parse(ldMatch[1]);
  assert.equal(parsedLd.name, xssName, "JSON-LD must preserve original name after parsing");
  const xssCfg = JSON.parse(
    fs.readFileSync(path.join(TMP_WS, "sites", "demo-landing-xss-nowa", "demo-config.json"), "utf8")
  );
  assert.equal(xssCfg.whatsappDigits, "");

  // 28. Commercial negotiation & copywriter integration for landing niche (Fase 6D.2)
  assert.ok(playbook.objecoes_landing && playbook.objecoes_landing.ja_uso_indicacao);
  assert.ok(playbook.objecoes && playbook.objecoes.ja_uso_appbarber_ou_trinks);
  assert.ok(playbook.objecoes_delivery && playbook.objecoes_delivery.ja_uso_ifood_ou_app);

  const forbiddenLandingTerms = /\b(barbearia|barbeiro|cortes|appbarber|trinks|cardápio|cardapio|delivery|agendamento)\b/i;
  for (const sampleLead of [
    { id: "l-elec", nome: "EletroNorte Teste", subnicho: "Eletricista", niche: "landing", whatsapp_digits: "5581999990001" },
    { id: "l-enc", nome: "Hidráulica Teste", subnicho: "Encanador", niche: "landing", whatsapp_digits: "5581999990002" },
    { id: "l-ofic", nome: "Oficina Teste", subnicho: "Oficina Mecânica", niche: "landing", whatsapp_digits: "5581999990003" },
    { id: "l-limp", nome: "Brilho Limpeza Teste", subnicho: "Serviço de Limpeza", niche: "landing", whatsapp_digits: "5581999990004" },
  ]) {
    const prop = buildPersonalizedProposal(sampleLead, "", playbook);
    assert.equal(forbiddenLandingTerms.test(prop), false, `Proposal for ${sampleLead.subnicho} leaked barbearia/delivery term`);
    assert.equal(/297|250|R\$\s*\d/i.test(prop), false, `Cold 1st message for ${sampleLead.subnicho} must not mention price`);
    const cwCheck = validateCopywriterMessage(prop, sampleLead);
    assert.equal(cwCheck.valid, true, `validateCopywriterMessage failed for ${sampleLead.subnicho}: ${cwCheck.reason}`);
    const cwGen = await generateCopywriterMessage({ lead: sampleLead, playbook });
    assert.equal(cwGen.source, "template_local");
    assert.equal(validateCopywriterMessage(cwGen.text, sampleLead).valid, true);
  }

  // Incomplete lead & missing WhatsApp must not promise WhatsApp or invent details
  const incompleteLanding = { id: "l-inc", nome: "Serviços Gerais Teste", niche: "landing" };
  const incompleteProp = buildPersonalizedProposal(incompleteLanding, "", playbook);
  assert.equal(/whatsapp/i.test(incompleteProp), false, "Landing without WhatsApp must not promise WhatsApp");
  assert.equal(forbiddenLandingTerms.test(incompleteProp), false);
  assert.equal(validateCopywriterMessage(incompleteProp, incompleteLanding).valid, true);
  assert.equal(
    validateCopywriterMessage(
      "Olá, tudo bem? Meu nome é Denny.\n\nTrabalho com páginas web e posso falar no WhatsApp.",
      incompleteLanding
    ).valid,
    false,
    "Copywriter validator must reject WhatsApp promise when lead has no valid WhatsApp"
  );

  // Simulator objections & closing handoff for landing
  const simLandingLead = {
    id: "l-sim",
    nome: "EletroNorte Teste",
    subnicho: "Eletricista",
    niche: "landing",
    whatsapp_digits: "5581999990001",
    demo_url: "https://demo-l-sim.pages.dev",
  };
  const priceDec = await generateNegotiationDecision({
    lead: simLandingLead,
    dossie: "",
    playbook,
    history: [{ direction: "out", body: "Olá" }],
    incomingText: "Achei caro, tem desconto?",
  });
  assert.equal(priceDec.action, "reply");
  assert.equal(priceDec.reply.includes("250"), true);
  assert.equal(forbiddenLandingTerms.test(priceDec.reply), false);

  const monthDec = await generateNegotiationDecision({
    lead: simLandingLead,
    dossie: "",
    playbook,
    history: [{ direction: "out", body: "Olá" }],
    incomingText: "Tem mensalidade todo mês?",
  });
  assert.equal(monthDec.action, "reply");
  assert.equal(monthDec.reply.includes("297"), true);
  assert.equal(forbiddenLandingTerms.test(monthDec.reply), false);

  const instaDec = await generateNegotiationDecision({
    lead: simLandingLead,
    dossie: "",
    playbook,
    history: [{ direction: "out", body: "Olá" }],
    incomingText: "Já uso Instagram",
  });
  assert.equal(instaDec.action, "reply");
  assert.equal(forbiddenLandingTerms.test(instaDec.reply), false);

  const closeDec = await generateNegotiationDecision({
    lead: simLandingLead,
    dossie: "",
    playbook,
    history: [{ direction: "out", body: "Olá" }],
    incomingText: "Gostei, quero fechar, manda o pix",
  });
  assert.equal(closeDec.action, "handoff");

  // 29. Multi-niche prospecting discovery (SP focus), qualification, audit & simulation for landing (Fase 7B)
  const landingQueriesAll = buildMapsQueries({ cities: ["Indaiatuba", "Campinas"], niche: "landing" });
  assert.equal(landingQueriesAll.length, 10);
  assert.equal(landingQueriesAll.some((q) => /barbearia/i.test(q)), false, "Landing queries must never contain barbearia");
  assert.equal(landingQueriesAll.some((q) => /eletricista em Indaiatuba, SP/i.test(q)), true);
  assert.equal(landingQueriesAll.some((q) => /oficina mecânica em Campinas, SP/i.test(q)), true);
  const landingQueriesElec = buildMapsQueries({ cities: ["Jundiaí"], niche: "landing", segment: "eletricista" });
  assert.deepEqual(landingQueriesElec, ["eletricista em Jundiaí, SP"]);

  // Preserve barbearia & delivery queries (SP default)
  assert.deepEqual(buildMapsQueries({ cities: ["Sorocaba"], niche: "barbearia" }), ["barbearia em Sorocaba, SP"]);
  assert.deepEqual(buildMapsQueries({ cities: ["Ribeirão Preto"], niche: "delivery" }), [
    "pizzaria em Ribeirão Preto, SP",
    "hamburgueria em Ribeirão Preto, SP",
  ]);

  // Qualification: accept 5 landing segments
  for (const [nome, categoria] of [
    ["EletroTeste", "Eletricista"],
    ["HidroTeste", "Encanador"],
    ["TechTeste", "Assistência Técnica"],
    ["AutoTeste", "Oficina Mecânica"],
    ["LimpaTeste", "Serviço de Limpeza"],
  ]) {
    const res = evaluateProspectCandidate(
      { nome, categoria, whatsapp: "(81) 99999-1111", websiteUri: null, business_status: "OPERATIONAL" },
      { niche: "landing" }
    );
    assert.equal(res.qualified, true, `${categoria} must qualify for landing`);
  }

  // Qualification: reject incompatible categories, own website, landline/invalid phone
  for (const bad of [
    { nome: "Barber X", categoria: "Barbearia", whatsapp: "(81) 99999-1111" },
    { nome: "Pizza Y", categoria: "Pizzaria", whatsapp: "(81) 99999-1111" },
    { nome: "Farmacia Z", categoria: "Farmácia", whatsapp: "(81) 99999-1111" },
    { nome: "Padaria W", categoria: "Padaria", whatsapp: "(81) 99999-1111" },
    { nome: "Studio Unhas", categoria: "Unhas", whatsapp: "(81) 99999-1111" },
    { nome: "Eletricista Com Site", categoria: "Eletricista", whatsapp: "(81) 99999-1111", websiteUri: "https://eletricateste.com.br" },
    { nome: "Eletricista Fixo", categoria: "Eletricista", whatsapp: "(81) 3542-1111" },
  ]) {
    const res = evaluateProspectCandidate(
      { ...bad, business_status: "OPERATIONAL" },
      { niche: "landing" }
    );
    assert.equal(res.qualified, false, `${bad.nome} must be rejected for landing`);
  }

  // WhatsApp audit must NOT false-block oficina mecanica in landing niche
  const oficinaAudit = classifyWhatsAppAuditRisk({
    lead: { nome: "Oficina Mecânica Norte", subnicho: "Oficina Mecânica", niche: "landing", whatsapp_digits: "5581999992222" },
    waCheck: { checked: true, exists: true, isBusiness: true, businessCategory: "Oficina mecânica", profileName: "Oficina Norte" },
  });
  assert.equal(oficinaAudit.risk, "SEGURO");

  // Simulation batch for landing uses SIMULATED_LANDING_PE, rejects negative cases, and generates landing proposals
  const simLandingBatch = await runProspectingBatch({
    db,
    playbook,
    mode: "simulacao",
    niche: "landing",
    limit: 10,
    workspaceRoot: TMP_WS,
  });
  assert.equal(simLandingBatch.ok, true);
  assert.equal(simLandingBatch.niche, "landing");
  assert.equal(simLandingBatch.qualifiedCount, 5, "5 valid simulated landing leads expected");
  assert.equal(simLandingBatch.skippedUnqualified >= 3, true, "Negative simulated cases must be rejected");
  for (const addedLead of simLandingBatch.added) {
    assert.equal(addedLead.niche, "landing");
    assert.equal(addedLead.nicho, "Servicos");
    assert.equal(addedLead.proposal_package, "site_profissional");
    assert.equal(forbiddenLandingTerms.test(addedLead.proposal_text), false, "Simulated landing proposal must not leak barbearia/delivery terms");
  }

  // 30. Dashboard multi-niche prospecting integration + simulated E2E for landing (Fase 7C)
  const dashHtmlRes = await fetch(`${baseUrl}/`);
  assert.equal(dashHtmlRes.status, 200);
  const dashHtml = await dashHtmlRes.text();
  const selectMatch = dashHtml.match(/<select id="prospect-niche">([\s\S]*?)<\/select>/);
  assert.ok(selectMatch, "#prospect-niche selector must exist");
  assert.match(selectMatch[1], /value="barbearia"/);
  assert.match(selectMatch[1], /value="delivery"/);
  assert.match(selectMatch[1], /<option value="landing">Prestadores de Serviços \(Landing\)<\/option>/);

  const dashIds = [...dashHtml.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(dashIds.length >= 119, "Dashboard must preserve all 119+ IDs");
  assert.equal(new Set(dashIds).size, dashIds.length, "Dashboard IDs must be unique");

  // Isolated temp DB only: clear group-29 simulated landing leads and make sure automation is not paused
  db.prepare("DELETE FROM leads WHERE id LIKE 'sim-landing-%'").run();
  await fetch(`${baseUrl}/api/automation/resume`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(getAutomationSettings(db).globalPaused, false);

  const outboundBefore = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction = 'out'").get().n;
  const batchHttp = await fetch(`${baseUrl}/api/pipeline/run-batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "simulacao", niche: "landing", limit: 10, publishCloudflare: false }),
  });
  const batchJson = await batchHttp.json();
  assert.equal(batchHttp.status, 200, JSON.stringify(batchJson));
  assert.equal(batchJson.ok, true);
  assert.equal(batchJson.niche, "landing");
  assert.equal(batchJson.qualifiedCount, 5);
  assert.equal(batchJson.builtCount, 5);
  assert.equal(batchJson.publishedCount, 0);
  for (const item of batchJson.results) {
    assert.equal(item.built, true);
    const builtLead = getLeadById(db, item.id);
    assert.equal(builtLead.niche, "landing");
    assert.equal(builtLead.proposal_status, "pendente_aprovacao");
    assert.equal(forbiddenLandingTerms.test(builtLead.proposal_text), false, "Landing proposal must not leak barbearia/delivery terms");
    assert.equal(
      fs.existsSync(path.join(TMP_WS, "sites", `demo-${item.id}`, "index.html")),
      true,
      "Landing demo must be built"
    );
  }
  const outboundAfter = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction = 'out'").get().n;
  assert.equal(outboundAfter, outboundBefore, "Prospecting batch must not send any WhatsApp message");

  // 31. Commercial template refinements: neutral hours/deliveryTime, OG tags, fallback & eager menu images (Fase 8B)
  const tmpNoPhotosWs = path.join(TMP_DIR, "ws-no-photos");
  fs.mkdirSync(path.join(tmpNoPhotosWs, "templates", "barbearia-padrao"), { recursive: true });
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "styles.css"),
    path.join(tmpNoPhotosWs, "templates", "barbearia-padrao", "styles.css")
  );
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "templates", "barbearia-padrao", "script.js"),
    path.join(tmpNoPhotosWs, "templates", "barbearia-padrao", "script.js")
  );
  upsertLead(db, {
    id: "barber-no-photos-8b",
    nome: "Barbearia Sem Fotos 8B",
    subnicho: "Barbearia",
    niche: "barbearia",
    whatsapp_digits: "5581999998888",
  });
  const builtBarber8b = await buildDemoForLead({
    db,
    workspaceRoot: tmpNoPhotosWs,
    leadId: "barber-no-photos-8b",
    playbook,
  });
  assert.equal(builtBarber8b.ok, true);
  const barberHtml = fs.readFileSync(path.join(builtBarber8b.dir, "index.html"), "utf8");
  assert.equal(barberHtml.includes('id="header-live-status"'), false, "Barbearia without real hours must omit live status");
  assert.equal(barberHtml.includes("08:00 – 19:00"), false, "Barbearia without real hours must omit illustrative schedule");
  assert.equal(barberHtml.includes("Consulte os horários pelo canal de agendamento"), true);
  assert.equal(barberHtml.includes("t-hero-media"), true, "Barbearia modular hero must render .t-hero-media");
  assert.match(barberHtml, /<meta property="og:title"/);
  assert.match(barberHtml, /<meta property="og:description"/);
  assert.match(barberHtml, /<meta property="og:type" content="website">/);

  upsertLead(db, {
    id: "delivery-no-hours-8b",
    nome: "Pizzaria Sem Horário 8B",
    subnicho: "Pizzaria",
    niche: "delivery",
    whatsapp_digits: "5581999997777",
  });
  const builtDelivery8b = await buildDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    leadId: "delivery-no-hours-8b",
    playbook,
  });
  assert.equal(builtDelivery8b.ok, true);
  const deliveryHtml = fs.readFileSync(path.join(builtDelivery8b.dir, "index.html"), "utf8");
  assert.equal(deliveryHtml.includes("30–45 min"), false, "Delivery without real delivery_time must omit 30-45 min");
  assert.equal(deliveryHtml.includes("Terça a Domingo · 18:00 às 23:30"), false, "Delivery without real hours must omit illustrative schedule");
  assert.equal(deliveryHtml.includes("Consulte no pedido"), true);
  assert.equal(deliveryHtml.includes("Consulte os horários de atendimento"), true);
  assert.match(deliveryHtml, /<meta property="og:title"/);
  assert.match(deliveryHtml, /<meta property="og:description"/);
  assert.match(deliveryHtml, /<meta property="og:type" content="website">/);
  const deliveryJs = fs.readFileSync(path.join(TMP_WS, "templates", "delivery-padrao", "script.js"), "utf8");
  assert.equal(deliveryJs.includes('loading = "lazy"'), true, "Delivery menu images must lazy-load per DESIGN_SYSTEM.md");

  assert.match(xssHtml, /<meta property="og:title"/);
  assert.match(xssHtml, /<meta property="og:description"/);
  assert.match(xssHtml, /<meta property="og:type" content="website">/);
  assert.match(xssHtml, /<meta property="og:image" content="https:\/\/example\.com\/foto-real-1\.jpg">/);

  // ── 32. Fase 9B: contraste WCAG em tema dark, mobile-sticky-bar e barra de prévia compacta ──
  const darkBg = { r: 14, g: 11, b: 10 };
  const parsePaletteRgb = (rgbStr) => {
    const [r, g, b] = String(rgbStr || "").split(",").map((v) => Number(v.trim()));
    return { r, g, b };
  };
  for (const hex of ["#224EC3", "#1B2A4A", "#3B1224", "#C87D20", "#D94E28", "#F2C94C", "#48D1CC"]) {
    const darkPalette = buildAccentPaletteFromHex(hex, "Teste", { theme: "dark" });
    assert.ok(darkPalette && darkPalette.rgb, `Dark palette must be built for ${hex}`);
    const accentRgb = parsePaletteRgb(darkPalette.rgb);
    const bgRatio = contrastRatio(accentRgb, darkBg);
    assert.ok(bgRatio >= 4.5, `Expected dark-theme contrast >= 4.5 for ${hex}, got ${bgRatio.toFixed(2)}`);
    const btnTextRgb = darkPalette.onAccent === "#FFFFFF"
      ? { r: 255, g: 255, b: 255 }
      : { r: 10, g: 10, b: 11 };
    const btnRatio = contrastRatio(accentRgb, btnTextRgb);
    assert.ok(btnRatio >= 4.5, `Expected button text contrast >= 4.5 for ${hex} (${darkPalette.onAccent}), got ${btnRatio.toFixed(2)}`);
    const themeCss = buildBrandThemeCss(darkPalette);
    assert.match(themeCss, /--brand-on-accent:/);
  }
  const lightPalette = buildAccentPaletteFromHex("#224EC3", "Teste Light", { theme: "light" });
  const darkBluePalette = buildAccentPaletteFromHex("#224EC3", "Teste Dark", { theme: "dark" });
  assert.match(lightPalette.accent, /^#[0-9A-F]{6}$/);
  assert.notEqual(lightPalette.accent, darkBluePalette.accent, "Dark theme must lift #224EC3 lightness above light theme");

  const hexToRgbObj = (hexStr) => {
    const clean = String(hexStr || "").replace("#", "");
    const n = Number.parseInt(clean, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  };
  const whiteBg = { r: 255, g: 255, b: 255 };
  for (const hex of ["#000000", "#FFFFFF", "#808080", "#224EC3", "#C87D20", "#F2C94C", "#48D1CC", "#00FF00", "#FF0000", "#800080"]) {
    const lp = buildAccentPaletteFromHex(hex, "Teste Landing", { theme: "light" });
    assert.ok(lp && lp.accentInk, `Light palette must compute accentInk for ${hex}`);
    const inkRgb = hexToRgbObj(lp.accentInk);
    const lightBgRgb = hexToRgbObj(lp.light);
    assert.ok(contrastRatio(inkRgb, whiteBg) >= 4.5, `Light accentInk contrast vs white must be >= 4.5 for ${hex}`);
    assert.ok(contrastRatio(inkRgb, lightBgRgb) >= 4.5, `Light accentInk contrast vs badge bg must be >= 4.5 for ${hex}`);
    const btnTextRgb = lp.onAccent === "#FFFFFF" ? { r: 255, g: 255, b: 255 } : { r: 10, g: 10, b: 11 };
    const accentRgb = parsePaletteRgb(lp.rgb);
    assert.ok(contrastRatio(accentRgb, btnTextRgb) >= 4.3, `Light button text contrast must be accessible for ${hex}`);
    assert.match(buildBrandThemeCss(lp), /--brand-accent-ink:/);
  }
  const landingCss = fs.readFileSync(path.join(TMP_WS, "templates", "landing-padrao", "styles.css"), "utf8");
  assert.match(landingCss, /color:\s*var\(--brand-on-accent/, "Landing primary buttons must consume --brand-on-accent");
  assert.match(landingCss, /var\(--brand-accent-ink/, "Landing text/badges on light surfaces must consume --brand-accent-ink");

  const barber8bJs = fs.readFileSync(path.join(TMP_WS, "templates", "barbearia-padrao", "script.js"), "utf8");
  assert.match(barber8bJs, /America\/Sao_Paulo/, "Barbearia script.js must use America/Sao_Paulo timezone");
  assert.match(barber8bJs, /data-detail-open/, "Barbearia script.js must wire service detail popover");
  for (const nicheDir of ["barbearia-padrao", "delivery-padrao", "landing-padrao"]) {
    const cssText = fs.readFileSync(path.join(TMP_WS, "templates", nicheDir, "styles.css"), "utf8");
    assert.match(
      cssText,
      /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*\.demo-preview-bar/,
      `${nicheDir}/styles.css must compact .demo-preview-bar on max-width: 640px`
    );
  }

  // ── 33. Fase 10C: modo portfólio (demoMode, demo_folder, overrides e ausência de wa.me) ──
  const pfBarber = await buildBarbeariaDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    lead: {
      id: "pf-barber",
      demo_folder: "modelo-barbearia-test",
      demo_mode: true,
      nome: "Barbearia Teste Portfólio",
      niche: "barbearia",
      cidade: "Paulista",
      bairro: "Janga",
      estado: "PE",
      brand_accent: "#D9A438",
      hours: { days: [{ day: 0, closed: true }, { day: 1, open: "09:00", close: "19:00" }] },
      services: [{ id: "corte", name: "Corte", category: "corte-barba", categoryLabel: "Corte & Barba", price: 35, priceLabel: "R$ 35,00", duration: 30, featured: true }],
    },
    playbook,
  });
  assert.equal(pfBarber.ok, true);
  assert.equal(pfBarber.demoFolderName, "modelo-barbearia-test");
  const pfBarberHtml = fs.readFileSync(path.join(pfBarber.dir, "index.html"), "utf8");
  const pfBarberCfg = JSON.parse(fs.readFileSync(path.join(pfBarber.dir, "demo-config.json"), "utf8"));
  assert.equal(pfBarberCfg.demoMode, true);
  assert.equal(pfBarberCfg.whatsappDigits, "");
  assert.equal(pfBarberCfg.services[0].price, 35);
  assert.equal(/wa\.me|api\.whatsapp\.com/i.test(pfBarberHtml), false, "Portfolio barbearia HTML must not contain wa.me");

  const pfDelivery = await buildDeliveryDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    lead: {
      id: "pf-delivery",
      demo_folder: "modelo-delivery-test",
      demo_mode: true,
      nome: "Delivery Teste Portfólio",
      niche: "delivery",
      cidade: "Abreu e Lima",
      bairro: "Centro",
      estado: "PE",
      brand_accent: "#EA580C",
      menu_override: {
        subtype: "burger",
        categories: [{ id: "artesanais", label: "Artesanais" }],
        items: [{ id: "b1", category: "artesanais", name: "Burger Teste", description: "Desc", price: 24.9, imageFile: "burger-classic.jpg" }],
      },
    },
    playbook,
  });
  assert.equal(pfDelivery.ok, true);
  const pfDeliveryHtml = fs.readFileSync(path.join(pfDelivery.dir, "index.html"), "utf8");
  const pfDeliveryCfg = JSON.parse(fs.readFileSync(path.join(pfDelivery.dir, "demo-config.json"), "utf8"));
  assert.equal(pfDeliveryCfg.demoMode, true);
  assert.equal(pfDeliveryCfg.categories[0].label, "Artesanais");
  assert.equal(/wa\.me|api\.whatsapp\.com/i.test(pfDeliveryHtml), false, "Portfolio delivery HTML must not contain wa.me");

  const pfLanding = await buildLandingDemoForLead({
    db,
    workspaceRoot: TMP_WS,
    lead: {
      id: "pf-landing",
      demo_folder: "modelo-landing-test",
      demo_mode: true,
      nome: "Landing Teste Portfólio",
      segment: "eletricista",
      niche: "landing",
      cidade: "Igarassu",
      bairro: "Centro",
      estado: "PE",
      brand_accent: "#2563EB",
    },
    playbook,
  });
  assert.equal(pfLanding.ok, true);
  const pfLandingHtml = fs.readFileSync(path.join(pfLanding.dir, "index.html"), "utf8");
  const pfLandingCfg = JSON.parse(fs.readFileSync(path.join(pfLanding.dir, "demo-config.json"), "utf8"));
  assert.equal(pfLandingCfg.demoMode, true);
  assert.equal(pfLandingCfg.whatsappDigits, "");
  assert.equal(/wa\.me|api\.whatsapp\.com/i.test(pfLandingHtml), false, "Portfolio landing HTML must not contain wa.me");

  // ── 34. Fase 11: 1-click demo endpoint (3 nichos), proteção anti-sobrescrita e 6 objeções ──
  // 34.1 Validação de dados mínimos
  upsertLead(db, {
    id: "missing-name-11",
    nome: "   ",
    niche: "barbearia",
    qualified: 1,
  });
  const missingRes = await fetch(`${baseUrl}/api/leads/missing-name-11/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(missingRes.status, 400);
  const missingJson = await missingRes.json();
  assert.equal(missingJson.error, "missing_required_fields");

  // 34.2 Proteção contra sobrescrita de sites/modelo-* e sites/barbearia-matheus-correia/
  upsertLead(db, {
    id: "modelo-barbearia",
    nome: "Tentativa Sobrescrita Modelo",
    niche: "barbearia",
    qualified: 1,
  });
  const protModelRes = await fetch(`${baseUrl}/api/leads/modelo-barbearia/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(protModelRes.status, 400);
  const protModelJson = await protModelRes.json();
  assert.equal(protModelJson.error, "protected_site_folder");

  const pilotDir = path.join(TMP_WS, "sites", "barbearia-matheus-correia");
  fs.mkdirSync(pilotDir, { recursive: true });
  const pilotSentinel = "<!-- SENTINEL MATHEUS CORREIA -->";
  fs.writeFileSync(path.join(pilotDir, "index.html"), pilotSentinel, "utf8");
  upsertLead(db, {
    id: "barbearia-matheus-correia",
    nome: "Barbearia Matheus Correia",
    niche: "barbearia",
    qualified: 1,
  });
  const protPilotRes = await fetch(`${baseUrl}/api/leads/barbearia-matheus-correia/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(protPilotRes.status, 200);
  const protPilotJson = await protPilotRes.json();
  assert.equal(protPilotJson.preservedExisting, true);
  assert.equal(fs.readFileSync(path.join(pilotDir, "index.html"), "utf8"), pilotSentinel);

  // 34.2b Bloqueio de path traversal (../) no lead.id
  upsertLead(db, {
    id: "../../escape-11",
    nome: "Teste Traversal",
    niche: "barbearia",
    qualified: 1,
  });
  const travRes = await fetch(`${baseUrl}/api/leads/${encodeURIComponent("../../escape-11")}/demo/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(travRes.status, 400);
  const travJson = await travRes.json();
  assert.equal(travJson.error, "invalid_demo_path");
  assert.equal(fs.existsSync(path.join(TMP_WS, "escape-11")), false);

  // 34.3 Geração com 1 clique via HTTP nos 3 nichos
  for (const spec of [
    { id: "oneclick-barber-11", nome: "Barbearia 1-Clique 11", subnicho: "Barbearia", niche: "barbearia" },
    { id: "oneclick-delivery-11", nome: "Burger 1-Clique 11", subnicho: "Hamburgueria", niche: "delivery" },
    { id: "oneclick-landing-11", nome: "Eletrica 1-Clique 11", subnicho: "Eletricista", niche: "landing" },
  ]) {
    upsertLead(db, {
      ...spec,
      cidade: "Paulista",
      bairro: "Centro",
      estado: "PE",
      whatsapp_digits: "5581999990011",
      qualified: 1,
    });
    const genRes = await fetch(`${baseUrl}/api/leads/${spec.id}/demo/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(genRes.status, 200, `1-click demo generate must succeed for ${spec.niche}`);
    const genJson = await genRes.json();
    assert.equal(genJson.ok, true);
    assert.match(genJson.demoUrl, new RegExp(`/demos/demo-${spec.id}/`));
    assert.equal(fs.existsSync(path.join(TMP_WS, "sites", `demo-${spec.id}`, "index.html")), true);
  }

  // 34.4 Negociador nos 3 nichos cobrindo as 6 objeções principais
  const sixObjections = [
    { text: "Já tenho Instagram.", expect: /instagram|google/i },
    { text: "Não preciso de site.", expect: /297|sem problema|reforco|alternativa|cartao de visitas/i },
    { text: "Está caro.", expect: /250|pix/i },
    { text: "Vou pensar.", expect: /pressa|calma|vontade/i },
    { text: "Já tenho alguém que faz isso.", expect: /parceria|atendido|disposicao|cuidando/i },
    { text: "Não quero pagar mensalidade.", expect: /mensalidade|297/i },
  ];
  for (const niche of ["barbearia", "delivery", "landing"]) {
    const sampleLead = {
      id: `neg-obj-${niche}`,
      nome: `Empresa Teste ${niche}`,
      niche,
      cidade: "Paulista",
      whatsapp_digits: "5581999990022",
      demo_url: `https://demo-neg-${niche}.pages.dev`,
    };
    for (const objCase of sixObjections) {
      const dec = await generateNegotiationDecision({
        lead: sampleLead,
        dossie: "",
        playbook,
        history: [{ direction: "out", body: `Prévia: ${sampleLead.demo_url}` }],
        incomingText: objCase.text,
      });
      assert.equal(dec.action, "reply", `Objection "${objCase.text}" (${niche}) must reply`);
      const normReply = dec.reply.normalize("NFD").replace(/\p{Diacritic}/gu, "");
      assert.match(normReply, objCase.expect, `Objection "${objCase.text}" (${niche}) reply mismatch: ${dec.reply}`);
    }
  }

  // ── 35. Prospecção: SP (6 cidades padrão), deduplicação e isolamento de cidade ──
  assert.deepEqual(buildMapsQueries({ cities: ["Indaiatuba"], niche: "barbearia" }), ["barbearia em Indaiatuba, SP"]);
  assert.deepEqual(buildMapsQueries({ cities: ["Campinas"], niche: "barbearia" }), ["barbearia em Campinas, SP"]);
  assert.deepEqual(buildMapsQueries({ cities: ["Jundiaí", "Sorocaba"], niche: "barbearia" }), [
    "barbearia em Jundiaí, SP",
    "barbearia em Sorocaba, SP",
  ]);
  const allCitiesQueries = buildMapsQueries({ cities: [], niche: "barbearia" });
  assert.ok(allCitiesQueries.includes("barbearia em Indaiatuba, SP"));
  assert.ok(allCitiesQueries.includes("barbearia em Campinas, SP"));
  assert.ok(allCitiesQueries.includes("barbearia em Ribeirão Preto, SP"));

  const realPlaybook = JSON.parse(fs.readFileSync(path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json"), "utf8"));
  const dashCityHtml = fs.readFileSync(path.join(WORKSPACE_ROOT, "automation", "dashboard", "index.html"), "utf8");
  assert.match(dashCityHtml, /<option value="Indaiatuba, SP">Indaiatuba<\/option>/);
  assert.match(dashCityHtml, /<option value="Campinas, SP">Campinas<\/option>/);
  assert.match(dashCityHtml, /Indaiatuba, Campinas, Jundiaí, São José dos Campos, Ribeirão Preto, Sorocaba/);

  // Isolamento de cidade + deduplicação em Recife e Olinda via mock google_maps_web
  let capturedAllCities = null;
  const recifeProspect = await runProspectingBatch({
    db,
    playbook: realPlaybook,
    mode: "google_maps_web",
    niche: "barbearia",
    city: "Recife",
    limit: 5,
    dryRun: true,
    mapsScraperFn: async ({ cities }) => ({
      ok: true,
      queries: buildMapsQueries({ cities, niche: "barbearia" }),
      candidates: [
        {
          id: "recife-barber-1",
          place_id: "place-recife-1",
          nome: "Barbearia Boa Viagem Teste",
          cidade: "Recife",
          bairro: "Boa Viagem",
          estado: "PE",
          endereco: "Av. Conselheiro Aguiar, 100 - Boa Viagem, Recife - PE",
          subnicho: "Barbearia",
          whatsapp: "5581999997101",
          whatsapp_digits: "5581999997101",
          rating: 4.8,
          review_count: 50,
          site_proprio: false,
        },
        {
          id: "recife-barber-dup",
          place_id: "place-recife-1",
          nome: "Barbearia Boa Viagem Teste Dup",
          cidade: "Recife",
          bairro: "Boa Viagem",
          estado: "PE",
          endereco: "Av. Conselheiro Aguiar, 100 - Boa Viagem, Recife - PE",
          subnicho: "Barbearia",
          whatsapp: "5581999997101",
          whatsapp_digits: "5581999997101",
          rating: 4.8,
          review_count: 50,
          site_proprio: false,
        },
        {
          id: "jaboatao-wrong-city",
          place_id: "place-jaboatao-1",
          nome: "Barbearia Jaboatão Fora do Filtro",
          cidade: "Jaboatão dos Guararapes",
          bairro: "Piedade",
          estado: "PE",
          endereco: "Av. Bernardo Vieira de Melo, 500 - Piedade, Jaboatão dos Guararapes - PE",
          subnicho: "Barbearia",
          whatsapp: "5581999997102",
          whatsapp_digits: "5581999997102",
          rating: 4.7,
          review_count: 30,
          site_proprio: false,
        },
      ],
    }),
  });
  assert.equal(recifeProspect.ok, true);
  assert.equal(recifeProspect.added.length, 1, "Only the valid Recife lead should be added (dup and other city excluded)");
  assert.equal(recifeProspect.added[0].cidade, "Recife");
  assert.equal(recifeProspect.skippedDuplicates, 1);

  const olindaProspect = await runProspectingBatch({
    db,
    playbook: realPlaybook,
    mode: "google_maps_web",
    niche: "barbearia",
    city: "",
    limit: 5,
    dryRun: true,
    mapsScraperFn: async ({ cities }) => {
      capturedAllCities = cities;
      return {
        ok: true,
        queries: buildMapsQueries({ cities, niche: "barbearia" }),
        candidates: [
          {
            id: "olinda-barber-1",
            place_id: "place-olinda-1",
            nome: "Barbearia Casa Caiada Teste",
            cidade: "Olinda",
            bairro: "Casa Caiada",
            estado: "PE",
            endereco: "Av. Gov. Carlos de Lima Cavalcanti, 200 - Casa Caiada, Olinda - PE",
            subnicho: "Barbearia",
            whatsapp: "5581999997103",
            whatsapp_digits: "5581999997103",
            rating: 4.9,
            review_count: 42,
            site_proprio: false,
          },
        ],
      };
    },
  });
  assert.equal(olindaProspect.ok, true);
  assert.deepEqual(capturedAllCities, ["Abreu e Lima", "Igarassu", "Paulista", "Recife", "Olinda"]);
  assert.equal(olindaProspect.added[0].cidade, "Olinda");

  console.log("ALL SMOKE TESTS PASSED (35/35 groups verified)");
} finally {
  globalThis.fetch = originalFetch;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (db) {
    db.close();
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}

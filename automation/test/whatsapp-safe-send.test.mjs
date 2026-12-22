import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { getLeadById, getMessages, initDb, updateLeadState, upsertLead } from "../src/db.mjs";
import { handleIncomingMessage, isWhatsAppBusinessAutoReply } from "../src/negotiator.mjs";
import { createAutomationServer } from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");

function makeTmpWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wa-safe-send-"));
  fs.mkdirSync(path.join(root, "sites"), { recursive: true });
  fs.mkdirSync(path.join(root, "prospects"), { recursive: true });
  fs.mkdirSync(path.join(root, "automation", "data"), { recursive: true });
  fs.mkdirSync(path.join(root, "automation", "config"), { recursive: true });
  fs.copyFileSync(
    path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json"),
    path.join(root, "automation", "config", "playbook.json")
  );
  fs.writeFileSync(path.join(root, "prospects", "leads.json"), JSON.stringify({ leads: [] }), "utf8");
  return root;
}

test("WhatsApp Safe Mode, Baileys connection guard (409), reset-outreach e envio real", async () => {
  const tmpRoot = makeTmpWorkspace();
  const dbPath = path.join(tmpRoot, "automation", "data", "test.db");
  const db = initDb(dbPath);
  const playbook = JSON.parse(
    fs.readFileSync(path.join(tmpRoot, "automation", "config", "playbook.json"), "utf8")
  );

  let baileysState = "disconnected";
  const sentCalls = [];
  const stubProvider = {
    mode: "baileys",
    allowRealSend: false,
    async healthCheck() {
      return { ok: true, mode: "baileys", state: baileysState, allowRealSend: this.allowRealSend };
    },
    async sendText(phone, text) {
      if (!this.allowRealSend) {
        return {
          ok: true,
          id: `guarded-sim-${Date.now()}`,
          simulatedGuard: true,
          phone,
          message: "Envio real bloqueado (ALLOW_REAL_WHATSAPP_SEND=false).",
        };
      }
      sentCalls.push({ phone, text });
      return { ok: true, id: `real-msg-${sentCalls.length}`, jid: `${phone}@s.whatsapp.net`, resolvedDigits: phone };
    },
  };

  const TOKEN = "test-token-1234567890";
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${TOKEN}`,
  };

  const server = createAutomationServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      rootDir: tmpRoot,
      dbPath,
      whatsappProvider: "baileys",
      allowRealWhatsappSend: false,
      autoPublishCloudflare: false,
      dashboardAuthToken: TOKEN,
    },
    db,
    provider: stubProvider,
    playbook,
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  try {
    upsertLead(db, {
      id: "lead-wa-1",
      nome: "Barbearia Teste WA",
      cidade: "Abreu e Lima",
      estado: "PE",
      niche: "barbearia",
      whatsapp: "(81) 99999-8888",
      whatsapp_digits: "5581999998888",
      demo_url: "/demos/demo-lead-wa-1/",
      demo_status: "criada",
      stage: "site_pronto",
      proposal_status: "aprovada",
      proposal_text: "Proposta aprovada para Barbearia Teste WA.",
      qualified: 1,
    });

    // 1. Modo Seguro ativo (allowRealSend=false): outreach registra simulacao (simulated=1)
    const simOutRes = await fetch(`${apiBase}/api/leads/lead-wa-1/outreach`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ force: true, skipCooldown: true }),
    });
    assert.equal(simOutRes.status, 200);
    const simOutJson = await simOutRes.json();
    assert.equal(simOutJson.ok, true);
    assert.equal(simOutJson.simulated, true);
    assert.equal(sentCalls.length, 0);

    const msgsAfterSim = getMessages(db, "lead-wa-1", 50);
    assert.equal(msgsAfterSim.length, 1);
    assert.equal(msgsAfterSim[0].simulated, 1);

    // 2. Alternar para Modo Real via POST /api/config/safe-mode
    const modeRes = await fetch(`${apiBase}/api/config/safe-mode`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ allowRealSend: true }),
    });
    assert.equal(modeRes.status, 200);
    const modeJson = await modeRes.json();
    assert.equal(modeJson.allowRealSend, true);
    assert.equal(stubProvider.allowRealSend, true);

    // 3. Resetar simulacao -> remove mensagem simulada e volta stage para site_pronto
    const resetRes = await fetch(`${apiBase}/api/leads/lead-wa-1/reset-outreach`, {
      method: "POST",
      headers: authHeaders,
      body: "{}",
    });
    assert.equal(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.equal(resetJson.ok, true);
    assert.equal(resetJson.removedCount, 1);
    assert.equal(getMessages(db, "lead-wa-1", 50).length, 0);
    const leadAfterReset = getLeadById(db, "lead-wa-1");
    assert.equal(leadAfterReset.stage, "site_pronto");
    assert.equal(leadAfterReset.outreach_count, 0);
    assert.equal(leadAfterReset.proposal_status, "aprovada");

    // 4. Com Modo Real ativo mas Baileys desconectado -> 409 sem gravar mensagem falsa
    baileysState = "disconnected";
    const disconnOut = await fetch(`${apiBase}/api/leads/lead-wa-1/outreach`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ force: true, skipCooldown: true }),
    });
    assert.equal(disconnOut.status, 409);
    const disconnJson = await disconnOut.json();
    assert.equal(disconnJson.error, "whatsapp_not_connected");
    assert.equal(getMessages(db, "lead-wa-1", 50).length, 0);

    const disconnManual = await fetch(`${apiBase}/api/leads/lead-wa-1/manual-reply`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ text: "Olá!" }),
    });
    assert.equal(disconnManual.status, 409);
    assert.equal(getMessages(db, "lead-wa-1", 50).length, 0);

    // 5. Com Baileys conectado (state === "open") -> envia de verdade e grava simulated=0
    baileysState = "open";
    const realOut = await fetch(`${apiBase}/api/leads/lead-wa-1/outreach`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ force: true, skipCooldown: true }),
    });
    assert.equal(realOut.status, 200);
    const realOutJson = await realOut.json();
    assert.equal(realOutJson.ok, true);
    assert.equal(realOutJson.simulated, false);
    assert.equal(sentCalls.length, 1);

    const realManual = await fetch(`${apiBase}/api/leads/lead-wa-1/manual-reply`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ text: "Mensagem manual real" }),
    });
    assert.equal(realManual.status, 200);
    const realManualJson = await realManual.json();
    assert.equal(realManualJson.ok, true);
    assert.equal(realManualJson.simulated, false);
    assert.equal(sentCalls.length, 2);

    const finalMsgs = getMessages(db, "lead-wa-1", 50);
    assert.equal(finalMsgs.length, 2);
    assert.equal(finalMsgs[0].simulated, 0);
    assert.equal(finalMsgs[1].simulated, 0);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Anti-saudação WhatsApp Business: cooldown 15s, filtro heurístico e liberação em resposta humana real", async () => {
  assert.equal(isWhatsAppBusinessAutoReply("A Barbearia Alfa agradece seu contato! Atendemos por ordem de chegada."), true);
  assert.equal(isWhatsAppBusinessAutoReply("Em breve responderemos sua mensagem."), true);
  assert.equal(
    isWhatsAppBusinessAutoReply(
      "🍔 Olá, seja bem-vindo ao Praia Burger! Faça seu pedido pelo nosso aplicativo: 🎁 15% OFF com cupom CLIENTE. Acesse nosso cardápio e Peça agora: https://instadelivery.com.br/praiaburger"
    ),
    true
  );
  assert.equal(isWhatsAppBusinessAutoReply("Oi, quanto custa o site?"), false);

  const tmpRoot = makeTmpWorkspace();
  const db = initDb(path.join(tmpRoot, "automation", "data", "autoreply.db"));
  const playbook = JSON.parse(
    fs.readFileSync(path.join(tmpRoot, "automation", "config", "playbook.json"), "utf8")
  );

  const sentReplies = [];
  const stubProvider = {
    mode: "baileys",
    allowRealSend: true,
    async healthCheck() {
      return { ok: true, mode: "baileys", state: "open", allowRealSend: true };
    },
    async sendText(phone, text) {
      sentReplies.push({ phone, text });
      return { ok: true, id: `reply-${sentReplies.length}` };
    },
  };

  try {
    const nowIso = new Date().toISOString();
    upsertLead(db, {
      id: "lead-autoreply-1",
      nome: "Barbearia Saudacao",
      cidade: "Abreu e Lima",
      estado: "PE",
      niche: "barbearia",
      whatsapp: "(81) 98888-7777",
      whatsapp_digits: "5581988887777",
      stage: "aguardando_resposta",
      proposal_status: "aprovada",
      last_outbound_at: nowIso,
      qualified: 1,
    });
    // Simula que ja houve 1o contato enviado
    db.prepare(
      "INSERT INTO messages (lead_id, direction, body, provider_msg_id, author, simulated, created_at) VALUES (?, 'out', 'Ola!', 'out-1', 'agente_ia', 0, ?)"
    ).run("lead-autoreply-1", nowIso);

    // 1. Mensagem recebida dentro dos 15s pos-outreach -> ignorada pela IA, registrada no chat, sem mudar stage
    const cooldownRes = await handleIncomingMessage({
      db,
      provider: stubProvider,
      playbook,
      config: { geminiApiKey: "" },
      workspaceRoot: tmpRoot,
      incoming: { phone: "5581988887777", text: "Qualquer mensagem em 2s", msgId: "in-cd-1" },
    });
    assert.equal(cooldownRes.handled, false);
    assert.equal(cooldownRes.reason, "post_outreach_cooldown");
    assert.equal(sentReplies.length, 0);
    assert.equal(getLeadById(db, "lead-autoreply-1").stage, "aguardando_resposta");

    // Avanca last_outbound_at para 60s atras (fora do cooldown de 15s)
    const oldIso = new Date(Date.now() - 60000).toISOString();
    updateLeadState(db, "lead-autoreply-1", { last_outbound_at: oldIso });

    // 2. Saudacao automatica do WhatsApp Business >15s apos outreach -> filtrada sem acionar IA
    const autoRes = await handleIncomingMessage({
      db,
      provider: stubProvider,
      playbook,
      config: { geminiApiKey: "" },
      workspaceRoot: tmpRoot,
      incoming: {
        phone: "5581988887777",
        text: "Olá! A Barbearia Saudacao agradece seu contato. Atendemos por ordem de chegada, em breve responderemos.",
        msgId: "in-auto-1",
      },
    });
    assert.equal(autoRes.handled, false);
    assert.equal(autoRes.reason, "whatsapp_business_autoreply");
    assert.equal(autoRes.isAutoReply, true);
    assert.equal(sentReplies.length, 0);

    const msgsAfterAuto = getMessages(db, "lead-autoreply-1", 50);
    const autoMsg = msgsAfterAuto.find((m) => m.provider_msg_id === "in-auto-1");
    assert.equal(autoMsg?.author, "Auto-resposta WhatsApp Business");

    // 3. Mensagem humana real -> IA responde normalmente
    const humanRes = await handleIncomingMessage({
      db,
      provider: stubProvider,
      playbook,
      config: { geminiApiKey: "" },
      workspaceRoot: tmpRoot,
      incoming: { phone: "5581988887777", text: "Quanto custa?", msgId: "in-human-1" },
    });
    assert.equal(humanRes.handled, true);
    assert.equal(sentReplies.length, 1);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

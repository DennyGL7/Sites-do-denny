import fs from "node:fs";
import path from "node:path";
import pino from "pino";
import QRCode from "qrcode";
import * as baileys from "@whiskeysockets/baileys";
import { isValidBrMobilePhone, normalizeBrPhone, phoneMatchKeys } from "./db.mjs";

/**
 * Cleans a phone number and builds Brazilian WhatsApp lookup candidates (with and without the 9th digit)
 * without requiring the contact to be saved in the phonebook or store.contacts.
 */
export function buildBrWhatsAppCandidates(rawPhone) {
  const digits = normalizeBrPhone(rawPhone);
  if (!digits) return [];
  if (digits.startsWith("55") && digits.length === 13) {
    const with9 = digits;
    const without9 = `${digits.slice(0, 4)}${digits.slice(5)}`;
    return [with9, without9];
  }
  if (digits.startsWith("55") && digits.length === 12) {
    const with9 = `${digits.slice(0, 4)}9${digits.slice(4)}`;
    const without9 = digits;
    return [with9, without9];
  }
  return [digits];
}

const makeWASocket = baileys.default || baileys.makeWASocket;
const {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} = baileys;

function extractTextFromMessage(messageObj) {
  if (!messageObj || typeof messageObj !== "object") return "";
  if (typeof messageObj.conversation === "string") return messageObj.conversation;
  if (typeof messageObj.extendedTextMessage?.text === "string") {
    return messageObj.extendedTextMessage.text;
  }
  if (typeof messageObj.imageMessage?.caption === "string") {
    return messageObj.imageMessage.caption;
  }
  if (typeof messageObj.videoMessage?.caption === "string") {
    return messageObj.videoMessage.caption;
  }
  if (typeof messageObj.buttonsResponseMessage?.selectedDisplayText === "string") {
    return messageObj.buttonsResponseMessage.selectedDisplayText;
  }
  if (typeof messageObj.listResponseMessage?.title === "string") {
    return messageObj.listResponseMessage.title;
  }
  return "";
}

/**
 * Normalizes a direct @whiskeysockets/baileys WAMessage and filters out groups, self-messages, and noise.
 */
export function parseBaileysMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return { ignore: true, reason: "invalid_message" };
  }
  const key = msg.key ?? {};
  if (key.fromMe === true) {
    return { ignore: true, reason: "from_me" };
  }

  const rawJid = String(
    key.remoteJidAlt && String(key.remoteJidAlt).includes("@s.whatsapp.net")
      ? key.remoteJidAlt
      : key.remoteJid ?? ""
  ).trim();

  if (!rawJid) {
    return { ignore: true, reason: "missing_remote_jid" };
  }
  if (rawJid.endsWith("@g.us") || rawJid === "status@broadcast" || rawJid.endsWith("@newsletter")) {
    return { ignore: true, reason: "non_direct_chat" };
  }

  const phone = normalizeBrPhone(rawJid);
  if (!phone) {
    return { ignore: true, reason: "invalid_phone" };
  }

  const text = extractTextFromMessage(msg.message).trim();
  if (!text) {
    return { ignore: true, reason: "empty_text" };
  }

  return {
    ignore: false,
    event: "messages.upsert",
    phone,
    remoteJid: rawJid,
    text,
    msgId: key.id ? String(key.id) : null,
    pushName: msg.pushName ? String(msg.pushName) : null,
  };
}

/**
 * Normalizes an Evolution API v2 webhook payload (kept for backwards-compatible tests/webhooks).
 */
export function parseEvolutionWebhook(payload) {
  if (!payload || typeof payload !== "object") {
    return { ignore: true, reason: "invalid_payload" };
  }
  const eventNorm = String(payload.event ?? "").trim().toLowerCase().replace(/_/g, ".");
  if (eventNorm !== "messages.upsert") {
    return { ignore: true, reason: `unsupported_event:${eventNorm || "none"}` };
  }
  const data = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  if (!data || typeof data !== "object") {
    return { ignore: true, reason: "missing_data" };
  }
  const parsed = parseBaileysMessage(data);
  if (parsed.ignore) return parsed;
  return {
    ...parsed,
    instance: payload.instance ?? null,
  };
}

/**
 * Native WhatsApp provider powered directly by @whiskeysockets/baileys with local ./auth_info storage.
 */
export class BaileysWhatsAppProvider {
  constructor({ authDir, allowRealSend = false, onIncomingMessage = null }) {
    this.mode = "baileys";
    this.authDir = authDir;
    this.allowRealSend = Boolean(allowRealSend);
    this.onIncomingMessage = onIncomingMessage;
    this.state = "disconnected";
    this.latestQrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    this.sock = null;
    this._connectPromise = null;
    this._reconnectTimer = null;
    this._qrWaiters = [];
  }

  hasSavedSession() {
    return fs.existsSync(path.join(this.authDir, "creds.json"));
  }

  _notifyQrWaiters() {
    if (this._qrWaiters.length === 0) return;
    const waiters = this._qrWaiters.splice(0, this._qrWaiters.length);
    for (const resolve of waiters) {
      resolve();
    }
  }

  async connect() {
    if (this.sock && this.state === "open") {
      return { ok: true, state: this.state, connectedUser: this.connectedUser };
    }
    if (this._connectPromise) {
      return this._connectPromise;
    }

    this._connectPromise = (async () => {
      try {
        if (this._reconnectTimer) {
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = null;
        }
        this.state = "connecting";
        this.lastError = null;
        console.log("[baileys] connecting...");
        fs.mkdirSync(this.authDir, { recursive: true });

        const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
        let version;
        try {
          const latest = await Promise.race([
            fetchLatestBaileysVersion(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("fetchLatestBaileysVersion timeout")), 4000)),
          ]);
          version = latest?.version || [2, 3000, 1023223821];
        } catch (verErr) {
          console.warn("[baileys] version fetch fallback:", verErr?.message || "timeout");
          version = [2, 3000, 1023223821];
        }

        const sock = makeWASocket({
          version,
          auth: state,
          logger: pino({ level: "silent" }),
          printQRInTerminal: false,
          syncFullHistory: false,
          browser: Browsers.ubuntu("Site-Denny"),
        });

        this.sock = sock;
        this._sentByAutomationIds = this._sentByAutomationIds || new Set();
        this.markAutomatedSend = (msgId) => {
          const id = String(msgId || "").trim();
          if (!id) return;
          this._sentByAutomationIds.add(id);
          if (this._sentByAutomationIds.size > 500) {
            const first = this._sentByAutomationIds.values().next().value;
            this._sentByAutomationIds.delete(first);
          }
        };
        this.sendPresenceComposing = async (jid, durationMs = 1500) => {
          if (!this.sock || typeof this.sock.sendPresenceUpdate !== "function" || !jid) return;
          try {
            await this.sock.sendPresenceUpdate("composing", jid);
            await new Promise((r) => setTimeout(r, Math.max(300, Math.min(4000, durationMs))));
            await this.sock.sendPresenceUpdate("paused", jid);
          } catch {}
        };

        sock.ev.on("creds.update", saveCreds);

        sock.ev.on("connection.update", async (update) => {
          const { connection, lastDisconnect, qr } = update;
          if (qr) {
            try {
              this.latestQrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
              this.state = "qr_ready";
              console.log("[baileys] qr ready");
              this._notifyQrWaiters();
            } catch (err) {
              this.lastError = err.message;
              console.error("[baileys] qr encode error:", err.message);
              this._notifyQrWaiters();
            }
          }

          if (connection === "open") {
            this.state = "open";
            this.latestQrDataUrl = null;
            this.connectedUser = sock.user?.id || null;
            this.lastError = null;
            console.log(`[baileys] connected (${this.connectedUser || "session"})`);
            this._notifyQrWaiters();
          } else if (connection === "close") {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const errMsg = lastDisconnect?.error?.message || "";
            this.sock = null;
            console.warn(`[baileys] disconnected: code=${statusCode ?? "unknown"} msg=${errMsg || "closed"}`);

            if (statusCode === DisconnectReason.loggedOut) {
              this.state = "logged_out";
              this.latestQrDataUrl = null;
              this.connectedUser = null;
              this.lastError = "Sessão desconectada pelo aparelho. Limpe a sessão e escaneie novamente.";
              this._notifyQrWaiters();
            } else {
              this.state = "reconnecting";
              this.lastError = errMsg || null;
              this._notifyQrWaiters();
              this._reconnectTimer = setTimeout(() => {
                this._reconnectTimer = null;
                this.connect().catch(() => {});
              }, 2500);
            }
          }
        });

        sock.ev.on("messages.upsert", async ({ messages, type }) => {
          if (type !== "notify" || !Array.isArray(messages)) return;
          for (const msg of messages) {
            const key = msg?.key || {};
            // Detecção de envio manual pelo próprio WhatsApp conectado (fromMe fora da automação)
            if (key.fromMe === true) {
              const msgId = String(key.id || "");
              const isAutomated = msgId && this._sentByAutomationIds?.has(msgId);
              if (!isAutomated && typeof this.onManualFromMe === "function") {
                try {
                  await this.onManualFromMe({
                    remoteJid: key.remoteJid || "",
                    messageId: msgId,
                  });
                } catch (err) {
                  console.error("[baileys] manual fromMe handler error:", err.message);
                }
              }
              continue;
            }
            const parsed = parseBaileysMessage(msg);
            if (parsed.ignore) continue;
            if (typeof this.onIncomingMessage === "function") {
              try {
                await this.onIncomingMessage(parsed);
              } catch (err) {
                console.error("[baileys] incoming message handler error:", err.message);
              }
            }
          }
        });

        return { ok: true, state: this.state };
      } catch (err) {
        this.state = "disconnected";
        this.lastError = err.message;
        console.error("[baileys] connect error:", err.message);
        this._notifyQrWaiters();
        return { ok: false, state: this.state, error: err.message };
      } finally {
        this._connectPromise = null;
      }
    })();

    return this._connectPromise;
  }

  async getQrCode(waitMs = 15000) {
    if (this.state === "disconnected" || this.state === "logged_out" || !this.sock) {
      await this.connect();
    }

    if (!this.latestQrDataUrl && this.state !== "open" && !this.lastError) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          const idx = this._qrWaiters.indexOf(done);
          if (idx >= 0) this._qrWaiters.splice(idx, 1);
          resolve();
        }, waitMs);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this._qrWaiters.push(done);
      });
    }

    return {
      ok: Boolean(this.latestQrDataUrl) || this.state === "open",
      state: this.state,
      base64: this.latestQrDataUrl,
      connectedUser: this.connectedUser,
      lastError: this.lastError,
      message:
        this.state === "open"
          ? `WhatsApp já conectado (${this.connectedUser || "sessão ativa"}).`
          : this.latestQrDataUrl
            ? "Escaneie este QR Code no WhatsApp (Aparelhos conectados)."
            : this.lastError || "Aguardando geração do QR Code pelo WhatsApp Web...",
    };
  }

  async disconnect({ clearSession = false } = {}) {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.sock) {
      try {
        this.sock.end(undefined);
      } catch {
        // ignore close error
      }
      this.sock = null;
    }
    this.state = "disconnected";
    this.latestQrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    if (clearSession && fs.existsSync(this.authDir)) {
      for (const entry of fs.readdirSync(this.authDir)) {
        fs.rmSync(path.join(this.authDir, entry), { recursive: true, force: true });
      }
      fs.mkdirSync(this.authDir, { recursive: true });
    }
    return { ok: true, state: this.state, clearedSession: Boolean(clearSession) };
  }

  async healthCheck() {
    return {
      ok: true,
      reachable: true,
      mode: this.mode,
      state: this.state,
      connectedUser: this.connectedUser,
      hasSavedSession: this.hasSavedSession(),
      allowRealSend: this.allowRealSend,
      lastError: this.lastError,
    };
  }

  /**
   * Resolves the canonical WhatsApp JID via sock.onWhatsApp (checking with and without the 9th digit)
   * without requiring contacts to exist in the phone address book or store.contacts.
   */
  async resolveWhatsAppJid(phone) {
    if (!this.sock || this.state !== "open") {
      return { checked: false, exists: false, jid: null, resolvedDigits: null, reason: "baileys_not_connected" };
    }
    const candidates = buildBrWhatsAppCandidates(phone);
    if (candidates.length === 0) {
      return { checked: true, exists: false, jid: null, resolvedDigits: null, reason: "invalid_phone" };
    }
    const results = await this.sock.onWhatsApp(...candidates);
    const hit = Array.isArray(results) ? results.find((r) => r && r.exists === true && r.jid) : null;
    if (!hit) {
      return { checked: true, exists: false, jid: null, resolvedDigits: null };
    }
    const jid = String(hit.jid);
    const resolvedDigits = jid.split("@")[0] || null;
    return { checked: true, exists: true, jid, resolvedDigits };
  }

  async sendText(phone, text) {
    const normalized = normalizeBrPhone(phone);
    if (!this.allowRealSend) {
      return {
        ok: true,
        id: `guarded-sim-${Date.now()}`,
        simulatedGuard: true,
        phone: normalized,
        message: "Envio real bloqueado (ALLOW_REAL_WHATSAPP_SEND=false).",
      };
    }
    if (!this.sock || this.state !== "open") {
      throw new Error("WhatsApp não conectado via Baileys. Escaneie o QR Code no painel.");
    }
    const resolved = await this.resolveWhatsAppJid(normalized);
    if (!resolved.exists || !resolved.jid) {
      throw new Error("Número não encontrado no WhatsApp (onWhatsApp=false com e sem 9º dígito).");
    }
    const sent = await this.sock.sendMessage(resolved.jid, { text });
    const sentId = sent?.key?.id ?? null;
    if (sentId && typeof this.markAutomatedSend === "function") {
      this.markAutomatedSend(sentId);
    }
    return {
      ok: true,
      id: sentId,
      jid: resolved.jid,
      resolvedDigits: resolved.resolvedDigits,
      raw: sent,
    };
  }

  /**
   * Read-only check via Baileys onWhatsApp + getBusinessProfile + fetchStatus (sends ZERO messages).
   */
  async verifyWhatsAppAccount(phone) {
    if (!this.sock || this.state !== "open") {
      return { checked: false, exists: null, reason: "baileys_not_connected" };
    }
    const candidates = buildBrWhatsAppCandidates(phone);
    if (candidates.length === 0) {
      return {
        checked: true,
        exists: false,
        jid: null,
        isBusiness: false,
        profileName: null,
        businessCategory: null,
        businessDescription: null,
        statusText: null,
      };
    }

    try {
      const resolved = await this.resolveWhatsAppJid(phone);
      if (!resolved.exists || !resolved.jid) {
        return {
          checked: true,
          exists: false,
          jid: null,
          isBusiness: false,
          profileName: null,
          businessCategory: null,
          businessDescription: null,
          statusText: null,
        };
      }

      const jid = resolved.jid;
      const bp =
        typeof this.sock.getBusinessProfile === "function"
          ? await this.sock.getBusinessProfile(jid).catch(() => null)
          : null;
      const rawStatus =
        typeof this.sock.fetchStatus === "function"
          ? await this.sock.fetchStatus(jid).catch(() => null)
          : null;

      let statusText = null;
      if (typeof rawStatus?.status === "string") {
        statusText = rawStatus.status.trim() || null;
      } else if (Array.isArray(rawStatus) && typeof rawStatus[0]?.status?.status === "string") {
        statusText = rawStatus[0].status.status.trim() || null;
      }

      const businessCategory = bp?.category ? String(bp.category).trim() : null;
      const businessDescription = bp?.description ? String(bp.description).trim() : null;
      const businessAddress = bp?.address ? String(bp.address).trim() : null;
      const isBusiness = Boolean(bp && (businessDescription || businessCategory || businessAddress || bp.website || bp.wid));

      const summaryParts = [];
      if (isBusiness) {
        summaryParts.push("WhatsApp Business");
        if (businessCategory) summaryParts.push(businessCategory);
        if (businessDescription) summaryParts.push(businessDescription.slice(0, 80));
      } else {
        summaryParts.push("Conta comum");
      }
      if (statusText) {
        summaryParts.push(`Recado: ${statusText.slice(0, 60)}`);
      }

      return {
        checked: true,
        exists: true,
        jid,
        isBusiness,
        profileName: summaryParts.join(" · "),
        businessCategory,
        businessDescription,
        businessAddress,
        statusText,
      };
    } catch (err) {
      return {
        checked: false,
        exists: null,
        reason: err.message,
      };
    }
  }
}

/**
 * In-memory simulated WhatsApp provider for safe local testing without real messages.
 */
export class MockWhatsAppProvider {
  constructor() {
    this.mode = "mock";
    this.allowRealSend = false;
    this.sentLog = [];
    this._seq = 0;
    this.mockVerificationMap = new Map();
  }

  async healthCheck() {
    return {
      ok: true,
      reachable: true,
      mode: "mock",
      state: "simulated",
    };
  }

  async getQrCode() {
    return {
      ok: false,
      simulated: true,
      state: "simulated",
      message: "Modo simulador ativo. Defina WHATSAPP_PROVIDER=baileys no .env para gerar o QR Code real.",
    };
  }

  async disconnect() {
    return { ok: true, state: "simulated" };
  }

  async sendText(phone, text) {
    this._seq += 1;
    const id = `mock-out-${Date.now()}-${this._seq}`;
    const resolvedDigits = normalizeBrPhone(phone);
    const jid = resolvedDigits ? `${resolvedDigits}@s.whatsapp.net` : null;
    const entry = {
      id,
      phone: resolvedDigits,
      jid,
      text,
      at: new Date().toISOString(),
    };
    this.sentLog.push(entry);
    return { ok: true, id, jid, resolvedDigits, entry };
  }

  async verifyWhatsAppAccount(phone) {
    const normalized = normalizeBrPhone(phone);
    if (this.mockVerificationMap.has(normalized)) {
      return this.mockVerificationMap.get(normalized);
    }
    const valid = isValidBrMobilePhone(normalized);
    return {
      checked: true,
      exists: valid,
      jid: valid ? `${normalized}@s.whatsapp.net` : null,
      isBusiness: valid,
      profileName: valid ? "WhatsApp Business · Barbearia (Simulação)" : null,
      businessCategory: valid ? "Barbearia" : null,
      businessDescription: null,
      statusText: null,
    };
  }
}

export function createWhatsAppProvider(config, hooks = {}) {
  if (config.whatsappProvider === "baileys" || config.whatsappProvider === "evolution") {
    return new BaileysWhatsAppProvider({
      authDir: config.baileysAuthDir,
      allowRealSend: config.allowRealSend,
      onIncomingMessage: hooks.onIncomingMessage ?? null,
    });
  }
  return new MockWhatsAppProvider();
}

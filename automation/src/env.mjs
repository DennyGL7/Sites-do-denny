import fs from "node:fs";
import path from "node:path";

/**
 * Parses simple KEY=VALUE lines from an .env file without overwriting process.env.
 */
export function parseDotEnv(text) {
  const result = {};
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Loads automation runtime configuration from environment variables and automation/.env.
 */
export function loadConfig(rootDir = process.cwd()) {
  const envFilePath = path.join(rootDir, "automation", ".env");
  let fileEnv = {};
  if (fs.existsSync(envFilePath)) {
    fileEnv = parseDotEnv(fs.readFileSync(envFilePath, "utf8"));
  }

  const get = (key, fallback = "") => {
    const val = process.env[key] ?? fileEnv[key];
    return val === undefined || val === "" ? fallback : val;
  };

  const portNum = Number.parseInt(get("PORT", "8790"), 10);

  return {
    rootDir,
    envFilePath,
    host: get("HOST", "127.0.0.1"),
    port: Number.isFinite(portNum) && portNum > 0 ? portNum : 8790,
    whatsappProvider: get("WHATSAPP_PROVIDER", "mock").toLowerCase(),
    allowRealSend: get("ALLOW_REAL_WHATSAPP_SEND", "false").toLowerCase() === "true",
    evolutionBaseUrl: get("EVOLUTION_BASE_URL", "http://127.0.0.1:8080").replace(/\/+$/, ""),
    evolutionApiKey: get("EVOLUTION_API_KEY", ""),
    evolutionInstance: get("EVOLUTION_INSTANCE", "site-denny-vendas"),
    webhookPublicUrl: get("WEBHOOK_PUBLIC_URL", ""),
    webhookSecret: get("WEBHOOK_SECRET", ""),
    enableEvolutionWebhook: get("ENABLE_EVOLUTION_WEBHOOK", "false").toLowerCase() === "true",
    geminiApiKey: get("GEMINI_API_KEY", ""),
    geminiModel: get("GEMINI_MODEL", "gemini-3.5-flash-lite"),
    prospectMode: get("PROSPECT_MODE", "google_maps_web").toLowerCase(),
    chromiumExecutablePath: get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", ""),
    cloudflareApiToken: get("CLOUDFLARE_API_TOKEN", ""),
    cloudflareAccountId: get("CLOUDFLARE_ACCOUNT_ID", ""),
    prospectDailyTarget: Math.min(20, Math.max(1, Number.parseInt(get("PROSPECT_DAILY_TARGET", "10"), 10) || 10)),
    handoffWhatsApp: get("HANDOFF_WHATSAPP", ""),
    dashboardAuthToken: get("DASHBOARD_AUTH_TOKEN", ""),
    baileysAuthDir: get("BAILEYS_AUTH_DIR", path.join(rootDir, "auth_info")),
    pipelineIntervalMs: Math.max(5000, Number.parseInt(get("PIPELINE_INTERVAL_MS", "30000"), 10) || 30000),
    autoPublishCloudflare: get("AUTO_PUBLISH_CLOUDFLARE", "true").toLowerCase() === "true",
    dbPath: get("AUTOMATION_DB_PATH", path.join(rootDir, "automation", "data", "automation.db")),
    leadsJsonPath: path.join(rootDir, "prospects", "leads.json"),
    playbookPath: path.join(rootDir, "automation", "config", "playbook.json"),
  };
}

import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDb, syncLeadsFromJson } from "./db.mjs";
import { loadConfig } from "./env.mjs";
import { loadPlaybook } from "./negotiator.mjs";
import { isAggregatorOrMissingSite, runProspectingBatch } from "./prospector.mjs";

export { isAggregatorOrMissingSite };

function printUsage() {
  console.log(`Radar de Prospecção de Barbearias (Simulação ou Google Places API New)

Uso:
  node automation/src/radar.mjs [--mode simulacao|google_places] [--city "Abreu e Lima"] [--query "barbearia em Abreu e Lima PE"] [--max 8] [--dry-run]

Opções:
  --mode M        simulacao (padrão seguro) ou google_places
  --niche N       barbearia (padrão) ou delivery (pizzarias e hamburguerias)
  --city "..."    Filtra por cidade (Abreu e Lima, Igarassu ou Paulista)
  --query "..."   Busca textual no Google Places (usado quando --mode google_places)
  --max N         Quantidade alvo de leads qualificados (1..10, padrão: 8)
  --dry-run       Mostra os leads qualificados e descartados sem gravar no SQLite
  --help          Exibe esta ajuda
`);
}

function parseArgs(argv) {
  const opts = {
    mode: "simulacao",
    niche: "barbearia",
    city: "",
    query: "",
    max: 8,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--mode") opts.mode = String(argv[++i] ?? "simulacao").trim();
    else if (arg === "--niche") opts.niche = String(argv[++i] ?? "barbearia").trim();
    else if (arg === "--city") opts.city = String(argv[++i] ?? "").trim();
    else if (arg === "--query") opts.query = String(argv[++i] ?? "").trim();
    else if (arg === "--max") {
      opts.max = Math.min(10, Math.max(1, Number.parseInt(argv[++i] ?? "8", 10) || 8));
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const config = loadConfig(process.cwd());
  const playbook = loadPlaybook(config.playbookPath);

  if (opts.mode === "google_places" && !config.googlePlacesApiKey) {
    console.error(
      "Erro: GOOGLE_PLACES_API_KEY não configurada em automation/.env. Use --mode simulacao para testar sem chave."
    );
    process.exit(1);
  }

  const db = initDb(config.dbPath);
  if (!opts.dryRun) {
    syncLeadsFromJson(db, config.leadsJsonPath, config.rootDir);
  }

  const result = await runProspectingBatch({
    db,
    playbook,
    mode: opts.mode,
    niche: opts.niche,
    city: opts.city,
    limit: opts.max,
    query: opts.query,
    chromiumExecutablePath: config.chromiumExecutablePath || "",
    dryRun: opts.dryRun,
  });

  db.close();

  if (!result.ok) {
    console.error(`Bloqueado: ${result.message || result.error}`);
    process.exit(1);
  }

  console.log(
    `[radar:${result.mode}] Encontrados=${result.foundCount} | Qualificados=${result.qualifiedCount} | Duplicados=${result.skippedDuplicates} | Blocklist=${result.skippedBlocklist} | Descartados=${result.skippedUnqualified}`
  );
  if (opts.dryRun) {
    console.log(JSON.stringify({ added: result.added, rejected: result.rejected }, null, 2));
  }
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

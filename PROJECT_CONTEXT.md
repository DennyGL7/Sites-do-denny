# PROJECT_CONTEXT.md — site-denny

> Documento de contexto compartilhado entre IAs (ChatGPT, Gemini, Antigravity).
> Gerado por análise estática em 2026-12-11. Legenda: ✅ verificado no código/config · ⚠️ parcial/inconsistente · 🗺️ planejado · ❓ não verificado.
> **Não foi executado nenhum teste nem o servidor** durante a análise (a execução do smoke test foi cancelada). Não há `git` disponível no PATH do shell usado, então histórico/estado git é desconhecido.

## 1. Objetivo e funcionamento geral
"Fábrica de sites locais": sistema que prospecta negócios locais sem site próprio (nichos `barbearia` e `delivery` — pizzarias/hamburguerias) em **Abreu e Lima, Igarassu e Paulista (PE)**, gera sites demonstrativos não oficiais, publica na Cloudflare, cria proposta/mensagem de abordagem via IA (Gemini), envia por WhatsApp (Baileys) após **aprovação humana**, negocia respostas com IA seguindo um playbook e faz *handoff* ao humano no fechamento.

Fluxo (✅ conforme código/skills): prospecção (Playwright + Google Maps Web) → lead `qualificado` no SQLite → build da demo (`sites/demo-<slug>`) a partir de `templates/` → deploy Cloudflare → copy da proposta (Gemini) → aprovação humana no dashboard → envio WhatsApp (com travas) → respostas tratadas pelo Closer (IA + playbook) → handoff/opt-out.

Oferta comercial (playbook.json ✅): Site R$ 297 pagamento único, hospedagem Cloudflare inclusa, 2 alterações grátis; depois R$ 30/alteração ou R$ 60/mês opcional; piso Pix R$ 250 (só sob objeção de preço, até 15% desconto).

## 2. Tecnologias
- Node.js (ESM, `"type":"module"`; Docker usa `node:24-slim`). Usa `node:sqlite` (`DatabaseSync`) — requer Node recente. Servidor HTTP próprio (sem framework).
- Deps (package.json): `@whiskeysockets/baileys ^7.2`, `pino`, `playwright-core`, `qrcode`, `sharp`, `wrangler`; dev: `cf`.
- Gemini API (modelo padrão `gemini-3.5-flash-lite`), Cloudflare Pages via wrangler, Docker/Docker Compose, Chromium do sistema no container.
- Sites gerados: HTML/CSS/JS estático (sem build).

## 3. Estrutura de pastas
```
.agent/skills/        closer.md, construtor.md, copywriter.md, prospector.md (instruções dos "agentes")
automation/
  src/                server.mjs, pipeline.js, db.mjs, prospector.mjs, maps-scraper.mjs,
                      demo-builder.mjs, brand-assets.mjs, negotiator.mjs,
                      whatsapp-provider.mjs, radar.mjs, env.mjs
  config/playbook.json  regras comerciais, guardrails, objeções, opt-out
  dashboard/index.html  UI do painel
  data/               automation.db (+wal/shm) — gitignored
  assets/             ai-barber/, ai-delivery/ (imagens de banco geradas por IA)
  evolution/          docker-compose.yml + .env.example (legado Evolution API)
  test/smoke.test.mjs
  README.md, .env.example
docs/padrao-qualidade.md  checklist de qualidade dos sites
templates/            barbearia-padrao/, delivery-padrao/ (script.js, styles.css)
sites/                ~15 pastas (demo-*, barbearia-matheus-correia) com index.html, script.js, styles.css, demo-config.*, dossie.md, _headers, cloudflare.config.ts, assets/
prospects/leads.json  lista de leads (sincronizada com o SQLite)
auth_info/            sessão Baileys (gitignored — sensível)
Dockerfile, docker-compose.yml, .env.docker.example, .env (gitignored)
```

## 4. Funcionalidades
### Implementadas (✅ presentes no código; funcionamento em runtime ❓ não testado)
- Servidor HTTP + dashboard (`/`), `/health`, `/demos/*`.
- API `/api/*` (opcionalmente protegida por `DASHBOARD_AUTH_TOKEN`, Bearer ou `?token=`): status, metrics, playbook, pause/resume/mode, pipeline status/tick/run-batch, leads, sync-leads, ai/test, prospect/run e runs, handoffs, blocklist (GET/DELETE), logs, config/whatsapp, whatsapp connect/qr/disconnect/test-connection, proposals (refresh-pending, aprovar, regenerar), demos (regenerate-all, gerar, publicar, deploy por slug), toggle pause por lead, outreach, resposta manual, outcome, block, simulação de resposta, mensagens do lead (`/api/leads/audit-whatsapp`).
- Worker de pipeline periódico (`PIPELINE_INTERVAL_MS`, padrão 30s).
- Guardrails (playbook): aprovação humana obrigatória, ≥45s entre envios, máx. 6 novos contatos/dia, horário 09–18h America/Recife, follow-up após 48h (máx. 1), circuit breaker após 3 erros, opt-out → blocklist.
- Trava `ALLOW_REAL_WHATSAPP_SEND=false` por padrão.
- Banco SQLite: tabelas `leads, messages, handoffs, blocklist, automation_settings, audit_logs, prospecting_runs`.
- Deploy Cloudflare **Pages** via wrangler (`demo-builder.mjs`), URL `https://demo-<slug>.pages.dev`.
- Scripts npm: `automation`, `radar`, `automation:test`.

### Parcial / inconsistente ⚠️
- Legado Evolution API: ainda existem `automation/evolution/`, variáveis `EVOLUTION_*`, rota `/webhook/evolution` e alias `/api/evolution/setup`, embora o README diga que Evolution foi removido em favor do Baileys.
- `radar.mjs` documenta modos `simulacao|google_places`, enquanto o modo padrão do sistema é `google_maps_web`.
- Nicho `delivery`: há templates, assets, skill e objeções, mas o smoke test só filtra barbearias (`isBarbershopLead`) e o `demo-builder` comenta "deploys a barbershop demo" ❓ — suporte completo a delivery precisa ser verificado.
- Os 4 skills em `.agent/skills` são prompts/instruções; ❓ não verificado quanto cada um é de fato consumido pelo código.

### Planejado 🗺️
Nada explicitamente marcado como roadmap foi encontrado nos arquivos lidos (sem TODO.md/roadmap).

## 5. Decisões técnicas importantes
- Container único (sem Evolution/PostgreSQL/Redis); WhatsApp nativo via Baileys, sessão em `./auth_info`.
- Prospecção gratuita via Playwright no Google Maps Web (sem Places API paga).
- Segurança por padrão: envio real desligado, aprovação humana, rate limits, bind do compose em `127.0.0.1`.
- SQLite embutido (`node:sqlite`), WAL.
- Docker: volumes para `auth_info`, `sites`, `prospects`; `agent_data` nomeado para o banco; `config` e `.agent` read-only; TZ `America/Recife`.
- Sites devem seguir `docs/padrao-qualidade.md`: mobile-first, wa.me com mensagem, status aberto/fechado (America/Recife), SEO + JSON-LD, assets locais, verificação em 1440×900 e 390×844.
- Fotos de banco geradas por IA em `automation/assets/ai-*`. Existe skill separado `fabrica-sites-locais` (global do usuário, fora do repo) que prefere fotos reais dos donos e publica em **Cloudflare Workers Static Assets** — ver inconsistência abaixo.

## 6. Banco, integrações e APIs
- DB: `automation/data/automation.db` (override `AUTOMATION_DB_PATH`). Leads também espelhados em `prospects/leads.json` (sync bidirecional parcial via `syncLeadsFromJson`/`upsertLeadToLeadsJson`).
- Integrações: WhatsApp (Baileys; provider padrão em código `mock`, `.env.docker.example` define `baileys`), Gemini, Cloudflare (token+account id), Google Maps Web (scraping).
- Variáveis: `HOST, PORT(8790), WHATSAPP_PROVIDER, ALLOW_REAL_WHATSAPP_SEND, BAILEYS_AUTH_DIR, GEMINI_API_KEY, GEMINI_MODEL, PROSPECT_MODE, PROSPECT_DAILY_TARGET(1–20), PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, AUTO_PUBLISH_CLOUDFLARE, HANDOFF_WHATSAPP, DASHBOARD_AUTH_TOKEN, PIPELINE_INTERVAL_MS, AUTOMATION_DB_PATH, EVOLUTION_*, WEBHOOK_*`. Lidas de env ou `automation/.env`.

## 7. Inconsistências encontradas
1. **Domínio incluso?** `automation/README.md` diz "domínio e hospedagem inclusos"; `playbook.json`, `closer.md` e o smoke test dizem que o domínio `.com.br` é **opcional/não incluso** (`dominio_incluso == false`). Fonte de verdade provável: playbook + teste.
2. **Pages vs Workers:** código usa `wrangler pages deploy` (`*.pages.dev`), mas as pastas de `sites/` têm `cloudflare.config.ts` e `.assetsignore`, e o skill global fala em Workers Static Assets/`cf` CLI. Também `demo-builder.mjs` contém `workersDev: true`. Estado real do deploy ❓.
3. **Evolution API** (ver §4 parcial).
4. **Provider padrão:** `env.mjs` usa `mock`; compose/exemplo usam `baileys`.
5. **Dois `.env.example`** (`automation/.env.example` e `.env.docker.example`), com conjuntos de variáveis diferentes; o `.env` da raiz existe (conteúdo não lido por conter segredos).
6. Encoding: saída de `radar.mjs`/skills apareceu com mojibake no terminal (provável problema de codificação de console, ❓ não confirmado no arquivo).
7. `pipeline.js` é o único arquivo `.js` (os demais `.mjs`); funciona por `"type":"module"`.

## 8. Problemas conhecidos / limitações
- Scraping do Google Maps é frágil (mudanças de DOM, bloqueios).
- Baileys é API não oficial do WhatsApp: risco de banimento; mitigado por travas.
- `node:sqlite` exige Node recente; no Windows, `npm` pode falhar por ExecutionPolicy do PowerShell (usar `node ...` direto ou `npm.cmd`).
- `automation/data/` e `auth_info/` contêm dados/credenciais locais — nunca versionar.
- Tamanho: `demo-builder.mjs` (~1850 linhas) e `db.mjs` (~1250) concentram muita lógica.
- Cobertura de testes: um único smoke test (usa DB/dir temporários via `os.tmpdir()`), foco em playbook, filtro de barbearia e sync de leads. Resultado atual ❓ não executado.

## 9. Como executar e testar
```powershell
# Local
node automation/src/server.mjs          # http://127.0.0.1:8790
node automation/src/radar.mjs --help    # prospecção via CLI (--niche, --city, --max, --dry-run)
node automation/test/smoke.test.mjs     # smoke test (equivale a npm run automation:test)

# Docker
Copy-Item .env.docker.example .env      # preencher chaves
docker compose up -d --build            # serviço site-denny-agent, porta 127.0.0.1:8790
```
Conectar WhatsApp: dashboard → "Conectar QR Code". Habilitar envios reais só com `ALLOW_REAL_WHATSAPP_SEND=true`.
Deploy manual de site: via dashboard (`/api/demos/.../publish`) ou wrangler com `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`.

## 10. Próximas etapas recomendadas
1. Rodar `node automation/test/smoke.test.mjs` e registrar o resultado aqui.
2. Resolver as inconsistências da §7 (principalmente domínio incluso e Pages vs Workers) decidindo a fonte de verdade.
3. Remover/isolar o legado Evolution se confirmado como não usado.
4. Alinhar `radar.mjs` ao modo `google_maps_web`.
5. Ampliar testes para nicho `delivery`, pipeline e guardrails de envio.
6. Confirmar uso real dos skills `.agent/skills/*` pelo código.
7. Se o projeto for versionado, garantir git no PATH e documentar branch/estado.

## 11. Rodada 1 de correções de segurança (concluída em 2026-12-11)
Origem: auditoria técnica (itens Críticos 1 e 2). Status: ✅ implementado e testado.

- **Bloqueio de subida:** `assertSafeStartup()` em `automation/src/server.mjs`. Com `ALLOW_REAL_WHATSAPP_SEND=true`, `DASHBOARD_AUTH_TOKEN` precisa ter ≥ 16 caracteres (`MIN_DASHBOARD_TOKEN_LENGTH`); senão o processo imprime erro e sai com código 1 **antes** de abrir o banco ou sincronizar leads.
- **Autenticação:** comparação em tempo constante (`crypto.timingSafeEqual`); helper `isAuthorizedRequest`. Com token configurado, todo `/api/*` continua exigindo Bearer ou `?token=`.
- **`force` / `skipCooldown` em `POST /api/leads/:id/(outreach|send)`:** só valem com token válido. Sem token configurado, só são aceitos em simulação pura (provider `mock` e envio real desligado, caso do checkbox "Ignorar horário" do dashboard); caso contrário retornam **403 `override_requires_auth`**. Valores precisam ser `true` booleano.
- **Auditoria (tabela `audit_logs`):** categoria `guardrail_override` (override aceito; detalhes: travas contornadas `horario_comercial`, `teto_diario`, `cooldown_entre_envios`, autenticado ou não, provider) e `guardrail_override_denied` (nível warn), ambas com `lead_id`.
- **Inalterado por design:** aprovação humana nunca é contornável (nem com `force` + token); horário comercial, teto de 6/dia e cooldown de 45s seguem ativos por padrão; `startLeadOutreach` em `negotiator.mjs` não foi alterada.
- **Dashboard (`automation/dashboard/index.html`):** antes **não enviava token algum** (com token configurado o painel recebia 401 em tudo). Agora `api()` envia `Authorization: Bearer` lido de `localStorage["dashboardAuthToken"]` e, ao receber 401, pede o token via `prompt` e repete a requisição.
- **Testes:** novo `automation/test/security.test.mjs` (temp dir + SQLite temporário + provider mock; não toca `leads.json`, `automation/data`, `auth_info` nem `.env`). Rodar: `node automation/test/security.test.mjs`. Smoke existente continua passando (26/26). Ainda **não há** script `npm test` agregando os dois.

Pendências remanescentes da auditoria (não tratadas nesta rodada): domínio incluso (README vs playbook), legado Evolution, provider padrão mock vs baileys, smoke test dependente de `sites/barbearia-matheus-correia`, script `npm test`, `radar.mjs` desatualizado, efeito colateral de escrita em `prospects/leads.json` ao subir o servidor. Observação: o webhook `/webhook/evolution` não está sob `/api/` e segue sem exigir o token (usa `WEBHOOK_SECRET` quando configurado).

## 12. Rodada 2 de correções de segurança — webhook Evolution e mensagens recebidas (concluída em 2026-12-11)
Origem: auditoria da etapa 2 (vulnerabilidade Crítica do `/webhook/evolution`). Status: ✅ implementado e testado. A pasta `automation/evolution/` **não foi removida** (continua órfã, ver §7/§11).

- **Webhook desativado por padrão:** nova flag `ENABLE_EVOLUTION_WEBHOOK` (`env.mjs`, padrão `false`). Desligada → `POST /webhook/evolution` responde **404**.
- **Webhook ligado:** exige `WEBHOOK_SECRET` com ≥ 16 caracteres (`MIN_WEBHOOK_SECRET_LENGTH`); segredo ausente/fraco → **403**. O segredo vale **somente** no cabeçalho `x-webhook-secret` (o `?secret=` foi removido e é rejeitado), comparado com `timingSafeEqual`; inválido → **401**. Toda negação grava `audit_logs` com categoria `webhook_unauthorized` (motivo, IP remoto, se houve tentativa por query) **sem nunca registrar o segredo**.
- **`assertSafeStartup`:** mantém o token do dashboard (≥ 16) quando `ALLOW_REAL_WHATSAPP_SEND=true`; passa a exigir também `WEBHOOK_SECRET` forte **somente** se `ENABLE_EVOLUTION_WEBHOOK=true` e envio real ligado. Baileys com webhook desligado sobe normalmente.
- **`handleIncomingMessage` (`negotiator.mjs`):** antes de gravar a mensagem, decidir opt-out, gerar resposta ou chamar `provider.sendText`, exige que o lead tenha **ao menos uma mensagem de saída** (`messages.direction='out'`, que só existe após envio aprovado ou resposta manual). Sem isso: nada é salvo/enviado, retorna `{handled:false, reason:"no_prior_contact"}` e registra `incoming_ignored_no_prior_contact` no audit log. Consequência: opt-out e blocklist só podem ser acionados por leads já abordados.
- **Docker:** `docker-compose.yml` agora repassa `ENABLE_EVOLUTION_WEBHOOK` (padrão `false`) e `WEBHOOK_SECRET` (além de `DASHBOARD_AUTH_TOKEN`, que já era repassado). `/health` não expõe nenhum desses valores. `.env.docker.example` **não** foi atualizado (pendência de documentação).
- **Testes:** `automation/test/security.test.mjs` ampliado (cenários a–h do pedido, incluindo HTTP real). O `smoke.test.mjs` precisou de ajuste intencional: passou a usar `config.enableEvolutionWebhook/webhookSecret` + cabeçalho no teste do webhook e um fixture `markContacted()` (mensagem de saída) nos três pontos em que simulava respostas de leads que nunca tinham sido abordados. Resultado: security ✅ (todas as seções OK) e smoke ✅ 26/26.
- **Pendências de segurança restantes (da auditoria etapa 2):** CSRF/DNS rebinding da API sem token (validar `Host`/`Origin`/`Content-Type`), remover `?token=` da API, tratamento do token no dashboard (limpar em 401 repetido, mascarar), isolamento da origem de `/demos/`, redução do `/health`, e a remoção definitiva do legado Evolution.

## 13. Rodada 3 de acabamento — Anti-CSRF, Bearer-only, Dashboard Banner e Docs (concluída em 2026-12-11)
Status: ✅ implementado e testado.

- **Anti-CSRF e Host/Origin (`automation/src/server.mjs`):**
  - Em todas as rotas `/api/*`, rejeita com **403 `forbidden_origin_or_host`** se o header `Host` não for local (`127.0.0.1`, `localhost`, `[::1]`) ou se o header `Origin` estiver presente e for diferente de `http://127.0.0.1:<PORT>` ou `http://localhost:<PORT>`.
  - Em `POST`, `PUT` e `DELETE` com corpo (`content-length > 0` ou `transfer-encoding`), exige `Content-Type` contendo `application/json`; caso contrário responde **415 `unsupported_media_type`**.
- **Token apenas no Header:** removido o suporte a `?token=` via query string em `isAuthorizedRequest()`; aceita exclusivamente `Authorization: Bearer <token>`.
- **Dashboard (`automation/dashboard/index.html`):** substituído o `window.prompt()` por banner fixo no topo (`#auth-banner`) com `<input type="password">` e botão **Salvar Token** (sem disparos paralelos em múltiplos `401`), além de botão **Trocar Token** para limpar `localStorage["dashboardAuthToken"]` (também limpo em `401` com token salvo).
- **Documentação alinhada:**
  - `automation/README.md`: corrigido para especificar hospedagem gratuita na Cloudflare em `.pages.dev` sem mensalidade e domínio `.com.br` opcional pago à parte pelo cliente (alinhado com `playbook.json` e `closer.md`).
  - `.env.docker.example`: documentados `DASHBOARD_AUTH_TOKEN` (mín. 16 chars quando envio real ativo, apenas Bearer), `ENABLE_EVOLUTION_WEBHOOK` (padrão `false`) e `WEBHOOK_SECRET`.
- **Testes:** `automation/test/security.test.mjs` ampliado com os casos de `?token=`, `Origin`/`Host` e `Content-Type` 415 (`smoke.test.mjs` também ajustado na chamada `/api/automation/resume` para enviar `Content-Type: application/json`). Ambos executados em `$env:TEMP` com `WHATSAPP_PROVIDER=mock` e `ALLOW_REAL_WHATSAPP_SEND=false`: `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (26/26).
- **Pendências restantes:** isolamento da origem de `/demos/`, redução do `/health`, remoção definitiva do legado Evolution, script `npm test` agregando as suítes, `radar.mjs` alinhado ao modo `google_maps_web` e fixture autônomo no `smoke.test.mjs`.

## 14. Rodada 4 — XSS JSON-LD e Isolamento CSP em `/demos/` (concluída em 2026-12-11)
Status: ✅ implementado e testado.
- **JSON-LD (`automation/src/demo-builder.mjs`):** helper `serializeJsonLd()` escapando `<` como `\u003c` aplicado em todas as ocorrências de `<script type="application/ld+json">` (`barbearia` e `delivery`), preservando JSON válido no parsing.
- **Isolamento `/demos/` (`automation/src/server.mjs`):** respostas `.html` em `serveDemoStaticFile()` recebem `SECURITY_HEADERS` + `Content-Security-Policy: sandbox allow-scripts allow-popups` (sem `allow-same-origin`). Testado inclusive em navegador real (`playwright-core`): origem opaca `"null"` e `SecurityError` ao tentar ler `localStorage`.

## 15. Rodada 5 — Redesign Visual Híbrido SaaS Premium + Roxo (concluída em 2026-12-11)
Status: ✅ implementado e validado em desktop (`1440×900`) e mobile (`390×844`).
- **Layout (`automation/dashboard/index.html`):** sidebar fixa grafite (`#171525`, item ativo/hover `#3A2D59`) com ícones SVG inline e drawer responsivo em telas `<= 1024px`; área principal clara (`#F6F5FA`), cards `#FFFFFF` (`border-radius: 12px`, borda `#E4E0EE`), acentos roxo (`#8061D9` / `#EDE7FA`), estados semânticos (verde/âmbar/vermelho/roxo) e tabelas com scroll horizontal (`.table-wrap`).
- **Contratos preservados:** todos os `113` IDs originais mantidos (`0` removidos; `+5` IDs de layout/drawer adicionados), nenhuma rota/backend alterado, `#auth-banner` e `dashboardAuthToken` intactos.
- **Testes:** `security.test.mjs` ✅, `smoke.test.mjs` ✅ (26/26), e validação Playwright headless em `1440×900` e `390×844` sem erros JS e sem overflow horizontal.
- **Pendências restantes:** redução do `/health`, remoção definitiva do legado Evolution, script `npm test` agregando as suítes, `radar.mjs` alinhado ao modo `google_maps_web` e fixture autônomo no `smoke.test.mjs`.

## 16. Refinamento Visual — Etapa 1 de 3: Layout Geral, Cabeçalho e Sidebar (concluída em 2026-12-11)
Status: ✅ implementado e validado em desktop (`1440×900`) e mobile (`390×844`).
- **Sidebar (`automation/dashboard/index.html`):** bloco `SITE-DENNY · Central Comercial IA` refinado, ícones SVG padronizados (`17×17px`, `stroke-width: 1.8`), espaçamento ampliado entre grupos `PAINEL` e `INFRAESTRUTURA` e estado ativo `#3A2D59` com borda esquerda `#8061D9`.
- **Cabeçalho em 2 linhas:** Linha 1 com título dinâmico da seção ativa (`#header-section-title`), controles operacionais (`Modo Seguro / Piloto Automático`, `Rodar Ciclo`, `Pausar Automação`) e grupo utilitário discreto (`.header-utils`: `Conectar QR Code`, `Sincronizar leads.json`, `Trocar Token`); Linha 2 (`.telemetry-bar`) com pílulas uniformes de baixa poluição visual.
- **Grid de 3 colunas (`.layout`):** `minmax(270px, 300px) minmax(420px, 1fr) minmax(350px, 390px)` no desktop, empilhando em `<= 1240px`.
- **Contratos & Testes:** `113` IDs originais preservados (`0` ausentes; `119` IDs no total); `security.test.mjs` ✅, `smoke.test.mjs` ✅ (26/26) e validação Playwright desktop/mobile sem erros JS ou overflow horizontal. Próximas etapas: Etapa 2 (cards de KPIs) e Etapa 3 (interior da caixa de chat).

## 17. Fase 1 — Refinamento Visual KPIs, Cabeçalho em 1 Linha e Capturas (concluída em 2026-12-11)
Status: ✅ implementado e validado com capturas antes/depois em `automation/dashboard/.preview-check/` (`before.png`, `after.png`, `after-mobile.png`).
- **Cabeçalho:** `.header-top` ajustado para manter título à esquerda, controles operacionais e `.header-utils` discretos alinhados na mesma linha em `1440×900`; `.telemetry-bar` em linha 2 compacta.
- **Hierarquia dos 8 KPIs:** `.kpi-grid` compactado para 1 linha de 8 cards no desktop (`>= 1320px`), 4 colunas em tablet e 2 colunas no mobile, com valores em `#211D2B` e rótulos/subtítulos em `#777181`.
- **Contratos & Testes:** `113/113` IDs originais preservados; `security.test.mjs` ✅, `smoke.test.mjs` ✅ (26/26), `kpiRows: 1`, `overflowX: false` e `pageErrors: 0` em `1440×900` e `390×844`.

## 18. Fase 2A — Modularização Segura de `demo-builder.mjs` (concluída em 2026-12-11)
Status: ✅ implementado e validado (byte-a-byte idêntico).
- **Nova estrutura em `automation/src/builders/`:**
  - `shared.mjs`: `escapeHtml`, `serializeJsonLd`, `getInitials`, `generateMonogramSvg`, `sanitizeWorkerName`, `buildBrandThemeCss`, `writeCommonDemoInfraFiles`.
  - `barbearia.mjs`: `filterServicesForLead`, `buildDemoHtml`, `buildBarbeariaDemoForLead`.
  - `delivery.mjs`: `detectDeliverySubtype`, `getNeighborhoodSuggestions`, `buildDeliveryMenuForLead`, `buildDeliveryDemoHtml`, `buildDeliveryDemoForLead`.
- **Compatibilidade (`automation/src/demo-builder.mjs`):** mantida toda a interface pública (`buildDemoForLead`, re-exports de `generateMonogramSvg`, `filterServicesForLead`, `detectDeliverySubtype`, `buildDeliveryMenuForLead`, e helpers de staging/deploy na Cloudflare Pages). Zero dependências circulares (`builders/*` não importam `demo-builder.mjs`).
- **Validação:** `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (26/26) antes e depois; comparação byte-a-byte em `$env:TEMP` de 40 arquivos gerados (`demo-diff-barber` e `demo-diff-delivery`) com `0` diferenças (`diffs=0`). Landing page ainda não implementada (próxima etapa).

## 19. Fase 2B-1 — Suporte ao Nicho `landing` no Domínio (concluída em 2026-12-11)
Status: ✅ implementado e validado (sem builder/templates ainda).
- **Domínio (`automation/src/db.mjs`):**
  - `VALID_NICHES = ["barbearia", "delivery", "landing"]`.
  - `normalizeNiche()` reconhece `landing`, `servicos`, `prestador`, `eletricista`, `encanador`, `assistencia`, `oficina`, `limpeza`, mantendo fallback `"barbearia"` para valores vazios/desconhecidos.
  - `isLandingLead(item)` aceita estritamente prestadores de serviços (eletricista, encanador, assistência técnica, oficina/mecânica, limpeza/higienização) ou `item.niche === "landing"` explícito, bloqueando qualquer lead de barbearia, delivery ou categorias não suportadas (`unhas`, `padaria`, `farmácia`, etc.).
  - `detectLeadNiche()` e `isSupportedLead()` atualizados para reconhecer `"landing"`; `upsertLead()` e `syncLeadsFromJson()` mantêm compatibilidade com leads legados sem `niche`.
- **Testes:** grupo 27 adicionado em `automation/test/smoke.test.mjs`; `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`27/27`).
- **Proteção temporária (`automation/src/demo-builder.mjs`):** `buildDemoForLead()` verifica `niche === "landing"` antes do roteamento e lança `Error("Builder 'landing' ainda não está disponível (aguardando Fase 2B-2).")`, impedindo que leads `landing` sejam encaminhados ao gerador de barbearia. Validado em `smoke.test.mjs`. Builder `landing.mjs`, templates e dashboard ficam para a Fase 2B-2.

## 20. Desacoplamento dos Testes de `prospects/leads.json` (concluída em 2026-12-11)
Status: ✅ implementado e validado (incluindo simulação com `leads.json` vazio).
- **`automation/test/security.test.mjs`:** `makeWorkspace()` passou a gerar uma fixture inline em memória (`FIXTURE_LEADS` com 4 leads válidos: 3 barbearias + 1 delivery) dentro do workspace temporário em `$env:TEMP`, sem ler `ROOT/prospects/leads.json`.
- **`automation/test/smoke.test.mjs`:** substituída a leitura de `WORKSPACE_ROOT/prospects/leads.json` por `FIXTURE_LEADS` inline gravado em `TMP_WS/prospects/leads.json` (preservando os 10 casos: `barbearia-matheus-correia`, `don-joao-barbershop`, delivery, e os 4 rejeitados/ignorados no sync), além dos testes de `landing` do grupo 27.
- **Dependência remanescente documentada:** `smoke.test.mjs` ainda copia `sites/barbearia-matheus-correia/{index.html,dossie.md}` de `WORKSPACE_ROOT`, que será preservado no reset futuro.
- **Validação:** `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`27/27`) tanto no repo quanto em workspace isolado em `$env:TEMP` com `leads.json` contendo `"leads": []`. Nenhum reset foi executado nesta etapa.

## 21. Fase 3 — Reset Controlado de Leads e Demonstrações (concluída em 2026-12-12)
Status: ✅ executado e validado com backup prévio em `C:\Users\Denny - PC\Documents\Antigravity\site-denny-backups\reset-leads-2026-12-12`.
- **Banco Docker (`site-denny_agent_data:/app/automation/data/automation.db`):**
  - Container `site-denny-agent` parado antes da operação e reiniciado ao final (`running|healthy`).
  - Limpeza transacional (`PRAGMA foreign_keys = ON; BEGIN IMMEDIATE ... COMMIT` + `PRAGMA wal_checkpoint(TRUNCATE)`): `leads=0`, `messages=0`, `handoffs=0`, `prospecting_runs=0`; `audit_logs` reduzida de `98` para `8` preservando integralmente `governance` (6) e `auditoria_whatsapp` (2); `sqlite_sequence` zerada apenas para `messages`, `handoffs`, `prospecting_runs` (preservando `audit_logs` em 98 e `blocklist`).
  - `automation_settings`: preservados `operation_mode="modo_seguro"`, `global_paused="false"`, `paused_reason=""`; zerados os 7 estados transitórios (`consecutive_errors="0"`, `last_auto_prospect_day`, `next_allowed_outbound_at`, `last_global_outbound_at`, `last_pipeline_tick_at`, `last_pipeline_summary`, `last_error_message`).
  - `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0`.
- **Banco host (`automation/data/automation.db`):** preservado intacto (`leads=2`, `messages=6`, `blocklist=1`, `automation_settings=4`, `audit_logs=3`).
- **`prospects/leads.json`:** esvaziado para `leads: []`, `atualizado_em: "2026-12-12"`, preservando `projeto` e `regioes_permitidas`.
- **`sites/`:** removidas exclusivamente as 14 pastas `sites/demo-*`; `sites/barbearia-matheus-correia/` preservada intacta.
- **Testes pós-reset:** `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`27/27`).

## 22. Fase 4 — Contenção Operacional do Ambiente Docker (concluída em 2026-12-12)
Status: ✅ ambiente em estado operacional seguro (parado operacionalmente, dashboard acessível em `http://127.0.0.1:8790`).
- **`.env` (somente flags operacionais ajustadas):** `ALLOW_REAL_WHATSAPP_SEND=false`, `AUTO_PUBLISH_CLOUDFLARE=false` (`ENABLE_EVOLUTION_WEBHOOK=false` e `WHATSAPP_PROVIDER=baileys` preservados).
- **Banco Docker (`site-denny_agent_data:/app/automation/data/automation.db`):** com `site-denny-agent` parado, atualizadas via transação SQLite `global_paused = "true"` e `paused_reason = "Desenvolvimento e testes — operação temporariamente suspensa"`; `operation_mode = "modo_seguro"`, `blocklist`, `audit_logs` e banco do host preservados intactos. `PRAGMA integrity_check` = `ok`.
- **Container recriado (`docker compose up -d --force-recreate`):** `running|healthy`; `GET /health` retorna `{"ok":true,"status":"healthy","provider":"baileys","allowRealSend":false,"globalPaused":true}`; `leads=0`, `messages=0`, `handoffs=0`, `prospecting_runs=0`. Nenhuma mensagem real, prospecção ou publicação ocorreu.

## 23. Fase 5 — Proteção das Rotas Manuais e Governança de Envios (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `.env`, banco persistente ou estado pausado do container).
- **Pausa global (`automation/src/server.mjs` e `negotiator.mjs`):**
  - `POST /api/prospect/run`, `POST /api/pipeline/run-batch` e `POST /api/leads/:id/manual-reply` (`sendManualMessage`) agora verificam `settings.globalPaused` e retornam **423 Locked** (`automation_paused`) sem efeitos colaterais.
  - Endpoints de leitura (`/`, `/health`, `/api/status`, `/api/leads`, etc.) continuam funcionando normalmente.
- **`sendManualMessage()` (`automation/src/negotiator.mjs`):**
  - Passou a exigir: `globalPaused === false`, lead válido, não `opt_out` e fora da `blocklist` (`isBlocklisted` → `lead_blocklisted`).
  - **Governança de aprovação:** se o lead nunca recebeu mensagem de saída (`!hadOutbound`), exige `proposal_status === "aprovada"` (`proposal_not_approved`); se a conversa já foi iniciada (`hadOutbound`), permite resposta humana legítima.
  - **Bloqueio de envio real:** quando `provider.mode !== "mock"` e `!provider.allowRealSend` (ou `simulatedGuard`), bloqueia **antes** de gravar mensagem `out` no banco ou chamar `sock.sendMessage()`, retornando **403 `real_send_disabled`** (`blocked: true, simulated: true`).
- **Alertas de handoff (`handleIncomingMessage`):** criação do registro em `handoffs` ocorre antes do alerta; notificação só dispara quando `!globalPaused && (provider.mode === "mock" || provider.allowRealSend)`. Falhas ou bloqueios de notificação não revertem o handoff e são registrados em `audit_logs` (`handoff_notify` / `handoff_notify_skipped`).
- **Publicação Cloudflare (`automation/src/server.mjs`):** `/api/pipeline/run-batch`, `/api/demos/regenerate-all`, `/api/demos/:slug/deploy` e `/api/leads/:id/demo/publish` agora respeitam `config.autoPublishCloudflare` (deploy real bloqueado com **403 `auto_publish_disabled`** quando `AUTO_PUBLISH_CLOUDFLARE=false`, mantendo `dryRun: true`).
- **Testes:** `node --check` em todos os módulos alterados, `security.test.mjs` ✅ (incluindo Round 5) e `smoke.test.mjs` ✅ (`27/27`). Nota: o container `site-denny-agent` em execução ainda usa o código anterior até que seja reconstruído (`docker compose up -d --build`) quando desejado.

## 24. Fases 6B e 6C — Template Base e Builder da Landing Page (concluídas em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `negotiator.mjs`, banco de produção, `.env` ou container Docker).
- **Template base (`templates/landing-padrao/` — Fase 6B):**
  - `styles.css`: layout editorial claro (`#F8FAFC`/`#FFFFFF`), tokens dinâmicos `--brand-accent*`, regras `[hidden]`/`:empty`, acessibilidade (`:focus-visible`, `prefers-reduced-motion`) e responsividade até `320px`.
  - `script.js`: IIFE em Vanilla JS compatível com CSP `sandbox allow-scripts allow-popups`, sem `eval`/`Function`/`innerHTML`, menu mobile acessível, status ao vivo (`America/Recife`) condicionado a `DEMO_CONFIG.hours.days`, seleção de serviço, validação acessível e geração de link `https://wa.me/<digits>?text=...`.
- **Builder e ativos (`automation/src/builders/landing.mjs`, `brand-assets.mjs`, `demo-builder.mjs` — Fase 6C):**
  - `brand-assets.mjs`: adicionado `FALLBACK_LANDING_PALETTES` e suporte a `niche === "landing"` em `prepareLeadVisualAssets()` reaproveitando fotos reais, avatar do Instagram, extração de paleta e monograma sem usar fotos fictícias.
  - `builders/landing.mjs`: exporta `detectLandingSegment()`, `buildLandingContentForLead()`, `buildLandingDemoHtml()` e `buildLandingDemoForLead()` cobrindo os segmentos `eletricista`, `encanador`, `assistencia`, `oficina`, `limpeza` e fallback `geral`, com escape (`escapeHtml()`, `serializeJsonLd()`), omissão automática de galeria/depoimentos/localização/status ao vivo quando dados reais estão ausentes, e validação estrita de WhatsApp.
  - `demo-builder.mjs`: substituído o bloqueio temporário de `landing` pela chamada a `buildLandingDemoForLead()`, preservando `barbearia`, `delivery` e as regras de staging público (`dossie.md` e `demo-config.json` excluídos).
- **Testes:** `node --check` ✅ nos módulos alterados, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`27/27`, grupo 27 cobrindo os 5 segmentos, dados opcionais ausentes, XSS, WhatsApp inválido e staging), e verificação Playwright headless (`1366×768` e `390×844`) com `0` erros JS, `0` overflow horizontal e geração de URL `wa.me`. Pendência para próxima fase: adaptar copy/abordagem do nicho `landing` em `negotiator.mjs` se autorizado.

## 25. Fases 6C.1 e 6C.4 — Auditoria Visual e Refinamentos da Landing Page (concluídas em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `db.mjs`, `negotiator.mjs`, builders de barbearia/delivery, `.env` ou Docker).
- **Hero sem foto (`landing.mjs`, `styles.css`):** quando `assets.hero` é nulo, o card lateral exibe composição editorial em 3 etapas (`.lp-hero-steps`) sem inventar estatísticas ou avaliações.
- **Grade de 5 serviços (`landing.mjs`, `styles.css`):** adicionado `data-count` em `.lp-services-grid` com distribuição em 6 colunas no desktop para `data-count="5"` (3 cards na 1ª linha + 2 cards largos na 2ª linha), eliminando espaço vazio sem adicionar serviços fictícios.
- **WhatsApp ausente ou inválido (`landing.mjs`):** `buildLandingContentForLead()` adapta `headline`, `subtitle`, `aboutText`, `aboutBullets`, `differentials`, `faqs` e texto do formulário para remover promessas de WhatsApp quando `hasWhatsApp === false`.
- **Mapa/Região e CTA fixo mobile (`landing.mjs`, `styles.css`, `script.js`):** `.lp-area-card--map` e `.lp-map-frame` (`height: 100%; min-height: 280px`) eliminam bordas vazias; `.lp-area-grid--single` evita coluna vazia sem endereço; `.lp-mobile-sticky` inicia `hidden` e só aparece após rolar além de `.lp-hero-ctas` com o menu fechado.
- **Limitação conhecida de horários (`hours`):** a tabela `leads` em `automation/src/db.mjs` ainda não possui coluna para persistir `hours`/`hours_json`. Assim, chamadas via `buildDemoForLead()` (que lê do SQLite) mantêm `[data-live-status]` oculto até que uma futura fase adicione suporte no schema, preservando o comportamento seguro de nunca inferir horários.
- **Testes:** `node --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`27/27`) e Playwright em 4 cenários × 4 viewports (`1440×900`, `1366×768`, `390×844`, `320×640`) com `0` erros JS e `0` overflow horizontal.

## 26. Fase 6D.2 — Integração Comercial do Nicho `landing` (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `db.mjs`, `server.mjs`, `pipeline.js`, `prospector.mjs`, `builders/*`, `.env` ou Docker).
- **Playbook (`automation/config/playbook.json`):** adicionado bloco `objecoes_landing` (`ja_uso_instagram`, `tem_mensalidade`, `esta_caro`, `vou_pensar`, `ja_uso_indicacao`) mantendo R$ 297, piso R$ 250 (até 15% no Pix), 2 alterações grátis, R$ 30 avulsa e R$ 60/mês opcional, sem alterar `objecoes` nem `objecoes_delivery`.
- **Negociador (`automation/src/negotiator.mjs`):** suporte explícito a `niche === "landing"` em `buildPersonalizedProposal()`, `runDeterministicSimulator()`, `callGeminiNegotiator()`, `validateCopywriterMessage()` e `generateCopywriterMessage()`, com detecção consistente de segmento (`eletricista`, `encanador`, `assistencia`, `oficina`, `limpeza`, `geral`), bloqueio de termos de barbearia/delivery/agendamento, omissão de promessas de WhatsApp quando não há número válido e ausência de preço na 1ª mensagem fria.
- **Dashboard (`automation/dashboard/index.html`):** adicionado filtro `Landing / Serviços` (`data-niche="landing"`), badge `.badge.niche-landing`, quick chips de simulação específicos e rótulo `Landing / Serviços` na lista, detalhes e histórico de execuções, preservando todos os IDs originais e a autenticação.
- **Testes:** `node --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`28/28`, grupo 28 cobrindo propostas, copywriter, segmentos, ausência de WhatsApp, lead incompleto, objeções e handoff) e `git diff --check` ✅. Limitação conhecida: a prospecção automática diária (`pipeline.js` / `prospector.mjs`) ainda mantém `barbearia` como padrão até decisão comercial em fase futura.

## 27. Fase 7B — Prospecção Multinicho: Descoberta e Qualificação `landing` (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `db.mjs`, `pipeline.js`, `server.mjs`, `negotiator.mjs`, `dashboard`, `.env` ou Docker).
- **Descoberta (`automation/src/maps-scraper.mjs`):** `buildMapsQueries()` passa a gerar buscas segmentadas para `landing` (`eletricista`, `encanador`, `assistência técnica`, `oficina mecânica`, `serviço de limpeza` com filtro opcional `segment`), preservando integralmente `barbearia`, `delivery` e `detectCaptchaOrBlock()`.
- **Qualificação, Auditoria e Simulação (`automation/src/prospector.mjs`):**
  - `evaluateProspectCandidate()` valida `targetNiche === "landing"` com `isLandingLead()` mapeando `nome`, `categoria`, `subnicho`, `nicho`, `primaryType`, `reviews_text` e `descricao`, rejeitando nichos incompatíveis, sites próprios e telefones fixos/inválidos.
  - Adicionado `SIMULATED_LANDING_PE` (5 leads válidos + 3 casos negativos) e atualizado `runProspectingBatch()` para `niche === "landing"` (`nicho: "Servicos"`, `proposal_package: "site_profissional"`).
  - `classifyWhatsAppAuditRisk()` ganhou ramo específico para `landing`, evitando falso bloqueio de `oficina mecanica` e validando termos de serviços locais.
- **Testes:** `node --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`29/29`, grupo 29 validando queries, qualificação, rejeições, auditoria de oficina, simulação e propostas `landing`, mantendo `barbearia` e `delivery` aprovados) e `git diff --check` ✅.

## 28. Fase 7C — Integração da Prospecção Multinicho ao Dashboard (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `server.mjs`, `pipeline.js`, `prospector.mjs`, `db.mjs`, `.env`, bancos ou Docker).
- **Inspeção:** `POST /api/prospect/run` e `POST /api/pipeline/run-batch` (`server.mjs`) já repassam `body.niche` a `runProspectingBatch()` / `runProspectBuildAndPublishBatch()` e respeitam `global_paused` (423); `runManualBatch` usa `normalizeNiche` e já suporta `landing`. Nenhum bloqueio no repasse, portanto o backend não foi alterado.
- **Dashboard (`automation/dashboard/index.html`):** adicionada `<option value="landing">Prestadores de Serviços (Landing)</option>` em `#prospect-niche`; novo helper `nicheProspectLabel()` para avisos dinâmicos dos botões de prospecção/lote (`barbearias`, `pizzarias/hamburguerias`, `prestadores de serviços`); o filtro de nicho agora sincroniza o seletor também para `landing`. Todos os 119 IDs preservados, sem duplicatas.
- **Testes:** grupo 30 em `smoke.test.mjs` (seletor com 3 nichos, 119 IDs únicos, E2E simulado via `POST /api/pipeline/run-batch` com `niche: "landing"`: 5 leads qualificados, 5 demos `landing` construídas, 0 publicações, propostas sem termos de barbearia/delivery e 0 mensagens de saída). `smoke.test.mjs` ✅ (30/30).
- **Limitações:** a prospecção automática diária (`pipeline.js`) continua apenas `barbearia`; o botão de lote do dashboard continua enviando `publishCloudflare: true` (o servidor só publica se `AUTO_PUBLISH_CLOUDFLARE=true`).

## 29. Fase 8A e Fase 8B — Auditoria e Refinamento Comercial dos Templates (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `db.mjs`, `pipeline.js`, `prospector.mjs`, `negotiator.mjs`, `dashboard`, `.env` ou Docker).
- **Dados ilustrativos removidos (`barbearia.mjs`, `delivery.mjs`, `barbearia-padrao/script.js`):** quando `hours` ou `delivery_time` reais não estão presentes no lead, são substituídos por indicações neutras (`"Consulte os horários de atendimento"` e `"Consulte no pedido"`), omitindo falsos indicadores de status ao vivo e preservando o modal de agendamento e o carrinho/checkout.
- **Barbearia (`barbearia.mjs`, `barbearia-padrao/styles.css`, `barbearia-padrao/script.js`):** grade `data-count="5"` distribuída em 3+2 no desktop (colapsando em tablet/mobile) e fallback tipográfico/arquitetônico (`.architectural-fallback`, `.barber-badge-fallback`) reduzindo a repetição de `emblem.svg` quando não há fotos reais ou de `ai-barbers/`.
- **Delivery (`delivery-padrao/script.js`):** removida carga preguiçosa (`loading="lazy"`) das imagens do cardápio e adicionado fallback seguro para `./assets/emblem.svg` em caso de erro de carregamento.
- **Open Graph (`barbearia.mjs`, `delivery.mjs`, `landing.mjs`):** adicionadas tags `og:title`, `og:description`, `og:type` (`website`) e `og:image` condicional (apenas quando há URL `http(s)` válida), com `escapeHtml()`.
- **Testes:** `node --check` ✅, `git diff --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`31/31`, grupo 31) e Playwright nos 3 nichos × 5 viewports (`1440×900`, `1366×768`, `768×1024`, `390×844`, `320×640`) com `0` overflow, `0` erros JS, `brokenImgs=0` e `og >= 3`.

## 30. Fase 9B — Refinamento dos Atritos Comerciais Mobile (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem alterar `db.mjs`, `pipeline.js`, `prospector.mjs`, `negotiator.mjs`, `dashboard/index.html`, `.env`, `auth_info/`, bancos ou Docker).
- **Contraste automático WCAG (`brand-assets.mjs`, `builders/shared.mjs`, `barbearia-padrao/styles.css`, `delivery-padrao/styles.css`):**
  - Adicionados `relativeLuminance`, `contrastRatio` e `pickAccessibleButtonText` em `brand-assets.mjs`.
  - `buildAccentPaletteFromHex(hex, name, { theme })` eleva progressivamente a luminosidade HSL em temas dark (`barbearia` e `delivery`) até atingir contraste `>= 4.7:1` contra `#0E0B0A` e calcula `onAccent` (`#0A0A0B` ou `#FFFFFF`) para botões primários, preservando o comportamento de tema claro (`landing`).
  - `buildBrandThemeCss()` emite `--brand-on-accent`, aplicado em `.btn-primary` de `barbearia-padrao` e `delivery-padrao`.
- **Barra fixa mobile da Barbearia (`builders/barbearia.mjs`, `barbearia-padrao/styles.css`, `barbearia-padrao/script.js`):**
  - `#mobile-sticky-bar` passa a iniciar com `hidden` (com regra `[hidden] { display: none !important; }` no CSS) e só aparece após rolar além de `.hero-ctas` (`getBoundingClientRect().bottom < 0`), mantendo-se oculta quando `#booking-modal` está aberto.
  - Removido o texto fixo `"Seg–Dom"` quando `cfg.hours?.days` não existe, usando fallback seguro (`LOCAL_SHORT || 'Agendamento online'`).
- **Barra de prévia compacta (`styles.css` dos 3 templates):** `@media (max-width: 640px)` limita `.demo-preview-bar` a no máximo 2 linhas (`10.5px`, `line-height: 1.25`, `padding: 4px 10px`, `-webkit-line-clamp: 2`).
- **Testes:** `node --check` ✅, `git diff --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`32/32`, grupo 32) e Playwright nos 3 nichos × 3 viewports (`390×844`, `320×640`, `1440×900`) com `0` overflow, `0` erros JS, `.demo-preview-bar <= 38px` (`35px–36px` em `390×844`), `#mobile-sticky-bar` oculta na 1ª dobra e visível ao rolar, e contraste `5.01` (`#567CE1` sobre `#0E0B0A`) / `5.06` (`#0A0A0B` sobre `#567CE1`).

## 31. Fase 9B.2 — Correção dos Achados da Auditoria 9B.1 (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, bancos ou Docker).
- **Barra fixa mobile da Barbearia (`templates/barbearia-padrao/script.js`):** `openBookingModal()` e `closeBookingModal()` agora chamam `updateMobileStickyVisibility()`, ocultando `#mobile-sticky-bar` imediatamente ao abrir o modal (seja pelo hero ou pela própria barra fixa) e restaurando-a ao fechar quando o scroll estiver além de `.hero-ctas`.
- **Contraste WCAG no tema light da Landing (`brand-assets.mjs`, `builders/shared.mjs`, `templates/landing-padrao/styles.css`):**
  - `buildAccentPaletteFromHex(..., { theme: "light" })` gera `light` pastel (`0.91–0.96` de luminosidade) e calcula `accentInk` escurecido até atingir `>= 5.2:1` contra `#FFFFFF` e `>= 4.7:1` contra `--brand-accent-light`, preservando `--brand-accent` em elementos decorativos (`.lp-diff-accent`, `.lp-check-dot`, borda da barra de prévia).
  - `FALLBACK_LANDING_PALETTES` e `buildBrandThemeCss()` passaram a incluir `--brand-accent-ink`; `templates/landing-padrao/styles.css` consome `--brand-on-accent` em `.lp-btn-primary` e `--brand-accent-ink` em textos/ícones/badges sobre fundo claro (`.lp-nav a:hover`, `.lp-badge`, `.lp-hero-card-eyebrow`, `.lp-hero-step-num`, `.lp-eyebrow`, `.lp-faq-item summary::after`, `.lp-footer-links a:hover`).
- **Testes:** `smoke.test.mjs` (`32/32`), `security.test.mjs` e Playwright (`390×844` e `1440×900` nos 3 nichos + `getComputedStyle` nas 10 cores da landing com razão computada `>= 4.70:1` em botões, eyebrow e badges).

## 32. Fase 10C — Implementação Integrada do Portfólio de Demonstrações (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, bancos de produção ou Docker; `sites/barbearia-matheus-correia/` preservado integralmente).
- **Extensões localizadas nos builders e templates (`builders/shared.mjs`, `builders/barbearia.mjs`, `builders/delivery.mjs`, `builders/landing.mjs`, `templates/*/script.js`, `templates/*/styles.css`):**
  - `resolveDemoFolderName()` permite `demo_folder` explícito (`modelo-barbearia`, `modelo-delivery`, `modelo-landing`) preservando `demo-<id>` para leads normais.
  - Suporte a `demoMode` (`demo_mode: true`): remove qualquer número/link `wa.me` ou `api.whatsapp.com`, exibe faixa `MODELO DEMONSTRATIVO (PORTFÓLIO)` e habilita confirmação local na própria interface nos 3 templates.
  - `barbearia.mjs` aceita overrides opcionais de `services` e `hours` (renderizando `#hours-list` e status ao vivo respeitando dias fechados); corrigido overflow de 320px em `.location-grid` (`minmax(0, 1fr)` / `min-width: 0`).
  - `delivery.mjs` aceita `menu_override` (5 categorias e 10 produtos usando imagens locais de `automation/assets/ai-delivery/`).
- **Gerador isolado (`automation/scripts/generate-portfolio.mjs`):** usa SQLite temporário em `$env:TEMP` (removido ao final), aborta caso o diretório de destino já exista (sem sobrescrita) e gerou `sites/modelo-barbearia/`, `sites/modelo-delivery/` e `sites/modelo-landing/`.
- **Testes:** `node --check` ✅, `git diff --check` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`33/33`, grupo 33) e Playwright em `1440×900`, `390×844` e `320×640` nos 3 modelos gerados (`0` erros JS, `0` imagens quebradas, `0` overflow, `0` links `wa.me` e fluxos interativos locais validados).

## 33. Fase 11 — Finalização do Sistema e Lançamento Comercial Integrado (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, banco de produção ou Docker; `sites/barbearia-matheus-correia/` e `sites/modelo-*` preservados).
- **Portfólio índice local (`sites/portfolio/index.html`):** página limpa e responsiva apresentando lado a lado `sites/modelo-barbearia/`, `sites/modelo-delivery/` e `sites/modelo-landing/`, a oferta padrão (`R$ 297` pagamento único, Cloudflare Pages `.pages.dev` gratuito sujeito às condições da plataforma, 2 revisões incluídas, `.com.br` opcional) e o fluxo de aprovação/entrega em 4 etapas.
- **Geração com 1 clique e proteções (`builders/shared.mjs`, `demo-builder.mjs`, `server.mjs`, `dashboard/index.html`):**
  - `isProtectedSiteFolder()` bloqueia sobrescrita de `sites/modelo-*` e `sites/portfolio` (`protected_site_folder`), mantendo `preservedExisting: true` para `sites/barbearia-matheus-correia/`.
  - `buildDemoForLead()` valida dados mínimos (`missing_required_fields` quando `nome` está ausente) e gera/regenera exclusivamente em `sites/demo-<id>/` para os 3 nichos via `POST /api/leads/:id/demo/generate` (`#btn-generate-demo`).
- **Negociador, 6 Objeções e Guia Comercial (`automation/config/playbook.json`, `automation/src/negotiator.mjs`, `docs/COMERCIAL_E_OPERACAO.md`):**
  - Adicionadas respostas diretas e sem pressão para `"Não preciso de site."` (`nao_preciso_de_site`) e `"Já tenho alguém que faz isso."` (`ja_tenho_alguem`) nos 3 nichos, completando as 6 objeções principais.
  - Criado `docs/COMERCIAL_E_OPERACAO.md` consolidando parâmetros comerciais, mensagens de 1º contato/proposta/follow-up, 6 objeções, entrega pós-venda, roteiro diário em 10 passos e checklist de operação segura.
- **Testes:** `node --check` ✅, `git diff --check` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`34/34`, grupo 34 validando geração 1 clique via HTTP nos 3 nichos, erro de dados mínimos, proteção de `modelo-*` e `barbearia-matheus-correia`, e as 6 objeções nos 3 nichos).
- **Decisão de nomenclatura (`sites/demo-<id>/`):** mantido o padrão `sites/demo-<id>/` em vez de `sites/demo-<id>-<slug>/` porque `prospector.mjs` já gera `lead.id` como slug único por cidade/negócio e todo o ecossistema (`db.mjs`, `server.mjs`, `demo-builder.mjs` e suítes de teste) depende de `demo-<id>`. Adicionada trava anti-traversal (`isSafeDemoSegment()` + `path.relative` dentro de `sites/`) em `shared.mjs` e `demo-builder.mjs`.

## 34. Launchers Operacionais Windows (`.bat`) (concluído em 2026-12-12)
- **`INICIAR_SITE_DENNY.bat` (raiz):** usa `cd /d "%~dp0"`, verifica Docker CLI/Docker Desktop (`Program Files` e `%LOCALAPPDATA%\Programs\DockerDesktop`), inicia o daemon com timeout de 90s se necessário, executa `docker compose up -d` (sem `--build`), aguarda `http://127.0.0.1:8790/health` responder `200` (timeout 60s), abre `http://127.0.0.1:8790` no navegador padrão e mantém pausa legível em falhas/conclusão (sem despausar automações nem conectar WhatsApp).
- **`PARAR_SITE_DENNY.bat` (raiz):** usa `cd /d "%~dp0"`, verifica `docker info`, executa `docker compose stop` (sem `down` ou `-v`, preservando `site-denny_agent_data`), lista `docker compose ps -a` e pausa para leitura.
- **Validação:** parada controlada com preservação do volume `site-denny_agent_data` e subida sem rebuild confirmando `site-denny-agent` `healthy` e `/health` `200` (`allowRealSend: false`, `globalPaused: true`).

## 35. Fase 12 — Integração da Arquitetura Barbearia V3 ao Gerador Comercial (concluída em 2026-12-12)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, banco de produção ou Docker).
- **Arquitetura reutilizável (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - Extraído o layout editorial V3 com tokens CSS genéricos (`--surface-light`, `--surface-stone`, `--surface-dark`, `--accent: var(--brand-accent)`, `--on-accent: var(--brand-on-accent)`) e presets tipográficos (`editorial`, `classic`, `modern` via `data-font-preset` / `selectBarbeariaArtDirection`).
  - `normalizeBarbeariaConfig()` centraliza e normaliza os dados do lead em `brandName`, `brandShortName` (exibido em `< 480px` para evitar truncamento em nomes longos), `unitLabel`, `palette`, `fontPreset`, `emblemSvg`, `whatsappDigits`, `address`, `mapsUrl`, `rating`, `reviewsCount`, `instagramHandle`, `hoursSummary`, `externalBookingUrl`, `services`, `gallery` e `images`.
  - `buildBarbeariaDemoHtml(config)` renderiza dinamicamente cards de serviços, filtros de categorias, galeria por estilos, chips de agendamento e links contextuais `wa.me` com suporte a `?origem=instagram|google|qrcode` (respeitando `demoMode === true` sem expor `wa.me`).
- **Fallbacks honestos para campos opcionais:** quando `rating`, `reviewsCount`, `hoursSummary`, `externalBookingUrl`, `unitLabel` ou preços não são confirmados, blocos opcionais são omitidos sem quebrar o layout, preços usam `"Consulte valores"` e horários usam `"Consulte os horários de atendimento diretamente pelo WhatsApp."`.
- **Imagens reais vs. ilustrativas:** fotos ilustrativas de catálogo (`automation/assets/barber-editorial/pexels-*.jpg`) são copiadas localmente e sinalizadas na UI como referência ilustrativa; fotos reais do lead (quando aprovadas em `prepareLeadVisualAssets`) ficam isoladas por estabelecimento (fachada em `#localizacao`, interior em `#experiencia`), usando `.architectural-fallback` quando ausentes.
- **Testes:** `node --check`, `security.test.mjs`, `smoke.test.mjs` (`35/35`) e Playwright isolado nos 3 perfis (`Voltz`, `Clube do Imperador` e `Minimalista`) em `1440px`, `768px`, `390px` e `320px` com `0` overflow, `0` erros JS/rede e `0` vazamento entre marcas. Pendente rebuild do container Docker para carregar o novo `barbearia.mjs` em produção.

## 36. Fase 14 — Integração Definitiva das 10 Demonstrações V3 ao Dashboard (concluída em 2026-12-13)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env` ou `auth_info/`).
- **Docker rebuild (`docker compose up -d --build`):** container `site-denny-agent` reconstruído e saudável (`healthy`), com `/app/automation/src/builders/barbearia.mjs` V3 ativo (`normalizeBarbeariaConfig`, `buildBarbeariaDemoHtml`, `buildBarbeariaDemoForLead`) e travas ativas (`ALLOW_REAL_WHATSAPP_SEND=false`, `AUTO_PUBLISH_CLOUDFLARE=false`, `globalPaused=true` via `/health`).
- **Backup SQLite pré-atualização:** `automation/data/backups/site-denny-pre-fase14-20261213-000456.sqlite` (`126.976` bytes, `PRAGMA integrity_check = ok`, `10` leads, `0` mensagens).
- **Atualização transacional de `demo_url` (`BEGIN TRANSACTION ... COMMIT`):** todos os 10 leads de barbearia passaram a apontar para `/demos/demo-<id>-v3/` com `hashMismatches = 0` nas demais colunas.
- **Validação HTTP e regressão:** `/`, `/health` e todas as 10 rotas `/demos/demo-<id>-v3/` retornaram `HTTP 200` com marcação V3 (`b-brand-full`, `demo-config.js`) e marca correspondente; `security.test.mjs` ✅ e `smoke.test.mjs` (`35/35`) ✅.

## 37. Correção — Publicação Manual Individual no Cloudflare Pages (concluída em 2026-12-13)
Status: ✅ implementado e validado (sem publicação real, sem commit, sem push e sem alterar `.env`, `auth_info/` ou Docker).
- **Separação automática vs. individual (`server.mjs`, `demo-builder.mjs`, `dashboard/index.html`):**
  - `AUTO_PUBLISH_CLOUDFLARE=false` continua bloqueando publicação automática/em lote e chamadas diretas sem confirmação explícita (`403 auto_publish_disabled`).
  - `POST /api/leads/:id/demo/publish-prepare` resolve o diretório no backend (`resolveLeadAndDemoDir()` + `validatePublishTargetDir()` garantindo canonicalização dentro de `sites/`, bloqueio a `modelo-*`, `portfolio`, `barbearia-matheus-correia` e presença de `index.html`) e emite token de uso único (`confirmToken`, TTL 120s) vinculado a `leadId` + diretório.
  - `POST /api/leads/:id/demo/publish` (`dryRun: false`) consome o `confirmToken` único, aplica trava de concorrência em voo (`activeManualPublishes`), ignora qualquer caminho enviado no body e só grava `demo_status: "publicada"`, `demo_url` e log `cloudflare_pages_deploy` após sucesso real.
  - Dashboard (`#btn-deploy-demo` e `#btn-publish-dryrun`) abre modal de confirmação (`[data-cf-pub="modal"]`) exibindo nome do estabelecimento, diretório exato em `sites/`, projeto Pages, estados de carregamento, sucesso e erro.
- **Testes:** `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`). Pendente rebuild do container Docker quando autorizado para ativar no painel `127.0.0.1:8790`.

## 38. Identidade Visual Automática pela Logomarca — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, banco de produção ou demos existentes).
- **Extrator exclusivo por logomarca (`automation/src/logo-palette.mjs`):**
  - Fonte cromática exclusiva da Barbearia V3: aceita `logoPath` local (canonicalizado estritamente dentro de `sites/`, `templates/`, `prospects/` ou `demoAssetsDir`) ou `logoUrl` remoto (timeout 5s, limite `<= 5 MB`, bloqueio SSRF a IPs privados/localhost, validação `png`/`jpeg`/`webp`/`svg` seguro sem scripts). Nunca usa fotos do Google Maps, fachada ou galeria para definir cores.
  - Remove transparência e fundo uniforme de borda (`detectUniformBorderBg`), preserva `--b-brand-raw` / `--b-accent-raw` e gera variação acessível (`--b-accent-accessible`, `--b-ink-on-accent`) com contraste WCAG AA `>= 4.5:1`.
  - Logomarcas monocromáticas (`source: "logo_monochrome"`) preservam identidade em preto/branco/grafite sem inventar cor vibrante; ausência ou falha aciona `NEUTRAL_EDITORIAL_PALETTE` (`#16171A` / `#C8A46B` / `#EFECE6`).
  - Precedência mantida para paleta manual explícita (`lead.palette` ou `palette_mode: "manual"`), sem alterar `delivery` ou `landing`.
- **Testes:** `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`).

## 39. Inteligência Visual e Comercial via Instagram + Tratamento Fotográfico Profissional — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado e validado (sem commit, sem push e sem alterar `.env`, `auth_info/`, banco de produção ou demos existentes).
- **Coleta e curadoria auditável (`automation/src/barbearia-intel.mjs`):**
  - Instagram oficial como fonte principal de pesquisa (`normalizeInstagramProfile`, `collectInstagramIntel`) respeitando integralmente login walls (`login_wall`), perfis privados (`private_profile`) e limites HTTP sem contorno.
  - Deduplicação por URL e SHA-256, classificação automática por categoria (`cortes`, `barbas`, `transformacoes`, `ambiente`, `equipe`, `produtos`, `experiencia`) e bloqueio estrito de fotos não aprovadas (`approved: false` por padrão; somente `approved === true` entra na saída V3).
  - Extração comercial estruturada (`extractCommercialFromText`) de serviços, planos/assinaturas, produtos e promoções, sem inventar preços e marcando itens sem data ou antigos com `needsConfirmation: true` até confirmação manual (`applyIntelReview`).
- **Tratamento fotográfico conservador e variantes de logo (`automation/src/photo-enhancer.mjs`):**
  - Análise Sharp de métricas (`analyzeImageMetrics`) e validação por slot (`validatePhotoForSlot`: resolução mínima e proporção horizontal para `hero`), rejeitando imagens inadequadas.
  - Melhorias conservadoras por condição real (denoise + brilho `+12%` em baixa luz, recuperação `-8%` em superexposição, balanço de branco sutil em luz quente/fria, contraste `+7%`, saturação `+6%`, nitidez por slot), com QC pós-processamento e rollback automático caso haja clipe de altas luzes/saturação.
  - Geração responsiva `<picture>` (WebP + JPEG em tamanhos desktop e mobile), cache por SHA-256 em `photo-manifest.json` preservando originais em `intel-raw/`, além de variantes de logomarca (`header-logo.png`, `favicon-32.png`, `favicon-48.png`, `apple-touch-icon.png`).
- **Integração V3, Backend e Painel (`automation/src/builders/barbearia.mjs`, `automation/src/server.mjs`, `automation/dashboard/index.html`, `templates/barbearia-padrao/styles.css`):**
  - V3 renderiza `<picture>`, seção `#ofertas` somente com planos/produtos/promoções confirmados, `build-manifest.json` e `dossie.md` atualizado, sem utilizar fotos do Google Maps.
  - Rotas protegidas `GET /api/leads/:id/intel`, `POST /api/leads/:id/intel/collect`, `POST /api/leads/:id/intel/review` e painel de revisão no dashboard via atributos `[data-ig-intel]` (preservando os 119 IDs do dashboard).
- **Testes:** `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅.

## 40. Importação Manual de Mídias, Visibilidade no Dashboard e Cópia Resiliente (`EPERM`) — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado, container Docker `site-denny-agent` reconstruído (`healthy`) e validado em runtime e nos testes automatizados (sem commit, sem push e sem alterar `.env`, `auth_info/` ou dados de produção).
- **Resolução unificada de diretórios (`builders/shared.mjs`, `demo-builder.mjs`, `builders/barbearia.mjs`):** `resolveDemoFolderName()` e `resolveLeadAndDemoDir()` priorizam `demo_url`, `demo_slug` e diretórios `-v3` existentes (ex.: `demo-esthilion-barber-club-barbearia-em-parnamirim-v3`) procurando `index.html` ou `intel-dossier.json`, evitando diretórios duplicados.
- **Importação manual e miniaturas autenticadas (`barbearia-intel.mjs`, `server.mjs`):**
  - `POST /api/leads/:id/intel/upload`: aceita `multipart/form-data` e `application/json`, valida extensão (`.jpg/.jpeg/.png/.webp`), metadados/stats via Sharp, limite de `8 MB` / `10` arquivos, canonicalização em `intel-raw/` e deduplicação por SHA-256.
  - `GET /api/leads/:id/intel/media/:photoId`: serve miniaturas autenticadas por Bearer estritamente de `intel-raw/`.
  - `POST /api/leads/:id/intel/review`: bloqueia `approved: true` com `400 media_file_missing_or_invalid` se o arquivo não existir ou estiver corrompido em disco; registra `access_status`, `limitation_reason` e `illustrativeFallbacks` em `build-manifest.json`.
- **Visibilidade no Dashboard (`automation/dashboard/index.html`):** painel `[data-ig-intel="panel"]` aberto por padrão, carregado automaticamente ao selecionar lead de barbearia (`selectLead()`), com botão **Importar fotografias**, miniaturas com fallback visual, lightbox, e botões **Aprovar** / **Rejeitar** (119 IDs preservados).
- **Correção `EPERM` Docker/Windows (`safeCopyEditorialAsset()` em `shared.mjs` e `barbearia.mjs`):** evita falha de `copyFileSync` em bind mount NTFS (`root:root` vs `uid=1000 node`) pulando arquivos intactos (mesmo SHA-256), protegendo fotos reais/logos e usando fallback `unlink + writeFileSync` quando necessário.
- **Testes:** `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`35/35`), além de validação HTTP/DOM ao vivo em `http://127.0.0.1:8790` e Playwright E2E em `$env:TEMP`.

## 41. Captura `Ctrl+V`/Recorte `<canvas>` e Descoberta Automática do Instagram (concluída em 2026-12-13)
Status: ✅ implementado, container `site-denny-agent` reconstruído e validado em runtime e nos testes automatizados (sem commit, sem push e sem alterar `.env`, `auth_info/` ou dados de produção).
- **Descoberta automática (`barbearia-intel.mjs`, `server.mjs`, `db.mjs`):**
  - `discoverInstagramCandidatesForLead()` respeita perfis já cadastrados/confirmados sem repetir buscas; quando ausente, consulta metadados do lead e busca pública (`site:instagram.com "<nome>" "<cidade>"` via DuckDuckGo HTML, filtrando rotas `/p/`, `/reel/`, `/explore/`, `/stories/`, `/accounts/`) com cache de 24h em `intel-dossier.json`.
  - `scoreInstagramCandidate()` calcula confiança (`alta`, `media`, `baixa`) por tokens distintivos da marca, cidade, bairro, telefone e penalidade de conflito de cidade (`-45` / `hasCityConflict`), exigindo confirmação humana.
  - `POST /api/leads/:id/intel/discover-instagram`, `GET /api/leads/:id/intel?discover=1`, confirmação/substituição via `POST /api/leads/:id/intel/collect` (`confirmOnly: true` / `clear: true`) e persistência de `leads.instagram` em `updateLeadState()` (`db.mjs`).
- **Dashboard (`automation/dashboard/index.html`):**
  - Bloco **Instagram encontrado** (`[data-ig-intel="discovery"]`) com foto/monograma fallback, confiança, **Confirmar perfil**, **Alterar / Substituir perfil**, **Buscar novamente** e **Abrir Instagram**.
  - Área **Fotografias da barbearia** em 3 modos (`Ctrl+V` `paste` -> `instagram_clipboard`, Drag & Drop, seletor), fila por item com categoria/origem e modal de recorte HTML5 `<canvas>` (`Livre`, `1:1`, `16:9`, `4:5`) sem filtros.
- **Testes:** `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`), além de Playwright E2E de `Ctrl+V`/recorte/descoberta/confirmação/reload/substituição.

## 42. Blindagem Anti-Vazamento, Separação Origem×Categoria e Precedência da Logomarca Aprovada (concluída em 2026-12-13)
Status: ✅ implementado, container `site-denny-agent` reconstruído e validado na regeneração da **Monsieur Barbearia** (sem commit, sem push e sem alterar `.env` ou `auth_info/`).
- **Anti-vazamento comercial (`barbearia-intel.mjs`, `builders/shared.mjs`, `builders/barbearia.mjs`, `dashboard/index.html`):**
  - `isRelevantCommercialText()` bloqueia postagens efêmeras/irrelevantes (bolões, palpites de Seleção/Copa, placares, sorteios, excesso de hashtags, avisos de feriado) na extração e leitura do dossiê.
  - `.assetsignore` passou a incluir `/intel-dossier.json`, `/build-manifest.json` e `/intel-raw/`.
  - Painel de curadoria traduziu rótulos (`Serviços identificados`, `Planos e Assinaturas`, `Produtos`, `Promoções / Condições Especiais`).
- **Separação estrita `origin` × `category` (`barbearia-intel.mjs`, `dashboard/index.html`):**
  - `origin` automático (`clipboard`, `file_upload`, `drag_drop`, `instagram`) separado de `category` (`cortes`, `barbas`, `transformacoes`, `ambiente`, `equipe`, `produtos`, `outros`, `logo`); `sanitizeMediaCategory()` impede qualquer token de origem em `category`.
- **Precedência da logomarca aprovada e cache-busting (`builders/barbearia.mjs`, `photo-enhancer.mjs`):**
  - Corrigido o bug em `barbearia.mjs` que passava caminho local do dossiê para `logoUrl` (falhando em `new URL()`) e perdia precedência para `brand_accent` legado.
  - Logomarcas aprovadas (`category === "logo" && approved === true`) são passadas via `logoPath` com precedência absoluta, recalculando paleta via `logo-palette.mjs`, gerando variantes com `?v=<sha8>` no HTML e registrando `appliedLogo` e `ignoredMedia` em `build-manifest.json`.
- **Testes:** `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`).

## 43. Sistema Adaptativo Global de Logomarcas — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado, container `site-denny-agent` reconstruído e validado em Playwright (`1440×900` e `390×844`) e nos testes automatizados (sem commit, sem push e sem alterar `.env` ou `auth_info/`).
- **Análise e otimização (`barbearia-intel.mjs`, `photo-enhancer.mjs`):**
  - `analyzeAndClassifyLogo()` detecta dimensões, canal alfa, margens transparentes excessivas e classifica automaticamente em `horizontal` (`aspectRatio > 1.35`), `square` (`0.82 <= aspectRatio <= 1.35`), `vertical` (`aspectRatio < 0.82`) e `symbol`.
  - `generateLogoVariants()` aplica `trim({ threshold: 18 })` com padding seguro quando há margens transparentes excessivas, preservando o original intacto em `intel-raw/` / `brand-logo-original.*`, gerando `header-logo.png`, `footer-logo.png`, `favicon-32.png`, `favicon-48.png` e `apple-touch-icon.png`.
- **Apresentação adaptativa (`builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Injeta `data-logo-format` e tokens CSS `--logo-aspect-ratio`, `--logo-max-h-desktop`, `--logo-max-w-desktop`, `--logo-max-h-mobile`, `--logo-max-w-mobile` sem qualquer regra específica por barbearia/slug.
  - `.b-brand-logo` usa `width: auto; height: auto; object-fit: contain;` no cabeçalho e rodapé (preservando proporção natural sem distorção ou colisão com navegação/CTA), com fallback `.b-emblem` editorial quando não há logomarca aprovada.
- **Testes:** `barbearia-intel.test.mjs` ✅ (cenário 13 cobrindo `horizontal`, `square`, `vertical`, trim de margens, fallback e zero seletores por nome), `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅, `smoke.test.mjs` ✅ (`35/35`) e Playwright `1440×900` / `390×844`.

## 44. Evolução Estética e Editorial Global (Unslop) — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado na arquitetura compartilhada, validado em Playwright (`1440×900` e `390×844`), nos 5 testes automatizados e no container Docker (sem commit, sem push e sem alterar `.env` ou `auth_info/`).
- **Refinamento visual e tipográfico (`templates/barbearia-padrao/styles.css`):**
  - Corrigido contraste crítico de `.b-location-photo.architectural-fallback` (fundo escuro `var(--surface-dark)` com texto claro `var(--ink-light)` e `var(--ink-light-muted)`).
  - Padronizado ritmo vertical na escala de 8px (`clamp(48px, 6vw, 80px)`), pesos tipográficos (`400` em `Bebas Neue` sem faux-bold, `400` sem itálico em `.b-hero-serif`, `600` em botões/títulos), algarismos tabulares (`tabular-nums`) em preços e avaliações, e rótulos em *sentence case*.
  - Botões principais sobre fundos escuros (`.b-solid-cta`, `.b-mobile-sticky-btn`) passaram a usar off-white de alto contraste (`var(--ink-light)` sobre `var(--ink-dark)`), preservando o acento da logomarca para filetes, seleções e estados ativos sem transformar tons escuros clareados em botões pastel.
  - Adicionados grids adaptativos (`[data-count="1"]`, `[data-count="2"]`, `[data-count="3"]`) para serviços e galeria.
- **Higiene editorial e adaptação a poucos dados (`automation/src/builders/barbearia.mjs`, `automation/src/barbearia-intel.mjs`):**
  - `isRelevantCommercialText()` bloqueia slogans de bio sem preço (como frases terminadas em `!` ou padrões promocionais genéricos) para não contaminarem a lista de serviços.
  - Sanitização de sufixos duplicados de bairro/CEP no endereço (`Rua ..., CEP - Outro Bairro, Cidade - UF, CEP`), título curto em `#localizacao`, ocultação automática de filtros quando há `<= 2` itens ou 1 categoria, remoção de avisos internos de rascunho e ocultação do bloco de agenda externa quando não há link configurado.

## 45. Quatro Direções Visuais Estruturalmente Distintas — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado na arquitetura compartilhada, validado em Playwright (`1440×900` e `390×844`) com 4 demos comparativas isoladas e aprovado em todas as suítes de testes (sem regenerar em massa as 28 pastas existentes, sem sobrescrever protótipos da Voltz ou `barbearia-matheus-correia`, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Motor de seleção (`automation/src/art-direction.mjs`, `automation/src/db.mjs`):**
  - `selectBarbeariaArtDirection()` suporta override manual (`lead.art_direction` persistido no SQLite via coluna `art_direction`) e seleção automática determinística baseada em sinais semânticos do estabelecimento, luminância/saturação da paleta extraída por `logo-palette.mjs`, formato da logomarca e orientação/presença de fotos reais aprovadas.
  - Grava `artDirection` (`key`, `label`, `fontPreset`, `mode`, `criteria`) em `build-manifest.json` e `demo-config.json`.
- **Arquiteturas polimórficas (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - `heritage`: fundo papel quente `#F7F4EE`, Hero Split assimétrico (`.b-hero-split` + `.b-hero-frame`), carta de serviços em menu editorial (`.b-services-menu`) com leader pontilhado e preços tabulares à direita.
  - `street-dark`: estética escura `#141415`, Hero Full-Bleed cinematográfico (`.b-hero-stage`), lookbook assimétrico (`.b-gallery-lookbook`) antes dos serviços em cards de alto contraste.
  - `grooming-minimal`: superfície limpa `#FAFAFA`, Hero tipográfico objetivo (`.b-hero-minimal`) e tabela escaneável de serviços (`.b-services-table`) priorizando conversão.
  - `industrial-craft`: geometria brutalista (`border-radius: 2px`), contraste concreto + obsidiana (`.b-hero-ind-grid`), selo da marca em destaque e cards indexados (`01`, `02`, `03`).
- **Testes:** `art-direction.test.mjs` ✅, `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`).

## 46. Portabilidade dos Refinamentos Taste Skill + Unslop — Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado na arquitetura compartilhada, validado nas 4 direções × 2 viewports (`1440×900` e `390×844`) em `$env:TEMP\site-denny-v3-validation\` e aprovado em todas as suítes de testes (sem regenerar nenhuma das 28 pastas em `sites/`, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Cor original da logomarca com WCAG AA (`logo-palette.mjs`, `builders/shared.mjs`):**
  - Adicionados `accentOnLight` e `onAccentOnLight` (`--b-accent-on-light`, `--b-ink-on-accent-light`) preservando a cor autêntica da marca em superfícies claras quando atinge `>= 4.5:1` (ex.: bordô `#6C282C`) e escurecendo apenas cores muito claras (ex.: âmbar `#F2B705`).
- **Tipografia, Dobra, Legendas, Contraste e Preview Bar (`templates/barbearia-padrao/styles.css`, `automation/src/builders/barbearia.mjs`):**
  - Tipografia mínima `>= 16px` (`1rem`) em nomes, descrições e preços de serviços nas 4 direções.
  - Primeira dobra equilibrada por direção sem `min-height: 100svh` forçado; `.demo-preview-bar` desacoplada do topo e movida para identificação discreta no rodapé (`headerTop: 0`).
  - Remoção de `<figcaption>` redundantes em fotos ilustrativas (mantendo `Registro real` apenas em fotos aprovadas reais), microinterações CSS acessíveis (`scale(1.025)`, lift `2px`, `@media (prefers-reduced-motion: reduce)`) e correção de contraste em `.b-section-dark .b-index-num`.
- **Testes:** `art-direction.test.mjs` ✅ (3/3), `barbearia-intel.test.mjs` ✅, `logo-palette.test.mjs` ✅, `cloudflare-manual-publish.test.mjs` ✅, `security.test.mjs` ✅ e `smoke.test.mjs` ✅ (`35/35`).

## 47. Seletor de Direção no Dashboard, Rebuild Docker e Validação Isolada (concluída em 2026-12-13)
Status: ✅ container `site-denny-agent` reconstruído com preservação de volumes (`healthy`), sincronia SHA-256 confirmada e 4 direções validadas em `/tmp` dentro do container (sem regenerar nenhuma pasta em `sites/`, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Dashboard & Backend (`automation/dashboard/index.html`, `automation/src/server.mjs`):**
  - Adicionado seletor manual `[data-ig-intel="art-direction"]` (`Automático`, `Heritage`, `Street Dark`, `Grooming Minimal`, `Industrial Craft`) conectado à rota protegida `POST /api/leads/:id/art-direction` com registro em `audit_logs`.
- **Docker & Sincronia:** `docker compose up -d --build` concluído; `http://127.0.0.1:8790/health` respondendo `healthy` (`allowRealSend: false`); hashes SHA-256 de `barbearia.mjs`, `art-direction.mjs`, `logo-palette.mjs`, `styles.css` e `dashboard/index.html` idênticos entre host e container.
- **Validação em `/tmp` no container:** geração isolada das 4 direções confirmando `data-art-direction`, `--b-accent-on-light`, tipografia `>= 16px`, `prefers-reduced-motion` e `.demo-preview-bar` no rodapé.

## 48. Visibilidade e Persistência do Seletor "Direção visual do site" no Dashboard (concluída em 2026-12-13)
Status: ✅ corrigido, validado via Playwright no dashboard real (`http://127.0.0.1:8790`) e em teste E2E com `page.reload()`, container reconstruído (`healthy`) e suítes aprovadas (sem regenerar `sites/`, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Causa raiz corrigida:** (1) o seletor estava posicionado dentro de `<details data-ig-intel="panel">` abaixo de `#messages-box` e `#test-mode-drawer` (`y = 1031.8px`, fora da área visível inicial); (2) `updateLeadState()` em `automation/src/db.mjs` não incluía `art_direction = ?` no `UPDATE leads`.
- **Correções (`automation/dashboard/index.html`, `automation/src/server.mjs`, `automation/src/db.mjs`):**
  - Barra `[data-ig-intel="art-direction-bar"]` posicionada logo abaixo de `.chat-header` (visível imediatamente no painel do lead) com rótulo **`Direção visual do site`**, opções `Automático`, `Heritage`, `Street Dark`, `Grooming Minimal`, `Industrial Craft`, indicador de direção ativa/inferida (`[data-ig-intel="art-direction-badge"]`) e feedback inline.
  - `GET /api/leads/:id/messages` e `POST /api/leads/:id/art-direction` retornam `inferredArtDirection`; `updateLeadState()` persiste `art_direction` no SQLite.

## 49. Integração das Skills Emil Kowalski na Arquitetura Compartilhada Barbearia V3 (concluída em 2026-12-13)
Status: ✅ implementado na arquitetura compartilhada, validado em Playwright (`320px`, `390px`, `1440px`) nas 4 direções + 2 cenários `break-ui` extremos e aprovado nas 7 suítes de testes (sem regenerar `sites/`, preservando `barbearia-matheus-correia/`, Voltz e Monsieur com 0 divergências em 140 arquivos verificados por SHA-256, sem commit/push e sem alterar `.env`, `auth_info/` ou Docker).
- **Governança tripartite:** `Taste Skill 2.5.1` (`design-taste-frontend`) + `art-direction.mjs` governam macro-layout e as 4 direções (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`); `emilkowalski/skills` (`fix-layout-shift`, `mobile-native`, `emil-design-eng`, `animate`, `review-animations`, `break-ui`) governam CLS, ergonomia tátil, física de motion e resiliência em Vanilla CSS/HTML; `Unslop` atua como auditoria crítica final.
- **CLS e carregamento (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - `readImageDimensionsSync()` injeta `width` e `height` reais em todos os `<img>` gerados (logomarcas, hero `fetchpriority="high"`, galeria e estrutura `decoding="async"`).
  - `@font-face` de fallback métrico (`size-adjust`, `ascent-override`, `descent-override`, `line-gap-override`) para `Plus Jakarta Sans`, `Cinzel`, `Cormorant Garamond`, `Bebas Neue`, `Archivo Black` e `Instrument Serif`.
  - Redução de CLS em Slow 3G + cache frio: `street-dark` (`0.0205` -> `0.0006` em `390px`), `grooming-minimal` (`0.0379` -> `0.0005` em `320px`; `0.0304` -> `0.0006` em `390px`; `0.0269` -> `0.0051` em `1440px`), `industrial-craft` (`0.0355` -> `0.0005` em `320px`; `0.0308` -> `0.0003` em `390px`), `heritage` (`0.029` em `390px`, `0.0002` em `320px`, `0.0092` em `1440px`).
- **Mobile-native (`barbearia.mjs`, `styles.css`):**
  - `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">`, `<meta name="theme-color">` dinâmico por direção, `-webkit-tap-highlight-color: transparent`, `-webkit-text-size-adjust: 100%`, `touch-action: manipulation`, `user-select: none` apenas em controles, `font-size: 16px` em `input/select/textarea`, `env(safe-area-inset-*)` no cabeçalho/containers/barra fixa/rodapé e `.b-filter-btn` elevado para `min-height: 44px` (`0` alvos `< 44px`).
- **Motion e Break-UI (`styles.css`):**
  - Tokens `--ease-out-quart`, `--ease-out-quint`, `--ease-snappy`, `--dur-fast` (`140ms`), `--dur-base` (`180ms`) e `--dur-slow` (`420ms`); feedback `:active { transform: scale(0.98); }`; `:hover` protegido por `@media (hover: hover) and (pointer: fine)`; `@media (prefers-reduced-motion: reduce)` preservando transições de cor/opacidade (`150ms ease`).
  - Guardas `min-width: 0` e `overflow-wrap: anywhere` em títulos, descrições e endereços extensos (`0` overflow e `0` erros JS em `320px`, `390px` e `1440px`).
- **Testes:** novo [automation/test/emil-v3-polish.test.mjs](file:///c:/Users/Denny%20-%20PC/Documents/Antigravity/site-denny/automation/test/emil-v3-polish.test.mjs) (`3/3`), `art-direction.test.mjs` (`3/3`), `barbearia-intel.test.mjs`, `cloudflare-manual-publish.test.mjs`, `logo-palette.test.mjs`, `security.test.mjs` e `smoke.test.mjs` (`35/35`). Próxima etapa: avaliação comercial das demonstrações e do preço de R$ 297.

## 50. Correção Integral da Descoberta, Gestão de Candidatos e Confirmação de Instagram (concluída em 2026-12-13)
Status: ✅ implementado, container `site-denny-agent` reconstruído (`healthy`), validado em Playwright E2E e aprovado nas 8 suítes de testes (sem regenerar `sites/`, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Causa raiz diagnosticada:**
  1. Chamada diagnóstica dentro do container `site-denny-agent` confirmou que `html.duckduckgo.com` e `lite.duckduckgo.com` retornam **HTTP `202`** com desafio anti-bot (`anomaly-modal`, `0` links); o fallback `bing_rss` usava o parser HTML do DuckDuckGo (`parseDuckDuckGoHtmlResults`) em vez de parser XML RSS (`<item>`).
  2. No dashboard (`automation/dashboard/index.html`), `renderIgDiscovery()` não escutava `input` no campo manual nem ocultava candidatos automáticos antigos quando o usuário digitava um `@usuário`/URL, além de não possuir descarte individual ou limpeza de resultados.
- **Backend (`automation/src/barbearia-intel.mjs`, `automation/src/server.mjs`):**
  - Exportados `parseBingRssResults()`, `validateAndNormalizeInstagramInput()` (normaliza `@usuario`, `usuario`, `instagram.com/usuario` e URLs com query; rejeita `/p/`, `/reel/`, `/explore/`, etc.) e `manageInstagramDiscoveryCandidates()` (`dismiss`, `clear`, `restore_dismissed` com `dismissedHandles` isolado por lead em `intel-dossier.json`).
  - `discoverInstagramCandidatesForLead()` agora diferencia `candidates_found`, `no_results`, `search_blocked`, `network_timeout`, `network_error` e `extraction_failed`, suprimindo `dismissedHandles` sem contaminar outros leads.
  - Nova rota `POST /api/leads/:id/intel/discovery-manage` e validação estrita em `POST /api/leads/:id/intel/collect` (`confirmOnly: true`).
- **Frontend (`automation/dashboard/index.html`):**
  - Máquina de estados explícita via `data-ig-state` cobrindo `idle`, `searching` (botão travado contra duplo clique), `unconfirmed_candidates`, `no_results`, `search_error`/`search_blocked`/`network_timeout`, `manual_pending`, `confirmed` e `cleared`.
  - Inserção manual válida assume prioridade imediata, oculta candidatos anteriores e exibe exclusivamente o botão **`Confirmar Instagram informado`** (sem auto-confirmar ao digitar).
- **Testes:** novo [automation/test/instagram-discovery.test.mjs](file:///c:/Users/Denny%20-%20PC/Documents/Antigravity/site-denny/automation/test/instagram-discovery.test.mjs) cobrindo os 10 cenários (`7/7` testes), Playwright E2E com `page.reload()` e isolamento entre leads (`0` erros JS), mais todas as 7 suítes existentes aprovadas.

## 51. Arquitetura Editorial Global + AppBarber + Editor de Conteúdo V3 em 3 Camadas (concluída em 2026-12-13)
Status: ✅ implementado, container `site-denny-agent` reconstruído (`healthy`), validado em Playwright E2E nas 4 direções (`1440×900` e `390×844`) e aprovado nas `9/9` suítes de testes (sem regenerar `sites/`, preservando `barbearia-matheus-correia/`, Voltz e Monsieur com `0` divergências em `140` arquivos verificados por SHA-256, sem commit/push e sem alterar `.env` ou `auth_info/`).
- **Persistência em 3 camadas no SQLite (`automation/src/db.mjs`):**
  - Novas tabelas idempotentes isoladas por `lead_id` (preparadas para `updated_by` admin/cliente): `lead_site_sources` (Camada 1 — dados coletados de origem), `lead_site_content` (Camada 2 — conteúdo editável e aprovado com revisão monotonicamente crescente) e `lead_site_content_history` (até 25 snapshots por lead para desfazer/restaurar).
- **Integração reutilizável AppBarber (`automation/src/appbarber.mjs`):**
  - `validateAppBarberUrl()` (domínio oficial `appbarber.com.br` + proteção SSRF), `parseAppBarberPublicHtml()` (JSON-LD, `__NEXT_DATA__`, atributos declarativos), `collectAppBarberData()` (timeout `8s`, sem bypass de auth/CAPTCHA, detecção de correspondência de marca) e `computeSourceDivergences()` (sinaliza divergências sem jamais sobrescrever Camada 2).
- **Arquitetura editorial global de 10 módulos (`automation/src/editorial-v3.mjs`, `automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Aproveita 100% das fotos reais aprovadas (`hero`, `gallery`, `team`, `products`, evitando duplicação entre `#galeria` e `#experiencia`), higieniza `alt="image"` e rótulos técnicos (`outros` -> `Registro da unidade`), aplica cabeçalho escuro em `street-dark`, mapa embed em `#localizacao`, CTAs conectados ao AppBarber com fallback WhatsApp, navegação dinâmica somente para módulos ativos e diagnóstico estruturado de completude (`completeness`) salvo em `build-manifest.json`.
- **Backend & Editor de 8 abas no Dashboard (`automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - Rotas protegidas `GET/PUT /api/leads/:id/site-editor`, `POST /api/leads/:id/site-editor/preview`, `POST /api/leads/:id/site-editor/restore`, `POST /api/leads/:id/appbarber/collect` e `POST /api/leads/:id/appbarber/apply`.
  - Editor `[data-v3-editor="panel"]` em 8 abas (Identidade, Galeria, Serviços, Equipe, Produtos, Sobre & Contato, Agendamento/AppBarber, Diagnóstico & Histórico), com indicador de alterações pendentes, cancelar alterações, pré-visualização em `<iframe srcdoc>` sandbox e restauração de revisões (sem publicação externa na Cloudflare; todos os IDs originais preservados sem duplicatas).
- **Testes:** nova suíte [automation/test/editorial-appbarber-editor.test.mjs](file:///c:/Users/Denny%20-%20PC/Documents/Antigravity/site-denny/automation/test/editorial-appbarber-editor.test.mjs) (`4/4` testes cobrindo os 9 cenários editoriais, AppBarber, divergências, histórico/undo e isolamento), Playwright E2E (edição -> salvar -> reload -> prévia -> regeneração nas 4 direções em `1440×900` e `390×844` com `0` erros JS, `0` overflow e `0` imagens quebradas), e todas as 8 suítes anteriores aprovadas (`9/9`).

## 52. Inteligência Editorial, Classificação Semântica de 10 Categorias e Enquadramento por Categoria (concluída em 2026-12-13)
Status: ✅ implementado e aprovado em todas as `10/10` suítes (`26/26` testes, `0` falhas, `0` pulados), validado em diretório temporário isolado (`$env:TEMP`) com os 10 arquivos reais de `sites/demo-barbearia-don-murilo-s/intel-raw/` nas 4 direções visuais (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), preservando 100% intactos `sites/` (`0` divergências em `140` arquivos verificados por SHA-256), `.env` e `auth_info/`, sem adicionar telas ao Dashboard e sem regenerar `sites/` (aguardando autorização explícita para regenerar exclusivamente a Don Murilo's).
- **Classificação visual/semântica em 10 categorias (`automation/src/barbearia-intel.mjs`):**
  - Categorias obrigatórias: `cortes`, `equipe`, `produtos`, `ambiente`, `atendimento`, `flyer`, `horarios`, `informativo`, `logo`, `outros` (mantendo aliases legados `barbas`, `transformacoes`, `experiencia`).
  - `analyzeImageVisualSignals()` via `sharp` (entropia, desvio-padrão cromático e canal alfa) combinada com `extractEntitiesFromText()` e suporte opcional a `ocrResult`/Gemini multimodal em `classifyImageWithSemantics()`. Sem texto legível/OCR, nunca inventa rótulos (`outros`, confiança `baixa`).
  - `categoryToSlot()` bloqueia estritamente `flyer`, `horarios`, `informativo` e `outros` de entrarem na galeria de cortes (`Lookbook`), roteando artes informativas para `commercialInfo` e preservando `equipe`, `produtos` e `ambiente`/`atendimento`.
- **Enquadramento não-destrutivo por categoria (`automation/src/photo-enhancer.mjs` & `templates/barbearia-padrao/styles.css`):**
  - `SLOT_SPECS` atualizado com `fit: "inside"` e `withoutEnlargement: true` para `team` (`800×1066`), `products` (`900×1200`), `experience` (`1200×900`) e `commercial_info` (`900×1350`), mantendo `object-fit: contain` em `.b-team-media img, .b-product-media img` para preservar integralmente rostos, faixas nominais e embalagens/rótulos.
- **Fatos reais, anti-duplicação e faixa compacta no Hero (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Extração de `foundedYear` (ex.: `Desde 2017`), `hoursText`, `barberNames` e `productNames` a partir de `detectedEntities` do dossiê; bloqueio de duplicação (`usedIds`) entre `hero`, `gallery` e `experience`; substituição de textos genéricos (`"Atendimento sob medida"` / `"Atendimento direto"`) quando há fatos confirmados; inclusão da faixa `.b-hero-proof-strip` adaptada à identidade de cada uma das 4 direções visuais.
- **Testes:** nova suíte [automation/test/visual-intel-curation.test.mjs](file:///c:/Users/Denny%20-%20PC/Documents/Antigravity/site-denny/automation/test/visual-intel-curation.test.mjs) (`4/4` testes) + todas as 9 suítes existentes (`10/10` arquivos, `26/26` testes aprovados após a última edição).

## 53. Regeneração Exclusiva — `demo-barbearia-don-murilo-s` (Street Dark) (concluída em 2026-12-13)
Status: ✅ regenerada exclusivamente `sites/demo-barbearia-don-murilo-s/` na direção `street-dark` com backup integral prévio, preservação de `intel-raw/` e `intel-dossier.json`, e validação visual Playwright em `1440×900` e `390×844` (`0` erros JS/404, `0` overflow, `CLS <= 0.0008`, `0` divergências em `832` arquivos das demais pastas de `sites/`, sem publicação na Cloudflare e sem envios WhatsApp).
- **Renderização de informativos comerciais (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - `locationSectionHtml` (`#localizacao`) passou a renderizar `commercialInfoAssets` dentro de `.b-commercial-flyers` / `.b-commercial-flyer` com `object-fit: contain` (`max-height: 520px`), preservando legibilidade integral do flyer de horários sem contaminar o Lookbook (`#galeria`).
  - Removidas expressões genéricas (`"atendimento direto"`) do subtítulo padrão de `street-dark` e descrições padrão em `barbearia.mjs`.
- **Curadoria e reprocessamento (`sites/demo-barbearia-don-murilo-s/intel-dossier.json`):**
  - Curadoria semântica aplicada aos 10 arquivos reais em `intel-raw/` (`logo` com `Desde 2017`, `horarios` com `Seg a Sáb: 8h às 19h · Domingo: 8h às 14h`, `equipe` Matheus e Murilo, `produtos` Fox For Men e Minoxidil Dom Pelo, `cortes`, `ambiente` e `atendimento`), com limpeza do cache antigo `assets/enhanced/` para reprocessamento em `fit: "inside"` sem corte de rostos, nomes ou rótulos.
- **Testes pós-edição:** `visual-intel-curation.test.mjs` ✅ (`4/4`), `smoke.test.mjs` ✅ (`35/35`) e `security.test.mjs` ✅.

## 54. Sincronização Docker (Fases 52/53) e Regeneração Validada — `demo-barbearia-don-murilo-s` (concluída em 2026-12-13)
Status: ✅ container `site-denny-agent` reconstruído com `docker compose up -d --build` (preservando `agent_data`, `auth_info`, `sites` e `prospects`), 100% sincronizado com o host por SHA-256 (`9/9` módulos), validado em `/tmp/probe-fases-52-53/` e regenerada exclusivamente `sites/demo-barbearia-don-murilo-s/` em `street-dark` (`builtAt: 2026-12-13T20:05:00.252Z`, `completeness.score: 94`, `0` erros JS/404, `0` overflow em `1440×900` e `390×844`, `0` divergências em `832` arquivos das demais pastas de `sites/`, sem publicação na Cloudflare e sem envios WhatsApp).

## 55. Correção Global de Staging Recursivo (`stagePublicDemoFiles`) e Deploy Validado — Don Murilo's (concluída em 2026-12-13)
Status: ✅ implementado, testado nas `10/10` suítes, container `site-denny-agent` reconstruído e sincronizado (`57302ba7d87f`), deploy exclusivo de `demo-barbearia-don-murilo-s` concluído (`https://bbf51b53.demo-barbearia-don-murilo-s.pages.dev` -> `https://demo-barbearia-don-murilo-s.pages.dev`) e validado ao vivo no Playwright (`1440×900` e `390×844`) com `brokenImgs: 0` (`0` alterações nas demais `832` entradas de `sites/`, `.env` e `auth_info/` intocados).
- **Staging recursivo global (`automation/src/demo-builder.mjs`):** `stagePublicDemoFiles()` passou a percorrer recursivamente `assets/` e subpastas (ex.: `assets/enhanced/`) preservando a hierarquia relativa, filtrando estritamente extensões públicas (`.webp`, `.png`, `.jpg`, `.jpeg`, `.avif`, `.svg`, `.gif`, `.ico`) e bloqueando `intel-raw/`, `intel-dossier.json`, `build-manifest.json`, `photo-manifest.json`, `demo-config.json`, arquivos ocultos (`.`*), temporários (`Thumbs.db`, `.DS_Store`, `*.tmp`, `*.bak`) e metadados.
- **Testes (`automation/test/cloudflare-manual-publish.test.mjs`):** grupo `(8)` validando subpastas aninhadas e exclusões estritas; todas as `10/10` suítes aprovadas antes do deploy.

## 56. Coleta Real do Instagram + Upgrade Visual de Agência + Modo Híbrido Blindado (`lockedFields`) — Barbearia V3 (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `1440×900` e `390×844` nas 4 direções visuais (`0` erros de console/JS, `0` overflow, `0` imagens quebradas, `0` iframes externos), container Docker `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`sites/barbearia-matheus-correia/`, `sites/modelo-*`, `sites/portfolio/`) preservados 100% intactos (`87/87` arquivos verificados por SHA-256 + mtime, `0` divergências; `.env` e `auth_info/` intocados; sem publicação na Cloudflare e sem envio WhatsApp).
- **Coleta real do Instagram + pré-aprovação inteligente (`automation/src/barbearia-intel.mjs`):**
  - Persistência física de `og:image` (`>= 160×160` via Sharp) em `<demoDir>/intel-raw/ig-logo-<hash12>.jpg` com `rawFile`/`localPath` em `dossier.logo` e registro automático `category: "logo", approved: true, autoApproved: true` em `dossier.photos` quando não há outra logo manual aprovada.
  - Fallback opcional via `playwright-core` (`collectInstagramSpaWithPlaywright()`, reaproveitando `resolveChromiumExecutablePath()` de `maps-scraper.mjs`, headless, timeout 12s, sem burlar login wall ou conta privada) quando o `fetch()` simples retorna `accessible === true` com 0 fotos em perfil público SPA.
  - Classificação semântica (`classifyImageWithSemantics()`) com pré-aprovação automática (`approved: true, autoApproved: true`) na primeira coleta para imagens válidas que não sejam `flyer`, `horarios`, `informativo` nem `outros` de baixa confiança, preservando `rejected: true` e edições manuais anteriores em recoletas.
- **Upgrade visual e editorial de agência (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - **Hero:** `Brand Emblem Card` (`.b-hero-brand-card`) com moldura circular/arquitetônica em `--accent` adaptada às 4 direções (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`) e `Glass Proof Strip` (`.b-hero-proof-strip`) translúcida com `backdrop-filter: blur(10px)`, divisores verticais e `tabular-nums`.
  - **Copy contextualizada (`buildContextualBarbeariaCopy()`):** subtítulos e kickers determinísticos combinando dados reais (`bairro`, `cidade`, `foundedYear`, `rating`, `reviewsCount`, `subnicho`).
  - **Avaliações reais do Google Maps (`extractReviewsFromGoogleMapsText()`):** extração de até 3 elogios reais de `lead.reviews_text` filtrando ruídos de UI do Maps, horários, telefones e endereços, sem inventar autores ou notas.
  - **Localização limpa:** prioriza foto real de `ambiente` não usada no Hero/Estrutura ou renderiza Cartão Arquitetônico de Endereço & Horários (`.b-location-card`) com botões `"Abrir rota no Google Maps ↗"` e `"Copiar endereço"` (`[data-copy-address]`), removendo o `<iframe>` cinza do Maps.
  - **Enquadramento e microinterações:** `object-fit: cover; object-position: center 22%;` em `.b-team-media img` e `.b-gallery-item img` (mantendo `object-fit: contain` em produtos e flyers) e micro-elevação/brilho sutil sob `@media (hover: hover) and (pointer: fine)` respeitando `@media (prefers-reduced-motion: reduce)`.
- **Modo híbrido blindado (`lockedFields`) e Controles Rápidos (`automation/src/editorial-v3.mjs`, `automation/src/builders/barbearia.mjs`, `automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - Suporte completo a `lockedFields` (`identity`, `services`, `team`, `products`, `gallery`, `location`, `about`, `booking`, `artDirection`, `palette`) em `lead_site_content` com travamento automático ao salvar pelo Dashboard (`detectModifiedLockedFields()`) e proteção contra sobrescrita em recoletas/regenerações (`mergeWithLockedFields()`).
  - Novas rotas/opções: `POST /api/leads/:id/brand-accent` (trava cor manual ou `restoreFromLogo: true`), `autoRebuild: true` em `/intel/collect` e `regenerate: true` em `PUT /site-editor`.
  - Dashboard em 1 tela preservando todos os IDs originais (`120` IDs únicos, `0` duplicatas): botão **Auto-Preencher do Instagram**, seletor de **Direção de Arte**, seletor de **Cor Principal (`brand_accent`)** + **Restaurar cor da logo**, troca rápida de fotos por slot (**Logo**, **Hero**, **Galeria**, **Equipe**, **Produtos**) e botão **Salvar & Regenerar Site**.
- **Testes:** nova suíte [automation/test/barbearia-v3-hybrid.test.mjs](file:///c:/Users/Denny%20-%20PC/Documents/Antigravity/site-denny/automation/test/barbearia-v3-hybrid.test.mjs) (`4/4`) + atualização de `barbearia-intel.test.mjs` + aprovação integral das `11/11` suítes (`art-direction`, `barbearia-intel`, `barbearia-v3-hybrid`, `cloudflare-manual-publish`, `editorial-appbarber-editor`, `emil-v3-polish`, `instagram-discovery`, `logo-palette`, `security`, `smoke` `35/35`, `visual-intel-curation`).

## 57. Estúdio Visual Split-Screen de Edição de Sites (Galeria & Dados) (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `1440×900` (`consoleErrors: 0`, `pageErrors: 0`, `119/119` IDs únicos preservados, alternância Desktop/Celular `390px`, colagem em lote de serviços e `Salvar & Regenerar Site`), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`sites/barbearia-matheus-correia/`, `sites/modelo-*`, `sites/portfolio/`) preservados 100% intactos (`87/87` arquivos verificados por SHA-256 + mtime, `0` divergências; `.env` e `auth_info/` intocados).
- **Estúdio Split-Screen (`automation/dashboard/index.html`):**
  - Workspace modal amplo (`max-width: 1440px`, `92vh`, tema escuro `#0F1115`/`#161920`, acento `#D4AF37`) acionado pelo botão **`Estúdio Visual (Split-Screen)`** (`[data-studio-open="true"]`), usando exclusivamente atributos `data-studio*` para manter intactos os `119` IDs HTML do Dashboard.
  - **Coluna Esquerda (52%):** seletor rápido de lead, **`Auto-Preencher do Instagram`**, indicador visual de `lockedFields` e 4 abas: (1) **Visual & Identidade** (cartões clicáveis de direção de arte + seletor `brand_accent` + `Restaurar cor da logo` + campos de marca/Hero/Sobre), (2) **Galeria & Mídia** (Dropzone + `Ctrl+V` paste + upload para `/intel/upload`, Slots Principais Logo/Hero/Estrutura, Galeria de Cortes 4:3 com edição inline e reordenação `↑`/`↓`, e Acervo do Dossiê com ações de 1 clique), (3) **Cortes, Equipe & Produtos** (catálogo estruturado + conversor **`Colar lista de serviços`**, cards de equipe `object-position: center 22%` e cards de produtos `object-fit: contain`), e (4) **Localização & Agendamento** (endereço, WhatsApp, Instagram, AppBarber, horários, CTAs e avaliações).
  - **Coluna Direita (48%) & Rodapé:** alternador **Desktop** (`100%`) vs **Celular (`390px`)**, badge de completude, botão **`Atualizar Prévia`**, `<iframe sandbox="">` atualizado ao vivo com debounce de `350ms`, **`Descartar alterações`** e **`Salvar & Regenerar Site`**.
- **Backend de Preview ao Vivo (`automation/src/server.mjs`, `automation/src/builders/barbearia.mjs`):**
  - Rota `POST /api/leads/:id/site-preview` (alias de `/site-editor/preview`) repassando `overrideBrandAccent` e `overrideArtDirection` para `buildBarbeariaPreviewPayload()`.
  - `buildBarbeariaPreviewPayload()` gera paleta dinâmica com `buildAccentPaletteFromHex()`, carrega `approvedSlots` do dossiê e embute `./assets/emblem.svg` como data URI no HTML de prévia para zero erros `404` no `<iframe>`.

## 58. Correção de Assets e Logo Real no Preview (`srcdoc`) + Sincronização Imediata no Estúdio (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `1440×900` com lead real contendo logo + Hero + Galeria + Equipe + Produtos (`brokenImgs: 0`, `hasHeaderLogo: true`, `hasFallbackEmblem: false`, `consoleErrors: 0`, atualização instantânea de `1` para `2` fotos na galeria ao clicar em `+ Galeria`), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`87/87` arquivos) 100% intactos (`0` divergências).
- **`buildBarbeariaPreviewPayload()` (`automation/src/builders/barbearia.mjs`):**
  - Passou a resolver a logomarca aprovada do `dossier` (mesma precedência de `buildBarbeariaDemoForLead()`), executar `resolveBarbeariaLogoPalette()` e `generateLogoVariants()` quando `demoDir` existe, garantindo `<img>` real da logomarca e paleta extraída da logo na prévia sem cair no monograma fallback.
  - Injeta `<base href="/demos/<demoFolderName>/">` no `<head>` e reescreve todas as ocorrências `src="./assets/..."` e `srcset="./assets/..."` (inclusive múltiplas entradas separadas por vírgula e query strings existentes) para `/demos/<demoFolderName>/assets/...?t=<timestamp>`, evitando 404 na raiz `/` do Dashboard e cache antigo.
- **Sincronização imediata (`automation/dashboard/index.html`, `automation/src/server.mjs`):**
  - `refreshStudioPreview()` não envia mais a cor padrão do input quando `lockedFields.palette` está desligado, preservando a paleta extraída da logomarca; `POST /api/leads/:id/site-preview` retorna `palette` e `logoVariants`.
  - Criado `applyStudioPhotoReview()` para que ações rápidas do acervo (`Usar Hero`, `+ Galeria`, `Logo`, `Descartar`), troca/ocultação de slots e `Salvar & Regenerar Site` persistam via `/intel/review`, recarreguem `loadV3SiteEditor()` e atualizem imediatamente o `<iframe srcdoc>`.

## 59. Integração Completa do AppBarber + 3 Polimentos Visuais + Sincronização no Estúdio (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `1440×900` e `390×844` (`0` erros de console/JS, `0` overflow, `brokenImgs: 0`, CTA `"Agendar no AppBarber ↗"`, numeração sequencial `01..05` e painel direito `#localizacao` sem endereço duplicado), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`87/87` arquivos) 100% intactos (`0` divergências).
- **Coleta completa do AppBarber (`automation/src/appbarber.mjs`):**
  - `parseAppBarberPublicHtml()` extrai `logoUrl`, `coverUrl` e `galleryPhotos` (via `og:image`, `__NEXT_DATA__`, `window.__APPBARBER_DATA__` e `<img>` relevantes), filtrando ícones genéricos e respeitando `isBlockedRemoteHost()`.
  - `collectAppBarberSpaWithPlaywright()` atua como fallback headless (`12s`, `resolveChromiumExecutablePath()`, sem burlar login/CAPTCHA) quando o HTML estático retorna `0` serviços e `0` profissionais.
  - `syncAppBarberAssetsToDossier()` baixa mídias válidas (`>= 360×360`, logo `>= 160×160`), deduplica por SHA-256 em `<demoDir>/intel-raw/ab-<hash12>.jpg` e pré-aprova (`approved: true, autoApproved: true, origin: "appbarber"`) no `intel-dossier.json`.
- **Consumo automático & 3 polimentos visuais (`automation/src/builders/barbearia.mjs`):**
  - `normalizeBarbeariaConfig()` consome `siteSources.appbarber` respeitando `lockedFields` (serviços com preços/duração reais, equipe, `externalBookingUrl` e `hoursSummary`).
  - **Polimento 1:** preserva `categoryLabel` específico (`Cabelo`, `Barba & Combo`, `Combo Completo`, `Acabamento`) via `inferServiceCategoryLabel()`.
  - **Polimento 2:** numeração editorial (`01`, `02`, `03`...) calculada sequencialmente na ordem exata em que `orderedSections` são renderizadas.
  - **Polimento 3:** quando `c.images.location` está vazio, a coluna direita de `#localizacao` exibe o painel **Atendimento Rápido & Canais** (`@instagram`, WhatsApp direto e botão `"Abrir rota no Google Maps ↗"` / `"Agendar no AppBarber ↗"`) sem duplicar o endereço completo da coluna esquerda.
- **Estúdio & Backend (`automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - Nova rota `POST /api/leads/:id/sources/appbarber` (coleta + `syncAppBarberAssetsToDossier` + rebuild) e disparo automático do AppBarber em `POST /api/leads/:id/intel/collect` quando o lead possui URL válida.
  - Auto-detecção de `appbarber.com.br` a partir de `motivo_selecao`/`website` no Estúdio Visual e botões **`Sincronizar AppBarber`** (topo e aba Localização & Agendamento), preservando os `119` IDs únicos do Dashboard.

## 60. Normalização de URL (`?service=...`) e Fallback Playwright no `HTTP 429` do AppBarber (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) com hash SHA-256 de `automation/src/appbarber.mjs` idêntico entre host e container (`4813dfa7baad3e2bbde2eefbec0be6f7f258776a0e5395dfec51ee5d96675040`), e diretórios protegidos intactos.
- **`validateAppBarberUrl()` (`automation/src/appbarber.mjs`):** limpa query strings e fragmentos (`?service=...`, `?utm_...`, `#...`) e normaliza a barra final do slug (`https://sites.appbarber.com.br/<slug>`), preservando todas as travas de segurança (domínio oficial, protocolo e `isBlockedRemoteHost()`).
- **`collectAppBarberData()` & `collectAppBarberSpaWithPlaywright()` (`automation/src/appbarber.mjs`):** quando o `fetch()` simples recebe `HTTP 429`, aciona o fallback headless via Chromium (`resolveChromiumExecutablePath()`, sem burlar CAPTCHA ou login wall) antes de declarar `status: "blocked"`, retornando `status: "collected"`/`"partial"` caso a SPA pública renderize normalmente ou `status: "blocked"` se o navegador também receber `429`/bloqueio.
- **Testes (`automation/test/editorial-appbarber-editor.test.mjs`):** adicionados casos para normalização de `?service=...&utm_source=...#...` e os 3 cenários de `HTTP 429` (sem fallback, com fallback SPA bem-sucedido e com fallback também bloqueado).

## 61. 4 Melhorias Globais no Builder Barbearia V3 (concluída em 2026-12-14)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `1440×900` e `390×844` nas 4 direções com `1` e `3` barbeiros (`brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`, `orderOk: true`, `selectedVisible: true`, `barberInWa: true`), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`87/87` arquivos) 100% intactos (`0` divergências).
- **Ordem global e Galeria compacta (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Ordem canônica unificada nas 4 direções: `Hero -> Serviços -> Galeria -> Equipe -> Produtos -> Estrutura -> Ofertas -> Avaliações -> Agendamento -> Localização`, com numeração sequencial automática (`01 · Serviços`, `02 · Galeria`, `03 · Equipe`...).
  - Galeria com copy de registros reais (`"Registros de quem já passou pela cadeira."` / `"Cortes e acabamentos feitos na unidade."`) e grid compacto (`repeat(auto-fill, minmax(230px, 1fr))`, `max-height: 260px`, `aspect-ratio: 4/3`, `object-position: center 22%`, centralizado em `data-count="1|2"`).
- **Equipe elástica (`1` vs `N` barbeiros):** `c.team.length === 1` ativa `data-count="1"` + `.b-team-solo` (2 colunas horizontais `max-width: 820px`, retrato `4/5`, `max-height: 360px`, `object-position: center 20%`, selo `"Especialista da Casa"` e botão `"Agendar com <Nome>"`); `2+` barbeiros usam grid responsivo (`2`, `3`, `auto-fit`).
- **Redesign das 3 direções restantes (`styles.css`, `barbearia.mjs`):** `heritage` (`#F5F0E6` + blocos alternados `#1A1614` + borda dupla), `grooming-minimal` (`#F8F8F7`, cards elevados, pílulas tabulares e Hero em 2 colunas `.b-hero-minimal-grid` sem faixa `21/9`) e `industrial-craft` (`#18191C` / `#E7E5E0`, cantos `6px`, `tabular-nums` e borda superior de acento).
- **Micro-interações e seleção tátil (`styles.css`, `script.js`):** revelação suave via `IntersectionObserver` (`.b-reveal.is-revealed`, fallback imediato e respeito a `prefers-reduced-motion: reduce`), badge `"Selecionado ✓"` nos serviços e pré-seleção de barbeiro (`[data-select-barber]`) sincronizada com `#agendamento` e CTA flutuante mobile.

## 62. Carrossel Horizontal Compacto na Galeria + Enquadramento Sem Cortes (`object-fit: contain`) (concluída em 2026-12-15)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`34/34` testes, `0` falhas), validado no Playwright (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`, `cardWidths <= 250px`, `object-fit: contain`, rolagem e contador funcionais), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`87/87` arquivos) 100% intactos (`0` divergências).
- **Estrutura HTML do Carrossel (`automation/src/builders/barbearia.mjs`):**
  - `#b-gallery-grid` envolvido por `.b-gallery-carousel` com `.b-gallery-toolbar` contendo os filtros `[data-gallery-filter]` e `.b-gallery-controls` (`<span id="b-gallery-counter" aria-live="polite">`, `[data-gallery-prev]` e `[data-gallery-next]`).
- **Estilo Compacto & Sem Cortes (`templates/barbearia-padrao/styles.css`):**
  - `#b-gallery-grid` convertido para trilho horizontal (`display: flex; flex-wrap: nowrap; gap: 14px; overflow-x: auto; scroll-snap-type: x mandatory; scroll-behavior: smooth; padding-bottom: 10px;`) com scrollbar sutil, remoção da regra `.b-gallery-lookbook .b-gallery-item:first-child` e dos overrides de grid em `768px`/`1100px`.
  - `.b-gallery-item` com `flex: 0 0 clamp(200px, 22vw, 250px); scroll-snap-align: start;` e `.b-gallery-item img` com `aspect-ratio: 4 / 5; max-height: 260px; object-fit: contain; object-position: center;` sobre fundo harmonizado (`rgba(12, 13, 16, 0.72)` em superfícies escuras e `var(--surface-stone)` em superfícies claras).
  - `.b-team-media img` (e `.b-team-solo .b-team-media img`) atualizado para `aspect-ratio: 4 / 5; object-fit: contain; object-position: center; background: var(--surface-dark);`.
- **Interatividade do Carrossel (`templates/barbearia-padrao/script.js`):**
  - Navegação suave via `scrollBy` em `[data-gallery-prev]` / `[data-gallery-next]`, atualização dinâmica de `#b-gallery-counter` (`X / Y` considerando apenas cards visíveis) e estado `disabled` das setas em `scroll`, `resize` e `[data-gallery-filter]` (resetando a posição para `0` com `scrollTo({ left: 0, behavior: "instant" })`).

## 63. Blindagem Global Definitiva do Pipeline AppBarber, Dossiê e Builder Barbearia V3 (concluída em 2026-12-15)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`35/35` testes, `0` falhas), container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e diretórios protegidos (`87/87` arquivos) 100% intactos (`0` divergências).
- **Extração estrutural e quarentena de miniaturas (`automation/src/appbarber.mjs`):**
  - `parseAppBarberPublicHtml()` e `collectAppBarberSpaWithPlaywright()` extraem cards de serviço por ancestral de preço (`R$ XX,XX` / `"Consultar"`, até 4 níveis de `parentElement`) e `alt` numerado (`^\d+\s*-\s*`), normalizando nomes em Title Case natural (`"0 - PRIMEIRO CORTE"` -> `"Primeiro Corte"`), preço, duração (`min`) e `category`/`categoryLabel` (`Cabelo`, `Barba & Combo`, `Combo Completo`, `Acabamento`, `Estética & Cuidados`).
  - Exportada `isServiceThumbnailCandidate({ alt, caption, url, width, height, knownServiceNames })`, bloqueando miniaturas de serviço tanto em `galleryPhotos` quanto em `syncAppBarberAssetsToDossier()`.
- **Auto-saneamento de dossiês legados (`automation/src/appbarber.mjs`, `automation/src/barbearia-intel.mjs`):**
  - `syncAppBarberAssetsToDossier()` e `prepareApprovedV3Assets()` varrem `dossier.photos` e marcam `approved: false, rejected: true` em qualquer item antigo que corresponda a `isServiceThumbnailCandidate()`, persistindo a limpeza no `intel-dossier.json` durante a regeneração.
- **Blindagem de Equipe e Cabeçalho Limpo (`automation/src/builders/barbearia.mjs`):**
  - `normalizeBarbeariaConfig()` garante via `resolveTeamMemberName()` que nenhum item de `c.team` fique com `name` vazio (extraindo nome próprio de `caption`/`alt`/arquivo e caindo em `"Especialista da Casa"` como fallback seguro).
  - `buildBarbeariaDemoHtml()` omite `b-brand-short` sempre que `c.logoVariants` está presente, mantendo apenas `b-brand-full` e `b-brand-tag` no header.

## 64. Pacote Global de Acabamento Editorial + Anexo Universal de Fotos & Print WhatsApp (concluída em 2026-12-15)
Status: ✅ implementado na arquitetura compartilhada, aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `$env:TEMP` nas 4 direções × 2 viewports (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`), container `site-denny-agent` reconstruído (`docker compose up -d --build`, preservando volumes, banco SQLite, `sites/` e `auth_info/`) e `87/87` arquivos protegidos (`sites/barbearia-matheus-correia/`, `sites/modelo-*`, `sites/portfolio/`) preservados 100% intactos (`Diffs: 0` por SHA-256).
- **Acabamento Editorial Global (`automation/src/appbarber.mjs`, `automation/src/builders/barbearia.mjs`, `automation/src/builders/shared.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - `renderServiceCategoryIcon(service)` insere ícones SVG line-art (`stroke="currentColor"`, `stroke-width="1.6"`, `fill="none"`) para tesoura, navalha dobrável, perfil barbudo e máquina/pente.
  - Hero com scrim cinematográfico reforçado e 3 selos de hospitalidade (`Profissionais Especialistas`, `Produtos Profissionais`, `Hora Marcada`).
  - `selectTopAppBarberServices(services, 10)` deduplica e limita os serviços a 10 itens, separando planos mensais (`plano`, `mensal`, `assinatura`, `clube`) para `.b-vip-plan-card`; `#servicos` em layout assimétrico com `.b-services-sidebar` sticky (`>= 1024px`), badges automáticos (`Boas-Vindas`, `Mais Pedido`, `Ritual Completo`), leader dots, preços tabulares, `+ Combo` e `Agendar`.
  - Carrossel de galeria (`object-fit: contain`), filtro escuro em `iframe` de mapa nas direções `street-dark`/`industrial-craft`, gôndola de produtos `1:1` com `Reservar na Recepção ↗`, banner final `"Seu próximo visual começa aqui"`, status em tempo real (`● Aberto agora`), montador de combo (`Total estimado: R$ XX,XX · XX min`) e `--accent-ink` WCAG (`>= 4.5:1`).
- **Anexo Universal & Estúdio Visual (`automation/src/server.mjs`, `automation/src/editorial-v3.mjs`, `automation/dashboard/index.html`):**
  - `POST /api/leads/:id/assets/upload` com `sharp().trim({ threshold: 18 })` em `try/catch`, suporte a `role` (`hero`, `logo`, `gallery`, `product`, `team`, `location`) e `targetIndex` (vinculando `imageUrl` em `products[targetIndex]`/`team[targetIndex]` e travando `lockedFields`).
  - `POST /api/leads/:id/assets/assign` para reatribuir fotos do dossiê entre slots e `GET /api/leads/:id/preview-card` gerando PNG `720×1280` da 1ª dobra via Playwright.
  - Estúdio Visual com mini-seletor instantâneo ao colar (`Ctrl+V`), botão `📷 Foto` direto nos cards de Produtos e Barbeiros, `↑`/`↓`/`×` e contador `X / 10 serviços`, acervo etiquetado com `Mover para...` e botão `📸 Baixar Print WhatsApp`, mantendo os `119` IDs HTML únicos do Dashboard intactos.

## 65. Endurecimento de `resolveTeamMemberName()` — Barbearia V3 (concluída em 2026-12-15)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas), container `site-denny-agent` reconstruído (`docker compose up -d --build`, preservando volumes, banco SQLite, `sites/` e `auth_info/`) e `87/87` arquivos protegidos intactos (`Diffs: 0`).
- **`automation/src/builders/barbearia.mjs` (`resolveTeamMemberName`):** remove extensões de imagem, normaliza separadores (`-`, `_`, `.`) em espaços, descarta tokens técnicos/genéricos (`team`, `photo`, `foto`, `desktop`, `mobile`, `img`, `image`, `whatsapp`, `print`, `screen`, `screenshot`, `file`, `upload`, `asset`, `enhanced`, `barbeiro`, `barbeira`, `equipe`, etc.), hashes hexadecimais (`^[a-f0-9]{6,}$`) e tokens puramente numéricos, retornando `"Especialista da Casa"` quando não há nome próprio válido (mantendo `"Barbeiro Matheus"` -> `"Matheus"`).
- **Regressão (`automation/test/barbearia-v3-hybrid.test.mjs`):** adicionados casos com `assets/team-photo-9e75dc4ede-desktop.jpg` e `assets/whatsapp-image-2026-12-14-at-22-10-a1b2c3d4.jpeg`.

## 66. Produtos Acumulativos & Correção do Modal `Ctrl+V` no Estúdio Visual (concluída em 2026-12-15)
Status: ✅ implementado, aprovado nas `11/11` suítes de testes (`0` falhas, `119` IDs únicos preservados), validado no Playwright (`1440×900`) em `http://127.0.0.1:8790` e container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`).
- **Produtos acumulativos e ilimitados (`automation/src/server.mjs`, `automation/src/barbearia-intel.mjs`, `automation/src/builders/barbearia.mjs`):**
  - `sanitizeMediaCategory()` e `categoryToSlot()` normalizam `"produto"`/`"product"` para `"produtos"`/`"products"`.
  - `bindPhotoToLeadContent()` suporta `targetIndex < 0` (preenchendo próximo card sem foto ou criando novo card ao final de `products`/`team` sem nunca desativar ou sobrescrever outros itens); `POST /api/leads/:id/assets/upload` e `/assets/assign` aplicam todas as fotos enviadas cumulativamente.
  - `normalizeBarbeariaConfig()` mescla `ed.products` com todas as fotos aprovadas de `approvedSlots.products` não ocultas, garantindo exibição conjunta em `#produtos`.
- **Estúdio Visual & Modal `Ctrl+V` (`automation/dashboard/index.html`):**
  - Botão rápido `+ Produto` no Acervo do Dossiê, opção `+ Novo Produto` em `Mover para...` e dropzone `produtos` roteada para `uploadStudioRoleFiles(..., "product", -1)`.
  - `[hidden] { display: none !important; }` + `.studio-paste-picker` oculto por padrão, abrindo apenas no `paste` de `image/*` com miniatura, opções base + `+ Novo Produto (criar card com esta foto)` + `Produto #1..N` / `Barbeiro #1..N`, e fechamento por **Cancelar**, `Escape` e clique no backdrop.
- **Regressão (`automation/test/barbearia-v3-hybrid.test.mjs`):** teste 11 validando 3 fotos de produtos enviadas/atribuídas em sequência permanecendo `approved: true` e renderizando 3 `.b-product-card` em `#produtos`.

## 67. Polimento Mobile (`<= 767px`) Estilo App & Contraste de `+ Combo` — Barbearia V3 (concluída em 2026-12-15)
Status: ✅ implementado na arquitetura compartilhada (`>= 768px` desktop intacto), aprovado nas `11/11` suítes de testes (`0` falhas), validado no Playwright em `390×844` nas 4 direções (`maxCardHeight: 94–96px`, `sealsHorizontal: true`, `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`), container `site-denny-agent` reconstruído (`docker compose up -d --build`, preservando volumes, banco SQLite, `sites/` e `auth_info/`) e `87/87` arquivos protegidos intactos (`Diffs: 0`).
- **Botão `+ Combo` (`.b-service-combo-btn` em `templates/barbearia-padrao/styles.css` & `script.js`):** fundo visível `rgba(0, 0, 0, 0.06)` nos temas claros e `rgba(255, 255, 255, 0.08)` nos temas escuros (`street-dark`, `industrial-craft`), borda explícita, texto contrastante e estado `.is-selected` / `[aria-pressed="true"]` em `var(--accent)` + `var(--accent-ink)`.
- **Cards compactos & Hero Mobile (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):** classe `is-generic-desc` oculta descrições genéricas em `<= 767px`, cards em 2 linhas compactas (`padding: 12px 14px`, pílula de preço à direita, botões `34px`), Hero com `max-height: 230px`, 3 selos de hospitalidade em grade horizontal de 3 colunas e `padding-block: 36px`.

## 68. Estúdio Visual em Duas Zonas + Exclusão de Mídias + Produtos Redondos & Paridade das 4 Direções (concluída em 2026-12-15)
Status: ✅ implementado na arquitetura compartilhada, aprovado nas `11/11` suítes de testes (`0` falhas, `119` IDs únicos preservados), validado no Playwright em `1440×900` e `390×844`, container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`) e `87/87` arquivos protegidos intactos (`Diffs: 0`).
- **Duas Zonas & Exclusão (`automation/dashboard/index.html`, `automation/src/server.mjs`, `automation/src/barbearia-intel.mjs`):**
  - Zona Superior (`[data-studio="active-media-zone"]` — *Em Uso no Site*) agrupa Hero & Logo, Galeria de Cortes (edição direta de título/tag `Degradê / Fade`, `Corte Clássico`, `Acabamento`, `Barba`, `Navalhado` + `Remover da Galeria`) e Produtos Ativos (Nome, Categoria, Descrição + `Remover Produto`).
  - Zona Inferior (*Acervo Disponível / Não Aprovadas*) com `POST /api/leads/:id/assets/delete` (`deleteIntelAssets()`), remoção individual (`🗑 Excluir`) e em lote (`🧹 Limpar Não Aprovadas` / `pruneUnapproved: true`), protegendo fotos ativas em uso.
- **Produtos Estilo Galeria (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - Carrossel horizontal `#b-products-grid` com contador `#b-products-counter` e setas `← →`; capas circulares (`148×148px`, `border-radius: 50%`, `object-fit: contain`), botão `Detalhes ▾` com painel expansível e `Reservar na Recepção ↗`.
- **Paridade das 4 Direções (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`):** todas as 4 direções renderizam a mesma arquitetura completa (Hero + 3 selos, Top 10 serviços + `vipPlan`, galeria em carrossel, equipe elástica, produtos redondos + `Detalhes`, `#experiencia`, `#avaliacoes`, `#agendamento`, `#localizacao` e banner final), preservando paletas distintas.
- **Testes (`automation/test/barbearia-v3-hybrid.test.mjs`):** teste 13 cobrindo exclusão individual/lote, paridade dos 4 temas, produtos circulares + `Detalhes` e persistência em `lead_site_content`.

## 69. Pacote Final de Produtividade no Estúdio Visual, Acabamento nos 4 Temas & Aceleração de Fechamento (concluída em 2026-12-15)
Status: ✅ implementado, validado no Playwright (`1440×900` e `390×844` nas 4 direções + Estúdio Visual com `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`), `barbearia-v3-hybrid.test.mjs` (`14/14`) e `10/11` suítes aprovadas (1 falha pré-existente em `visual-intel-curation.test.mjs` na fixture Don Murilo's), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e `87/87` arquivos protegidos intactos (`Diffs: 0` por SHA-256; `119/119` IDs únicos no dashboard).
- **Estúdio Visual & Backend (`automation/dashboard/index.html`, `automation/src/server.mjs`, `automation/src/barbearia-intel.mjs`, `automation/src/editorial-v3.mjs`):**
  - Barra fixa no topo da Aba 2 com `📁 Enviar Fotos do PC`, `📋 Colar Print (Ctrl+V)` (`navigator.clipboard.read()` + fallback) e seletor de destino padrão (`Perguntar ao colar`, `Galeria de Cortes`, `+ Novo Produto`, `Hero (Capa)`, `Logo`, `Barbeiro`, `Estrutura`).
  - Separação em 4 blocos numerados: **Bloco A** (Hero & Logo + foco `Topo`/`Centro`/`Base` persistindo `heroObjectPosition`), **Bloco B** (Galeria de Cortes com Drag-and-Drop, `←`/`→`, `✨ Melhorar Qualidade` e `✕ Remover da Galeria`), **Bloco C** (Produtos circulares com Drag-and-Drop, `📷 Trocar Foto`, `✨ Gerar Descrição` local por palavras-chave e `🗑 Remover Produto`), **Bloco D** (Acervo / Não Aprovadas com filtro `Todas`/`Fotos Enviadas`/`Instagram/Maps`, `✨ Melhorar Qualidade`, `🗑 Excluir` e `🧹 Limpar Não Aprovadas`).
  - Novos endpoints: `POST /api/leads/:id/products/remove` (remove do `lead_site_content`, desaprova no dossiê e registra em `hiddenAssets`/`rejectedAssets`) e `POST /api/leads/:id/assets/enhance` (Sharp upscale `<900px` -> `1000px`, `normalise()`, `sharpen({ sigma: 1.1 })` em `assets/enhanced/`).
- **Site Público nas 4 Direções (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - Micro-card de avaliação real do Google no Hero (`.b-hero-review-micro`), links diretos **`Abrir no Waze ↗`** e **`Chamar Uber ↗`** em `#localizacao`, aplicação de `--b-hero-object-position` e botão **`Ver Tabela Rápida`** abrindo `#b-price-table-modal` (`role="dialog"`, `aria-modal="true"`, fechamento por `ESC`, `✕` e clique fora).
- **Aceleração de Fechamento (`automation/dashboard/index.html`):**
  - Botão **`💬 Copiar Abordagem Personalizada`** no topo do Estúdio Visual citando dados reais da demo e filtro rápido **`🚀 Prontos para Disparar`** (`[data-filter="prontos_disparar"]`) na lista de leads.

## 70. Reestruturação de Avaliações no Hero + Central de Fechamento Conectada em `#agendamento` (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`), `barbearia-v3-hybrid.test.mjs` (`14/14`) e `editorial-appbarber-editor.test.mjs` (`4/4`) aprovados, container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e `87/87` arquivos protegidos intactos (`Diffs: 0` por SHA-256).
- **Avaliações concentradas no Hero (`automation/src/builders/barbearia.mjs`):** removida a seção redundante `#avaliacoes` e o link de navegação correspondente, mantendo no Hero o selo de nota e o micro-card `.b-hero-review-micro` com 1 comentário real 5★ do Google Maps (numeração sequencial ajustada para `01 · Serviços` .. `07 · Localização`).
- **Central de Fechamento em `#agendamento` (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/script.js`, `templates/barbearia-padrao/styles.css`):**
  - Removida a seleção duplicada de serviços (`.b-booking-chips`) de dentro de `#agendamento`.
  - Botões `Agendar` (em `#servicos`, com `data-service-price` e `data-service-duration`) e `Agendar Combo` (`#b-combo-wa-btn`) atualizam `#b-booking-selected-list` (com chips removíveis `×`), calculam o valor total em destaque tabular (`#b-booking-total-price`) e duração total (`#b-booking-total-duration`), fazem scroll suave até `#agendamento` e aplicam `.is-highlighted` em `#b-booking-summary-card` (respeitando `prefers-reduced-motion: reduce`).
  - Seletor opcional de profissional (`#b-booking-barber-select`) exibido apenas quando `team.length > 1`; botão principal dinâmico **`Agendar no AppBarber · R$ XX,XX ↗`** (`[data-appbarber-cta]`) com fallback automático para WhatsApp quando não há `appbarberUrl` e botão secundário **`Confirmar pelo WhatsApp ↗`** (`#b-main-wa-cta`).

## 71. Enquadramento Sem Tarjas Pretas, Limpeza dos Cards de Serviço & Contraste Escuro (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`), `barbearia-v3-hybrid.test.mjs` (`15/15`) e `10/11` suítes aprovadas (1 falha pré-existente em `visual-intel-curation.test.mjs` na fixture Don Murilo's), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **Enquadramento sem tarjas pretas (`templates/barbearia-padrao/styles.css`):**
  - `#galeria` (`.b-gallery-item img`) atualizado para `aspect-ratio: 4 / 5`, `max-height: 440px` (`380px` no mobile `<= 767px`), `object-fit: cover; object-position: center 20%;`.
  - `#equipe` (`.b-team-media`, `.b-team-media img`, `.b-team-solo .b-team-media`) atualizado para `aspect-ratio: 3 / 4`, `object-fit: cover; object-position: center 15%;`.
  - `#produtos` (`#b-products-grid .b-product-media`) mantido circular `148×148px` (`border-radius: 50%`) com `object-fit: contain; padding: 12px; background: #f3f4f6;`.
- **Limpeza dos cards de serviço, contraste & Tabela Rápida (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - `.b-selected-badge` (`Selecionado ✓`) oculto por padrão (`display: none;` + `hidden aria-hidden="true"`) e exibido (`display: inline-flex;`) apenas quando o card possui `.is-selected` (atualizado também para itens de `+ Combo` em `syncWhatsappState()`).
  - Removida a descrição genérica repetida `"Atendimento personalizado na unidade."` dos cards de serviço quando não há observação específica.
  - Contraste explícito em `street-dark` e `.b-section-dark` para `[data-live-status]`, `[data-open-price-table]` / `[data-price-table-open]` e `.b-service-combo-btn` (`rgba(255, 255, 255, 0.09)`, `1px solid rgba(255, 255, 255, 0.22)`, `#f4f4f5`), preservando contraste escuro nos cards claros de `industrial-craft`.
  - Coluna `Duração` de `#b-price-table-modal` preenchida com duração real (`durationMin` / fallback coerente em `min`) em vez de `—`, e mensagem do WhatsApp em `buildWhatsappMessage()` detalhando também serviço único com valor e duração.

## 72. Padrão Global de Hero Limpo + Avaliações do Google no Fim da Página (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`, Hero limpo e `#avaliacoes` entre `#agendamento` e `#localizacao`), `barbearia-v3-hybrid.test.mjs` (`16/16`), `editorial-appbarber-editor.test.mjs` (`4/4`), `art-direction.test.mjs` (`3/3`), `emil-v3-polish.test.mjs` (`3/3`), `smoke.test.mjs` (`35/35`) e `security.test.mjs` aprovados (`0` falhas), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **Hero limpo (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Removidos `brandEmblemCardHtml`, `ratingHtml`, `heroProofStripHtml`, `heroReviewMicroHtml` e `heroFooterHtml` de `<section class="b-hero">` nas 4 direções de arte, mantendo exclusivamente: eyebrow de localização (`Bairro · Cidade`), `H1`, subtítulo curto, 2 botões principais de ação e os 3 selos de hospitalidade (`Profissionais Especialistas`, `Produtos Profissionais`, `Hora Marcada`).
  - Reduzido o `padding-top` do Hero (`.b-hero-content`, `.b-hero-heritage`, `.b-hero-minimal`, `.b-hero-ind-main`) no desktop e mobile para alinhamento limpo próximo à barra fixa `.b-header`.
- **Avaliações do Google no fim da página (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`):**
  - Bloco `#avaliacoes` (`Avaliações`) posicionado exclusivamente após `#agendamento` e imediatamente antes de `#localizacao` em `rawOrderedSections` (com numeração sequencial automática e link condicional na navegação), exibindo nota verificável (`X.X ★ · N avaliações no Google`) e até 3 comentários reais do Google Maps, ocultando-se automaticamente quando não há avaliações reais cadastradas.

## 73. Padronização Cirúrgica Global: `#produtos` 1:1, `#equipe` Compacta, Textos Naturais & Conversão (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `brokenImgs: 0`, `overflowX: false`, `consoleErrors: 0`), `barbearia-v3-hybrid.test.mjs` (`17/17`), `editorial-appbarber-editor.test.mjs` (`4/4`), `art-direction.test.mjs` (`3/3`), `emil-v3-polish.test.mjs` (`3/3`), `smoke.test.mjs` (`35/35`) e `security.test.mjs` aprovados (`0` falhas), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **`#produtos` (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - Moldura quadrada `1:1` arredondada (`aspect-ratio: 1 / 1; max-height: 170px; border-radius: 14px; background: #f3f4f6; overflow: hidden;`) com `object-fit: cover; object-position: center;` e cards compactos (`235px`, `padding: 14px`, `gap: 8px`).
  - `resolveProductDisplayName()` infere títulos comerciais limpos a partir do arquivo/URL (`pasta-black` -> `Pasta Modeladora Black`, `oleo` -> `Óleo para Barba`, `pomada` -> `Pomada Finalizadora`, fallback `Item da Linha`) sem exibir hashes ou nomes técnicos.
  - Barras de rolagem ocultadas (`scrollbar-width: none` / `::-webkit-scrollbar { display: none; }`) em `#b-products-grid` e `.b-gallery-grid`; setas `[data-products-prev]`, `[data-products-next]` e `#b-products-counter` estilizadas com alto contraste; grid `2×2` automático no mobile (`<= 767px`).
- **Textos naturais & `#equipe` compacta (`barbearia.mjs`, `styles.css`):**
  - Removidos `"Registro real"`, `"Corte real"`, `"Time real"` e `"Itens reais"`; subtítulos naturais aplicados em `#galeria`, `#equipe` e `#produtos`.
  - Cards de `#equipe` no desktop limitados a `max-width: 280px` (centralizados com `justify-content: center; gap: 22px;`), retrato `3:4` (`max-height: 340px; object-fit: cover; object-position: center 15%;`) e botão `Agendar com [Nome] ↗`.
- **Conversão global (`barbearia.mjs`, `styles.css`, `script.js`):**
  - Filtros rápidos em `#servicos` (`Todos`, `Cortes`, `Barba`, `Combos`) via `normalizeServiceCategory()`, botão flutuante discreto `#b-wa-float` (reposicionado via `body.has-combo-bar` quando `#b-combo-bar` está ativo) e link do Instagram `.b-footer-ig` no rodapé.

## 74. Vitrine de Produtos com Popover Overlay + Estrutura & Diferenciais 2×2 (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `heightUnchanged: true`, `panel1Pos: "absolute"`, `exclusiveOpenOk: true`, `escClosedOk: true`, `xClosedOk: true`, `diffCount: 4`, `brokenImgs: 0`, `overflowX: false`, `consoleErrorsCount: 0`), `barbearia-v3-hybrid.test.mjs` (`18/18`), `editorial-appbarber-editor.test.mjs` (`4/4`), `art-direction.test.mjs` (`3/3`), `emil-v3-polish.test.mjs` (`3/3`), `smoke.test.mjs` (`35/35`) e `security.test.mjs` aprovados (`0` falhas), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **`#produtos` Popover Overlay & Alinhamento (`automation/src/builders/barbearia.mjs`, `templates/barbearia-padrao/styles.css`, `templates/barbearia-padrao/script.js`):**
  - `align-items: start;` em `#b-products-grid` (desktop e mobile), `position: relative;` em `.b-product-card` e `.b-product-title` com `min-height: 2.6em; line-height: 1.3; -webkit-line-clamp: 2;` mantendo os botões alinhados na mesma linha horizontal.
  - `trimAtWordBoundary()` impede cortes no meio de palavras nas descrições.
  - `.b-product-details-panel` abre sobreposto (`position: absolute; inset: 0; z-index: 10;`) com fundo sólido contrastante (`var(--surface-elevated, #FFFFFF)`), topo com título + botão `✕` (`[data-product-details-close]`), descrição completa e CTA `Reservar na Recepção ↗`; `script.js` garante abertura exclusiva (fecha outros cards abertos) e fechamento por `✕`, clique em `Detalhes` ou `Escape`.
- **`#experiencia` (`Estrutura`) como Vitrine do Espaço & Diferenciais (`barbearia.mjs`, `styles.css`):**
  - Removidos o card redundante `"N profissionais"` e a barra inferior repetindo o nome na foto; foto em moldura limpa `4:3` (`border-radius: 16px`) ou mosaico assimétrico `.b-exp-mosaic` quando há `>= 2` fotos aprovadas de estrutura.
  - Grade 2×2 `.b-exp-differentials` com ícones SVG line-art `18×18px` (`Ambiente Climatizado`, `Bancadas Completas`, `Wi-Fi & TV na Unidade`, `Hora Marcada`) e botão `Agendar Horário →` (`.b-exp-cta`).

## 75. Bloco Dedicado de Ambiente / Estrutura na Aba 2 do Estúdio Visual (concluída em 2026-12-15)
Status: ✅ implementado, validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `hasBlocoD: true`, `hasBlocoE: true`, `strCountText: "2 fotos ativas"` -> `"1 foto ativa"`, `brokenImgs: 0`, `overflowX: false`, `consoleErrorsCount: 0`), `barbearia-v3-hybrid.test.mjs` (`19/19`), `editorial-appbarber-editor.test.mjs` (`4/4`), `art-direction.test.mjs` (`3/3`), `emil-v3-polish.test.mjs` (`3/3`), `smoke.test.mjs` (`35/35`) e `security.test.mjs` aprovados (`0` falhas), `0` IDs duplicados no Dashboard, container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **Aba 2 do Estúdio Visual (`automation/dashboard/index.html`):**
  - Adicionado **Bloco D — Ambiente / Estrutura** (`[data-studio="block-d-structure"]`, `[data-studio="structure-grid"]`, `[data-studio="structure-count-label"]`) entre o Bloco C (Produtos) e o Acervo Disponível (renomeado para **Bloco E**, `[data-studio="block-e-dossier"]`).
  - Cards com posição (`#1 Principal`, `#2`, `#3`...), miniatura `4:3` (`object-fit: cover`), reordenação por Drag-and-Drop (`str:`) e setas `←` / `→`, input de legenda, `✨ Melhorar Qualidade` (`POST /api/leads/:id/assets/enhance`) e `✕ Remover da Estrutura`.
  - Botão explícito **`+ Ambiente`** adicionado em cada card do Acervo Não Aprovado (Bloco E).
- **Persistência & Builder (`automation/src/editorial-v3.mjs`, `automation/src/builders/barbearia.mjs`):**
  - `normalizeEditableContent()` passou a normalizar `structure` (`id`, `src`, `title`, `caption`, `order`, `hidden`).
  - `normalizeBarbeariaConfig()` deduplica `approvedExpCandidates` por `photo.id`, aplica a ordem e legendas de `ed.structure` e alimenta imediatamente a foto principal ou o mosaico `.b-exp-mosaic` em `#experiencia`.

## 76. Centralização dos Ícones & Alinhamento 2×2 em `.b-exp-differentials` (concluída em 2026-12-15)
Status: ✅ implementado nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`), validado no Playwright em `$env:TEMP` (`1440×900` e `390×844` com `maxCenterDeltaPx: 0`, `brokenImgs: 0`, `overflowX: false`, `consoleErrorsCount: 0`), `barbearia-v3-hybrid.test.mjs` (`19/19`), `editorial-appbarber-editor.test.mjs` (`4/4`), `art-direction.test.mjs` (`3/3`), `emil-v3-polish.test.mjs` (`3/3`), `smoke.test.mjs` (`35/35`) e `security.test.mjs` aprovados (`0` falhas), container `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e arquivos protegidos intactos (`0` divergências por SHA-256).
- **Correção (`templates/barbearia-padrao/styles.css`):**
  - Resolvida a colisão de especificidade em que `.b-exp-diff-item span { display: block; }` sobrescrevia `.b-exp-diff-icon` (`> div span` aplicado apenas ao subtítulo).
  - `.b-exp-diff-item .b-exp-diff-icon` padronizado com `display: flex; align-items: center; justify-content: center; width: 38px; height: 38px; min-width: 38px; flex-shrink: 0; border-radius: 10px; padding: 0;` e `.b-exp-diff-icon svg` com `display: block; width: 18px; height: 18px; margin: 0;`.
  - `.b-exp-differentials` com `align-items: stretch;` e `.b-exp-diff-item` com `gap: 12px; height: 100%; padding: 14px 16px;`.

## 77. Motor Global de SEO e Visibilidade (concluída em 2026-12-15)
Status: ✅ implementado na arquitetura compartilhada (`automation/src/seo/`), validado via `seo-engine.test.mjs`, `smoke.test.mjs` (`35/35`), `barbearia-v3-hybrid.test.mjs` (`19/19`), `security.test.mjs` e Playwright (`1440×900` e `390×844` com `consoleErrors: 0`, `pageErrors: 0`, `overflowX: false`), container Docker `site-denny-agent` reconstruído (`docker compose up -d --build` sem `-v`, `/health` saudável) e `87/87` arquivos protegidos intactos (`Diffs: 0` por SHA-256; `0` alterações em `sites/`, `.env` e `auth_info/` intocados).
- **Persistência & Travas (`automation/src/editorial-v3.mjs`):**
  - Adicionado `"seo"` em `LOCKABLE_FIELDS`, `normalizeSeoConfig()`, `resolveVerifiedIndexability()` e `invalidateCustomDomainVerificationIfChanged()`.
  - Revalidação dupla no backend e na geração HTML: `index, follow` só é liberado quando `indexMode === "index"` **e** `officialSiteConfirmed === true` **e** há evidência de publicação oficial (`officialPublishedAt` válido ou publicação oficial no lead); caso contrário força `noindex, nofollow`. Alterações em `customDomain` ou publicação oficial zeram automaticamente `customDomainVerified`.
- **Motor Global de SEO (`automation/src/seo/schema-mapper.mjs`, `seo-engine.mjs`, `static-seo-files.mjs`, `domain-verifier.mjs`):**
  - `buildSeoBundle()` unifica `<title>`, `<meta description>`, `<meta name="robots">`, `<meta name="site-denny-lead">`, `<meta name="google-site-verification">`, `<link rel="canonical">` (domínio próprio somente quando `https://` válido e `customDomainVerified === true`, caso contrário `.pages.dev`), Open Graph (`og:locale="pt_BR"`, `og:url`, `og:image` absoluto), Twitter Cards, JSON-LD `Schema.org` (`BarberShop`, `Restaurant`, `Electrician`/`Plumber`/`AutoRepair`/`LocalBusiness` sem dados inventados), score (`0–100`) e checklist NAP.
  - `static-seo-files.mjs`: `robots.txt` com `User-agent: *` + `Allow: /` (com `Sitemap:` apenas quando oficial e indexável) e `sitemap.xml` vazio em modo `noindex`.
  - `domain-verifier.mjs`: `verifyCustomDomainOwnership()` com timeout de `8s`, limite de `256 KB` via stream, validação estrita de cadeia de redirecionamento/hostname final e exigência simultânea de `<meta name="site-denny-lead">` + correspondência real de `<title>` e marca.
- **Acoplamento & Builders (`shared.mjs`, `barbearia.mjs`, `delivery.mjs`, `landing.mjs`, `demo-builder.mjs`, `server.mjs`):**
  - `renderSeoHeadTags()` e `writeCommonDemoInfraFiles()` gravam `robots.txt` e `sitemap.xml`; `stagePublicDemoFiles()` inclui ambos no staging da Cloudflare Pages; `DEMO_MIME_TYPES` serve `.xml` e `.txt` em `/demos/`.
  - `.demo-preview-bar` é ocultada automaticamente apenas quando o backend valida `index, follow` oficial.
- **Backend & Dashboard (`automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - Novas rotas `GET /api/seo/overview`, `GET/PUT /api/leads/:id/seo` e `POST /api/leads/:id/seo/verify-domain`.
  - Nova aba global `SEO & Visibilidade` (`[data-tab="seo"]` / `[data-tab-panel="seo"]`) e aba `5. SEO & Visibilidade` (`data-studio-tab="seo"`) no Estúdio Visual, preservando os `119/119` IDs únicos originais do Dashboard.

## 78. Correção Cirúrgica de CSS Mobile — Retratos da Equipe (concluída em 2026-12-15)
Status: ✅ implementado em `templates/barbearia-padrao/styles.css`, validado no Playwright nas 4 direções de arte (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`) em `360×800`, `390×844` e `1440×900` (`brokenImgs: 0`, `overflowX: false`, `0px` de faixa preta, `object-position: 50% 15%`, `aspect-ratio: 4/5`), aprovado nas suítes principais (`smoke`, `security`, `seo-engine`, `barbearia-v3-hybrid`, `emil-v3-polish`, `art-direction`), `87/87` arquivos protegidos intactos (`Diffs: 0`) e container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false`).
- **Causa raiz corrigida (`templates/barbearia-padrao/styles.css`):** `.b-team-media` usava `aspect-ratio: 3 / 4` com fundo `var(--surface-dark)`, enquanto `.b-team-media img` limitava `max-height: 340px`, criando faixa escura abaixo da foto no mobile (`360px–430px`).
- **Ajuste aplicado:** `.b-team-media` e `.b-team-solo .b-team-media` padronizados com `aspect-ratio: 4 / 5` (mantendo `max-height: 360px` apenas em `@media (min-width: 768px)`), `.b-team-media picture` com `width: 100%; height: 100%; display: block;` e `.b-team-media img` com `width: 100%; height: 100%; display: block; object-fit: cover; object-position: center 15%;`.

## 79. Diagnóstico e Correção da Geração de QR Code Baileys (concluída em 2026-12-15)
Status: ✅ implementado em `automation/src/whatsapp-provider.mjs`, `automation/src/server.mjs` e `automation/dashboard/index.html`, aprovado nas suítes principais (`smoke`, `security`, `seo-engine`, `barbearia-v3-hybrid`), `87/87` arquivos protegidos intactos (`Diffs: 0`) e container `site-denny-agent` reconstruído (`healthy`).
- **Correções (`automation/src/whatsapp-provider.mjs`):**
  - Timeout de `4s` em `fetchLatestBaileysVersion()` com fallback seguro (`[2, 3000, 1023223821]`) para impedir travamento antes de `makeWASocket()`.
  - Logs explícitos no ciclo do Baileys (`[baileys] connecting...`, `[baileys] qr ready`, `[baileys] connected (...)`, `[baileys] disconnected: ...`, `[baileys] connect error: ...`) e notificação de `_qrWaiters` também em erros/fechamento.
  - Confirmado que `allowRealSend=false` bloqueia exclusivamente `sendText()`, mantendo conexão, pareamento QR e `verifyWhatsAppAccount()` operacionais.
- **API & Modal (`automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - `GET /api/whatsapp/qr` passou a retornar `message` claro conforme o estado.
  - Handler `#btn-qr` no dashboard agora aplica `try/catch` + `AbortSignal.timeout(15000)` no `/api/whatsapp/connect`, exibe erros de autenticação/rede/timeout no modal e encerra o polling após `15s` caso não haja QR nem conexão aberta.

## 80. Fluxo de Envio Real WhatsApp, Modo Seguro & Reenvio Manual (concluída em 2026-12-15)
Status: ✅ implementado em `automation/src/db.mjs`, `automation/src/negotiator.mjs`, `automation/src/server.mjs` e `automation/dashboard/index.html`, validado via `whatsapp-safe-send.test.mjs` + suítes principais (`smoke` `35/35`, `security`, `seo-engine`, `barbearia-v3-hybrid` `19/19`), `87/87` arquivos protegidos intactos (`Diffs: 0`) e container `site-denny-agent` reconstruído (`healthy`, `allowRealSend: false` no boot).
- **Persistência & Diferenciação (`automation/src/db.mjs`, `automation/src/negotiator.mjs`):**
  - Coluna idempotente `messages.simulated` (`INTEGER NOT NULL DEFAULT 0`), `resetSimulatedOutreachForLead()` e retorno explícito `simulated: true/false` em `startLeadOutreach()` e `sendManualMessage()`.
  - Com `provider.mode === "baileys"` e `allowRealSend === true`, exige `health.state === "open"` antes de disparar `sendText()`, retornando **409 `whatsapp_not_connected`** sem gravar mensagem falsa no histórico.
- **Rotas & Painel (`automation/src/server.mjs`, `automation/dashboard/index.html`):**
  - `POST /api/config/safe-mode` alterna `allowRealSend` em memória na sessão ativa (mantendo `ALLOW_REAL_WHATSAPP_SEND=false` como padrão no boot); `POST /api/leads/:id/reset-outreach` limpa mensagens simuladas e retorna o lead para `site_pronto` preservando proposta e demo.
  - Dashboard exibe badge **`[SIMULADO • MODO SEGURO]`** nas mensagens simuladas, botão de alternância **`Modo Seguro (Simulação)` / `Modo Real (WhatsApp Ativo)`** com `confirm()`, bloqueio anti-duplo-clique (`"Enviando..."`) em `#btn-outreach` / `#manual-form` e botão **`Resetar Contato / Reenviar`**, preservando os `119` IDs HTML únicos.

## 81. Trava Anti-Saudação Automática do WhatsApp Business (concluída em 2026-12-15)
Status: ✅ implementado em `automation/src/negotiator.mjs` e `automation/dashboard/index.html`, aprovado em `whatsapp-safe-send.test.mjs` (`2/2`) e suítes principais (`smoke` `35/35`, `security`, `seo-engine`, `barbearia-v3-hybrid` `19/19`), `87/87` arquivos protegidos intactos (`Diffs: 0`) e container `site-denny-agent` reconstruído (`healthy`).
- **Cooldown pós-outreach (15s) (`handleIncomingMessage` em `negotiator.mjs`):** mensagens recebidas em menos de `15000ms` após `lead.last_outbound_at` no provider `baileys` são registradas no histórico sem acionar o Gemini e sem mudar o estágio para `em_negociacao` (`reason: "post_outreach_cooldown"`).
- **Filtro heurístico de auto-reply (`isWhatsAppBusinessAutoReply`):** detecta saudações/ausências automáticas (`agradece seu contato`, `atendemos por ordem de chegada`, `em breve responderemos`, `já vamos te atender`, `mensagem automática`, `horário de atendimento`, etc.) na primeira interação pós-outreach, grava com `author: "Auto-resposta WhatsApp Business"` e aguarda mensagem humana real antes de disparar o Gemini ou informar `R$ 297`.
- **Dashboard (`automation/dashboard/index.html`):** exibe o badge **`Auto-resposta WhatsApp Business`** nos balões correspondentes.

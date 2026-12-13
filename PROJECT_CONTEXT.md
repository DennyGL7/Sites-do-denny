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

# Documentação Completa — `site-denny`

Guia central de arquitetura, funcionalidades, módulos, APIs, regras de qualidade e histórico das melhorias implementadas na fábrica de sites locais **`site-denny`**.

---

## 1. Visão Geral & Arquitetura

O **`site-denny`** é uma plataforma local (Node.js ESM + SQLite + Playwright + Sharp + Docker) para **prospectar negócios locais, gerar sites responsivos personalizados, publicar no Cloudflare Pages, rastrear aberturas e fechar vendas pelo WhatsApp**.

```mermaid
flowchart LR
    A["Prospecção\n(Google Maps / Radar / IG)"] --> B["Dados & Cardápio\n(menu-sync · 11 plataformas)"]
    B --> C["Direção Visual\n(art-direction · 4 paletas food)"]
    C --> D["Geração HTML\n(food-layout-renderer / templates)"]
    D --> E["Cache Local de Fotos\n(asset-cache -> assets/menu/)"]
    E --> F["Deploy Cloudflare Pages\n(demo-<slug>.pages.dev)"]
    F --> G["QA Automático + Card WA\n(390×844 · AGENTS.md)"]
    G --> H["Kit de Venda & Tracking\n(/p/:slug · alerta WA · proposta)"]
    H --> I["Pós-Venda\n(Virar Site Oficial · index/follow)"]
```

### Nichos suportados
| Nicho | Chave interna | Fluxo principal |
| --- | --- | --- |
| **Culinária / Delivery** | `food` / `comida` | Cardápio digital, comanda interativa, app oficial (`orderUrl`) ou WhatsApp |
| **Barbearia** | `barber` / `barbearia` | Serviços, horários, equipe, AppBarber/WhatsApp |
| **Automotivo** | `auto` / `automotivo` | Serviços por porte, orçamento e agenda no WhatsApp |
| **Estética Feminina** | `beauty` / `estetica-feminina` | Procedimentos, protocolos e agendamento no WhatsApp |

### Estrutura principal de pastas
- `automation/dashboard/index.html` — Interface web do painel e do **Visual Studio**.
- `automation/src/` — Módulos do servidor, prospecção, sincronização, geração, QA e vendas.
- `automation/data/` — Banco SQLite persistente (`automation.db`), montado em volume Docker (`agent_data`).
- `sites/` — Sites gerados (`sites/demo-<slug>/index.html` + `assets/`), montado em volume live (`./sites:/app/sites`).
- `templates/` — Templates base dos nichos (`barber-b1..b3`, `food-f1..f3`, `auto-a1..a2`, `beauty-e1..e2`).
- `docs/` — Documentação e padrões de qualidade.
- `AGENTS.md` — Regras permanentes (especialmente o padrão do card de prévia do WhatsApp).

---

## 2. Módulos do Backend (`automation/src/`)

### Prospecção, Dados & Inteligência
| Módulo | Função |
| --- | --- |
| `prospector.mjs` | Busca e seleciona leads locais nos nichos e cidades configurados. |
| `maps-scraper.mjs` | Extrai dados reais do Google Maps (nome, endereço, telefone, horários, nota, avaliações) e resolve o caminho do Chromium. |
| `radar.mjs` | Monitoramento/execução de rodadas de prospecção (`npm run radar`). |
| `opportunity-score.mjs` | Calcula prioridade/score de oportunidade da lead. |
| `barbearia-intel.mjs` | Coleta e revisão de perfil/fotos reais do Instagram com foco em privacidade. |
| `instagram-logo.mjs` | Descoberta e validação de logo oficial a partir do perfil do Instagram. |
| `appbarber.mjs` | Integração/leitura de dados públicos de barbearias no AppBarber. |
| `ai-importer.mjs` | Importação assistida de informações estruturadas. |

### Cardápio Digital & Assets
| Módulo | Função |
| --- | --- |
| **`menu-sync.mjs`** *(atualizado)* | Sincroniza categorias, itens, descrições, preços, fotos e dados da loja de **11 plataformas**: **Goomer**, **InstaDelivery**, **Brendi**, **Yooga** *(API pública v2)*, **Anota AI**, **Cardápio Web**, **OlaClick**, **Saipos**, **Menudino**, **Neemo** e **iFood**. |
| **`asset-cache.mjs`** *(novo)* | Baixa imagens remotas do cardápio/logo/hero para `sites/<slug>/assets/menu/<hash>.<ext>` e reescreve o HTML para carregar local (mais rápido no 4G e zero risco de link expirar). |
| `brand-assets.mjs` | Organização de logos, favicons e ícones de marca. |
| `logo-palette.mjs` | Extração automática de paleta a partir da logo do cliente. |
| `photo-enhancer.mjs` | Melhoria de nitidez/normalização de fotos via Sharp (`webp` + `jpg`). |

### Design, Renderização & Build
| Módulo | Função |
| --- | --- |
| **`art-direction.mjs`** *(atualizado)* | Motor de direção de arte para **barbearias** (`heritage`, `street-dark`, `grooming-minimal`, `industrial-craft`) e **comida** (`FOOD_ART_DIRECTIONS`: `obsidian-amber`, `coastal-sand`, `forno-terracota`, `sumi-laca` + `selectFoodArtDirection` + `injectFoodThemeLayer`). |
| **`food-layout-renderer.mjs`** *(novo)* | Renderizador HTML responsivo (mobile `390×844` + desktop `1440×900`) das **4 arquiteturas reais de comida**. Inclui abas de categoria, busca, comanda/sacola, checkout dinâmico (`orderUrl` vs. WhatsApp), JSON-LD completo e preservação de fotos/itens originais. |
| `template-registry.mjs` | Registro central dos 10 modelos base (`barber-b1..b3`, `food-f1..f3`, `auto-a1..a2`, `beauty-e1..e2`) e normalização de nichos. |
| `editorial-v3.mjs` | Normalização e validação do conteúdo editável no Visual Studio (`identity`, `appearance`, `lockedFields`, `services`, etc.). |
| **`demo-builder.mjs`** *(atualizado)* | Constrói os sites em `sites/demo-<slug>/` (chamando `renderFoodLayoutHtml` para `food`) e publica no **Cloudflare Pages** (`publishDemoToCloudflarePages`). |
| **`one-click-builder.mjs`** *(novo)* | Orquestrador do pipeline **1-clique** (`sync_menu → art_direction → build_demo → cache_assets → publish_cloudflare → qa_check → whatsapp_card`) com trava de concorrência (`inFlightBuilds` → `409 Conflict`). |

### Vendas, Rastreamento & Pós-Venda
| Módulo | Função |
| --- | --- |
| **`whatsapp-card.mjs`** | Gera o card de prévia do WhatsApp (`1080×...` PNG) com screenshot mobile real (`390×844`), cor primária real do cliente e copy por nicho seguindo `AGENTS.md`. |
| **`before-after-card.mjs`** *(novo)* | Gera PNG lado a lado (`390×844`) comparando o **ANTES** (`order_url` atual do cliente) com o **DEPOIS** (site novo). |
| **`sales-kit.mjs`** *(novo)* | Cria tabela `preview_views`, registra aberturas do link `/p/:slug` e gera 3 mensagens prontas em PT-BR (*Abordagem inicial*, *Follow-up D+2*, *Follow-up D+5*). |
| **`post-sale.mjs`** *(novo)* | **Virar Site Oficial** (`noindex` → `index, follow`, `robots.txt` liberado, JSON-LD com domínio final, estágio `fechado`), **Proposta 1 página** (`GET /proposta/:slug`) e **KPIs de vendas** (`GET /api/dashboard/sales-summary`). |
| `sales-engine.mjs` | Lógica de apoio ao funil comercial. |
| `sales-playbooks.mjs` | Playbooks comerciais e respostas por objeção. |
| `negotiator.mjs` | Atendimento automatizado, propostas e handoff comercial. |
| `conversation-manager.mjs` | Histórico e contexto das conversas com leads. |
| `whatsapp-provider.mjs` | Camada de envio/recebimento de WhatsApp (Baileys). |

### Infraestrutura & Servidor
| Módulo | Função |
| --- | --- |
| `server.mjs` | Servidor HTTP principal (`:8790`), endpoints REST, preview do Visual Studio, redirect rastreado `/p/:slug`, proposta `/proposta/:slug` e autenticação Bearer do dashboard. |
| `db.mjs` | Operações SQLite (`leads`, `messages`, `audit_logs`, `lead_site_content`, etc.). |
| `pipeline.js` | Worker em background (`PIPELINE_INTERVAL_MS`, padrão `30000ms`). |
| `niche-catalog.mjs` | Taxonomia de nichos e copys oficiais do card de prévia do WhatsApp (`getWhatsappCardCopy`). |
| `env.mjs` | Carregamento de variáveis de ambiente. |

---

## 3. Principais Rotas & APIs

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/` | Dashboard web + Visual Studio |
| `GET` | `/demos/:folder/` | Serve o site local da pasta `sites/:folder/` (`Cache-Control: no-store`) |
| `GET` | `/p/:slug` | **Link rastreável:** registra abertura em `preview_views`, envia alerta opcional no WhatsApp (`HANDOFF_WHATSAPP`, cooldown 10 min) e redireciona `302` pro site público |
| `GET` | `/proposta/:slug` | Página HTML limpa de proposta comercial (1 página, sem jargão) |
| `POST` | `/api/leads/:id/one-click-build` | Executa o pipeline completo **1-clique** (`409` se já estiver rodando pro mesmo lead) |
| `POST` | `/api/leads/:id/sync-menu` | Sincroniza cardápio digital de uma das 11 plataformas suportadas |
| `POST` | `/api/leads/:id/art-direction` | Trava/altera a direção visual (aceita chaves de barbearia e as 4 de comida) |
| `GET` | `/api/leads/:id/whatsapp-card` | Gera/retorna o card PNG de prévia do WhatsApp |
| `GET` | `/api/leads/:id/before-after-card` | Gera/retorna o comparador PNG **Antes vs. Depois** (`?refresh=1` força nova captura) |
| `GET` | `/api/leads/:id/sales-kit` | Retorna link rastreável, stats de abertura, 3 mensagens prontas e URL do card |
| `GET` | `/api/leads/:id/preview-stats` | Retorna `{ totalViews, lastOpenedAt, recent }` |
| `POST` | `/api/leads/:id/promote-official` | Promove o site para oficial (`index, follow`, `robots.txt Allow: /`, JSON-LD `url`) |
| `GET` | `/api/dashboard/sales-summary` | KPIs reais de vendas (`totalLeads`, `ready`, `published`, `leadsOpened`, `totalViews`, `closed`, `closedValueBrl`) |

---

## 4. Recursos no Dashboard & Visual Studio

- **`⚡ Criar & Publicar Tudo`** *(painel da lead + rodapé do Visual Studio)*: roda em 1 clique direto (sem modal), desabilita o botão durante execução com timer ao vivo, mostra checklist das etapas, `QA Score 0–100%`, link `.pages.dev`, miniatura do card e faz **cache-busting `?v=`** automático nos iframes de preview.
- **`🎯 Kit de Venda`** *(painel da lead + rodapé do Visual Studio)*: modal único reunindo:
  - Contador real de aberturas (*"👀 Link aberto X×"*);
  - Link rastreável `/p/:slug` com botão **Copiar link**;
  - 3 mensagens prontas em PT-BR (*Inicial*, *D+2*, *D+5*) com copiar em 1 clique;
  - Card de prévia do WhatsApp + botão **Baixar PNG**;
  - Botão **`Gerar Antes/Depois`** (captura mobile real do link atual vs. novo site);
  - Link **`📄 Abrir Proposta`** (`/proposta/:slug`);
  - Botão **`🚀 Virar Site Oficial`** (com campo opcional de domínio próprio).
- **Troca real de modelo base (`food`):**
  - `Chapa & Comanda` (`food-f1`) → `obsidian-amber` (ou `coastal-sand` se o nome/subnicho indicar praia/café/doceria)
  - `Forno Nobile` (`food-f2`) → `forno-terracota`
  - `TORA Sushi` (`food-f3`) → `sumi-laca`
- **Controles sincronizados no Preview e no Salvar:** `brandAccent`, `radius`, `fontPair`, `brandName`, `heroTitle`, `heroSubtitle`, `primaryCtaText` e `secondaryCtaText`.

---

## 5. As 4 Paletas Oficiais de Culinária (`FOOD_ART_DIRECTIONS`)

| Chave | Subnicho | Paleta base | Tipografia |
| --- | --- | --- | --- |
| **`obsidian-amber`** | Hamburgueria / Smash / Bar | `#0B0A08` · `#14120F` · `#F7F1E3` · `#F59E0B` | `Barlow Condensed` + `Plus Jakarta Sans` |
| **`coastal-sand`** | Hamburgueria Leve / Praia / Café / Doceria | `#F6EFE2` · `#FFFBF4` · `#0E2A32` · `#E4572E` · `#1D7874` | `Barlow Condensed` + `Plus Jakarta Sans` |
| **`forno-terracota`** | Pizzaria Artesanal / Trattoria | `#FAF4E9` · `#FFFDF8` · `#1D1613` · `#B83B24` · `#24543B` | `Playfair Display` + `Plus Jakarta Sans` |
| **`sumi-laca`** | Japonês / Sushi / Temakeria / Omakase | `#0E0F12` · `#15171B` · `#F4F0E8` · `#C9382B` · `#E2B89B` | `Cormorant Garamond` + `Plus Jakarta Sans` |

### Regras permanentes de culinária & cardápio
1. **Preservação ao atualizar leads:** nunca trocar ou apagar fotos originais (`logoUrl`, `heroImageUrl`, `service.imageUrl`) nem itens/preços já puxados do cardápio.
2. **Trava de subnicho:** pizzaria e sushi **nunca** exibem headline ou copy de hambúrguer.
3. **Regra da comanda (`orderUrl`):**
   - **Com `orderUrl` externo:** exibir **somente** `Copiar comanda e abrir cardápio oficial →` (copia resumo e abre o app oficial em nova aba; sem botão de WhatsApp).
   - **Sem `orderUrl` externo:** exibir `Enviar pedido no WhatsApp →`.
4. **Card de prévia do WhatsApp (`AGENTS.md`):** screenshot mobile real `390×844`, sem botão falso desenhado no PNG, cor primária real do cliente e copy por nicho vinda de `niche-catalog.mjs`.

---

## 6. Resumo das Melhorias Implementadas

1. **Skill personalizada `culinaria-cro-cardapio`:** criada em `C:\Users\Denny - PC\.gemini\config\skills\culinaria-cro-cardapio\SKILL.md`, atuando junto com `fabrica-sites-locais`.
2. **4 arquiteturas HTML reais de comida (`food-layout-renderer.mjs`):** substituindo o template antigo único por layouts responsivos distintos (`obsidian-amber`, `coastal-sand`, `forno-terracota`, `sumi-laca`) no gerador, no **preview ao vivo do Visual Studio**, no **Exportar HTML** e no **Salvar & Regenerar**.
3. **Sincronia total no Visual Studio (`server.mjs` + `demo-builder.mjs`):** corrigido o bug em que o preview usava o renderer antigo; ligados troca de modelo base, cor, raio, fonte e campos de identidade.
4. **Leads republicados no Cloudflare Pages (fotos/cardápio intactos):**
   - `https://demo-burger-land.pages.dev` (`obsidian-amber`)
   - `https://demo-praia-burger.pages.dev` (`coastal-sand`)
   - `https://demo-1924-burger-hamburgueria-delivery-indaiatuba.pages.dev` (`obsidian-amber`)
5. **Suporte à Yooga (API pública v2) + mais 4 plataformas:** `menu-sync.mjs` agora reconhece **11 plataformas** (`Goomer`, `InstaDelivery`, `Brendi`, `Yooga`, `Anota AI`, `Cardápio Web`, `OlaClick`, `Saipos`, `Menudino`, `Neemo`, `iFood`).
6. **Fase 1 — Pipeline 1-Clique (`one-click-builder.mjs`):** botão `⚡ Criar & Publicar Tudo`, trava `409`, agnóstico de nicho, QA `0–100%`, card WhatsApp e cache-busting `?v=`.
7. **Fase 2 — Vendas & Tracking (`sales-kit.mjs`):** link rastreável `/p/:slug`, tabela `preview_views`, alerta em tempo real no `HANDOFF_WHATSAPP` (cooldown 10 min) e modal `🎯 Kit de Venda`.
8. **Fase 3 — Cache Local de Fotos (`asset-cache.mjs`):** download automático de fotos remotas para `sites/<slug>/assets/menu/` antes do deploy no Cloudflare Pages.
9. **Comparador Antes vs. Depois (`before-after-card.mjs`):** geração automática de PNG lado a lado (`390×844`) dentro do `Kit de Venda`.
10. **Pós-Venda, Proposta & KPIs (`post-sale.mjs`):** `GET /proposta/:slug`, `POST /api/leads/:id/promote-official` e `GET /api/dashboard/sales-summary`.

---

## 7. Operação Diária & Docker

### Subir / atualizar o container
Sempre que houver alteração em `automation/` (pois `automation/src` e `automation/dashboard` não são volumes montados):
```powershell
docker compose up -d --build agent
```
*(Alterações apenas dentro de `sites/` já aparecem imediatamente no container por causa do volume `./sites:/app/sites`.)*

### Verificar saúde
```powershell
docker compose ps
```
Painel local: `http://127.0.0.1:8790/` (use **Ctrl + F5** após rebuild).

### Variáveis de ambiente principais (`.env`)
- `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` — publicação automática no Cloudflare Pages.
- `HANDOFF_WHATSAPP` — número que recebe handoffs e alertas em tempo real de abertura de prévia (`/p/:slug`).
- `DASHBOARD_AUTH_TOKEN` — proteção Bearer das rotas administrativas da API.
- `GEMINI_API_KEY` / `GEMINI_MODEL` — automações de texto/negociação.
- `ALLOW_REAL_WHATSAPP_SEND` — trava de segurança para envio real via Baileys.

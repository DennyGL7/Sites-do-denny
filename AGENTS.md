# Regras Globais do Projeto `site-denny`

## Card de Prévia do WhatsApp (`card-whatsapp-*.png`)

Estas regras valem globalmente para **todos os nichos** (`barbearia`, `comida`, `automotivo` e `estetica-feminina`) em qualquer geração nova ou regeneração futura.

1. **Fonte única de verdade:**
   - Geração: `automation/src/whatsapp-card.mjs` (`generateWhatsAppCardPng`).
   - Copys por nicho: `automation/src/niche-catalog.mjs` (`whatsappCard` e `getWhatsappCardCopy`).
   - Endpoints do servidor: `GET /api/leads/:id/whatsapp-card` e `GET /api/leads/:id/preview-card`.

2. **Conteúdo dentro do mockup de celular:**
   - Sempre exibir um **screenshot REAL** da página inicial do site gerado em viewport mobile (`390×844`, pegando o hero + início dos serviços/cardápio).
   - Se o screenshot ainda não existir (`assets/mobile-preview.png`), disparar a captura via Playwright no site local/Cloudflare antes de renderizar o card.
   - **PROIBIDO** usar logo chapado/amarelo ou iniciais genéricas dentro do celular.

3. **Textos e hierarquia (sem jargão técnico):**
   - **Eyebrow (topo):** `"PRÉVIA DO SEU NOVO SITE"` (ou `"PRÉVIA DO SEU NOVO CARDÁPIO"` para o nicho `comida`).
   - **Título principal:** apenas o nome do estabelecimento (**não** repetir o nome dentro ou abaixo do celular).
   - **Subtítulo dinâmico por nicho:**
     - `comida`: `"Pedidos direto no WhatsApp · Sem taxas de app"`
     - `barbearia`: `"Agendamento rápido · Direto no WhatsApp"`
     - `automotivo`: `"Orçamento e agenda · Direto no WhatsApp"`
     - `estetica-feminina`: `"Agendamento fácil · Direto no WhatsApp"`
   - **Rodapé:** `"Site pronto · Acesse o link abaixo para testar"` (**remover/proibir** `"Sem mensalidade obrigatória"`).

4. **Visual e botão:**
   - **PROIBIDO** qualquer botão falso desenhado no PNG (ex.: `"Abrir prévia agora"`).
   - Fundo escuro editorial com glow radial sutil usando a **cor primária real do cliente** (ex.: `brand_accent` / tokens CSS do site), nunca amarelo genérico fixo.

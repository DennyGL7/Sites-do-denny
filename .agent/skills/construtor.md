# Skill: Agente Construtor (`construtor.md`)

## Objetivo
Detectar leads com estágio `qualificado`, gerar automaticamente a página demonstrativa responsiva conforme o nicho (`templates/barbearia-padrao/` para `barbearia`, `templates/delivery-padrao/` para `delivery` com cardápio interativo e checkout WhatsApp) e atualizar o lead para `site_pronto`.

## Regras Obrigatórias
1. **Bloqueio de não qualificados:** nunca gerar demonstração para leads sem qualificação, em `opt_out` ou fora dos nichos suportados (`barbearia` / `delivery`).
2. **Identificação clara:** toda demonstração gerada deve exibir de forma visível no topo e no rodapé o aviso de prévia ilustrativa personalizável / demonstração não oficial.
3. **Dados reais e segurança:**
   - Usar apenas nome, endereço, mapa, avaliação e WhatsApp/JID verificados.
   - Aplicar CSP estrita (`_headers`), `.assetsignore` (ocultando `dossie.md` e `demo-config.json`) e `cloudflare.config.ts` com `workersDev: true`.
   - Preservar intactos sites piloto já construídos manualmente (ex.: `sites/barbearia-matheus-correia`).
4. **Card de prévia do WhatsApp (`card-whatsapp-*.png`):** sempre gerar via `automation/src/whatsapp-card.mjs` (`generateWhatsAppCardPng`) usando screenshot mobile REAL (`390×844`) da página inicial, cor primária real do cliente, copys de `automation/src/niche-catalog.mjs`, sem botão falso e seguindo `AGENTS.md`.

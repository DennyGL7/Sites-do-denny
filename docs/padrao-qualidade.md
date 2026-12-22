# Padrão de Qualidade — Fábrica de Sites Locais (`site-denny`)

Checklist obrigatório aplicado antes da entrega de cada site demonstrativo:

1. **Fidelidade à Identidade da Marca**
   - Extrair cores oficiais diretamente da logo, fachada, cardápio ou redes públicas do negócio.
   - Variar tipografia, layout e ritmo visual entre estabelecimentos vizinhos para que nenhum site pareça cópia genérica.
   - Usar exclusivamente dados reais verificados (endereço, horários, serviços, preços, equipe, avaliações e contatos).

2. **Experiência Mobile-First Real**
   - Pensado primeiro para abertura no celular a partir da bio do Instagram ou link do WhatsApp (`390×844`), mantendo excelente leitura no desktop (`1440×900`).
   - Barra de ação rápida acessível no polegar (Mobile Sticky Bar) sem cobrir textos ou botões importantes.

3. **Conversão Direta em 1 Toque (WhatsApp + Plataforma Existente)**
   - Links `https://wa.me/55...` com mensagem pré-preenchida e legível, especificando serviço/produto/plano escolhido.
   - Preservar link para plataforma já adotada pelo dono (ex.: AppBarber, Trinks, Anota AI) como opção complementar, nunca escondendo o botão principal de contato.

4. **Status ao Vivo & Localização Real**
   - Indicador automático de aberto/fechado calculado no fuso `America/Recife` (`UTC-3`) com base nos horários reais de cada dia da semana.
   - Endereço completo, destaque do dia atual na tabela de horários, mapa interativo embutido e botão direto para rota no Google Maps.

5. **SEO Local & Dados Estruturados**
   - `<title>`, `<meta name="description">`, Open Graph e `<script type="application/ld+json">` (`LocalBusiness` / subtipo específico) com cidade, bairro, endereço, telefone e horários reais.

6. **Assets Locais & Verificação Visual Obrigatória**
   - Todas as imagens salvas localmente em `assets/` (nunca depender de links temporários que expiram).
   - Verificação em navegador real nas resoluções Desktop (`1440×900`) e Mobile (`390×844`):
     - Zero erros no console.
     - Zero imagens quebradas (`naturalWidth > 0`).
     - Zero overflow horizontal, cortes de texto ou baixo contraste.
     - Todos os fluxos interativos (filtros, seleção de serviços, modal/drawer de agendamento e links `wa.me`) testados antes da entrega.

7. **Card de Prévia do WhatsApp (`card-whatsapp-*.png`) — Padrão Global**
   - Módulo central único: `automation/src/whatsapp-card.mjs` (copys por nicho em `automation/src/niche-catalog.mjs`).
   - **Conteúdo do celular:** screenshot mobile REAL da página inicial (`390×844`, hero + início dos serviços/cardápio), capturado automaticamente via Playwright se ainda não existir. Proibido usar logo chapado/amarelo como substituto.
   - **Hierarquia de textos (sem jargão técnico):**
     - Topo (eyebrow): `PRÉVIA DO SEU NOVO SITE` (ou `PRÉVIA DO SEU NOVO CARDÁPIO` para o nicho `comida`).
     - Título principal: apenas o nome do estabelecimento (**não** repetir o nome dentro ou abaixo do celular).
     - Subtítulo dinâmico por nicho:
       - `comida`: `Pedidos direto no WhatsApp · Sem taxas de app`
       - `barbearia`: `Agendamento rápido · Direto no WhatsApp`
       - `automotivo`: `Orçamento e agenda · Direto no WhatsApp`
       - `estetica-feminina`: `Agendamento fácil · Direto no WhatsApp`
     - Rodapé: `Site pronto · Acesse o link abaixo para testar` (proibido usar `Sem mensalidade obrigatória`).
   - **Visual e botão:**
     - **Zero botão falso** (ex.: proibido `Abrir prévia agora` no PNG).
     - Fundo escuro (`#09090B`) com glow sutil usando a **cor primária real do cliente** (extraída de `brand_accent` / tokens CSS do site), nunca amarelo genérico fixo.

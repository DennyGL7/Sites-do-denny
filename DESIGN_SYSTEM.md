# DESIGN_SYSTEM.md — templates do site-denny

Guia enxuto para os próximos templates modulares (barbearia, delivery, landing).

## Direção
- **Dark / editorial limpo**: fundo quase preto (`#0b0b0c`), texto off-white (`#f2efe9`), superfícies em 1–2 tons acima do fundo. Muito respiro, tipografia manda.
- **1 cor de destaque**, extraída da logo/fachada do cliente (`--accent`). Usada só em CTA, links ativos e 1 detalhe por seção. Sem segunda cor de apoio, sem gradientes.
- **Mobile-first** (390×844 primeiro, depois 1440×900). Barra fixa com WhatsApp no polegar, sem cobrir conteúdo. Alvos de toque ≥ 44px.

## Tipografia
- Display serifada ou condensada de personalidade + sans neutra para texto. Máx. 2 famílias, `font-display: swap`.
- Títulos curtos (≤ 6 palavras), texto corrido ≤ 65 caracteres por linha. Números com `tabular-nums`.

## Layout
- Grid de 4/8px, margens laterais iguais, 1 ideia por seção, 5–6 seções no máximo: hero, serviços/cardápio, galeria, prova social (avaliação real), local+horários, CTA.
- Hero: foto real do cliente (ou stand-in honesto), nome, cidade/SP, 1 CTA WhatsApp.

## Proibido (sinais de "feito por IA")
- Gradientes roxo/azul, glow, glassmorphism decorativo, blobs, emojis como ícone, badges "Novo ✨", rótulos em caixa-alta com tracking largo, cards idênticos em 3 colunas sem hierarquia, textos genéricos ("soluções inovadoras"), dados inventados.

## Movimento
- Só o que ajuda: entrada do hero e feedback de toque (≤ 200ms, `ease-out`, `transform`/`opacity`). Respeitar `prefers-reduced-motion`.

## Conteúdo, SEO e dados
- Apenas dados reais verificados (nome, endereço, horários, preços, avaliação).
- `title`, `meta description`, JSON-LD e `alt` vêm do motor `automation/src/seo/` — nunca escrever à mão no template. `alt` via `buildSemanticImageAlt`.
- Demo = `noindex, nofollow` + aviso visível de prévia; cliente fechado = index liberado automaticamente.
- Imagens: WebP/AVIF, `width`/`height` definidos, `loading="lazy"` fora do hero, hero com `fetchpriority="high"`.
- CSS por tokens (`--bg`, `--fg`, `--accent`, `--radius`, `--space-*`); zero seletor específico de cliente.

## Estrutura dos templates
`templates/<nicho>-padrao/{styles.css,script.js}` + builder em `automation/src/builders/<nicho>.mjs`. `templates/barbearia-padrao/` está vazio, aguardando o novo template.

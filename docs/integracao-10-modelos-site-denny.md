# Integração Oficial dos 10 Modelos — `site-denny`

Coleção fechada e aprovada com **4 nichos × 10 arquiteturas independentes** (estruturas de HTML, ritmo visual e interações realmente distintas entre si, pensadas para Desktop e Mobile).

---

## 1. Catálogo Oficial de Templates (IDs para o Dashboard)

| Nicho | Template ID | Arquivo Aprovado | Assinatura Visual | Motor Interativo |
| :--- | :--- | :--- | :--- | :--- |
| **Barbearia** | `barber-b1` | `barbearia-exclusiva-b1.html` | Preto profundo + ouro fosco, hero full-bleed | Console de 4 colunas inline + Trava de horário / AppBarber |
| **Barbearia** | `barber-b2` | `barbearia-b2-ambertrim.html` | Café expresso + âmbar, pôster script + selo `-15%` | *The Menu* clássico + Gaveta lateral deslizante |
| **Barbearia** | `barber-b3` | `barbearia-b3-golden-blend.html` | Luxo clássico P&B + moldura dourada | 3 cards assinatura P&B + Modal central Concierge |
| **Alimentação** | `food-f1` | `delivery-f1-brasa-dark.html` | Papel kraft + tinta carvão + vermelho (pegada real SP) | Cardápio em lista + Comanda pinada ao vivo → WhatsApp |
| **Alimentação** | `food-f2` | `delivery-f2-forno-pizzaria.html` | Alto contraste por faixas (forno, vinho bordô e creme) | Montador Meia-a-Meia com diagrama SVG + Sacola → WhatsApp |
| **Alimentação** | `food-f3` | `delivery-f3-tora-sushi.html` | Papel arroz claro + nanquim + vermelhão oriental | Stories/ícones + Controle `- 1 +` no card + Hashi/Molhos |
| **Automotivo** | `auto-a1` | `auto-a1-detail-studio.html` | Estúdio escuro + amarelo detailing | Grade 2×3 + 3 Pacotes recalculados por porte (Hatch/Sedan/SUV/Picape) |
| **Automotivo** | `auto-a2` | `auto-a2-showcase-pro.html` | Preto metálico + branco limpo + vermelho racing | Barra de simulação sobreposta + Vitrine PPF/Vitrificação/Envelopamento |
| **Estética Fem.** | `beauty-e1` | `beauty-e1-atelier-editorial.html` | Espresso aveludado + champagne + porcelana | Hero revista + Concierge Bar + Corpo clínico (CRBM) + Gaveta |
| **Estética Fem.** | `beauty-e2` | `beauty-e2-clinica-minimal.html` | Branco pérola luminoso + rosé-bronze + blush | Stories circulares com fotos + Multi-seleção + Bento + Gaveta |

---

## 2. Contrato de Dados do Lead (Troca de Modelo sem Retrabalho)

Para que você possa trocar um lead entre `barber-b1`, `barber-b2` e `barber-b3` (ou entre `food-f1`, `food-f2` e `food-f3`) em **1 clique no dashboard**, todos os templates do mesmo nicho devem consumir o mesmo JSON base:

```json
{
  "slug": "barbearia-valente-indaiatuba",
  "niche": "barber",
  "templateId": "barber-b1",
  "business": {
    "name": "Barbearia Valente",
    "city": "Indaiatuba",
    "state": "SP",
    "neighborhood": "Cidade Nova",
    "address": "Av. Presidente Kennedy, 842",
    "cep": "13334-170",
    "whatsapp": "5519998124420",
    "instagram": "@barbeariavalente",
    "googleRating": 4.9,
    "mapsUrl": "https://www.google.com/maps/search/?api=1&query=..."
  },
  "booking": {
    "mode": "micro",
    "appBarberUrl": "",
    "slotIntervalMin": 60,
    "professionals": [
      { "id": "lucas", "name": "Lucas Ferreira", "role": "Barbeiro", "rating": 4.9, "photo": "" }
    ]
  },
  "hours": [
    { "day": 1, "label": "Segunda-feira", "open": 9, "close": 20, "text": "09h – 20h" }
  ],
  "catalog": [
    {
      "id": "corte",
      "category": "cortes",
      "name": "Corte de Cabelo",
      "price": 65,
      "duration": 40,
      "badge": "Mais pedido",
      "description": "Tesoura, degradê ou social com lavagem e finalização.",
      "image": ""
    }
  ],
  "delivery": {
    "fee": 8.0,
    "eta": "35–45 min",
    "couponCode": "DIRETO10",
    "couponPercent": 10
  }
}
```

---

## 3. Micro-Agenda Anti-Sobreposição (Modo Demo vs. Produção)

Nos templates de **Barbearia (`b1/b2/b3`)**, **Estética Automotiva (`a1/a2`)** e **Estética Feminina (`e1/e2`)**, a trava de horários funciona em 2 camadas:

1. **Modo Demo (venda no WhatsApp):** usa `localStorage` no navegador para travar o horário clicado e inclui o botão discreto *"Resetar teste"*. Assim o dono da barbearia/clínica testa o fluxo na hora e vê o horário ficar **Ocupado** instantaneamente.
2. **Modo Produção (cliente fechou o site e NÃO usa AppBarber):** basta plugar a flag `booking.apiBaseUrl` apontando para 2 endpoints leves (Cloudflare Worker + D1 ou API do próprio `site-denny`):
   * `GET /api/slots?slug={slug}&pro={proId}&date={YYYY-MM-DD}` → retorna `{ locked: ["10:00", "15:00"] }`.
   * `POST /api/book` → recebe `{ slug, proId, date, slot, customerName, serviceSummary }`, grava com chave única `(slug, proId, date, slot)` (garantindo que 2 clientes nunca reservem o mesmo horário) e devolve `{ ok: true, cancelToken }`.
   * **Se o cliente usar AppBarber:** `booking.mode = "appbarber"` redireciona direto para `booking.appBarberUrl` com o serviço pré-selecionado.

---

## 4. Prompt Pronto para Colar no Antigravity / Dashboard

Copie e cole o bloco abaixo no seu ambiente do `site-denny` junto com os 10 arquivos `.html` aprovados:

> **Prompt de Integração — `site-denny`:**
>
> Vamos integrar os 10 templates HTML aprovados no motor de geração de demos do `site-denny`, preservando 100% do layout, fontes do Google Fonts, responsividade mobile/desktop e interatividade de cada arquivo (NÃO unificar o HTML em um esqueleto genérico).
>
> **1. Registro de Templates por Nicho:**
> - `barber`: `barber-b1` (Exclusiva Pro), `barber-b2` (Ambertrim House), `barber-b3` (Golden Blend Club)
> - `food`: `food-f1` (Chapa & Comanda — Hamburgueria), `food-f2` (Forno Nobile — Pizzaria Meia-a-Meia), `food-f3` (TORA — Oriental/Sushi)
> - `auto`: `auto-a1` (Apex Detail Studio — Pacotes por Porte), `auto-a2` (Veloce Auto Studio — PPF & Showcase)
> - `beauty`: `beauty-e1` (Lumière — Luxury MedSpa), `beauty-e2` (Clínica Véra — Boutique Gloss & Stories)
>
> **2. Seletor no Dashboard:**
> - Ao selecionar ou importar um lead do scraper, detectar automaticamente o nicho (`barber`, `food`, `auto`, `beauty`) e exibir o seletor visual com as bases disponíveis daquele nicho para alternar o modelo em 1 clique.
> - Permitir editar via formulário (sem mexer em código): nome, bairro/cidade, endereço, WhatsApp, horários, foto principal, itens/preços do catálogo, cupom (para `food`) e modo de agendamento (`micro` vs `appbarber` para `barber`).
> - Manter preview em tempo real com alternância **Desktop / Mobile (390px)** e botão de publicação/exportação da demo em arquivo único otimizado.
>
> **3. Regras de Qualidade:**
> - Preservar o fuso horário `America/Sao_Paulo` para o selo de "Aberto agora" e destaque de "Hoje" nos horários.
> - Manter `onerror` de fallback em todas as imagens e zero uso de `alert()` / `confirm()`.
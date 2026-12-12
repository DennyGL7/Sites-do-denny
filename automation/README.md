# Automação de Prospecção & Negociação IA (`site-denny`)

Sistema enxuto em container único Node.js para prospectar barbearias sem site próprio, gerar demonstrações não oficiais, revisar propostas e conectar ao WhatsApp diretamente via **`@whiskeysockets/baileys`** (sessão local em `./auth_info`, sem Evolution API, PostgreSQL ou Redis).

> **Segurança por padrão:** a trava `ALLOW_REAL_WHATSAPP_SEND=false` impede disparos reais acidentais mesmo após escanear o QR Code.

---

## 1. Subir no Docker (Container Único)

1. Copie `.env.docker.example` para `.env` na raiz do projeto (opcional):
   ```powershell
   Copy-Item .env.docker.example .env
   ```
2. Suba o container `site-denny-agent`:
   ```powershell
   docker compose up -d --build
   ```
3. Acesse `http://127.0.0.1:8790` no navegador e clique em **Conectar QR Code (WhatsApp)** no topo para escanear com o celular. A sessão será salva localmente em `./auth_info`.
4. Quando quiser liberar disparos reais (mantendo aprovação humana obrigatória por proposta), defina `ALLOW_REAL_WHATSAPP_SEND=true` no `.env` e rode `docker compose up -d`.

---

## 2. Rodar Localmente (sem Docker)

```powershell
node automation/src/server.mjs
```

---

## 3. Travas de Segurança e Regras Comerciais (`playbook.json`)

- **Oferta única oficial:** Site Profissional **R$ 297** (pagamento único, **hospedagem gratuita na Cloudflare inclusa em `.pages.dev`** + **2 alterações grátis** na compra, sem mensalidade obrigatória; **domínio próprio `.com.br` é opcional e pago à parte pelo cliente**). Após as 2 grátis: **R$ 30 por alteração** avulsa ou **R$ 60/mês opcional** para atualizações e manutenção. Piso **R$ 250** no Pix apenas sob objeção de preço.
- **Aprovação humana obrigatória:** nenhum 1º contato sai sem aprovação prévia da proposta.
- **Trava anti-bloqueio global:** intervalo mínimo de **45 segundos** entre envios em toda a fila + teto de **6 novos contatos/dia** + horário comercial (`09:00`–`18:00` `America/Recife`).
- **Circuit breaker & Opt-out:** pausa automática após 3 falhas consecutivas de envio e bloqueio permanente na `blocklist` quando o contato recusa.

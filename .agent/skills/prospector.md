# Skill: Agente Prospector (`prospector.md`)

## Objetivo
Encontrar diariamente (entre **09h00 e 18h00**, fuso `America/Sao_Paulo`) de **1 a 10 estabelecimentos** por nicho (`barbearia` ou `delivery` — pizzarias e hamburguerias) ativos nas cidades de **Indaiatuba, Campinas, Jundiaí, São José dos Campos, Ribeirão Preto e Sorocaba (SP)** usando **Playwright + Google Maps Web (100% gratuito)**, salvando cada um no banco SQLite com status `qualificado`.

## Regras Obrigatórias
1. **Multi-nicho estrito:**
   - `barbearia`: aceitar apenas barbearias (`Barbearia`, `BarberShop`, `Barbeiro`) sem website próprio.
   - `delivery`: aceitar apenas pizzarias e hamburguerias (`Pizzaria`, `Hamburgueria`, `Burger`) sem site/cardápio próprio (aceita quem depende apenas de apps pagos como iFood/Anota.ai/Instadelivery, Instagram ou WhatsApp manual), com nota >= 3.8 quando disponível.
2. **Negócio ativo e WhatsApp móvel válido:** aceitar somente `OPERATIONAL` com celular móvel BR válido (`55 + DDD + 9 + 8 dígitos`) e validar via `onWhatsApp` (com e sem 9º dígito).
3. **Respeito anti-robô:** caso o Google Maps exiba CAPTCHA ou verificação anti-robô, interromper a execução imediatamente e registrar o aviso sem tentar burlar.
4. **Higiene de dados:** registrar `fonte_dados`, `motivo_selecao`, `niche`, bloquear duplicidades e respeitar a `blocklist`.

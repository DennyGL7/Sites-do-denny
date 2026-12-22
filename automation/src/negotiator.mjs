import fs from "node:fs";
import path from "node:path";
import {
  addAuditLog,
  addMessage,
  addToBlocklist,
  countOutreachToday,
  createHandoff,
  detectLeadNiche,
  findLeadByPhone,
  getAutomationSettings,
  getLeadById,
  getMessages,
  getSetting,
  isBlocklisted,
  normalizeBrPhone,
  normalizeNiche,
  recordSystemError,
  resetConsecutiveErrors,
  resolveHandoff,
  setSetting,
  syncResolvedWhatsAppToLeadsJson,
  updateLeadState,
} from "./db.mjs";
import { buildFirstContactMessage } from "./sales-playbooks.mjs";

function stripAccents(str) {
  return String(str ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

function hasValidLeadWhatsApp(lead) {
  const raw = lead?.whatsapp_jid
    ? String(lead.whatsapp_jid).split("@")[0].replace(/\D/g, "")
    : String(lead?.whatsapp_digits || lead?.whatsapp || "").replace(/\D/g, "");
  return raw.length >= 10 && raw.length <= 15;
}

function detectLandingSegmentLocal(lead) {
  const blob = stripAccents(
    [lead?.segment, lead?.subnicho, lead?.nome, lead?.reviews_text, lead?.motivo_selecao]
      .filter(Boolean)
      .join(" ")
  );
  if (/\b(eletricista|eletrica|eletrico|fiacao|disjuntor|quadro eletrico|instalacao eletrica)\b/.test(blob)) {
    return "eletricista";
  }
  if (/\b(encanador|hidraulica|hidraulico|vazamento|desentupimento|desentupidora|encanamento|caixa d.?agua)\b/.test(blob)) {
    return "encanador";
  }
  if (
    /\b(assistencia tecnica|conserto|reparo|celular|smartphone|notebook|computador|informatica|eletrodomestico|geladeira|maquina de lavar|refrigeracao|ar condicionado)\b/.test(
      blob
    )
  ) {
    return "assistencia";
  }
  if (
    /\b(oficina|mecanica|mecanico|auto eletrica|funilaria|martelinho|troca de oleo|alinhamento|balanceamento|centro automotivo)\b/.test(
      blob
    )
  ) {
    return "oficina";
  }
  if (/\b(limpeza|higienizacao|faxina|diarista|lavagem de estofados|limpeza de sofa|pos obra|dedetizacao)\b/.test(blob)) {
    return "limpeza";
  }
  return "geral";
}

const LANDING_SEGMENT_COPY = {
  eletricista: {
    label: "Serviços Elétricos",
    focus: "apresentação dos serviços elétricos e solicitação de orçamento",
  },
  encanador: {
    label: "Serviços Hidráulicos",
    focus: "apresentação dos serviços hidráulicos e da região atendida",
  },
  assistencia: {
    label: "Assistência Técnica",
    focus: "diagnóstico, reparo de equipamentos e solicitação de orçamento",
  },
  oficina: {
    label: "Oficina Mecânica",
    focus: "apresentação dos serviços automotivos e solicitação de orçamento",
  },
  limpeza: {
    label: "Limpeza e Higienização",
    focus: "apresentação dos serviços de limpeza e higienização",
  },
  geral: {
    label: "Serviços Locais",
    focus: "apresentação profissional dos serviços e captação de contatos",
  },
};

export function loadPlaybook(playbookPath) {
  return JSON.parse(fs.readFileSync(playbookPath, "utf8"));
}

export function loadLeadDossie(workspaceRoot, lead) {
  if (!lead?.dossie_path) return "";
  const absPath = path.isAbsolute(lead.dossie_path)
    ? lead.dossie_path
    : path.join(workspaceRoot, lead.dossie_path);
  if (!fs.existsSync(absPath)) return "";
  return fs.readFileSync(absPath, "utf8");
}

/**
 * Loads a modular agent skill markdown file from .agent/skills/<skillName>.md.
 */
export function loadAgentSkill(workspaceRoot, skillName) {
  if (!workspaceRoot || !skillName) return "";
  const safeName = String(skillName).replace(/[^a-z0-9_-]/gi, "");
  const absPath = path.join(workspaceRoot, ".agent", "skills", `${safeName}.md`);
  if (!fs.existsSync(absPath)) return "";
  return fs.readFileSync(absPath, "utf8");
}

/**
 * Lists the 4 modular agent skills and their loading status.
 */
export function listAgentSkills(workspaceRoot) {
  const names = [
    { name: "prospector", role: "Agente 1 · Prospector" },
    { name: "construtor", role: "Agente 2 · Construtor" },
    { name: "copywriter", role: "Agente 3 · Copywriter" },
    { name: "closer", role: "Agente 4 · Comercial (Closer)" },
  ];
  return names.map((item) => {
    const file = `.agent/skills/${item.name}.md`;
    const absPath = path.join(workspaceRoot, ".agent", "skills", `${item.name}.md`);
    const loaded = fs.existsSync(absPath);
    const bytes = loaded ? fs.statSync(absPath).size : 0;
    return { ...item, file, loaded, bytes };
  });
}

export function isOptOutMessage(text, playbook) {
  const normalized = stripAccents(text);
  if (!normalized) return false;
  if (/(?:nao quero|n quero)\s+(?:pagar\s+)?(?:mensalidade|taxa mensal|comissao|todo mes|por mes)/.test(normalized)) {
    return false;
  }
  const words = Array.isArray(playbook?.palavras_opt_out) ? playbook.palavras_opt_out : [];
  return words.some((phrase) => {
    const p = stripAccents(phrase);
    if (!p) return false;
    return normalized === p || normalized.includes(p);
  });
}

export function isWithinBusinessHours(playbook, date = new Date()) {
  const tz = playbook?.guardrails?.timezone || "America/Sao_Paulo";
  const start = Number(playbook?.guardrails?.horario_inicio ?? 9);
  const end = Number(playbook?.guardrails?.horario_fim ?? 18);
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    hour12: false,
  }).format(date);
  const hour = Number.parseInt(hourStr, 10) % 24;
  return hour >= start && hour < end;
}

/**
 * Extracts `orderUrl` from lead fields or persisted `lead_site_content` JSON when available.
 */
function resolveLeadOrderUrl(lead, db = null) {
  const direct = String(lead?.order_url || lead?.orderUrl || "").trim();
  if (direct) return direct;
  if (!db || !lead?.id) return "";
  try {
    const row = db.prepare("SELECT content_json FROM lead_site_content WHERE lead_id = ?").get(lead.id);
    if (!row?.content_json) return "";
    const parsed = JSON.parse(row.content_json);
    return String(parsed?.orderUrl || parsed?.booking?.orderUrl || "").trim();
  } catch {
    return "";
  }
}

/**
 * Builds the deterministic first-contact WhatsApp message as Denny.
 * For `delivery`/`comida`, selects the exact 2-line + curiosity scenario
 * (`whatsapp_only` | `marketplace` | `online_menu`) using `sales-playbooks.mjs`.
 */
export function buildPersonalizedProposal(lead, dossie = "", playbook = {}, pkg = "site_profissional", { db = null } = {}) {
  const niche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  const nomeEstabelecimento = String(
    lead?.nome || (niche === "delivery" ? "seu delivery" : niche === "landing" ? "sua empresa" : "sua barbearia")
  ).trim();

  if (niche === "delivery") {
    const orderUrl = resolveLeadOrderUrl(lead, db);
    return buildFirstContactMessage({
      niche: "comida",
      nome: nomeEstabelecimento,
      link: lead?.demo_url && /^https?:\/\//i.test(String(lead.demo_url)) ? String(lead.demo_url) : "",
      orderUrl,
      notes: lead?.notes || "",
      bio: dossie || "",
    }).message;
  }

  if (niche === "landing") {
    const segment = detectLandingSegmentLocal(lead);
    const segInfo = LANDING_SEGMENT_COPY[segment] || LANDING_SEGMENT_COPY.geral;
    const hasWa = hasValidLeadWhatsApp(lead);
    const ctaLine = hasWa
      ? `Como trabalho com criação de páginas web para negócios locais, montei um rascunho gratuito para a ${nomeEstabelecimento} com ${segInfo.focus} e botão direto para contato no WhatsApp.`
      : `Como trabalho com criação de páginas web para negócios locais, montei um rascunho gratuito para a ${nomeEstabelecimento} com ${segInfo.focus} e captação organizada de contatos.`;

    return [
      "Olá, tudo bem? Meu nome é Denny.",
      `Estava pesquisando prestadores de serviços no Google Maps e vi o perfil da ${nomeEstabelecimento}, mas notei que ainda não há uma página profissional própria apresentando seus serviços.`,
      ctaLine,
      "Posso te mandar o link dessa prévia aqui pra você dar uma olhada sem compromisso?",
    ].join("\n\n");
  }

  return [
    "Olá, tudo bem? Meu nome é Denny.",
    `Estava pesquisando barbearias no Google Maps e vi que a ${nomeEstabelecimento} tem ótimas avaliações, mas notei que o perfil ainda está sem um site ou link próprio de agendamento.`,
    "Como trabalho com criação de páginas web focadas em trazer mais clientes para barbearias, tomei a liberdade de montar um rascunho gratuito de como ficaria a sua página, já com botão direto para agendar no WhatsApp.",
    "Posso te mandar o link aqui pra você dar uma olhada sem compromisso?",
  ].join("\n\n");
}

export function buildInitialOutreachMessage(lead, dossie, playbook) {
  if (lead?.proposal_text && String(lead.proposal_text).trim()) {
    return String(lead.proposal_text).trim();
  }
  return buildPersonalizedProposal(lead, dossie, playbook, lead?.proposal_package || "site_profissional");
}

/**
 * Validates that an LLM reply obeys the minimum floor price, discount gating, and zero-monthly-fee rules.
 */
export function validateAgentReply(reply, playbook = {}, incomingText = "") {
  const text = String(reply ?? "");
  const floor = Number(playbook?.oferta?.piso_minimo_pix_brl ?? 250);
  const alteracaoAvulsa = Number(playbook?.oferta?.alteracao_avulsa_brl ?? 30);
  const mensalidadeOpcional = Number(playbook?.oferta?.mensalidade_opcional_brl ?? 60);

  // Check any R$ amount mentioned in the reply
  const matches = text.matchAll(/r\$\s*(\d{1,4})(?:[.,](\d{1,2}))?/gi);
  for (const m of matches) {
    const val = Number.parseFloat(`${m[1]}.${m[2] || "0"}`);
    if (!Number.isFinite(val)) continue;
    // Allow explicit add-ons (R$ 30 per alteration, R$ 60/mo optional maintenance) and floor >= 250
    if (val === alteracaoAvulsa || val === mensalidadeOpcional) continue;
    if (val === 397) {
      return {
        valid: false,
        reason: "Valor R$ 397 removido da tabela comercial.",
      };
    }
    if (val < floor) {
      return {
        valid: false,
        reason: `Valor R$ ${val} abaixo do piso mínimo permitido (R$ ${floor}).`,
      };
    }
  }

  const norm = stripAccents(text);
  if (/(?<!\b(?:sem|zero|nao tem|nao possui|nenhuma)\s+)(mensalidade obrigatoria|taxa mensal obrigatoria)/.test(norm)) {
    return {
      valid: false,
      reason: "Resposta mencionou mensalidade obrigatória inexistente no modelo comercial.",
    };
  }
  if (/(dominio incluso|dominio proprio incluso|dominio e hospedagem inclusos|com dominio.*incluso)/.test(norm)) {
    return {
      valid: false,
      reason: "Resposta prometeu domínio .com.br incluso (o domínio próprio é opcional; apenas a hospedagem Cloudflare é inclusa).",
    };
  }
  if (/(garantia de vendas|trafego pago incluso)/.test(norm)) {
    return {
      valid: false,
      reason: "Resposta prometeu item fora do escopo comercial.",
    };
  }

  if (incomingText) {
    const inNorm = stripAccents(incomingText);
    const clientAskedDiscount = /(caro|desconto|mais barato|abaixa|menos|condicao especial|avista|a vista)/.test(inNorm);
    const replyOffersFloor = new RegExp(`\\b${floor}\\b`).test(norm) || norm.includes("desconto");
    if (!clientAskedDiscount && replyOffersFloor) {
      return {
        valid: false,
        reason: "Resposta ofereceu desconto/piso sem que o cliente pedisse desconto ou reclamasse de preço.",
      };
    }
  }

  return { valid: true, reason: null };
}

function resolvePublicDemoUrl(lead) {
  const raw = String(lead?.demo_url || "").trim();
  if (/^https:\/\//i.test(raw)) return raw;
  const slug = String(lead?.id || "").replace(/^demo-/, "").trim();
  if (slug) return `https://demo-${slug}.pages.dev`;
  return raw;
}

function wasDemoUrlSent(history = [], demoUrl = "") {
  const cleanUrl = String(demoUrl || "").trim();
  if (!cleanUrl) return false;
  return Array.isArray(history) && history.some((m) => m.direction === "out" && String(m.body || "").includes(cleanUrl));
}

function isDeliveryAcceptToSee(text) {
  const t = stripAccents(text);
  return /^(oi|ola|bom dia|boa tarde|boa noite|sim|claro|com certeza|pode|manda|envia|quero|mande|pode mandar|pode enviar|quero ver|quero testar|mostra|link|sou eu|fala|ok|beleza|bora)\b|\b(pode mandar|pode enviar|quero ver|quero testar|manda o link|envia o link)\b/.test(
    t
  );
}

function isDeliveryHandoffTrigger(text) {
  const t = stripAccents(text);
  if (/(?:nao quero|n quero|sem|tem)\s+(?:pagar\s+)?(?:mensalidade|taxa mensal|comissao|todo mes)/.test(t)) {
    return false;
  }
  return /(alterar|alteracao|alteracoes|mudar|trocar|editar|personalizar|meu cardapio|meus precos|minhas fotos|prazo|quanto tempo|demora|quando fica pronto|quantos dias|pagamento|como pago|pagar|pix|cartao|parcela|parcelar|boleto|link de pagamento|fechar|contratar|aceito|quero sim|vamos fechar)/.test(
    t
  );
}

function buildDeliveryFollowupReply(lead, playbook = {}) {
  const oferta = playbook?.oferta ?? {};
  const preco = Number(oferta.preco_site_brl ?? 297);
  const gratis = Number(oferta.alteracoes_gratis_na_compra ?? 2);
  const publicUrl = resolvePublicDemoUrl(lead);
  return `Show! Aqui está o link exclusivo do cardápio digital da ${lead.nome} para você testar agora no celular:\n👉 ${publicUrl}\n\nEle funciona direto no seu WhatsApp por R$ ${preco} pagamento único (sem mensalidade e sem comissão por pedido), já com hospedagem gratuita na Cloudflare e ${gratis} alterações grátis na entrega. Testa à vontade e me chama aqui se quiser alinhar alterações, prazo ou pagamento!`;
}

function buildDeliveryHandoffDecision(lead, playbook = {}, incomingText = "") {
  const oferta = playbook?.oferta ?? {};
  const vendedor = playbook?.vendedor || "Denny";
  const prazo = oferta.prazo_entrega || "até 48 horas";
  const gratis = Number(oferta.alteracoes_gratis_na_compra ?? 2);
  return {
    aiSource: "guardrail_delivery_handoff",
    action: "handoff",
    reply: `Perfeito! Vou chamar o ${vendedor} agora mesmo aqui para alinhar direto com você as alterações do cardápio (${gratis} alterações grátis inclusas), o prazo de entrega (${prazo}) e as opções de pagamento (${oferta.formas_pagamento || "Pix ou cartão em até 3x"}).`,
    summary: `${lead.nome} perguntou sobre alterações, prazo ou pagamento: "${incomingText}".`,
  };
}

function runDeterministicSimulator({ lead, dossie, playbook, history = [], incomingText }) {
  const t = stripAccents(incomingText);
  const niche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  const isDelivery = niche === "delivery";
  const isLanding = niche === "landing";
  const hasWa = hasValidLeadWhatsApp(lead);
  const oferta = playbook?.oferta ?? {};
  const obj = isDelivery
    ? (playbook?.objecoes_delivery ?? playbook?.objecoes ?? {})
    : isLanding
      ? (playbook?.objecoes_landing ?? playbook?.objecoes ?? {})
      : (playbook?.objecoes ?? {});
  const vendedor = playbook?.vendedor || "Denny";
  const preco = Number(oferta.preco_site_brl ?? 297);
  const piso = Number(oferta.piso_minimo_pix_brl ?? 250);
  const desc = Number(oferta.desconto_maximo_percent ?? 15);
  const prazo = oferta.prazo_entrega || "até 48 horas";
  const gratis = Number(oferta.alteracoes_gratis_na_compra ?? 2);
  const altAvulsa = Number(oferta.alteracao_avulsa_brl ?? 30);
  const mensalOpcional = Number(oferta.mensalidade_opcional_brl ?? 60);
  const demoUrl = isDelivery ? resolvePublicDemoUrl(lead) : String(lead?.demo_url || "").trim();
  const demoAlreadySent = wasDemoUrlSent(history, demoUrl);

  if (isDelivery && isDeliveryHandoffTrigger(incomingText)) {
    return buildDeliveryHandoffDecision(lead, playbook, incomingText);
  }

  if (isDelivery && demoUrl && !demoAlreadySent && isDeliveryAcceptToSee(incomingText)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: buildDeliveryFollowupReply(lead, playbook),
      summary: "Enviou o link público do cardápio digital explicando R$ 297 único sem mensalidade e sem comissão.",
    };
  }

  const closingKeywords = [
    "fechar",
    "quero sim",
    "pode fazer",
    "manda o pix",
    "mandar o pix",
    "pix",
    "contrato",
    "aceito",
    "vamos nessa",
    "vamos fechar",
    "quero contratar",
    "como pago",
    "link de pagamento",
  ];
  if (closingKeywords.some((k) => t.includes(k))) {
    return {
      aiSource: "simulador_local",
      action: "handoff",
      reply: `Perfeito! Fico muito feliz que tenha gostado. Vou chamar o ${vendedor} agora mesmo aqui para te passar os dados de pagamento (${oferta.formas_pagamento || "Pix ou cartão em até 3x"}) e alinhar suas ${gratis} alterações grátis na entrega (${prazo}).`,
      summary: `${lead.nome} demonstrou intenção de fechamento com a mensagem: "${incomingText}".`,
    };
  }

  const customScopeKeywords = [
    "alterar",
    "mudar foto",
    "trocar foto",
    "nota fiscal",
    "cnpj",
    "ligar",
    "reuniao",
  ];
  if (customScopeKeywords.some((k) => t.includes(k))) {
    return {
      aiSource: "simulador_local",
      action: "handoff",
      reply: `Boa! Essa parte de ajustes específicos o ${vendedor} combina direto com você agora (lembrando que você já tem ${gratis} alterações grátis no ato da compra). Já avisei ele aqui!`,
      summary: `${lead.nome} pediu ajuste específico ou atendimento humano: "${incomingText}".`,
    };
  }

  // Send demo link immediately once the owner replies with interest/permission
  if (
    demoUrl &&
    !demoAlreadySent &&
    /^(oi|ola|bom dia|boa tarde|boa noite|sim|claro|pode|manda|envia|quero|mande|pode mandar|pode enviar|quero ver|mostra|link)/.test(
      t
    )
  ) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: isDelivery
        ? `Show! Aqui está a prévia do cardápio digital da ${lead.nome} para você testar no celular:\n👉 ${demoUrl}\n\nVocê pode adicionar itens no carrinho e simular o pedido chegando pronto no WhatsApp (sem taxas de app). O que achou?`
        : isLanding
          ? `Show! Aqui está a prévia da página profissional da ${lead.nome} para você ver no celular:\n👉 ${demoUrl}\n\nDá uma olhada sem compromisso e me diz o que achou!`
          : `Show! Aqui está o rascunho da página da ${lead.nome} para você ver no celular:\n👉 ${demoUrl}\n\nDá uma olhada sem compromisso e me diz o que achou!`,
      summary: "Enviou o link da demonstração após abertura do proprietário.",
    };
  }

  if (/(mensalidade|taxa mensal|todo mes|anuidade|registro\.br|dominio|hospedagem|alteracao|alteracoes|manutencao|comissao)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply:
        obj.tem_mensalidade ||
        `Não tem mensalidade obrigatória! O valor é R$ ${preco} uma única vez já com hospedagem gratuita na Cloudflare e ${gratis} alterações grátis na compra (domínio próprio .com.br é opcional). Depois disso, você escolhe: R$ ${altAvulsa} por alteração avulsa ou R$ ${mensalOpcional}/mês opcional para atualizações e manutenção.`,
      summary: "Esclareceu R$ 297 único (hospedagem gratuita Cloudflare + 2 alterações grátis; domínio opcional) e R$ 30/alt ou R$ 60/mês.",
    };
  }

  // Discount / price objection -> allowed to offer up to 15% Pix discount (floor R$ 250)
  if (/(caro|desconto|mais barato|abaixa|menos|condicao especial|avista|a vista)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply:
        obj.esta_caro ||
        `Como R$ ${preco} já inclui hospedagem gratuita na Cloudflare e ${gratis} alterações grátis (sem mensalidade obrigatória e domínio próprio opcional), se paga rápido. Se fechar à vista no Pix, consigo aplicar até ${desc}% de desconto chegando ao piso de R$ ${piso}. Quer garantir com o ${vendedor}?`,
      summary: `Respondeu objeção de preço apresentando condição no Pix até o piso de R$ ${piso}.`,
    };
  }

  // Neutral price question -> present standard R$ 297 without unprompted discount
  if (/(preco|valor|custa|quanto|parcela|investimento|pacote)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: isDelivery
        ? `O Cardápio Digital Próprio da ${lead.nome} sai por R$ ${preco} (pagamento único, sem comissão por pedido, com hospedagem gratuita na Cloudflare e ${gratis} alterações grátis na compra; domínio próprio .com.br é opcional), entregue em ${prazo}. Pagamento via ${oferta.formas_pagamento || "Pix ou cartão em até 3x"}.${demoUrl && !demoAlreadySent ? ` Quer dar uma olhada na prévia? 👉 ${demoUrl}` : " Vamos colocar no ar?"}`
        : isLanding
          ? `A Landing Page Profissional da ${lead.nome} sai por R$ ${preco} (pagamento único, já com hospedagem gratuita na Cloudflare e ${gratis} alterações grátis na compra; domínio próprio .com.br é opcional), entregue em ${prazo}. Após as ${gratis} alterações grátis, você só paga se precisar: R$ ${altAvulsa} por alteração avulsa ou R$ ${mensalOpcional}/mês opcional para atualizações e manutenção. Pagamento via ${oferta.formas_pagamento || "Pix ou cartão em até 3x"}. Vamos colocar no ar?`
          : `O Site Profissional da ${lead.nome} sai por R$ ${preco} (pagamento único, já com hospedagem gratuita na Cloudflare e ${gratis} alterações grátis na compra; domínio próprio .com.br é opcional), entregue em ${prazo}. Após as ${gratis} alterações grátis, você só paga se precisar: R$ ${altAvulsa} por alteração avulsa ou R$ ${mensalOpcional}/mês opcional para atualizações e manutenção. Pagamento via ${oferta.formas_pagamento || "Pix ou cartão em até 3x"}. Vamos colocar no ar?`,
      summary: "Apresentou valor oficial (R$ 297 único com hospedagem Cloudflare + 2 alterações grátis).",
    };
  }

  if (isDelivery && /(ifood|rappi|aiqfome|99food|uber|anota ai|instadelivery|taxa|app de delivery|aplicativo)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: `${obj.ja_uso_ifood_ou_app || "Os apps cobram taxas altas por pedido; o cardápio próprio joga o cliente recorrente direto no seu WhatsApp sem comissão."} Por R$ ${preco} pagamento único você já coloca no ar.${demoUrl && !demoAlreadySent ? ` Dá uma olhada na prévia que montei: 👉 ${demoUrl}` : " Quer colocar seu cardápio real?"}`,
      summary: "Respondeu objeção sobre uso de aplicativos de delivery (iFood/taxas).",
    };
  }

  if (isLanding && /(indicacao|indicacoes|boca a boca)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply:
        obj.ja_uso_indicacao ||
        `Indicação é ótima, e a página profissional soma com ela: quem recebe seu contato ou pesquisa pelo seu serviço encontra seus atendimentos organizados e pede orçamento facilmente — por R$ ${preco} pagamento único, sem mensalidade obrigatória.`,
      summary: "Respondeu objeção sobre captação apenas por indicação.",
    };
  }

  if (!isDelivery && !isLanding && (/(appbarber|trinks|instadelivery|anota ai|agenda|sistema)/.test(t) || (/ja uso/.test(t) && /appbarber/i.test(dossie)))) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: `${obj.ja_uso_appbarber_ou_trinks || "O site trabalha junto com seu sistema atual e traz mais clientes pelo Google."} Quer que eu te mostre como fica o pacote completo?`,
      summary: "Respondeu objeção sobre uso de sistema de agendamento.",
    };
  }

  if (/(instagram|insta|facebook|rede social|google|maps)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: `${obj.ja_uso_instagram || "O site complementa o Instagram trazendo quem pesquisa no Google Maps da sua cidade."} Quer ver os detalhes do pagamento único?`,
      summary: "Respondeu objeção sobre presença apenas no Instagram.",
    };
  }

  if (/(nao preciso de site|nao preciso|dispenso site|nao vejo necessidade|sem necessidade de site)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply:
        obj.nao_preciso_de_site ||
        `Entendo totalmente! O site entra apenas como um reforço prático para organizar seus serviços e facilitar o contato direto (R$ ${preco} pagamento único, sem mensalidade obrigatória). Se não fizer sentido agora, sem problema algum.`,
      summary: "Respondeu objeção 'não preciso de site' de forma respeitosa e sem pressão.",
    };
  }

  if (/(ja tenho alguem|tenho quem faca|ja tenho desenvolvedor|ja tenho agencia|meu sobrinho|amigo faz|ja tenho equipe)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply:
        obj.ja_tenho_alguem ||
        "Excelente saber que você já conta com alguém cuidando disso! Respeito totalmente sua parceria atual. Se no futuro precisar de uma segunda opção ou página rápida sem mensalidade, fico à disposição.",
      summary: "Respondeu objeção 'já tenho alguém que faz isso' sem pressão.",
    };
  }

  if (/(pensar|depois|semana que vem|outro dia|ocupado)/.test(t)) {
    return {
      aiSource: "simulador_local",
      action: "reply",
      reply: obj.vou_pensar || "Sem problemas! Fica à vontade para olhar com calma e responder quando puder.",
      summary: "Cliente pediu tempo para pensar.",
    };
  }

  const demoNote = demoUrl && !demoAlreadySent ? ` Montei esta prévia pra você testar no celular: 👉 ${demoUrl}` : "";
  return {
    aiSource: "simulador_local",
    action: "reply",
    reply: isDelivery
      ? `Que bom falar com você! O cardápio digital próprio da ${lead.nome} organiza pedidos com carrinho, endereço e pagamento direto no WhatsApp — sem taxas de app e por R$ ${preco} em pagamento único (hospedagem gratuita na Cloudflare e ${gratis} alterações grátis).${demoNote} O que achou?`
      : isLanding
        ? hasWa
          ? `Que bom falar com você! A página profissional da ${lead.nome} apresenta seus serviços com clareza, destaca sua região de atendimento e direciona pedidos de orçamento direto para o seu WhatsApp — tudo por R$ ${preco} em pagamento único (hospedagem gratuita na Cloudflare, ${gratis} alterações grátis na compra e domínio próprio opcional).${demoNote} Quer conhecer os detalhes?`
          : `Que bom falar com você! A página profissional da ${lead.nome} apresenta seus serviços com clareza e organiza a captação de contatos e orçamentos — tudo por R$ ${preco} em pagamento único (hospedagem gratuita na Cloudflare, ${gratis} alterações grátis na compra e domínio próprio opcional).${demoNote} Quer conhecer os detalhes?`
        : `Que bom falar com você! O site próprio da ${lead.nome} inclui visual nas cores da marca, catálogo de serviços, mapa e botão direto pro WhatsApp — tudo por R$ ${preco} em pagamento único (hospedagem gratuita na Cloudflare, ${gratis} alterações grátis na compra e domínio próprio opcional).${demoNote} Quer conhecer os detalhes?`,
    summary: "Conversa inicial de qualificação em andamento.",
  };
}

async function callGeminiNegotiator({
  lead,
  dossie,
  playbook,
  history,
  incomingText,
  apiKey,
  model,
  workspaceRoot = "",
}) {
  const oferta = playbook?.oferta ?? {};
  const preco = Number(oferta.preco_site_brl ?? 297);
  const piso = Number(oferta.piso_minimo_pix_brl ?? 250);
  const desc = Number(oferta.desconto_maximo_percent ?? 15);
  const gratis = Number(oferta.alteracoes_gratis_na_compra ?? 2);
  const altAvulsa = Number(oferta.alteracao_avulsa_brl ?? 30);
  const mensalOpcional = Number(oferta.mensalidade_opcional_brl ?? 60);
  const closerSkill = loadAgentSkill(workspaceRoot, "closer");

  const niche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  const isDelivery = niche === "delivery";
  const isLanding = niche === "landing";
  const hasWa = hasValidLeadWhatsApp(lead);
  const landingSeg = isLanding ? LANDING_SEGMENT_COPY[detectLandingSegmentLocal(lead)] || LANDING_SEGMENT_COPY.geral : null;
  const demoUrl = isDelivery ? resolvePublicDemoUrl(lead) : String(lead?.demo_url || "").trim();
  const demoAlreadySent = wasDemoUrlSent(history, demoUrl);

  const systemPrompt = [
    `Você é o assistente comercial da agência local do ${playbook?.vendedor || "Denny"} no WhatsApp (PT-BR natural, educado, direto, mensagens curtas de 2 a 4 frases).`,
    `NICHO DO LEAD: ${
      isDelivery
        ? "Pizzaria / Hamburgueria (Cardápio Digital Próprio sem comissão por pedido)"
        : isLanding
          ? `Prestador de Serviços Locais — ${landingSeg.label} (Landing Page Profissional para apresentação de serviços e captação de orçamentos)`
          : "Barbearia (Site Profissional de Agendamento)"
    }`,
    demoUrl && !demoAlreadySent
      ? `LINK DA PRÉVIA AINDA NÃO ENVIADO: ${demoUrl} — Se o cliente responder aceitando ver, envie este link agora explicando o valor único de R$ ${preco} sem mensalidade${isDelivery ? " e sem comissão por pedido" : ""}.`
      : "",
    isDelivery
      ? "REGRA DE HANDOFF DELIVERY: Se o cliente perguntar sobre alterações, prazo ou pagamento, retorne action='handoff' imediatamente."
      : "",
    isLanding
      ? `REGRA DE ESCOPO LANDING: Nunca mencione barbearia, cortes, AppBarber, Trinks, cardápio, delivery ou agendamento. ${hasWa ? "" : "Não prometa atendimento pelo WhatsApp pois este lead não possui WhatsApp válido."}`.trim()
      : "",
    "REGRAS INVIOLÁVEIS:",
    "1. Nunca invente preços, prazos, recursos ou dados do negócio além do PLAYBOOK e do DOSSIÊ.",
    `2. Oferta única: ${isDelivery ? "Cardápio Digital Próprio" : isLanding ? "Landing Page Profissional" : "Site Profissional"} por R$ ${preco} (pagamento único com hospedagem gratuita na Cloudflare inclusa + ${gratis} alterações grátis na compra; domínio próprio .com.br é opcional e NÃO está incluso nos R$ ${preco}; sem mensalidade obrigatória e sem comissão por pedido). Após as ${gratis} alterações grátis: R$ ${altAvulsa} por alteração avulsa ou R$ ${mensalOpcional}/mês opcional para atualizações e manutenção.`,
    `3. Só ofereça desconto (até ${desc}%, piso mínimo R$ ${piso} à vista no Pix) SE o cliente pedir desconto ou reclamar do preço.`,
    "4. Se o cliente recusar ou pedir para parar, retorne action='opt_out' e agradeça educadamente.",
    "5. Se o cliente quiser fechar, pedir Pix/contrato, pedir ajustes fora do padrão ou exigir falar com o responsável, retorne action='handoff'.",
    "6. Responda EXCLUSIVAMENTE um JSON válido com chaves: action ('reply' | 'handoff' | 'opt_out'), reply (string), summary (string curta em PT-BR).",
    closerSkill ? `SKILL MODULAR DO AGENTE (closer.md):\n${closerSkill.slice(0, 2000)}` : "",
    `PLAYBOOK COMERCIAL:\n${JSON.stringify(playbook, null, 2)}`,
    dossie ? `DOSSIÊ DO LEAD:\n${dossie.slice(0, 2500)}` : `LEAD:\n${JSON.stringify(lead)}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const transcript = history
    .slice(-12)
    .map((m) => `${m.direction === "out" ? "Vendedor" : "Cliente"}: ${m.body}`)
    .join("\n");

  const userPrompt = `HISTÓRICO RECENTE:\n${transcript || "(primeiro retorno)"}\n\nÚLTIMA MENSAGEM DO CLIENTE:\n${incomingText}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model || "gemini-3.5-flash-lite"
  )}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: "application/json",
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const parsed = JSON.parse(rawText);
  if (
    !parsed ||
    !["reply", "handoff", "opt_out"].includes(parsed.action) ||
    typeof parsed.reply !== "string" ||
    !parsed.reply.trim()
  ) {
    throw new Error("Invalid Gemini JSON payload");
  }
  return {
    aiSource: "gemini",
    action: parsed.action,
    reply: parsed.reply.trim(),
    summary: String(parsed.summary || "").trim() || "Interação processada via Gemini.",
  };
}

/**
 * Safely tests whether GEMINI_API_KEY is configured and reachable without exposing the key.
 */
export async function testGeminiConnection({ apiKey, model = "gemini-3.5-flash-lite" }) {
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      model,
      error: "GEMINI_API_KEY não configurada em automation/.env (usando simulador determinístico).",
    };
  }
  const started = Date.now();
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Responda apenas: OK" }] }],
        generationConfig: { maxOutputTokens: 10, temperature: 0 },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        model,
        latencyMs: Date.now() - started,
        error: `Gemini HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      configured: true,
      model,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      model,
      latencyMs: Date.now() - started,
      error: err.message,
    };
  }
}

export async function generateNegotiationDecision({
  db = null,
  lead,
  dossie,
  playbook,
  history,
  incomingText,
  geminiApiKey = "",
  geminiModel = "gemini-3.5-flash-lite",
  workspaceRoot = "",
}) {
  if (isOptOutMessage(incomingText, playbook)) {
    return {
      aiSource: "guardrail_opt_out",
      action: "opt_out",
      reply:
        "Entendido! Muito obrigado pela atenção e desculpe qualquer incômodo. Não enviarei mais mensagens por aqui. Desejo muito sucesso para vocês!",
      summary: `${lead.nome} solicitou encerramento/opt-out.`,
    };
  }

  const leadNiche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  if (leadNiche === "delivery") {
    if (isDeliveryHandoffTrigger(incomingText)) {
      return buildDeliveryHandoffDecision(lead, playbook, incomingText);
    }
    const publicUrl = resolvePublicDemoUrl(lead);
    if (publicUrl && !wasDemoUrlSent(history, publicUrl) && isDeliveryAcceptToSee(incomingText)) {
      return {
        aiSource: "guardrail_delivery_followup",
        action: "reply",
        reply: buildDeliveryFollowupReply(lead, playbook),
        summary: "Enviou o link público do cardápio digital explicando R$ 297 único sem mensalidade e sem comissão.",
      };
    }
  }

  if (geminiApiKey) {
    try {
      const llmDecision = await callGeminiNegotiator({
        lead,
        dossie,
        playbook,
        history,
        incomingText,
        apiKey: geminiApiKey,
        model: geminiModel,
        workspaceRoot,
      });
      const check = validateAgentReply(llmDecision.reply, playbook, incomingText);
      if (check.valid) {
        return llmDecision;
      }
      if (db) {
        addAuditLog(db, {
          level: "warn",
          category: "guardrail",
          lead_id: lead.id,
          message: `Resposta da IA bloqueada pelo guardrail: ${check.reason}`,
          details: { blockedReply: llmDecision.reply },
        });
      }
    } catch (err) {
      console.warn(`[negotiator] Gemini fallback for ${lead.id}:`, err.message);
    }
  }

  return runDeterministicSimulator({ lead, dossie, playbook, history, incomingText });
}

/**
 * Validates first-contact copywriter messages:
 * - Max 4 short paragraphs
 * - Written as Denny
 * - No URLs/links on the 1st cold message
 * - No plural/team greetings ("pessoal da", "equipe da", "equipe do", "galera")
 * - No city, bairro, or state names (outside the establishment's own official name)
 * - Barbearia: requires "paginas web" and forbids prices
 * - Delivery: requires cardapio + fee/commission/297 context, forbids invalid values
 */
export function validateCopywriterMessage(message, lead = {}) {
  const text = String(message ?? "").trim();
  if (!text) {
    return { valid: false, reason: "Mensagem vazia." };
  }

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length > 4) {
    return { valid: false, reason: `Excedeu o limite de 4 parágrafos (${paragraphs.length}).` };
  }

  if (/https?:\/\/|\/demos\/|\.pages\.dev/i.test(text)) {
    return { valid: false, reason: "Proibido enviar link na 1ª mensagem fria; envie apenas após a resposta do dono." };
  }

  const norm = stripAccents(text);
  if (!norm.includes("denny")) {
    return { valid: false, reason: "Mensagem precisa se apresentar como Denny." };
  }
  if (/\b(pessoal da|equipe da|equipe do|galera)\b/i.test(norm)) {
    return { valid: false, reason: "Saudação no plural/equipe proibida no 1º contato." };
  }

  const niche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  if (niche === "delivery") {
    if (!/cardapio/.test(norm)) {
      return { valid: false, reason: "Mensagem de delivery precisa mencionar cardápio digital." };
    }
    if (!/(taxa|aplicativo|comissao)/.test(norm)) {
      return { valid: false, reason: "Mensagem de delivery precisa destacar economia de taxa de aplicativo/comissão." };
    }
    if (/r\$\s*\d|\b(297|250|397)\b|desconto/i.test(norm)) {
      return { valid: false, reason: "Preço ou valor não pode ser citado na 1ª mensagem de delivery." };
    }
  } else if (niche === "landing") {
    if (!/(paginas?\s+web|pagina\s+profissional|landing\s+page)/.test(norm)) {
      return { valid: false, reason: "Mensagem de landing precisa mencionar criação de páginas web ou página profissional." };
    }
    if (/r\$\s*\d|\b(297|250|397)\b|mensalidade|desconto|pagamento unico|no pix/i.test(norm)) {
      return { valid: false, reason: "Preço ou valor não pode ser citado na 1ª mensagem de landing." };
    }
    if (/\b(barbearia|barbeiro|cortes|appbarber|trinks|cardapio|delivery|agendamento)\b/.test(norm)) {
      return { valid: false, reason: "Mensagem de landing não pode mencionar termos de barbearia, delivery ou agendamento." };
    }
    if (!hasValidLeadWhatsApp(lead) && /\bwhatsapp\b/.test(norm)) {
      return { valid: false, reason: "Mensagem de landing sem WhatsApp válido não pode prometer contato via WhatsApp." };
    }
  } else {
    if (!/paginas?\s+web/.test(norm)) {
      return { valid: false, reason: "Mensagem precisa mencionar criação de páginas web." };
    }
    if (/r\$\s*\d|\b(297|250|397)\b|mensalidade|desconto|pagamento unico|no pix/i.test(norm)) {
      return { valid: false, reason: "Preço ou valor não pode ser citado na 1ª mensagem de barbearia." };
    }
  }

  // Strip the shop's official name before checking location leakage (e.g. "Barbearia em Abreu e Lima-...")
  const shopNameNorm = stripAccents(lead?.nome || "");
  const textWithoutShopName = shopNameNorm ? norm.split(shopNameNorm).join(" ") : norm;

  const forbiddenLocations = [
    stripAccents(lead?.cidade || ""),
    stripAccents(lead?.bairro || ""),
    "indaiatuba",
    "campinas",
    "jundiai",
    "sao jose dos campos",
    "ribeirao preto",
    "sorocaba",
    "sao paulo",
  ].filter((loc) => loc && loc.length >= 3);

  for (const loc of forbiddenLocations) {
    const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(textWithoutShopName)) {
      return { valid: false, reason: `Proibido citar cidade/bairro/estado (${loc}) na 1ª mensagem.` };
    }
  }
  if (/\b(sp|pe)\b/i.test(textWithoutShopName)) {
    return { valid: false, reason: "Proibido citar sigla de estado (SP) na 1ª mensagem." };
  }

  return { valid: true, reason: null };
}

/**
 * Agente 3 (Copywriter): generates a personalized first-contact message using .agent/skills/copywriter.md
 * and optional Gemini API, falling back safely to deterministic buildPersonalizedProposal.
 */
export async function generateCopywriterMessage({
  db = null,
  lead,
  dossie = "",
  playbook = {},
  workspaceRoot = "",
  geminiApiKey = "",
  geminiModel = "gemini-3.5-flash-lite",
}) {
  const fallback = buildPersonalizedProposal(
    lead,
    dossie,
    playbook,
    lead?.proposal_package || "site_profissional",
    { db }
  );

  const niche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  if (niche === "delivery") {
    return { text: fallback, source: "template_delivery" };
  }

  if (!geminiApiKey) {
    return { text: fallback, source: "template_local" };
  }

  const isLanding = niche === "landing";
  const hasWa = hasValidLeadWhatsApp(lead);
  const landingSeg = isLanding ? LANDING_SEGMENT_COPY[detectLandingSegmentLocal(lead)] || LANDING_SEGMENT_COPY.geral : null;
  const copySkill = loadAgentSkill(workspaceRoot, "copywriter");
  const systemPrompt = isLanding
    ? [
        `Você é o Denny, especialista em criação de páginas web para prestadores de serviços locais (${landingSeg.label}), escrevendo a mensagem de primeiro contato.`,
        "REGRAS OBRIGATÓRIAS:",
        "1. Escreva sempre na 1ª pessoa do singular como Denny ('Olá, tudo bem? Meu nome é Denny.') e mencione criação de páginas web para negócios locais.",
        "2. PROIBIDO enviar qualquer link/URL na primeira mensagem fria.",
        "3. PROIBIDO citar nome de cidade, estado ou bairro na mensagem.",
        "4. PROIBIDO usar saudações no plural ou em nome de equipe como 'pessoal da', 'equipe da', 'equipe do Denny' ou 'galera'.",
        `5. Foque em ${landingSeg.focus} e captação de contatos/orçamentos. ${hasWa ? "" : "Não mencione nem prometa WhatsApp pois este lead não possui número válido."}`.trim(),
        "6. PROIBIDO mencionar barbearia, cortes, AppBarber, Trinks, cardápio, delivery ou agendamento.",
        "7. NUNCA mencione preços, valores (como R$ 297), descontos ou mensalidade na primeira mensagem. Máximo 4 parágrafos curtos.",
        copySkill ? `SKILL MODULAR (copywriter.md):\n${copySkill}` : "",
        'Responda EXCLUSIVAMENTE um JSON válido no formato: { "message": "..." }.',
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        "Você é o Denny, especialista em criação de páginas web para barbearias, escrevendo a mensagem de primeiro contato no WhatsApp.",
        "REGRAS OBRIGATÓRIAS:",
        "1. Escreva sempre na 1ª pessoa do singular como Denny ('Olá, tudo bem? Meu nome é Denny.') e diga explicitamente que trabalha com criação de páginas web focadas em trazer mais clientes para barbearias.",
        "2. PROIBIDO enviar qualquer link/URL na primeira mensagem fria.",
        "3. PROIBIDO citar nome de cidade, estado ou bairro na mensagem.",
        "4. PROIBIDO usar saudações no plural ou em nome de equipe como 'pessoal da', 'equipe da', 'equipe do Denny' ou 'galera' — fale sempre com educação diretamente no singular com o dono.",
        "5. Siga esta estrutura exata em no máximo 4 parágrafos curtos: (a) saudação singular como Denny -> (b) elogiar as avaliações no Google Maps e apontar a falta de um site ou link próprio de agendamento -> (c) explicar que trabalha com criação de páginas web e avisar que montou um rascunho gratuito com botão direto para o WhatsApp -> (d) pedir permissão para enviar o link sem compromisso.",
        "6. NUNCA mencione preços, valores (como R$ 297), descontos ou mensalidade na primeira mensagem.",
        "7. Aplique pequenas variações naturais de vocabulário entre um lead e outro para evitar mensagens idênticas no WhatsApp, mantendo o tom humano e educado.",
        copySkill ? `SKILL MODULAR (copywriter.md):\n${copySkill}` : "",
        'Responda EXCLUSIVAMENTE um JSON válido no formato: { "message": "..." }.',
      ]
        .filter(Boolean)
        .join("\n\n");

  const ratingInfo = lead?.rating ? `${lead.rating} estrelas (${lead.review_count || 0} avaliações)` : "ótimas avaliações públicas";
  const userPrompt = [
    `Nome do estabelecimento: ${lead?.nome || (isLanding ? "Empresa de Serviços" : "Barbearia")}`,
    `Nicho: ${isLanding ? `Prestador de Serviços (${landingSeg.label})` : "Barbearia"}`,
    `Avaliações no Google Maps: ${ratingInfo}`,
    "Lembrete: NÃO envie link/URL e NÃO cite cidade, bairro ou estado.",
  ].join("\n");

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      geminiModel || "gemini-2.5-flash"
    )}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": geminiApiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.55, responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(rawText);
    const candidate = String(parsed?.message || "").trim();
    if (!candidate) throw new Error("Empty copywriter message");
    const check = validateCopywriterMessage(candidate, lead);
    if (!check.valid) {
      if (db) {
        addAuditLog(db, {
          level: "warn",
          category: "guardrail",
          lead_id: lead.id,
          message: `Copywriter IA bloqueado pelo guardrail: ${check.reason}`,
        });
      }
      return { text: fallback, source: "template_local" };
    }
    return { text: candidate, source: "gemini" };
  } catch {
    return { text: fallback, source: "template_local" };
  }
}

/**
 * Regenerates proposal_text for all pending leads that have not been contacted yet.
 */
export async function refreshPendingProposals({ db, playbook = {}, config = {} }) {
  const rows = db
    .prepare(
      `SELECT *
         FROM leads
        WHERE proposal_status IN ('rascunho', 'pendente_aprovacao')
          AND outreach_count = 0
          AND opt_out = 0
        ORDER BY created_at ASC`
    )
    .all();

  const updated = [];
  for (const lead of rows) {
    const dossie = config?.rootDir ? loadLeadDossie(config.rootDir, lead) : "";
    const copyRes = await generateCopywriterMessage({
      db,
      lead,
      dossie,
      playbook,
      workspaceRoot: config?.rootDir || "",
      geminiApiKey: config?.geminiApiKey || "",
      geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
    });

    const row = updateLeadState(db, lead.id, {
      proposal_text: copyRes.text,
      copy_generated_at: new Date().toISOString(),
    });
    updated.push({
      id: lead.id,
      nome: lead.nome,
      source: copyRes.source,
      proposal_text: row.proposal_text,
    });
  }

  addAuditLog(db, {
    level: "info",
    category: "proposta",
    message: `Propostas pendentes atualizadas para o novo formato Denny (${updated.length} leads).`,
  });

  return {
    ok: true,
    updatedCount: updated.length,
    updated,
  };
}

/**
 * Sends the initial outreach (or permitted follow-up) enforcing global pause,
 * human proposal approval, opt-out, business hours, daily cap, follow-up cap, and cooldown.
 */
export async function startLeadOutreach({
  db,
  provider,
  playbook,
  workspaceRoot,
  leadId,
  force = false,
  skipCooldown = false,
}) {
  const settings = getAutomationSettings(db);
  if (settings.globalPaused) {
    return {
      ok: false,
      error: "automation_paused",
      message: settings.pausedReason || "Automação pausada globalmente.",
    };
  }

  const lead = getLeadById(db, leadId);
  if (!lead) {
    return { ok: false, error: "lead_not_found" };
  }
  if (!lead.whatsapp_digits) {
    return { ok: false, error: "missing_whatsapp" };
  }
  if (lead.opt_out) {
    return { ok: false, error: "lead_opted_out" };
  }
  if (lead.bot_paused) {
    return { ok: false, error: "bot_paused" };
  }

  const requireApproval = playbook?.guardrails?.aprovacao_humana_obrigatoria !== false;
  if (requireApproval && lead.proposal_status !== "aprovada") {
    return {
      ok: false,
      error: "proposal_not_approved",
      message: "Aprove a proposta deste estabelecimento antes de realizar o primeiro envio.",
    };
  }

  const maxFollowups = Number(playbook?.guardrails?.max_followups ?? 1);
  if (lead.outreach_count >= 1 + maxFollowups) {
    return {
      ok: false,
      error: "max_followups_reached",
      message: `Limite de contatos atingido (${lead.outreach_count}/${1 + maxFollowups}) para evitar insistência.`,
    };
  }

  const cooldownSec = Number(playbook?.guardrails?.intervalo_minimo_segundos_envio ?? 45);
  if (!skipCooldown && cooldownSec > 0) {
    const lastGlobalAt = getSetting(db, "last_global_outbound_at", "");
    const lastTs = Math.max(
      lead.last_outbound_at ? new Date(lead.last_outbound_at).getTime() : 0,
      lastGlobalAt ? new Date(lastGlobalAt).getTime() : 0
    );
    if (lastTs > 0) {
      const elapsedSec = (Date.now() - lastTs) / 1000;
      if (elapsedSec < cooldownSec) {
        const waitSec = Math.ceil(cooldownSec - elapsedSec);
        return {
          ok: false,
          error: "cooldown_active",
          waitSeconds: waitSec,
          message: `Trava anti-bloqueio global ativa: aguarde ${waitSec}s antes do próximo disparo.`,
        };
      }
    }
  }

  const limit = Number(playbook?.guardrails?.limite_novos_contatos_dia ?? 6);
  const tz = playbook?.guardrails?.timezone || "America/Sao_Paulo";
  if (!force) {
    if (!isWithinBusinessHours(playbook)) {
      return {
        ok: false,
        error: "outside_business_hours",
        message: "Fora do horário comercial configurado no playbook.",
      };
    }
    const todayCount = countOutreachToday(db, tz);
    if (lead.outreach_count === 0 && todayCount >= limit) {
      return {
        ok: false,
        error: "daily_limit_reached",
        message: `Limite diário atingido (${todayCount}/${limit} novos contatos hoje).`,
      };
    }
  }

  if (provider?.mode === "baileys" && provider?.allowRealSend === true) {
    const health = typeof provider.healthCheck === "function" ? await provider.healthCheck() : null;
    if (!health || health.state !== "open") {
      return {
        ok: false,
        statusCode: 409,
        error: "whatsapp_not_connected",
        message: "WhatsApp não conectado — abra Conectar QR Code e pareie antes de enviar.",
      };
    }
  }

  const dossie = loadLeadDossie(workspaceRoot, lead);
  const text = buildInitialOutreachMessage(lead, dossie, playbook);

  let sendRes;
  const maxErrors = Number(playbook?.guardrails?.circuit_breaker_max_erros ?? 3);
  try {
    sendRes = await provider.sendText(lead.whatsapp_digits, text);
    resetConsecutiveErrors(db);
  } catch (err) {
    const cb = recordSystemError(db, {
      category: "whatsapp_send",
      lead_id: lead.id,
      message: err.message,
      maxErrors,
    });
    return {
      ok: false,
      error: "provider_send_failed",
      message: `Falha ao enviar mensagem: ${err.message}`,
      circuitBreakerTripped: cb.tripped,
    };
  }

  const isSimulated = Boolean(sendRes?.simulatedGuard || !provider?.allowRealSend || provider?.mode === "mock");

  addMessage(db, {
    lead_id: lead.id,
    direction: "out",
    body: text,
    provider_msg_id: sendRes?.id ?? null,
    author: "agente_ia",
    simulated: isSimulated ? 1 : 0,
  });

  const now = new Date().toISOString();
  setSetting(db, "last_global_outbound_at", now);
  const isFollowup = lead.outreach_count > 0;
  const msgCost = Number(playbook?.custos_estimados?.por_conversa_ia_brl ?? 0.1);
  const outreachPatch = {
    stage: "aguardando_resposta",
    outreach_count: lead.outreach_count + 1,
    followup_count: isFollowup ? lead.followup_count + 1 : lead.followup_count,
    last_contact_at: now,
    last_outbound_at: now,
    estimated_cost_brl: Number((Number(lead.estimated_cost_brl || 0) + msgCost).toFixed(2)),
  };
  if (sendRes?.jid) {
    outreachPatch.whatsapp_jid = sendRes.jid;
    outreachPatch.whatsapp_verified = 1;
    syncResolvedWhatsAppToLeadsJson(workspaceRoot, {
      leadId: lead.id,
      jid: sendRes.jid,
      resolvedDigits: sendRes.resolvedDigits,
    });
  }
  const updated = updateLeadState(db, lead.id, outreachPatch);

  addAuditLog(db, {
    level: "info",
    category: "outreach",
    lead_id: lead.id,
    message: isSimulated
      ? isFollowup
        ? "Follow-up simulado (Modo Seguro)."
        : "1º contato simulado (Modo Seguro)."
      : isFollowup
        ? "Follow-up enviado."
        : "1º contato enviado.",
  });

  return {
    ok: true,
    simulated: isSimulated,
    lead: updated,
    text,
    providerResult: sendRes,
    message: isSimulated
      ? "Simulação registrada (Modo Seguro ativo — nenhuma mensagem real foi enviada ao WhatsApp)"
      : "Mensagem real enviada via WhatsApp!",
  };
}

const WA_BUSINESS_AUTOREPLY_PATTERNS = [
  /\bagradece\s+(?:o\s+|seu\s+)?contato\b/i,
  /\bagradecemos\s+(?:o\s+|seu\s+)?contato\b/i,
  /\bagradecemos\s+(?:a\s+|pela\s+|sua\s+)?preferencia\b/i,
  /\bobrigado\s+por\s+entrar\s+em\s+contato\b/i,
  /\batendemos\s+por\s+ordem\s+de\s+chegada\b/i,
  /\bem\s+breve\s+responderemos\b/i,
  /\bresponderemos\s+em\s+breve\b/i,
  /\bresponderemos\s+assim\s+que\s+possivel\b/i,
  /\bretornaremos\s+assim\s+que\s+possivel\b/i,
  /\bassim\s+que\s+possivel\s+(?:responderemos|retornaremos|atenderemos)\b/i,
  /\bretornaremos\s+em\s+breve\b/i,
  /\bja\s+vamos\s+(?:te|lhe)\s+atender\b/i,
  /\bno\s+momento\s+nao\s+podemos\s+responder\b/i,
  /\bnao\s+estamos\s+disponiveis\s+no\s+momento\b/i,
  /\bmensagem\s+automatica\b/i,
  /\bresposta\s+automatica\b/i,
  /\batendimento\s+automatico\b/i,
  /\b(?:para\s+(?:realizar|fazer)|faca)\s+(?:seu|o)\s+pedido\b[\s\S]*https?:\/\//i,
  /\bacesse\s+(?:o\s+|nosso\s+)?cardapio\b[\s\S]*https?:\/\//i,
  /\bseja\s+bem[- ]vind[oa]\b[\s\S]*(?:\bfaca\s+seu\s+pedido\b|\bacesse\s+(?:o\s+|nosso\s+)?cardapio\b|\bcupom\b|\bcashback\b)[\s\S]*https?:\/\//i,
  /(?:\bhorario\s+de\s+(?:atendimento|funcionamento)\b[\s\S]*\b(?:ola|bem[- ]vindo|agradec|atender|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|\b(?:ola|bem[- ]vindo|agradec|atender)\b[\s\S]*\bhorario\s+de\s+(?:atendimento|funcionamento)\b)/i,
];

export function isWhatsAppBusinessAutoReply(text = "") {
  const norm = String(text || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  if (!norm) return false;
  return WA_BUSINESS_AUTOREPLY_PATTERNS.some((re) => re.test(norm));
}

const CLOSING_ACK_RE =
  /^(?:muito\s+)?(?:obrigad[oa]|obg|valeu|vlw|show|combinado|tranquilo|perfeito|ok|okay|blz|beleza|tudo\s+bem|por\s+nada|imagina|ate\s+mais|boa\s+(?:semana|reabertura|noite|tarde)|otima\s+semana|bom\s+(?:dia|trabalho|descanso)|igualmente)(?:\s+(?:por\s+avisar|mesmo|pelo\s+contato|pela\s+atencao|pessoal|amigo|denny))?[\s!.,;:]*$/i;

export function isShortClosingOrEmojiOnly(text = "") {
  const raw = String(text || "").trim();
  if (!raw || raw.includes("?")) return false;
  // Remove emojis, pictographs, variation selectors, spaces and punctuation
  const withoutEmoji = raw.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\s!.,;:…~`'"()-]/gu, "");
  if (withoutEmoji.length === 0) return true;
  if (raw.length > 48) return false;
  const norm = raw
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, " ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return CLOSING_ACK_RE.test(norm);
}

/**
 * Processes an incoming WhatsApp message from a known lead and executes reply, opt-out, or handoff.
 */
export async function handleIncomingMessage({
  db,
  provider,
  playbook,
  config,
  workspaceRoot,
  incoming,
  postOutreachCooldownMs = null,
}) {
  const lead = findLeadByPhone(db, incoming.phone);
  if (!lead) {
    return { handled: false, reason: "unknown_number" };
  }

  // Security: only leads that already received an outbound commercial message
  // (which requires prior human approval) may trigger automatic replies, opt-out
  // handling or persistence of inbound text. Nothing is stored or sent otherwise.
  const hadContact = db
    .prepare("SELECT 1 AS ok FROM messages WHERE lead_id = ? AND direction = 'out' LIMIT 1")
    .get(lead.id);
  if (!hadContact) {
    addAuditLog(db, {
      level: "warn",
      category: "incoming_ignored_no_prior_contact",
      lead_id: lead.id,
      message: "Mensagem recebida ignorada: lead sem contato comercial previo enviado.",
    });
    return { handled: false, reason: "no_prior_contact", lead_id: lead.id };
  }

  const isAutoReplyText = isWhatsAppBusinessAutoReply(incoming.text);
  const priorInboundCount =
    db
      .prepare("SELECT COUNT(*) AS c FROM messages WHERE lead_id = ? AND direction = 'in' AND COALESCE(author, '') NOT IN ('Auto-resposta WhatsApp Business', 'cliente (cooldown)')")
      .get(lead.id)?.c || 0;

  const effectiveCooldownMs =
    typeof postOutreachCooldownMs === "number"
      ? postOutreachCooldownMs
      : provider?.mode !== "mock"
        ? 15000
        : 0;
  const lastOutTs = lead.last_outbound_at ? new Date(lead.last_outbound_at).getTime() : 0;
  const elapsedSinceOutreachMs = lastOutTs > 0 ? Date.now() - lastOutTs : Infinity;
  const inPostOutreachCooldown =
    effectiveCooldownMs > 0 && elapsedSinceOutreachMs >= 0 && elapsedSinceOutreachMs < effectiveCooldownMs;

  const isFirstAutoReply = priorInboundCount === 0 && isAutoReplyText;

  const saved = addMessage(db, {
    lead_id: lead.id,
    direction: "in",
    body: incoming.text,
    provider_msg_id: incoming.msgId ?? null,
    author: isFirstAutoReply || (inPostOutreachCooldown && isAutoReplyText)
      ? "Auto-resposta WhatsApp Business"
      : inPostOutreachCooldown
        ? "cliente (cooldown)"
        : "cliente",
  });

  if (!saved.inserted) {
    return { handled: false, reason: "duplicate_message", lead_id: lead.id };
  }

  if (inPostOutreachCooldown) {
    addAuditLog(db, {
      level: "info",
      category: "incoming_ignored_post_outreach_cooldown",
      lead_id: lead.id,
      message: `Mensagem recebida em ${Math.round(elapsedSinceOutreachMs)}ms após 1º contato (< ${effectiveCooldownMs}ms): registrada sem acionar IA.`,
    });
    return {
      handled: false,
      reason: "post_outreach_cooldown",
      isAutoReply: isAutoReplyText,
      lead_id: lead.id,
    };
  }

  if (isFirstAutoReply) {
    addAuditLog(db, {
      level: "info",
      category: "incoming_ignored_wa_business_autoreply",
      lead_id: lead.id,
      message: "Auto-resposta do WhatsApp Business detectada na 1ª resposta: registrada no histórico sem acionar IA.",
    });
    return {
      handled: false,
      reason: "whatsapp_business_autoreply",
      isAutoReply: true,
      lead_id: lead.id,
    };
  }

  const settings = getAutomationSettings(db);
  if (settings.globalPaused) {
    return { handled: false, reason: "automation_paused", lead_id: lead.id };
  }

  if (lead.opt_out) {
    return { handled: false, reason: "lead_opted_out", lead_id: lead.id };
  }
  if (lead.bot_paused) {
    return { handled: false, reason: "bot_paused", lead_id: lead.id };
  }

  const dossie = loadLeadDossie(workspaceRoot, lead);
  const history = getMessages(db, lead.id, 30);

  const decision = await generateNegotiationDecision({
    db,
    lead,
    dossie,
    playbook,
    history,
    incomingText: incoming.text,
    geminiApiKey: config?.geminiApiKey || "",
    geminiModel: config?.geminiModel || "gemini-3.5-flash-lite",
    workspaceRoot,
  });

  let sendRes;
  const maxErrors = Number(playbook?.guardrails?.circuit_breaker_max_erros ?? 3);
  try {
    sendRes = await provider.sendText(lead.whatsapp_digits, decision.reply);
    resetConsecutiveErrors(db);
    if (sendRes?.jid) {
      updateLeadState(db, lead.id, { whatsapp_jid: sendRes.jid, whatsapp_verified: 1 });
      syncResolvedWhatsAppToLeadsJson(workspaceRoot, {
        leadId: lead.id,
        jid: sendRes.jid,
        resolvedDigits: sendRes.resolvedDigits,
      });
    }
  } catch (err) {
    const cb = recordSystemError(db, {
      category: "whatsapp_reply",
      lead_id: lead.id,
      message: err.message,
      maxErrors,
    });
    return {
      handled: false,
      reason: "provider_send_failed",
      error: err.message,
      circuitBreakerTripped: cb.tripped,
      lead_id: lead.id,
    };
  }

  addMessage(db, {
    lead_id: lead.id,
    direction: "out",
    body: decision.reply,
    provider_msg_id: sendRes?.id ?? null,
    author: decision.aiSource === "gemini" ? "agente_ia (gemini)" : "agente_ia (simulador)",
  });

  const now = new Date().toISOString();
  const aiCost = Number(playbook?.custos_estimados?.por_conversa_ia_brl ?? 0.1);
  const nextCost = Number((Number(lead.estimated_cost_brl || 0) + aiCost).toFixed(2));

  if (decision.action === "opt_out") {
    const updated = updateLeadState(db, lead.id, {
      opt_out: true,
      bot_paused: true,
      stage: "encerrado_sem_acordo",
      closed_outcome: "sem_interesse",
      closed_at: now,
      last_contact_at: now,
      last_outbound_at: now,
      estimated_cost_brl: nextCost,
    });
    addToBlocklist(db, {
      whatsapp_digits: lead.whatsapp_digits,
      place_id: lead.place_id,
      slug: lead.id,
      nome: lead.nome,
      reason: "opt_out_cliente",
    });
    addAuditLog(db, {
      level: "info",
      category: "opt_out",
      lead_id: lead.id,
      message: "Cliente recusou contato; bloqueado automaticamente na blocklist.",
    });
    return {
      handled: true,
      action: "opt_out",
      lead: updated,
      reply: decision.reply,
    };
  }

  if (decision.action === "handoff") {
    const updated = updateLeadState(db, lead.id, {
      bot_paused: true,
      stage: "handoff_fechamento",
      last_contact_at: now,
      last_outbound_at: now,
      estimated_cost_brl: nextCost,
    });
    const handoff = createHandoff(db, {
      lead_id: lead.id,
      reason: "fechamento_ou_ajuste",
      summary: decision.summary,
    });

    const handoffDigits = normalizeBrPhone(config?.handoffWhatsApp || "");
    const canSendHandoffAlert =
      !settings.globalPaused && (provider.mode === "mock" || Boolean(provider.allowRealSend));
    if (handoffDigits && canSendHandoffAlert) {
      const alertLines = [
        `[HANDOFF SITE-DENNY] ${lead.nome}`,
        `WhatsApp do lead: https://wa.me/${lead.whatsapp_digits}`,
        lead.demo_url ? `Site demo: ${lead.demo_url}` : "Site demo: pendente de URL publica",
        `Resumo: ${decision.summary}`,
        `IA pausada automaticamente para voce finalizar.`,
      ];
      try {
        await provider.sendText(handoffDigits, alertLines.join("\n"));
      } catch (err) {
        addAuditLog(db, {
          level: "warn",
          category: "handoff_notify",
          lead_id: lead.id,
          message: `Falha ao notificar handoff: ${err.message}`,
        });
      }
    } else if (handoffDigits) {
      addAuditLog(db, {
        level: "info",
        category: "handoff_notify_skipped",
        lead_id: lead.id,
        message: "Alerta de handoff nao enviado (pausa global ou ALLOW_REAL_WHATSAPP_SEND=false); handoff preservado.",
      });
    }

    addAuditLog(db, {
      level: "info",
      category: "handoff",
      lead_id: lead.id,
      message: `Handoff criado: ${decision.summary}`,
    });

    return {
      handled: true,
      action: "handoff",
      lead: updated,
      handoff,
      reply: decision.reply,
    };
  }

  const updated = updateLeadState(db, lead.id, {
    stage: "em_negociacao",
    last_contact_at: now,
    last_outbound_at: now,
    estimated_cost_brl: nextCost,
  });

  return {
    handled: true,
    action: "reply",
    lead: updated,
    reply: decision.reply,
  };
}

/**
 * Allows the human operator to take over a conversation, pausing AI and sending a manual reply.
 */
export async function sendManualMessage({
  db,
  provider,
  playbook = {},
  leadId,
  text,
  author = "Denny",
  workspaceRoot = "",
}) {
  const settings = getAutomationSettings(db);
  if (settings.globalPaused) {
    return {
      ok: false,
      statusCode: 423,
      error: "automation_paused",
      message: settings.pausedReason || "Automação pausada globalmente.",
    };
  }

  const lead = getLeadById(db, leadId);
  if (!lead) return { ok: false, error: "lead_not_found" };
  if (!lead.whatsapp_digits) return { ok: false, error: "missing_whatsapp" };
  if (lead.opt_out) return { ok: false, error: "lead_opted_out" };
  if (isBlocklisted(db, { phone: lead.whatsapp_digits, place_id: lead.place_id, slug: lead.id })) {
    return { ok: false, error: "lead_blocklisted", message: "Lead está na blocklist permanente." };
  }

  // Differentiate human reply to an initiated conversation vs. 1st commercial contact
  const hadOutbound = Boolean(
    db.prepare("SELECT 1 AS ok FROM messages WHERE lead_id = ? AND direction = 'out' LIMIT 1").get(lead.id)
  );
  const requireApproval = playbook?.guardrails?.aprovacao_humana_obrigatoria !== false;
  if (!hadOutbound && requireApproval && lead.proposal_status !== "aprovada") {
    return {
      ok: false,
      error: "proposal_not_approved",
      message: "Aprove a proposta deste estabelecimento antes de iniciar o primeiro contato manual.",
    };
  }

  const cleanText = String(text ?? "").trim();
  if (!cleanText) return { ok: false, error: "missing_text" };

  if (provider?.mode !== "mock" && !provider?.allowRealSend) {
    addAuditLog(db, {
      level: "warn",
      category: "manual_reply_blocked",
      lead_id: lead.id,
      message: "Envio manual bloqueado: ALLOW_REAL_WHATSAPP_SEND=false.",
    });
    return {
      ok: false,
      blocked: true,
      simulated: true,
      error: "real_send_disabled",
      message: "Envio real bloqueado (ALLOW_REAL_WHATSAPP_SEND=false). Nenhuma mensagem enviada.",
    };
  }

  if (provider?.mode === "baileys" && provider?.allowRealSend === true) {
    const health = typeof provider.healthCheck === "function" ? await provider.healthCheck() : null;
    if (!health || health.state !== "open") {
      return {
        ok: false,
        statusCode: 409,
        error: "whatsapp_not_connected",
        message: "WhatsApp não conectado — abra Conectar QR Code e pareie antes de enviar.",
      };
    }
  }

  const sendRes = await provider.sendText(lead.whatsapp_digits, cleanText);
  if (sendRes?.simulatedGuard) {
    return {
      ok: false,
      blocked: true,
      simulated: true,
      error: "real_send_disabled",
      message: sendRes.message || "Envio real bloqueado (ALLOW_REAL_WHATSAPP_SEND=false).",
    };
  }
  const isManualSimulated = Boolean(!provider?.allowRealSend || provider?.mode === "mock");
  addMessage(db, {
    lead_id: lead.id,
    direction: "out",
    body: cleanText,
    provider_msg_id: sendRes?.id ?? null,
    author,
    simulated: isManualSimulated ? 1 : 0,
  });

  const now = new Date().toISOString();
  const manualPatch = {
    bot_paused: true,
    stage: lead.stage === "qualificado" || lead.stage === "site_pronto" ? "em_negociacao" : lead.stage,
    last_contact_at: now,
    last_outbound_at: now,
  };
  if (sendRes?.jid) {
    manualPatch.whatsapp_jid = sendRes.jid;
    manualPatch.whatsapp_verified = 1;
    syncResolvedWhatsAppToLeadsJson(workspaceRoot, {
      leadId: lead.id,
      jid: sendRes.jid,
      resolvedDigits: sendRes.resolvedDigits,
    });
  }
  const updated = updateLeadState(db, lead.id, manualPatch);

  addAuditLog(db, {
    level: "info",
    category: "manual_takeover",
    lead_id: lead.id,
    message: `Resposta manual enviada por ${author}; IA pausada.`,
  });

  return {
    ok: true,
    simulated: isManualSimulated,
    lead: updated,
    text: cleanText,
    providerResult: sendRes,
    message: isManualSimulated
      ? "Simulação registrada (Modo Seguro ativo — nenhuma mensagem real foi enviada ao WhatsApp)"
      : "Mensagem manual enviada via WhatsApp!",
  };
}

/**
 * Records the final commercial outcome (sale closed, no interest, or no response).
 */
export function closeLeadOutcome({ db, leadId, outcome, valueBrl = null, notes = "" }) {
  const lead = getLeadById(db, leadId);
  if (!lead) return { ok: false, error: "lead_not_found" };

  const now = new Date().toISOString();
  if (outcome === "venda_concluida") {
    const numVal = Number(valueBrl);
    const updated = updateLeadState(db, leadId, {
      stage: "venda_concluida",
      closed_outcome: "venda_concluida",
      closed_at: now,
      bot_paused: true,
      negotiated_value_brl: Number.isFinite(numVal) && numVal > 0 ? numVal : lead.negotiated_value_brl ?? 297,
      notes: notes || lead.notes,
    });
    resolveHandoff(db, leadId, "venda_concluida");
    addAuditLog(db, {
      level: "info",
      category: "venda",
      lead_id: leadId,
      message: `Venda concluída registrada (R$ ${updated.negotiated_value_brl}).`,
    });
    return { ok: true, lead: updated };
  }

  if (outcome === "sem_interesse") {
    const updated = updateLeadState(db, leadId, {
      stage: "encerrado_sem_acordo",
      closed_outcome: "sem_interesse",
      closed_at: now,
      opt_out: true,
      bot_paused: true,
      notes: notes || lead.notes,
    });
    addToBlocklist(db, {
      whatsapp_digits: lead.whatsapp_digits,
      place_id: lead.place_id,
      slug: lead.id,
      nome: lead.nome,
      reason: notes || "sem_interesse_manual",
    });
    resolveHandoff(db, leadId, "sem_interesse");
    addAuditLog(db, {
      level: "info",
      category: "opt_out",
      lead_id: leadId,
      message: "Lead encerrado sem interesse e adicionado à blocklist.",
    });
    return { ok: true, lead: updated };
  }

  const updated = updateLeadState(db, leadId, {
    stage: "encerrado_sem_acordo",
    closed_outcome: "sem_resposta",
    closed_at: now,
    bot_paused: true,
    notes: notes || lead.notes,
  });
  resolveHandoff(db, leadId, "sem_resposta");
  addAuditLog(db, {
    level: "info",
    category: "encerramento",
    lead_id: leadId,
    message: "Lead encerrado por ausência de resposta.",
  });
  return { ok: true, lead: updated };
}

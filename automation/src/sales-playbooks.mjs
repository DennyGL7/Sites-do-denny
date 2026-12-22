/**
 * Playbooks comerciais em 1ª pessoa (persona: Denny) para os 4 pilares do site-denny.
 * REGRA ABSOLUTA: nunca mencionar IA, bot, atendente virtual ou "vou passar pro Denny".
 */

export const PRICING_POLICY = Object.freeze({
  anchorBrl: 297,
  floorPixBrl: 250,
  splitAllowed: "50% para iniciar e 50% só na entrega final aprovada",
  toneRules: "Escreva como no WhatsApp: direto, leve e sem textão.",
  firstPriceRule: "R$ 297 pagamento único (sem mensalidade nem comissão por pedido). Apenas se houver objeção real de preço, pode descer até o piso de R$ 250 no Pix à vista.",
  geoTransparencyRule: "Você é de Pernambuco (DDD 81) e atende o Brasil todo online. Só mencione isso se o cliente perguntar ou demonstrar desconfiança sobre cidade/DDD.",
  proofRule: "Use apenas a prévia exclusiva do próprio cliente; não prometa portfólio de terceiros.",
  tacticalEmpathyRule: [
    "Você é o Denny, criador de sites e cardápios digitais, conversando no WhatsApp com o dono de um negócio local.",
    "Seu objetivo é negociar e fechar a venda de forma natural, inteligente e segura — como uma pessoa experiente que confia no próprio trabalho e não está desesperada para vender.",
    "Leia todo o histórico e o tom do cliente antes de responder. Você tem liberdade para decidir como conduzir a conversa:",
    "- Se for uma dúvida simples, apenas responda bem e dê espaço.",
    "- Se houver objeção ou resistência real, use seu julgamento (empatia, perspectiva de perda/ganho, perguntas abertas quando fizer sentido) para ajudar o cliente a enxergar valor.",
    "- Se o cliente não quiser ou pedir para parar, encerre com educação e pause imediatamente.",
    "Escreva como no WhatsApp: direto, leve e sem textão.",
  ].join("\n"),
});

export const SALES_PLAYBOOKS = {
  barbearia: {
    id: "barbearia",
    label: "Barbearias",
    valueProp:
      "site rápido feito pra barbearia com tabela de serviços, fotos reais, horários e botão direto pro WhatsApp (ou link do AppBarber se já usar).",
    outreach: {
      whatsapp_only:
        "Fala, pessoal da {{nome}}! Montei uma prévia do site de vocês com serviços e agendamento direto no WhatsApp.\nDá uma olhada e me diz o que achou da cara dele 👇{{linkLine}}",
      booking_app:
        "Fala, pessoal da {{nome}}! Vi que vocês já usam app de agendamento, então montei uma prévia do site próprio de vocês já ligado no link da agenda.\nO que vocês acharam do visual? 👇{{linkLine}}",
    },
    objections: {
      ja_tenho_insta:
        "Instagram ajuda demais a mostrar o corte, mas o site organiza tudo em 1 link só (valores, endereço e botão direto pra agendar) e aparece melhor no Google quando alguém procura barbearia no bairro.",
      ja_uso_app:
        "Ótimo! O site não substitui o app — ele funciona como vitrine da marca no Google e manda o cliente direto pro seu link de agendamento ou WhatsApp.",
      sem_tempo:
        "Eu monto tudo a partir das fotos e infos que já estão públicas. Você só olha a prévia pronta e me diz o que quer ajustar.",
      preco:
        "O valor é R$ 297 em pagamento único (sem mensalidade e sem comissão). Para começar a personalização, trabalhamos com 50% na aprovação e 50% na entrega final.",
      desconto:
        "Entendo. Fechando à vista no Pix, consigo fazer por R$ 250 em pagamento único (sem mensalidade e sem comissão). Também podemos seguir com 50% na aprovação e 50% na entrega final.",
    },
    followups: {
      "24h":
        "Fala! Conseguiu dar uma olhada na prévia que montei pra {{nome}}? {{link}} — qualquer ajuste de foto ou valor faço rápido por aqui.",
      "72h":
        "Passando só pra encerrar por aqui sem te encher: o link da prévia de {{nome}} fica salvo comigo se quiser ativar depois. Bom trabalho aí!",
    },
  },
  comida: {
    id: "comida",
    label: "Comida & Delivery",
    valueProp:
      "cardápio digital próprio com pedido direto no WhatsApp, sem comissão por pedido e sem o cliente se perder em aplicativo de terceiro.",
    outreach: {
      whatsapp_only:
        "Oi, pessoal da {{nome}}! Preparei uma prévia de uma página para vocês, reunindo fotos, horários, endereço e cardápio com pedido pronto direto no WhatsApp.\n\nA ideia é ter um link único da {{nome}} para colocar na bio do Instagram e no Perfil da Empresa no Google, facilitando o pedido no celular.\n\nVocês veem utilidade em ter algo assim? 👇{{linkLine}}",
      marketplace:
        "Oi, pessoal da {{nome}}! Preparei uma prévia de uma página própria para vocês, reunindo fotos, horários e endereço, com pedido direto no WhatsApp — complementar ao app e sem comissão nossa sobre as vendas.\n\nA ideia é ter um link único da {{nome}} para colocar na bio do Instagram e no Perfil da Empresa no Google.\n\nVocês veem utilidade em ter algo assim? 👇{{linkLine}}",
      online_menu:
        "Oi, pessoal da {{nome}}! Preparei uma prévia de uma página para vocês, reunindo fotos, horários e endereço, com acesso direto aos pedidos pelo {{plataforma}} ou pelo WhatsApp.\n\nA ideia é ter um link único da {{nome}} para colocar na bio do Instagram e no Perfil da Empresa no Google, sem precisar mudar o sistema de pedidos que vocês já utilizam.\n\nVocês veem utilidade em ter algo assim? 👇{{linkLine}}",
    },
    upsell_maintenance: {
      enabled: true,
      obrigatorio: false,
      avulso: {
        preco_brl: 30,
        descricao: "R$ 30 por pedido de alteração individual.",
      },
      plano_mensal: {
        preco_brl: 50,
        limite_pedidos_mes: 7,
        acumulativo: false,
        descricao: "R$ 50/mês (opcional), com até 7 pedidos de alteração por mês (não acumulativos).",
      },
      escopo: "Troca de preços, adição/remoção/pausa de itens e troca de fotos enviadas pelo WhatsApp, sem mudança de layout.",
      argumento_valor: "A partir de 2 alterações no mês, o plano opcional de R$ 50 já compensa mais do que o avulso de R$ 30.",
    },
    objections: {
      ja_uso_ifood:
        "O iFood traz cliente novo, mas come parte boa da margem. O cardápio próprio é pra quem já te conhece pedir direto no seu WhatsApp sem pagar taxa em cada pedido.",
      preco:
        "É R$ 297 pagamento único, sem taxa por pedido nem mensalidade obrigatória. Trabalhamos com 50% na aprovação para começar a personalização e 50% na entrega final.",
      desconto:
        "Entendo. Se fechar à vista no Pix, consigo fazer por R$ 250 em pagamento único (sem taxa por pedido e sem mensalidade obrigatória). Se preferir, também fazemos 50% na aprovação e 50% na entrega final.",
      alteracao_cardapio:
        "O plano mensal opcional de R$ 50/mês (ou R$ 30 avulso por alteração) cobre até 7 pedidos de atualização no cardápio — troca de preços, adição/remoção/pausa de itens e troca de fotos pelo WhatsApp (não acumulativos). Ele não cobre mudança de cor ou redesenho completo do layout; isso seria um ajuste ou projeto à parte. A partir de 2 alterações no mês, o plano de R$ 50 já compensa mais que o avulso.",
      sem_tempo:
        "Já deixei a estrutura pronta com o estilo da casa. Você só confere os sabores e preços na prévia e eu ajusto tudo antes de colocar no ar.",
    },
    followups: {
      "24h":
        "Oi, pessoal! Passando só para saber se conseguiram dar uma olhada na demonstração que preparei para a {{nome}}. {{link}}\n\nA ideia é justamente oferecer um link único com fotos, horários e endereço, sem precisar mudar a forma como vocês já recebem os pedidos. Fico à disposição se tiverem alguma dúvida!",
      "72h":
        "Vou deixar a prévia da {{nome}} salva aqui pra não incomodar. Se fizer sentido ativar mais pra frente, é só me chamar por aqui!",
    },
  },
  automotivo: {
    id: "automotivo",
    label: "Estética Automotiva",
    valueProp:
      "vitrine profissional com pacotes por porte do veículo, fotos de antes/depois, serviços e orçamento rápido no WhatsApp.",
    objections: {
      preco:
        "O investimento é R$ 297 pagamento único (sem mensalidade e sem comissão). Trabalhamos com 50% na aprovação para começar a personalização e 50% na entrega final.",
      desconto:
        "Entendo. Fechando à vista no Pix, consigo fazer por R$ 250 em pagamento único. Também podemos fazer 50% na aprovação e 50% na entrega final.",
      ja_tenho_insta:
        "O Instagram é ótimo pro portfólio, mas o site fecha mais orçamento porque organiza pacotes, endereço e botão direto pro WhatsApp pra quem pesquisa no Google.",
      sem_tempo:
        "Você não precisa parar o pátio: eu monto a prévia com base no seu trabalho e você só aprova ou pede ajustes pelo WhatsApp.",
    },
    followups: {
      "24h":
        "Fala! Conseguiu abrir a prévia da página de {{nome}}? {{link}} — montei destacando seus serviços pra facilitar o pedido de orçamento.",
      "72h":
        "Deixando a prévia de {{nome}} guardada aqui sem te atrapalhar no corre. Se quiser colocar no ar quando tiver um tempo, só dar um toque!",
    },
  },
  "estetica-feminina": {
    id: "estetica-feminina",
    label: "Estética Feminina",
    valueProp:
      "página elegante e leve pra celular com apresentação dos protocolos, equipe, avaliações e agendamento direto no WhatsApp.",
    objections: {
      preco:
        "Fica R$ 297 em pagamento único, sem mensalidade e sem comissão. Trabalhamos com 50% na aprovação para começar a personalização e 50% na entrega final.",
      desconto:
        "Entendo. Se fechar à vista no Pix, consigo fazer por R$ 250 em pagamento único. Também podemos seguir com 50% na aprovação e 50% na entrega final.",
      ja_tenho_insta:
        "O Instagram encanta, e o site completa passando ainda mais confiança pra quem busca a clínica no Google — com protocolos claros e botão direto de agendamento.",
      sem_tempo:
        "Eu deixo tudo pré-montado pra você não perder tempo. Você só olha a prévia no celular e me diz o que quiser trocar.",
    },
    followups: {
      "24h":
        "Oi! Conseguiu ver a prévia que preparei pra {{nome}}? {{link}} — pensei num visual limpo que valoriza bem os protocolos no celular.",
      "72h":
        "Passando só pra não deixar pendente: vou manter a prévia de {{nome}} salva aqui. Quando quiser ativar, é só me chamar!",
    },
  },
};

export function normalizePlaybookNiche(raw) {
  const s = String(raw || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  if (["comida", "food", "delivery", "hamburgueria", "pizzaria", "sushi", "restaurante", "marmitaria", "acai", "confeitaria"].includes(s)) return "comida";
  if (["automotivo", "auto", "estetica-automotiva", "oficina", "oficina-mecanica", "lavagem-automotiva", "som-acessorios"].includes(s)) return "automotivo";
  if (["estetica-feminina", "beauty", "clinica-estetica", "esteticista", "manicure-nail", "cilios-sobrancelhas", "salao-feminino"].includes(s)) return "estetica-feminina";
  return "barbearia";
}

export function getSalesPlaybook(niche) {
  return SALES_PLAYBOOKS[normalizePlaybookNiche(niche)] || SALES_PLAYBOOKS.barbearia;
}

export function renderFollowupText(playbook, type, { nome = "", link = "" } = {}) {
  const key = type === "72h" || type === "48h" ? "72h" : "24h";
  const tpl = playbook?.followups?.[key] || SALES_PLAYBOOKS.barbearia.followups[key];
  return tpl
    .replace(/\{\{\s*nome\s*\}\}/gi, String(nome || "sua empresa"))
    .replace(/\{\{\s*link\s*\}\}/gi, String(link || "").trim());
}

const MARKETPLACE_RE = /(ifood|rappi|99food|uber\s*eats)/i;
const ONLINE_MENU_RE = /(goomer|anota\.?ai|cardapioweb|cardápio\s*web|olaclick|pedir\.to|instadelivery|brendi|saipos|neemo|deliverymuch|aiqfome|jotaja|menudino)/i;
const BOOKING_APP_RE = /(appbarber|trinks|belasis|gendo|avec|booksy|agendapro)/i;

/**
 * Classifica o canal atual do lead (usado no 1º contato curto com o card real).
 * Comida: `whatsapp_only` | `marketplace` | `online_menu`
 * Barbearia: `whatsapp_only` | `booking_app`
 */
export function detectOutreachScenario({ niche = "", orderUrl = "", appbarberUrl = "", notes = "", bio = "" } = {}) {
  const normalizedNiche = normalizePlaybookNiche(niche);
  const probe = [orderUrl, appbarberUrl, notes, bio].filter(Boolean).join(" ");

  if (normalizedNiche === "comida") {
    if (ONLINE_MENU_RE.test(probe)) return "online_menu";
    if (MARKETPLACE_RE.test(probe)) return "marketplace";
    if (orderUrl && /^https?:\/\//i.test(String(orderUrl).trim()) && !/wa\.me|whatsapp\.com/i.test(String(orderUrl))) {
      return "online_menu";
    }
    return "whatsapp_only";
  }

  if (normalizedNiche === "barbearia") {
    if (appbarberUrl || BOOKING_APP_RE.test(probe)) return "booking_app";
    return "whatsapp_only";
  }

  return "whatsapp_only";
}

const PLATFORM_NAME_RULES = [
  { re: /goomer/i, label: "Goomer" },
  { re: /anota\.?ai/i, label: "Anota AI" },
  { re: /cardapioweb|cardápio\s*web/i, label: "Cardápio Web" },
  { re: /olaclick|pedir\.to/i, label: "OlaClick" },
  { re: /instadelivery/i, label: "InstaDelivery" },
  { re: /brendi/i, label: "Brendi" },
  { re: /saipos/i, label: "Saipos" },
  { re: /neemo/i, label: "Neemo" },
  { re: /deliverymuch/i, label: "Delivery Much" },
  { re: /aiqfome/i, label: "aiqfome" },
  { re: /jotaja/i, label: "Jotajá" },
  { re: /menudino/i, label: "MenuDino" },
  { re: /ifood/i, label: "iFood" },
  { re: /rappi/i, label: "Rappi" },
  { re: /99food/i, label: "99Food" },
];

export function detectFoodPlatformLabel(probe = "") {
  const s = String(probe || "");
  for (const rule of PLATFORM_NAME_RULES) {
    if (rule.re.test(s)) return rule.label;
  }
  return "cardápio online";
}

const SEO_SUFFIX_HINT_RE =
  /\b(?:hamburgueria|pizzaria|sushi|temakeria|lanchonete|churrascaria|doceria|confeitaria|delivery|restaurante|barbearia|barber|salao|estetica|studio|eletrica|eletricista|climatizacao|indaiatuba|campinas|jundiai|sorocaba|ribeirao\s+preto|sao\s+jose|ltda|eireli|me|sp)\b/i;

export function cleanBusinessDisplayName(rawName = "") {
  const original = String(rawName || "").trim();
  if (!original) return "sua empresa";
  const parts = original.split(/\s+[-–—|]\s+/);
  if (parts.length <= 1) return original;
  const kept = [parts[0].trim()];
  for (let i = 1; i < parts.length; i += 1) {
    const seg = parts[i].trim();
    if (!seg) continue;
    const normSeg = seg.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    if (SEO_SUFFIX_HINT_RE.test(normSeg)) {
      break;
    }
    kept.push(seg);
  }
  const cleaned = kept.join(" - ").trim();
  return cleaned.length >= 3 ? cleaned : original;
}

/**
 * Renderiza a abertura padrão aprovada (+ link opcional em linha separada)
 * para ser enviada junto com o `card-whatsapp-*.png`.
 */
export function buildFirstContactMessage({
  niche = "barbearia",
  nome = "sua empresa",
  link = "",
  orderUrl = "",
  appbarberUrl = "",
  notes = "",
  bio = "",
  scenario = "",
  platformLabel = "",
} = {}) {
  const playbook = getSalesPlaybook(niche);
  const detectedScenario =
    scenario || detectOutreachScenario({ niche, orderUrl, appbarberUrl, notes, bio });
  const tpl =
    playbook?.outreach?.[detectedScenario] ||
    playbook?.outreach?.whatsapp_only ||
    "Oi, pessoal da {{nome}}! Preparei uma prévia de uma página para vocês.\n\nVocês veem utilidade em ter algo assim? 👇{{linkLine}}";

  const resolvedPlatform =
    platformLabel || detectFoodPlatformLabel([orderUrl, notes, bio].filter(Boolean).join(" "));
  const cleanLink = String(link || "").trim();
  const linkLine = cleanLink && /^https?:\/\//i.test(cleanLink) ? `\n${cleanLink}` : "";
  const displayName = cleanBusinessDisplayName(nome);

  return {
    niche: playbook.id,
    scenario: detectedScenario,
    platformLabel: resolvedPlatform,
    message: tpl
      .replace(/\{\{\s*nome\s*\}\}/gi, displayName)
      .replace(/\{\{\s*plataforma\s*\}\}/gi, resolvedPlatform)
      .replace(/\{\{\s*linkLine\s*\}\}/gi, linkLine)
      .replace(/\{\{\s*link\s*\}\}/gi, cleanLink),
  };
}

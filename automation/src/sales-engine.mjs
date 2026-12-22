import { getSalesPlaybook, normalizePlaybookNiche, PRICING_POLICY } from "./sales-playbooks.mjs";

const AI_LEAK_RE = /\b(sou\s+(um[a]?\s+)?(ia|bot|rob[oô]|assistente\s+virtual)|intelig[êe]ncia\s+artificial|vou\s+(passar|transferir|chamar)\s+(pro|para\s+o)\s+denny|atendente\s+virtual|atendimento\s+autom[aá]tico)\b/i;

const OPTOUT_RE = /\b(n[aã]o\s+tenho\s+interesse|n[aã]o\s+quero(\s+mais)?|pode\s+parar|para\s+de\s+(me\s+)?mandar|n[aã]o\s+mande\s+mais|me\s+tira\s+da\s+lista|remover\s+meu\s+n[uú]mero|bloque(ar|ei)|stop)\b/i;

const SKEPTIC_QUESTION_RE = /(\?|golpe|como\s+assim|n[aã]o\s+pedi|quem\s+[eé]\s+voc[eê]|confi[aá]vel|verdade)/i;

const PRICE_QUESTION_RE = /\b(quanto\s+(custa|fica|sai|[eé])|qual\s+(o\s+)?(valor|pre[çc]o)|tabela\s+de\s+pre[çc]o|passa\s+o\s+valor|manda\s+o\s+valor|tem\s+mensalidade|cobra\s+mensal)\b/i;

const DISCOUNT_ASK_RE = /\b(desconto|mais\s+barato|melhorar\s+(esse\s+)?valor|abaixa|faz\s+por|consegue\s+fazer|t[aá]\s+caro|achei\s+caro)\b/i;

const ACCEPT_CLOSING_RE = /\b(fechamos|fechou|quero\s+fechar|pode\s+fechar|manda\s+o\s+pix|qual\s+a\s+chave\s+pix|bora\s+fechar|vou\s+querer|aceito\s+o\s+valor|aceito\s+297|aceito\s+250|pode\s+fazer\s+por\s+297|pode\s+fazer\s+por\s+250|vamos\s+fechar|quero\s+ativar|quero\s+contratar)\b/i;

const UNSUPPORTED_TERMS_RE = /\b(100%\s*p[oó]s[- ]?pago|s[oó]\s+pago\s+depois\s+de\s+pronto|pagar\s+tudo\s+depois|parcela(r|do|mento)?\s+em\s+\d+\s*x|12\s*x|6\s*x|sistema\s+completo|app\s+nativo|e[- ]?commerce\s+completo|integra[çc][aã]o\s+erp)\b/i;

const MAINTENANCE_TOPIC_RE = /(por\s+m[eê]s|mensal|manuten[çc][aã]o|altera[çc][aã]o|altera[çc][oõ]es|atualiza[çc][aã]o|card[aá]pio|mudar\s+(a\s+)?cor|layout|avulso|trocar\s+(pre[çc]o|foto|item)|pausar\s+item)/i;
const ALLOWED_MAINTENANCE_PRICES = new Set([30, 50]);

function extractMentionedPrices(text) {
  const prices = [];
  const norm = String(text || "");
  for (const m of norm.matchAll(/(?:R\$\s*|por\s+)(\d{2,5})(?:[.,]\d{1,2})?/gi)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 0) prices.push(val);
  }
  return prices;
}

/**
 * Validação determinística da intenção do cliente e da resposta gerada.
 * NUNCA depende apenas do Gemini para condições comerciais.
 */
export function evaluateCommercialPolicy({ incomingText = "", candidateReply = "" } = {}) {
  const incoming = String(incomingText || "").trim();
  const reply = String(candidateReply || "").trim();
  const isMaintenanceContext = MAINTENANCE_TOPIC_RE.test(incoming) || MAINTENANCE_TOPIC_RE.test(reply);

  // 1. Opt-out explícito tem prioridade máxima (sem falso positivo em dúvidas/desconfiança como "é golpe?" ou "não pedi")
  const explicitStopCmd = /\b(pode\s+parar|para\s+de\s+(me\s+)?mandar|n[aã]o\s+mande\s+mais|me\s+tira\s+da\s+lista|remover\s+meu\s+n[uú]mero|bloque(ar|ei)|stop)\b/i.test(incoming);
  if (explicitStopCmd || (OPTOUT_RE.test(incoming) && !SKEPTIC_QUESTION_RE.test(incoming))) {
    return {
      forced: true,
      action: "optout",
      reply: "",
      score: 0,
      reason: "Pedido explícito de interrupção (opt-out)",
    };
  }

  // 2. Pergunta sobre preço NÃO é confirmação de compra
  const isPriceQuestion = PRICE_QUESTION_RE.test(incoming) && !ACCEPT_CLOSING_RE.test(incoming);

  // 3. Cliente pediu valor abaixo do piso R$ 250 (exceto valores legítimos de manutenção R$ 30 / R$ 50)
  const incomingPrices = extractMentionedPrices(incoming);
  const belowFloorRequest = incomingPrices.some(
    (p) => p < PRICING_POLICY.floorPixBrl && !(isMaintenanceContext && ALLOWED_MAINTENANCE_PRICES.has(p))
  );
  if (belowFloorRequest) {
    return {
      forced: true,
      action: "handoff",
      reply: "",
      score: 65,
      reason: `Proposta abaixo do piso permitido (mínimo R$ ${PRICING_POLICY.floorPixBrl}): "${incoming.slice(0, 80)}"`,
    };
  }

  if (UNSUPPORTED_TERMS_RE.test(incoming)) {
    return {
      forced: true,
      action: "handoff",
      reply: "",
      score: 60,
      reason: `Condição ou escopo fora da política padrão (pós-pago total, parcelamento ou escopo complexo): "${incoming.slice(0, 80)}"`,
    };
  }

  // 4. Cliente aceitou R$ 297 / R$ 250 / fechamento -> confirmação curta em 1ª pessoa + handoff
  if (ACCEPT_CLOSING_RE.test(incoming) && !isPriceQuestion) {
    const acceptedFloor = /\b250\b/.test(incoming);
    const val = acceptedFloor ? PRICING_POLICY.floorPixBrl : PRICING_POLICY.anchorBrl;
    return {
      forced: true,
      action: "handoff",
      reply: `Fechado! Vamos seguir por R$ ${val}. Já vou separar a chave Pix e os próximos passos certinhos por aqui.`,
      score: 95,
      reason: `Confirmação de fechamento pelo cliente (R$ ${val})`,
    };
  }

  // 5. Checar vazamento de persona IA ou preço abaixo do piso na resposta gerada pela IA
  if (reply) {
    if (AI_LEAK_RE.test(reply)) {
      return {
        forced: true,
        action: "handoff",
        reply: "",
        score: 70,
        reason: "Bloqueado vazamento de persona IA/bot na resposta gerada",
      };
    }
    const replyPrices = extractMentionedPrices(reply);
    if (
      replyPrices.some(
        (p) => p < PRICING_POLICY.floorPixBrl && !(isMaintenanceContext && ALLOWED_MAINTENANCE_PRICES.has(p))
      )
    ) {
      return {
        forced: true,
        action: "handoff",
        reply: "",
        score: 70,
        reason: `Bloqueada oferta abaixo do piso (R$ ${PRICING_POLICY.floorPixBrl}) na resposta gerada`,
      };
    }
  }

  return { forced: false, isPriceQuestion, wantsDiscount: DISCOUNT_ASK_RE.test(incoming) };
}

function buildFallbackSalesReply({ incomingText, playbook, demoUrl, isPriceQuestion, wantsDiscount }) {
  const linkNote = demoUrl ? ` A prévia está aqui: ${demoUrl}` : "";
  if (wantsDiscount) {
    return {
      reply: `O valor normal é R$ ${PRICING_POLICY.anchorBrl} pagamento único, sem mensalidade. Como você perguntou, consigo fechar por R$ ${PRICING_POLICY.floorPixBrl} à vista no Pix — ou ${PRICING_POLICY.splitAllowed}. O que fica melhor pra você?`,
      action: "continue",
      score: 78,
      reason: "Cliente pediu desconto; oferecido piso R$ 250 no Pix ou 50/50",
    };
  }
  if (isPriceQuestion) {
    return {
      reply: `Fica R$ ${PRICING_POLICY.anchorBrl} em pagamento único, sem mensalidade nem taxa por pedido.${linkNote} Posso ajustar as fotos ou os textos do seu jeito antes de publicar.`,
      action: "continue",
      score: 72,
      reason: "Pergunta de preço respondida com âncora R$ 297 (não confundida com fechamento)",
    };
  }
  const low = String(incomingText || "").toLowerCase();
  if (/(ddd\s*81|n[aã]o\s+[eé]\s+de\s+(sp|s[aã]o\s+paulo)|de\s+onde\s+voc[eê]\s+[eé]|onde\s+voc[eê]\s+fica|mora\s+onde|cidade\s+de\s+voc[eê])/.test(low)) {
    return {
      reply: "Sou de Pernambuco (DDD 81) e atendo estabelecimentos do Brasil inteiro de forma 100% online, inclusive em São Paulo. Como todo o processo e o suporte acontecem direto pelo WhatsApp, consigo entregar rápido e sem custo de deslocamento.",
      action: "continue",
      score: 65,
      reason: "Pergunta sobre DDD 81 / localização respondida com transparência geográfica",
    };
  }
  if (
    playbook.id === "comida" &&
    playbook.objections?.alteracao_cardapio &&
    /(altera[çc][aã]o|atualiza[çc][aã]o|mudar\s+(o\s+)?(pre[çc]o|card[aá]pio|foto|item)|trocar\s+(pre[çc]o|foto|item)|pausar\s+item|manuten[çc][aã]o|p[oó]s[- ]?entrega)/.test(low)
  ) {
    return {
      reply: playbook.objections.alteracao_cardapio,
      action: "continue",
      score: 68,
      reason: "Apresentadas opções opcionais de alteração de cardápio (avulso R$ 30 / mensal R$ 50 até 7 pedidos)",
    };
  }
  if (/ifood|app|taxa/.test(low) && playbook.objections?.ja_uso_ifood) {
    return { reply: playbook.objections.ja_uso_ifood, action: "continue", score: 62, reason: "Objeção sobre aplicativo tratada" };
  }
  if (/instagram|insta/.test(low) && playbook.objections?.ja_tenho_insta) {
    return { reply: playbook.objections.ja_tenho_insta, action: "continue", score: 58, reason: "Objeção sobre Instagram tratada" };
  }
  if (/tempo|correria|depois/.test(low) && playbook.objections?.sem_tempo) {
    return { reply: playbook.objections.sem_tempo, action: "continue", score: 50, reason: "Objeção de tempo tratada" };
  }
  return {
    reply: `Boa! Eu montei um ${playbook.valueProp}${linkNote} Quer que eu ajuste algum detalhe ou te explique como funciona pra colocar no ar?`,
    action: "continue",
    score: 55,
    reason: "Resposta inicial de qualificação em 1ª pessoa",
  };
}

export const DEFAULT_GEMINI_FALLBACK_CHAIN = Object.freeze([
  "gemini-4-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
]);

let lastUsedGeminiModel = "gemini-4-helium";
export function getLastUsedGeminiModel() {
  return lastUsedGeminiModel;
}

export function buildGeminiFallbackChain(primaryModel = "") {
  const envList = String(process.env.GEMINI_MODEL_FALLBACKS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const raw = [
    String(primaryModel || "").trim(),
    ...(envList.length > 0 ? envList : DEFAULT_GEMINI_FALLBACK_CHAIN),
  ].filter(Boolean);
  return [...new Set(raw)];
}

/**
 * Executa o Gemini Sales Engine com retorno JSON estruturado e validação determinística obrigatória.
 */
export async function runGeminiSalesEngine({
  lead = {},
  incomingText = "",
  history = [],
  demoUrl = "",
  apiKey = "",
  model = "gemini-4-helium",
  fetchFn = fetch,
} = {}) {
  const nicheKey = normalizePlaybookNiche(lead.categoria || lead.niche || lead.subcategoria);
  const playbook = getSalesPlaybook(nicheKey);

  // Checagem determinística imediata antes mesmo de chamar a IA
  const preCheck = evaluateCommercialPolicy({ incomingText });
  if (preCheck.forced) {
    return {
      reply: preCheck.reply,
      action: preCheck.action,
      score: preCheck.score,
      reason: preCheck.reason,
      source: "deterministic_policy",
    };
  }

  // Saída limpa para não girar em círculo (> 4 turnos do cliente sem pedido de link nem avanço de fechamento)
  const histArr = Array.isArray(history) ? history : [];
  const inboundTurns = histArr.filter((m) => m?.direction === "in").length;
  const asksLink = /(manda\s+(o\s+)?link|passa\s+(o\s+)?link|cad[eê]\s+(o\s+)?link|quero\s+ver|mostra|mostre|ver\s+(a\s+)?pr[eé]via|link\s+da\s+pr[eé]via)/i.test(String(incomingText || ""));
  const asksClose = /(fechamos|fechou|aceito|manda\s+(o\s+)?pix|como\s+fa[çc]o\s+para\s+fechar)/i.test(String(incomingText || ""));
  const isAbsoluteUrl = /^https?:\/\//i.test(String(demoUrl || "").trim());

  // Se o cliente pediu para ver o link mas a demo ainda não está publicada (sem https://), faz handoff limpo
  if (asksLink && !isAbsoluteUrl) {
    return {
      reply: "Boa! Vou subir sua prévia agora mesmo e já te mando o link certinho por aqui.",
      action: "handoff",
      score: 80,
      reason: "Cliente pediu para ver o link, mas a demo ainda não possui URL pública https://",
      source: "demo_not_published_handoff",
    };
  }

  if (inboundTurns >= 4 && !asksLink && !asksClose) {
    return {
      reply: "",
      action: "handoff",
      score: 60,
      reason: `Conversa atingiu ${inboundTurns + 1} turnos do cliente sem pedido de link nem avanço de fechamento`,
      source: "anti_loop_handoff",
    };
  }

  // Fallback determinístico caso não haja chave Gemini
  if (!apiKey) {
    return {
      ...buildFallbackSalesReply({
        incomingText,
        playbook,
        demoUrl,
        isPriceQuestion: preCheck.isPriceQuestion,
        wantsDiscount: preCheck.wantsDiscount,
      }),
      source: "deterministic_fallback",
    };
  }

  const recentHistory = histArr
    .slice(-8)
    .map((m) => `${m.direction === "in" ? "Cliente" : "Denny"}: ${String(m.body || "").slice(0, 300)}`)
    .join("\n");

  const lastAiMsg = [...histArr].reverse().find((m) => m?.direction === "out" && String(m.body || "").trim())?.body || "";

  const demoLine = isAbsoluteUrl
    ? `Produto: site/cardápio digital exclusivo já com uma prévia montada no link: ${String(demoUrl).trim()}. Nunca invente links nem envie caminhos relativos.${asksLink ? ` O cliente pediu para ver — ENVIE o link ${String(demoUrl).trim()} DIRETAMENTE nesta mesma mensagem, nunca diga apenas 'já te mando'.` : ""}`
    : "Produto: site/cardápio digital exclusivo (ainda sem URL pública https://). Nunca invente links, nunca envie caminhos relativos e nunca diga 'só um segundinho que já mando'.";

  const prompt = [
    PRICING_POLICY.tacticalEmpathyRule,
    "",
    "Ritmo real de WhatsApp:",
    "- Varie o tamanho: muitas respostas de WhatsApp têm apenas 1 ou 2 frases curtas, SEM pergunta no final.",
    "- Se o cliente explicar como já faz hoje (ex.: 'mando por foto', 'uso iFood'), reconheça rápido e ofereça mostrar na prática a prévia pronta do próprio negócio — sem ficar perguntando se ele 'sente que perde cliente'.",
    "- Se a mensagem for claramente uma saudação/ausência automática do WhatsApp Business (ex.: 'Agradecemos pela preferência', 'Responderemos assim que possível'), ou apenas um agradecimento/emoji final após você já ter se despedido, retorne \"reply\": \"\" (silêncio total) e não reenvie o link.",
    "- Se houver dúvida simples (ex.: DDD 81, alterar fotos), responda direto e dê espaço, sem empurrar Pix nem pitch.",
    ...(lastAiMsg
      ? [
          `- Última mensagem que você enviou: "${String(lastAiMsg).replace(/\s+/g, " ").trim().slice(0, 260)}"`,
          "- Não repita nenhum argumento, frase ou estrutura que você já usou na mensagem anterior.",
        ]
      : []),
    "",
    "Fatos do seu negócio (use apenas o que for relevante para a mensagem atual):",
    `- ${demoLine}`,
    `- Valor: ${PRICING_POLICY.firstPriceRule}`,
    `- Pagamento: ${PRICING_POLICY.splitAllowed}.`,
    "- Manutenção: inclui 2 alterações grátis na entrega; depois, R$ 30 por ajuste avulso ou R$ 50/mês (até 7 trocas de itens/preços/fotos, sem mudança de layout). Não existe painel para o cliente editar sozinho; ele envia no WhatsApp e você ajusta.",
    `- Localização: ${PRICING_POLICY.geoTransparencyRule}`,
    `- Exemplos: ${PRICING_POLICY.proofRule}`,
    "",
    `Contexto: ${playbook.label} — ${lead.nome || ""} (${lead.cidade || ""}).`,
    "Histórico recente:",
    recentHistory || "(início da conversa)",
    `Última mensagem do cliente: ${incomingText}`,
    'Responda APENAS JSON válido com exatamente estes 3 campos:',
    '{"leitura_do_cliente":"o que o cliente realmente quis dizer ou qual é a objeção real","objetivo_do_turno":"uma única micro-meta para esta mensagem","reply":"a mensagem curta e natural que vai para o WhatsApp"}',
  ].join("\n");

  const chain = buildGeminiFallbackChain(model);
  let lastFailReason = "all_models_failed";

  for (let i = 0; i < chain.length; i += 1) {
    const activeModel = chain[i];
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(12000) : undefined,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
      });
      if (!res.ok) {
        lastFailReason = `http_${res.status}`;
        console.warn(`[sales-engine] fallback: ${activeModel} falhou (${lastFailReason})${i + 1 < chain.length ? ` -> tentando ${chain[i + 1]}` : ""}`);
        continue;
      }
      const json = await res.json();
      const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
      const cleaned = rawText.replace(/```json|```/g, "").trim();

      let leitura = "";
      let objetivo = "";
      let reply = "";
      let action = "continue";
      let score = 60;
      let reason = "";

      try {
        const parsed = JSON.parse(cleaned);
        leitura = String(parsed?.leitura_do_cliente || "").trim();
        objetivo = String(parsed?.objetivo_do_turno || "").trim();
        reply = String(parsed?.reply || "").trim();
        if (["continue", "handoff", "optout"].includes(parsed?.action)) action = parsed.action;
        if (parsed?.score !== undefined) score = Math.max(0, Math.min(100, Math.round(Number(parsed.score))));
        reason = objetivo || String(parsed?.reason || "").trim().slice(0, 200);
        if (leitura || objetivo) {
          console.log(`[sales-engine:debug] lead=${lead.id || "-"} leitura="${leitura}" objetivo="${objetivo}"`);
        }
      } catch {
        // Fallback limpo para texto puro se o parse JSON falhar
        reply = cleaned.slice(0, 600);
        reason = "Fallback texto puro (parse JSON falhou)";
        console.warn(`[sales-engine:debug] JSON.parse falhou em ${activeModel}; usando texto puro.`);
      }

      if (action !== "continue") reply = "";
      lastUsedGeminiModel = activeModel;
      console.log(`[sales-engine] respondido por model=${activeModel}${i > 0 ? ` (fallback após ${chain.slice(0, i).join(", ")})` : ""}`);

      // Pós-validação determinística sobre a resposta gerada pelo Gemini
      const postCheck = evaluateCommercialPolicy({ incomingText, candidateReply: reply });
      if (postCheck.forced) {
        return {
          reply: postCheck.reply,
          action: postCheck.action,
          score: Math.max(score, postCheck.score),
          reason: postCheck.reason,
          source: "deterministic_post_guard",
          modelUsed: activeModel,
        };
      }

      return { reply, action, score, reason, source: `gemini:${activeModel}`, modelUsed: activeModel };
    } catch (err) {
      lastFailReason = err?.name === "TimeoutError" ? "timeout" : String(err?.message || "error").slice(0, 80);
      console.warn(`[sales-engine] fallback: ${activeModel} erro (${lastFailReason})${i + 1 < chain.length ? ` -> tentando ${chain[i + 1]}` : ""}`);
    }
  }

  console.warn(`[sales-engine] todos os modelos falharam (${lastFailReason}) -> usando fallback determinístico`);
  return {
    ...buildFallbackSalesReply({
      incomingText,
      playbook,
      demoUrl,
      isPriceQuestion: preCheck.isPriceQuestion,
      wantsDiscount: preCheck.wantsDiscount,
    }),
    source: "deterministic_fallback",
    modelUsed: "deterministic_fallback",
  };
}

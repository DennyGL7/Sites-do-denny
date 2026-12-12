import fs from "node:fs";
import path from "node:path";
import { prepareLeadVisualAssets } from "../brand-assets.mjs";
import { addAuditLog, updateLeadState } from "../db.mjs";
import { buildPersonalizedProposal } from "../negotiator.mjs";
import {
  buildBrandThemeCss,
  escapeHtml,
  generateMonogramSvg,
  resolveDemoFolderName,
  sanitizeWorkerName,
  serializeJsonLd,
  writeCommonDemoInfraFiles,
} from "./shared.mjs";

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function normalizeWhatsAppDigits(lead) {
  const raw = lead?.whatsapp_jid
    ? String(lead.whatsapp_jid).split("@")[0].replace(/\D/g, "")
    : String(lead?.whatsapp_digits || lead?.whatsapp || "").replace(/\D/g, "");
  return raw.length >= 10 && raw.length <= 15 ? raw : "";
}

function isSafeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function normalizeHours(rawHours) {
  if (!rawHours || !Array.isArray(rawHours.days) || rawHours.days.length === 0) {
    return null;
  }
  const validDays = rawHours.days
    .filter((d) => d && Number.isInteger(Number(d.day)) && Number(d.day) >= 0 && Number(d.day) <= 6)
    .map((d) => {
      const day = Number(d.day);
      if (d.closed) return { day, closed: true };
      const openOk = /^\d{1,2}:\d{2}$/.test(String(d.open || ""));
      const closeOk = /^\d{1,2}:\d{2}$/.test(String(d.close || ""));
      if (!openOk || !closeOk) return null;
      return { day, open: String(d.open), close: String(d.close), closed: false };
    })
    .filter(Boolean);

  return validDays.length > 0 ? { days: validDays } : null;
}

function normalizeTestimonials(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item.text === "string" && item.text.trim().length > 0)
    .map((item) => ({
      text: item.text.trim(),
      author: String(item.author || "Cliente").trim(),
      verified: Boolean(item.verified ?? true),
    }))
    .filter((item) => item.verified);
}

/**
 * Identifies the service provider segment from lead metadata.
 */
export function detectLandingSegment(lead) {
  const blob = normalizeText(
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

const SEGMENT_CATALOG = {
  eletricista: {
    segmentLabel: "Serviços Elétricos",
    headline: "Instalações e reparos elétricos com atendimento direto",
    subtitle:
      "Solicite orçamento para manutenção residencial ou comercial, troca de disjuntores, tomadas e revisão de rede elétrica direto pelo WhatsApp.",
    services: [
      {
        name: "Instalação de Tomadas e Interruptores",
        description: "Substituição e instalação de pontos de energia, tomadas 20A e interruptores residenciais ou comerciais.",
      },
      {
        name: "Quadro de Distribuição e Disjuntores",
        description: "Organização, substituição de disjuntores e balanceamento de circuitos para maior segurança.",
      },
      {
        name: "Instalação de Chuveiros e Iluminação",
        description: "Ligação segura de chuveiros elétricos, luminárias, refletores e fitas de LED.",
      },
      {
        name: "Identificação de Curto e Queda de Energia",
        description: "Diagnóstico de falhas elétricas, aquecimento em cabos e desarmes frequentes.",
      },
      {
        name: "Revisão Elétrica Preventiva",
        description: "Verificação de fiação, conexões e pontos de sobrecarga para evitar imprevistos.",
      },
    ],
    differentials: [
      { title: "Diagnóstico Objetivo", description: "Explicação clara do problema antes de iniciar o serviço." },
      { title: "Orçamento Combinado", description: "Alinhamento prévio de escopo e valores direto pelo WhatsApp." },
      { title: "Foco em Segurança", description: "Cuidado com dimensionamento de cabos, disjuntores e conexões." },
      { title: "Atendimento Local", description: "Comunicação rápida para agendar visita na sua região." },
    ],
    aboutBullets: [
      "Atendimento residencial e comercial conforme a necessidade do imóvel.",
      "Contato direto pelo WhatsApp para tirar dúvidas e enviar fotos do local.",
      "Alinhamento transparente de materiais e mão de obra antes da execução.",
    ],
    faqs: [
      {
        question: "Como funciona a solicitação de orçamento?",
        answer: "Você preenche o formulário abaixo com o serviço e seu bairro, e a conversa já abre no WhatsApp com os dados prontos.",
      },
      {
        question: "É possível enviar foto do quadro ou do ponto elétrico?",
        answer: "Sim. Pelo WhatsApp você pode enviar fotos ou vídeos curtos para facilitar a avaliação inicial.",
      },
      {
        question: "O atendimento cobre instalações novas e pequenos reparos?",
        answer: "Sim, tanto ajustes pontuais quanto novas instalações podem ser consultados diretamente pelo contato.",
      },
    ],
  },
  encanador: {
    segmentLabel: "Serviços Hidráulicos",
    headline: "Soluções hidráulicas e reparos de vazamentos sem complicação",
    subtitle:
      "Atendimento para identificação de vazamentos, troca de registros, torneiras, sifões e manutenção hidráulica com orçamento direto no WhatsApp.",
    services: [
      {
        name: "Caça e Reparo de Vazamentos",
        description: "Identificação e correção de infiltrações aparentes, goteiras em conexões e tubulações.",
      },
      {
        name: "Troca de Torneiras, Registros e Sifões",
        description: "Substituição e ajuste de metais sanitários, válvulas de descarga e acabamentos.",
      },
      {
        name: "Desentupimento de Pias e Ralos",
        description: "Limpeza de ramais obstruídos em cozinhas, banheiros e áreas de serviço.",
      },
      {
        name: "Limpeza e Vedação de Caixa d'Água",
        description: "Instalação de boias, flanges, registros e manutenção de reservatórios.",
      },
      {
        name: "Manutenção Hidráulica Geral",
        description: "Revisão preventiva de conexões, pressão de água e tubulações residenciais ou comerciais.",
      },
    ],
    differentials: [
      { title: "Atendimento Ágil", description: "Canal direto no WhatsApp para priorizar ocorrências hidráulicas." },
      { title: "Transparência no Serviço", description: "Avaliação clara do ponto afetado antes da execução." },
      { title: "Cuidado com o Ambiente", description: "Execução organizada para reduzir transtornos no imóvel." },
      { title: "Orçamento Direto", description: "Sem intermediários: você fala diretamente com quem atende." },
    ],
    aboutBullets: [
      "Atendimento para residências, comércios e pequenos condomínios.",
      "Envio rápido de descrição e fotos do problema via WhatsApp.",
      "Alinhamento claro sobre peças necessárias e horário de visita.",
    ],
    faqs: [
      {
        question: "Como agilizar o orçamento de um vazamento?",
        answer: "Informe seu bairro e descreva o ponto do vazamento no formulário para abrir o atendimento no WhatsApp.",
      },
      {
        question: "Vocês realizam troca simples de torneira ou sifão?",
        answer: "Sim, serviços pontuais e manutenções completas podem ser solicitados normalmente.",
      },
      {
        question: "Preciso já ter as peças compradas?",
        answer: "Não necessariamente. Isso pode ser combinado previamente durante a conversa no WhatsApp.",
      },
    ],
  },
  assistencia: {
    segmentLabel: "Assistência Técnica",
    headline: "Diagnóstico e manutenção especializada para seus equipamentos",
    subtitle:
      "Solicite avaliação técnica, reparo ou manutenção preventiva com atendimento direto e acompanhamento transparente pelo WhatsApp.",
    services: [
      {
        name: "Diagnóstico e Avaliação Técnica",
        description: "Análise detalhada do equipamento para identificar a causa da falha antes do reparo.",
      },
      {
        name: "Troca de Peças e Componentes",
        description: "Substituição de componentes danificados com alinhamento prévio de disponibilidade.",
      },
      {
        name: "Manutenção Preventiva e Limpeza",
        description: "Higienização interna, revisão de contatos e ajustes para prolongar a vida útil.",
      },
      {
        name: "Reparo de Placas e Conectores",
        description: "Recuperação de falhas de alimentação, carregamento, conectores e circuitos.",
      },
      {
        name: "Configuração e Testes Finais",
        description: "Validação completa de funcionamento após o serviço antes da entrega.",
      },
    ],
    differentials: [
      { title: "Orçamento Prévio", description: "Nenhum serviço é executado sem sua confirmação de valor." },
      { title: "Diagnóstico Claro", description: "Explicação acessível sobre o defeito encontrado." },
      { title: "Atendimento Direto", description: "Tire dúvidas sobre modelo e sintoma direto no WhatsApp." },
      { title: "Acompanhamento Simples", description: "Comunicação objetiva sobre prazo e retirada/entrega." },
    ],
    aboutBullets: [
      "Avaliação técnica criteriosa antes de qualquer troca de componente.",
      "Canal direto para informar marca, modelo e defeito apresentado.",
      "Atendimento focado em transparência e comunicação rápida.",
    ],
    faqs: [
      {
        question: "Como faço para saber se meu aparelho tem conserto?",
        answer: "Envie a marca, o modelo e o que está acontecendo pelo formulário para receber orientação inicial no WhatsApp.",
      },
      {
        question: "O orçamento é informado antes do reparo?",
        answer: "Sim, após a avaliação técnica você recebe as informações para aprovar antes da execução.",
      },
      {
        question: "Posso consultar disponibilidade de peças antes de ir?",
        answer: "Sim, basta selecionar o serviço e informar os detalhes do equipamento no pedido de orçamento.",
      },
    ],
  },
  oficina: {
    segmentLabel: "Oficina e Manutenção Automotiva",
    headline: "Manutenção automotiva com clareza e orçamento direto no WhatsApp",
    subtitle:
      "Agende revisão preventiva, troca de óleo, freios, suspensão e diagnósticos mecânicos com atendimento direto e transparente.",
    services: [
      {
        name: "Revisão Preventiva Completa",
        description: "Checagem periódica de itens essenciais para rodar com mais tranquilidade.",
      },
      {
        name: "Troca de Óleo e Filtros",
        description: "Substituição de lubrificante e filtros de óleo, ar e combustível conforme especificação.",
      },
      {
        name: "Sistema de Freios",
        description: "Inspeção e troca de pastilhas, discos, fluido e componentes de frenagem.",
      },
      {
        name: "Suspensão e Direção",
        description: "Verificação de amortecedores, buchas, pivôs, terminais e ruídos ao rodar.",
      },
      {
        name: "Diagnóstico Mecânico e Elétrico",
        description: "Avaliação de falhas de partida, luzes de painel, bateria e funcionamento do motor.",
      },
    ],
    differentials: [
      { title: "Orçamento Transparente", description: "Detalhamento dos itens necessários antes de autorizar o serviço." },
      { title: "Agendamento Rápido", description: "Combine o melhor horário para levar o veículo via WhatsApp." },
      { title: "Comunicação Direta", description: "Acompanhe o andamento da avaliação sem complicação." },
      { title: "Foco em Prevenção", description: "Orientação prática para evitar desgastes maiores no veículo." },
    ],
    aboutBullets: [
      "Atendimento organizado para manutenção preventiva e corretiva.",
      "Explicação clara do que é urgente e do que pode ser programado.",
      "Contato rápido pelo WhatsApp para consultar horários e peças.",
    ],
    faqs: [
      {
        question: "Posso agendar horário pelo WhatsApp?",
        answer: "Sim. Preencha o serviço desejado abaixo e envie direto para combinarmos o melhor horário.",
      },
      {
        question: "Vocês informam o valor antes de trocar alguma peça?",
        answer: "Sim, todas as etapas e substituições são alinhadas previamente com você.",
      },
      {
        question: "Qual informação ajuda no primeiro contato?",
        answer: "Informe o modelo/ano do veículo e os sintomas ou revisão desejada no campo de detalhes.",
      },
    ],
  },
  limpeza: {
    segmentLabel: "Limpeza e Higienização",
    headline: "Limpeza e higienização profissional para sua casa ou empresa",
    subtitle:
      "Solicite orçamento personalizado para limpeza residencial, pós-obra, comercial ou higienização de estofados direto pelo WhatsApp.",
    services: [
      {
        name: "Limpeza Residencial Detalhada",
        description: "Higienização completa de cômodos, cozinha, banheiros e áreas de convivência.",
      },
      {
        name: "Limpeza Comercial e Escritórios",
        description: "Conservação de salas comerciais, recepções, lojas e ambientes de trabalho.",
      },
      {
        name: "Limpeza Pós-Obra",
        description: "Remoção cuidadosa de poeira fina, respingos e resíduos após reformas.",
      },
      {
        name: "Higienização de Estofados",
        description: "Limpeza direcionada para sofás, colchões, poltronas e cadeiras.",
      },
      {
        name: "Manutenção Periódica",
        description: "Planos avulsos ou recorrentes combinados conforme a rotina do espaço.",
      },
    ],
    differentials: [
      { title: "Atendimento Personalizado", description: "Escopo ajustado ao tamanho e à necessidade do seu espaço." },
      { title: "Agendamento Flexível", description: "Combine dias e horários diretamente pelo WhatsApp." },
      { title: "Cuidado nos Detalhes", description: "Atenção especial a acabamentos, vidros e superfícies delicadas." },
      { title: "Orçamento Objetivo", description: "Retorno rápido após informar tipo de imóvel e localização." },
    ],
    aboutBullets: [
      "Serviços sob medida para residências, apartamentos, lojas e escritórios.",
      "Contato direto para alinhar porte do ambiente e itens prioritários.",
      "Transparência sobre duração estimada e materiais utilizados.",
    ],
    faqs: [
      {
        question: "Como calcular o orçamento da limpeza?",
        answer: "Informe no formulário o tipo de serviço, seu bairro e o tamanho aproximado do espaço ou estofado.",
      },
      {
        question: "Vocês atendem ambientes comerciais fora do horário de pico?",
        answer: "A disponibilidade de horários pode ser consultada e combinada diretamente pelo WhatsApp.",
      },
      {
        question: "É possível agendar atendimento avulso?",
        answer: "Sim, você pode solicitar tanto limpezas pontuais quanto atendimentos recorrentes.",
      },
    ],
  },
  geral: {
    segmentLabel: "Serviços Locais Especializados",
    headline: "Atendimento profissional com orçamento rápido no WhatsApp",
    subtitle:
      "Conte com atendimento direto, explicação clara do serviço e agilidade para agendar na sua região.",
    services: [
      {
        name: "Avaliação e Orçamento",
        description: "Levantamento inicial da sua necessidade para indicar a melhor solução.",
      },
      {
        name: "Manutenção Corretiva",
        description: "Reparos pontuais com foco em resolver o problema de forma prática.",
      },
      {
        name: "Manutenção Preventiva",
        description: "Revisões periódicas para evitar falhas inesperadas e gastos maiores.",
      },
      {
        name: "Instalação e Ajustes",
        description: "Execução organizada para residências, comércios e pequenos negócios.",
      },
    ],
    differentials: [
      { title: "Contato Direto", description: "Converse diretamente pelo WhatsApp sem intermediários." },
      { title: "Orçamento Claro", description: "Alinhamento prévio antes de iniciar qualquer etapa." },
      { title: "Atendimento Local", description: "Foco em agilidade na região atendida." },
      { title: "Transparência", description: "Comunicação objetiva do início ao fim do serviço." },
    ],
    aboutBullets: [
      "Atendimento voltado para praticidade e clareza no orçamento.",
      "Canal direto via WhatsApp para dúvidas e envio de informações.",
      "Compromisso com execução organizada no local combinado.",
    ],
    faqs: [
      {
        question: "Como solicitar um orçamento?",
        answer: "Preencha seu nome, o serviço desejado e seu bairro no formulário para abrir a conversa no WhatsApp.",
      },
      {
        question: "Como confirmar se meu bairro é atendido?",
        answer: "Informe seu bairro ou cidade no pedido de orçamento para verificarmos rapidamente a disponibilidade.",
      },
      {
        question: "O orçamento tem compromisso?",
        answer: "Você recebe as informações e combina os detalhes diretamente pelo WhatsApp antes de confirmar.",
      },
    ],
  },
};

/**
 * Builds grounded content for the landing page without inventing credentials or reviews.
 */
function adaptCopyWithoutWhatsApp(text) {
  return String(text || "")
    .replace(/direto (?:pelo|no) WhatsApp/gi, "de forma prática pelo formulário")
    .replace(/e a conversa já abre no WhatsApp com os dados prontos/gi, "para organizar os dados da sua solicitação")
    .replace(/para abrir o atendimento no WhatsApp/gi, "para organizar os dados da sua solicitação")
    .replace(/para receber orientação inicial no WhatsApp/gi, "para detalhar sua solicitação")
    .replace(/para abrir a conversa no WhatsApp/gi, "para registrar sua solicitação")
    .replace(/pelo WhatsApp\?/gi, "por aqui?")
    .replace(/(?:pelo|no|via) WhatsApp/gi, "de forma direta")
    .replace(/combinarmos o melhor horário/gi, "organizar os detalhes do atendimento")
    .replace(/enviar direto para combinarmos/gi, "organizar sua solicitação");
}

export function buildLandingContentForLead(lead, options = {}) {
  const segment = detectLandingSegment(lead);
  const base = SEGMENT_CATALOG[segment] || SEGMENT_CATALOG.geral;
  const nome = String(lead?.nome || "Prestador de Serviços").trim();
  const localParts = [lead?.bairro, lead?.cidade].filter(Boolean);
  const localLabel = localParts.join(", ");
  const hasWhatsApp =
    options.hasWhatsApp !== undefined ? Boolean(options.hasWhatsApp) : Boolean(normalizeWhatsAppDigits(lead));

  const adapt = (str) => (hasWhatsApp ? str : adaptCopyWithoutWhatsApp(str));

  const serviceAreas = [];
  if (lead?.bairro) serviceAreas.push(String(lead.bairro).trim());
  if (lead?.cidade && !serviceAreas.includes(String(lead.cidade).trim())) {
    serviceAreas.push(String(lead.cidade).trim());
  }

  const aboutText = localLabel
    ? `${nome} atua com ${base.segmentLabel.toLowerCase()} atendendo clientes em ${localLabel} e região, com foco em atendimento direto e alinhamento claro antes de cada serviço.`
    : hasWhatsApp
      ? `${nome} atua com ${base.segmentLabel.toLowerCase()}, oferecendo atendimento direto pelo WhatsApp e alinhamento claro antes de cada serviço.`
      : `${nome} atua com ${base.segmentLabel.toLowerCase()}, oferecendo atendimento organizado e alinhamento claro antes de cada serviço.`;

  return {
    segment,
    segmentLabel: base.segmentLabel,
    headline: adapt(base.headline),
    subtitle: adapt(base.subtitle),
    aboutText,
    aboutBullets: base.aboutBullets.map(adapt),
    services: base.services,
    differentials: base.differentials.map((d) => ({
      title: d.title,
      description: adapt(d.description),
    })),
    faqs: base.faqs.map((f) => ({
      question: adapt(f.question),
      answer: adapt(f.answer),
    })),
    serviceAreas,
  };
}

/**
 * Generates sanitized HTML for the commercial landing page template.
 */
export function buildLandingDemoHtml({
  lead,
  content,
  assets,
  mapsQueryUrl = "",
  mapsEmbedUrl = "",
  waDirectUrl = "",
  hoursData = null,
}) {
  const rawNome = String(lead?.nome || "Prestador Local").trim();
  const nome = escapeHtml(rawNome);
  const demoMode = Boolean(lead?.demo_mode);
  const segmentLabel = escapeHtml(content.segmentLabel);
  const localLabel = [lead?.bairro, lead?.cidade, lead?.estado].filter(Boolean).join(", ");
  const localEsc = escapeHtml(localLabel || content.segmentLabel);
  const enderecoEsc = lead?.endereco ? escapeHtml(lead.endereco) : "";
  const digits = demoMode ? "" : normalizeWhatsAppDigits(lead);
  const hasWhatsApp = Boolean(digits && waDirectUrl && !demoMode);
  const ctaPrimaryHref = hasWhatsApp ? escapeHtml(waDirectUrl) : "#orcamento";
  const ctaPrimaryAttrs = hasWhatsApp
    ? 'target="_blank" rel="noopener noreferrer" data-wa-context="Olá! Gostaria de solicitar um orçamento."'
    : "";

  const hasRating = lead?.rating !== null && lead?.rating !== undefined && Number(lead.rating) > 0;
  const ratingText = hasRating ? Number(lead.rating).toFixed(1) : "";
  const reviewCount = Number(lead?.review_count || 0);

  const gallery = Array.isArray(assets?.gallery) ? assets.gallery.filter(Boolean) : [];
  const testimonials = normalizeTestimonials(lead?.testimonials);
  const hasLocationSection = Boolean(lead?.endereco || content.serviceAreas.length > 0);
  const hasHours = Boolean(hoursData && Array.isArray(hoursData.days) && hoursData.days.length > 0);

  const instagramHref = isSafeHttpUrl(lead?.instagram) ? lead.instagram : "";
  const ogImageUrl = (() => {
    try {
      const parsed = typeof lead?.photo_urls === "string" ? JSON.parse(lead.photo_urls) : lead?.photo_urls;
      const first = Array.isArray(parsed) ? parsed.find((u) => typeof u === "string" && isSafeHttpUrl(u)) : "";
      return first || "";
    } catch {
      return "";
    }
  })();

  const ldJson = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: rawNome,
    description: content.subtitle,
    telephone: lead?.whatsapp || undefined,
    address: lead?.endereco
      ? {
          "@type": "PostalAddress",
          streetAddress: lead.endereco,
          addressLocality: lead?.cidade || undefined,
          addressRegion: lead?.estado || undefined,
          addressCountry: "BR",
        }
      : undefined,
    areaServed: content.serviceAreas.length > 0 ? content.serviceAreas : undefined,
  };
  if (hasRating && reviewCount > 0) {
    ldJson.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: String(lead.rating),
      reviewCount: String(reviewCount),
    };
  }

  const servicesHtml = content.services
    .map(
      (svc) => `
        <article class="lp-service-card">
          <div>
            <h3>${escapeHtml(svc.name)}</h3>
            <p>${escapeHtml(svc.description)}</p>
          </div>
          <button type="button" class="lp-btn lp-btn-ghost lp-btn-sm" data-select-service="${escapeHtml(svc.name)}">
            Solicitar orçamento
          </button>
        </article>`
    )
    .join("\n");

  const serviceOptionsHtml = [
    ...content.services.map((svc) => `<option value="${escapeHtml(svc.name)}">${escapeHtml(svc.name)}</option>`),
    `<option value="Outro serviço">Outro serviço</option>`,
  ].join("\n");

  const differentialsHtml = content.differentials
    .map(
      (diff) => `
        <article class="lp-diff-card">
          <div class="lp-diff-accent" aria-hidden="true"></div>
          <h3>${escapeHtml(diff.title)}</h3>
          <p>${escapeHtml(diff.description)}</p>
        </article>`
    )
    .join("\n");

  const aboutBulletsHtml = content.aboutBullets
    .map(
      (bullet) => `
        <li>
          <span class="lp-check-dot" aria-hidden="true"></span>
          <span>${escapeHtml(bullet)}</span>
        </li>`
    )
    .join("\n");

  const gallerySectionHtml =
    gallery.length > 0
      ? `
    <section class="lp-section lp-section-alt" id="galeria">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Galeria</span>
          <h2 class="lp-section-title">Registros do trabalho</h2>
        </div>
        <div class="lp-gallery-grid">
          ${gallery
            .map(
              (src, idx) => `
            <figure class="lp-gallery-item">
              <img src="${escapeHtml(src)}" alt="${nome} — registro ${idx + 1}" loading="lazy">
            </figure>`
            )
            .join("\n")}
        </div>
      </div>
    </section>`
      : "";

  const testimonialsSectionHtml =
    testimonials.length > 0
      ? `
    <section class="lp-section" id="depoimentos">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Clientes</span>
          <h2 class="lp-section-title">Relatos de atendimento</h2>
        </div>
        <div class="lp-testimonials-grid">
          ${testimonials
            .map(
              (t) => `
            <article class="lp-testimonial-card">
              <blockquote>“${escapeHtml(t.text)}”</blockquote>
              <cite>— ${escapeHtml(t.author)}</cite>
            </article>`
            )
            .join("\n")}
        </div>
      </div>
    </section>`
      : "";

  const areaChipsHtml = content.serviceAreas
    .map((area) => `<span class="lp-area-chip">${escapeHtml(area)}</span>`)
    .join("\n");

  const hasMapEmbed = Boolean(lead?.endereco && isSafeHttpUrl(mapsEmbedUrl));
  const areaGridClass = hasMapEmbed ? "lp-area-grid" : "lp-area-grid lp-area-grid--single";

  const locationSectionHtml = hasLocationSection
    ? `
    <section class="lp-section" id="regiao">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Região e Contato</span>
          <h2 class="lp-section-title">Onde atendemos</h2>
        </div>
        <div class="${areaGridClass}">
          <div class="lp-area-card">
            ${
              content.serviceAreas.length > 0
                ? `<div>
                    <strong>Área de atendimento</strong>
                    <div class="lp-chip-group" style="margin-top:10px;">
                      ${areaChipsHtml}
                    </div>
                  </div>`
                : ""
            }
            ${
              enderecoEsc
                ? `<div>
                    <strong>Endereço</strong>
                    <p style="margin:6px 0 0; color:var(--muted);">${enderecoEsc}</p>
                  </div>`
                : ""
            }
            ${
              hasWhatsApp
                ? `<div>
                    <strong>WhatsApp</strong>
                    <p style="margin:6px 0 0; color:var(--muted);">${escapeHtml(lead?.whatsapp || digits)}</p>
                  </div>`
                : ""
            }
            ${
              lead?.endereco && isSafeHttpUrl(mapsQueryUrl)
                ? `<div style="margin-top:auto;">
                    <a href="${escapeHtml(mapsQueryUrl)}" target="_blank" rel="noopener noreferrer" class="lp-btn lp-btn-ghost lp-btn-sm">
                      Ver no Google Maps
                    </a>
                  </div>`
                : ""
            }
          </div>
          ${
            hasMapEmbed
              ? `<div class="lp-area-card lp-area-card--map">
                  <iframe
                    class="lp-map-frame"
                    title="Mapa de ${nome}"
                    src="${escapeHtml(mapsEmbedUrl)}"
                    loading="lazy"
                    referrerpolicy="no-referrer-when-downgrade">
                  </iframe>
                </div>`
              : ""
          }
        </div>
      </div>
    </section>`
    : "";

  const faqsHtml = content.faqs
    .map(
      (item) => `
        <details class="lp-faq-item">
          <summary>${escapeHtml(item.question)}</summary>
          <p class="lp-faq-answer">${escapeHtml(item.answer)}</p>
        </details>`
    )
    .join("\n");

  const heroFacts = [
    `<div class="lp-hero-fact"><span>Especialidade</span><strong>${segmentLabel}</strong></div>`,
    localLabel ? `<div class="lp-hero-fact"><span>Localidade</span><strong>${escapeHtml(localLabel)}</strong></div>` : "",
    hasRating
      ? `<div class="lp-hero-fact"><span>Avaliação Google</span><strong>${escapeHtml(ratingText)} ★${
          reviewCount > 0 ? ` (${reviewCount})` : ""
        }</strong></div>`
      : "",
    `<div class="lp-hero-fact"><span>Atendimento</span><strong>${hasWhatsApp ? "Direto no WhatsApp" : "Via formulário"}</strong></div>`,
  ]
    .filter(Boolean)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${nome} — ${segmentLabel}</title>
  <meta name="description" content="${escapeHtml(content.subtitle)}">
  <meta property="og:title" content="${nome} — ${segmentLabel}">
  <meta property="og:description" content="${escapeHtml(content.subtitle)}">
  <meta property="og:type" content="website">
  ${ogImageUrl ? `<meta property="og:image" content="${escapeHtml(ogImageUrl)}">` : ""}
  <meta name="theme-color" content="#F8FAFC">

  <link rel="icon" href="${escapeHtml(assets.logo)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="./styles.css">
  <link rel="stylesheet" href="./brand-theme.css">

  <script type="application/ld+json">${serializeJsonLd(ldJson)}</script>
</head>
<body${hasWhatsApp ? ` data-whatsapp="${escapeHtml(digits)}"` : ""}>
  <div class="demo-preview-bar">
    ${
      demoMode
        ? `<strong>MODELO DEMONSTRATIVO (PORTFÓLIO)</strong> · Página de serviços ilustrativa da ${nome} — simulação local sem envio externo.`
        : `<strong>PRÉVIA DEMONSTRATIVA PERSONALIZÁVEL</strong> · Página adaptável com os serviços, fotos reais e contatos da ${nome}.`
    }
  </div>

  <header class="lp-header" id="topo">
    <div class="lp-container lp-header-inner">
      <a href="#topo" class="lp-brand">
        <img src="${escapeHtml(assets.logo)}" alt="Logo ${nome}" class="lp-brand-logo" width="40" height="40">
        <span class="lp-brand-text">
          <span class="lp-brand-name">${nome}</span>
          <span class="lp-brand-sub">${localEsc}</span>
        </span>
      </a>

      <nav class="lp-nav" aria-label="Navegação principal">
        <a href="#servicos">Serviços</a>
        <a href="#diferenciais">Diferenciais</a>
        <a href="#sobre">Sobre</a>
        ${hasLocationSection ? '<a href="#regiao">Região</a>' : ""}
        <a href="#faq">Dúvidas</a>
        <a href="#orcamento">Orçamento</a>
      </nav>

      <div class="lp-header-actions">
        <a href="${ctaPrimaryHref}" ${ctaPrimaryAttrs} class="lp-btn lp-btn-primary lp-btn-sm lp-header-cta">
          ${hasWhatsApp ? "Falar no WhatsApp" : "Solicitar Orçamento"}
        </a>
        <button
          type="button"
          class="lp-menu-toggle"
          data-menu-toggle
          aria-expanded="false"
          aria-controls="mobile-nav"
          aria-label="Abrir menu de navegação">
          ☰
        </button>
      </div>
    </div>

    <div class="lp-mobile-drawer" id="mobile-nav" data-mobile-nav hidden>
      <a href="#servicos">Serviços</a>
      <a href="#diferenciais">Diferenciais</a>
      <a href="#sobre">Sobre</a>
      ${hasLocationSection ? '<a href="#regiao">Região</a>' : ""}
      <a href="#faq">Dúvidas</a>
      <a href="#orcamento">Solicitar Orçamento</a>
    </div>
  </header>

  <main>
    <section class="lp-hero">
      <div class="lp-container lp-hero-grid">
        <div>
          <div class="lp-hero-badges">
            <span class="lp-badge">${segmentLabel}</span>
            ${hasHours ? '<span class="lp-live-pill" data-live-status hidden></span>' : ""}
            ${hasRating ? `<span class="lp-badge">★ ${escapeHtml(ratingText)} no Google</span>` : ""}
          </div>
          <h1>${escapeHtml(content.headline)}</h1>
          <p class="lp-hero-lead">${escapeHtml(content.subtitle)}</p>
          <div class="lp-hero-ctas">
            <a href="${ctaPrimaryHref}" ${ctaPrimaryAttrs} class="lp-btn lp-btn-primary lp-btn-lg">
              ${hasWhatsApp ? "Pedir Orçamento no WhatsApp" : "Solicitar Orçamento"}
            </a>
            <a href="#servicos" class="lp-btn lp-btn-ghost lp-btn-lg">Ver Serviços</a>
          </div>
        </div>

        <aside class="lp-hero-card" aria-label="Resumo do atendimento">
          ${
            assets.hero
              ? `<img src="${escapeHtml(assets.hero)}" alt="${nome}" class="lp-hero-photo">`
              : `<div class="lp-hero-card-head">
                  <span class="lp-hero-card-eyebrow">Atendimento Organizado</span>
                  <h2 class="lp-hero-card-title">Como solicitar seu orçamento</h2>
                </div>
                <ol class="lp-hero-steps">
                  <li class="lp-hero-step">
                    <span class="lp-hero-step-num" aria-hidden="true">1</span>
                    <div class="lp-hero-step-body">
                      <strong>Escolha o serviço</strong>
                      <span>Selecione a opção mais próxima da sua necessidade.</span>
                    </div>
                  </li>
                  <li class="lp-hero-step">
                    <span class="lp-hero-step-num" aria-hidden="true">2</span>
                    <div class="lp-hero-step-body">
                      <strong>Informe seu bairro</strong>
                      <span>Descreva o local e os detalhes principais do atendimento.</span>
                    </div>
                  </li>
                  <li class="lp-hero-step">
                    <span class="lp-hero-step-num" aria-hidden="true">3</span>
                    <div class="lp-hero-step-body">
                      <strong>${hasWhatsApp ? "Envie no WhatsApp" : "Valide sua solicitação"}</strong>
                      <span>${
                        hasWhatsApp
                          ? "A mensagem já abre pronta para alinhamento direto."
                          : "Confira os dados preenchidos no formulário abaixo."
                      }</span>
                    </div>
                  </li>
                </ol>`
          }
          <div class="lp-hero-facts">
            ${heroFacts}
          </div>
        </aside>
      </div>
    </section>

    <section class="lp-section" id="servicos">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Serviços</span>
          <h2 class="lp-section-title">Como podemos ajudar</h2>
          <p class="lp-section-desc">Escolha o serviço desejado para preencher seu pedido de orçamento em segundos.</p>
        </div>
        <div class="lp-services-grid" data-count="${content.services.length}">
          ${servicesHtml}
        </div>
      </div>
    </section>

    <section class="lp-section lp-section-alt" id="diferenciais">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Por que escolher</span>
          <h2 class="lp-section-title">Atendimento direto e sem surpresas</h2>
        </div>
        <div class="lp-diff-grid">
          ${differentialsHtml}
        </div>
      </div>
    </section>

    <section class="lp-section" id="sobre">
      <div class="lp-container lp-about-grid">
        <div>
          <div class="lp-section-head">
            <span class="lp-eyebrow">Sobre</span>
            <h2 class="lp-section-title">${nome}</h2>
            <p class="lp-section-desc">${escapeHtml(content.aboutText)}</p>
          </div>
        </div>
        <div class="lp-about-box">
          <ul class="lp-check-list">
            ${aboutBulletsHtml}
          </ul>
        </div>
      </div>
    </section>

    ${locationSectionHtml}
    ${gallerySectionHtml}
    ${testimonialsSectionHtml}

    <section class="lp-section lp-section-alt" id="faq">
      <div class="lp-container">
        <div class="lp-section-head">
          <span class="lp-eyebrow">Dúvidas Frequentes</span>
          <h2 class="lp-section-title">Perguntas comuns</h2>
        </div>
        <div class="lp-faq-list">
          ${faqsHtml}
        </div>
      </div>
    </section>

    <section class="lp-section" id="orcamento" data-quote-section>
      <div class="lp-container lp-quote-wrap">
        <div>
          <div class="lp-section-head">
            <span class="lp-eyebrow">Orçamento Rápido</span>
            <h2 class="lp-section-title">Solicite atendimento para o seu serviço</h2>
            <p class="lp-section-desc">
              ${
                hasWhatsApp
                  ? `Preencha os campos ao lado para montar sua solicitação organizada e enviar direto para o WhatsApp da ${nome}.`
                  : `Preencha os campos ao lado para organizar os detalhes do serviço solicitado para a ${nome}.`
              }
            </p>
          </div>
        </div>

        <div class="lp-quote-card">
          <form class="lp-form" data-quote-form novalidate>
            <div class="lp-field">
              <label for="lp-name">Seu nome</label>
              <input id="lp-name" type="text" data-field="name" placeholder="Ex.: Maria Oliveira" autocomplete="name" required>
            </div>
            <div class="lp-field">
              <label for="lp-service">Serviço desejado</label>
              <select id="lp-service" data-field="service" required>
                <option value="">Selecione um serviço</option>
                ${serviceOptionsHtml}
              </select>
            </div>
            <div class="lp-field">
              <label for="lp-location">Bairro ou cidade</label>
              <input id="lp-location" type="text" data-field="location" placeholder="${escapeHtml(lead?.cidade || "Ex.: Centro, Paulista")}" required>
            </div>
            <div class="lp-field">
              <label for="lp-details">Detalhes da necessidade (opcional)</label>
              <textarea id="lp-details" data-field="details" placeholder="Descreva brevemente o que você precisa..."></textarea>
            </div>
            <div class="lp-form-status" data-form-status role="status" aria-live="polite"></div>
            <button type="submit" class="lp-btn lp-btn-primary lp-btn-lg lp-btn-block">
              ${hasWhatsApp ? "Enviar Orçamento no WhatsApp" : "Validar Dados do Orçamento"}
            </button>
          </form>
        </div>
      </div>
    </section>

    <section class="lp-section">
      <div class="lp-container">
        <div class="lp-cta-final">
          <div>
            <h2>Precisa de atendimento para ${segmentLabel.toLowerCase()}?</h2>
            <p>Fale com a equipe da ${nome} e combine seu orçamento de forma prática.</p>
          </div>
          <a href="${ctaPrimaryHref}" ${ctaPrimaryAttrs} class="lp-btn lp-btn-primary lp-btn-lg">
            ${hasWhatsApp ? "Chamar no WhatsApp" : "Ir para Orçamento"}
          </a>
        </div>
      </div>
    </section>
  </main>

  <footer class="lp-footer">
    <div class="lp-container lp-footer-inner">
      <span><strong>${nome}</strong>${enderecoEsc ? ` · ${enderecoEsc}` : localLabel ? ` · ${escapeHtml(localLabel)}` : ""}</span>
      <div class="lp-footer-links">
        <a href="#servicos">Serviços</a>
        <a href="#orcamento">Orçamento</a>
        ${instagramHref ? `<a href="${escapeHtml(instagramHref)}" target="_blank" rel="noopener noreferrer">Instagram</a>` : ""}
      </div>
    </div>
  </footer>

  <div class="lp-mobile-sticky" hidden>
    <a href="${ctaPrimaryHref}" ${ctaPrimaryAttrs} class="lp-btn lp-btn-primary lp-btn-block">
      ${hasWhatsApp ? "Solicitar Orçamento no WhatsApp" : "Solicitar Orçamento"}
    </a>
  </div>

  <script src="./demo-config.js"></script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

/**
 * Generates all files for a service provider landing page demo in sites/demo-<slug>/.
 */
export async function buildLandingDemoForLead({ db, workspaceRoot, lead, playbook = {}, fetchFn = fetch }) {
  const templateDir = path.join(workspaceRoot, "templates", "landing-padrao");
  const templateCss = path.join(templateDir, "styles.css");
  const templateJs = path.join(templateDir, "script.js");
  if (!fs.existsSync(templateCss) || !fs.existsSync(templateJs)) {
    return { ok: false, error: "template_missing", message: "Template templates/landing-padrao não encontrado." };
  }

  const demoFolderName = resolveDemoFolderName(lead);
  const demoDir = path.join(workspaceRoot, "sites", demoFolderName);
  const assetsDir = path.join(demoDir, "assets");
  const aiBankDir = path.join(workspaceRoot, "automation", "assets", "ai-landing");
  fs.mkdirSync(assetsDir, { recursive: true });

  const visual = await prepareLeadVisualAssets({
    lead,
    demoAssetsDir: assetsDir,
    aiBankDir,
    niche: "landing",
    fetchFn,
  });

  const demoMode = Boolean(lead?.demo_mode);
  const palette = visual.palette;
  const workerName = sanitizeWorkerName(demoFolderName);
  const content = buildLandingContentForLead(lead);
  const hoursData = normalizeHours(lead?.hours);

  const queryAddr = encodeURIComponent(lead.endereco || `${lead.nome}, ${lead.cidade || ""}`);
  const mapsQueryUrl = lead.endereco ? `https://www.google.com/maps/search/?api=1&query=${queryAddr}` : "";
  const mapsEmbedUrl = lead.endereco ? `https://maps.google.com/maps?q=${queryAddr}&z=16&output=embed` : "";

  const digits = demoMode ? "" : normalizeWhatsAppDigits(lead);
  const waDirectUrl = !demoMode && digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(`Olá! Gostaria de solicitar um orçamento com ${lead.nome}.`)}`
    : "";

  const demoConfig = {
    nome: lead.nome,
    niche: "landing",
    segment: content.segment,
    segmentLabel: content.segmentLabel,
    cidade: lead.cidade || "",
    bairro: lead.bairro || "",
    whatsappDigits: digits,
    demoMode,
    hours: hoursData,
    palette,
    services: content.services.map((s) => s.name),
  };

  fs.writeFileSync(path.join(demoDir, "styles.css"), fs.readFileSync(templateCss));
  fs.writeFileSync(path.join(demoDir, "script.js"), fs.readFileSync(templateJs));
  fs.writeFileSync(path.join(demoDir, "brand-theme.css"), buildBrandThemeCss(palette), "utf8");
  fs.writeFileSync(path.join(assetsDir, "emblem.svg"), generateMonogramSvg(lead.nome, palette), "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.json"), `${JSON.stringify(demoConfig, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(demoDir, "demo-config.js"), `window.DEMO_CONFIG = ${JSON.stringify(demoConfig)};\n`, "utf8");

  const html = buildLandingDemoHtml({
    lead,
    content,
    assets: visual.assets,
    mapsQueryUrl,
    mapsEmbedUrl,
    waDirectUrl,
    hoursData,
  });
  fs.writeFileSync(path.join(demoDir, "index.html"), html, "utf8");

  writeCommonDemoInfraFiles({ demoDir, workerName });

  const dossieContent = `# Dossiê Comercial (Landing Page) — ${lead.nome}

- **Segmento:** ${content.segmentLabel} (${content.segment})
- **Cidade / Bairro:** ${[lead.bairro, lead.cidade, lead.estado].filter(Boolean).join(" · ") || "-"}
- **Endereço:** ${lead.endereco || "-"}
- **WhatsApp:** ${lead.whatsapp || "-"} (${digits || "-"})
- **Instagram:** ${lead.instagram || "-"}
- **Fonte dos dados:** ${lead.fonte_dados || "-"}
- **Paleta aplicada:** ${palette.name} (${palette.accent})
- **Serviços (${content.services.length}):** ${content.services.map((s) => s.name).join(", ")}
- **Fotos reais usadas:** ${visual.realPhotoCount}
- **Status da demo:** Landing page demonstrativa gerada em \`sites/${demoFolderName}\`
`;
  fs.writeFileSync(path.join(demoDir, "dossie.md"), dossieContent, "utf8");

  const previewUrl =
    lead.demo_status === "publicada" && lead.demo_url && /^https?:\/\//i.test(lead.demo_url)
      ? lead.demo_url
      : `/demos/${demoFolderName}/`;
  const dossieRel = path.posix.join("sites", demoFolderName, "dossie.md");
  const demoCost = Number(playbook?.custos_estimados?.por_demo_brl ?? 0.5);

  const patch = {
    niche: "landing",
    demo_status: lead.demo_status === "publicada" ? "publicada" : "criada",
    demo_url: previewUrl,
    dossie_path: dossieRel,
    brand_accent: palette.accent,
    proposal_package: "site_profissional",
    stage: lead.stage === "qualificado" ? "site_pronto" : lead.stage,
    estimated_cost_brl: Number((Number(lead.estimated_cost_brl || 0) + demoCost).toFixed(2)),
  };

  if (lead.proposal_status === "rascunho" || lead.proposal_status === "pendente_aprovacao") {
    patch.proposal_text = buildPersonalizedProposal(
      { ...lead, niche: "landing", demo_url: previewUrl },
      dossieContent,
      playbook,
      "site_profissional"
    );
  }

  const updated = updateLeadState(db, lead.id, patch);
  addAuditLog(db, {
    level: "info",
    category: "demo_builder",
    lead_id: lead.id,
    message: `Landing page (${content.segment}) gerada em sites/${demoFolderName} (${palette.name} ${palette.accent}, ${content.services.length} serviços).`,
  });

  return {
    ok: true,
    preservedExisting: false,
    dir: demoDir,
    demoFolderName,
    demoUrl: previewUrl,
    segment: content.segment,
    palette,
    realPhotoCount: visual.realPhotoCount,
    servicesCount: content.services.length,
    lead: updated,
  };
}

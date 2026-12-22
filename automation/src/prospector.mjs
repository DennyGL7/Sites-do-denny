import fs from "node:fs";
import path from "node:path";
import {
  addAuditLog,
  countProspectedToday,
  detectLeadNiche,
  findLeadByPlaceId,
  findLeadByPhone,
  getAutomationSettings,
  getLeadById,
  isBarbershopLead,
  isBlocklisted,
  isDeliveryLead,
  isLandingLead,
  isSupportedLead,
  isValidBrMobilePhone,
  listLeads,
  normalizeBrPhone,
  normalizeNiche,
  phoneMatchKeys,
  recordProspectingRun,
  syncResolvedWhatsAppToLeadsJson,
  updateLeadState,
  upsertLead,
} from "./db.mjs";
import { scrapeGoogleMapsLeads, DEFAULT_TARGET_CITIES } from "./maps-scraper.mjs";
import { buildPersonalizedProposal, generateCopywriterMessage } from "./negotiator.mjs";

export const AGGREGATOR_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "fb.com",
  "linktr.ee",
  "bio.link",
  "beacons.ai",
  "appbarber.com.br",
  "trinks.com",
  "instadelivery.com.br",
  "anota.ai",
  "wa.me",
  "whatsapp.com",
  "ifood.com.br",
  "rappi.com.br",
  "aiqfome.com",
  "99food.com",
  "ubereats.com",
  "deliverymuch.com.br",
  "goomer.app",
  "cardapioweb.com",
  "menudino.com",
  "ola.click",
  "pedir.site",
  "saipos.com",
  "jotaja.com",
  "diggy.menu",
  "kcms.com.br",
];

export function isAggregatorOrMissingSite(websiteUri) {
  if (!websiteUri) return true;
  try {
    const host = new URL(websiteUri).hostname.toLowerCase();
    return AGGREGATOR_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return true;
  }
}

export function slugify(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Simulated pool of barbershops in Abreu e Lima, Igarassu and Paulista (PE)
 * using synthetic safe test phone numbers (+5581900001xxx) for offline validation.
 */
export const SIMULATED_BARBERSHOPS_PE = [
  {
    id: "sim-barbearia-imperial-abreu",
    place_id: "sim-place-001",
    nome: "Barbearia Imperial do Corte (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Av. Duque de Caxias, 412 - Centro, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001001",
    whatsapp_formatado: "(81) 90000-1001",
    websiteUri: "https://sites.appbarber.com.br/sim-imperial",
    instagram: "@imperialcorte.sim",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 42,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-navalha-ouro-igarassu",
    place_id: "sim-place-002",
    nome: "Navalha de Ouro Barbearia (Simulação)",
    cidade: "Igarassu",
    bairro: "Cruz de Rebouças",
    estado: "PE",
    endereco: "Rua Maria Carolina, 88 - Cruz de Rebouças, Igarassu - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001002",
    whatsapp_formatado: "(81) 90000-1002",
    websiteUri: "https://instagram.com/navalhaouro.sim",
    instagram: "@navalhaouro.sim",
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 67,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control 1: already has an own .com.br website -> must be filtered out
  {
    id: "sim-barbearia-com-site-proprio",
    place_id: "sim-place-013",
    nome: "Barbearia Premium Web (Simulação)",
    cidade: "Paulista",
    bairro: "Centro",
    estado: "PE",
    endereco: "Av. Marechal Floriano Peixoto, 900 - Centro, Paulista - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001013",
    whatsapp_formatado: "(81) 90000-1013",
    websiteUri: "https://barbeariapremiumweb.com.br",
    instagram: "@barbeariapremiumweb",
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 110,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control 2: closed permanently -> must be filtered out
  {
    id: "sim-barbearia-fechada",
    place_id: "sim-place-014",
    nome: "Antiga Barbearia Central (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Rua da Feira, 10 - Centro, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001014",
    whatsapp_formatado: "(81) 90000-1014",
    websiteUri: null,
    instagram: null,
    business_status: "CLOSED_PERMANENTLY",
    rating: 4.2,
    review_count: 8,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control 3: duplicate phone of sim-place-001 -> must be skipped as duplicate
  {
    id: "sim-barbearia-imperial-dup",
    place_id: "sim-place-015",
    nome: "Barbearia Imperial Matriz (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Av. Duque de Caxias, 412 - Centro, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001001",
    whatsapp_formatado: "(81) 90000-1001",
    websiteUri: null,
    instagram: null,
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 42,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-barbearia-janga-paulista",
    place_id: "sim-place-003",
    nome: "Janga Classic Barber (Simulação)",
    cidade: "Paulista",
    bairro: "Janga",
    estado: "PE",
    endereco: "Av. Cláudio José Gueiros Leite, 1520 - Janga, Paulista - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001003",
    whatsapp_formatado: "(81) 90000-1003",
    websiteUri: null,
    instagram: "@jangaclassic.sim",
    business_status: "OPERATIONAL",
    rating: 4.7,
    review_count: 31,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-dom-rafa-caetes",
    place_id: "sim-place-004",
    nome: "Barbearia Dom Rafa (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Caetés I",
    estado: "PE",
    endereco: "Rua Principal de Caetés I, 215 - Caetés I, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001004",
    whatsapp_formatado: "(81) 90000-1004",
    websiteUri: "https://linktr.ee/domrafa.sim",
    instagram: "@domrafa.sim",
    business_status: "OPERATIONAL",
    rating: 4.6,
    review_count: 19,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-barbearia-centro-igarassu",
    place_id: "sim-place-005",
    nome: "Corte Fino Igarassu (Simulação)",
    cidade: "Igarassu",
    bairro: "Centro",
    estado: "PE",
    endereco: "Praça da Bandeira, 45 - Centro, Igarassu - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001005",
    whatsapp_formatado: "(81) 90000-1005",
    websiteUri: null,
    instagram: null,
    business_status: "OPERATIONAL",
    rating: 4.5,
    review_count: 14,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-maranguape-barber-club",
    place_id: "sim-place-006",
    nome: "Maranguape Barber Club (Simulação)",
    cidade: "Paulista",
    bairro: "Maranguape I",
    estado: "PE",
    endereco: "Av. Brasil, 310 - Maranguape I, Paulista - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001006",
    whatsapp_formatado: "(81) 90000-1006",
    websiteUri: "https://sites.appbarber.com.br/maranguapeclub-sim",
    instagram: "@maranguapebarber.sim",
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 85,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-timbo-fade-studio",
    place_id: "sim-place-007",
    nome: "Timbó Fade Studio (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Timbó",
    estado: "PE",
    endereco: "Rua São João, 102 - Timbó, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001007",
    whatsapp_formatado: "(81) 90000-1007",
    websiteUri: null,
    instagram: "@timbofade.sim",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 28,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-pau-amarelo-barber",
    place_id: "sim-place-008",
    nome: "Barbearia Brisa do Mar (Simulação)",
    cidade: "Paulista",
    bairro: "Pau Amarelo",
    estado: "PE",
    endereco: "Av. Dr. Cláudio José Gueiros Leite, 4210 - Pau Amarelo, Paulista - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001008",
    whatsapp_formatado: "(81) 90000-1008",
    websiteUri: "https://trinks.com/brisabarber-sim",
    instagram: "@brisabarber.sim",
    business_status: "OPERATIONAL",
    rating: 4.7,
    review_count: 39,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-saramandaia-cortes",
    place_id: "sim-place-009",
    nome: "Rei do Degradê Igarassu (Simulação)",
    cidade: "Igarassu",
    bairro: "Saramandaia",
    estado: "PE",
    endereco: "Av. Mário Melo, 190 - Saramandaia, Igarassu - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001009",
    whatsapp_formatado: "(81) 90000-1009",
    websiteUri: null,
    instagram: "@reidodegrade.sim",
    business_status: "OPERATIONAL",
    rating: 4.6,
    review_count: 22,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-matinha-barber-house",
    place_id: "sim-place-010",
    nome: "Matinha Barber House (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Matinha",
    estado: "PE",
    endereco: "Rua 15 de Novembro, 74 - Matinha, Abreu e Lima - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001010",
    whatsapp_formatado: "(81) 90000-1010",
    websiteUri: "https://wa.me/5581900001010",
    instagram: null,
    business_status: "OPERATIONAL",
    rating: 4.4,
    review_count: 11,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-nossa-senhora-o-barber",
    place_id: "sim-place-011",
    nome: "Barbearia São Jorge (Simulação)",
    cidade: "Paulista",
    bairro: "Nossa Senhora do Ó",
    estado: "PE",
    endereco: "Rua das Flores, 55 - Nossa Senhora do Ó, Paulista - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001011",
    whatsapp_formatado: "(81) 90000-1011",
    websiteUri: null,
    instagram: "@barbeariasaojorge.sim",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 51,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-sitio-historico-barber",
    place_id: "sim-place-012",
    nome: "Sítio Histórico Barbearia (Simulação)",
    cidade: "Igarassu",
    bairro: "Sítio Histórico",
    estado: "PE",
    endereco: "Rua Barbosa Lima, 128 - Sítio Histórico, Igarassu - PE",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900001012",
    whatsapp_formatado: "(81) 90000-1012",
    websiteUri: "https://instagram.com/sitiohistoricobarber.sim",
    instagram: "@sitiohistoricobarber.sim",
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 44,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
];

export const SIMULATED_DELIVERY_PE = [
  {
    id: "sim-pizzaria-forno-norte-abreu",
    place_id: "sim-del-001",
    nome: "Pizzaria Forno do Norte (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Av. Brasil, 240 - Centro, Abreu e Lima - PE",
    nicho: "Alimentacao",
    subnicho: "Pizzaria",
    niche: "delivery",
    whatsapp: "+5581900002001",
    whatsapp_formatado: "(81) 90000-2001",
    websiteUri: "https://www.ifood.com.br/delivery/abreu-e-lima-pe/forno-norte",
    instagram: "@fornodonorte.sim",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 89,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-brasa-burger-timbo",
    place_id: "sim-del-002",
    nome: "Brasa Prime Burger (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Timbó",
    estado: "PE",
    endereco: "Rua São Cristóvão, 115 - Timbó, Abreu e Lima - PE",
    nicho: "Alimentacao",
    subnicho: "Hamburgueria Artesanal",
    niche: "delivery",
    whatsapp: "+5581900002002",
    whatsapp_formatado: "(81) 90000-2002",
    websiteUri: null,
    instagram: "@brasaprime.sim",
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 54,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-pizza-bella-igarassu",
    place_id: "sim-del-003",
    nome: "Bella Massa Pizzaria (Simulação)",
    cidade: "Igarassu",
    bairro: "Centro",
    estado: "PE",
    endereco: "Rua Duarte Coelho, 72 - Centro, Igarassu - PE",
    nicho: "Alimentacao",
    subnicho: "Pizzaria Delivery",
    niche: "delivery",
    whatsapp: "+5581900002003",
    whatsapp_formatado: "(81) 90000-2003",
    websiteUri: "https://instagram.com/bellamassape.sim",
    instagram: "@bellamassape.sim",
    business_status: "OPERATIONAL",
    rating: 4.7,
    review_count: 37,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control: already has own .com.br website -> must be filtered out
  {
    id: "sim-pizzaria-com-site-proprio",
    place_id: "sim-del-004",
    nome: "Pizzaria Portal Web (Simulação)",
    cidade: "Paulista",
    bairro: "Janga",
    estado: "PE",
    endereco: "Av. Cláudio José Gueiros Leite, 800 - Janga, Paulista - PE",
    nicho: "Alimentacao",
    subnicho: "Pizzaria",
    niche: "delivery",
    whatsapp: "+5581900002004",
    whatsapp_formatado: "(81) 90000-2004",
    websiteUri: "https://pizzariaportalweb.com.br",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 120,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control: permanently closed -> must be filtered out
  {
    id: "sim-hamburgueria-fechada",
    place_id: "sim-del-005",
    nome: "Antiga Burger House (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Rua da Matriz, 40 - Centro, Abreu e Lima - PE",
    nicho: "Alimentacao",
    subnicho: "Hamburgueria",
    niche: "delivery",
    whatsapp: "+5581900002005",
    whatsapp_formatado: "(81) 90000-2005",
    websiteUri: null,
    business_status: "CLOSED_PERMANENTLY",
    rating: 4.3,
    review_count: 18,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  // Negative control: landline phone -> must be filtered out
  {
    id: "sim-pizzaria-fixo",
    place_id: "sim-del-006",
    nome: "Pizzaria Telefone Fixo (Simulação)",
    cidade: "Paulista",
    bairro: "Centro",
    estado: "PE",
    endereco: "Rua do Comércio, 12 - Centro, Paulista - PE",
    nicho: "Alimentacao",
    subnicho: "Pizzaria",
    niche: "delivery",
    whatsapp: "(81) 3542-9900",
    whatsapp_formatado: "(81) 3542-9900",
    websiteUri: null,
    business_status: "OPERATIONAL",
    rating: 4.6,
    review_count: 25,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
];

export const SIMULATED_LANDING_PE = [
  {
    id: "sim-landing-eletricista-abreu",
    place_id: "sim-landing-001",
    nome: "EletroNorte Serviços Elétricos (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Centro",
    estado: "PE",
    endereco: "Av. Duque de Caxias, 110 - Centro, Abreu e Lima - PE",
    nicho: "Servicos",
    subnicho: "Eletricista",
    whatsapp: "+5581900003001",
    whatsapp_formatado: "(81) 90000-3001",
    websiteUri: null,
    instagram: "@eletronorte.sim",
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 34,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-landing-encanador-igarassu",
    place_id: "sim-landing-002",
    nome: "Hidráulica Segura Encanador (Simulação)",
    cidade: "Igarassu",
    bairro: "Cruz de Rebouças",
    estado: "PE",
    endereco: "Rua São João, 45 - Cruz de Rebouças, Igarassu - PE",
    nicho: "Servicos",
    subnicho: "Encanador",
    whatsapp: "+5581900003002",
    whatsapp_formatado: "(81) 90000-3002",
    websiteUri: "https://instagram.com/hidraulicasegura.sim",
    business_status: "OPERATIONAL",
    rating: 4.7,
    review_count: 22,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-landing-assistencia-paulista",
    place_id: "sim-landing-003",
    nome: "TechFix Assistência Técnica (Simulação)",
    cidade: "Paulista",
    bairro: "Janga",
    estado: "PE",
    endereco: "Av. Cláudio José Gueiros Leite, 520 - Janga, Paulista - PE",
    nicho: "Servicos",
    subnicho: "Assistência Técnica",
    whatsapp: "+5581900003003",
    whatsapp_formatado: "(81) 90000-3003",
    websiteUri: null,
    business_status: "OPERATIONAL",
    rating: 4.9,
    review_count: 48,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-landing-oficina-paulista",
    place_id: "sim-landing-004",
    nome: "Oficina Mecânica Norte (Simulação)",
    cidade: "Paulista",
    bairro: "Centro",
    estado: "PE",
    endereco: "Rua do Nobre, 88 - Centro, Paulista - PE",
    nicho: "Servicos",
    subnicho: "Oficina Mecânica",
    whatsapp: "+5581900003004",
    whatsapp_formatado: "(81) 90000-3004",
    websiteUri: null,
    business_status: "OPERATIONAL",
    rating: 4.6,
    review_count: 19,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-landing-limpeza-abreu",
    place_id: "sim-landing-005",
    nome: "Brilho Total Serviços de Limpeza (Simulação)",
    cidade: "Abreu e Lima",
    bairro: "Caetés I",
    estado: "PE",
    endereco: "Rua Principal, 204 - Caetés I, Abreu e Lima - PE",
    nicho: "Servicos",
    subnicho: "Serviço de Limpeza",
    whatsapp: "+5581900003005",
    whatsapp_formatado: "(81) 90000-3005",
    websiteUri: null,
    business_status: "OPERATIONAL",
    rating: 4.8,
    review_count: 27,
    fonte_dados: "Simulação local (dados fictícios de teste)",
    is_simulated: 1,
  },
  {
    id: "sim-landing-neg-barbearia",
    place_id: "sim-landing-neg-1",
    nome: "Barbearia Negativa (Simulação)",
    cidade: "Paulista",
    nicho: "Beleza",
    subnicho: "Barbearia",
    whatsapp: "+5581900003091",
    websiteUri: null,
    business_status: "OPERATIONAL",
    is_simulated: 1,
  },
  {
    id: "sim-landing-neg-site-proprio",
    place_id: "sim-landing-neg-2",
    nome: "Oficina Com Site Próprio (Simulação)",
    cidade: "Paulista",
    nicho: "Servicos",
    subnicho: "Oficina Mecânica",
    whatsapp: "+5581900003092",
    websiteUri: "https://oficinapropria.com.br",
    business_status: "OPERATIONAL",
    is_simulated: 1,
  },
  {
    id: "sim-landing-neg-fixo",
    place_id: "sim-landing-neg-3",
    nome: "Encanador Telefone Fixo (Simulação)",
    cidade: "Igarassu",
    nicho: "Servicos",
    subnicho: "Encanador",
    whatsapp: "(81) 3542-8800",
    websiteUri: null,
    business_status: "OPERATIONAL",
    is_simulated: 1,
  },
];

/**
 * Evaluates whether a business candidate is active, lacks an own website, and represents a real commercial opportunity.
 */
const SUSHI_EXCLUDE_RE = /\b(burger|hamburguer|hamburgueria|lanchonete|lanche|pizza|pizzaria|pastel|pastelaria|acai|padaria)\b/i;
const SUSHI_INCLUDE_RE = /(sushi|jap|japa|temaki|temakeria|izakaya|sashimi|oriental|asian|poke|yakisoba|restaurante japones|culinaria japonesa)/i;

/**
 * Filtro pós-scraping estrito por subcategoria (ex.: impede hamburguerias/lanchonetes em buscas de sushi).
 */
export function matchesSubcategoriaFilter(candidate = {}, subcategoria = "") {
  const sub = String(subcategoria || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  if (!sub) return { ok: true };

  const text = [candidate.nome, candidate.subnicho, candidate.categoria, candidate.primaryType, candidate.category]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

  if (sub === "sushi") {
    if (SUSHI_EXCLUDE_RE.test(text)) {
      return { ok: false, reason: "Descartado pelo filtro pós-scraping: pertence a outro subnicho (não é sushi/japonês)." };
    }
    if (!SUSHI_INCLUDE_RE.test(text)) {
      return { ok: false, reason: "Descartado pelo filtro pós-scraping: nome/categoria não corresponde a culinária japonesa/sushi." };
    }
  }
  return { ok: true };
}

export function evaluateProspectCandidate(
  candidate,
  { niche = "barbearia", subcategoria = "", strictEmptyWebsite = false } = {}
) {
  const status = String(candidate.business_status || "OPERATIONAL").toUpperCase();
  if (status !== "OPERATIONAL") {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Estabelecimento não está ativo (${status}).`,
      motivo_selecao: "",
    };
  }

  const hasWebsiteUri = Boolean(candidate.websiteUri && String(candidate.websiteUri).trim());
  if (strictEmptyWebsite && hasWebsiteUri) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Possui websiteUri preenchido (${candidate.websiteUri}).`,
      motivo_selecao: "",
    };
  }
  if (!strictEmptyWebsite && !isAggregatorOrMissingSite(candidate.websiteUri)) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Já possui site próprio (${candidate.websiteUri}).`,
      motivo_selecao: "",
    };
  }

  const digits = normalizeBrPhone(candidate.whatsapp_digits ?? candidate.whatsapp);
  if (!isValidBrMobilePhone(digits)) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: "Sem celular/WhatsApp móvel BR válido (fixos e números < 11 dígitos bloqueados).",
      motivo_selecao: "",
    };
  }

  const targetNiche = normalizeNiche(niche, "barbearia");
  if (targetNiche === "barbearia" && !isBarbershopLead(candidate)) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Fora do nicho alvo (${targetNiche}).`,
      motivo_selecao: "",
    };
  }
  if (targetNiche === "delivery" && !subcategoria && !isDeliveryLead(candidate)) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Fora do nicho alvo (${targetNiche}).`,
      motivo_selecao: "",
    };
  }
  if (subcategoria) {
    const subCheck = matchesSubcategoriaFilter(candidate, subcategoria);
    if (!subCheck.ok) {
      return {
        qualified: false,
        score: 0,
        rejection_reason: subCheck.reason,
        motivo_selecao: "",
      };
    }
  }
  if (targetNiche === "landing") {
    const landingCandidate = {
      nome: candidate.nome || "",
      subnicho: candidate.subnicho || candidate.categoria || "",
      nicho: candidate.nicho || "",
      primaryType: candidate.primaryType || candidate.categoria || "",
      reviews_text: candidate.reviews_text || "",
      descricao: candidate.descricao || "",
    };
    if (!isLandingLead(landingCandidate)) {
      return {
        qualified: false,
        score: 0,
        rejection_reason: `Fora do nicho alvo (${targetNiche}).`,
        motivo_selecao: "",
      };
    }
  }
  if (targetNiche === "delivery" && candidate.rating && Number(candidate.rating) > 0 && Number(candidate.rating) < 3.8) {
    return {
      qualified: false,
      score: 0,
      rejection_reason: `Avaliação abaixo do mínimo para delivery (${candidate.rating}★ < 3.8★).`,
      motivo_selecao: "",
    };
  }

  let score = 45;
  const reasons = [];

  if (!candidate.websiteUri) {
    score += 20;
    reasons.push(
      targetNiche === "delivery"
        ? "sem cardápio digital próprio no Google"
        : targetNiche === "landing"
          ? "sem página de apresentação e orçamento no Google"
          : "sem site próprio no Google"
    );
  } else {
    score += 15;
    reasons.push(
      targetNiche === "delivery"
        ? `depende de app pago / link externo (${candidate.websiteUri})`
        : `usa apenas link agregador/rede (${candidate.websiteUri})`
    );
  }

  if (candidate.rating && Number(candidate.rating) >= 4.5) {
    score += 15;
    reasons.push(`boa reputação (${candidate.rating}★)`);
  }
  if (candidate.review_count && Number(candidate.review_count) >= 15) {
    score += 10;
    reasons.push(`${candidate.review_count} avaliações públicas indicando movimento ativo`);
  }
  if (candidate.endereco) {
    score += 5;
    reasons.push("endereço comercial verificado");
  }
  if (candidate.instagram) {
    score += 5;
    reasons.push(`presença ativa no Instagram (${candidate.instagram})`);
  }

  score = Math.min(100, score);

  return {
    qualified: true,
    score,
    rejection_reason: null,
    motivo_selecao: `Ativo e qualificado (score ${score}/100): ${reasons.join("; ")}.`,
  };
}

function resolveUniqueLeadSlug(db, baseSlug, candidate, seenIds) {
  let slug = baseSlug || slugify(candidate.nome) || "barbearia";
  const existing = getLeadById(db, slug);
  if (!existing && !seenIds.has(slug)) {
    return slug;
  }
  const citySuffix = slugify(candidate.cidade || "pe");
  if (citySuffix) {
    const withCity = `${slug}-${citySuffix}`.slice(0, 56);
    if (!getLeadById(db, withCity) && !seenIds.has(withCity)) {
      return withCity;
    }
  }
  const suffix = String(candidate.place_id || candidate.whatsapp_digits || Date.now())
    .replace(/[^a-z0-9]/gi, "")
    .slice(-5)
    .toLowerCase();
  return `${slug.slice(0, 48)}-${suffix || "2"}`;
}

export function classifyWhatsAppAuditRisk({ lead, waCheck = null, isDuplicate = false }) {
  const digits = normalizeBrPhone(lead?.whatsapp_digits ?? lead?.whatsapp);
  const leadNiche = lead?.niche ? normalizeNiche(lead.niche, "barbearia") : detectLeadNiche(lead) || "barbearia";
  const isDelivery = leadNiche === "delivery";
  const isLanding = leadNiche === "landing";

  if (!isValidBrMobilePhone(digits)) {
    return {
      risk: "BLOQUEAR",
      reason: "Telefone fixo ou fora do padrão móvel BR (55 + DDD + 9 + 8 dígitos).",
    };
  }
  if (isDuplicate) {
    return {
      risk: "BLOQUEAR",
      reason: "Telefone duplicado em outro lead cadastrado.",
    };
  }
  if (!waCheck?.checked) {
    return {
      risk: "REVISAR",
      reason: waCheck?.reason || "Sessão Baileys desconectada; validação onWhatsApp pendente.",
    };
  }
  if (waCheck.exists === false) {
    return {
      risk: "BLOQUEAR",
      reason: "Número não possui conta ativa no WhatsApp (onWhatsApp=false).",
    };
  }

  const profileBlob = [
    waCheck.profileName,
    waCheck.businessCategory,
    waCheck.businessDescription,
    waCheck.statusText,
  ]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

  const shopTokens = String(lead?.nome || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 4 &&
        !/^(barbearia|barbershop|barber|cortes|pizzaria|pizza|hamburgueria|burger|burguer|delivery|abreu|lima|igarassu|paulista|recife|olinda)$/.test(
          t
        )
    );

  const matchesNicheOrName = isDelivery
    ? /(pizzaria|pizza|hamburguer|burger|burguer|smash|delivery|lanchonete|lanche|restaurante|food|cardapio|cozinha|forno|brasa)/.test(
        profileBlob
      ) || shopTokens.some((t) => profileBlob.includes(t))
    : isLanding
      ? /(eletric|hidraul|encanador|assistencia|tecnic|oficina|mecanica|auto|limpeza|higieniz|servicos|reparo|manutencao)/.test(
          profileBlob
        ) || shopTokens.some((t) => profileBlob.includes(t))
      : /(barbear|barber|barbeiro|corte|navalha|degrade|barba|fade)/.test(profileBlob) ||
        shopTokens.some((t) => profileBlob.includes(t));

  const unrelatedNiche = isDelivery
    ? /(barbearia|barber|barbeiro|advocacia|clinica medica|odontologia|imobiliaria|oficina mecanica|farmacia|supermercado|igreja|escola|contabilidade|manicure)/.test(
        profileBlob
      )
    : isLanding
      ? /(barbearia|barber|barbeiro|hamburgueria|pizzaria|restaurante|advocacia|clinica medica|odontologia|imobiliaria|farmacia|supermercado|igreja|escola|contabilidade|manicure|doceria)/.test(
          profileBlob
        )
      : /(hamburgueria|pizzaria|restaurante|advocacia|clinica medica|odontologia|imobiliaria|oficina mecanica|farmacia|supermercado|igreja|escola|contabilidade|manicure|doceria)/.test(
          profileBlob
        );

  if (unrelatedNiche && !matchesNicheOrName) {
    return {
      risk: "BLOQUEAR",
      reason: isDelivery
        ? "Perfil WhatsApp indica outro ramo/empresa não relacionado a pizzaria/hamburgueria."
        : isLanding
          ? "Perfil WhatsApp indica outro ramo/empresa não relacionado a prestadores de serviços."
          : "Perfil WhatsApp indica outro ramo/empresa não relacionado à barbearia.",
    };
  }

  if (waCheck.isBusiness && matchesNicheOrName) {
    return {
      risk: "SEGURO",
      reason: isDelivery
        ? "Celular móvel válido + WhatsApp Business ativo compatível com delivery/alimentação."
        : isLanding
          ? "Celular móvel válido + WhatsApp Business ativo compatível com prestador de serviços."
          : "Celular móvel válido + WhatsApp Business ativo compatível com barbearia.",
    };
  }

  if (waCheck.isBusiness) {
    return {
      risk: "REVISAR",
      reason: isDelivery
        ? "WhatsApp Business ativo, mas sem descrição/categoria explícita de pizzaria/hamburgueria."
        : isLanding
          ? "WhatsApp Business ativo, mas sem descrição/categoria explícita de prestação de serviços."
          : "WhatsApp Business ativo, mas sem descrição/categoria explícita de barbearia.",
    };
  }

  return {
    risk: "REVISAR",
    reason: "Conta WhatsApp ativa (pessoal/comum, não Business); confirme se é do proprietário.",
  };
}

/**
 * Executes a barbershop prospecting batch (up to 10/day), validating activity,
 * avoiding duplicates and blocklisted businesses, verifying active WhatsApp when connected,
 * and generating draft proposals.
 */
export async function runProspectingBatch({
  db,
  playbook,
  mode = "auto",
  niche = "barbearia",
  subcategoria = "",
  city = "",
  limit = 10,
  query = "",
  chromiumExecutablePath = "",
  mapsScraperFn = scrapeGoogleMapsLeads,
  provider = null,
  geminiApiKey = "",
  geminiModel = "gemini-3.5-flash-lite",
  workspaceRoot = "",
  dryRun = false,
}) {
  const settings = getAutomationSettings(db);
  if (settings.globalPaused && !dryRun) {
    return {
      ok: false,
      error: "automation_paused",
      message: settings.pausedReason || "Automação pausada globalmente.",
    };
  }

  const resolvedNiche = normalizeNiche(niche, "barbearia");
  const resolvedMode =
    mode === "auto" || mode === "google_places"
      ? "google_maps_web"
      : mode === "simulacao"
        ? "simulacao"
        : "google_maps_web";

  const guardrails = playbook?.guardrails ?? {};
  const maxDaily = Number(guardrails.limite_prospeccao_dia_max ?? 15);
  const tz = guardrails.timezone || "America/Sao_Paulo";
  const clampedLimit = Math.min(maxDaily, Math.max(1, Number(limit) || maxDaily));

  const prospectedToday = countProspectedToday(db, tz, resolvedNiche);
  const remainingToday = Math.max(0, maxDaily - prospectedToday);

  if (!dryRun && remainingToday <= 0) {
    return {
      ok: false,
      error: "daily_prospect_limit_reached",
      message: `Limite diário de prospecção (${resolvedNiche}) atingido (${prospectedToday}/${maxDaily} hoje).`,
      prospectedToday,
      dailyLimit: maxDaily,
    };
  }

  const targetCount = dryRun ? clampedLimit : Math.min(clampedLimit, remainingToday);
  const cityNorm = String(city || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  const matchesRequestedCity = (cand) => {
    if (!cityNorm) return true;
    const candCity = String(cand?.cidade || "")
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();
    return !candCity || candCity === cityNorm;
  };
  const targetCities = city ? [city] : playbook?.regioes_permitidas || DEFAULT_TARGET_CITIES;
  const nicheLabel =
    resolvedNiche === "delivery"
      ? "pizzaria / hamburgueria"
      : resolvedNiche === "landing"
        ? "prestador de serviços"
        : "barbearia";
  const effectiveQuery =
    query || (city ? `${nicheLabel} em ${city}${/,\s*[A-Za-z]{2}$/.test(city) ? "" : ", SP"}` : `${nicheLabel} em ${targetCities.join(" | ")}`);

  const strictEmptyWebsite = resolvedMode === "google_maps_web" && resolvedNiche === "barbearia";
  const seenPhones = new Set();
  const seenIds = new Set();
  const waCache = new Map();

  let rawCandidates = [];
  if (resolvedMode === "google_maps_web") {
    const scraperRes = await mapsScraperFn({
      cities: targetCities,
      query,
      niche: resolvedNiche,
      subcategoria,
      targetCount,
      executablePath: chromiumExecutablePath,
      shouldAcceptCandidate: async (cand) => {
        if (!matchesRequestedCity(cand)) return false;
        const evalRes = evaluateProspectCandidate(cand, {
          niche: resolvedNiche,
          subcategoria,
          strictEmptyWebsite,
        });
        if (!evalRes.qualified) return false;
        const digits = normalizeBrPhone(cand.whatsapp_digits ?? cand.whatsapp);
        if (
          seenPhones.has(digits) ||
          findLeadByPlaceId(db, cand.place_id) ||
          findLeadByPhone(db, digits)
        ) {
          return false;
        }
        const blocked = isBlocklisted(db, {
          phone: digits,
          place_id: cand.place_id,
          slug: cand.id,
        });
        if (blocked) return false;

        if (provider && typeof provider.verifyWhatsAppAccount === "function") {
          let waCheck = waCache.get(digits);
          if (!waCheck) {
            waCheck = await provider.verifyWhatsAppAccount(digits);
            waCache.set(digits, waCheck);
          }
          if (waCheck?.checked && waCheck.exists === false) {
            return false;
          }
        }
        return true;
      },
    });

    if (scraperRes?.blockedByCaptcha) {
      addAuditLog(db, {
        level: "warn",
        category: "prospeccao_captcha",
        message: scraperRes.message || "Google Maps exibiu CAPTCHA. Prospecção interrompida sem burlar.",
      });
      return {
        ok: false,
        error: "captcha_detected",
        blockedByCaptcha: true,
        message: scraperRes.message || "Google Maps apresentou verificação anti-robô (CAPTCHA).",
      };
    }

    if (!scraperRes?.ok && (!Array.isArray(scraperRes?.candidates) || scraperRes.candidates.length === 0)) {
      return {
        ok: false,
        error: scraperRes?.error || "scraper_error",
        message: scraperRes?.message || `Falha ao pesquisar ${nicheLabel} no Google Maps Web.`,
      };
    }

    rawCandidates = Array.isArray(scraperRes?.candidates) ? scraperRes.candidates : [];
  } else {
    const cityNorm = String(city || "").trim().toLowerCase();
    const pool =
      resolvedNiche === "delivery"
        ? SIMULATED_DELIVERY_PE
        : resolvedNiche === "landing"
          ? SIMULATED_LANDING_PE
          : SIMULATED_BARBERSHOPS_PE;
    rawCandidates = pool.filter(
      (c) => !cityNorm || String(c.cidade || "").toLowerCase() === cityNorm
    );
  }

  const added = [];
  const rejected = [];
  let skippedDuplicates = 0;
  let skippedBlocklist = 0;
  let skippedUnqualified = 0;

  const costPerProspect = Number(playbook?.custos_estimados?.por_prospeccao_brl ?? 0.15);

  for (const cand of rawCandidates) {
    if (added.length >= targetCount) break;
    if (!matchesRequestedCity(cand)) {
      skippedUnqualified += 1;
      rejected.push({ nome: cand.nome, reason: `Cidade fora do filtro (${cand.cidade || "-"}).` });
      continue;
    }

    const evaluation = evaluateProspectCandidate(cand, {
      niche: resolvedNiche,
      strictEmptyWebsite,
    });
    if (!evaluation.qualified) {
      skippedUnqualified += 1;
      rejected.push({ nome: cand.nome, reason: evaluation.rejection_reason });
      continue;
    }

    const digits = normalizeBrPhone(cand.whatsapp_digits ?? cand.whatsapp);

    if (
      seenPhones.has(digits) ||
      findLeadByPlaceId(db, cand.place_id) ||
      findLeadByPhone(db, digits)
    ) {
      skippedDuplicates += 1;
      rejected.push({ nome: cand.nome, reason: "Contato duplicado (já cadastrado)." });
      continue;
    }

    const resolvedId =
      resolvedMode === "simulacao" && cand.id && !getLeadById(db, cand.id) && !seenIds.has(cand.id)
        ? cand.id
        : resolveUniqueLeadSlug(db, cand.id || slugify(cand.nome), { ...cand, whatsapp_digits: digits }, seenIds);

    const blocked = isBlocklisted(db, {
      phone: digits,
      place_id: cand.place_id,
      slug: resolvedId,
    });
    if (blocked) {
      skippedBlocklist += 1;
      rejected.push({ nome: cand.nome, reason: `Na blocklist (${blocked.reason}).` });
      continue;
    }

    seenIds.add(resolvedId);
    seenPhones.add(digits);

    let waCheck = null;
    if (resolvedMode === "google_maps_web" && provider && typeof provider.verifyWhatsAppAccount === "function") {
      waCheck = waCache.get(digits) || (await provider.verifyWhatsAppAccount(digits));
      waCache.set(digits, waCheck);
      if (waCheck?.checked && waCheck.exists === false) {
        skippedUnqualified += 1;
        rejected.push({ nome: cand.nome, reason: "Número sem conta ativa no WhatsApp (Baileys)." });
        continue;
      }
    }

    const auditEval = classifyWhatsAppAuditRisk({
      lead: { ...cand, niche: resolvedNiche, whatsapp_digits: digits },
      waCheck,
      isDuplicate: false,
    });
    const initialProposalStatus =
      resolvedMode === "simulacao" || (waCheck?.checked && waCheck.exists && auditEval.risk !== "BLOQUEAR")
        ? "pendente_aprovacao"
        : "rascunho";

    const pkg = resolvedNiche === "delivery" ? "cardapio_digital" : "site_profissional";
    const copyRes = geminiApiKey
      ? await generateCopywriterMessage({
          db,
          lead: {
            ...cand,
            id: resolvedId,
            niche: resolvedNiche,
            proposal_package: pkg,
            whatsapp_digits: digits,
            motivo_selecao: evaluation.motivo_selecao,
          },
          dossie: "",
          playbook,
          workspaceRoot,
          geminiApiKey,
          geminiModel,
        })
      : {
          text: buildPersonalizedProposal(
            { ...cand, id: resolvedId, niche: resolvedNiche, whatsapp_digits: digits },
            "",
            playbook,
            pkg
          ),
        };

    const leadPayload = {
      id: resolvedId,
      place_id: cand.place_id ?? null,
      nome: cand.nome,
      cidade: cand.cidade ?? null,
      bairro: cand.bairro ?? null,
      estado: cand.estado ?? null,
      endereco: cand.endereco ?? null,
      nicho: cand.nicho ?? (resolvedNiche === "delivery" ? "Alimentacao" : resolvedNiche === "landing" ? "Servicos" : "Beleza"),
      subnicho:
        cand.subnicho ??
        (resolvedNiche === "delivery"
          ? "Pizzaria / Hamburgueria"
          : resolvedNiche === "landing"
            ? "Prestador de Servicos"
            : "Barbearia"),
      niche: resolvedNiche,
      whatsapp: cand.whatsapp_formatado ?? cand.whatsapp ?? null,
      whatsapp_digits: digits,
      instagram: cand.instagram ?? null,
      photo_urls: Array.isArray(cand.photo_urls)
        ? JSON.stringify(cand.photo_urls)
        : typeof cand.photo_urls === "string"
          ? cand.photo_urls
          : null,
      reviews_text: cand.reviews_text ?? null,
      brand_accent: cand.brand_accent ?? null,
      demo_url: null,
      dossie_path: null,
      stage: "qualificado",
      fonte_dados:
        cand.fonte_dados || (resolvedMode === "google_maps_web" ? "Google Maps Web (Playwright)" : "Simulação local"),
      motivo_selecao: evaluation.motivo_selecao,
      business_status: cand.business_status || "OPERATIONAL",
      rating: cand.rating ?? null,
      review_count: cand.review_count ?? 0,
      qualification_score: evaluation.score,
      qualified: 1,
      demo_status: "pendente",
      proposal_status: initialProposalStatus,
      proposal_package: pkg,
      proposal_text: copyRes.text,
      estimated_cost_brl: costPerProspect,
      is_simulated: cand.is_simulated ? 1 : 0,
      whatsapp_verified: waCheck?.checked && waCheck.exists ? 1 : 0,
      whatsapp_jid: waCheck?.jid ?? null,
      whatsapp_is_business: waCheck?.isBusiness ? 1 : 0,
      whatsapp_profile_name: waCheck?.profileName ?? null,
      whatsapp_audit_risk: resolvedMode === "google_maps_web" ? auditEval.risk : "SEGURO",
      whatsapp_audit_notes: resolvedMode === "google_maps_web" ? auditEval.reason : null,
    };

    if (dryRun) {
      added.push(leadPayload);
    } else {
      const res = upsertLead(db, leadPayload);
      added.push(res.lead);
    }
  }

  let runRecord = null;
  if (!dryRun) {
    runRecord = recordProspectingRun(db, {
      mode: resolvedMode,
      niche: resolvedNiche,
      query: effectiveQuery,
      city: city || targetCities.join(", "),
      requested_limit: targetCount,
      found_count: rawCandidates.length,
      qualified_count: added.length,
      skipped_duplicates: skippedDuplicates,
      skipped_blocklist: skippedBlocklist,
      skipped_unqualified: skippedUnqualified,
    });

    addAuditLog(db, {
      level: "info",
      category: "prospeccao",
      message: `Prospecção (${resolvedMode} · ${resolvedNiche}) concluída: ${added.length} qualificados, ${skippedDuplicates} duplicados, ${skippedBlocklist} bloqueados, ${skippedUnqualified} descartados.`,
      details: { city: city || "Todas", niche: resolvedNiche, runId: runRecord?.id },
    });
  }

  return {
    ok: true,
    dryRun,
    mode: resolvedMode,
    niche: resolvedNiche,
    query: effectiveQuery,
    requestedLimit: targetCount,
    foundCount: rawCandidates.length,
    qualifiedCount: added.length,
    skippedDuplicates,
    skippedBlocklist,
    skippedUnqualified,
    added,
    rejected,
    run: runRecord,
    prospectedToday: dryRun ? prospectedToday : prospectedToday + added.length,
    dailyLimit: maxDaily,
  };
}

/**
 * Audits all qualified leads in SQLite via Baileys onWhatsApp + getBusinessProfile + fetchStatus
 * and statically audits prospects/leads.json entries.
 */
export async function auditLeadsWhatsApp({ db, provider = null, workspaceRoot = "" }) {
  const leads = listLeads(db);
  const phoneCounts = new Map();
  for (const l of leads) {
    for (const k of phoneMatchKeys(l.whatsapp_digits ?? l.whatsapp)) {
      phoneCounts.set(k, (phoneCounts.get(k) || 0) + 1);
    }
  }

  const providerHealth = provider && typeof provider.healthCheck === "function" ? await provider.healthCheck() : null;
  const results = [];
  const summary = { seguro: 0, revisar: 0, bloquear: 0 };

  for (const lead of leads) {
    const keys = phoneMatchKeys(lead.whatsapp_digits ?? lead.whatsapp);
    const isDuplicate = keys.some((k) => (phoneCounts.get(k) || 0) > 1);

    let waCheck = null;
    if (provider && typeof provider.verifyWhatsAppAccount === "function") {
      waCheck = await provider.verifyWhatsAppAccount(lead.whatsapp_digits ?? lead.whatsapp);
      await new Promise((r) => setTimeout(r, 350));
    }

    const evaluation = classifyWhatsAppAuditRisk({ lead, waCheck, isDuplicate });
    if (evaluation.risk === "SEGURO") summary.seguro += 1;
    else if (evaluation.risk === "BLOQUEAR") summary.bloquear += 1;
    else summary.revisar += 1;

    const patch = {
      whatsapp_verified: waCheck?.checked && waCheck.exists ? 1 : 0,
      whatsapp_jid: waCheck?.jid ?? null,
      whatsapp_is_business: waCheck?.isBusiness ? 1 : 0,
      whatsapp_profile_name: waCheck?.profileName ?? null,
      whatsapp_audit_risk: evaluation.risk,
      whatsapp_audit_notes: evaluation.reason,
    };
    if (evaluation.risk === "BLOQUEAR") {
      patch.bot_paused = 1;
      patch.proposal_status = "rejeitada";
    }
    updateLeadState(db, lead.id, patch);
    if (waCheck?.checked && waCheck.exists && waCheck.jid) {
      syncResolvedWhatsAppToLeadsJson(workspaceRoot, {
        leadId: lead.id,
        jid: waCheck.jid,
        resolvedDigits: String(waCheck.jid).split("@")[0] || null,
      });
    }

    const origem = /appbarber/i.test(lead.motivo_selecao || "")
      ? "Manual / AppBarber"
      : /instagram/i.test(lead.motivo_selecao || "") || lead.instagram
        ? `${lead.fonte_dados || "Curadoria"} + Insta (${lead.instagram || "sim"})`
        : lead.fonte_dados || "Desconhecida";

    results.push({
      id: lead.id,
      nome: lead.nome,
      whatsapp: lead.whatsapp || lead.whatsapp_digits,
      whatsapp_digits: lead.whatsapp_digits,
      origem,
      place_id: lead.place_id || null,
      checked: Boolean(waCheck?.checked),
      exists: waCheck?.checked ? Boolean(waCheck.exists) : null,
      jid: waCheck?.jid || null,
      isBusiness: Boolean(waCheck?.isBusiness),
      profileName: waCheck?.profileName || "-",
      risk: evaluation.risk,
      reason: evaluation.reason,
    });
  }

  let leadsJsonAudit = [];
  if (workspaceRoot) {
    const jsonPath = path.join(workspaceRoot, "prospects", "leads.json");
    if (fs.existsSync(jsonPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        leadsJsonAudit = (Array.isArray(raw?.leads) ? raw.leads : []).map((item) => ({
          id: item.id,
          nome: item.nome,
          niche: item.niche || detectLeadNiche(item) || "outro",
          subnicho: item.subnicho,
          isBarbershop: isBarbershopLead(item),
          isDelivery: isDeliveryLead(item),
          isSupported: isSupportedLead(item),
          whatsapp: item.whatsapp_formatado || item.whatsapp,
          validBrMobile: isValidBrMobilePhone(item.whatsapp),
        }));
      } catch {
        leadsJsonAudit = [];
      }
    }
  }

  addAuditLog(db, {
    level: summary.bloquear > 0 ? "warn" : "info",
    category: "auditoria_whatsapp",
    message: `Auditoria WhatsApp concluída (${results.length} leads): ${summary.seguro} SEGURO, ${summary.revisar} REVISAR, ${summary.bloquear} BLOQUEAR.`,
  });

  return {
    ok: true,
    baileyState: providerHealth?.state || "unknown",
    auditedCount: results.length,
    summary,
    leads: results,
    leadsJsonAudit,
  };
}

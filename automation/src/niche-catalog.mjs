/**
 * Catálogo único de nichos (fonte única de verdade para Dashboard, Pipeline e Builders).
 * 4 pilares: barbearia, comida, automotivo, estetica-feminina.
 */

export const NICHE_CATALOG = [
  {
    id: "barbearia",
    label: "Barbearia",
    legacyNiche: "barbearia",
    builderKey: "barbearia-page",
    templateReady: true,
    prospectingEnabled: false,
    schemaJsonLd: "BarberShop",
    whatsappCard: {
      eyebrow: "PRÉVIA DO SEU NOVO SITE",
      subtitle: "Agendamento rápido · Direto no WhatsApp",
    },
    subcategorias: [
      {
        id: "barbearia-classica",
        label: "Barbearia clássica / barbershop",
        subcategoria: "barbearia-classica",
        termosBusca: ["barbearia", "barbershop", "barbearia clássica"],
        builderKey: "barbearia-page",
        templateReady: true,
        schemaJsonLd: "BarberShop",
      },
      {
        id: "salao-masculino",
        label: "Salão masculino",
        subcategoria: "salao-masculino",
        termosBusca: ["salão masculino", "corte masculino"],
        builderKey: "barbearia-page",
        templateReady: true,
        schemaJsonLd: "BarberShop",
      },
    ],
  },
  {
    id: "comida",
    label: "Comida",
    legacyNiche: "delivery",
    builderKey: "delivery",
    templateReady: true,
    prospectingEnabled: true,
    schemaJsonLd: "Restaurant",
    whatsappCard: {
      eyebrow: "PRÉVIA DO SEU NOVO CARDÁPIO",
      subtitle: "Pedidos direto no WhatsApp · Sem taxas de app",
    },
    upsell_maintenance: {
      obrigatorio: false,
      avulso_brl: 30,
      mensal_opcional_brl: 50,
      limite_pedidos_mes: 7,
      acumulativo: false,
      escopo: "Troca de preços, adição/remoção/pausa de itens e troca de fotos enviadas pelo WhatsApp, sem mudança de layout.",
    },
    subcategorias: [
      {
        id: "hamburgueria",
        label: "Hamburgueria",
        subcategoria: "hamburgueria",
        termosBusca: ["hamburgueria", "burger artesanal"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "FastFoodRestaurant",
      },
      {
        id: "pizzaria",
        label: "Pizzaria",
        subcategoria: "pizzaria",
        termosBusca: ["pizzaria", "pizza delivery"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "Restaurant",
      },
      {
        id: "sushi",
        label: "Sushi / Comida asiática",
        subcategoria: "sushi",
        termosBusca: ["sushi", "restaurante japonês", "temakeria", "comida japonesa"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "Restaurant",
      },
      {
        id: "restaurante",
        label: "Restaurante",
        subcategoria: "restaurante",
        termosBusca: ["restaurante", "restaurante delivery"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "Restaurant",
      },
      {
        id: "marmitaria",
        label: "Marmitaria",
        subcategoria: "marmitaria",
        termosBusca: ["marmitaria", "marmitex delivery"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "FoodEstablishment",
      },
      {
        id: "acai",
        label: "Açaí",
        subcategoria: "acai",
        termosBusca: ["açaí", "açaiteria delivery"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "IceCreamShop",
      },
      {
        id: "confeitaria",
        label: "Confeitaria / Doceria",
        subcategoria: "confeitaria",
        termosBusca: ["confeitaria", "doceria", "bolos e doces"],
        builderKey: "delivery",
        templateReady: true,
        schemaJsonLd: "Bakery",
      },
    ],
  },
  {
    id: "automotivo",
    label: "Sistema / Estética Automotiva",
    legacyNiche: "landing",
    builderKey: "auto-a1",
    templateReady: true,
    prospectingEnabled: false,
    schemaJsonLd: "AutoRepair",
    whatsappCard: {
      eyebrow: "PRÉVIA DO SEU NOVO SITE",
      subtitle: "Orçamento e agenda · Direto no WhatsApp",
    },
    subcategorias: [
      {
        id: "estetica-automotiva",
        label: "Estética automotiva / Polimento / Vitrificação",
        subcategoria: "estetica-automotiva",
        termosBusca: ["estética automotiva", "polimento automotivo", "vitrificação automotiva"],
        builderKey: "auto-a1",
        templateReady: true,
        schemaJsonLd: "AutoWash",
      },
      {
        id: "lavagem-automotiva",
        label: "Lavagem automotiva",
        subcategoria: "lavagem-automotiva",
        termosBusca: ["lavagem automotiva", "lava rápido"],
        builderKey: "auto-a1",
        templateReady: true,
        schemaJsonLd: "AutoWash",
      },
      {
        id: "oficina-mecanica",
        label: "Oficina / Mecânica",
        subcategoria: "oficina-mecanica",
        termosBusca: ["oficina mecânica", "mecânica automotiva"],
        builderKey: "auto-a2",
        templateReady: true,
        schemaJsonLd: "AutoRepair",
      },
      {
        id: "som-acessorios",
        label: "Som e acessórios automotivos",
        subcategoria: "som-acessorios",
        termosBusca: ["som automotivo", "acessórios automotivos"],
        builderKey: "auto-a2",
        templateReady: true,
        schemaJsonLd: "AutoPartsStore",
      },
    ],
  },
  {
    id: "estetica-feminina",
    label: "Estética Feminina",
    legacyNiche: "landing",
    builderKey: "beauty-e1",
    templateReady: true,
    prospectingEnabled: false,
    schemaJsonLd: "BeautySalon",
    whatsappCard: {
      eyebrow: "PRÉVIA DO SEU NOVO SITE",
      subtitle: "Agendamento fácil · Direto no WhatsApp",
    },
    subcategorias: [
      {
        id: "clinica-estetica",
        label: "Clínica de estética",
        subcategoria: "clinica-estetica",
        termosBusca: ["clínica de estética", "estética facial"],
        builderKey: "beauty-e1",
        templateReady: true,
        schemaJsonLd: "HealthAndBeautyBusiness",
      },
      {
        id: "esteticista",
        label: "Esteticista",
        subcategoria: "esteticista",
        termosBusca: ["esteticista", "estética corporal"],
        builderKey: "beauty-e1",
        templateReady: true,
        schemaJsonLd: "BeautySalon",
      },
      {
        id: "manicure-nail",
        label: "Manicure / Nail designer",
        subcategoria: "manicure-nail",
        termosBusca: ["manicure", "nail designer", "alongamento de unhas"],
        builderKey: "beauty-e2",
        templateReady: true,
        schemaJsonLd: "NailSalon",
      },
      {
        id: "cilios-sobrancelhas",
        label: "Cílios e sobrancelhas",
        subcategoria: "cilios-sobrancelhas",
        termosBusca: ["extensão de cílios", "design de sobrancelhas", "lash designer"],
        builderKey: "beauty-e2",
        templateReady: true,
        schemaJsonLd: "BeautySalon",
      },
      {
        id: "salao-feminino",
        label: "Salão feminino",
        subcategoria: "salao-feminino",
        termosBusca: ["salão de beleza feminino", "cabeleireiro feminino"],
        builderKey: "beauty-e2",
        templateReady: true,
        schemaJsonLd: "BeautySalon",
      },
    ],
  },
];

export const ACTIVE_PROSPECT_NICHES = Object.freeze(["comida"]);
export const COMIDA_AUTO_ROTATION = Object.freeze(["hamburgueria", "pizzaria", "sushi", "restaurante"]);

export function isNicheProspectingEnabled(categoryId = "") {
  const cat = getNicheCategory(categoryId);
  return Boolean(cat && cat.prospectingEnabled === true);
}

export function getNicheCategory(categoryId = "") {
  const key = String(categoryId || "").trim().toLowerCase();
  return NICHE_CATALOG.find((c) => c.id === key) || null;
}

export function getNicheSubcategory(categoryId = "", subcategoryId = "") {
  const cat = getNicheCategory(categoryId);
  if (!cat) return null;
  const subKey = String(subcategoryId || "").trim().toLowerCase();
  if (!subKey) return cat.subcategorias[0] || null;
  return cat.subcategorias.find((s) => s.id === subKey || s.subcategoria === subKey) || null;
}

export const WHATSAPP_CARD_FOOTER = "Site pronto · Acesse o link abaixo para testar";

export function getWhatsappCardCopy(input = {}) {
  const taxonomy = resolveLeadTaxonomy(input);
  const cat = getNicheCategory(taxonomy.categoria) || NICHE_CATALOG[0];
  const card = cat.whatsappCard || {
    eyebrow: "PRÉVIA DO SEU NOVO SITE",
    subtitle: "Agendamento rápido · Direto no WhatsApp",
  };
  return {
    categoria: cat.id,
    eyebrow: card.eyebrow,
    subtitle: card.subtitle,
    footer: WHATSAPP_CARD_FOOTER,
  };
}

/**
 * Resolve metadados completos (compatível com leads legados que só têm `niche` / `subnicho`).
 */
export function resolveLeadTaxonomy({ categoria = "", subcategoria = "", niche = "", subnicho = "" } = {}) {
  const explicitCat = getNicheCategory(categoria);
  if (explicitCat) {
    const sub = getNicheSubcategory(explicitCat.id, subcategoria) || explicitCat.subcategorias[0];
    return {
      categoria: explicitCat.id,
      categoriaLabel: explicitCat.label,
      subcategoria: sub.id,
      subcategoriaLabel: sub.label,
      builderKey: sub.builderKey,
      templateReady: Boolean(sub.templateReady),
      schemaJsonLd: sub.schemaJsonLd,
      legacyNiche: explicitCat.legacyNiche,
      termosBusca: sub.termosBusca,
    };
  }

  // Fallback para leads antigos no SQLite (sem quebrar nada existente)
  const legacy = String(niche || "barbearia").trim().toLowerCase();
  const subProbe = String(subnicho || subcategoria || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

  if (legacy === "delivery") {
    const match =
      NICHE_CATALOG[1].subcategorias.find((s) => subProbe.includes(s.id) || s.termosBusca.some((t) => subProbe.includes(t))) ||
      NICHE_CATALOG[1].subcategorias[0];
    return {
      categoria: "comida",
      categoriaLabel: "Comida",
      subcategoria: match.id,
      subcategoriaLabel: match.label,
      builderKey: match.builderKey,
      templateReady: true,
      schemaJsonLd: match.schemaJsonLd,
      legacyNiche: "delivery",
      termosBusca: match.termosBusca,
    };
  }

  if (legacy === "landing") {
    const autoHit = NICHE_CATALOG[2].subcategorias.find((s) => subProbe.includes(s.id) || s.termosBusca.some((t) => subProbe.includes(t)));
    if (autoHit) {
      return {
        categoria: "automotivo",
        categoriaLabel: NICHE_CATALOG[2].label,
        subcategoria: autoHit.id,
        subcategoriaLabel: autoHit.label,
        builderKey: autoHit.builderKey,
        templateReady: false,
        schemaJsonLd: autoHit.schemaJsonLd,
        legacyNiche: "landing",
        termosBusca: autoHit.termosBusca,
      };
    }
    const femHit = NICHE_CATALOG[3].subcategorias.find((s) => subProbe.includes(s.id) || s.termosBusca.some((t) => subProbe.includes(t)));
    if (femHit) {
      return {
        categoria: "estetica-feminina",
        categoriaLabel: NICHE_CATALOG[3].label,
        subcategoria: femHit.id,
        subcategoriaLabel: femHit.label,
        builderKey: femHit.builderKey,
        templateReady: false,
        schemaJsonLd: femHit.schemaJsonLd,
        legacyNiche: "landing",
        termosBusca: femHit.termosBusca,
      };
    }
    return {
      categoria: "automotivo",
      categoriaLabel: NICHE_CATALOG[2].label,
      subcategoria: "oficina-mecanica",
      subcategoriaLabel: "Oficina / Mecânica",
      builderKey: "automotivo-pending",
      templateReady: false,
      schemaJsonLd: "AutoRepair",
      legacyNiche: "landing",
      termosBusca: ["oficina mecânica"],
    };
  }

  const defSub = NICHE_CATALOG[0].subcategorias[0];
  return {
    categoria: "barbearia",
    categoriaLabel: "Barbearia",
    subcategoria: defSub.id,
    subcategoriaLabel: defSub.label,
    builderKey: defSub.builderKey,
    templateReady: true,
    schemaJsonLd: defSub.schemaJsonLd,
    legacyNiche: "barbearia",
    termosBusca: defSub.termosBusca,
  };
}

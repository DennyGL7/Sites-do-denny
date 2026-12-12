import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDb } from "../src/db.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { buildDeliveryDemoForLead } from "../src/builders/delivery.mjs";
import { buildLandingDemoForLead } from "../src/builders/landing.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const PLAYBOOK_PATH = path.join(WORKSPACE_ROOT, "automation", "config", "playbook.json");
const playbook = fs.existsSync(PLAYBOOK_PATH)
  ? JSON.parse(fs.readFileSync(PLAYBOOK_PATH, "utf8"))
  : {};

const PORTFOLIO_MODELS = [
  {
    folder: "modelo-barbearia",
    builder: buildBarbeariaDemoForLead,
    lead: {
      id: "modelo-barbearia",
      demo_folder: "modelo-barbearia",
      demo_mode: true,
      nome: "Barbearia Navalha do Norte — Modelo Demonstrativo",
      subnicho: "Barbearia",
      niche: "barbearia",
      cidade: "Paulista",
      bairro: "Janga",
      estado: "PE",
      endereco: "Janga, Paulista/PE (Localidade Ilustrativa)",
      whatsapp: "",
      whatsapp_digits: "",
      brand_accent: "#D9A438",
      qualified: 1,
      stage: "qualificado",
      hours: {
        days: [
          { day: 0, closed: true },
          { day: 1, open: "09:00", close: "19:00" },
          { day: 2, open: "09:00", close: "19:00" },
          { day: 3, open: "09:00", close: "19:00" },
          { day: 4, open: "09:00", close: "19:00" },
          { day: 5, open: "09:00", close: "19:00" },
          { day: 6, open: "09:00", close: "19:00" },
        ],
      },
      services: [
        { id: "corte", name: "Corte Masculino", category: "corte-barba", categoryLabel: "Corte & Barba", price: 35, priceLabel: "R$ 35,00", duration: 30, featured: true, fromPrice: false },
        { id: "barboterapia", name: "Barba / Barboterapia", category: "corte-barba", categoryLabel: "Corte & Barba", price: 30, priceLabel: "R$ 30,00", duration: 30, featured: true, fromPrice: false },
        { id: "corte-barba", name: "Corte + Barba", category: "corte-barba", categoryLabel: "Corte & Barba", price: 55, priceLabel: "R$ 55,00", duration: 60, featured: true, fromPrice: false },
        { id: "acabamento", name: "Acabamento (Pezinho)", category: "corte-barba", categoryLabel: "Corte & Barba", price: 15, priceLabel: "R$ 15,00", duration: 15, featured: false, fromPrice: false },
        { id: "sobrancelha", name: "Sobrancelha", category: "corte-barba", categoryLabel: "Corte & Barba", price: 15, priceLabel: "R$ 15,00", duration: 15, featured: false, fromPrice: false },
      ],
    },
  },
  {
    folder: "modelo-delivery",
    builder: buildDeliveryDemoForLead,
    lead: {
      id: "modelo-delivery",
      demo_folder: "modelo-delivery",
      demo_mode: true,
      nome: "Brava Burger & Grill — Modelo Demonstrativo",
      subnicho: "Hamburgueria Artesanal",
      niche: "delivery",
      cidade: "Abreu e Lima",
      bairro: "Centro",
      estado: "PE",
      endereco: "Centro, Abreu e Lima/PE (Localidade Ilustrativa)",
      whatsapp: "",
      whatsapp_digits: "",
      brand_accent: "#EA580C",
      delivery_time: "35–50 min (demonstrativo)",
      qualified: 1,
      stage: "qualificado",
      menu_override: {
        subtype: "burger",
        categories: [
          { id: "artesanais", label: "Artesanais" },
          { id: "combos", label: "Combos" },
          { id: "acompanhamentos", label: "Acompanhamentos" },
          { id: "bebidas", label: "Bebidas" },
          { id: "sobremesas", label: "Sobremesas" },
        ],
        items: [
          {
            id: "classic-smash-cheddar",
            category: "artesanais",
            name: "Classic Smash Cheddar",
            description: "Pão brioche selado na manteiga, blend bovino 150g, cheddar cremoso, alface, tomate e molho da casa.",
            price: 24.9,
            badge: "Mais Pedido",
            imageFile: "burger-classic.jpg",
          },
          {
            id: "double-smash-bacon",
            category: "artesanais",
            name: "Double Smash Bacon",
            description: "Dois blends 120g prensados na chapa, dobro de cheddar, bacon crocante e cebola caramelizada.",
            price: 31.9,
            badge: "Campeão",
            imageFile: "burger-duplo.jpg",
          },
          {
            id: "crispy-chicken-especial",
            category: "artesanais",
            name: "Crispy Chicken Especial",
            description: "Filé de frango empanado crocante, alface americana e maionese de ervas no brioche.",
            price: 26.9,
            badge: null,
            imageFile: "burger-frango.jpg",
          },
          {
            id: "combo-brasa",
            category: "combos",
            name: "Combo Brasa + Fritas + Refri",
            description: "Burger artesanal 160g no brioche + porção individual de batata rústica + lata 350ml.",
            price: 36.9,
            badge: "Mais Pedido",
            imageFile: "combo-box.jpg",
          },
          {
            id: "combo-duplo",
            category: "combos",
            name: "Combo Duplo para 2 Pessoas",
            description: "2 Cheeseburgers clássicos + 2 batatas crocantes + 2 refrigerantes lata.",
            price: 62.9,
            badge: "Ideal pra dividir",
            imageFile: "burger-duplo.jpg",
          },
          {
            id: "batata-rustica",
            category: "acompanhamentos",
            name: "Batata Rústica Crocante",
            description: "Porção generosa de batatas temperadas com páprica defumada e alecrim.",
            price: 14.9,
            badge: null,
            imageFile: "combo-box.jpg",
          },
          {
            id: "refri-lata",
            category: "bebidas",
            name: "Refrigerante Lata 350ml",
            description: "Coca-Cola, Guaraná Antarctica ou Sprite bem gelado.",
            price: 6.5,
            badge: null,
            imageFile: "bebida-refri.jpg",
          },
          {
            id: "refri-1l",
            category: "bebidas",
            name: "Refrigerante 1 Litro",
            description: "Ideal para acompanhar seu combo em família.",
            price: 11.0,
            badge: null,
            imageFile: "bebida-refri.jpg",
          },
          {
            id: "brownie-calda",
            category: "sobremesas",
            name: "Brownie Quente com Calda",
            description: "Brownie artesanal de chocolate meio amargo com ganache cremosa.",
            price: 16.9,
            badge: "Sobremesa",
            imageFile: "sobremesa-doce.jpg",
          },
          {
            id: "mini-box-doce",
            category: "sobremesas",
            name: "Mini Box Churros & Doce (Modelo)",
            description: "Porção doce artesanal para fechar o pedido com chave de ouro.",
            price: 18.9,
            badge: null,
            imageFile: "sobremesa-doce.jpg",
          },
        ],
      },
    },
  },
  {
    folder: "modelo-landing",
    builder: buildLandingDemoForLead,
    lead: {
      id: "modelo-landing",
      demo_folder: "modelo-landing",
      demo_mode: true,
      nome: "NorteVolt Elétrica & Manutenção — Modelo Demonstrativo",
      subnicho: "Eletricista",
      segment: "eletricista",
      niche: "landing",
      cidade: "Igarassu",
      bairro: "Centro",
      estado: "PE",
      endereco: "",
      whatsapp: "",
      whatsapp_digits: "",
      brand_accent: "#2563EB",
      qualified: 1,
      stage: "qualificado",
      hours: {
        days: [
          { day: 0, closed: true },
          { day: 1, open: "08:00", close: "18:00" },
          { day: 2, open: "08:00", close: "18:00" },
          { day: 3, open: "08:00", close: "18:00" },
          { day: 4, open: "08:00", close: "18:00" },
          { day: 5, open: "08:00", close: "18:00" },
          { day: 6, open: "08:00", close: "13:00" },
        ],
      },
    },
  },
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-portfolio-"));
const db = initDb(path.join(tmpDir, "portfolio.db"));

try {
  for (const model of PORTFOLIO_MODELS) {
    const targetDir = path.join(WORKSPACE_ROOT, "sites", model.folder);
    if (fs.existsSync(targetDir)) {
      console.error(`ABORTADO: diretório sites/${model.folder} já existe. Nenhum arquivo foi sobrescrito.`);
      process.exitCode = 1;
      continue;
    }

    const res = await model.builder({
      db,
      workspaceRoot: WORKSPACE_ROOT,
      lead: model.lead,
      playbook,
    });

    if (!res.ok) {
      throw new Error(`Falha ao gerar ${model.folder}: ${res.message || res.error}`);
    }
    console.log(`OK ${model.folder} gerado em ${res.dir}`);
  }
} finally {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

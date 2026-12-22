import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const mockDb = { prepare: () => ({ get: () => null, run: () => ({}) }) };

function makeTmpWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-emil-test-"));
  fs.mkdirSync(path.join(ws, "templates"), { recursive: true });
  fs.mkdirSync(path.join(ws, "automation"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "templates", "barbearia-padrao"), path.join(ws, "templates", "barbearia-padrao"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "assets"), path.join(ws, "automation", "assets"), { recursive: true });
  return ws;
}

test("Barbearia modular CSS follows DESIGN_SYSTEM.md dark/editorial, portrait framing and reduced-motion rules", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");
  const js = fs.readFileSync(path.join(REPO_ROOT, "templates", "barbearia-padrao", "script.js"), "utf8");

  assert.match(css, /--bg:\s*#0b0b0c/i);
  assert.match(css, /--fg:\s*#f2efe9/i);
  assert.match(css, /--accent:\s*var\(--brand-accent/);
  assert.match(css, /object-position:\s*var\(--hero-pos,\s*center 15%\)/);
  assert.match(css, /aspect-ratio:\s*4\s*\/\s*5/);
  assert.match(css, /:active\s*\{\s*transform:\s*scale\(0\.97\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(js, /America\/Sao_Paulo/);
  assert.match(js, /data-detail-open/);
});

test("All generated img tags include explicit width/height, viewport-fit=cover and #0b0b0c theme-color across SP cities", async () => {
  const ws = makeTmpWorkspace();
  try {
    const cities = [
      { id: "emil-sp-indaiatuba", nome: "Barbearia Indaiatuba Teste", cidade: "Indaiatuba", estado: "SP" },
      { id: "emil-sp-campinas", nome: "Barbearia Campinas Teste", cidade: "Campinas", estado: "SP" },
      { id: "emil-sp-ribeirao", nome: "Barbearia Ribeirão Teste", cidade: "Ribeirão Preto", estado: "SP" },
      { id: "emil-sp-sorocaba", nome: "Barbearia Sorocaba Teste", cidade: "Sorocaba", estado: "SP" },
    ];

    for (const lead of cities) {
      const res = await buildBarbeariaDemoForLead({ db: mockDb, workspaceRoot: ws, lead });
      assert.equal(res.ok, true);
      const html = fs.readFileSync(path.join(res.dir, "index.html"), "utf8");

      assert.match(html, /viewport-fit=cover/);
      assert.ok(html.includes('<meta name="theme-color" content="#0b0b0c">'), "Expected dark editorial theme-color #0b0b0c");
      assert.ok(html.includes('fetchpriority="high"'), "Hero image must have fetchpriority=high");
      assert.ok(html.includes('loading="lazy"'), "Below-the-fold images must use loading=lazy");

      const imgTags = html.match(/<img\b[^>]*>/gi) || [];
      assert.ok(imgTags.length >= 2, `Expected >= 2 img tags for ${lead.cidade}`);
      for (const tag of imgTags) {
        assert.match(tag, /\bwidth="\d+"/, `Missing width on ${tag}`);
        assert.match(tag, /\bheight="\d+"/, `Missing height on ${tag}`);
      }
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("Break-UI extreme content: 45+ char brand name, long address, 1 service with no numeric price", async () => {
  const ws = makeTmpWorkspace();
  try {
    const res = await buildBarbeariaDemoForLead({
      db: mockDb,
      workspaceRoot: ws,
      lead: {
        id: "emil-break-extreme",
        nome: "Barbearia Tradicional & Estética Masculina Dom Pedro Segundo Unidade Centro",
        art_direction: "heritage",
        endereco: "Avenida Governador Agamenon Magalhães, 1450, Sala 204, Bloco B, Boa Vista, Recife - PE, CEP 50050-290",
        whatsapp: "81999990009",
        services: [{ name: "Corte Clássico na Tesoura", price: 0, category: "cortes", description: "Acabamento tradicional." }],
      },
    });
    assert.equal(res.ok, true);
    const html = fs.readFileSync(path.join(res.dir, "index.html"), "utf8");
    assert.match(html, /Consulte valores/);
    assert.ok(!html.includes('id="b-services-filters"'), "Single service should not render filter bar");
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

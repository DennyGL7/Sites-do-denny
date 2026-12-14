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

test("Barbearia V3 CSS includes Emil Kowalski CLS, mobile-native, motion and break-ui rules", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "templates", "barbearia-padrao", "styles.css"), "utf8");

  // Font metric fallbacks (fix-layout-shift)
  assert.match(css, /@font-face\s*\{[\s\S]*Plus Jakarta Sans Fallback[\s\S]*size-adjust:/);
  assert.match(css, /ascent-override:/);
  assert.match(css, /descent-override:/);

  // Motion tokens & tactile feedback (emil-design-eng + animate)
  assert.match(css, /--ease-out-quart:/);
  assert.match(css, /--ease-out-quint:/);
  assert.match(css, /--ease-snappy:/);
  assert.match(css, /--dur-fast:/);
  assert.match(css, /--dur-base:/);
  assert.match(css, /--dur-slow:/);
  assert.match(css, /:active\s*\{[\s\S]*transform:\s*scale\(0\.98\)/);
  assert.match(css, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*opacity\s+150ms\s+ease/);

  // Mobile-native & safe-area
  assert.match(css, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /env\(safe-area-inset-top/);
  assert.match(css, /\.b-filter-btn\s*\{[\s\S]*min-height:\s*44px/);
  assert.match(css, /input,\s*select,\s*textarea\s*\{[\s\S]*font-size:\s*16px/);

  // Break-UI guards
  assert.match(css, /overflow-wrap:\s*anywhere/);
});

test("All generated img tags include explicit width/height and viewport-fit=cover across all 4 directions", async () => {
  const ws = makeTmpWorkspace();
  try {
    const directions = [
      { id: "emil-dir-heritage", nome: "Barbearia Heritage Teste", art_direction: "heritage", expectedTheme: "#F7F4EE" },
      { id: "emil-dir-street", nome: "Street Fade Club Teste", art_direction: "street-dark", expectedTheme: "#141415" },
      { id: "emil-dir-minimal", nome: "Prime Grooming Teste", art_direction: "grooming-minimal", expectedTheme: "#FAFAFA" },
      { id: "emil-dir-industrial", nome: "Voltz Craft Teste", art_direction: "industrial-craft", expectedTheme: "#EFECE6" },
    ];

    for (const lead of directions) {
      const res = await buildBarbeariaDemoForLead({ db: mockDb, workspaceRoot: ws, lead });
      assert.equal(res.ok, true);
      const html = fs.readFileSync(path.join(res.dir, "index.html"), "utf8");

      assert.match(html, /viewport-fit=cover/);
      assert.ok(html.includes(`<meta name="theme-color" content="${lead.expectedTheme}">`), `Expected theme-color ${lead.expectedTheme}`);

      const imgTags = html.match(/<img\b[^>]*>/gi) || [];
      assert.ok(imgTags.length >= 6, `Expected >= 6 img tags for ${lead.art_direction}`);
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

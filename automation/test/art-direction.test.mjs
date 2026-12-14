import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { selectBarbeariaArtDirection, normalizeArtDirection } from "../src/art-direction.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { extractPaletteFromLogoBuffer } from "../src/logo-palette.mjs";
import { buildBrandThemeCss } from "../src/builders/shared.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makeTmpWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "site-denny-artdir-"));
  fs.mkdirSync(path.join(ws, "templates"), { recursive: true });
  fs.mkdirSync(path.join(ws, "automation"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "templates", "barbearia-padrao"), path.join(ws, "templates", "barbearia-padrao"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "assets"), path.join(ws, "automation", "assets"), { recursive: true });
  return ws;
}

const mockDb = { prepare: () => ({ get: () => null, run: () => ({}) }) };

test("Art direction normalization and deterministic auto-selection", () => {
  assert.equal(normalizeArtDirection("HERITAGE"), "heritage");
  assert.equal(normalizeArtDirection("invalid-dir"), null);

  const monsieur = selectBarbeariaArtDirection({
    lead: { nome: "Monsieur Barbearia", bairro: "Casa Forte", cidade: "Recife" },
    palette: { brandRaw: "#3A3839", accentRaw: "#6C282C", source: "logo_extracted" },
    logoVariants: { format: "horizontal" },
    approvedSlots: null,
  });
  assert.equal(monsieur.key, "heritage");
  assert.equal(monsieur.mode, "auto");
  assert.ok(monsieur.criteria.length >= 2);

  const voltz = selectBarbeariaArtDirection({
    lead: { nome: "Voltz Barbearia", bairro: "Casa Amarela", cidade: "Recife" },
    palette: { brandRaw: "#111214", accentRaw: "#F2B705", source: "logo_extracted" },
    logoVariants: { format: "square" },
    approvedSlots: null,
  });
  assert.equal(voltz.key, "industrial-craft");
  assert.equal(voltz.mode, "auto");

  const street = selectBarbeariaArtDirection({
    lead: { nome: "Fade Street Barber Club", bairro: "Boa Viagem", cidade: "Recife" },
    palette: { brandRaw: "#141415", accentRaw: "#D94E28", source: "logo_extracted" },
    logoVariants: { format: "horizontal" },
    approvedSlots: { hero: { photo: { width: 1600, height: 900 } }, gallery: [{}, {}] },
  });
  assert.equal(street.key, "street-dark");
  assert.equal(street.mode, "auto");

  const minimal = selectBarbeariaArtDirection({
    lead: { nome: "Prime Grooming Concept", bairro: "Derby", cidade: "Recife" },
    palette: { brandRaw: "#1C1D20", accentRaw: "#E8E4DC", source: "logo_monochrome" },
    logoVariants: { format: "horizontal" },
    approvedSlots: null,
  });
  assert.equal(minimal.key, "grooming-minimal");
  assert.equal(minimal.mode, "auto");

  const forced = selectBarbeariaArtDirection({
    lead: { nome: "Monsieur Barbearia", art_direction: "industrial-craft" },
    palette: { brandRaw: "#3A3839", accentRaw: "#6C282C" },
  });
  assert.equal(forced.key, "industrial-craft");
  assert.equal(forced.mode, "manual");
});

test("Polymorphic HTML generation across all 4 directions & manifest audit", async () => {
  const ws = makeTmpWorkspace();
  try {
    const cases = [
      { slug: "demo-eval-heritage", nome: "Monsieur Barbearia Teste", dir: "heritage", expectedHero: "b-hero-split", expectedSvc: "b-services-menu" },
      { slug: "demo-eval-street", nome: "Street Fade Club Teste", dir: "street-dark", expectedHero: "b-hero-stage", expectedSvc: "b-services-grid" },
      { slug: "demo-eval-minimal", nome: "Prime Grooming Teste", dir: "grooming-minimal", expectedHero: "b-hero-minimal", expectedSvc: "b-services-table" },
      { slug: "demo-eval-industrial", nome: "Voltz Barbearia Teste", dir: "industrial-craft", expectedHero: "b-hero-ind-grid", expectedSvc: "b-services-grid" },
    ];

    for (const c of cases) {
      const out = await buildBarbeariaDemoForLead({
        db: mockDb,
        workspaceRoot: ws,
        lead: {
          id: c.slug,
          demo_slug: c.slug,
          nome: c.nome,
          bairro: "Casa Forte",
          cidade: "Recife",
          endereco: "Rua Exemplo, 100 - Casa Forte, Recife - PE, 52061-060",
          whatsapp: "(81) 99999-0001",
          whatsapp_digits: "5581999990001",
          art_direction: c.dir,
          services: [
            { id: "s1", name: "Corte Masculino", category: "cabelo", categoryLabel: "Cabelo", price: 50, priceText: "R$ 50", featured: true },
            { id: "s2", name: "Barba", category: "barba", categoryLabel: "Barba", price: 40, priceText: "R$ 40", featured: false },
          ],
        },
      });
      assert.equal(out.ok, true);
      const demoDir = path.join(ws, "sites", c.slug);
      const html = fs.readFileSync(path.join(demoDir, "index.html"), "utf8");
      assert.ok(html.includes(`data-art-direction="${c.dir}"`), `${c.dir} must set data-art-direction`);
      assert.ok(html.includes(c.expectedHero), `${c.dir} must render ${c.expectedHero}`);
      assert.ok(html.includes(c.expectedSvc), `${c.dir} must render ${c.expectedSvc}`);
      const manifest = JSON.parse(fs.readFileSync(path.join(demoDir, "build-manifest.json"), "utf8"));
      assert.equal(manifest.artDirection.key, c.dir);
      assert.equal(manifest.artDirection.mode, "manual");
      // Rule 4 & Rule 7: illustrative gallery has no redundant figcaption; preview bar is inside footer
      const galleryBlock = html.match(/<div class="b-gallery-grid[\s\S]*?<\/section>/)?.[0] || "";
      assert.equal(galleryBlock.includes("<figcaption>"), false, `${c.dir} illustrative gallery must omit redundant captions`);
      const footerBlock = html.match(/<footer class="b-footer">[\s\S]*?<\/footer>/)?.[0] || "";
      assert.ok(footerBlock.includes("demo-preview-bar"), `${c.dir} must place preview bar inside footer`);
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("WCAG AA accentOnLight preserves authentic dark logo color and darkens bright colors", async () => {
  const burgundySvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="36" fill="#6C282C"/></svg>');
  const burgundyPal = await extractPaletteFromLogoBuffer(burgundySvg);
  assert.equal(burgundyPal.accentOnLight, "#6C282C", "Dark burgundy meets WCAG AA on light paper and stays authentic");

  const amberSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#111214"/><circle cx="60" cy="60" r="36" fill="#F2B705"/></svg>');
  const amberPal = await extractPaletteFromLogoBuffer(amberSvg);
  assert.notEqual(amberPal.accentOnLight, "#F2B705", "Bright amber must be darkened for WCAG AA on light surface");

  const css = buildBrandThemeCss(burgundyPal);
  assert.ok(css.includes("--b-accent-on-light: #6C282C;"));
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  analyzeImageVisualSignals,
  categoryToSlot,
  classifyImageWithSemantics,
  extractEntitiesFromText,
  INTEL_CATEGORIES,
  prepareApprovedV3Assets,
} from "../src/barbearia-intel.mjs";
import { buildBarbeariaDemoForLead } from "../src/builders/barbearia.mjs";
import { initDb, upsertLead } from "../src/db.mjs";
import { enhanceAndBuildResponsiveAssets, SLOT_SPECS } from "../src/photo-enhancer.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makeTmpDir(prefix = "site-denny-vis-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("10 semantic categories, entity extraction, graphic detection and no hallucination on illegible image", async () => {
  for (const cat of ["cortes", "equipe", "produtos", "ambiente", "atendimento", "flyer", "horarios", "informativo", "logo", "outros"]) {
    assert.ok(INTEL_CATEGORIES.includes(cat), `Missing category ${cat}`);
  }

  // Uniform solid graphic buffer -> detected as graphic art
  const flatGraphic = await sharp({
    create: { width: 800, height: 1200, channels: 3, background: { r: 30, g: 30, b: 32 } },
  }).png().toBuffer();

  const sig = await analyzeImageVisualSignals(flatGraphic);
  assert.equal(sig.ok, true);
  assert.equal(sig.isGraphicArt, true);

  // Illegible graphic with no OCR/caption -> must NOT invent names/text, falls back safely
  const illegible = await classifyImageWithSemantics({ bufferOrPath: flatGraphic, caption: "image" });
  assert.equal(illegible.extractedText, "");
  assert.equal(illegible.detectedEntities.barberNames.length, 0);
  assert.equal(illegible.detectedEntities.foundedYear, "");

  // Entity extraction
  const ent = extractEntitiesFromText("Dom Murilo's Barbearia DESDE 2017 · SEG A SÁB 8H ÀS 19H · DOMINGO 8H ÀS 14H · Barbeiro Matheus · Barbeiro Murilo · Pasta Premium Fox");
  assert.equal(ent.foundedYear, "2017");
  assert.ok(ent.hoursText.includes("SEG A SÁB"));
  assert.deepEqual(ent.barberNames, ["Matheus", "Murilo"]);
  assert.ok(ent.productNames.length >= 1);
});

test("categoryToSlot strictly blocks flyers, horarios, informativos and outros from Lookbook", () => {
  assert.equal(categoryToSlot("cortes"), "gallery");
  assert.equal(categoryToSlot("equipe"), "team");
  assert.equal(categoryToSlot("produtos"), "products");
  assert.equal(categoryToSlot("ambiente"), "experienceList");
  assert.equal(categoryToSlot("atendimento"), "experienceList");
  assert.equal(categoryToSlot("flyer"), "commercialInfo");
  assert.equal(categoryToSlot("horarios"), "commercialInfo");
  assert.equal(categoryToSlot("informativo"), "commercialInfo");
  assert.equal(categoryToSlot("outros"), "unassigned");
  assert.equal(categoryToSlot("logo"), "logo");
});

test("photo-enhancer preserves aspect ratio (fit: inside) for products, team and commercial_info", async () => {
  assert.equal(SLOT_SPECS.products.fit, "inside");
  assert.equal(SLOT_SPECS.team.fit, "inside");
  assert.equal(SLOT_SPECS.commercial_info.fit, "inside");

  const tmp = makeTmpDir();
  try {
    // Tall 2:3 product image -> must preserve portrait aspect ratio instead of 1:1 square crop
    const tallProd = await sharp({
      create: { width: 800, height: 1200, channels: 3, background: { r: 180, g: 150, b: 120 } },
    })
      .composite([{
        input: await sharp({ create: { width: 700, height: 300, channels: 3, background: { r: 240, g: 240, b: 240 } } }).png().toBuffer(),
        top: 850,
        left: 50,
      }])
      .png()
      .toBuffer();

    const res = await enhanceAndBuildResponsiveAssets({
      sourceBuffer: tallProd,
      outDir: tmp,
      slot: "products",
      baseName: "prod-aspect-test",
    });
    assert.equal(res.ok, true);
    const outMeta = await sharp(path.join(tmp, res.files.desktopJpg)).metadata();
    assert.ok(outMeta.height > outMeta.width, `Expected portrait preserved, got ${outMeta.width}x${outMeta.height}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Real Don Murilo's assets pipeline in isolated temp dir (without touching sites/)", async () => {
  const realMuriloDir = path.join(REPO_ROOT, "sites", "demo-barbearia-don-murilo-s");
  if (!fs.existsSync(realMuriloDir)) return;

  const ws = makeTmpDir("site-denny-murilo-sim-");
  fs.mkdirSync(path.join(ws, "templates"), { recursive: true });
  fs.mkdirSync(path.join(ws, "automation", "data"), { recursive: true });
  fs.mkdirSync(path.join(ws, "sites", "demo-sim-murilo", "intel-raw"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "templates", "barbearia-padrao"), path.join(ws, "templates", "barbearia-padrao"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "automation", "assets"), path.join(ws, "automation", "assets"), { recursive: true });
  fs.cpSync(path.join(realMuriloDir, "intel-raw"), path.join(ws, "sites", "demo-sim-murilo", "intel-raw"), { recursive: true });

  const db = initDb(path.join(ws, "automation", "data", "sim.db"));
  const demoDir = path.join(ws, "sites", "demo-sim-murilo");

  try {
    // Known OCR transcripts from the real Don Murilo's assets inspected
    const ocrByFile = {
      "clipboard-d7163fc13d3b.png": { category: "logo", isGraphicArt: true, extractedText: "Dom Murilo's BARBEARIA DESDE 2017" },
      "clipboard-434a09d78640.png": { category: "ambiente", isGraphicArt: false, extractedText: "" },
      "clipboard-f54c9ad64968.png": { category: "horarios", isGraphicArt: true, extractedText: "Horário de FUNCIONAMENTO SEG A SÁB 8H ÀS 19H DOMINGO 8H ÀS 14H @BARBEARIADONMURILOS 81 97501-0541" },
      "clipboard-da86f269bf7c.png": { category: "atendimento", isGraphicArt: false, extractedText: "" },
      "clipboard-abff6e3764a5.png": { category: "cortes", isGraphicArt: false, extractedText: "" },
      "clipboard-9e75dc4ede95.png": { category: "equipe", isGraphicArt: false, extractedText: "Barbeiro Matheus" },
      "clipboard-62e683192fc4.png": { category: "equipe", isGraphicArt: false, extractedText: "Barbeiro Murilo" },
      "clipboard-2727aad72131.png": { category: "produtos", isGraphicArt: false, extractedText: "Pasta Premium Fox For Men 150g" },
      "clipboard-ae155543a0ed.png": { category: "produtos", isGraphicArt: false, extractedText: "Pasta Black Premium Fox For Men 150g" },
      "clipboard-24f493f7e4f8.png": { category: "produtos", isGraphicArt: false, extractedText: "Kit Minoxidil Dom Pelo 15% - 120ml" },
    };

    const dossierPhotos = [];
    for (const [file, ocr] of Object.entries(ocrByFile)) {
      const abs = path.join(demoDir, "intel-raw", file);
      const cls = await classifyImageWithSemantics({
        bufferOrPath: abs,
        caption: "image",
        hintCategory: ocr.category === "logo" ? "logo" : "",
        ocrResult: ocr,
      });
      dossierPhotos.push({
        id: `photo-${file.slice(10, 20)}`,
        category: cls.category,
        isGraphicArt: cls.isGraphicArt,
        description: cls.description,
        extractedText: cls.extractedText,
        detectedEntities: cls.detectedEntities,
        confidence: cls.confidence,
        origin: "clipboard",
        rawFile: `intel-raw/${file}`,
        localPath: `intel-raw/${file}`,
        width: cls.visualSignals.width,
        height: cls.visualSignals.height,
        approved: true,
        rejected: false,
      });
    }

    const dossier = {
      leadId: "sim-murilo",
      nome: "Barbearia Don Murilo’s",
      profile: { handle: "@barbeariadonmurilos", confirmed: true },
      logo: { rawFile: "intel-raw/clipboard-d7163fc13d3b.png", localPath: "intel-raw/clipboard-d7163fc13d3b.png", origin: "clipboard" },
      photos: dossierPhotos,
    };
    fs.writeFileSync(path.join(demoDir, "intel-dossier.json"), JSON.stringify(dossier, null, 2));

    // Verify prepareApprovedV3Assets semantic separation
    const slots = await prepareApprovedV3Assets({ dossier, demoDir });
    assert.ok(slots.hero, "Salon landscape photo assigned to hero");
    assert.equal(slots.gallery.length, 1, "Only the real cut photo enters Lookbook gallery");
    assert.equal(slots.gallery[0].photo.category, "cortes");
    assert.equal(slots.commercialInfo.length, 1, "Schedule flyer routed to commercialInfo, NOT Lookbook");
    assert.equal(slots.commercialInfo[0].photo.category, "horarios");
    assert.equal(slots.team.length, 2, "Matheus and Murilo routed to team");
    assert.equal(slots.products.length, 3, "All 3 products routed to products");
    assert.equal(slots.experienceList.length, 1, "Second salon photo routed to experience");

    // Build across all 4 directions and verify real facts & zero duplication
    upsertLead(db, {
      id: "sim-murilo",
      nome: "Barbearia Don Murilo’s",
      niche: "barbearia",
      demo_folder: "demo-sim-murilo",
      bairro: "Alto São Miguel",
      cidade: "Abreu e Lima",
      endereco: "Av. Salgueiro - Alto São Miguel, Abreu e Lima - PE, 53565-180",
      whatsapp: "(81) 97501-0541",
      whatsapp_digits: "5581975010541",
      rating: 5.0,
      review_count: 49,
    });

    for (const dir of ["heritage", "street-dark", "grooming-minimal", "industrial-craft"]) {
      const lead = { ...db.prepare("SELECT * FROM leads WHERE id = ?").get("sim-murilo"), art_direction: dir };
      const built = await buildBarbeariaDemoForLead({ db, workspaceRoot: ws, lead });
      assert.equal(built.ok, true);
      const html = fs.readFileSync(path.join(built.dir, "index.html"), "utf8");
      assert.ok(html.includes("Desde 2017"), `${dir}: missing Desde 2017`);
      assert.ok(html.includes("b-hero-hospitality"), `${dir}: missing hero hospitality seals`);
      assert.ok(html.includes("Matheus") && html.includes("Murilo"), `${dir}: missing real team names`);
      assert.ok(html.includes("Pasta Premium Fox For Men") && html.includes("Kit Minoxidil Dom Pelo"), `${dir}: missing real products`);
      assert.ok(html.includes("SEG A SÁB"), `${dir}: missing extracted schedule hours`);
      assert.ok(!html.includes("Atendimento sob medida"), `${dir}: generic filler must be replaced`);
      assert.ok(!html.includes("outros · Registro real"), `${dir}: technical 'outros' tag must never appear`);
      // Flyer photo ID must NOT appear in #galeria Lookbook
      const galSection = html.split('id="galeria"')[1]?.split("</section>")[0] || "";
      assert.ok(!galSection.includes("f54c9ad649"), `${dir}: schedule flyer leaked into Lookbook`);
    }
  } finally {
    db.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

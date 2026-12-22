function parsePriceBrl(raw) {
  const m = String(raw || "").match(/R\$\s*(\d{1,4}(?:[.,]\d{1,2})?)/i) ||
    String(raw || "").match(/\b(\d{1,3}(?:[.,]\d{2}))\b/);
  if (!m) return 0;
  return Number(m[1].replace(".", "").replace(",", ".")) || 0;
}

function trimWordBoundary(s, max = 90) {
  const clean = String(s || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  const sp = slice.lastIndexOf(" ");
  return `${slice.slice(0, sp > 20 ? sp : max).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

export function parseRawTextDeterministic({ rawText = "", niche = "barbearia" } = {}) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•\-*·]+/, "").trim())
    .filter(Boolean);

  const items = [];
  const differentials = [];
  const hoursLines = [];

  for (const line of lines) {
    if (/(seg|ter|qua|qui|sex|s[aá]b|dom|\d{1,2}h|\d{1,2}:\d{2}\s*[-–aà])/i.test(line) && !/R\$/i.test(line)) {
      hoursLines.push(line);
      continue;
    }
    const price = parsePriceBrl(line);
    if (price > 0 || (/[—\-–:]/.test(line) && line.length <= 90)) {
      const cleanedName = line
        .replace(/R\$\s*\d{1,4}(?:[.,]\d{1,2})?/gi, "")
        .replace(/[-–—:·|]+$/g, "")
        .trim();
      const parts = cleanedName.split(/\s*[-–—:]\s*/);
      const name = trimWordBoundary(parts[0] || cleanedName, 50);
      const description = parts.length > 1 ? trimWordBoundary(parts.slice(1).join(" "), 90) : "";
      if (name && name.length >= 3) {
        items.push({
          name,
          price,
          priceLabel: price > 0 ? `R$ ${price.toFixed(2).replace(".", ",")}` : "Consulte",
          description,
        });
      }
      continue;
    }
    if (differentials.length < 4 && line.length >= 6 && line.length <= 65) {
      differentials.push(trimWordBoundary(line, 60));
    }
  }

  return {
    source: "deterministic_fallback",
    niche: niche === "delivery" ? "delivery" : "barbearia",
    ...(niche === "delivery" ? { menu: items.slice(0, 20) } : { services: items.slice(0, 20) }),
    differentials: differentials.slice(0, 4),
    hours: hoursLines.length > 0 ? { summary: hoursLines.slice(0, 4).join(" · ") } : null,
  };
}

export async function structureRawTextWithAi({
  rawText = "",
  niche = "barbearia",
  apiKey = "",
  model = "gemini-3.5-flash-lite",
  fetchFn = fetch,
} = {}) {
  const cleanText = String(rawText || "").trim().slice(0, 6000);
  if (!cleanText) {
    return { ok: false, error: "empty_text", message: "Cole algum texto para organizar." };
  }
  const safeNiche = niche === "delivery" ? "delivery" : "barbearia";

  if (!apiKey) {
    return { ok: true, data: parseRawTextDeterministic({ rawText: cleanText, niche: safeNiche }) };
  }

  const keyName = safeNiche === "delivery" ? "menu" : "services";
  const prompt = [
    "Extraia APENAS JSON válido (sem markdown, sem HTML, sem CSS) a partir do texto abaixo de um negócio local brasileiro.",
    `Formato obrigatório: {"${keyName}":[{"name":"","price":0,"priceLabel":"R$ 0,00","description":""}],"differentials":[""],"hours":{"summary":""}}`,
    "Regras: máximo 4 differentials curtos; description curta sem cortar palavras; não invente preços ausentes (use 0 e \"Consulte\").",
    "Texto:",
    cleanText,
  ].join("\n");

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
      }),
    });
    if (!res.ok) {
      return { ok: true, data: parseRawTextDeterministic({ rawText: cleanText, niche: safeNiche }) };
    }
    const json = await res.json();
    const rawOut = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(String(rawOut).replace(/```json|```/g, "").trim());
    const list = Array.isArray(parsed?.[keyName]) ? parsed[keyName] : [];
    const safeList = list
      .filter((i) => i && String(i.name || "").trim())
      .slice(0, 25)
      .map((i) => {
        const price = Number(i.price) > 0 ? Number(i.price) : 0;
        return {
          name: trimWordBoundary(String(i.name).replace(/<[^>]*>/g, ""), 60),
          price,
          priceLabel: price > 0 ? `R$ ${price.toFixed(2).replace(".", ",")}` : "Consulte",
          description: trimWordBoundary(String(i.description || "").replace(/<[^>]*>/g, ""), 90),
        };
      });
    const safeDiffs = (Array.isArray(parsed?.differentials) ? parsed.differentials : [])
      .map((d) => trimWordBoundary(String(d || "").replace(/<[^>]*>/g, ""), 60))
      .filter(Boolean)
      .slice(0, 4);
    const hoursSummary = parsed?.hours?.summary ? trimWordBoundary(String(parsed.hours.summary).replace(/<[^>]*>/g, ""), 160) : "";

    return {
      ok: true,
      data: {
        source: "gemini_json",
        niche: safeNiche,
        [keyName]: safeList,
        differentials: safeDiffs,
        hours: hoursSummary ? { summary: hoursSummary } : null,
      },
    };
  } catch {
    return { ok: true, data: parseRawTextDeterministic({ rawText: cleanText, niche: safeNiche }) };
  }
}

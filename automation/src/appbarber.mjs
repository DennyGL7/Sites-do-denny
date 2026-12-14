import { isBlockedRemoteHost } from "./logo-palette.mjs";

function normalizeTokens(text = "") {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !["barbearia", "barber", "shop", "club", "studio", "ltda"].includes(w));
}

function decodeHtmlEntities(str = "") {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#x2019;|&#8217;/g, "’")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateAppBarberUrl(rawUrl, { allowPrivateRemoteInTest = false } = {}) {
  const raw = String(rawUrl || "").trim();
  if (!raw) {
    return { ok: false, error: "empty_url", message: "Informe a URL pública do AppBarber (ex.: https://sites.appbarber.com.br/suabarbearia)." };
  }
  const withScheme = /^appbarber\.com\.br|^sites\.appbarber\.com\.br/i.test(raw) ? `https://${raw}` : raw;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: "invalid_url", message: "URL do AppBarber inválida." };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false, error: "invalid_protocol", message: "A URL do AppBarber deve usar http:// ou https://." };
  }
  const host = parsed.hostname.toLowerCase();
  const isAppBarberHost = /(^|\.)appbarber\.com\.br$/i.test(host);
  if (!isAppBarberHost && !allowPrivateRemoteInTest) {
    return {
      ok: false,
      error: "invalid_domain",
      message: "A URL precisa pertencer ao domínio oficial appbarber.com.br (ex.: https://sites.appbarber.com.br/<slug>).",
    };
  }
  if (!allowPrivateRemoteInTest && isBlockedRemoteHost(parsed.toString())) {
    return { ok: false, error: "blocked_host", message: "Host não permitido por política de segurança." };
  }
  const slug = parsed.pathname.split("/").filter(Boolean)[0] || "";
  if (!slug && isAppBarberHost) {
    return { ok: false, error: "missing_slug", message: "Informe o link específico da barbearia no AppBarber (com o identificador após /)." };
  }
  return {
    ok: true,
    url: parsed.toString(),
    slug,
    host,
  };
}

export function parseAppBarberPublicHtml(html = "", sourceUrl = "") {
  const result = {
    source: "appbarber",
    status: "collected",
    url: sourceUrl,
    bookingUrl: sourceUrl,
    businessName: "",
    address: "",
    phone: "",
    hoursSummary: "",
    hours: null,
    rating: null,
    reviewsCount: null,
    reviews: [],
    services: [],
    professionals: [],
  };

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ||
    "";
  result.businessName = decodeHtmlEntities((ogTitle || titleMatch?.[1] || "").replace(/\s*[-|•]\s*AppBarber.*$/i, ""));

  // 1. Parse JSON-LD blocks when present
  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRegex.exec(html)) !== null) {
    try {
      const obj = JSON.parse(m[1].trim());
      const items = Array.isArray(obj) ? obj : [obj];
      for (const item of items) {
        if (item?.name && !result.businessName) result.businessName = decodeHtmlEntities(item.name);
        if (item?.telephone && !result.phone) result.phone = String(item.telephone).trim();
        if (item?.address) {
          if (typeof item.address === "string") {
            result.address = item.address.trim();
          } else if (typeof item.address === "object") {
            result.address = [
              item.address.streetAddress,
              item.address.addressLocality,
              item.address.addressRegion,
              item.address.postalCode,
            ]
              .filter(Boolean)
              .join(", ");
          }
        }
        if (item?.aggregateRating?.ratingValue) {
          result.rating = Number(item.aggregateRating.ratingValue) || null;
          result.reviewsCount = Number(item.aggregateRating.reviewCount || 0) || null;
        }
        if (Array.isArray(item?.review)) {
          for (const rv of item.review.slice(0, 6)) {
            const text = decodeHtmlEntities(rv?.reviewBody || rv?.description || "");
            if (!text) continue;
            result.reviews.push({
              author: decodeHtmlEntities(rv?.author?.name || rv?.author || "Cliente AppBarber"),
              text,
              rating: Number(rv?.reviewRating?.ratingValue || 5),
              source: "appbarber",
              status: "collected",
            });
          }
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }

  // 2. Parse embedded JSON payload (__NEXT_DATA__ or window.__APPBARBER_DATA__)
  const embeddedMatch =
    html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i) ||
    html.match(/window\.__APPBARBER_DATA__\s*=\s*(\{[\s\S]*?\});/i);
  if (embeddedMatch?.[1]) {
    try {
      const data = JSON.parse(embeddedMatch[1]);
      const root = data?.props?.pageProps?.shop || data?.props?.pageProps || data;
      if (root?.name && !result.businessName) result.businessName = decodeHtmlEntities(root.name);
      if (root?.address && !result.address) result.address = decodeHtmlEntities(root.address);
      if (root?.phone && !result.phone) result.phone = String(root.phone).trim();
      if (root?.hoursSummary) result.hoursSummary = decodeHtmlEntities(root.hoursSummary);
      if (Array.isArray(root?.services)) {
        for (const s of root.services) {
          const name = decodeHtmlEntities(s?.name || s?.title || "");
          if (!name) continue;
          const price = Number(s?.price ?? s?.value ?? 0);
          const duration = Number(s?.duration ?? s?.durationMinutes ?? 0);
          result.services.push({
            id: `ab-svc-${result.services.length + 1}`,
            name,
            description: decodeHtmlEntities(s?.description || ""),
            category: decodeHtmlEntities(s?.category || "cabelo").toLowerCase(),
            price: Number.isFinite(price) && price > 0 ? price : 0,
            duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
            bookingUrl: s?.bookingUrl || sourceUrl,
            source: "appbarber",
            status: "collected",
          });
        }
      }
      if (Array.isArray(root?.professionals || root?.barbers || root?.team)) {
        const list = root.professionals || root.barbers || root.team;
        for (const p of list) {
          const name = decodeHtmlEntities(p?.name || "");
          if (!name) continue;
          result.professionals.push({
            id: `ab-pro-${result.professionals.length + 1}`,
            name,
            role: decodeHtmlEntities(p?.role || p?.specialty || "Barbeiro"),
            bio: decodeHtmlEntities(p?.bio || ""),
            photoUrl: typeof p?.photoUrl === "string" && /^https?:\/\//i.test(p.photoUrl) ? p.photoUrl : "",
            source: "appbarber",
            status: "collected",
          });
        }
      }
    } catch {
      // Ignore malformed embedded payloads
    }
  }

  // 3. Fallback declarative HTML data attributes (e.g., data-appbarber-service / data-appbarber-pro)
  if (result.services.length === 0) {
    const svcRe = /data-service-name=["']([^"']+)["'][^>]*?(?:data-service-price=["']([^"']*)["'])?[^>]*?(?:data-service-duration=["']([^"']*)["'])?/gi;
    let sm;
    while ((sm = svcRe.exec(html)) !== null) {
      const name = decodeHtmlEntities(sm[1]);
      const price = Number(String(sm[2] || "").replace(",", "."));
      const duration = Number(sm[3] || 0);
      if (name) {
        result.services.push({
          id: `ab-svc-${result.services.length + 1}`,
          name,
          description: "",
          category: "cabelo",
          price: Number.isFinite(price) && price > 0 ? price : 0,
          duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
          bookingUrl: sourceUrl,
          source: "appbarber",
          status: "collected",
        });
      }
    }
  }

  return result;
}

export async function collectAppBarberData({
  lead = {},
  url,
  fetchFn = fetch,
  allowPrivateRemoteInTest = false,
} = {}) {
  const valid = validateAppBarberUrl(url, { allowPrivateRemoteInTest });
  if (!valid.ok) {
    return {
      ok: false,
      status: "invalid_url",
      error: valid.error,
      reason: valid.message,
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
    };
  }

  try {
    const res = await fetchFn(valid.url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      signal: AbortSignal.timeout(8000),
    });

    const html = await res.text();
    if ([401, 403, 429].includes(res.status) || /captcha|cf-chl|acesso negado|login obrigatório/i.test(html.slice(0, 6000))) {
      return {
        ok: false,
        status: "blocked",
        httpStatus: res.status,
        reason: `AppBarber retornou restrição/bloqueio público (HTTP ${res.status}). Preencha manualmente no editor.`,
        url: valid.url,
        source: "appbarber",
        fetchedAt: new Date().toISOString(),
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: "unavailable",
        httpStatus: res.status,
        reason: `Página pública do AppBarber indisponível (HTTP ${res.status}). Você pode manter o link e preencher os serviços manualmente.`,
        url: valid.url,
        source: "appbarber",
        fetchedAt: new Date().toISOString(),
      };
    }

    const parsed = parseAppBarberPublicHtml(html, valid.url);

    // Check brand correspondence without auto-confirming
    const leadTokens = normalizeTokens(lead?.nome || "");
    const remoteText = `${parsed.businessName} ${valid.slug} ${parsed.address}`.toLowerCase();
    const matchedTokens = leadTokens.filter((t) => remoteText.includes(t));
    const matchStatus = leadTokens.length === 0 || matchedTokens.length > 0 ? "matched" : "warning";
    const matchNote =
      matchStatus === "matched"
        ? "Correspondência validada com o nome/slug do estabelecimento."
        : `Atenção: o nome público retornado ("${parsed.businessName || valid.slug}") não coincidiu claramente com "${lead?.nome || ""}". Confirme antes de aplicar.`;

    return {
      ok: true,
      status: "collected",
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
      matchStatus,
      matchNote,
      data: parsed,
    };
  } catch (err) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || ""));
    return {
      ok: false,
      status: isTimeout ? "network_timeout" : "unavailable",
      reason: isTimeout
        ? "Timeout ao consultar a página pública do AppBarber. Preencha manualmente ou tente novamente."
        : `Falha de rede ao consultar AppBarber (${err.message}).`,
      url: valid.url,
      source: "appbarber",
      fetchedAt: new Date().toISOString(),
    };
  }
}

export function computeSourceDivergences({ appbarberSource = null, editableContent = null } = {}) {
  const divergences = [];
  const ab = appbarberSource?.payload?.data || appbarberSource?.payload || null;
  if (!ab || typeof ab !== "object") return divergences;
  const ed = editableContent && typeof editableContent === "object" ? editableContent : {};

  if (ab.bookingUrl && ed.booking?.appbarberUrl && ab.bookingUrl !== ed.booking.appbarberUrl) {
    divergences.push({
      field: "booking.appbarberUrl",
      label: "URL do AppBarber",
      sourceValue: ab.bookingUrl,
      manualValue: ed.booking.appbarberUrl,
      source: "appbarber",
    });
  }
  if (ab.address && ed.location?.address && ab.address !== ed.location.address) {
    divergences.push({
      field: "location.address",
      label: "Endereço",
      sourceValue: ab.address,
      manualValue: ed.location.address,
      source: "appbarber",
    });
  }
  if (Array.isArray(ab.services) && ab.services.length > 0 && Array.isArray(ed.services) && ed.services.length > 0) {
    if (ab.services.length !== ed.services.length) {
      divergences.push({
        field: "services",
        label: "Catálogo de serviços",
        sourceValue: `${ab.services.length} serviço(s) coletado(s) no AppBarber`,
        manualValue: `${ed.services.length} serviço(s) personalizado(s) manualmente`,
        source: "appbarber",
      });
    }
  }
  if (Array.isArray(ab.professionals) && ab.professionals.length > 0 && Array.isArray(ed.team) && ed.team.length > 0) {
    if (ab.professionals.length !== ed.team.length) {
      divergences.push({
        field: "team",
        label: "Profissionais",
        sourceValue: `${ab.professionals.length} profissional(is) no AppBarber`,
        manualValue: `${ed.team.length} profissional(is) no editor`,
        source: "appbarber",
      });
    }
  }
  return divergences;
}

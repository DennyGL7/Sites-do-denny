import crypto from "node:crypto";
import { normalizeCustomDomainUrl } from "../editorial-v3.mjs";

const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECT_HOPS = 5;
const REQUEST_TIMEOUT_MS = 8000;

function isPrivateOrBlockedHost(hostname = "") {
  const h = String(hostname || "").trim().toLowerCase();
  if (!h) return true;
  if (h === "localhost" || h === "::1" || h === "[::1]") return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".pages.dev") || h === "pages.dev") return true;
  return false;
}

function normalizeTextForMatch(str = "") {
  return String(str || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractMetaLeadId(html = "") {
  const m1 = html.match(/<meta\s+[^>]*name=["']site-denny-lead["'][^>]*content=["']([^"']+)["'][^>]*>/i);
  if (m1) return m1[1].trim();
  const m2 = html.match(/<meta\s+[^>]*content=["']([^"']+)["'][^>]*name=["']site-denny-lead["'][^>]*>/i);
  return m2 ? m2[1].trim() : "";
}

function extractHtmlTitle(html = "") {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

async function readLimitedTextBody(response, maxBytes = MAX_HTML_BYTES) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw Object.assign(new Error("Resposta HTML excede o limite de 256 KB."), { code: "body_too_large" });
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw Object.assign(new Error("Resposta HTML excede o limite de 256 KB."), { code: "body_too_large" });
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function verifyCustomDomainOwnership({
  lead = {},
  customDomain = "",
  expectedTitle = "",
  fetchFn = fetch,
  allowLocalTestHttp = false,
} = {}) {
  const cleanLeadId = String(lead?.id || "").trim();
  const cleanBrandName = String(lead?.nome || "").trim();
  if (!cleanLeadId || !cleanBrandName) {
    return { ok: false, reason: "invalid_lead", message: "Lead inválido para verificação de domínio." };
  }

  let targetUrl;
  try {
    targetUrl = new URL(String(customDomain || "").trim());
  } catch {
    return { ok: false, reason: "invalid_domain", message: "Domínio próprio inválido." };
  }

  if (!allowLocalTestHttp) {
    const norm = normalizeCustomDomainUrl(targetUrl.origin);
    if (!norm || isPrivateOrBlockedHost(targetUrl.hostname)) {
      return {
        ok: false,
        reason: "invalid_domain",
        message: "Informe um domínio próprio público com https:// (não use .pages.dev ou IPs locais).",
      };
    }
    targetUrl = new URL(`${norm}/`);
  } else {
    if (!["http:", "https:"].includes(targetUrl.protocol)) {
      return { ok: false, reason: "invalid_domain", message: "Protocolo inválido." };
    }
  }

  const expectedHostname = targetUrl.hostname.toLowerCase();
  let currentUrl = targetUrl.toString();
  let response = null;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      response = await fetchFn(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "SiteDenny-SEO-Verifier/1.0",
          Accept: "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          return {
            ok: false,
            reason: "redirect_without_location",
            message: "Redirecionamento HTTP sem destino válido.",
          };
        }
        const nextUrl = new URL(location, currentUrl);
        if (!allowLocalTestHttp && nextUrl.protocol !== "https:") {
          return {
            ok: false,
            reason: "redirect_downgrade",
            message: `Redirecionamento bloqueado para protocolo inseguro (${nextUrl.protocol}).`,
          };
        }
        if (nextUrl.hostname.toLowerCase() !== expectedHostname) {
          return {
            ok: false,
            reason: "redirect_host_mismatch",
            finalUrl: nextUrl.toString(),
            message: `Domínio redirecionou para hostname diferente (${nextUrl.hostname}).`,
          };
        }
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }

    if (!response) {
      return { ok: false, reason: "no_response", message: "Sem resposta do servidor de destino." };
    }

    if (response.status >= 300 && response.status < 400) {
      return { ok: false, reason: "too_many_redirects", message: "Excesso de redirecionamentos ao verificar domínio." };
    }

    const finalUrlStr = response.url || currentUrl;
    const finalParsed = new URL(finalUrlStr);
    if (!allowLocalTestHttp && finalParsed.protocol !== "https:") {
      return {
        ok: false,
        reason: "insecure_final_protocol",
        finalUrl: finalUrlStr,
        message: "O endereço final não utiliza HTTPS.",
      };
    }
    if (finalParsed.hostname.toLowerCase() !== expectedHostname) {
      return {
        ok: false,
        reason: "final_host_mismatch",
        finalUrl: finalUrlStr,
        message: `Hostname final (${finalParsed.hostname}) difere do domínio configurado (${expectedHostname}).`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: "http_error",
        status: response.status,
        finalUrl: finalUrlStr,
        message: `Domínio respondeu HTTP ${response.status}.`,
      };
    }

    const html = await readLimitedTextBody(response, MAX_HTML_BYTES);
    const foundLeadId = extractMetaLeadId(html);
    if (!foundLeadId || foundLeadId !== cleanLeadId) {
      return {
        ok: false,
        reason: "missing_lead_marker",
        finalUrl: finalUrlStr,
        message: "Marcador <meta name=\"site-denny-lead\"> ausente ou pertence a outro estabelecimento.",
      };
    }

    const htmlTitle = extractHtmlTitle(html);
    const normTitle = normalizeTextForMatch(htmlTitle);
    const normBrand = normalizeTextForMatch(cleanBrandName);
    const normExpectedTitle = normalizeTextForMatch(expectedTitle);
    const normHtmlBody = normalizeTextForMatch(html.replace(/<[^>]+>/g, " "));

    const hasTitleMatch =
      Boolean(normTitle) &&
      ((normBrand && normTitle.includes(normBrand)) ||
        (normExpectedTitle && normTitle.includes(normExpectedTitle)));
    const hasBodyBrandMatch = Boolean(normBrand) && normHtmlBody.includes(normBrand);

    if (!hasTitleMatch || !hasBodyBrandMatch) {
      return {
        ok: false,
        reason: "content_mismatch",
        finalUrl: finalUrlStr,
        message: "Conteúdo HTML não corresponde ao título e nome comercial do estabelecimento.",
      };
    }

    const verifiedAt = new Date().toISOString();
    const verifiedHash = crypto
      .createHash("sha256")
      .update(`${finalParsed.origin}|${cleanLeadId}|${htmlTitle}`)
      .digest("hex");

    return {
      ok: true,
      finalUrl: finalUrlStr,
      verifiedAt,
      verifiedHash,
      detectedTitle: htmlTitle,
      message: "Domínio próprio verificado com sucesso (marcador + conteúdo do estabelecimento confirmados).",
    };
  } catch (err) {
    if (err?.code === "body_too_large") {
      return { ok: false, reason: "body_too_large", message: err.message };
    }
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      return { ok: false, reason: "timeout", message: "Tempo limite (8s) excedido ao acessar o domínio próprio." };
    }
    return {
      ok: false,
      reason: "network_error",
      message: `Falha ao verificar domínio: ${err?.message || "erro de rede"}`,
    };
  }
}

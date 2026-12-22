/**
 * Score de Dor Real (opportunity_score 0–100) para priorização comercial.
 * Avalia apenas sinais objetivos presentes no lead:
 *  - Ausência de site próprio (sem URL ou apenas Instagram/Linktree/etc.) -> +35
 *  - Dependência de plataforma de terceiros (iFood, Goomer, InstaDelivery, Brendi, Anota AI, Cardápio Web, OlaClick, AppBarber) -> +25
 *  - Celular / WhatsApp válido (não fixo) -> +20
 *  - Boa nota / volume de avaliações no Google -> até +20
 */

const SOCIAL_ONLY_HOSTS = /(instagram\.com|linktr\.ee|facebook\.com|fb\.com|wa\.me|whatsapp\.com|beacons\.ai|bio\.site|taplink\.cc)/i;
const THIRD_PARTY_PLATFORMS = /(ifood\.com\.br|goomer\.app|instadelivery\.com\.br|brendi\.com\.br|anota\.ai|cardapioweb\.com|olaclick\.com|pedir\.to|appbarber\.com\.br|trinks\.com|agendapro\.com|booksy\.com)/i;

export function calculateOpportunityScore(lead = {}) {
  let score = 0;
  const reasons = [];

  const siteRaw = String(lead.site_url || lead.website || lead.order_url || "").trim();
  const hasRealOwnSite = Boolean(
    siteRaw &&
      /^https?:\/\//i.test(siteRaw) &&
      !SOCIAL_ONLY_HOSTS.test(siteRaw) &&
      !THIRD_PARTY_PLATFORMS.test(siteRaw) &&
      !/\.pages\.dev/i.test(siteRaw)
  );

  // 1) Não possui site próprio
  if (!hasRealOwnSite) {
    score += 35;
    if (!siteRaw) {
      reasons.push("Sem site próprio cadastrado (+35)");
    } else if (SOCIAL_ONLY_HOSTS.test(siteRaw)) {
      reasons.push("Usa apenas rede social/Linktree (+35)");
    } else {
      reasons.push("Sem domínio próprio independente (+35)");
    }
  }

  // 2) Usa plataforma de terceiros
  const blob = `${siteRaw} ${lead.order_url || ""} ${lead.notes || ""} ${lead.reviews_text || ""}`.toLowerCase();
  if (THIRD_PARTY_PLATFORMS.test(blob)) {
    score += 25;
    const match = blob.match(THIRD_PARTY_PLATFORMS)?.[1] || "plataforma terceira";
    reasons.push(`Usa plataforma de terceiros: ${match} (+25)`);
  }

  // 3) Telefone celular / WhatsApp válido (não fixo)
  const digits = String(lead.whatsapp_digits || lead.whatsapp || lead.phone || "").replace(/\D/g, "");
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  const isMobile = local.length === 11 && local[2] === "9";
  if (isMobile || lead.whatsapp_verified) {
    score += 20;
    reasons.push(lead.whatsapp_verified ? "WhatsApp verificado (+20)" : "Celular/WhatsApp válido (+20)");
  }

  // 4) Boa nota / avaliações
  const rating = Number(lead.rating || 0);
  const reviewsCount = Number(lead.review_count ?? lead.reviews_count ?? lead.reviews ?? 0);
  if (rating >= 4.3 || reviewsCount >= 30) {
    score += 20;
    const parts = [];
    if (rating >= 4.3) parts.push(`nota ${rating.toFixed(1)}`);
    if (reviewsCount >= 30) parts.push(`${reviewsCount} avaliações`);
    reasons.push(`Boa reputação local: ${parts.join(", ")} (+20)`);
  } else if (rating >= 4.0 || reviewsCount >= 10) {
    score += 10;
    reasons.push("Avaliações moderadas no Google (+10)");
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    reasons,
  };
}

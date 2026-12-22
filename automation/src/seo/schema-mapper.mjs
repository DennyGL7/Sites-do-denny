const LANDING_SCHEMA_BY_SEGMENT = {
  eletricista: "Electrician",
  encanador: "Plumber",
  oficina: "AutoRepair",
  assistencia: "HomeAndConstructionBusiness",
  limpeza: "HomeAndConstructionBusiness",
  geral: "LocalBusiness",
};

export function resolveSchemaType({ niche = "barbearia", segment = "", subtype = "" } = {}) {
  const cleanNiche = String(niche || "").trim().toLowerCase();
  if (cleanNiche === "barbearia") return "BarberShop";
  if (cleanNiche === "delivery") {
    const sub = String(subtype || segment || "").trim().toLowerCase();
    return /burger|hamburg|lanche|fast/.test(sub) ? "FastFoodRestaurant" : "Restaurant";
  }
  if (cleanNiche === "landing") {
    const seg = String(segment || "").trim().toLowerCase();
    return LANDING_SCHEMA_BY_SEGMENT[seg] || "LocalBusiness";
  }
  return "LocalBusiness";
}

export function extractBrazilianPostalCode(address = "") {
  const match = String(address || "").match(/\b(\d{5}-\d{3})\b/);
  return match ? match[1] : "";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function buildOpeningHoursSpecification(hoursData) {
  const days = Array.isArray(hoursData?.days) ? hoursData.days : [];
  if (days.length === 0) return undefined;

  const specs = [];
  for (const d of days) {
    const dayOfWeek = d?.dayOfWeek || WEEKDAYS[Number(d?.day)];
    if (!d || d.closed || !d.open || !d.close || !dayOfWeek) continue;
    specs.push({
      "@type": "OpeningHoursSpecification",
      dayOfWeek,
      opens: String(d.open),
      closes: String(d.close),
    });
  }
  return specs.length > 0 ? specs : undefined;
}

function buildOfferCatalog({ niche, services = [], menu = null }) {
  if (niche === "delivery" && Array.isArray(menu?.categories) && menu.categories.length > 0) {
    const itemListElement = [];
    for (const cat of menu.categories.slice(0, 6)) {
      for (const item of (cat.items || []).slice(0, 8)) {
        if (!item?.name) continue;
        itemListElement.push({
          "@type": "Offer",
          itemOffered: {
            "@type": "MenuItem",
            name: String(item.name).trim(),
            ...(item.description ? { description: String(item.description).trim() } : {}),
          },
          ...(Number(item.price) > 0
            ? { price: Number(item.price).toFixed(2), priceCurrency: "BRL" }
            : {}),
        });
      }
    }
    if (itemListElement.length > 0) {
      return {
        "@type": "OfferCatalog",
        name: "Cardápio",
        itemListElement,
      };
    }
    return undefined;
  }

  if (Array.isArray(services) && services.length > 0) {
    const itemListElement = services
      .filter((s) => s && s.name && !s.hidden)
      .slice(0, 12)
      .map((s) => ({
        "@type": "Offer",
        itemOffered: {
          "@type": "Service",
          name: String(s.name).trim(),
          ...(s.description ? { description: String(s.description).trim() } : {}),
        },
        ...(Number(s.price) > 0
          ? { price: Number(s.price).toFixed(2), priceCurrency: "BRL" }
          : {}),
      }));
    if (itemListElement.length > 0) {
      return {
        "@type": "OfferCatalog",
        name: niche === "barbearia" ? "Serviços da Barbearia" : "Serviços",
        itemListElement,
      };
    }
  }
  return undefined;
}

export function buildSchemaOrgJsonLd({
  lead = {},
  seo = {},
  niche = "barbearia",
  segment = "",
  canonicalUrl = "",
  ogImageUrl = "",
  description = "",
  telephone = "",
  services = [],
  menu = null,
  serviceAreas = [],
  hoursData = null,
} = {}) {
  const schemaType = resolveSchemaType({ niche, segment, subtype: menu?.subtype || lead?.subnicho || "" });
  const name = String(lead?.nome || "").trim();
  const streetAddress = String(lead?.endereco || "").trim();
  const addressLocality = String(lead?.cidade || "").trim();
  const addressRegion = String(lead?.estado || "").trim() || "SP";
  const postalCode = extractBrazilianPostalCode(streetAddress);

  const hasAddressParts = Boolean(streetAddress || addressLocality || addressRegion || postalCode);
  const addressObj = hasAddressParts
    ? {
        "@type": "PostalAddress",
        ...(streetAddress ? { streetAddress } : {}),
        ...(addressLocality ? { addressLocality } : {}),
        ...(addressRegion ? { addressRegion } : {}),
        ...(postalCode ? { postalCode } : {}),
        addressCountry: "BR",
      }
    : undefined;

  const lat = Number(lead?.latitude ?? lead?.lat);
  const lng = Number(lead?.longitude ?? lead?.lng);
  const geoObj =
    Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
      ? {
          "@type": "GeoCoordinates",
          latitude: lat,
          longitude: lng,
        }
      : undefined;

  const rating = Number(lead?.rating);
  const reviewCount = Number(lead?.review_count ?? lead?.reviewsCount ?? 0);
  const aggregateRating =
    Number.isFinite(rating) && rating > 0 && Number.isFinite(reviewCount) && reviewCount > 0
      ? {
          "@type": "AggregateRating",
          ratingValue: rating.toFixed(1),
          reviewCount: String(Math.round(reviewCount)),
        }
      : undefined;

  const openingHoursSpecification = buildOpeningHoursSpecification(hoursData);
  const hasOfferCatalog = buildOfferCatalog({ niche, services, menu });

  const ld = {
    "@context": "https://schema.org",
    "@type": schemaType,
    name,
    ...(canonicalUrl ? { url: canonicalUrl } : {}),
    ...(ogImageUrl && /^https:\/\//i.test(ogImageUrl) ? { image: ogImageUrl } : {}),
    ...(description ? { description } : {}),
    ...(telephone ? { telephone } : {}),
    ...(seo?.priceRange ? { priceRange: String(seo.priceRange).trim() } : {}),
    ...(niche === "delivery" && menu?.subtype
      ? {
          servesCuisine:
            menu.subtype === "pizza"
              ? "Pizza"
              : menu.subtype === "burger"
                ? "Hamburguer"
                : "Pizza e Hamburguer",
        }
      : {}),
    ...(addressObj ? { address: addressObj } : {}),
    ...(geoObj ? { geo: geoObj } : {}),
    ...(openingHoursSpecification ? { openingHoursSpecification } : {}),
    ...(niche === "landing" && Array.isArray(serviceAreas) && serviceAreas.length > 0
      ? { areaServed: serviceAreas }
      : {}),
    ...(aggregateRating ? { aggregateRating } : {}),
    ...(hasOfferCatalog ? { hasOfferCatalog } : {}),
  };

  return ld;
}

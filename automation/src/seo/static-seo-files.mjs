export function buildRobotsTxt({ isOfficialIndexable = false, canonicalUrl = "" } = {}) {
  const lines = ["User-agent: *", "Allow: /"];
  if (isOfficialIndexable && canonicalUrl) {
    const cleanBase = String(canonicalUrl).replace(/\/+$/, "");
    lines.push(`Sitemap: ${cleanBase}/sitemap.xml`);
  }
  return `${lines.join("\n")}\n`;
}

function escapeXml(str = "") {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSitemapXml({
  isOfficialIndexable = false,
  canonicalUrl = "",
  lastmod = new Date().toISOString().slice(0, 10),
} = {}) {
  if (!isOfficialIndexable || !canonicalUrl) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n`;
  }

  const normalizedLoc = String(canonicalUrl).endsWith("/") ? String(canonicalUrl) : `${canonicalUrl}/`;
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(lastmod || ""))
    ? String(lastmod)
    : new Date().toISOString().slice(0, 10);

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${escapeXml(normalizedLoc)}</loc>\n    <lastmod>${escapeXml(cleanDate)}</lastmod>\n  </url>\n</urlset>\n`;
}

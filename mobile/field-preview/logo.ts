// Only render static paths and shapes from legacy public business logos.
// Do not permit linked images, scripts, font imports or external resources.
export const maxLogoSize = 512 * 1024;
export function boundedLogo(length: string | null) {
  return (
    !!length && /^[1-9]\d{0,5}$/.test(length) && Number(length) <= maxLogoSize
  );
}
export function staticLogo(input: string): string | null {
  if (!input || input.length > maxLogoSize) return null;
  const xml = input
    .trim()
    .replace(/^<\?xml[^>]*\?>/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  if (
    !/^<svg[\s>]/.test(xml) ||
    /<!|<\?|&|\\|@|\bhref\s*=|\bon\w+\s*=|url\s*\((?!#[\w.-]+\))/i.test(xml) ||
    /<(?!\/?(?:svg|g|defs|title|desc|path|circle|ellipse|polygon|polyline|rect|line|linearGradient|radialGradient|stop|clipPath|mask|style|text|tspan)(?=[\s/>]))/.test(
      xml,
    )
  )
    return null;
  let depth = 0,
    count = 0;
  for (const [tag] of xml.matchAll(/<[^>]*>/g)) {
    if (++count > 3000) return null;
    if (tag.startsWith("</")) depth--;
    else if (!tag.endsWith("/>")) depth++;
    if (depth > 40 || depth < 0) return null;
  }
  return depth === 0 ? xml : null;
}

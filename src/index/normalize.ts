/** Lowercase, no accents, punctuation and repeated spaces collapsed. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeAll(names: (string | undefined)[]): string[] {
  return [...new Set(names.map((name) => normalize(name ?? '')).filter(Boolean))];
}

/** "Springfield MO" -> ["Springfield", "MO"]; other titles -> [title, ""]. */
export function splitRegion(title: string): [string, string] {
  const match = /^(.+?),? ([A-Z]{2,3})$/.exec(title);
  return match ? [match[1]!, match[2]!] : [title, ''];
}

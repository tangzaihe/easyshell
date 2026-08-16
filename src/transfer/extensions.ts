/** 解析用户配置的后缀白名单；空数组表示不限制 */
export function parseAllowedExtensions(raw: unknown): string[] {
  const parts = Array.isArray(raw)
    ? raw.map((x) => String(x))
    : String(raw ?? '')
        .split(/[,，\s]+/)
        .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const ext = part.replace(/^\.+/, '').toLowerCase().trim();
    if (!ext || seen.has(ext)) continue;
    seen.add(ext);
    out.push(ext);
  }
  return out;
}

export function matchAllowedExtension(filename: string, allowed: string[]): boolean {
  if (!allowed.length) return true;
  const lower = filename.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
  return allowed.some((ext) => lower.endsWith(`.${ext}`));
}

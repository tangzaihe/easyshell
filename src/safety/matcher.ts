/**
 * 命令归一化与分段，供策略匹配使用
 */

/** 压缩空白、去掉重复 sudo 前缀，便于规则匹配 */
export function normalizeCommand(command: string): string {
  let s = command.trim().replace(/\s+/g, ' ');
  while (/^sudo\s+/i.test(s)) {
    s = s.replace(/^sudo\s+/i, '').trim();
  }
  return s;
}

/**
 * 按 ; / && / || / | 拆成子命令。
 * 不做完整 shell 解析；引号内分隔符可能误拆，MVP 偏保守即可。
 */
export function splitCommandSegments(command: string): string[] {
  const normalized = normalizeCommand(command);
  if (!normalized) return [];
  return normalized
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((seg) => normalizeCommand(seg))
    .filter(Boolean);
}

/** 供匹配用的文本集合：整句 + 各分段 */
export function commandMatchTexts(command: string): string[] {
  const full = normalizeCommand(command);
  if (!full) return [];
  const segments = splitCommandSegments(command);
  const set = new Set<string>([full, ...segments]);
  return [...set];
}

export function compilePattern(source: string): RegExp {
  return new RegExp(source, 'i');
}

export function matchesAny(texts: string[], patternSource: string): string | undefined {
  const re = compilePattern(patternSource);
  for (const text of texts) {
    if (re.test(text)) return text;
  }
  return undefined;
}

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

export function pathMatchesPrefixes(pathStr: string, prefixes: string[]): boolean {
  const p = pathStr.replace(/\\/g, '/');
  for (const raw of prefixes) {
    const prefix = raw.replace(/\\/g, '/');
    if (prefix.endsWith('/')) {
      if (p === prefix.slice(0, -1) || p.startsWith(prefix)) return true;
    } else if (p === prefix || p.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

export function whenMatches(
  when: {
    action?: string | string[];
    service?: string | string[];
    pathPrefix?: string[];
    signal?: string[];
    pid?: number | number[];
  },
  args: Record<string, unknown>,
  pathFields: string[],
): boolean {
  const actions = asArray(when.action).map((a) => String(a).toLowerCase());
  if (actions.length > 0) {
    const action = String(args.action ?? '').toLowerCase();
    if (!actions.includes(action)) return false;
  }

  const services = asArray(when.service).map((s) => String(s).toLowerCase());
  if (services.length > 0) {
    const service = String(args.service ?? '').toLowerCase();
    if (!services.some((s) => service === s || service.startsWith(`${s}.`))) return false;
  }

  const signals = asArray(when.signal).map((s) => String(s).toUpperCase().replace(/^SIG/, ''));
  if (signals.length > 0) {
    const signal = String(args.signal ?? 'TERM')
      .toUpperCase()
      .replace(/^SIG/, '');
    if (!signals.includes(signal)) return false;
  }

  const pids = asArray(when.pid).map(Number);
  if (pids.length > 0) {
    const pid = Number(args.pid);
    if (!pids.includes(pid)) return false;
  }

  if (when.pathPrefix && when.pathPrefix.length > 0) {
    let hit = false;
    for (const field of pathFields) {
      const val = args[field];
      if (typeof val === 'string' && pathMatchesPrefixes(val, when.pathPrefix)) {
        hit = true;
        break;
      }
    }
    if (!hit) return false;
  }

  return true;
}

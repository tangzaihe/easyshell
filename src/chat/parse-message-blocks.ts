/**
 * 将助手回复拆成说明文本与围栏代码块。
 * 未闭合的围栏单独标出，避免流式半截命令变成可执行卡。
 */
export type MessageBlock =
  | { type: 'text'; text: string }
  | { type: 'fence'; lang: string; code: string; closed: boolean };

const SHELL_LANGS = new Set([
  '',
  'bash',
  'sh',
  'shell',
  'zsh',
  'fish',
  'powershell',
  'ps1',
  'cmd',
  'console',
  'terminal',
]);

export function isShellFenceLang(lang: string): boolean {
  return SHELL_LANGS.has(lang.trim().toLowerCase());
}

export function parseMessageBlocks(source: string): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  let i = 0;
  while (i < source.length) {
    const start = source.indexOf('```', i);
    if (start === -1) {
      const rest = source.slice(i);
      if (rest) blocks.push({ type: 'text', text: rest });
      break;
    }
    if (start > i) {
      blocks.push({ type: 'text', text: source.slice(i, start) });
    }
    const afterTicks = start + 3;
    const nl = source.indexOf('\n', afterTicks);
    if (nl === -1) {
      blocks.push({ type: 'text', text: source.slice(start) });
      break;
    }
    const lang = source.slice(afterTicks, nl).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const close = source.indexOf('```', nl + 1);
    if (close === -1) {
      blocks.push({
        type: 'fence',
        lang,
        code: source.slice(nl + 1).replace(/\n$/, ''),
        closed: false,
      });
      break;
    }
    blocks.push({
      type: 'fence',
      lang,
      code: source.slice(nl + 1, close).replace(/\n$/, ''),
      closed: true,
    });
    i = close + 3;
    if (source[i] === '\n') i += 1;
  }
  return blocks;
}

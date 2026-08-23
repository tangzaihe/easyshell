/**
 * 工具调用「作用」描述：供用户审查，与原始命令摘要分开。
 */
export const TOOL_PURPOSE_MAX_CHARS = 50;

const PURPOSE_SCHEMA = {
  type: 'string',
  description: `本次调用的作用简述（中文，不超过${TOOL_PURPOSE_MAX_CHARS}字），供用户审查，例如「卸载 harness 残留包」`,
} as const;

/** 从工具参数中取出并规范化 purpose，缺省返回空串 */
export function extractToolPurpose(args: Record<string, unknown> | null | undefined): string {
  if (!args || typeof args !== 'object') return '';
  const raw = args.purpose;
  if (typeof raw !== 'string') return '';
  return normalizeToolPurpose(raw);
}

export function normalizeToolPurpose(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (!one) return '';
  return one.length <= TOOL_PURPOSE_MAX_CHARS
    ? one
    : `${one.slice(0, TOOL_PURPOSE_MAX_CHARS - 1)}…`;
}

/** 去掉 purpose，避免传给具体 executor / 策略匹配时干扰 */
export function stripToolPurpose(
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (!('purpose' in args)) return args;
  const next = { ...args };
  delete next.purpose;
  return next;
}

/** 给 LLM 的工具定义注入可选 purpose 字段 */
export function injectPurposeParam(
  parameters: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const base = parameters ?? { type: 'object', properties: {} };
  const props =
    base.properties && typeof base.properties === 'object' && !Array.isArray(base.properties)
      ? (base.properties as Record<string, unknown>)
      : {};
  if (props.purpose) return base;
  return {
    ...base,
    type: base.type ?? 'object',
    properties: { ...props, purpose: PURPOSE_SCHEMA },
  };
}

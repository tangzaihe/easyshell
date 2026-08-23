/** Agent 单轮对话最多工具迭代次数。真实故障排查经常超过 10。 */
export const DEFAULT_MAX_ITERATIONS = 16;
export const MIN_MAX_ITERATIONS = 4;
export const MAX_MAX_ITERATIONS = 64;

export function clampMaxIterations(
  value: unknown,
  fallback = DEFAULT_MAX_ITERATIONS,
): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_MAX_ITERATIONS, Math.max(MIN_MAX_ITERATIONS, Math.round(n)));
}

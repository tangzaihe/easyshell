/**
 * 把 electron-updater / 缺配置的异常编成设置页文案
 */
export function describeUpdateError(err: unknown): string {
  const text = err instanceof Error ? `${err.message} ${err.name}` : String(err ?? '');
  if (
    /app-update\.yml|dev-app-update|ERR_UPDATER_NO_PUBLISHED_VERSIONS|No published versions|skip checkForUpdates because|not packaged|Cannot find module ['\"]electron-updater['\"]|MODULE_NOT_FOUND/i.test(
      text,
    )
  ) {
    return '未配置更新源。打包时设置 electron-builder publish 后，才能检查更新。';
  }
  if (/ENOTFOUND|ECONNREFUSED|net::ERR/i.test(text)) {
    return '检查更新失败：网络连不上更新源。';
  }
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length > 160) return `${compact.slice(0, 160)}…`;
  return compact || '检查更新失败。';
}

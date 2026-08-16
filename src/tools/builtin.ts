/**
 * 内置工具一次性注册（桌面端启动时调用）
 */
import { registerDiagnosticsTools } from './diagnostics';
import { registerDockerTools } from './docker';
import { registerSSHTools } from './ssh-tools';

export function registerBuiltinTools(): void {
  registerSSHTools();
  registerDiagnosticsTools();
  registerDockerTools();
}

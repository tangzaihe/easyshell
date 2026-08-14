/**
 * 命令安全策略类型（黑名单 / 高危确认）
 */

export type RiskLevel = 'deny' | 'confirm' | 'allow';

export interface PolicyWhen {
  /** service_manage / process_manage 的 action */
  action?: string | string[];
  /** service_manage 的服务名 */
  service?: string | string[];
  /** ssh_write_file / ssh_upload 路径前缀或精确路径 */
  pathPrefix?: string[];
  /** process_manage 信号 */
  signal?: string[];
  /** process_manage PID（如 1） */
  pid?: number | number[];
}

export interface PolicyRule {
  id: string;
  level: RiskLevel;
  /** 作用于哪些工具；缺省视为 ssh_exec */
  tools?: string[];
  /** 对归一化后的 command（或整段原始命令）匹配的正则源，默认忽略大小写 */
  pattern?: string;
  /** 是否对拆段后的每个子命令匹配（默认 true）；跨管道场景可设 false 只匹配整句 */
  matchSegments?: boolean;
  when?: PolicyWhen;
  reason: string;
  enabled?: boolean;
  source?: 'builtin' | 'user' | 'server';
}

export interface PolicyDecision {
  level: RiskLevel;
  ruleId?: string;
  reason?: string;
  matchedCommand?: string;
}

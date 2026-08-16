/**
 * 内置 confirm 规则：用户从命令卡执行时需先确认。
 * Agent 代执行路径仍由 evaluatePolicy 把 confirm 降为 allow。
 */
import { PolicyRule } from './types';

export const BUILTIN_CONFIRM_RULES: PolicyRule[] = [
  {
    id: 'confirm.rm',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:rm|unlink)\b`,
    reason: '删除文件或目录，请确认路径无误',
    source: 'builtin',
  },
  {
    id: 'confirm.pkg.remove',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:apt(?:-get)?|yum|dnf|zypper)\s+(?:remove|purge|erase)\b`,
    reason: '将卸载软件包',
    source: 'builtin',
  },
  {
    id: 'confirm.service.stop',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\bsystemctl\s+(?:restart|stop|disable|mask|kill)\b|\bservice\s+\S+\s+(?:stop|restart)\b`,
    reason: '将停止或重启服务',
    source: 'builtin',
  },
  {
    id: 'confirm.firewall',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:ufw|firewall-cmd|iptables|ip6tables|nft)\b`,
    reason: '将修改防火墙规则',
    source: 'builtin',
  },
  {
    id: 'confirm.chmod.chown',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:chmod|chown|chgrp)\s+-[a-zA-Z]*R`,
    reason: '将递归修改权限或属主',
    source: 'builtin',
  },
  {
    id: 'confirm.crontab',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\bcrontab\b|\b(?:>>?|tee)\s+/etc/cron`,
    reason: '将修改定时任务',
    source: 'builtin',
  },
  {
    id: 'confirm.docker.destroy',
    level: 'confirm',
    tools: ['ssh_exec'],
    pattern: String.raw`\bdocker\s+(?:rm\s+-f|system\s+prune|volume\s+rm)\b|\bkubectl\s+delete\b`,
    reason: '将删除容器或编排资源',
    source: 'builtin',
  },
];

export function getBuiltinConfirmRules(): PolicyRule[] {
  return BUILTIN_CONFIRM_RULES.filter((r) => r.enabled !== false);
}

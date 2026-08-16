/**
 * 内置 confirm 规则：Agent 代执行及命令卡「执行」均需人确认。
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
  {
    id: 'confirm.service.manage',
    level: 'confirm',
    tools: ['service_manage'],
    when: { action: ['stop', 'restart', 'disable'] },
    reason: '将停止或重启 systemd 服务',
    source: 'builtin',
  },
  {
    id: 'confirm.process.kill',
    level: 'confirm',
    tools: ['process_manage'],
    when: { action: 'kill' },
    reason: '将向进程发送终止信号',
    source: 'builtin',
  },
  {
    id: 'confirm.docker.mutate',
    level: 'confirm',
    tools: ['docker_manage'],
    when: { action: ['restart', 'compose_up', 'compose_down'] },
    reason: '将变更容器或 Compose 项目状态',
    source: 'builtin',
  },
  {
    id: 'confirm.write.sensitive',
    level: 'confirm',
    tools: ['ssh_write_file', 'ssh_upload'],
    when: {
      pathPrefix: [
        '/etc/',
        '/boot/',
        '/root/.ssh/',
        '/usr/lib/systemd/',
        '/lib/systemd/',
        '/etc/systemd/',
      ],
    },
    reason: '将写入系统敏感目录，请确认路径无误',
    source: 'builtin',
  },
];

export function getBuiltinConfirmRules(): PolicyRule[] {
  return BUILTIN_CONFIRM_RULES.filter((r) => r.enabled !== false);
}

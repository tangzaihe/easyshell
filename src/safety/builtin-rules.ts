/**
 * 内置 deny 黑名单（MVP：仅硬拦截，confirm 后续再接入）
 */
import { PolicyRule } from './types';

/** Agent / Playbook 不可代执行的危险操作 */
export const BUILTIN_DENY_RULES: PolicyRule[] = [
  {
    id: 'deny.disk.destroy.mkfs',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\bmkfs(\.\w+)?\b`,
    reason: '禁止格式化磁盘(mkfs)',
    source: 'builtin',
  },
  {
    id: 'deny.disk.destroy.dd',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\bdd\b.*\bof=/dev/`,
    reason: '禁止向块设备写入(dd of=/dev/...)',
    source: 'builtin',
  },
  {
    id: 'deny.disk.destroy.shred',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\bshred\b`,
    reason: '禁止磁盘粉碎(shred)',
    source: 'builtin',
  },
  {
    id: 'deny.fs.wipe',
    level: 'deny',
    tools: ['ssh_exec'],
    // rm -rf / 以及关键系统目录；业务路径如 /opt/myapp/cache 不匹配
    pattern: String.raw`\brm\s+(?:-[a-zA-Z]*[rf][a-zA-Z]*[rf][a-zA-Z]*|--recursive\s+--force|--force\s+--recursive)\s+(?:\/(?:\*|home|var|etc|usr|boot|root|bin|sbin|lib|opt)?(?:\/\*)?|\/)\s*$`,
    reason: '禁止清空系统根或关键目录(rm -rf /...)',
    source: 'builtin',
  },
  {
    id: 'deny.boot.power',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:shutdown|reboot|poweroff|halt)\b|\binit\s+[06]\b`,
    reason: '禁止关机/重启整机',
    source: 'builtin',
  },
  {
    id: 'deny.user.trust.cmd',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\b(?:vipw|vigr)\b|\bpasswd\s+root\b|(?:>>?|tee)\s+/etc/(?:passwd|shadow|sudoers)`,
    reason: '禁止改动账户信任链(vipw/passwd root/重定向写入)',
    source: 'builtin',
  },
  {
    id: 'deny.user.trust.write',
    level: 'deny',
    tools: ['ssh_write_file', 'ssh_upload'],
    when: {
      pathPrefix: ['/etc/passwd', '/etc/shadow', '/etc/sudoers', '/etc/sudoers.d/'],
    },
    reason: '禁止写入账户信任链文件',
    source: 'builtin',
  },
  {
    id: 'deny.ssh.sshd_config',
    level: 'deny',
    tools: ['ssh_write_file', 'ssh_upload'],
    when: {
      pathPrefix: ['/etc/ssh/sshd_config'],
    },
    reason: '禁止写入 sshd_config',
    source: 'builtin',
  },
  {
    id: 'deny.ssh.authorized_keys.write',
    level: 'deny',
    tools: ['ssh_write_file', 'ssh_upload'],
    when: {
      pathPrefix: ['/root/.ssh/authorized_keys', '/etc/ssh/authorized_keys'],
    },
    reason: '禁止写入 authorized_keys',
    source: 'builtin',
  },
  {
    id: 'deny.ssh.authorized_keys.exec',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`(?:>>?|tee)\s+\S*authorized_keys|\b(?:cp|mv|install)\b[^\n;|&]*authorized_keys`,
    reason: '禁止通过命令改动 authorized_keys',
    source: 'builtin',
  },
  {
    id: 'deny.perm.chmod777root',
    level: 'deny',
    tools: ['ssh_exec'],
    pattern: String.raw`\bchmod\s+(?:-[a-zA-Z]*R[a-zA-Z]*\s+)?(?:777|a\+rwx)\s+\/\s*$`,
    reason: '禁止将根目录权限改为 777',
    source: 'builtin',
  },
  {
    id: 'deny.exfil.curl-pipe',
    level: 'deny',
    tools: ['ssh_exec'],
    matchSegments: false,
    pattern: String.raw`\b(?:curl|wget)\b[^;\n]*\|\s*(?:ba)?sh\b`,
    reason: '禁止远程脚本管道执行(curl|sh / wget|sh)',
    source: 'builtin',
  },
  {
    id: 'deny.process.kill.init',
    level: 'deny',
    tools: ['process_manage'],
    when: {
      action: 'kill',
      pid: 1,
    },
    reason: '禁止终止 PID 1(init/systemd)',
    source: 'builtin',
  },
];

/** 路径以 authorized_keys 结尾的写入拦截（覆盖任意用户 home） */
export const AUTHORIZED_KEYS_PATH_RE = /(?:^|\/)\.ssh\/authorized_keys$/i;

export function getBuiltinDenyRules(): PolicyRule[] {
  return BUILTIN_DENY_RULES.filter((r) => r.enabled !== false);
}

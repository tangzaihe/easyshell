/**
 * SSH 运维工具(7 个)
 * 通过 ToolContext.sshManager 获取 SSH 连接执行远程操作
 */
import { ToolContext, ToolDefinition, ToolExecutor, ToolResult } from '../types';
import { toolRegistry, ToolRegistration } from './registry';

function resolveSSHManager(context: ToolContext) {
  const mgr = context.sshManager;
  if (!mgr) {
    throw new Error('当前没有可用的 SSH 连接,请先选择服务器');
  }
  return mgr;
}

function num(v: unknown, fallback?: number): number | undefined {
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  return Number.isNaN(n) ? fallback : n;
}

/* ---------------- ssh_exec ---------------- */
const sshExec: ToolExecutor = async (args, context) => {
  const command = String(args.command ?? '').trim();
  if (!command) return { success: false, error: '缺少 command 参数' };
  const mgr = resolveSSHManager(context);
  const result = await mgr.exec(command, {
    cwd: args.cwd ? String(args.cwd) : undefined,
    timeout: num(args.timeout, 30_000),
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
  return {
    success: result.code === 0,
    output: output.trim() || '(无输出)',
    data: result,
  };
};

/* ---------------- ssh_upload ---------------- */
const sshUpload: ToolExecutor = async (args, context) => {
  const localPath = String(args.local_path ?? '');
  const remotePath = String(args.remote_path ?? '');
  if (!localPath || !remotePath) {
    return { success: false, error: '缺少 local_path 或 remote_path' };
  }
  const mgr = resolveSSHManager(context);
  await mgr.upload(localPath, remotePath);
  return { success: true, output: `已上传 ${localPath} → ${remotePath}` };
};

/* ---------------- ssh_download ---------------- */
const sshDownload: ToolExecutor = async (args, context) => {
  const remotePath = String(args.remote_path ?? '');
  const localPath = String(args.local_path ?? '');
  if (!remotePath || !localPath) {
    return { success: false, error: '缺少 remote_path 或 local_path' };
  }
  const mgr = resolveSSHManager(context);
  await mgr.download(remotePath, localPath);
  return { success: true, output: `已下载 ${remotePath} → ${localPath}` };
};

/* ---------------- ssh_read_file ---------------- */
const sshReadFile: ToolExecutor = async (args, context) => {
  const pathStr = String(args.path ?? '');
  if (!pathStr) return { success: false, error: '缺少 path 参数' };
  const mgr = resolveSSHManager(context);
  const content = await mgr.readFile(pathStr);
  return { success: true, output: content };
};

/* ---------------- ssh_write_file ---------------- */
const sshWriteFile: ToolExecutor = async (args, context) => {
  const pathStr = String(args.path ?? '');
  const content = String(args.content ?? '');
  if (!pathStr) return { success: false, error: '缺少 path 参数' };
  const mgr = resolveSSHManager(context);
  await mgr.writeFile(pathStr, content, num(args.mode, undefined) as number | undefined);
  return { success: true, output: `已写入 ${pathStr}` };
};

/* ---------------- sys_info ---------------- */
const SYS_INFO_CATEGORIES: Record<string, string> = {
  os: 'cat /etc/os-release 2>/dev/null || cat /etc/redhat-release 2>/dev/null || uname -a',
  cpu: 'nproc && lscpu 2>/dev/null | grep -E "Model name|Architecture" || grep -m1 "model name" /proc/cpuinfo',
  memory: 'free -h',
  disk: 'df -h',
  network: 'ip addr 2>/dev/null || ifconfig 2>/dev/null',
  process: 'ps aux --sort=-%mem | head -20',
};

const sysInfo: ToolExecutor = async (args, context) => {
  const category = String(args.category ?? 'all').toLowerCase();
  const mgr = resolveSSHManager(context);

  if (category === 'all') {
    const parts: string[] = [];
    for (const [name, cmd] of Object.entries(SYS_INFO_CATEGORIES)) {
      const r = await mgr.exec(cmd);
      const text = (r.stdout || r.stderr).trim();
      parts.push(`## ${name}\n${text || '(无输出)'}`);
    }
    return { success: true, output: parts.join('\n\n') };
  }

  const cmd = SYS_INFO_CATEGORIES[category];
  if (!cmd) {
    return {
      success: false,
      error: `未知类别: ${category},可选 all|os|cpu|memory|disk|network|process`,
    };
  }
  const r = await mgr.exec(cmd);
  return { success: true, output: (r.stdout || r.stderr).trim() || '(无输出)' };
};

/* ---------------- service_manage ---------------- */
const SERVICE_ACTIONS = ['start', 'stop', 'restart', 'status', 'enable', 'disable'];

const serviceManage: ToolExecutor = async (args, context) => {
  const service = String(args.service ?? '').trim();
  const action = String(args.action ?? 'status');
  if (!service) return { success: false, error: '缺少 service 参数' };
  if (!SERVICE_ACTIONS.includes(action)) {
    return { success: false, error: `不支持的操作 ${action},可选 ${SERVICE_ACTIONS.join('|')}` };
  }
  const mgr = resolveSSHManager(context);
  const r = await mgr.exec(`systemctl ${action} ${service} 2>&1; echo "exit_code=$?"`);
  return { success: true, output: r.stdout.trim() };
};

/* ---------------- 注册 ---------------- */

const definitions: ToolDefinition[] = [
  {
    name: 'ssh_exec',
    description: '在远程服务器执行 shell 命令,返回 stdout/stderr 与退出码',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令' },
        cwd: { type: 'string', description: '工作目录(可选)' },
        timeout: { type: 'number', description: '超时毫秒数,默认 30000' },
      },
      required: ['command'],
    },
  },
  {
    name: 'ssh_upload',
    description: '通过 SFTP 将本地文件上传到远程服务器',
    parameters: {
      type: 'object',
      properties: {
        local_path: { type: 'string', description: '本地文件路径' },
        remote_path: { type: 'string', description: '远程目标路径' },
      },
      required: ['local_path', 'remote_path'],
    },
  },
  {
    name: 'ssh_download',
    description: '通过 SFTP 从远程服务器下载文件到本地',
    parameters: {
      type: 'object',
      properties: {
        remote_path: { type: 'string', description: '远程文件路径' },
        local_path: { type: 'string', description: '本地保存路径' },
      },
      required: ['remote_path', 'local_path'],
    },
  },
  {
    name: 'ssh_read_file',
    description: '读取远程服务器上的文件内容',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '远程文件绝对路径' },
      },
      required: ['path'],
    },
  },
  {
    name: 'ssh_write_file',
    description: '写入或覆盖远程服务器上的文件(可设置权限)',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '远程文件绝对路径' },
        content: { type: 'string', description: '文件内容' },
        mode: { type: 'number', description: '权限,如 0o644' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'sys_info',
    description: '采集远程服务器系统信息(category 可选 all|os|cpu|memory|disk|network|process)',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'all|os|cpu|memory|disk|network|process,默认 all' },
      },
    },
  },
  {
    name: 'service_manage',
    description: '管理远程服务器上的 systemd 服务(start/stop/restart/status/enable/disable)',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: '服务名,如 nginx' },
        action: {
          type: 'string',
          enum: ['start', 'stop', 'restart', 'status', 'enable', 'disable'],
          description: '操作,默认 status',
        },
      },
      required: ['service'],
    },
  },
];

const executors: ToolExecutor[] = [
  sshExec,
  sshUpload,
  sshDownload,
  sshReadFile,
  sshWriteFile,
  sysInfo,
  serviceManage,
];

export function registerSSHTools(): void {
  const entries: ToolRegistration[] = definitions.map((d, i) => ({
    definition: d,
    executor: executors[i],
  }));
  toolRegistry.registerAll(entries);
}

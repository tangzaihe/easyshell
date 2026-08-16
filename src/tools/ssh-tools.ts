/**
 * SSH 运维工具
 * 通过 ToolContext.sshManager 获取 SSH 连接执行远程操作
 */
import * as fs from 'fs';
import * as path from 'path';
import { ToolExecutor, ToolResult, TransferHandle, TransferRuntime } from '../types';
import { joinRemotePath } from '../ssh/remote-path';
import { formatBytes } from '../transfer/format';
import { validateDownloadSize, validateUploadFile } from '../transfer/limits';
import { allocateUniquePath, isLocalPathAllowed as jailAllows } from '../transfer/paths';
import { num, posixSingleQuote, resolveSSHManager, resultFromExec } from './helpers';
import { toolRegistry, ToolRegistration } from './registry';

const SERVICE_ACTIONS = ['start', 'stop', 'restart', 'status', 'enable', 'disable'] as const;
const SERVICE_NAME_RE = /^[a-zA-Z0-9@._:-]+$/;

const SYS_INFO_CATEGORIES: Record<string, string> = {
  os: 'cat /etc/os-release 2>/dev/null || cat /etc/redhat-release 2>/dev/null || uname -a',
  cpu: 'nproc && lscpu 2>/dev/null | grep -E "Model name|Architecture" || grep -m1 "model name" /proc/cpuinfo',
  memory: 'free -h',
  disk: 'df -h',
  network: 'ip addr 2>/dev/null || ifconfig 2>/dev/null',
  process: 'ps aux --sort=-%mem | head -20',
};

const sshExec: ToolExecutor = async (args, context) => {
  const command = String(args.command ?? '').trim();
  if (!command) return { success: false, error: '缺少 command 参数' };
  const mgr = resolveSSHManager(context);
  const result = await mgr.exec(command, {
    cwd: args.cwd ? String(args.cwd) : undefined,
    timeout: num(args.timeout, 30_000),
  });
  return resultFromExec(result, { okCodes: [0] });
};

function looksLikeRemoteDir(remotePath: string, isDirectory?: boolean): boolean {
  if (isDirectory) return true;
  return remotePath.endsWith('/');
}

const sshUpload: ToolExecutor = async (args, context) => {
  const remoteRaw = String(args.remote_path ?? '').trim();
  const attachmentId = String(args.attachment_id ?? '').trim();
  let localPath = String(args.local_path ?? '').trim();
  if (!remoteRaw) return { success: false, error: '缺少 remote_path' };

  const t = context.transfers;
  let displayName = path.basename(localPath.replace(/\\/g, '/')) || 'file';
  let size = 0;

  if (attachmentId) {
    const att = t?.resolveAttachment?.(attachmentId);
    if (!att) return { success: false, error: `未找到附件 ${attachmentId}，请重新附加文件` };
    localPath = att.localPath;
    displayName = att.name;
    size = att.size;
  } else if (!localPath) {
    return { success: false, error: '缺少 attachment_id 或 local_path。桌面端请先附加文件。' };
  } else {
    localPath = path.resolve(localPath);
    displayName = path.basename(localPath);
  }

  if (t?.enforceLocalJail) {
    const allowed = t.isLocalPathAllowed?.(localPath, 'upload')
      ?? (t.resolveAttachment
        ? Boolean(attachmentId && t.resolveAttachment(attachmentId)?.localPath === localPath)
        : false);
    if (!allowed) {
      return {
        success: false,
        error: '桌面端不允许使用未授权的本机路径，请让用户附加文件后再上传',
      };
    }
  }

  if (!attachmentId) {
    try {
      size = fs.statSync(localPath).size;
    } catch (err) {
      return {
        success: false,
        error: `本地文件不存在: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const limitErr = validateUploadFile({
    name: displayName,
    size,
    maxFileBytes: t?.maxFileBytes,
    allowedExtensions: t?.allowedExtensions,
  });
  if (limitErr) return { success: false, error: limitErr };

  try {
    if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
      return { success: false, error: `本地文件不存在或不是文件: ${displayName}` };
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }

  const mgr = resolveSSHManager(context);
  const remoteStat = await mgr.stat(remoteRaw);
  const remotePath = looksLikeRemoteDir(remoteRaw, remoteStat?.isDirectory)
    ? joinRemotePath(remoteRaw.replace(/\/+$/, '') || '/', displayName)
    : remoteRaw;

  const handle = begin(t, {
    kind: 'upload',
    name: displayName,
    remotePath,
    localPath,
    total: size,
  });
  try {
    await mgr.upload(localPath, remotePath, {
      signal: handle?.signal,
      onProgress: (transferred, total) =>
        t?.onTransferProgress?.({
          id: handle?.id ?? '',
          kind: 'upload',
          name: displayName,
          remotePath,
          localPath,
          transferred,
          total,
        }),
    });
    finish(t, handle, { status: 'success', localPath });
    return { success: true, output: `已上传 ${displayName} → ${remotePath} (${formatBytes(size)})` };
  } catch (err) {
    return failTransfer(t, handle, err, '上传');
  }
};

const sshDownload: ToolExecutor = async (args, context) => {
  const remotePath = String(args.remote_path ?? '').trim();
  if (!remotePath) return { success: false, error: '缺少 remote_path' };
  const t = context.transfers;
  const mgr = resolveSSHManager(context);
  const remoteStat = await mgr.stat(remotePath);
  if (!remoteStat) return { success: false, error: `远程文件不存在: ${remotePath}` };
  if (remoteStat.isDirectory) return { success: false, error: '不能下载目录，请指定文件路径' };

  const sizeErr = validateDownloadSize(remoteStat.size, t?.maxFileBytes);
  if (sizeErr) return { success: false, error: sizeErr };

  let localPath = String(args.local_path ?? '').trim();
  if (!localPath) {
    if (!t?.downloadDir) return { success: false, error: '缺少 local_path' };
    const base = path.posix.basename(remotePath) || 'download';
    localPath = allocateUniquePath(t.downloadDir, base);
  } else {
    localPath = path.resolve(localPath);
    if (t?.enforceLocalJail) {
      const ok =
        t.isLocalPathAllowed?.(localPath, 'download') ??
        (t.downloadDir ? jailAllows(localPath, 'download', { downloadRoot: t.downloadDir }) : false);
      if (!ok) {
        return { success: false, error: '桌面端不允许使用未授权的本机保存路径' };
      }
    }
  }

  const name = path.basename(localPath);
  const handle = begin(t, {
    kind: 'download',
    name,
    remotePath,
    localPath,
    total: remoteStat.size,
  });
  try {
    await mgr.download(remotePath, localPath, {
      signal: handle?.signal,
      onProgress: (transferred, total) =>
        t?.onTransferProgress?.({
          id: handle?.id ?? '',
          kind: 'download',
          name,
          remotePath,
          localPath,
          transferred,
          total,
        }),
    });
    finish(t, handle, { status: 'success', localPath });
    return {
      success: true,
      output: `已下载 ${remotePath} → 本机下载目录/${name} (${formatBytes(remoteStat.size)})`,
    };
  } catch (err) {
    return failTransfer(t, handle, err, '下载');
  }
};

function begin(
  t: TransferRuntime | undefined,
  info: {
    kind: 'upload' | 'download';
    name: string;
    remotePath: string;
    localPath?: string;
    total: number;
  },
): TransferHandle | undefined {
  return t?.beginTransfer?.(info);
}

function finish(
  t: TransferRuntime | undefined,
  handle: TransferHandle | undefined,
  result: { status: 'success' | 'error' | 'cancelled'; error?: string; localPath?: string },
): void {
  if (handle) t?.finishTransfer?.(handle.id, result);
}

function failTransfer(
  t: TransferRuntime | undefined,
  handle: TransferHandle | undefined,
  err: unknown,
  verb: string,
): ToolResult {
  const cancelled = handle?.signal.aborted || (err instanceof Error && err.message.includes('已取消'));
  const error = cancelled
    ? `用户取消${verb}`
    : err instanceof Error
      ? err.message
      : String(err);
  finish(t, handle, { status: cancelled ? 'cancelled' : 'error', error });
  return { success: false, error };
}

const sshReadFile: ToolExecutor = async (args, context) => {
  const pathStr = String(args.path ?? '');
  if (!pathStr) return { success: false, error: '缺少 path 参数' };
  const mgr = resolveSSHManager(context);
  const content = await mgr.readFile(pathStr);
  return { success: true, output: content };
};

const sshWriteFile: ToolExecutor = async (args, context) => {
  const pathStr = String(args.path ?? '');
  const content = String(args.content ?? '');
  if (!pathStr) return { success: false, error: '缺少 path 参数' };
  const mgr = resolveSSHManager(context);
  try {
    await mgr.writeFile(pathStr, content, num(args.mode, undefined) as number | undefined);
    return { success: true, output: `已写入 ${pathStr}` };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { success: false, error };
  }
};

const sysInfo: ToolExecutor = async (args, context) => {
  const category = String(args.category ?? 'os').toLowerCase();
  const mgr = resolveSSHManager(context);

  if (category === 'all') {
    const parts: string[] = [];
    let anyOk = false;
    for (const [name, cmd] of Object.entries(SYS_INFO_CATEGORIES)) {
      const r = await mgr.exec(cmd);
      if (r.code === 0 || r.code === 141) anyOk = true;
      const text = (r.stdout || r.stderr).trim();
      parts.push(`## ${name}\n${text || '(无输出)'}`);
    }
    return { success: anyOk, output: parts.join('\n\n') };
  }

  const cmd = SYS_INFO_CATEGORIES[category];
  if (!cmd) {
    return {
      success: false,
      error: `未知类别: ${category},可选 os|cpu|memory|disk|network|process|all`,
    };
  }
  const r = await mgr.exec(cmd);
  return resultFromExec(r);
};

const serviceManage: ToolExecutor = async (args, context): Promise<ToolResult> => {
  const service = String(args.service ?? '').trim();
  const action = String(args.action ?? 'status');
  if (!service) return { success: false, error: '缺少 service 参数' };
  if (!SERVICE_NAME_RE.test(service)) {
    return { success: false, error: 'service 仅允许字母数字与 @._:-' };
  }
  if (!SERVICE_ACTIONS.includes(action as (typeof SERVICE_ACTIONS)[number])) {
    return { success: false, error: `不支持的操作 ${action},可选 ${SERVICE_ACTIONS.join('|')}` };
  }
  const mgr = resolveSSHManager(context);
  const r = await mgr.exec(`systemctl ${action} ${posixSingleQuote(service)}`);
  if (action === 'status') {
    return resultFromExec(r, { okCodes: [0, 3, 141] });
  }
  return resultFromExec(r, { okCodes: [0] });
};

const entries: ToolRegistration[] = [
  {
    definition: {
      name: 'ssh_exec',
      description:
        '在远程执行一条自定义 shell 命令。仅当没有更具体的专用工具时使用。不要用本工具替代: sys_info(系统概况)、service_manage(systemd)、log_analyze(文件/journal 日志)、docker_manage(Docker/Compose)、process_manage(进程)、ssh_read_file/ssh_write_file(单文件读写)、network_trace(端口/DNS/延迟)。一次只执行一条必要命令，不要为了「全面检查」连发多条。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的单条命令' },
          cwd: { type: 'string', description: '工作目录(可选)' },
          timeout: { type: 'number', description: '超时毫秒数,默认 30000' },
        },
        required: ['command'],
      },
    },
    executor: sshExec,
  },
  {
    definition: {
      name: 'ssh_upload',
      description:
        '通过 SFTP 把用户已附加的本机文件上传到远程。桌面端必须传 attachment_id，禁止编造 local_path。remote_path 可以是目录(自动拼原文件名)或完整文件路径。不要读取文件内容，也不要用本工具改配置(那是 ssh_write_file)。用户未附加文件时不要调用。',
      parameters: {
        type: 'object',
        properties: {
          attachment_id: { type: 'string', description: '对话附件 id（桌面端优先）' },
          local_path: { type: 'string', description: '已授权的本地文件路径（桌面端优先用 attachment_id）' },
          remote_path: { type: 'string', description: '远程目标目录或文件路径' },
        },
        required: ['remote_path'],
      },
    },
    executor: sshUpload,
  },
  {
    definition: {
      name: 'ssh_download',
      description:
        '通过 SFTP 把远程文件下载到本机。只拉文件，不要用来阅读内容(阅读用 ssh_read_file)。桌面端省略 local_path，保存到用户配置的下载目录。结果只报告路径和大小。',
      parameters: {
        type: 'object',
        properties: {
          remote_path: { type: 'string', description: '远程文件路径' },
          local_path: { type: 'string', description: '本地保存路径（桌面端可省略）' },
        },
        required: ['remote_path'],
      },
    },
    executor: sshDownload,
  },
  {
    definition: {
      name: 'ssh_read_file',
      description:
        '读取远程单个文件全文。看日志请用 log_analyze(可截断/过滤)；看 Docker 容器日志用 docker_manage logs。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '远程文件绝对路径' },
        },
        required: ['path'],
      },
    },
    executor: sshReadFile,
  },
  {
    definition: {
      name: 'ssh_write_file',
      description:
        '写入或覆盖远程单个文件。只在明确要改该文件内容时使用，不要先 read 再无改动写回。权限不足时系统会把完整文件内容以可见的 sudo tee heredoc 交给中间终端，不要改用拍扁成一行的 sudo tee。',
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
    executor: sshWriteFile,
  },
  {
    definition: {
      name: 'sys_info',
      description:
        '采集宿主机一项系统概况。用户只问磁盘就 category=disk，只问发行版就 os。禁止默认 all；禁止与 mem_check/process_manage/network_trace 一起做「全面扫描」。内存深入用 mem_check，进程深入用 process_manage，网络深入用 network_trace。',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['os', 'cpu', 'memory', 'disk', 'network', 'process', 'all'],
            description: '默认 os。all 仅当用户明确要求全面体检',
          },
        },
      },
    },
    executor: sysInfo,
  },
  {
    definition: {
      name: 'service_manage',
      description:
        '管理 systemd 单元(start/stop/restart/status/enable/disable)。仅用于 .service 单元，不要管 Docker 容器(用 docker_manage)或普通进程(用 process_manage)。查状态用 status，不要用 restart 来「确认是否在跑」。',
      parameters: {
        type: 'object',
        properties: {
          service: { type: 'string', description: '单元名,如 nginx 或 nginx.service' },
          action: {
            type: 'string',
            enum: ['start', 'stop', 'restart', 'status', 'enable', 'disable'],
            description: '默认 status',
          },
        },
        required: ['service'],
      },
    },
    executor: serviceManage,
  },
];

export function registerSSHTools(): void {
  toolRegistry.registerAll(entries);
}

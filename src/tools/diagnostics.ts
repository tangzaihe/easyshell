/**
 * 诊断分析工具：日志、内存、网络、进程
 * 封装固定命令，避免模型用 ssh_exec 拼易错的排查语句
 */
import { ToolExecutor } from '../types';
import {
  clampLines,
  num,
  posixSingleQuote,
  resolveSSHManager,
  resultFromExec,
} from './helpers';
import { toolRegistry, ToolRegistration } from './registry';

const IDENT_RE = /^[a-zA-Z0-9@._:-]+$/;

const logAnalyze: ToolExecutor = async (args, context) => {
  const source = String(args.source ?? 'file').toLowerCase();
  const mode = String(args.mode ?? 'tail');
  const keyword = args.keyword ? String(args.keyword) : undefined;
  const lines = clampLines(args.lines, 100);
  const mgr = resolveSSHManager(context);

  if (source === 'journal') {
    const unit = String(args.unit ?? '').trim();
    if (!unit) return { success: false, error: 'journal 模式需要 unit 参数(systemd 单元名)' };
    if (!IDENT_RE.test(unit)) return { success: false, error: 'unit 仅允许字母数字与 @._:-' };
    const u = posixSingleQuote(unit);
    let cmd: string;
    switch (mode) {
      case 'summary':
        cmd = `journalctl -u ${u} --no-pager -n ${lines} | wc -l`;
        break;
      case 'errors':
        cmd = `journalctl -u ${u} -p err --no-pager -n ${lines}`;
        break;
      case 'grep': {
        if (!keyword) return { success: false, error: 'grep 模式需要 keyword 参数' };
        cmd = `journalctl -u ${u} --no-pager -n ${Math.min(lines * 20, 2000)} | grep -n -- ${posixSingleQuote(keyword)} | tail -n ${lines}`;
        break;
      }
      case 'tail':
      default:
        cmd = `journalctl -u ${u} --no-pager -n ${lines}`;
        break;
    }
    const r = await mgr.exec(cmd);
    const grepLike = mode === 'grep' || mode === 'errors';
    return resultFromExec(r, { okCodes: grepLike ? [0, 1, 141] : [0, 141] });
  }

  if (source !== 'file') {
    return { success: false, error: 'source 可选 file|journal' };
  }

  const logPath = String(args.log_path ?? '').trim();
  if (!logPath) return { success: false, error: 'file 模式需要 log_path 参数' };
  const p = posixSingleQuote(logPath);

  let cmd: string;
  switch (mode) {
    case 'summary':
      cmd = `wc -l -- ${p}`;
      break;
    case 'errors':
      cmd = `grep -iE -- ${posixSingleQuote('error|exception|fatal|panic')} ${p} 2>/dev/null | tail -n ${lines}`;
      break;
    case 'grep': {
      if (!keyword) return { success: false, error: 'grep 模式需要 keyword 参数' };
      cmd = `grep -n -- ${posixSingleQuote(keyword)} ${p} 2>/dev/null | tail -n ${lines}`;
      break;
    }
    case 'tail':
    default:
      cmd = `tail -n ${lines} -- ${p}`;
      break;
  }

  const r = await mgr.exec(cmd);
  const grepLike = mode === 'grep' || mode === 'errors';
  return resultFromExec(r, { okCodes: grepLike ? [0, 1, 141] : [0, 141] });
};

const memCheck: ToolExecutor = async (args, context) => {
  const target = String(args.target ?? 'system');
  const pid = num(args.pid, undefined);
  const mgr = resolveSSHManager(context);

  let cmd: string;
  switch (target) {
    case 'system':
      cmd = 'free -h';
      break;
    case 'process':
      if (!pid) return { success: false, error: 'process 模式需要 pid 参数' };
      cmd = `ps -p ${Math.floor(pid)} -o pid,ppid,user,%mem,%cpu,rss,vsz,etime,cmd`;
      break;
    case 'jvm':
      cmd = pid ? `jcmd ${Math.floor(pid)} GC.heap_info 2>&1` : 'jcmd -l 2>&1';
      break;
    case 'swap':
      cmd = 'free -h && swapon --show 2>/dev/null';
      break;
    default:
      return {
        success: false,
        error: `未知 target: ${target},可选 system|process|jvm|swap`,
      };
  }

  const r = await mgr.exec(cmd);
  return resultFromExec(r);
};

const networkTrace: ToolExecutor = async (args, context) => {
  const target = String(args.target ?? 'connections');
  const host = args.host ? String(args.host) : undefined;
  const port = num(args.port, undefined);
  const mgr = resolveSSHManager(context);

  if (port !== undefined && (target === 'dns' || target === 'latency')) {
    return { success: false, error: 'port 仅用于 ports 或 connections，不能与 dns/latency 同时使用' };
  }

  let cmd: string;
  switch (target) {
    case 'ports':
      cmd = 'ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null';
      break;
    case 'connections':
      cmd = 'ss -tn 2>/dev/null | head -60 || netstat -tn 2>/dev/null | head -60';
      break;
    case 'dns':
      if (host && !/^[A-Za-z0-9._:-]+$/.test(host)) {
        return { success: false, error: 'host 含非法字符' };
      }
      cmd = host ? `getent hosts ${posixSingleQuote(host)} 2>&1` : 'cat /etc/resolv.conf 2>/dev/null';
      break;
    case 'latency':
      if (!host) return { success: false, error: 'latency 模式需要 host 参数' };
      if (!/^[A-Za-z0-9._:-]+$/.test(host)) {
        return { success: false, error: 'host 含非法字符' };
      }
      cmd = `ping -c 4 -W 2 ${posixSingleQuote(host)} 2>&1`;
      break;
    default:
      return {
        success: false,
        error: `未知 target: ${target},可选 ports|connections|dns|latency`,
      };
  }

  if (port !== undefined) {
    const p = Math.floor(port);
    if (p < 1 || p > 65535) return { success: false, error: 'port 须在 1-65535' };
    cmd = `(${cmd}) | grep -- ${posixSingleQuote(`:${p}`)}`;
  }

  const r = await mgr.exec(cmd);
  const filter = port !== undefined || target === 'ports' || target === 'connections';
  return resultFromExec(r, { okCodes: filter ? [0, 1, 141] : [0, 141] });
};

const processManage: ToolExecutor = async (args, context) => {
  const action = String(args.action ?? 'list');
  const name = args.name ? String(args.name) : undefined;
  const pid = num(args.pid, undefined);
  const signalRaw = String(args.signal ?? 'TERM');
  const mgr = resolveSSHManager(context);

  let cmd: string;
  switch (action) {
    case 'list':
      cmd = 'ps aux | head -50';
      break;
    case 'find':
      if (!name) return { success: false, error: 'find 模式需要 name 参数' };
      cmd = `ps aux | grep -i -- ${posixSingleQuote(name)} | grep -v grep`;
      break;
    case 'kill': {
      if (!pid) return { success: false, error: 'kill 模式需要 pid 参数' };
      const signal = signalRaw.replace(/[^A-Za-z0-9]/g, '') || 'TERM';
      cmd = `kill -${signal} ${Math.floor(pid)}`;
      break;
    }
    case 'top':
      cmd = 'top -b -n 1 | head -30';
      break;
    default:
      return {
        success: false,
        error: `未知 action: ${action},可选 list|find|kill|top`,
      };
  }

  const r = await mgr.exec(cmd);
  if (action === 'find') return resultFromExec(r, { okCodes: [0, 1, 141] });
  if (action === 'kill') return resultFromExec(r, { okCodes: [0] });
  return resultFromExec(r);
};

const entries: ToolRegistration[] = [
  {
    definition: {
      name: 'log_analyze',
      description:
        '读日志：文件用 source=file + log_path；systemd 服务用 source=journal + unit。不要猜 /var/log/messages。Docker 容器日志用 docker_manage logs，不要用本工具。mode=tail 看最近几行；已有关键字才用 grep。一次只查一个来源。',
      parameters: {
        type: 'object',
        properties: {
          source: {
            type: 'string',
            enum: ['file', 'journal'],
            description: '默认 file',
          },
          log_path: { type: 'string', description: 'file 模式的远程日志路径' },
          unit: { type: 'string', description: 'journal 模式的 systemd 单元名,如 nginx' },
          mode: {
            type: 'string',
            enum: ['summary', 'errors', 'tail', 'grep'],
            description: '默认 tail',
          },
          keyword: { type: 'string', description: 'grep 模式的关键字' },
          lines: { type: 'number', description: '显示行数,默认 100,最大 500' },
        },
      },
    },
    executor: logAnalyze,
  },
  {
    definition: {
      name: 'mem_check',
      description:
        '仅在用户明确排查内存/OOM/JVM 堆/swap 时使用。普通「看看服务器」请用 sys_info category=memory 或 disk，不要与 sys_info 同时调用。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['system', 'process', 'jvm', 'swap'],
            description: '默认 system',
          },
          pid: { type: 'number', description: '进程 PID(process/jvm 模式)' },
        },
      },
    },
    executor: memCheck,
  },
  {
    definition: {
      name: 'network_trace',
      description:
        '排查监听端口、TCP 连接、DNS 或 ping。看网卡 IP 用 sys_info category=network。port 只作为 ports/connections 的过滤，不要用来覆盖 dns/latency。一次只选一个 target。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['ports', 'connections', 'dns', 'latency'],
            description: '默认 connections',
          },
          host: { type: 'string', description: '目标主机(dns/latency)' },
          port: { type: 'number', description: '仅过滤 ports/connections' },
        },
      },
    },
    executor: networkTrace,
  },
  {
    definition: {
      name: 'process_manage',
      description:
        '宿主机进程: list/find/top/kill。Docker 容器不要用本工具(用 docker_manage)。systemd 服务不要 kill 后再猜，改用 service_manage。用户只问「某个进程在不在」用 find，不要先 list 再 top。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'find', 'kill', 'top'],
            description: '默认 list',
          },
          name: { type: 'string', description: '进程名关键字(find)' },
          pid: { type: 'number', description: '进程 PID(kill)' },
          signal: { type: 'string', description: '信号,默认 TERM' },
        },
      },
    },
    executor: processManage,
  },
];

export function registerDiagnosticsTools(): void {
  toolRegistry.registerAll(entries);
}

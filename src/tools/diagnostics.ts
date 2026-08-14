/**
 * 诊断分析工具(4 个)
 * 封装更复杂的日志、内存、网络、进程分析逻辑
 */
import { ToolContext, ToolDefinition, ToolExecutor } from '../types';
import { toolRegistry, ToolRegistration } from './registry';

function resolveSSHManager(context: ToolContext) {
  const mgr = context.sshManager;
  if (!mgr) throw new Error('当前没有可用的 SSH 连接,请先选择服务器');
  return mgr;
}

function num(v: unknown, fallback?: number): number | undefined {
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  return Number.isNaN(n) ? fallback : n;
}

/* ---------------- log_analyze ---------------- */
const logAnalyze: ToolExecutor = async (args, context) => {
  const logPath = String(args.log_path ?? '').trim();
  const mode = String(args.mode ?? 'tail');
  const keyword = args.keyword ? String(args.keyword) : undefined;
  const lines = num(args.lines, 100) ?? 100;

  if (!logPath) return { success: false, error: '缺少 log_path 参数' };
  const mgr = resolveSSHManager(context);

  let cmd: string;
  switch (mode) {
    case 'summary':
      cmd = `wc -l ${logPath}`;
      break;
    case 'errors':
      cmd = `grep -iE "error|exception|fatal|panic" ${logPath} 2>/dev/null | tail -${lines}`;
      break;
    case 'grep':
      if (!keyword) return { success: false, error: 'grep 模式需要 keyword 参数' };
      cmd = `grep -n "${keyword}" ${logPath} 2>/dev/null | tail -${lines}`;
      break;
    case 'tail':
    default:
      cmd = `tail -${lines} ${logPath} 2>/dev/null`;
      break;
  }

  const r = await mgr.exec(cmd);
  return { success: true, output: (r.stdout || r.stderr).trim() || '(无输出)' };
};

/* ---------------- mem_check ---------------- */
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
      cmd = `ps -p ${pid} -o pid,ppid,user,%mem,%cpu,rss,vsz,etime,cmd`;
      break;
    case 'jvm':
      cmd = pid ? `jcmd ${pid} GC.heap_info 2>&1` : `jcmd -l 2>&1`;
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
  return { success: true, output: (r.stdout || r.stderr).trim() || '(无输出)' };
};

/* ---------------- network_trace ---------------- */
const networkTrace: ToolExecutor = async (args, context) => {
  const target = String(args.target ?? 'connections');
  const host = args.host ? String(args.host) : undefined;
  const port = num(args.port, undefined);
  const mgr = resolveSSHManager(context);

  let cmd: string;
  switch (target) {
    case 'ports':
      cmd = 'ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null';
      break;
    case 'connections':
      cmd = 'ss -tn 2>/dev/null | head -60 || netstat -tn 2>/dev/null | head -60';
      break;
    case 'dns':
      cmd = host ? `getent hosts ${host} 2>&1` : 'cat /etc/resolv.conf 2>/dev/null';
      break;
    case 'latency':
      if (!host) return { success: false, error: 'latency 模式需要 host 参数' };
      cmd = `ping -c 4 -W 2 ${host} 2>&1`;
      break;
    default:
      return {
        success: false,
        error: `未知 target: ${target},可选 ports|connections|dns|latency`,
      };
  }

  if (port !== undefined) {
    cmd = `ss -tlnp 2>/dev/null | grep ":${port}" || netstat -tlnp 2>/dev/null | grep ":${port}"`;
  }

  const r = await mgr.exec(cmd);
  return { success: true, output: (r.stdout || r.stderr).trim() || '(无输出)' };
};

/* ---------------- process_manage ---------------- */
const processManage: ToolExecutor = async (args, context) => {
  const action = String(args.action ?? 'list');
  const name = args.name ? String(args.name) : undefined;
  const pid = num(args.pid, undefined);
  const signal = String(args.signal ?? 'TERM');
  const mgr = resolveSSHManager(context);

  let cmd: string;
  switch (action) {
    case 'list':
      cmd = 'ps aux | head -50';
      break;
    case 'find':
      if (!name) return { success: false, error: 'find 模式需要 name 参数' };
      cmd = `ps aux | grep -i "${name}" | grep -v grep`;
      break;
    case 'kill':
      if (!pid) return { success: false, error: 'kill 模式需要 pid 参数' };
      cmd = `kill -${signal} ${pid} 2>&1; echo "kill_exit=$?"`;
      break;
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
  return { success: true, output: (r.stdout || r.stderr).trim() || '(无输出)' };
};

/* ---------------- 注册 ---------------- */

const definitions: ToolDefinition[] = [
  {
    name: 'log_analyze',
    description: '日志采集与分析:summary 行数统计 / errors 错误过滤 / tail 尾部查看 / grep 关键字检索',
    parameters: {
      type: 'object',
      properties: {
        log_path: { type: 'string', description: '远程日志文件路径' },
        mode: { type: 'string', enum: ['summary', 'errors', 'tail', 'grep'], description: '默认 tail' },
        keyword: { type: 'string', description: 'grep 模式的关键字' },
        lines: { type: 'number', description: '显示行数,默认 100' },
      },
      required: ['log_path'],
    },
  },
  {
    name: 'mem_check',
    description: '内存使用分析:system 系统内存 / process 进程内存 / jvm JVM 堆 / swap 交换分区',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['system', 'process', 'jvm', 'swap'], description: '默认 system' },
        pid: { type: 'number', description: '进程 PID(process/jvm 模式)' },
      },
    },
  },
  {
    name: 'network_trace',
    description: '网络链路分析:ports 监听端口 / connections 连接 / dns 域名解析 / latency 延迟',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['ports', 'connections', 'dns', 'latency'], description: '默认 connections' },
        host: { type: 'string', description: '目标主机(dns/latency 模式)' },
        port: { type: 'number', description: '按端口过滤' },
      },
    },
  },
  {
    name: 'process_manage',
    description: '进程管理:list 列表 / find 查找 / kill 终止 / top 占用排行',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'find', 'kill', 'top'], description: '默认 list' },
        name: { type: 'string', description: '进程名关键字(find 模式)' },
        pid: { type: 'number', description: '进程 PID(kill 模式)' },
        signal: { type: 'string', description: '信号,默认 TERM' },
      },
    },
  },
];

const executors: ToolExecutor[] = [
  logAnalyze,
  memCheck,
  networkTrace,
  processManage,
];

export function registerDiagnosticsTools(): void {
  const entries: ToolRegistration[] = definitions.map((d, i) => ({
    definition: d,
    executor: executors[i],
  }));
  toolRegistry.registerAll(entries);
}

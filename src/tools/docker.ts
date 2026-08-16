/**
 * Docker / Compose 专用工具
 * 只暴露固定 action，避免模型用 ssh_exec 自由拼 docker 子命令
 */
import { ToolExecutor } from '../types';
import { clampLines, posixSingleQuote, resolveSSHManager, resultFromExec } from './helpers';
import { toolRegistry, ToolRegistration } from './registry';

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const ACTIONS = ['ps', 'logs', 'restart', 'compose_ps', 'compose_up', 'compose_down'] as const;

function quoteName(raw: string, field: string): { ok: true; q: string } | { ok: false; error: string } {
  const name = raw.trim();
  if (!name) return { ok: false, error: `缺少 ${field}` };
  if (!NAME_RE.test(name)) return { ok: false, error: `${field} 不是合法的容器/服务名` };
  return { ok: true, q: posixSingleQuote(name) };
}

/** 供提权交接复用的命令还原 */
export function dockerCommandFromArgs(args: Record<string, unknown>): string | undefined {
  const action = String(args.action ?? '');
  if (action === 'restart') {
    const name = String(args.name ?? '').trim();
    if (!NAME_RE.test(name)) return undefined;
    return `docker restart ${name}`;
  }
  if (action === 'compose_up' || action === 'compose_down') {
    const parts = ['docker', 'compose'];
    const file = String(args.compose_file ?? '').trim();
    if (file) parts.push('-f', file);
    parts.push(action === 'compose_up' ? 'up' : 'down');
    if (action === 'compose_up') parts.push('-d');
    return parts.join(' ');
  }
  return undefined;
}

const dockerManage: ToolExecutor = async (args, context) => {
  const action = String(args.action ?? 'ps');
  if (!ACTIONS.includes(action as (typeof ACTIONS)[number])) {
    return { success: false, error: `不支持的 action ${action},可选 ${ACTIONS.join('|')}` };
  }
  const mgr = resolveSSHManager(context);
  const cwd = args.project_dir ? String(args.project_dir) : undefined;
  const composeFile = args.compose_file ? String(args.compose_file).trim() : '';
  const composeBin = composeFile
    ? `docker compose -f ${posixSingleQuote(composeFile)}`
    : 'docker compose';

  let cmd: string;
  switch (action) {
    case 'ps':
      cmd = 'docker ps -a --format "table {{.ID}}\\t{{.Names}}\\t{{.Status}}\\t{{.Ports}}"';
      break;
    case 'logs': {
      const n = quoteName(String(args.name ?? ''), 'name');
      if (!n.ok) return { success: false, error: n.error };
      cmd = `docker logs --tail ${clampLines(args.lines, 100)} ${n.q}`;
      break;
    }
    case 'restart': {
      const n = quoteName(String(args.name ?? ''), 'name');
      if (!n.ok) return { success: false, error: n.error };
      cmd = `docker restart ${n.q}`;
      break;
    }
    case 'compose_ps':
      cmd = `${composeBin} ps`;
      break;
    case 'compose_up':
      cmd = `${composeBin} up -d`;
      break;
    case 'compose_down':
      cmd = `${composeBin} down`;
      break;
    default:
      return { success: false, error: `不支持的 action ${action}` };
  }

  const r = await mgr.exec(cmd, { cwd, timeout: action === 'compose_up' ? 180_000 : 30_000 });
  const readLike = action === 'ps' || action === 'logs' || action === 'compose_ps';
  return resultFromExec(r, { okCodes: readLike ? [0, 141] : [0] });
};

const entries: ToolRegistration[] = [
  {
    definition: {
      name: 'docker_manage',
      description:
        'Docker 或 Compose 专用: ps/logs/restart 针对容器；compose_ps/compose_up/compose_down 针对 compose 项目。不要用 ssh_exec 拼 docker/docker-compose。不要用本工具查宿主机进程、systemd 或普通文件日志。禁止把 action 当成任意 docker 子命令。用户只问容器列一下就 ps，不要顺带 logs/restart。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['ps', 'logs', 'restart', 'compose_ps', 'compose_up', 'compose_down'],
            description: '默认 ps',
          },
          name: { type: 'string', description: '容器名或 ID(logs/restart 必填)' },
          lines: { type: 'number', description: 'logs 行数,默认 100,最大 500' },
          compose_file: { type: 'string', description: 'compose YAML 路径(可选)' },
          project_dir: { type: 'string', description: 'compose 项目目录,作为 cwd(可选)' },
        },
        required: ['action'],
      },
    },
    executor: dockerManage,
  },
];

export function registerDockerTools(): void {
  toolRegistry.registerAll(entries);
}

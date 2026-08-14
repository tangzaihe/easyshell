/**
 * 服务器画像采集 —— 确定性 SSH 采集 / 解析 sys_info 输出,写入 profile
 */
import { DatabaseManager } from '../db/manager';
import { SSHManager, ToolResult } from '../../src/types';

/** 画像过期时间(24h),超时后下次连接再采 */
export const PROFILE_TTL_MS = 24 * 60 * 60 * 1000;

const PROFILE_COMMANDS: Record<string, string> = {
  os: 'cat /etc/os-release 2>/dev/null | grep -E "^(NAME|VERSION)=" | tr "\\n" " " || uname -a',
  cpu: 'nproc',
  memory: 'free -h | awk \'/^Mem:/{print $2}\'',
  disk: 'df -h / 2>/dev/null | awk \'NR==2{print $2,$5}\'',
};

export function isProfileStale(db: DatabaseManager, serverId: number): boolean {
  if (!db.hasProfile(serverId)) return true;
  const collectedAt = db.getKnowledgeContent(serverId, 'profile', 'collected_at');
  if (!collectedAt) return true;
  const ts = Date.parse(collectedAt);
  if (Number.isNaN(ts)) return true;
  return Date.now() - ts > PROFILE_TTL_MS;
}

/** 若缺失或过期则采集画像;失败时静默跳过 */
export async function ensureServerProfile(
  db: DatabaseManager,
  serverId: number,
  ssh: SSHManager,
): Promise<boolean> {
  if (!isProfileStale(db, serverId)) return false;
  try {
    await ssh.connect();
    for (const [key, cmd] of Object.entries(PROFILE_COMMANDS)) {
      const r = await ssh.exec(cmd, { timeout: 15_000 });
      const text = (r.stdout || r.stderr).replace(/\s+/g, ' ').trim().slice(0, 200);
      if (text) {
        db.upsertKnowledge({
          serverId,
          category: 'profile',
          key,
          content: text,
          source: 'collector',
        });
      }
    }
    db.upsertKnowledge({
      serverId,
      category: 'profile',
      key: 'collected_at',
      content: new Date().toISOString(),
      source: 'collector',
    });
    return true;
  } catch {
    return false;
  }
}

/** 从 sys_info 工具输出刷新画像 */
export function upsertProfileFromSysInfo(
  db: DatabaseManager,
  serverId: number,
  args: Record<string, unknown>,
  result: ToolResult,
): void {
  if (!result.success || !result.output) return;
  const category = String(args.category ?? 'all').toLowerCase();
  const output = result.output;

  if (category === 'all') {
    const sections = parseSysInfoSections(output);
    for (const [key, text] of Object.entries(sections)) {
      if (!PROFILE_COMMANDS[key] && key !== 'os' && key !== 'cpu' && key !== 'memory' && key !== 'disk') {
        continue;
      }
      if (['os', 'cpu', 'memory', 'disk'].includes(key) && text) {
        db.upsertKnowledge({
          serverId,
          category: 'profile',
          key,
          content: shortenProfileValue(key, text),
          source: 'sys_info',
        });
      }
    }
  } else if (['os', 'cpu', 'memory', 'disk'].includes(category)) {
    db.upsertKnowledge({
      serverId,
      category: 'profile',
      key: category,
      content: shortenProfileValue(category, output),
      source: 'sys_info',
    });
  } else {
    return;
  }

  db.upsertKnowledge({
    serverId,
    category: 'profile',
    key: 'collected_at',
    content: new Date().toISOString(),
    source: 'sys_info',
  });
}

function parseSysInfoSections(output: string): Record<string, string> {
  const result: Record<string, string> = {};
  const parts = output.split(/^##\s+/m).filter(Boolean);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    if (nl < 0) continue;
    const key = part.slice(0, nl).trim().toLowerCase();
    const body = part.slice(nl + 1).trim();
    if (key) result[key] = body;
  }
  return result;
}

function shortenProfileValue(key: string, raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (key === 'os') {
    const name = /NAME="?([^"\n]+)"?/.exec(raw)?.[1];
    const ver = /VERSION="?([^"\n]+)"?/.exec(raw)?.[1];
    if (name) return [name, ver].filter(Boolean).join(' ').slice(0, 120);
  }
  if (key === 'cpu') {
    const nproc = /^(\d+)/.exec(text);
    if (nproc) return `${nproc[1]} 核`;
  }
  return text.slice(0, 120);
}

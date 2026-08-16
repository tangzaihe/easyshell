/**
 * 命令安全策略闸门：deny 硬拦截，confirm 需人批准
 */
import { getBuiltinDenyRules, AUTHORIZED_KEYS_PATH_RE } from './builtin-rules';
import { getBuiltinConfirmRules } from './confirm-rules';
import { commandMatchTexts, matchesAny, normalizeCommand, whenMatches } from './matcher';
import { PolicyDecision, PolicyRule, RiskLevel } from './types';

const LEVEL_RANK: Record<RiskLevel, number> = {
  allow: 0,
  confirm: 1,
  deny: 2,
};

/** 仅匹配远程路径，避免本机 local_path 误中 /etc 等规则 */
const PATH_ARG_FIELDS = ['path', 'remote_path'];

let extraRules: PolicyRule[] = [];
let disabledConfirmIds = new Set<string>();

/** 测试或运行时追加规则（用户自定义） */
export function setExtraPolicyRules(rules: PolicyRule[]): void {
  extraRules = [...rules];
}

export function clearExtraPolicyRules(): void {
  extraRules = [];
}

/** 停用内置 confirm 规则（不可用于内置 deny） */
export function setDisabledConfirmRuleIds(ids: string[]): void {
  disabledConfirmIds = new Set(ids);
}

export function clearDisabledConfirmRuleIds(): void {
  disabledConfirmIds = new Set();
}

export function getDisabledConfirmRuleIds(): string[] {
  return [...disabledConfirmIds];
}

export function getExtraPolicyRules(): PolicyRule[] {
  return [...extraRules];
}

export function listActiveDenyRules(): PolicyRule[] {
  return [...getBuiltinDenyRules(), ...extraRules.filter((r) => r.enabled !== false && r.level === 'deny')];
}

function ruleAppliesToTool(rule: PolicyRule, toolName: string): boolean {
  const tools = rule.tools?.length ? rule.tools : ['ssh_exec'];
  return tools.includes('*') || tools.includes(toolName);
}

function decideWorse(a: PolicyDecision, b: PolicyDecision): PolicyDecision {
  return LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a;
}

function matchPatternRule(
  rule: PolicyRule,
  toolName: string,
  args: Record<string, unknown>,
): PolicyDecision | null {
  if (!rule.pattern) return null;
  if (toolName === 'ssh_exec') {
    const command = String(args.command ?? '');
    if (!command.trim()) return null;
    const texts =
      rule.matchSegments === false
        ? [normalizeCommand(command)]
        : commandMatchTexts(command);
    const hit = matchesAny(texts, rule.pattern);
    if (!hit) return null;
    return {
      level: rule.level,
      ruleId: rule.id,
      reason: rule.reason,
      matchedCommand: hit,
    };
  }

  // 非 ssh_exec：对路径类参数做 pattern 匹配（少见）
  for (const field of PATH_ARG_FIELDS) {
    const val = args[field];
    if (typeof val === 'string' && matchesAny([val], rule.pattern)) {
      return {
        level: rule.level,
        ruleId: rule.id,
        reason: rule.reason,
        matchedCommand: val,
      };
    }
  }
  return null;
}

function matchWhenRule(
  rule: PolicyRule,
  toolName: string,
  args: Record<string, unknown>,
): PolicyDecision | null {
  if (!rule.when) return null;
  if (!whenMatches(rule.when, args, PATH_ARG_FIELDS)) return null;
  return {
    level: rule.level,
    ruleId: rule.id,
    reason: rule.reason,
  };
}

const DOT_SSH_PATH_RE = /(?:^|\/)\.ssh(?:\/|$)/i;

/** 任意用户 home 下的 .ssh 目录写入需确认（authorized_keys 仍走 deny） */
function matchDotSshWritePath(
  toolName: string,
  args: Record<string, unknown>,
): PolicyDecision | null {
  if (toolName !== 'ssh_write_file' && toolName !== 'ssh_upload') return null;
  for (const field of ['path', 'remote_path']) {
    const val = args[field];
    if (typeof val === 'string' && DOT_SSH_PATH_RE.test(val.replace(/\\/g, '/'))) {
      return {
        level: 'confirm',
        ruleId: 'confirm.write.sensitive',
        reason: '将写入 SSH 目录，请确认路径无误',
        matchedCommand: val,
      };
    }
  }
  return null;
}

/** 任意用户 home 下的 authorized_keys 写入 */
function matchAuthorizedKeysPath(
  toolName: string,
  args: Record<string, unknown>,
): PolicyDecision | null {
  if (toolName !== 'ssh_write_file' && toolName !== 'ssh_upload') return null;
  for (const field of ['path', 'remote_path']) {
    const val = args[field];
    if (typeof val === 'string' && AUTHORIZED_KEYS_PATH_RE.test(val.replace(/\\/g, '/'))) {
      return {
        level: 'deny',
        ruleId: 'deny.ssh.authorized_keys.path',
        reason: '禁止写入 authorized_keys',
        matchedCommand: val,
      };
    }
  }
  return null;
}

function collectDefaultRules(): PolicyRule[] {
  const confirms = getBuiltinConfirmRules().map((r) => ({
    ...r,
    enabled: disabledConfirmIds.has(r.id) ? false : r.enabled,
  }));
  return [...getBuiltinDenyRules(), ...confirms, ...extraRules];
}

/**
 * 完整评估（保留 confirm）。供命令卡「用户点执行」使用。
 */
export function evaluatePolicyStrict(
  toolName: string,
  args: Record<string, unknown>,
  rules?: PolicyRule[],
): PolicyDecision {
  const active = (rules ?? collectDefaultRules()).filter((r) => r.enabled !== false);

  let decision: PolicyDecision = { level: 'allow' };

  const ak = matchAuthorizedKeysPath(toolName, args);
  if (ak) decision = decideWorse(decision, ak);

  const sshDir = matchDotSshWritePath(toolName, args);
  if (sshDir) decision = decideWorse(decision, sshDir);

  for (const rule of active) {
    if (!ruleAppliesToTool(rule, toolName)) continue;

    const fromPattern = matchPatternRule(rule, toolName, args);
    if (fromPattern) decision = decideWorse(decision, fromPattern);

    const fromWhen = matchWhenRule(rule, toolName, args);
    if (fromWhen) decision = decideWorse(decision, fromWhen);
  }

  return decision;
}

/**
 * 评估工具调用风险（与 evaluatePolicyStrict 相同，保留 confirm）。
 */
export function evaluatePolicy(
  toolName: string,
  args: Record<string, unknown>,
  rules?: PolicyRule[],
): PolicyDecision {
  return evaluatePolicyStrict(toolName, args, rules);
}

export function formatDenyError(decision: PolicyDecision): string {
  const id = decision.ruleId ?? 'deny';
  const reason = decision.reason ?? '命中安全黑名单';
  return `已拦截，不会在远程执行 [${id}]: ${reason}`;
}

export function formatConfirmError(
  decision: PolicyDecision,
  action: 'deny' | 'timeout',
): string {
  const id = decision.ruleId ?? 'confirm';
  const reason = decision.reason ?? '高危操作';
  if (action === 'timeout') {
    return `高危操作确认超时 [${id}]: ${reason}`;
  }
  return `用户拒绝了高危操作 [${id}]: ${reason}`;
}

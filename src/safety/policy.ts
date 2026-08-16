/**
 * 用户安全策略状态：与内置规则合并、校验、注入 gate
 */
import { PolicyRule } from './types';
import { getBuiltinConfirmRules } from './confirm-rules';
import { getBuiltinDenyRules } from './builtin-rules';
import {
  setDisabledConfirmRuleIds,
  setExtraPolicyRules,
  clearExtraPolicyRules,
  clearDisabledConfirmRuleIds,
} from './gate';

export interface SafetyPolicyState {
  userRules: PolicyRule[];
  disabledConfirmIds: string[];
}

export const EMPTY_SAFETY_POLICY: SafetyPolicyState = {
  userRules: [],
  disabledConfirmIds: [],
};

export function parseSafetyPolicyJson(raw: string | null | undefined): SafetyPolicyState {
  if (!raw) return { ...EMPTY_SAFETY_POLICY, userRules: [], disabledConfirmIds: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<SafetyPolicyState>;
    const userRules = Array.isArray(parsed.userRules) ? parsed.userRules.filter(isPolicyRule) : [];
    const disabledConfirmIds = Array.isArray(parsed.disabledConfirmIds)
      ? parsed.disabledConfirmIds.filter((id): id is string => typeof id === 'string')
      : [];
    return { userRules, disabledConfirmIds };
  } catch {
    return { userRules: [], disabledConfirmIds: [] };
  }
}

function isPolicyRule(value: unknown): value is PolicyRule {
  if (!value || typeof value !== 'object') return false;
  const r = value as PolicyRule;
  return typeof r.id === 'string' && (r.level === 'deny' || r.level === 'confirm' || r.level === 'allow');
}

/** 校验用户自定义规则（保存前） */
export function validateUserRule(rule: Partial<PolicyRule>): string | null {
  if (!rule.id?.trim()) return '缺少规则 id';
  if (rule.level !== 'deny' && rule.level !== 'confirm') {
    return '级别必须是 deny 或 confirm';
  }
  if (!rule.reason?.trim()) return '缺少说明';
  if (!rule.pattern?.trim() && !rule.when) return '请填写匹配正则或结构化条件';
  if (rule.pattern) {
    try {
      // eslint-disable-next-line no-new
      new RegExp(rule.pattern, 'i');
    } catch {
      return '正则无效，请检查 pattern';
    }
  }
  return null;
}

export function validateSafetyPolicyState(state: SafetyPolicyState): string | null {
  for (const rule of state.userRules) {
    const err = validateUserRule(rule);
    if (err) return `${rule.id}: ${err}`;
  }
  const builtinDenyIds = new Set(getBuiltinDenyRules().map((r) => r.id));
  for (const rule of state.userRules) {
    if (builtinDenyIds.has(rule.id)) {
      return `不能覆盖内置黑名单 ${rule.id}`;
    }
  }
  return null;
}

export function normalizeUserRules(rules: PolicyRule[]): PolicyRule[] {
  return rules.map((r) => ({
    ...r,
    source: 'user' as const,
    tools: r.tools?.length ? r.tools : ['ssh_exec'],
    enabled: r.enabled !== false,
  }));
}

export function applySafetyPolicyState(state: SafetyPolicyState): void {
  setDisabledConfirmRuleIds(state.disabledConfirmIds ?? []);
  setExtraPolicyRules(normalizeUserRules(state.userRules ?? []));
}

export function resetSafetyPolicyState(): void {
  clearExtraPolicyRules();
  clearDisabledConfirmRuleIds();
}

export function getSafetyPolicySnapshot(state: SafetyPolicyState): {
  builtinDeny: PolicyRule[];
  builtinConfirm: PolicyRule[];
  userRules: PolicyRule[];
  disabledConfirmIds: string[];
} {
  return {
    builtinDeny: getBuiltinDenyRules(),
    builtinConfirm: getBuiltinConfirmRules(),
    userRules: state.userRules,
    disabledConfirmIds: state.disabledConfirmIds,
  };
}

export type { PolicyDecision, PolicyRule, PolicyWhen, RiskLevel } from './types';
export {
  normalizeCommand,
  splitCommandSegments,
  commandMatchTexts,
  pathMatchesPrefixes,
} from './matcher';
export { BUILTIN_DENY_RULES, getBuiltinDenyRules } from './builtin-rules';
export { BUILTIN_CONFIRM_RULES, getBuiltinConfirmRules } from './confirm-rules';
export {
  evaluatePolicy,
  evaluatePolicyStrict,
  formatDenyError,
  formatConfirmError,
  setExtraPolicyRules,
  clearExtraPolicyRules,
  setDisabledConfirmRuleIds,
  clearDisabledConfirmRuleIds,
  getDisabledConfirmRuleIds,
  getExtraPolicyRules,
  listActiveDenyRules,
} from './gate';
export { CONFIRM_TIMEOUT_MS, waitForConfirm } from './confirm-wait';
export {
  detectPrivilegeNeed,
  extractToolCommand,
  formatPrivilegeUnavailable,
  isNonInteractiveSudo,
  isPrivilegeFailure,
  needsInteractiveSudo,
  parsePrivilegeMarker,
  privilegeMarkerId,
  privilegeNeedFromFailure,
  privilegeResultToToolResult,
  toInteractiveSudoCommand,
  waitForPrivilege,
  wrapPrivilegeCommand,
  buildPrivilegedWriteCommand,
  commandNeedsHistExpandGuard,
  detectPtyCommandFailure,
  toPtySubmitInput,
  toPtyLines,
  stagedCopyCommand,
  stagedScriptCommand,
  PTY_RESET_SEQ,
  PRIVILEGE_MARKER_PREFIX,
  PRIVILEGE_RUN_TIMEOUT_MS,
  PRIVILEGE_TOTAL_TIMEOUT_MS,
  PRIVILEGE_USER_TIMEOUT_MS,
} from './privilege';
export type { PrivilegeNeed } from './privilege';
export {
  applySafetyPolicyState,
  resetSafetyPolicyState,
  parseSafetyPolicyJson,
  validateUserRule,
  validateSafetyPolicyState,
  normalizeUserRules,
  getSafetyPolicySnapshot,
  EMPTY_SAFETY_POLICY,
} from './policy';
export type { SafetyPolicyState } from './policy';

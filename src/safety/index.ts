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
  setExtraPolicyRules,
  clearExtraPolicyRules,
  listActiveDenyRules,
} from './gate';

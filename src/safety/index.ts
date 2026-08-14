export type { PolicyDecision, PolicyRule, PolicyWhen, RiskLevel } from './types';
export {
  normalizeCommand,
  splitCommandSegments,
  commandMatchTexts,
  pathMatchesPrefixes,
} from './matcher';
export { BUILTIN_DENY_RULES, getBuiltinDenyRules } from './builtin-rules';
export {
  evaluatePolicy,
  formatDenyError,
  setExtraPolicyRules,
  clearExtraPolicyRules,
  listActiveDenyRules,
} from './gate';

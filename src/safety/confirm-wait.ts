import { ConfirmAction, ConfirmRequest } from '../types';

export const CONFIRM_TIMEOUT_MS = 120_000;

export function waitForConfirm(
  handler: (req: ConfirmRequest) => Promise<ConfirmAction>,
  req: ConfirmRequest,
  timeoutMs = CONFIRM_TIMEOUT_MS,
): Promise<ConfirmAction> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (action: ConfirmAction) => {
      if (settled) return;
      settled = true;
      resolve(action);
    };
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    handler(req)
      .then((action) => {
        clearTimeout(timer);
        finish(action === 'approve' ? 'approve' : action === 'timeout' ? 'timeout' : 'deny');
      })
      .catch(() => {
        clearTimeout(timer);
        finish('deny');
      });
  });
}

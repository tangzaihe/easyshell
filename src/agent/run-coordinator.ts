/**
 * Agent 单运行生命周期：runId、abort、确认卡 / 提权等待。
 * 无 Electron 依赖，供 IPC 层使用并可用纯单测覆盖竞态。
 */
import { ConfirmAction, PrivilegeAction } from '../types';

export interface AbortableEngine {
  abort(): void;
  getAbortSignal?: () => AbortSignal | undefined;
}

export interface AbortSnapshot {
  abortedRunId: number;
  sessionId: string | null;
  pending: Promise<void> | null;
}

export class AgentRunCoordinator {
  private liveRunId = 0;
  private activeSessionId: string | null = null;
  private currentEngine: AbortableEngine | null = null;
  private currentRunPromise: Promise<void> | null = null;
  private readonly pendingConfirms = new Map<string, (action: ConfirmAction) => void>();
  private readonly pendingPrivileges = new Map<string, (action: PrivilegeAction) => void>();
  private readonly privilegeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly abortHooks: Array<() => void> = [];

  onAbort(hook: () => void): void {
    this.abortHooks.push(hook);
  }

  get engine(): AbortableEngine | null {
    return this.currentEngine;
  }

  get sessionId(): string | null {
    return this.activeSessionId;
  }

  get runId(): number {
    return this.liveRunId;
  }

  get runPromise(): Promise<void> | null {
    return this.currentRunPromise;
  }

  isLive(runId: number): boolean {
    return runId === this.liveRunId;
  }

  /**
   * 开始新一轮。若上一轮未结束，先 abort 并等待其 finally 清理。
   * 即使没有在跑的 Promise，也会清掉残留确认/提权，避免串到下一轮。
   */
  async beginRun(sessionId: string): Promise<{ runId: number; sessionId: string }> {
    if (this.currentRunPromise) {
      this.abortCurrent();
      await this.currentRunPromise.catch(() => undefined);
    } else {
      this.denyAllConfirms();
      this.denyAllPrivileges();
    }
    this.liveRunId += 1;
    this.activeSessionId = sessionId;
    this.currentEngine = null;
    return { runId: this.liveRunId, sessionId };
  }

  attachEngine(engine: AbortableEngine): void {
    this.currentEngine = engine;
  }

  /**
   * 跟踪引擎 Promise：结束时清理确认/提权；若仍是当前引擎则摘掉引用。
   */
  track(engine: AbortableEngine, promise: Promise<void>): Promise<void> {
    this.currentEngine = engine;
    const tracked = promise.finally(() => {
      this.denyAllConfirms();
      this.denyAllPrivileges();
      if (this.currentEngine === engine) this.currentEngine = null;
    });
    this.currentRunPromise = tracked;
    void tracked.finally(() => {
      if (this.currentRunPromise === tracked) this.currentRunPromise = null;
    });
    return tracked;
  }

  abortCurrent(): AbortSnapshot {
    const abortedRunId = this.liveRunId;
    const sessionId = this.activeSessionId;
    const pending = this.currentRunPromise;
    this.liveRunId += 1;
    this.currentEngine?.abort();
    this.denyAllConfirms();
    this.denyAllPrivileges();
    for (const hook of this.abortHooks) {
      try {
        hook();
      } catch {
        /* 钩子失败不影响 abort */
      }
    }
    this.currentEngine = null;
    return { abortedRunId, sessionId, pending };
  }

  waitConfirm(requestId: string, runId: number): Promise<ConfirmAction> {
    if (!this.isLive(runId)) return Promise.resolve('deny');
    return new Promise((resolve) => {
      this.pendingConfirms.set(requestId, resolve);
    });
  }

  waitPrivilege(requestId: string, timeoutMs: number): Promise<PrivilegeAction> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pendingPrivileges.has(requestId)) return;
        this.pendingPrivileges.delete(requestId);
        this.privilegeTimers.delete(requestId);
        resolve('timeout');
      }, timeoutMs);
      this.privilegeTimers.set(requestId, timer);
      this.pendingPrivileges.set(requestId, (next) => {
        clearTimeout(timer);
        this.privilegeTimers.delete(requestId);
        resolve(next);
      });
    });
  }

  settleConfirm(requestId: string, action: ConfirmAction): boolean {
    const resolve = this.pendingConfirms.get(requestId);
    if (!resolve) return false;
    this.pendingConfirms.delete(requestId);
    resolve(action);
    return true;
  }

  settlePrivilege(requestId: string, action: PrivilegeAction): boolean {
    const resolve = this.pendingPrivileges.get(requestId);
    if (!resolve) return false;
    this.pendingPrivileges.delete(requestId);
    const timer = this.privilegeTimers.get(requestId);
    if (timer) {
      clearTimeout(timer);
      this.privilegeTimers.delete(requestId);
    }
    resolve(action);
    return true;
  }

  pendingConfirmCount(): number {
    return this.pendingConfirms.size;
  }

  pendingPrivilegeCount(): number {
    return this.pendingPrivileges.size;
  }

  private denyAllConfirms(): void {
    for (const [id, resolve] of this.pendingConfirms) {
      resolve('deny');
      this.pendingConfirms.delete(id);
    }
  }

  private denyAllPrivileges(): void {
    for (const [id, resolve] of this.pendingPrivileges) {
      const timer = this.privilegeTimers.get(id);
      if (timer) clearTimeout(timer);
      this.privilegeTimers.delete(id);
      resolve('deny');
      this.pendingPrivileges.delete(id);
    }
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentRunCoordinator } from '../../src/agent/run-coordinator';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('AgentRunCoordinator', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('abort 使旧 runId 失效，确认卡被 deny', async () => {
    const c = new AgentRunCoordinator();
    const { runId } = await c.beginRun('sess-1');
    expect(c.isLive(runId)).toBe(true);

    const confirm = c.waitConfirm('req-1', runId);
    expect(c.pendingConfirmCount()).toBe(1);

    const snap = c.abortCurrent();
    expect(snap.abortedRunId).toBe(runId);
    expect(c.isLive(runId)).toBe(false);
    await expect(confirm).resolves.toBe('deny');
    expect(c.pendingConfirmCount()).toBe(0);
    expect(c.settleConfirm('req-1', 'approve')).toBe(false);
  });

  it('新 run 开始后旧确认不会批准新任务', async () => {
    const c = new AgentRunCoordinator();
    const first = await c.beginRun('sess-1');
    const stale = c.waitConfirm('old', first.runId);

    const second = await c.beginRun('sess-2');
    await expect(stale).resolves.toBe('deny');
    expect(c.isLive(first.runId)).toBe(false);
    expect(c.isLive(second.runId)).toBe(true);

    const fresh = c.waitConfirm('new', second.runId);
    expect(c.settleConfirm('new', 'approve')).toBe(true);
    await expect(fresh).resolves.toBe('approve');
  });

  it('非 live runId 的 waitConfirm 立即 deny', async () => {
    const c = new AgentRunCoordinator();
    await c.beginRun('sess');
    await expect(c.waitConfirm('x', 0)).resolves.toBe('deny');
    expect(c.pendingConfirmCount()).toBe(0);
  });

  it('track 结束后清理残留确认，并摘掉当前引擎', async () => {
    const c = new AgentRunCoordinator();
    await c.beginRun('sess');
    const engine = { abort: vi.fn() };
    const d = deferred<void>();
    const tracked = c.track(engine, d.promise);
    expect(c.engine).toBe(engine);

    const pending = c.waitConfirm('leftover', c.runId);
    d.resolve();
    await tracked;
    await expect(pending).resolves.toBe('deny');
    expect(c.engine).toBeNull();
    expect(c.runPromise).toBeNull();
  });

  it('abort 调用引擎 abort 与 onAbort 钩子', async () => {
    const c = new AgentRunCoordinator();
    await c.beginRun('sess');
    const engine = { abort: vi.fn() };
    c.attachEngine(engine);
    const hook = vi.fn();
    c.onAbort(hook);

    c.abortCurrent();
    expect(engine.abort).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(c.engine).toBeNull();
  });

  it('提权等待超时为 timeout，settle 会取消定时器', async () => {
    vi.useFakeTimers();
    const c = new AgentRunCoordinator();
    const p = c.waitPrivilege('priv-1', 1_000);
    expect(c.pendingPrivilegeCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toBe('timeout');
    expect(c.pendingPrivilegeCount()).toBe(0);

    const p2 = c.waitPrivilege('priv-2', 5_000);
    expect(c.settlePrivilege('priv-2', 'run_in_terminal')).toBe(true);
    await expect(p2).resolves.toBe('run_in_terminal');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(c.pendingPrivilegeCount()).toBe(0);
  });

  it('beginRun 会等待上一轮 promise 结束后再分配新 runId', async () => {
    const c = new AgentRunCoordinator();
    const first = await c.beginRun('a');
    const d = deferred<void>();
    c.track({ abort: vi.fn() }, d.promise);

    let begun = false;
    const next = c.beginRun('b').then((s) => {
      begun = true;
      return s;
    });
    await Promise.resolve();
    expect(begun).toBe(false);

    d.resolve();
    const second = await next;
    expect(second.runId).not.toBe(first.runId);
    expect(c.isLive(first.runId)).toBe(false);
    expect(c.isLive(second.runId)).toBe(true);
  });
});

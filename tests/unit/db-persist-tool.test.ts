import { afterEach, describe, expect, it } from 'vitest';
import { createTempDb, seedServer } from '../helpers/temp-db';

describe('DatabaseManager persistToolStep', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  it('同一事务写入 tool 消息、调用日志和 ops', () => {
    const f = createTempDb();
    fixtures.push(f.dispose);
    const { db } = f;
    const server = seedServer(db);
    const session = db.createSession(server.id, 'test');

    db.persistToolStep({
      sessionId: session.id,
      serverId: server.id,
      toolName: 'ssh_exec',
      argsJson: '{"command":"uptime","purpose":"查看负载"}',
      purpose: '查看负载',
      envelope: '{"tool":"ssh_exec"}',
      toolCallId: 'call-1',
      resultOutput: 'ok',
      success: true,
      durationMs: 12,
      opsLogContent: 'ssh_exec | ok | uptime',
    });

    const messages = db.listMessages(session.id);
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('tool');
    expect(messages[0].toolCallId).toBe('call-1');
    expect(db.countToolCallLogs(session.id)).toBe(1);
    expect(db.getKnowledgeSummary(server.id)).toContain('ssh_exec | ok | uptime');
  });

  it('热路径批量写入 200 条可在 5s 内完成', () => {
    const f = createTempDb();
    fixtures.push(f.dispose);
    const { db } = f;
    const server = seedServer(db);
    const session = db.createSession(server.id, 'hot');
    const started = Date.now();
    for (let i = 0; i < 200; i++) {
      db.persistToolStep({
        sessionId: session.id,
        serverId: server.id,
        toolName: 'ssh_exec',
        argsJson: '{}',
        envelope: `step-${i}`,
        success: true,
        opsLogContent: null,
      });
    }
    expect(Date.now() - started).toBeLessThan(5000);
    expect(db.listMessages(session.id)).toHaveLength(200);
    expect(db.countToolCallLogs(session.id)).toBe(200);
  });
});

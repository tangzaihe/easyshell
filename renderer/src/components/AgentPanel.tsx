/**
 * 右栏:AI 对话面板(消息流 + 工具调用卡片 + 流式输出)
 */
import { useEffect, useRef, useState } from 'react';
import { App as AntApp, Button, Empty, Spin, Tooltip } from 'antd';
import {
  DeleteOutlined,
  DownOutlined,
  HistoryOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import AssistantContent from './AssistantContent';
import { useAgentStore, useLLMStore, useServerStore, useUIStore } from '../stores';

export default function AgentPanel() {
  const { message } = AntApp.useApp();
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const llmActive = useLLMStore((s) => s.active);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const sessions = useAgentStore((s) => s.sessions);
  const currentSessionId = useAgentStore((s) => s.currentSessionId);
  const messages = useAgentStore((s) => s.messages);
  const streaming = useAgentStore((s) => s.streaming);
  const thinking = useAgentStore((s) => s.thinking);
  const replyText = useAgentStore((s) => s.replyText);
  const toolCalls = useAgentStore((s) => s.toolCalls);
  const pendingConfirm = useAgentStore((s) => s.pendingConfirm);
  const fetchSessions = useAgentStore((s) => s.fetchSessions);
  const selectSession = useAgentStore((s) => s.selectSession);
  const newSession = useAgentStore((s) => s.newSession);
  const send = useAgentStore((s) => s.send);
  const abort = useAgentStore((s) => s.abort);
  const removeSession = useAgentStore((s) => s.removeSession);

  const [input, setInput] = useState('');
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());
  const bodyRef = useRef<HTMLDivElement>(null);

  const serverSessions = server
    ? sessions.filter((s) => s.serverId === server.id)
    : [];

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions, server?.id]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, replyText, toolCalls, thinking, pendingConfirm]);

  const handleToggleSessions = () => {
    setSessionsOpen((open) => {
      if (!open) void fetchSessions();
      return !open;
    });
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    try {
      await send(server?.id ?? null, text);
    } catch (err) {
      message.error(`发送失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const toggleTool = (key: string) => {
    setExpandedTools((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <>
      <div className="panel-header">
        <span>
          <RobotOutlined /> AI 助手
        </span>
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <Button
            type="text"
            size="small"
            icon={<HistoryOutlined />}
            onClick={handleToggleSessions}
            className={sessionsOpen ? 'session-history-btn active' : 'session-history-btn'}
          >
            历史会话
          </Button>
          <Button type="text" size="small" icon={<PlusOutlined />} onClick={newSession} title="新建会话" />
        </span>
      </div>

      {sessionsOpen && (
        <div className="session-list">
          {!server ? (
            <div className="session-list-empty">请先选择一台服务器</div>
          ) : serverSessions.length === 0 ? (
            <div className="session-list-empty">暂无历史会话</div>
          ) : (
            serverSessions.map((session) => (
              <div
                key={session.id}
                className={`session-item${session.id === currentSessionId ? ' active' : ''}`}
                onClick={() => {
                  void selectSession(session.id);
                  setSessionsOpen(false);
                }}
              >
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {session.title}
                </span>
                <span className="session-item-time">
                  {formatSessionTime(session.updatedAt)}
                </span>
                <DeleteOutlined
                  style={{ fontSize: 11 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeSession(session.id);
                  }}
                />
              </div>
            ))
          )}
        </div>
      )}

      <div className="panel-body">
        <div className="chat-body" ref={bodyRef}>
          {messages.length === 0 && !streaming ? (
            <Empty
              description={
                !server
                  ? '请先选择一台服务器'
                  : !llmActive
                    ? '先配置模型，再开始运维对话'
                    : `与 ${server.name} 对话,让 AI 帮你运维`
              }
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ marginTop: 40 }}
            >
              {!llmActive ? (
                <Button size="small" onClick={() => setSettingsOpen(true, 'models')}>
                  配置模型
                </Button>
              ) : null}
            </Empty>
          ) : null}

          {messages.map((msg, idx) => {
            if (msg.role === 'system') return null;
            if (msg.role === 'user') {
              return (
                <div key={msg.id || idx} className="chat-msg user">
                  <div className="chat-bubble">{msg.content}</div>
                </div>
              );
            }
            if (msg.role === 'assistant') {
              return <AssistantContent key={msg.id || idx} content={msg.content || '(空)'} />;
            }
            return null;
          })}

          {/* 高危确认 */}
          {pendingConfirm && (
            <div className="chat-msg assistant">
              <div className="confirm-card">
                <div className="confirm-card-title">需要确认后才能执行</div>
                <div className="confirm-card-reason">{pendingConfirm.reason}</div>
                <div className="confirm-card-meta">
                  {pendingConfirm.ruleId} · {pendingConfirm.tool}
                </div>
                <pre className="cmd-confirm-code">
                  {JSON.stringify(pendingConfirm.args, null, 2)}
                </pre>
                <div className="confirm-card-actions">
                  <Button
                    danger
                    onClick={() =>
                      void window.api.agent.confirm({
                        requestId: pendingConfirm.requestId,
                        action: 'deny',
                      })
                    }
                  >
                    拒绝
                  </Button>
                  <Button
                    type="primary"
                    onClick={() =>
                      void window.api.agent.confirm({
                        requestId: pendingConfirm.requestId,
                        action: 'approve',
                      })
                    }
                  >
                    批准执行
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* 实时流式区域 */}
          {thinking && <div className="thinking-line">AI 思考中…</div>}
          {toolCalls.map((tc, i) => {
            const key = `live-${i}`;
            const expanded = expandedTools.has(key);
            const success = tc.result?.success;
            return (
              <div key={key} className="chat-msg assistant">
                <div className="tool-card">
                  <div className="tool-card-header" onClick={() => toggleTool(key)}>
                    <Tooltip title="工具调用">
                      <RobotOutlined style={{ color: 'var(--accent)' }} />
                    </Tooltip>
                    <span style={{ fontWeight: 600 }}>{tc.tool}</span>
                    <span style={{ color: 'var(--text-dim)', flex: 1 }}>
                      {tc.result
                        ? success
                          ? `✔ ${tc.durationMs}ms`
                          : '✘ 失败'
                        : pendingConfirm
                          ? '待确认…'
                          : '执行中…'}
                    </span>
                    <DownOutlined style={{ fontSize: 10 }} />
                  </div>
                  {expanded && (
                    <div className="tool-card-body">
                      <div style={{ color: 'var(--text-dim)', marginBottom: 4 }}>
                        {JSON.stringify(tc.args, null, 2)}
                      </div>
                      {tc.result && (
                        <div style={{ color: success ? '#4ec9b0' : '#f14c4c' }}>
                          {tc.result.output ?? tc.result.error ?? '(无输出)'}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {replyText && <AssistantContent content={replyText} />}
          {streaming && !thinking && toolCalls.length === 0 && !replyText && (
            <div className="thinking-line">
              <Spin size="small" /> 等待响应…
            </div>
          )}
        </div>

        <div className="chat-input-area">
          <textarea
            value={input}
            rows={2}
            placeholder="描述运维需求,如:查看 nginx 服务状态并检查磁盘空间"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
          {streaming ? (
            <Button icon={<StopOutlined />} onClick={() => void abort()} danger>
              停止
            </Button>
          ) : (
            <Button type="primary" icon={<SendOutlined />} onClick={handleSend}>
              发送
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

function formatSessionTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

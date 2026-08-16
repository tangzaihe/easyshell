/**
 * 右栏:AI 对话面板(消息流 + 工具调用卡片 + 流式输出)
 */
import { useEffect, useRef, useState } from 'react';
import { App as AntApp, Alert, Button, Dropdown, Empty, Spin } from 'antd';
import type { MenuProps } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownOutlined,
  HistoryOutlined,
  PaperClipOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
  SettingOutlined,
  StopOutlined,
} from '@ant-design/icons';
import AssistantContent from './AssistantContent';
import ToolStepCard from './ToolStepCard';
import { useAgentStore, useEditorStore, useLLMStore, useServerStore, useUIStore } from '../stores';
import {
  groupMessagesForChat,
  liveToolCallsToSteps,
} from '@easyshell/core/chat/tool-timeline';
import { composeUserInput, parseAttachmentsFromContent } from '@easyshell/core/transfer/attachments';
import { formatBytes } from '@easyshell/core/transfer/format';
import { TransferAttachment } from '../types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function prepareAgentTerminal(serverId: number | null | undefined): Promise<boolean> {
  if (serverId == null) return false;
  useServerStore.getState().selectServer(serverId);
  useEditorStore.getState().setActiveKey(null);
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const conn = useServerStore.getState().connections[serverId];
    if (conn?.status === 'connected') return true;
    await sleep(150);
  }
  return useServerStore.getState().connections[serverId]?.status === 'connected';
}

export default function AgentPanel() {
  const { message } = AntApp.useApp();
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const llmActive = useLLMStore((s) => s.active);
  const llmConfigs = useLLMStore((s) => s.configs);
  const activateLlm = useLLMStore((s) => s.activate);
  const toolsProbe = useLLMStore((s) => s.toolsProbe);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const setAddServerOpen = useUIStore((s) => s.setAddServerOpen);
  const sessions = useAgentStore((s) => s.sessions);
  const currentSessionId = useAgentStore((s) => s.currentSessionId);
  const messages = useAgentStore((s) => s.messages);
  const streaming = useAgentStore((s) => s.streaming);
  const thinking = useAgentStore((s) => s.thinking);
  const replyText = useAgentStore((s) => s.replyText);
  const toolCalls = useAgentStore((s) => s.toolCalls);
  const pendingConfirm = useAgentStore((s) => s.pendingConfirm);
  const lastError = useAgentStore((s) => s.lastError);
  const fetchSessions = useAgentStore((s) => s.fetchSessions);
  const selectSession = useAgentStore((s) => s.selectSession);
  const newSession = useAgentStore((s) => s.newSession);
  const send = useAgentStore((s) => s.send);
  const abort = useAgentStore((s) => s.abort);
  const removeSession = useAgentStore((s) => s.removeSession);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<TransferAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());
  const [privilegeBusy, setPrivilegeBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPrivilegeBusy(false);
  }, [pendingConfirm?.requestId]);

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
    if ((!text && attachments.length === 0) || useAgentStore.getState().streaming) return;
    if (!text && attachments.length > 0) {
      message.warning('请写明要把文件传到远程哪个目录');
      return;
    }
    const display = composeUserInput(text, attachments);
    const ids = attachments.map((a) => a.id);
    const pending = attachments;
    setInput('');
    setAttachments([]);
    try {
      await send(server?.id ?? null, text, ids, display);
    } catch (err) {
      setAttachments(pending);
      message.error(`发送失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const mergeAttachments = (incoming: TransferAttachment[], errors: string[]) => {
    if (errors.length) message.warning(errors[0]);
    if (!incoming.length) return;
    setAttachments((prev) => {
      const seen = new Set(prev.map((a) => a.id));
      const next = [...prev];
      for (const att of incoming) {
        if (seen.has(att.id)) continue;
        if (next.length >= 10) {
          message.warning('最多附加 10 个文件');
          break;
        }
        next.push(att);
        seen.add(att.id);
      }
      return next;
    });
  };

  const handlePickFiles = async () => {
    if (!server) {
      message.warning('请先选择一台服务器');
      return;
    }
    try {
      const { attachments: next, errors } = await window.api.agent.pickFiles();
      mergeAttachments(next, errors);
    } catch (err) {
      message.error(`选择文件失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDropFiles = async (files: FileList | File[]) => {
    const paths = [...files]
      .map((f) => (f as File & { path?: string }).path)
      .filter((p): p is string => Boolean(p));
    if (!paths.length) {
      message.warning('无法读取拖放文件路径');
      return;
    }
    try {
      const { attachments: next, errors } = await window.api.agent.stagePaths(paths);
      mergeAttachments(next, errors);
    } catch (err) {
      message.error(`附加失败: ${err instanceof Error ? err.message : String(err)}`);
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

  const openModelSettings = () => setSettingsOpen(true, 'models');

  const handleSwitchModel: MenuProps['onClick'] = ({ key }) => {
    if (key === '__manage') {
      openModelSettings();
      return;
    }
    const id = Number(key);
    if (!Number.isFinite(id) || id === llmActive?.id) return;
    void (async () => {
      try {
        await activateLlm(id);
        const next = useLLMStore.getState().configs.find((c) => c.id === id);
        const name = next ? `${next.name} · ${next.model}` : '新模型';
        message.success(streaming ? `已切换，下一句开始使用 ${name}` : `已切换到 ${name}`);
      } catch (err) {
        message.error(`切换失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  };

  const modelMenu: MenuProps = {
    selectable: true,
    selectedKeys: llmActive ? [String(llmActive.id)] : [],
    onClick: handleSwitchModel,
    items: [
      ...llmConfigs.map((cfg) => ({
        key: String(cfg.id),
        icon: cfg.isActive ? <CheckOutlined /> : <span className="agent-model-check-placeholder" />,
        label: `${cfg.name} · ${cfg.model}`,
      })),
      { type: 'divider' as const },
      { key: '__manage', icon: <SettingOutlined />, label: '管理模型…' },
    ],
  };

  const modelTitle = (
    <button
      type="button"
      className={`agent-model-title${llmActive ? '' : ' needs-setup'}`}
      title={llmConfigs.length ? '切换模型' : '去配置模型'}
      onClick={llmConfigs.length ? undefined : openModelSettings}
    >
      <RobotOutlined />
      <span className="agent-model-name">
        {llmActive ? `${llmActive.name} · ${llmActive.model}` : '未配置 LLM'}
      </span>
      {llmConfigs.length > 0 ? <DownOutlined className="agent-model-caret" /> : null}
    </button>
  );

  return (
    <>
      <div className="panel-header">
        {llmConfigs.length > 0 ? (
          <Dropdown trigger={['click']} menu={modelMenu}>
            {modelTitle}
          </Dropdown>
        ) : (
          modelTitle
        )}
        <span style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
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
          {lastError ? (
            <Alert
              type="error"
              showIcon
              closable
              className="agent-error-banner"
              message={lastError}
              onClose={() => useAgentStore.setState({ lastError: null })}
            />
          ) : null}
          {messages.length === 0 && !streaming ? (
            <Empty
              description={
                !server
                  ? '请先添加或点选一台服务器'
                  : !llmActive
                    ? '先添加并激活一个支持工具调用的模型'
                    : toolsProbe && !toolsProbe.ok
                      ? toolsProbe.message
                      : toolsProbe && !toolsProbe.supportsTools
                      ? '当前模型可能不能代执行，只能聊天'
                      : !toolsProbe
                        ? '建议先测试工具调用，确认模型能代操作'
                        : `与 ${server.name} 对话，让 AI 帮你运维`
              }
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ marginTop: 40 }}
            >
              <div className="center-empty-actions">
                {!server && (
                  <Button size="small" type="primary" onClick={() => setAddServerOpen(true)}>
                    添加服务器
                  </Button>
                )}
                {!llmActive && (
                  <Button size="small" onClick={() => setSettingsOpen(true, 'models')}>
                    配置模型
                  </Button>
                )}
                {llmActive && !toolsProbe && (
                  <Button size="small" onClick={() => setSettingsOpen(true, 'models')}>
                    测试工具调用
                  </Button>
                )}
                {llmActive && toolsProbe && !toolsProbe.supportsTools && (
                  <Button size="small" onClick={() => setSettingsOpen(true, 'models')}>
                    更换模型
                  </Button>
                )}
              </div>
            </Empty>
          ) : null}

          {groupMessagesForChat(messages).map((block, idx) => {
            if (block.type === 'user') {
              const parsed = parseAttachmentsFromContent(block.message.content || '');
              return (
                <div key={block.message.id || `user-${idx}`} className="chat-msg user">
                  {parsed.text ? <div className="chat-bubble">{parsed.text}</div> : null}
                  {parsed.attachments.length > 0 ? (
                    <div className="chat-attach-chips">
                      {parsed.attachments.map((a) => (
                        <span key={a.id} className="attach-chip readonly">
                          <PaperClipOutlined />
                          {a.name}
                          <span className="attach-chip-size">{formatBytes(a.size)}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }
            if (block.type === 'assistant') {
              return (
                <AssistantContent
                  key={block.message.id || `asst-${idx}`}
                  content={block.message.content || '(空)'}
                />
              );
            }
            return (
              <div key={`tools-${idx}`} className="tool-step-list">
                {block.steps.map((step) => {
                  const key = `hist-${step.id}`;
                  return (
                    <div key={key} className="chat-msg assistant">
                      <ToolStepCard
                        step={step}
                        expanded={expandedTools.has(key)}
                        onToggle={() => toggleTool(key)}
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}

          {pendingConfirm && pendingConfirm.kind === 'privilege' && (
            <div className="chat-msg assistant">
              <div className="confirm-card privilege">
                <div className="confirm-card-title">需要在终端输入 sudo 密码</div>
                <div className="confirm-card-reason">{pendingConfirm.reason}</div>
                <div className="confirm-card-meta">
                  密码只在中间终端输入，不会回传到 Agent
                </div>
                <pre className="cmd-confirm-code">{pendingConfirm.command}</pre>
                <div className="confirm-card-hint">
                  请确认中间终端已停在 shell 提示符（不要停在 vim / less）。点击执行后切到中间
                  Tab 输入密码。
                </div>
                <div className="confirm-card-actions">
                  <Button
                    onClick={() =>
                      void window.api.agent.confirm({
                        requestId: pendingConfirm.requestId,
                        action: 'skip',
                      })
                    }
                  >
                    跳过
                  </Button>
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
                    loading={privilegeBusy}
                    disabled={privilegeBusy}
                    onClick={() => {
                      void (async () => {
                        setPrivilegeBusy(true);
                        const ready = await prepareAgentTerminal(
                          pendingConfirm.serverId ?? server?.id,
                        );
                        if (!ready) {
                          setPrivilegeBusy(false);
                          message.warning('请先在中间终端连上该服务器，再点击「在终端执行」');
                          return;
                        }
                        await window.api.agent.confirm({
                          requestId: pendingConfirm.requestId,
                          action: 'run_in_terminal',
                        });
                      })();
                    }}
                  >
                    在终端执行
                  </Button>
                </div>
              </div>
            </div>
          )}

          {pendingConfirm && pendingConfirm.kind !== 'privilege' && (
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
          {liveToolCallsToSteps(toolCalls).map((step) => {
            const key = step.id;
            return (
              <div key={key} className="chat-msg assistant">
                <ToolStepCard
                  step={step}
                  expanded={expandedTools.has(key)}
                  onToggle={() => toggleTool(key)}
                  waitingConfirm={!!pendingConfirm}
                />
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

        <div
          className={`chat-input-area${dragOver ? ' drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (useAgentStore.getState().streaming) return;
            void handleDropFiles(e.dataTransfer.files);
          }}
        >
          {attachments.length > 0 ? (
            <div className="chat-attach-chips input">
              {attachments.map((a) => (
                <span key={a.id} className="attach-chip">
                  <PaperClipOutlined />
                  {a.name}
                  <span className="attach-chip-size">{formatBytes(a.size)}</span>
                  <button
                    type="button"
                    className="attach-chip-remove"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                    title="移除"
                  >
                    <CloseOutlined />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="chat-input-row">
            <Button
              type="text"
              icon={<PaperClipOutlined />}
              disabled={streaming || !server}
              onClick={() => void handlePickFiles()}
              title="附加文件"
            />
            <textarea
              value={input}
              rows={2}
              placeholder={
                attachments.length
                  ? '说明传到远程哪个目录，例如：传到 /opt/app/'
                  : 'Agent可能会犯错，请仔细检查每一条执行命令'
              }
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
              <Button type="primary" icon={<SendOutlined />} onClick={() => void handleSend()}>
                发送
              </Button>
            )}
          </div>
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

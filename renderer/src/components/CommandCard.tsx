/**
 * 助手回复中的命令卡:复制、插入、执行到当前 SSH 会话
 */
import { useEffect, useMemo, useState } from 'react';
import { App as AntApp, Button, Dropdown } from 'antd';
import { CopyOutlined, MoreOutlined } from '@ant-design/icons';
import { evaluatePolicyStrict } from '@easyshell/core/safety';
import { isShellFenceLang } from '@easyshell/core/chat/parse-message-blocks';
import { useEditorStore, useServerStore } from '../stores';

interface Props {
  code: string;
  lang: string;
  closed: boolean;
}

export default function CommandCard({ code, lang, closed }: Props) {
  const { message, modal } = AntApp.useApp();
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const conn = useServerStore((s) =>
    s.selectedServerId != null ? s.connections[s.selectedServerId] : undefined,
  );
  const enqueue = useEditorStore((s) => s.enqueueTerminalInject);
  const [value, setValue] = useState(code);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!dirty) setValue(code);
  }, [code, dirty]);

  const executable = closed && isShellFenceLang(lang);
  const decision = useMemo(
    () =>
      executable
        ? evaluatePolicyStrict('ssh_exec', { command: value })
        : { level: 'allow' as const },
    [executable, value],
  );

  const connected = conn?.status === 'connected' || conn?.status === 'connecting';
  const canRun =
    executable &&
    !!server &&
    connected &&
    decision.level !== 'deny' &&
    value.trim().length > 0 &&
    !busy;

  const runDisabledReason = !closed
    ? '生成中…'
    : !executable
      ? undefined
      : !server
        ? '先选择服务器'
        : !connected
          ? '先连接服务器'
          : decision.level === 'deny'
            ? `已拦截：${decision.reason || '命中安全黑名单'}`
            : !value.trim()
              ? '命令为空'
              : undefined;

  const sendToTerminal = (submit: boolean) => {
    const result = enqueue(value.replace(/\s+$/, ''), submit);
    if (!result.ok) {
      message.warning(result.reason ?? '无法发送到终端');
      return false;
    }
    setSent(true);
    setBusy(true);
    window.setTimeout(() => setBusy(false), 400);
    message.success(submit ? '已发送到终端' : '已插入终端');
    return true;
  };

  const handleExecute = () => {
    if (!canRun) return;
    if (decision.level === 'confirm') {
      modal.confirm({
        title: `确认在 ${server?.name ?? '当前服务器'} 执行？`,
        width: 480,
        okText: '确认执行',
        cancelText: '取消',
        content: (
          <div>
            <div className="cmd-confirm-reason">{decision.reason}</div>
            <pre className="cmd-confirm-code">{value.trim()}</pre>
          </div>
        ),
        onOk: () => {
          sendToTerminal(true);
        },
      });
      return;
    }
    sendToTerminal(true);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      message.success('已复制');
    } catch {
      message.error('复制失败');
    }
  };

  const riskClass =
    !executable || !closed ? '' : decision.level === 'deny' ? ' deny' : decision.level === 'confirm' ? ' confirm' : '';

  return (
    <div className={`cmd-card${riskClass}`}>
      <div className="cmd-card-header">
        <span className="cmd-card-host">
          {server ? `${server.name} · 当前 SSH 会话` : '未选择服务器'}
        </span>
        <span className="cmd-card-actions">
          <Button
            type="text"
            size="small"
            icon={<CopyOutlined />}
            disabled={!closed}
            onClick={() => void handleCopy()}
          >
            复制
          </Button>
          {executable && (
            <Dropdown
              trigger={['click']}
              menu={{
                items: [{ key: 'insert', label: '仅插入终端（不执行）' }],
                onClick: ({ key }) => {
                  if (key === 'insert') sendToTerminal(false);
                },
              }}
            >
              <Button
                type="text"
                size="small"
                icon={<MoreOutlined />}
                disabled={!closed || !server || !connected || !value.trim() || busy}
              />
            </Dropdown>
          )}
        </span>
      </div>
      <textarea
        className="cmd-card-input"
        value={value}
        spellCheck={false}
        readOnly={!closed}
        rows={Math.min(8, Math.max(2, value.split('\n').length))}
        onChange={(e) => {
          setDirty(true);
          setValue(e.target.value);
          setSent(false);
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            handleExecute();
          }
        }}
      />
      <div className="cmd-card-footer">
        <span className="cmd-card-status">
          {!closed
            ? '生成中…'
            : decision.level === 'deny'
              ? `已拦截：${decision.reason || '命中安全黑名单'}`
              : sent
                ? '已发送到终端'
                : conn?.status === 'connecting'
                  ? '正在切回终端…'
                  : null}
        </span>
        {executable ? (
          <Button
            type="primary"
            size="small"
            loading={busy}
            disabled={!canRun}
            title={canRun ? undefined : runDisabledReason}
            onClick={handleExecute}
          >
            执行
          </Button>
        ) : (
          closed && (
            <span className="cmd-card-status">{lang ? `${lang} · 仅复制` : '仅复制'}</span>
          )
        )}
      </div>
    </div>
  );
}

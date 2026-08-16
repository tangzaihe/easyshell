/**
 * 中栏:SSH 终端(xterm.js)+ 远程文件编辑 Tab
 */
import { useEffect, useRef, useState } from 'react';
import { Button, App as AntApp } from 'antd';
import { CaretRightOutlined, CloseOutlined, SaveOutlined } from '@ant-design/icons';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { toPtySubmitInput } from '@easyshell/core/safety';
import { useAgentStore, useEditorStore, useLLMStore, useServerStore, useUIStore } from '../stores';

const DARK_THEME = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  cursor: '#ffffff',
  selectionBackground: '#264f78',
};

const LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#1e1e1e',
  cursor: '#1e1e1e',
  selectionBackground: '#add6ff',
};

export default function TerminalPanel() {
  const { message } = AntApp.useApp();
  const selected = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const setConnection = useServerStore((s) => s.setConnection);
  const conn = useServerStore((s) =>
    s.selectedServerId != null ? s.connections[s.selectedServerId] : undefined,
  );
  const files = useEditorStore((s) => s.files);
  const activeKey = useEditorStore((s) => s.activeKey);
  const setActiveKey = useEditorStore((s) => s.setActiveKey);
  const closeFile = useEditorStore((s) => s.closeFile);
  const setContent = useEditorStore((s) => s.setContent);
  const setDirty = useEditorStore((s) => s.setDirty);

  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const injectQueue = useEditorStore((s) => s.injectQueue);
  const shiftTerminalInject = useEditorStore((s) => s.shiftTerminalInject);
  const pendingConfirm = useAgentStore((s) => s.pendingConfirm);
  const waitingSudo = pendingConfirm?.kind === 'privilege';
  const [retryKey, setRetryKey] = useState(0);
  const resolvedDark = useUIStore((s) => s.resolvedDark);
  const terminalFontSize = useUIStore((s) => s.terminalFontSize);

  const activeFile = files.find((f) => f.key === activeKey);

  /* ---- SSH 终端生命周期 ---- */
  useEffect(() => {
    // 仅在未打开文件编辑器时运行终端
    if (!selected || activeKey) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: useUIStore.getState().terminalFontSize,
      fontFamily: "'Cascadia Code', Consolas, 'Courier New', monospace",
      theme: resolvedDark ? DARK_THEME : LIGHT_THEME,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current!);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    let disposed = false;
    setConnection(selected.id, { status: 'connecting' });

    const offData = window.api.terminal.onData((sid, data) => {
      if (sid === selected.id && !disposed) term.write(data);
    });
    const offExit = window.api.terminal.onExit((sid, code, error) => {
      if (sid === selected.id && !disposed) {
        term.writeln(`\r\n\x1b[33m[会话已结束 code=${code}${error ? ` ${error}` : ''}]\x1b[0m`);
        setConnection(selected.id, {
          status: code === 0 ? 'idle' : 'error',
          error: error || (code === 0 ? undefined : `会话已结束 code=${code}`),
        });
      }
    });

    window.api.terminal
      .start(selected.id, term.cols, term.rows)
      .then(() => {
        if (!disposed) setConnection(selected.id, { status: 'connected' });
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (!disposed) setConnection(selected.id, { status: 'error', error: msg });
        term.writeln(`\r\n\x1b[31m[连接失败] ${msg}\x1b[0m`);
      });

    const dataDisposable = term.onData((data) => {
      window.api.terminal.input(selected.id, data);
    });

    const resize = () => {
      try {
        fit.fit();
        window.api.terminal.resize(selected.id, term.cols, term.rows);
      } catch {
        /* ignore */
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current!);

    const focusTimer = window.setTimeout(() => term.focus(), 50);

    return () => {
      disposed = true;
      window.clearTimeout(focusTimer);
      ro.disconnect();
      dataDisposable.dispose();
      offData();
      offExit();
      window.api.terminal.kill(selected.id);
      setConnection(selected.id, { status: 'idle' });
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, [selected?.id, activeKey, retryKey, setConnection]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = resolvedDark ? DARK_THEME : LIGHT_THEME;
    }
  }, [resolvedDark]);

  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    term.options.fontSize = terminalFontSize;
    try {
      fit.fit();
      if (selected) {
        window.api.terminal.resize(selected.id, term.cols, term.rows);
      }
    } catch {
      /* ignore */
    }
  }, [terminalFontSize, selected?.id]);

  useEffect(() => {
    if (!selected || activeKey) return;
    if (conn?.status !== 'connected') return;
    const next = injectQueue[0];
    if (!next || next.serverId !== selected.id) return;
    const payload = toPtySubmitInput(next.command, { submit: next.submit });
    window.api.terminal.input(selected.id, payload);
    shiftTerminalInject();
    termRef.current?.focus();
  }, [injectQueue, conn?.status, selected, activeKey, shiftTerminalInject]);

  const handleSaveFile = async () => {
    if (!activeFile) return;
    try {
      await window.api.server.writeFile(
        activeFile.serverName,
        activeFile.path,
        activeFile.content ?? '',
      );
      setDirty(activeFile.key, false);
      message.success('已保存');
    } catch (err) {
      message.error(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <>
      <div className="terminal-tabs">
        <span
          className={`term-tab${!activeKey ? ' active' : ''}`}
          onClick={() => setActiveKey(null)}
        >
          <CaretRightOutlined />
          {selected ? `SSH ${selected.name}` : '终端'}
        </span>
        {files.map((file) => (
          <span
            key={file.key}
            className={`term-tab${activeKey === file.key ? ' active' : ''}`}
            onClick={() => setActiveKey(file.key)}
          >
            <span>{file.path.split('/').pop() || file.path}</span>
            {file.dirty && <span style={{ color: '#e5c07b' }}>●</span>}
            <CloseOutlined
              style={{ fontSize: 10 }}
              onClick={(e) => {
                e.stopPropagation();
                closeFile(file.key);
              }}
            />
          </span>
        ))}
      </div>

      {activeFile ? (
        <div className="file-editor">
          <div className="editor-toolbar">
            <span
              style={{
                color: 'var(--text-dim)',
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {activeFile.serverName}:{activeFile.path}
            </span>
            <Button
              size="small"
              icon={<SaveOutlined />}
              disabled={!activeFile.dirty}
              onClick={handleSaveFile}
            >
              保存
            </Button>
          </div>
          <textarea
            value={activeFile.content ?? ''}
            spellCheck={false}
            onChange={(e) => setContent(activeFile.key, e.target.value)}
          />
        </div>
      ) : selected ? (
        <>
          {waitingSudo && (
            <div className="conn-banner privilege">
              Agent 需要 sudo。请在右侧点击「在终端执行」，然后在此输入密码（不会回传到对话）。
            </div>
          )}
          {conn?.status === 'connecting' && (
            <div className="conn-banner">正在连接 {selected.name}…</div>
          )}
          {conn?.status === 'error' && (
            <div className="conn-banner error">
              <span>连接失败：{conn.error || '未知错误'}</span>
              <Button size="small" onClick={() => setRetryKey((k) => k + 1)}>
                重试
              </Button>
            </div>
          )}
          <div className="terminal-container" ref={containerRef} />
        </>
      ) : (
        <CenterEmpty />
      )}
    </>
  );
}

function CenterEmpty() {
  const servers = useServerStore((s) => s.servers);
  const active = useLLMStore((s) => s.active);
  const setAddServerOpen = useUIStore((s) => s.setAddServerOpen);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const hasServers = servers.length > 0;
  const setupDone = hasServers && !!active;

  return (
    <div className="center-empty">
      <div className="center-empty-title">
        {setupDone ? '选择一台服务器' : '开始使用 EasyShell'}
      </div>
      {setupDone ? (
        <p className="center-empty-desc">在左侧点选服务器后，这里会打开 SSH 终端。</p>
      ) : (
        <ol className="center-empty-steps">
          <li className={hasServers ? 'done' : undefined}>
            {hasServers ? '已添加服务器' : '添加一台服务器'}
          </li>
          <li className={active ? 'done' : undefined}>
            {active ? '已配置并激活模型' : '配置并激活一个支持工具调用的模型'}
          </li>
          <li>点选服务器，在右侧发一句「帮我看一下系统负载」</li>
        </ol>
      )}
      <div className="center-empty-actions">
        {!hasServers && (
          <Button type="primary" onClick={() => setAddServerOpen(true)}>
            添加服务器
          </Button>
        )}
        {!active && (
          <Button onClick={() => setSettingsOpen(true, 'models')}>配置模型</Button>
        )}
      </div>
    </div>
  );
}

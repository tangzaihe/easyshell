/**
 * 中栏:SSH 终端(xterm.js)+ 远程文件编辑 Tab
 */
import { useEffect, useRef } from 'react';
import { Button, App as AntApp } from 'antd';
import { CaretRightOutlined, CloseOutlined, SaveOutlined } from '@ant-design/icons';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { useEditorStore, useServerStore } from '../stores';

const DARK_THEME = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  cursor: '#ffffff',
  selectionBackground: '#264f78',
};

export default function TerminalPanel() {
  const { message } = AntApp.useApp();
  const selected = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const files = useEditorStore((s) => s.files);
  const activeKey = useEditorStore((s) => s.activeKey);
  const setActiveKey = useEditorStore((s) => s.setActiveKey);
  const closeFile = useEditorStore((s) => s.closeFile);
  const setContent = useEditorStore((s) => s.setContent);
  const setDirty = useEditorStore((s) => s.setDirty);

  const containerRef = useRef<HTMLDivElement>(null);

  const activeFile = files.find((f) => f.key === activeKey);

  /* ---- SSH 终端生命周期 ---- */
  useEffect(() => {
    // 仅在未打开文件编辑器时运行终端
    if (!selected || activeKey) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "'Cascadia Code', Consolas, 'Courier New', monospace",
      theme: DARK_THEME,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current!);
    fit.fit();

    let disposed = false;
    const offData = window.api.terminal.onData((sid, data) => {
      if (sid === selected.id && !disposed) term.write(data);
    });
    const offExit = window.api.terminal.onExit((sid, code, error) => {
      if (sid === selected.id && !disposed) {
        term.writeln(`\r\n\x1b[33m[会话已结束 code=${code}${error ? ` ${error}` : ''}]\x1b[0m`);
      }
    });

    window.api.terminal
      .start(selected.id, term.cols, term.rows)
      .catch((err) => term.writeln(`\r\n\x1b[31m[连接失败] ${err.message}\x1b[0m`));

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
      term.dispose();
    };
  }, [selected?.id, activeKey]); // eslint-disable-line react-hooks/exhaustive-deps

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
      ) : (
        <div className="terminal-container" ref={containerRef} />
      )}
    </>
  );
}

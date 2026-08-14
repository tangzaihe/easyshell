/**
 * 应用主布局:三栏(服务器列表 | 终端 | Agent 对话)+ 底部状态栏 + 拖拽调整
 */
import { useEffect, useRef, useState } from 'react';
import { App as AntApp, ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import ServerPanel from './components/ServerPanel';
import TerminalPanel from './components/TerminalPanel';
import AgentPanel from './components/AgentPanel';
import StatusBar from './components/StatusBar';
import SettingsModal from './components/SettingsModal';
import { useLLMStore, useServerStore } from './stores';

const IS_MAC = typeof navigator !== 'undefined' && navigator.userAgent.includes('Macintosh');

export default function App() {
  const fetchServers = useServerStore((s) => s.fetchServers);
  const fetchConfigs = useLLMStore((s) => s.fetchConfigs);

  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(380);
  const dragRef = useRef<{
    side: 'left' | 'right';
    startX: number;
    startLeft: number;
    startRight: number;
  } | null>(null);

  useEffect(() => {
    fetchServers();
    fetchConfigs();
  }, [fetchServers, fetchConfigs]);

  useEffect(() => {
    const onMove = (ev: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startX;
      if (drag.side === 'left') {
        const w = Math.max(180, Math.min(500, drag.startLeft + dx));
        setLeftWidth(w);
      } else {
        const w = Math.max(320, Math.min(760, drag.startRight - dx));
        setRightWidth(w);
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const startDrag = (side: 'left' | 'right') => (e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = { side, startX: e.clientX, startLeft: leftWidth, startRight: rightWidth };
  };

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: antdTheme.darkAlgorithm,
        token: { colorPrimary: '#2f81f7', borderRadius: 6, colorBgLayout: '#1e1e1e' },
      }}
    >
      {IS_MAC && <div className="titlebar-drag" />}
      <AntApp style={{ height: '100%' }}>
        <div className="app-shell">
          <div className="app-main">
            <div className="col-left" style={{ width: leftWidth }}>
              <ServerPanel />
            </div>
            <div className="divider-v" onMouseDown={startDrag('left')} />
            <div className="col-center">
              <TerminalPanel />
            </div>
            <div className="divider-v" onMouseDown={startDrag('right')} />
            <div className="col-right" style={{ width: rightWidth }}>
              <AgentPanel />
            </div>
          </div>
          <StatusBar />
        </div>
        <SettingsModal />
      </AntApp>
    </ConfigProvider>
  );
}

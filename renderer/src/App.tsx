/**
 * 应用主布局:三栏(服务器列表 | 终端 | Agent 对话)+ 底部状态栏 + 拖拽调整
 */
import { useEffect, useRef, useState } from 'react';
import { App as AntApp, Button, ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { applySafetyPolicyState } from '@easyshell/core/safety';
import ServerPanel from './components/ServerPanel';
import TerminalPanel from './components/TerminalPanel';
import AgentPanel from './components/AgentPanel';
import StatusBar from './components/StatusBar';
import SettingsModal from './components/SettingsModal';
import { useLLMStore, useServerStore, useUIStore } from './stores';

const IS_MAC = typeof navigator !== 'undefined' && navigator.userAgent.includes('Macintosh');

function UpdateNotifier() {
  const { notification } = AntApp.useApp();
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);

  useEffect(() => {
    const off = window.api?.app?.onUpdate((status) => {
      if (status.state === 'downloaded') {
        notification.info({
          message: '更新已下载',
          description: status.message,
          btn: (
            <Button size="small" type="primary" onClick={() => setSettingsOpen(true, 'help')}>
              去安装
            </Button>
          ),
        });
      } else if (status.state === 'available') {
        notification.info({
          message: '发现新版本',
          description: status.message,
        });
      }
    });
    return () => off?.();
  }, [notification, setSettingsOpen]);

  return null;
}

export default function App() {
  const fetchServers = useServerStore((s) => s.fetchServers);
  const fetchConfigs = useLLMStore((s) => s.fetchConfigs);
  const hydrateAppearance = useUIStore((s) => s.hydrateAppearance);
  const resolvedDark = useUIStore((s) => s.resolvedDark);
  const fontSize = useUIStore((s) => s.fontSize);
  const terminalFontSize = useUIStore((s) => s.terminalFontSize);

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
    void hydrateAppearance();
    const loadSafety = async () => {
      if (!window.api?.safety) return;
      const snap = await window.api.safety.get();
      applySafetyPolicyState({
        userRules: snap.userRules,
        disabledConfirmIds: snap.disabledConfirmIds,
      });
    };
    void loadSafety();
    const offSafety = window.api?.safety?.onChanged((snap) => {
      applySafetyPolicyState({
        userRules: snap.userRules,
        disabledConfirmIds: snap.disabledConfirmIds,
      });
    });
    const offTheme = window.api?.settings?.onNativeTheme((dark) => {
      if (useUIStore.getState().themePreference === 'system') {
        useUIStore.setState({ resolvedDark: dark });
      }
    });
    return () => {
      offSafety?.();
      offTheme?.();
    };
  }, [fetchServers, fetchConfigs, hydrateAppearance]);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedDark ? 'dark' : 'light';
  }, [resolvedDark]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--app-font-size', `${fontSize}px`);
    root.style.setProperty('--term-font-size', `${terminalFontSize}px`);
  }, [fontSize, terminalFontSize]);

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
        algorithm: resolvedDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: '#2f81f7',
          borderRadius: 6,
          fontSize,
          colorBgLayout: resolvedDark ? '#1e1e1e' : '#ffffff',
        },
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
        <UpdateNotifier />
      </AntApp>
    </ConfigProvider>
  );
}

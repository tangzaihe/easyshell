/**
 * 底部状态栏:服务器状态 | LLM 模型 | 时间
 */
import { useEffect, useState } from 'react';
import { ApiOutlined, RobotOutlined } from '@ant-design/icons';
import { useLLMStore, useServerStore, useUIStore } from '../stores';

export default function StatusBar() {
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const active = useLLMStore((s) => s.active);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="status-bar">
      <div className="status-item">
        <ApiOutlined />
        <span>{server ? `${server.name} (${server.host}:${server.port})` : '未选择服务器'}</span>
      </div>
      <div className="status-item" onClick={() => setSettingsOpen(true)}>
        <RobotOutlined />
        <span>{active ? `${active.name} · ${active.model}` : '未配置 LLM'}</span>
      </div>
      <div className="status-item">
        <span>{now.toLocaleTimeString('zh-CN')}</span>
      </div>
    </div>
  );
}

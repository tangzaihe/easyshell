/**
 * 底部状态栏:服务器状态 | LLM 模型
 */
import { ApiOutlined, RobotOutlined } from '@ant-design/icons';
import { useLLMStore, useServerStore, useUIStore } from '../stores';

export default function StatusBar() {
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const connections = useServerStore((s) => s.connections);
  const active = useLLMStore((s) => s.active);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const conn = server ? connections[server.id] : undefined;

  return (
    <div className="status-bar">
      <div className="status-item">
        <ApiOutlined />
        <span>{server ? `${server.name} (${server.host}:${server.port})` : '未选择服务器'}</span>
        {conn?.status === 'connecting' && <span className="status-hint">连接中</span>}
        {conn?.status === 'error' && (
          <span className="status-hint error" title={conn.error}>
            连接失败
          </span>
        )}
      </div>
      <div
        className={`status-item clickable${active ? '' : ' needs-setup'}`}
        onClick={() => setSettingsOpen(true, 'models')}
        title="系统设置 · 模型列表"
      >
        <RobotOutlined />
        <span>{active ? `${active.name} · ${active.model}` : '未配置 LLM'}</span>
      </div>
    </div>
  );
}

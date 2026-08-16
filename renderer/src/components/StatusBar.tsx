/**
 * 底部状态栏:当前服务器连接状态
 */
import { ApiOutlined } from '@ant-design/icons';
import { useServerStore } from '../stores';
import DownloadTray from './DownloadTray';

export default function StatusBar() {
  const server = useServerStore((s) => s.servers.find((x) => x.id === s.selectedServerId));
  const connections = useServerStore((s) => s.connections);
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
      <DownloadTray />
    </div>
  );
}

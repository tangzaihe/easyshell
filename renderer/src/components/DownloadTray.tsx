/**
 * 状态栏下载图标（Chrome 式进度环 + 列表）
 */
import { Badge, Button, Popover, Progress } from 'antd';
import {
  CheckOutlined,
  CloseCircleOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { formatBytes } from '@easyshell/core/transfer/format';
import { TransferItem, transferShowsPercent, useTransferStore } from '../stores';

export default function DownloadTray() {
  const items = useTransferStore((s) => s.items);
  const panelOpen = useTransferStore((s) => s.panelOpen);
  const setPanelOpen = useTransferStore((s) => s.setPanelOpen);

  const active = items.filter((it) => it.status === 'progress');
  const unseenDone = items.filter((it) => it.status !== 'progress' && !it.seen);
  const lead = active[0];
  const showPct = lead ? transferShowsPercent(lead) : false;
  const pct =
    lead && lead.total > 0 ? Math.min(100, Math.round((lead.transferred / lead.total) * 100)) : 0;

  const icon = (
    <button
      type="button"
      className={`download-tray-btn${active.length ? ' active' : ''}${unseenDone.some((i) => i.status === 'error') ? ' has-error' : ''}`}
      title="文件传输"
    >
      {lead && showPct ? (
        <Progress
          type="circle"
          size={18}
          percent={pct}
          showInfo={false}
          strokeWidth={10}
          strokeColor="var(--accent)"
        />
      ) : (
        <DownloadOutlined />
      )}
      {lead && showPct ? <span className="download-tray-pct">{pct}%</span> : null}
    </button>
  );

  return (
    <Popover
      trigger="click"
      open={panelOpen}
      onOpenChange={setPanelOpen}
      placement="topRight"
      overlayClassName="download-tray-popover"
      content={
        <div className="download-tray-list">
          <div className="download-tray-title">文件传输</div>
          {items.length === 0 ? (
            <div className="settings-hint">暂无传输记录</div>
          ) : (
            items.map((it) => <TransferRow key={it.id} item={it} />)
          )}
        </div>
      }
    >
      <Badge count={active.length || (unseenDone.length ? unseenDone.length : 0)} size="small" color={unseenDone.some((i) => i.status === 'error') && !active.length ? '#f14c4c' : undefined}>
        {icon}
      </Badge>
    </Popover>
  );
}

function TransferRow({ item }: { item: TransferItem }) {
  const pct = item.total > 0 ? Math.min(100, Math.round((item.transferred / item.total) * 100)) : 0;
  return (
    <div className={`download-row ${item.status}`}>
      <div className="download-row-name" title={item.remotePath || item.name}>
        {item.status === 'success' ? <CheckOutlined /> : null}
        {item.status === 'error' || item.status === 'cancelled' ? <CloseCircleOutlined /> : null}
        <span>{item.name}</span>
      </div>
      <div className="download-row-meta">
        {item.serverName ? `${item.serverName} · ` : ''}
        {item.status === 'progress'
          ? `${formatBytes(item.transferred)} / ${formatBytes(item.total)}`
          : item.status === 'success'
            ? formatBytes(item.total || item.transferred)
            : item.error || (item.status === 'cancelled' ? '已取消' : '')}
      </div>
      {item.status === 'progress' ? (
        <Progress percent={pct} size="small" showInfo={false} />
      ) : null}
      <div className="download-row-actions">
        {item.status === 'progress' ? (
          <Button
            type="link"
            size="small"
            icon={<StopOutlined />}
            onClick={() => void window.api.agent.cancelTransfer(item.id)}
          >
            取消
          </Button>
        ) : null}
        {item.status === 'success' && item.localPath ? (
          <>
            <Button
              type="link"
              size="small"
              onClick={() => void window.api.agent.openPath(item.localPath!)}
            >
              打开
            </Button>
            <Button
              type="link"
              size="small"
              icon={<FolderOpenOutlined />}
              onClick={() => void window.api.agent.revealPath(item.localPath!)}
            >
              显示
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

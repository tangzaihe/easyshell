/**
 * 左栏:活动栏切换「服务器」/「文件」；文件为辅助视图，不与列表叠放
 */
import { useEffect, useState } from 'react';
import { App as AntApp, Button, Dropdown, Empty, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  ApiOutlined,
  CloudServerOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { ConnectionStatus, useServerStore, useUIStore } from '../stores';
import { ServerRecord } from '../types';
import ServerFormModal from './ServerFormModal';
import NotesModal from './NotesModal';
import FileTreePanel from './FileTreePanel';

const CONN_TITLE: Record<ConnectionStatus, string> = {
  idle: '未连接',
  connecting: '连接中',
  connected: '已连接',
  error: '连接失败',
};

type LeftMode = 'servers' | 'files';

export default function ServerPanel() {
  const { message, modal } = AntApp.useApp();
  const servers = useServerStore((s) => s.servers);
  const selectedId = useServerStore((s) => s.selectedServerId);
  const connections = useServerStore((s) => s.connections);
  const selectServer = useServerStore((s) => s.selectServer);
  const fetchServers = useServerStore((s) => s.fetchServers);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const addServerOpen = useUIStore((s) => s.addServerOpen);
  const setAddServerOpen = useUIStore((s) => s.setAddServerOpen);

  const [mode, setMode] = useState<LeftMode>('servers');
  const [formOpen, setFormOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<ServerRecord | undefined>();
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesServer, setNotesServer] = useState<ServerRecord | undefined>();

  const selected = servers.find((s) => s.id === selectedId);

  useEffect(() => {
    if (addServerOpen) {
      setEditingServer(undefined);
      setFormOpen(true);
    }
  }, [addServerOpen]);

  useEffect(() => {
    if (!selected && mode === 'files') setMode('servers');
  }, [selected, mode]);

  const handleTest = async (server: ServerRecord) => {
    const res = await window.api.server.test(server.name);
    if (res.success) {
      message.success(res.message ?? `连接成功`);
    } else {
      message.error(res.error ?? '连接失败');
    }
  };

  const handleDelete = (server: ServerRecord) => {
    modal.confirm({
      title: `删除服务器「${server.name}」？`,
      content: '删除后无法恢复。',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        await window.api.server.delete(server.name);
        message.success(`服务器 "${server.name}" 已删除`);
        await fetchServers();
      },
    });
  };

  const openCreateForm = () => {
    setEditingServer(undefined);
    setFormOpen(true);
  };

  const serverMenu = (server: ServerRecord): MenuProps => ({
    items: [
      { key: 'test', icon: <ApiOutlined />, label: '测试连接' },
      { key: 'edit', icon: <EditOutlined />, label: '编辑' },
      { key: 'notes', icon: <FileTextOutlined />, label: '服务器备注' },
      { type: 'divider' as const },
      { key: 'delete', icon: <DeleteOutlined />, label: '删除', danger: true },
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation();
      if (key === 'test') void handleTest(server);
      else if (key === 'edit') {
        setEditingServer(server);
        setFormOpen(true);
      } else if (key === 'notes') {
        setNotesServer(server);
        setNotesOpen(true);
      } else if (key === 'delete') {
        handleDelete(server);
      }
    },
  });

  const closeForm = () => {
    setFormOpen(false);
    setAddServerOpen(false);
    setEditingServer(undefined);
  };

  return (
    <>
      <div className="left-rail">
        <nav className="activity-bar" aria-label="左栏视图">
          <Tooltip title="服务器" placement="right">
            <button
              type="button"
              className={`activity-btn${mode === 'servers' ? ' active' : ''}`}
              aria-label="服务器"
              aria-pressed={mode === 'servers'}
              onClick={() => setMode('servers')}
            >
              <CloudServerOutlined />
            </button>
          </Tooltip>
          <Tooltip title={selected ? '文件' : '请先选择服务器'} placement="right">
            <span className="activity-btn-wrap">
              <button
                type="button"
                className={`activity-btn${mode === 'files' ? ' active' : ''}`}
                aria-label="文件"
                aria-pressed={mode === 'files'}
                disabled={!selected}
                onClick={() => selected && setMode('files')}
              >
                <FolderOutlined />
              </button>
            </span>
          </Tooltip>
        </nav>

        <div className="left-rail-main">
          <div className="panel-header">
            <span>
              {mode === 'servers' ? '服务器' : `文件 · ${selected?.name ?? ''}`}
            </span>
            <span style={{ display: 'flex', gap: 2 }}>
              {mode === 'servers' && (
                <Tooltip title="刷新列表">
                  <Button
                    type="text"
                    size="small"
                    icon={<ReloadOutlined />}
                    onClick={() => fetchServers()}
                  />
                </Tooltip>
              )}
              <Tooltip title="系统设置">
                <Button
                  type="text"
                  size="small"
                  icon={<SettingOutlined />}
                  onClick={() => setSettingsOpen(true)}
                />
              </Tooltip>
              {mode === 'servers' && (
                <Tooltip title="添加服务器">
                  <Button type="text" size="small" icon={<PlusOutlined />} onClick={openCreateForm} />
                </Tooltip>
              )}
            </span>
          </div>

          <div className="panel-body">
            {mode === 'servers' ? (
              <div className="server-list">
                {servers.length === 0 ? (
                  <Empty
                    description="暂无服务器。添加后点选即可打开中间的终端。"
                    style={{ padding: '20px 0' }}
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  >
                    <Button size="small" icon={<PlusOutlined />} onClick={openCreateForm}>
                      添加服务器
                    </Button>
                  </Empty>
                ) : (
                  servers.map((server) => {
                    const conn = connections[server.id];
                    const status: ConnectionStatus = conn?.status ?? 'idle';
                    const menu = serverMenu(server);
                    return (
                      <Dropdown key={server.id} menu={menu} trigger={['contextMenu']}>
                        <div
                          className={`server-item${server.id === selectedId ? ' active' : ''}`}
                          onClick={() => selectServer(server.id)}
                        >
                          <span
                            className={`conn-dot ${status}`}
                            title={
                              status === 'error'
                                ? conn?.error || CONN_TITLE.error
                                : CONN_TITLE[status]
                            }
                          />
                          <span className="server-name">{server.name}</span>
                          <span className="server-host">
                            {server.host}:{server.port}
                          </span>
                          <Dropdown menu={menu} trigger={['click']}>
                            <Button
                              type="text"
                              size="small"
                              className="server-more"
                              icon={<MoreOutlined />}
                              title="更多操作"
                              onClick={(e) => e.stopPropagation()}
                            />
                          </Dropdown>
                        </div>
                      </Dropdown>
                    );
                  })
                )}
              </div>
            ) : selected ? (
              <FileTreePanel key={selected.id} server={selected} />
            ) : null}
          </div>
        </div>
      </div>

      <ServerFormModal open={formOpen} initial={editingServer} onClose={closeForm} />
      {notesServer && (
        <NotesModal
          server={notesServer}
          open={notesOpen}
          onClose={() => {
            setNotesOpen(false);
            setNotesServer(undefined);
          }}
        />
      )}
    </>
  );
}

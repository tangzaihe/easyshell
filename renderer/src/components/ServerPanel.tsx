/**
 * 左栏:服务器列表 + SFTP 文件树
 */
import { useCallback, useEffect, useState } from 'react';
import { App as AntApp, Button, Dropdown, Empty, Spin, Tooltip, Tree } from 'antd';
import type { MenuProps } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  ApiOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  FileOutlined,
  FolderOutlined,
  FolderOpenOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { ConnectionStatus, useServerStore, useUIStore, useEditorStore } from '../stores';
import { FileEntry, ServerRecord } from '../types';
import ServerFormModal from './ServerFormModal';
import NotesModal from './NotesModal';

interface FileNode extends DataNode {
  fullPath: string;
  entry?: FileEntry;
}

function joinPath(parent: string, name: string): string {
  if (parent === '/' || parent === '') return `/${name}`;
  return `${parent}/${name}`;
}

/** 不可变更新树节点 children，避免 Ant Design Tree 与浅拷贝不同步 */
function updateTreeChildren(
  nodes: FileNode[],
  key: string,
  children: FileNode[],
): FileNode[] {
  return nodes.map((node) => {
    if (node.key === key) return { ...node, children };
    if (node.children?.length) {
      return { ...node, children: updateTreeChildren(node.children as FileNode[], key, children) };
    }
    return node;
  });
}

const CONN_TITLE: Record<ConnectionStatus, string> = {
  idle: '未连接',
  connecting: '连接中',
  connected: '已连接',
  error: '连接失败',
};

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
  const openFile = useEditorStore((s) => s.openFile);

  const [treeData, setTreeData] = useState<FileNode[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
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

  const reloadTree = useCallback(async () => {
    if (!selected) {
      setTreeData([]);
      return;
    }
    setLoadingTree(true);
    try {
      const entries = await window.api.server.listDir(selected.name, '/');
      const nodes: FileNode[] = entries.map((e) => ({
        key: joinPath('/', e.name),
        title: e.name,
        fullPath: joinPath('/', e.name),
        entry: e,
        isLeaf: e.type !== 'directory',
      }));
      setTreeData(nodes);
    } catch (err) {
      setTreeData([]);
      message.error(`加载目录失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingTree(false);
    }
  }, [selected, message]);

  useEffect(() => {
    reloadTree();
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoadData = useCallback(
    async (treeNode: FileNode) => {
      if (treeNode.isLeaf) return;
      // 注意: [] 在 JS 中为 truthy，不能写成 if (treeNode.children)
      if (treeNode.children && treeNode.children.length > 0) return;
      if (!selected) return;
      // Ant Design 有时不保留自定义字段，key 即 fullPath
      const remotePath = treeNode.fullPath || String(treeNode.key);
      try {
        const entries = await window.api.server.listDir(selected.name, remotePath);
        const children: FileNode[] = entries.map((e) => ({
          key: joinPath(remotePath, e.name),
          title: e.name,
          fullPath: joinPath(remotePath, e.name),
          entry: e,
          isLeaf: e.type !== 'directory',
        }));
        setTreeData((prev) => updateTreeChildren(prev, String(treeNode.key), children));
      } catch (err) {
        message.error(`加载目录失败: ${err instanceof Error ? err.message : String(err)}`);
        throw err;
      }
    },
    [selected, message],
  );

  const handleFileClick = async (node: FileNode) => {
    if (node.entry?.type !== 'directory') {
      if (!selected) return;
      try {
        await openFile(selected, node.fullPath);
      } catch (err) {
        message.error(`打开文件失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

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
      <div className="panel-header">
        <span>服务器</span>
        <span style={{ display: 'flex', gap: 2 }}>
          <Tooltip title="刷新列表">
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => fetchServers()}
            />
          </Tooltip>
          <Tooltip title="模型设置">
            <Button
              type="text"
              size="small"
              icon={<SettingOutlined />}
              onClick={() => setSettingsOpen(true)}
            />
          </Tooltip>
          <Tooltip title="添加服务器">
            <Button type="text" size="small" icon={<PlusOutlined />} onClick={openCreateForm} />
          </Tooltip>
        </span>
      </div>

      <div className="panel-body">
        <div className="server-list">
          {servers.length === 0 ? (
            <Empty
              description="暂无服务器"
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
                      title={status === 'error' ? conn?.error || CONN_TITLE.error : CONN_TITLE[status]}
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

        {selected && (
          <div className={`file-tree-wrap${treeOpen ? '' : ' collapsed'}`}>
            <div
              className="file-tree-header"
              onClick={() => setTreeOpen((open) => !open)}
              title={treeOpen ? '折叠文件树' : '展开文件树'}
            >
              <span>
                <DownOutlined style={{ fontSize: 10, marginRight: 6 }} rotate={treeOpen ? 0 : -90} />
                <FolderOpenOutlined /> 文件树
              </span>
              <Button
                type="text"
                size="small"
                icon={<ReloadOutlined />}
                title="刷新文件树"
                onClick={(e) => {
                  e.stopPropagation();
                  void reloadTree();
                }}
              />
            </div>
            {treeOpen &&
              (loadingTree ? (
                <div style={{ textAlign: 'center', padding: 20 }}>
                  <Spin size="small" />
                </div>
              ) : (
                <Tree
                  showIcon
                  treeData={treeData}
                  loadData={onLoadData as never}
                  onSelect={(keys, info) => handleFileClick(info.node as unknown as FileNode)}
                  icon={(props) =>
                    props.isLeaf ? (
                      <FileOutlined />
                    ) : props.expanded ? (
                      <FolderOpenOutlined />
                    ) : (
                      <FolderOutlined />
                    )
                  }
                  defaultExpandAll={false}
                  blockNode
                />
              ))}
          </div>
        )}
      </div>

      <ServerFormModal
        open={formOpen}
        initial={editingServer}
        onClose={closeForm}
      />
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

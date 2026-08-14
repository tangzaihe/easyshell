/**
 * 左栏:服务器列表 + SFTP 文件树
 */
import { useCallback, useEffect, useState } from 'react';
import { App as AntApp, Button, Dropdown, Empty, Spin, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  ApiOutlined,
  DeleteOutlined,
  EditOutlined,
  FileOutlined,
  FolderOutlined,
  FolderOpenOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { useServerStore, useUIStore, useEditorStore } from '../stores';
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
      return { ...node, children: updateTreeChildren(node.children, key, children) };
    }
    return node;
  });
}

export default function ServerPanel() {
  const { message } = AntApp.useApp();
  const servers = useServerStore((s) => s.servers);
  const selectedId = useServerStore((s) => s.selectedServerId);
  const selectServer = useServerStore((s) => s.selectServer);
  const fetchServers = useServerStore((s) => s.fetchServers);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const openFile = useEditorStore((s) => s.openFile);

  const [treeData, setTreeData] = useState<FileNode[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<ServerRecord | undefined>();
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesServer, setNotesServer] = useState<ServerRecord | undefined>();

  const selected = servers.find((s) => s.id === selectedId);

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

  const serverMenu = (server: ServerRecord) => ({
    items: [
      { key: 'test', icon: <ApiOutlined />, label: '测试连接' },
      { key: 'edit', icon: <EditOutlined />, label: '编辑' },
      { key: 'notes', icon: <FileTextOutlined />, label: '服务器备注' },
      { type: 'divider' as const },
      { key: 'delete', icon: <DeleteOutlined />, label: '删除', danger: true },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'test') void handleTest(server);
      else if (key === 'edit') {
        setEditingServer(server);
        setFormOpen(true);
      } else if (key === 'notes') {
        setNotesServer(server);
        setNotesOpen(true);
      } else if (key === 'delete') {
        message.success(`服务器 "${server.name}" 已删除`);
        window.api.server.delete(server.name).then(() => fetchServers());
      }
    },
  });

  return (
    <>
      <div className="panel-header">
        <span>服务器</span>
        <span style={{ display: 'flex', gap: 2 }}>
          <Button
            type="text"
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => fetchServers()}
          />
          <Button
            type="text"
            size="small"
            icon={<SettingOutlined />}
            onClick={() => setSettingsOpen(true)}
          />
          <Button
            type="text"
            size="small"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditingServer(undefined);
              setFormOpen(true);
            }}
          />
        </span>
      </div>

      <div className="panel-body">
        <div style={{ overflowY: 'auto', flex: 'none', maxHeight: '40%' }}>
          {servers.length === 0 ? (
            <Empty
              description="暂无服务器"
              style={{ padding: '20px 0' }}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            >
              <Button
                size="small"
                icon={<PlusOutlined />}
                onClick={() => {
                  setEditingServer(undefined);
                  setFormOpen(true);
                }}
              >
                添加服务器
              </Button>
            </Empty>
          ) : (
            servers.map((server) => (
              <Dropdown key={server.id} menu={serverMenu(server)} trigger={['contextMenu']}>
                <div
                  className={`server-item${server.id === selectedId ? ' active' : ''}`}
                  onClick={() => selectServer(server.id)}
                >
                  <span className="server-name">{server.name}</span>
                  <span className="server-host">
                    {server.host}:{server.port}
                  </span>
                </div>
              </Dropdown>
            ))
          )}
        </div>

        {selected && (
          <div className="file-tree-wrap">
            <div style={{ padding: '4px 8px', color: 'var(--text-dim)', display: 'flex', justifyContent: 'space-between' }}>
              <span>
                <FolderOpenOutlined /> 文件树
              </span>
              <Button type="text" size="small" icon={<ReloadOutlined />} onClick={reloadTree} />
            </div>
            {loadingTree ? (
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
                  props.isLeaf ? <FileOutlined /> : props.expanded ? <FolderOpenOutlined /> : <FolderOutlined />
                }
                defaultExpandAll={false}
                blockNode
              />
            )}
          </div>
        )}
      </div>

      <ServerFormModal
        open={formOpen}
        initial={editingServer}
        onClose={() => {
          setFormOpen(false);
          setEditingServer(undefined);
        }}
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

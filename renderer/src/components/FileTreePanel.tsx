/**
 * 远程文件辅助视图：默认 $HOME + 路径栏 + 权限锁（不可打开不发起 readFile）
 */
import { useCallback, useEffect, useState } from 'react';
import { App as AntApp, Button, Empty, Input, Spin, Tooltip, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  FileOutlined,
  FileZipOutlined,
  FolderOutlined,
  FolderOpenOutlined,
  HomeOutlined,
  LockOutlined,
  ReloadOutlined,
  UpOutlined,
} from '@ant-design/icons';
import {
  canExpandDir,
  canOpenFile,
  formatMode,
} from '@easyshell/core/ssh/unix-access';
import {
  editorFileCheck,
  formatFileSize,
} from '@easyshell/core/ssh/editor-file';
import {
  joinRemotePath,
  parentRemotePath,
  resolveRemotePath,
} from '@easyshell/core/ssh/remote-path';
import { useEditorStore, useUIStore } from '../stores';
import { FileEntry, RemoteFsIdentity, ServerRecord } from '../types';

interface FileNode extends DataNode {
  fullPath: string;
  entry?: FileEntry;
  loadError?: string;
}

function updateTreeChildren(nodes: FileNode[], key: string, children: FileNode[]): FileNode[] {
  return nodes.map((node) => {
    if (node.key === key) return { ...node, children };
    if (node.children?.length) {
      return { ...node, children: updateTreeChildren(node.children as FileNode[], key, children) };
    }
    return node;
  });
}

function collectExpandedPaths(nodes: FileNode[], keys: Set<string>, out: string[]): void {
  for (const node of nodes) {
    const key = String(node.key);
    if (keys.has(key) && node.entry?.type === 'directory') out.push(node.fullPath);
    if (node.children?.length) collectExpandedPaths(node.children as FileNode[], keys, out);
  }
}

function lockedTooltip(entry: FileEntry, username?: string): string {
  const who = username ? ` ${username}` : '';
  const action = entry.type === 'directory' ? '进入或列出' : '读取';
  return `当前用户${who}无权${action}（mode ${formatMode(entry.mode)} uid ${entry.uid}:gid ${entry.gid}）`;
}

function nodeTooltip(entry: FileEntry, fullPath: string, username: string | undefined, maxBytes: number): string {
  if (entry.type === 'directory') {
    if (!canExpandDir(entry)) return lockedTooltip(entry, username);
    return fullPath;
  }
  if (!canOpenFile(entry)) return lockedTooltip(entry, username);
  const check = editorFileCheck(entry.name, entry.size, maxBytes);
  if (check.blocked) return `${check.message}（${formatFileSize(entry.size)}）`;
  return `${fullPath}（${formatFileSize(entry.size)}）`;
}

function isPermissionLocked(entry?: FileEntry): boolean {
  if (!entry) return false;
  if (entry.type === 'directory') return !canExpandDir(entry);
  return !canOpenFile(entry);
}

function isEditorBlocked(entry: FileEntry | undefined, maxBytes: number): boolean {
  if (!entry || entry.type === 'directory') return false;
  if (!canOpenFile(entry)) return false;
  return editorFileCheck(entry.name, entry.size, maxBytes).blocked;
}

function toNodes(
  parentPath: string,
  entries: FileEntry[],
  username: string | undefined,
  maxBytes: number,
): FileNode[] {
  return entries.map((e) => {
    const fullPath = joinRemotePath(parentPath, e.name);
    const permLocked = isPermissionLocked(e);
    const editorBlocked = isEditorBlocked(e, maxBytes);
    const inert = permLocked || editorBlocked;
    const expandable = e.type === 'directory' && canExpandDir(e);
    const isDir = e.type === 'directory';
    const check = e.type === 'directory' ? null : editorFileCheck(e.name, e.size, maxBytes);
    return {
      key: fullPath,
      fullPath,
      entry: e,
      isLeaf: !expandable,
      selectable: !inert,
      className: `file-node-${e.type}${permLocked ? ' file-node-locked' : ''}${editorBlocked ? ' file-node-noedit' : ''}`,
      icon: (props: { expanded?: boolean }) => {
        if (isDir) {
          if (permLocked) return <LockOutlined />;
          return props.expanded ? <FolderOpenOutlined /> : <FolderOutlined />;
        }
        if (permLocked) return <LockOutlined />;
        if (check && check.blocked && check.reason === 'archive') return <FileZipOutlined />;
        return <FileOutlined />;
      },
      title: (
        <span title={nodeTooltip(e, fullPath, username, maxBytes)}>
          {e.name}
          {permLocked && <LockOutlined className="file-lock-icon" />}
        </span>
      ),
    };
  });
}

interface Props {
  server: ServerRecord;
}

export default function FileTreePanel({ server }: Props) {
  const { message } = AntApp.useApp();
  const openFile = useEditorStore((s) => s.openFile);
  const editorMaxFileSizeMB = useUIStore((s) => s.editorMaxFileSizeMB);
  const maxBytes = editorMaxFileSizeMB * 1024 * 1024;

  const [identity, setIdentity] = useState<RemoteFsIdentity | null>(null);
  const [cwd, setCwd] = useState('/');
  const [pathDraft, setPathDraft] = useState('/');
  const [treeData, setTreeData] = useState<FileNode[]>([]);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [loadedKeys, setLoadedKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [dirError, setDirError] = useState<string | null>(null);

  const listAsNodes = useCallback(
    async (remotePath: string): Promise<FileNode[]> => {
      const entries = await window.api.server.listDir(server.name, remotePath);
      return toNodes(remotePath, entries, identity?.username, maxBytes);
    },
    [server.name, identity?.username, maxBytes],
  );

  const loadCwd = useCallback(
    async (remotePath: string, keepExpanded: string[] = []) => {
      setLoading(true);
      setDirError(null);
      try {
        let nodes = await listAsNodes(remotePath);
        for (const dirPath of keepExpanded) {
          if (dirPath === remotePath || !dirPath.startsWith(remotePath === '/' ? '/' : `${remotePath}/`)) {
            continue;
          }
          try {
            const children = await listAsNodes(dirPath);
            nodes = updateTreeChildren(nodes, dirPath, children);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            nodes = updateTreeChildren(nodes, dirPath, [
              {
                key: `${dirPath}__err`,
                fullPath: dirPath,
                isLeaf: true,
                selectable: false,
                title: <span className="file-node-error">{msg}</span>,
              },
            ]);
          }
        }
        setTreeData(nodes);
        setCwd(remotePath);
        setPathDraft(remotePath);
        setExpandedKeys(keepExpanded.filter((k) => k !== remotePath));
        setLoadedKeys(keepExpanded.filter((k) => k !== remotePath));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTreeData([]);
        setExpandedKeys([]);
        setLoadedKeys([]);
        setCwd(remotePath);
        setPathDraft(remotePath);
        setDirError(msg);
      } finally {
        setLoading(false);
      }
    },
    [listAsNodes],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setDirError(null);
      try {
        const ident = await window.api.server.fsIdentity(server.name);
        if (cancelled) return;
        setIdentity(ident);
        const start = ident.home || '/';
        const entries = await window.api.server.listDir(server.name, start);
        if (cancelled) return;
        setCwd(start);
        setPathDraft(start);
        setTreeData(toNodes(start, entries, ident.username, maxBytes));
        setExpandedKeys([]);
        setLoadedKeys([]);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setDirError(msg);
        setTreeData([]);
        setExpandedKeys([]);
        setLoadedKeys([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [server.id, server.name]);

  const onLoadData = useCallback(
    async (treeNode: FileNode) => {
      if (treeNode.isLeaf || (treeNode.children && treeNode.children.length > 0)) return;
      if (treeNode.entry && !canExpandDir(treeNode.entry)) return;
      const remotePath = treeNode.fullPath || String(treeNode.key);
      try {
        const children = await listAsNodes(remotePath);
        setTreeData((prev) => updateTreeChildren(prev, String(treeNode.key), children));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTreeData((prev) =>
          updateTreeChildren(prev, String(treeNode.key), [
            {
              key: `${remotePath}__err`,
              fullPath: remotePath,
              isLeaf: true,
              selectable: false,
              title: <span className="file-node-error">{msg}</span>,
            },
          ]),
        );
      }
    },
    [listAsNodes],
  );

  const goTo = (raw: string) => {
    const next = resolveRemotePath(cwd, raw);
    void loadCwd(next);
  };

  const handleSelect = async (node: FileNode) => {
    if (!node.entry || node.entry.type === 'directory') return;
    if (isPermissionLocked(node.entry) || isEditorBlocked(node.entry, maxBytes)) return;
    try {
      await openFile(server, node.fullPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission denied|operation not permitted/i.test(msg)) {
        message.warning('当前用户无权读取该文件');
        return;
      }
      message.error(`打开文件失败: ${msg}`);
    }
  };

  const atRoot = cwd === '/';
  const home = identity?.home || '/';

  return (
    <div className="file-tree-wrap">
      <div className="file-path-bar">
        <Tooltip title="上级目录">
          <Button
            type="text"
            size="small"
            icon={<UpOutlined />}
            disabled={atRoot}
            onClick={() => goTo(parentRemotePath(cwd))}
          />
        </Tooltip>
        <Tooltip title={home}>
          <Button type="text" size="small" icon={<HomeOutlined />} onClick={() => goTo(home)} />
        </Tooltip>
        <Input
          size="small"
          className="file-path-input"
          value={pathDraft}
          onChange={(e) => setPathDraft(e.target.value)}
          onPressEnter={() => goTo(pathDraft)}
          onBlur={() => setPathDraft(cwd)}
        />
        <Tooltip title="刷新当前目录">
          <Button
            type="text"
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => {
              const keep: string[] = [];
              collectExpandedPaths(treeData, new Set(expandedKeys), keep);
              void loadCwd(cwd, keep);
            }}
          />
        </Tooltip>
      </div>
      {loading ? (
        <div className="file-tree-status">
          <Spin size="small" />
        </div>
      ) : dirError ? (
        <Empty
          className="file-tree-empty"
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={dirError}
        />
      ) : treeData.length === 0 ? (
        <Empty
          className="file-tree-empty"
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="目录为空"
        />
      ) : (
        <div className="file-tree-scroll">
          <Tree
            showIcon
            treeData={treeData}
            loadData={onLoadData as never}
            expandedKeys={expandedKeys}
            loadedKeys={loadedKeys}
            onExpand={(keys) => setExpandedKeys(keys.map(String))}
            onLoad={(keys) => setLoadedKeys(keys.map(String))}
            onSelect={(_keys, info) => void handleSelect(info.node as unknown as FileNode)}
            blockNode
          />
        </div>
      )}
    </div>
  );
}

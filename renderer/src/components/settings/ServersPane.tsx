/**
 * 系统设置:服务器配置列表
 */
import { useMemo, useState } from 'react';
import { App as AntApp, Button, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { useServerStore } from '../../stores';
import { ServerRecord } from '../../types';
import ServerFormModal from '../ServerFormModal';

const AUTH_LABEL: Record<ServerRecord['authType'], string> = {
  password: '密码',
  privateKeyPath: '密钥文件',
  privateKey: '密钥内容',
};

export default function ServersPane() {
  const { message, modal } = AntApp.useApp();
  const servers = useServerStore((s) => s.servers);
  const connections = useServerStore((s) => s.connections);
  const fetchServers = useServerStore((s) => s.fetchServers);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ServerRecord | undefined>();
  const [testing, setTesting] = useState<string | null>(null);

  const columns: ColumnsType<ServerRecord> = useMemo(
    () => [
      { title: '名称', dataIndex: 'name', ellipsis: true },
      {
        title: '地址',
        render: (_: unknown, r) => `${r.username}@${r.host}:${r.port}`,
        ellipsis: true,
      },
      {
        title: '认证',
        width: 90,
        render: (_: unknown, r) => AUTH_LABEL[r.authType] ?? r.authType,
      },
      {
        title: '描述',
        dataIndex: 'description',
        ellipsis: true,
        render: (v: string | undefined) => v || '—',
      },
      {
        title: '更新',
        dataIndex: 'updatedAt',
        width: 150,
        render: (v: string | undefined) => v || '—',
      },
      {
        title: '操作',
        width: 220,
        render: (_: unknown, record) => (
          <Space size={0}>
            <Button
              size="small"
              type="link"
              loading={testing === record.name}
              onClick={() => void handleTest(record)}
            >
              测试
            </Button>
            <Button size="small" type="link" onClick={() => openEdit(record)}>
              编辑
            </Button>
            <Button size="small" type="link" danger onClick={() => handleDelete(record)}>
              删除
            </Button>
          </Space>
        ),
      },
    ],
    [testing],
  );

  const openCreate = () => {
    setEditing(undefined);
    setFormOpen(true);
  };

  const openEdit = (record: ServerRecord) => {
    setEditing(record);
    setFormOpen(true);
  };

  const handleTest = async (record: ServerRecord) => {
    setTesting(record.name);
    try {
      const r = await window.api.server.test(record.name);
      if (r.success) message.success(r.message || '连接成功');
      else message.error(r.error || '连接失败');
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(null);
    }
  };

  const handleDelete = (record: ServerRecord) => {
    const connected = connections[record.id]?.status === 'connected';
    modal.confirm({
      title: `删除服务器 ${record.name}？`,
      content: connected ? '当前已连接，删除后将断开会话。' : '此操作不可撤销。',
      okButtonProps: { danger: true },
      onOk: async () => {
        await window.api.server.delete(record.name);
        message.success('已删除');
        await fetchServers();
      },
    });
  };

  return (
    <>
      <div className="settings-pane-header">
        <div>
          <div className="settings-section-label">已配置服务器</div>
          <div className="settings-hint">与左侧列表共用同一份配置，可在此集中管理。</div>
        </div>
        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openCreate}>
          新增服务器
        </Button>
      </div>
      <Table<ServerRecord>
        rowKey="id"
        size="small"
        pagination={false}
        columns={columns}
        dataSource={servers}
        locale={{ emptyText: '暂无服务器，点击右上角新增' }}
      />
      <ServerFormModal
        open={formOpen}
        initial={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(undefined);
        }}
      />
    </>
  );
}

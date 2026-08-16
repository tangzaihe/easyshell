/**
 * 系统设置:命令规则（风险确认 / 黑名单）
 */
import { useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Switch,
  Table,
  Tabs,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { applySafetyPolicyState } from '@easyshell/core/safety';
import { PolicyRuleView, SafetySnapshot } from '../../types';

interface RuleFormValues {
  pattern: string;
  reason: string;
  tools: string;
}

export default function RulesPane() {
  const { message } = AntApp.useApp();
  const [snapshot, setSnapshot] = useState<SafetySnapshot | null>(null);
  const [tab, setTab] = useState<'confirm' | 'deny'>('confirm');
  const [formOpen, setFormOpen] = useState(false);
  const [form] = Form.useForm<RuleFormValues>();

  const load = async () => {
    const snap = await window.api.safety.get();
    applySafetyPolicyState({
      userRules: snap.userRules,
      disabledConfirmIds: snap.disabledConfirmIds,
    });
    setSnapshot(snap);
  };

  useEffect(() => {
    void load();
  }, []);

  const persist = async (next: { userRules: PolicyRuleView[]; disabledConfirmIds: string[] }) => {
    const snap = await window.api.safety.save(next);
    applySafetyPolicyState({
      userRules: snap.userRules,
      disabledConfirmIds: snap.disabledConfirmIds,
    });
    setSnapshot(snap);
  };

  const builtin = tab === 'confirm' ? snapshot?.builtinConfirm ?? [] : snapshot?.builtinDeny ?? [];
  const custom = useMemo(
    () => (snapshot?.userRules ?? []).filter((r) => r.level === tab),
    [snapshot, tab],
  );

  const toggleBuiltinConfirm = async (id: string, enabled: boolean) => {
    if (!snapshot) return;
    const disabled = new Set(snapshot.disabledConfirmIds);
    if (enabled) disabled.delete(id);
    else disabled.add(id);
    await persist({ userRules: snapshot.userRules, disabledConfirmIds: [...disabled] });
    message.success(enabled ? '已启用' : '已停用');
  };

  const toggleUserEnabled = async (id: string, enabled: boolean) => {
    if (!snapshot) return;
    const userRules = snapshot.userRules.map((r) => (r.id === id ? { ...r, enabled } : r));
    await persist({ userRules, disabledConfirmIds: snapshot.disabledConfirmIds });
  };

  const handleDeleteUser = async (id: string) => {
    if (!snapshot) return;
    await persist({
      userRules: snapshot.userRules.filter((r) => r.id !== id),
      disabledConfirmIds: snapshot.disabledConfirmIds,
    });
    message.success('已删除');
  };

  const handleAdd = async () => {
    if (!snapshot) return;
    const values = await form.validateFields();
    const id = `user.${tab}.${Date.now()}`;
    const rule: PolicyRuleView = {
      id,
      level: tab,
      tools: [values.tools || 'ssh_exec'],
      pattern: values.pattern,
      reason: values.reason,
      enabled: true,
      source: 'user',
    };
    try {
      await persist({
        userRules: [...snapshot.userRules, rule],
        disabledConfirmIds: snapshot.disabledConfirmIds,
      });
      message.success('已添加');
      setFormOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const builtinColumns: ColumnsType<PolicyRuleView> = [
    { title: '规则', dataIndex: 'id', width: 220, ellipsis: true },
    {
      title: '匹配',
      dataIndex: 'pattern',
      ellipsis: true,
      render: (v: string | undefined, r) => v || (r.tools ? r.tools.join(', ') : '—'),
    },
    { title: '说明', dataIndex: 'reason', ellipsis: true },
    {
      title: '状态',
      width: 90,
      render: (_: unknown, record) =>
        tab === 'deny' ? (
          <Tag>始终拦截</Tag>
        ) : (
          <Switch
            size="small"
            checked={!snapshot?.disabledConfirmIds.includes(record.id)}
            onChange={(checked) => void toggleBuiltinConfirm(record.id, checked)}
          />
        ),
    },
  ];

  const userColumns: ColumnsType<PolicyRuleView> = [
    { title: '规则', dataIndex: 'id', width: 180, ellipsis: true },
    { title: '匹配', dataIndex: 'pattern', ellipsis: true },
    { title: '说明', dataIndex: 'reason', ellipsis: true },
    {
      title: '启用',
      width: 70,
      render: (_: unknown, record) => (
        <Switch
          size="small"
          checked={record.enabled !== false}
          onChange={(checked) => void toggleUserEnabled(record.id, checked)}
        />
      ),
    },
    {
      title: '操作',
      width: 70,
      render: (_: unknown, record) => (
        <Button size="small" type="link" danger onClick={() => void handleDeleteUser(record.id)}>
          删除
        </Button>
      ),
    },
  ];

  return (
    <>
      <div className="settings-hint" style={{ marginBottom: 12 }}>
        仅约束 AI 代执行，不拦截你在终端里手动输入的命令。
      </div>
      <Tabs
        activeKey={tab}
        onChange={(k) => setTab(k as 'confirm' | 'deny')}
        items={[
          { key: 'confirm', label: '风险命令（需确认）' },
          { key: 'deny', label: '黑名单（强制拦截）' },
        ]}
      />

      <div className="settings-section-label">内置规则</div>
      <Table<PolicyRuleView>
        rowKey="id"
        size="small"
        pagination={false}
        columns={builtinColumns}
        dataSource={builtin}
        style={{ marginBottom: 16 }}
      />

      <div className="settings-pane-header">
        <div className="settings-section-label" style={{ marginBottom: 0 }}>
          自定义规则
        </div>
        <Button size="small" icon={<PlusOutlined />} onClick={() => setFormOpen(true)}>
          新增规则
        </Button>
      </div>
      <Table<PolicyRuleView>
        rowKey="id"
        size="small"
        pagination={false}
        columns={userColumns}
        dataSource={custom}
        locale={{ emptyText: '暂无自定义规则' }}
      />

      <Modal
        title={tab === 'deny' ? '新增黑名单规则' : '新增风险确认规则'}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={() => void handleAdd()}
        okText="添加"
      >
        <Form form={form} layout="vertical" size="small" initialValues={{ tools: 'ssh_exec' }}>
          <Form.Item
            name="pattern"
            label="匹配正则"
            rules={[{ required: true, message: '请输入正则' }]}
            extra="对归一化后的命令做不区分大小写匹配"
          >
            <Input
              placeholder={tab === 'deny' ? String.raw`drop\s+database` : String.raw`rm\s+-rf`}
            />
          </Form.Item>
          <Form.Item name="tools" label="作用工具">
            <Select
              options={[
                { value: 'ssh_exec', label: 'ssh_exec' },
                { value: 'service_manage', label: 'service_manage' },
                { value: 'process_manage', label: 'process_manage' },
                { value: 'ssh_write_file', label: 'ssh_write_file' },
                { value: 'docker_manage', label: 'docker_manage' },
              ]}
            />
          </Form.Item>
          <Form.Item name="reason" label="说明" rules={[{ required: true, message: '请填写说明' }]}>
            <Input placeholder="展示给用户与 Agent 的原因" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

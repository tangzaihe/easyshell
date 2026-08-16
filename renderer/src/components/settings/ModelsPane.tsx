/**
 * 系统设置:LLM 模型列表
 */
import { useEffect, useState } from 'react';
import {
  App as AntApp,
  Alert,
  Button,
  Collapse,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { useLLMStore } from '../../stores';
import { LLMConfigFormValues, LLMConfigRecord } from '../../types';

const PROVIDERS: Array<{ label: string; value: string; baseURL?: string }> = [
  { label: 'OpenAI', value: 'openai', baseURL: 'https://api.openai.com/v1' },
  { label: 'Ollama', value: 'ollama', baseURL: 'http://localhost:11434/v1' },
  { label: 'Anthropic', value: 'anthropic' },
  { label: 'Custom', value: 'custom' },
];

export default function ModelsPane() {
  const { message } = AntApp.useApp();
  const configs = useLLMStore((s) => s.configs);
  const fetchConfigs = useLLMStore((s) => s.fetchConfigs);
  const setToolsProbe = useLLMStore((s) => s.setToolsProbe);
  const toolsProbe = useLLMStore((s) => s.toolsProbe);
  const [form] = Form.useForm<LLMConfigFormValues>();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [probingId, setProbingId] = useState<number | 'active' | null>(null);

  useEffect(() => {
    fetchConfigs();
    setEditingId(null);
    setHasSavedKey(false);
    form.resetFields();
  }, [fetchConfigs, form]);

  const runProbe = async (id?: number) => {
    setProbingId(id ?? 'active');
    try {
      const result = await window.api.llm.probeTools(id);
      setToolsProbe(result);
      if (!result.ok) message.error(result.message);
      else if (result.supportsTools) message.success(result.message);
      else message.warning(result.message);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setProbingId(null);
    }
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    let id = editingId;
    if (editingId) {
      const payload: Partial<LLMConfigFormValues> = { ...values };
      if (!values.apiKey) delete payload.apiKey;
      await window.api.llm.update(editingId, payload);
    } else {
      const created = await window.api.llm.create(values);
      id = created.id;
      if (!useLLMStore.getState().active) {
        await window.api.llm.activate(created.id);
      }
    }
    message.success('已保存');
    setEditingId(null);
    setHasSavedKey(false);
    form.resetFields();
    await fetchConfigs();
    if (id != null) void runProbe(id);
  };

  const handleEdit = (record: LLMConfigRecord) => {
    setEditingId(record.id);
    setHasSavedKey(!!record.apiKey);
    form.setFieldsValue({
      name: record.name,
      provider: record.provider,
      baseURL: record.baseURL,
      apiKey: undefined,
      model: record.model,
      temperature: record.temperature,
      maxTokens: record.maxTokens,
    });
  };

  const handleActivate = async (id: number) => {
    await window.api.llm.activate(id);
    message.success('已激活');
    fetchConfigs();
  };

  const handleDelete = async (record: LLMConfigRecord) => {
    await window.api.llm.delete(record.id);
    message.success('已删除');
    if (editingId === record.id) {
      setEditingId(null);
      form.resetFields();
    }
    fetchConfigs();
  };

  const columns: ColumnsType<LLMConfigRecord> = [
    {
      title: '名称',
      dataIndex: 'name',
      render: (name: string, record) => (
        <Space>
          {name}
          {record.isActive && <Tag>已激活</Tag>}
        </Space>
      ),
    },
    { title: 'Provider', dataIndex: 'provider', width: 90 },
    { title: '模型', dataIndex: 'model', width: 140 },
    {
      title: '操作',
      width: 260,
      render: (_: unknown, record) => (
        <Space>
          {!record.isActive && (
            <Button size="small" type="link" onClick={() => handleActivate(record.id)}>
              激活
            </Button>
          )}
          <Button size="small" type="link" onClick={() => handleEdit(record)}>
            编辑
          </Button>
          <Button
            size="small"
            type="link"
            loading={probingId === record.id}
            onClick={() => void runProbe(record.id)}
          >
            测试工具调用
          </Button>
          <Button size="small" type="link" danger onClick={() => handleDelete(record)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      {toolsProbe && !toolsProbe.supportsTools && (
        <Alert
          type={toolsProbe.ok ? 'warning' : 'error'}
          showIcon
          message={toolsProbe.message}
          style={{ marginBottom: 12 }}
        />
      )}
      <div className="settings-section-label">已有配置</div>
      <Table<LLMConfigRecord>
        rowKey="id"
        columns={columns}
        dataSource={configs}
        size="small"
        pagination={false}
        style={{ marginBottom: 16 }}
        locale={{ emptyText: '暂无 LLM 配置' }}
      />

      <div className="settings-section-label">{editingId ? '编辑配置' : '新建配置'}</div>
      <Form form={form} layout="vertical" size="small" initialValues={{ provider: 'openai' }}>
        <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
          <Input placeholder="如: GPT-4o 生产" />
        </Form.Item>
        <Form.Item name="provider" label="Provider" rules={[{ required: true }]}>
          <Select
            options={PROVIDERS}
            onChange={(v) => {
              const p = PROVIDERS.find((x) => x.value === v);
              if (p?.baseURL) form.setFieldValue('baseURL', p.baseURL);
            }}
          />
        </Form.Item>
        <Form.Item
          name="baseURL"
          label="Base URL"
          rules={[{ required: true, message: '请输入 API 地址' }]}
        >
          <Input placeholder="https://api.openai.com/v1" />
        </Form.Item>
        <Form.Item name="apiKey" label="API Key">
          <Input.Password
            placeholder={hasSavedKey ? '已保存，留空则不修改' : '留空则保存为空'}
          />
        </Form.Item>
        <Form.Item name="model" label="模型" rules={[{ required: true, message: '请输入模型名称' }]}>
          <Input placeholder="gpt-4o / deepseek-chat / llama3" />
        </Form.Item>
        <Collapse
          ghost
          size="small"
          items={[
            {
              key: 'advanced',
              label: '高级选项',
              children: (
                <>
                  <Form.Item name="temperature" label="Temperature" initialValue={0.2}>
                    <InputNumber min={0} max={2} step={0.1} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="maxTokens" label="Max Tokens" initialValue={4096}>
                    <InputNumber min={256} max={128000} step={256} style={{ width: '100%' }} />
                  </Form.Item>
                </>
              ),
            },
          ]}
        />
        <Space>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => void handleSave()}>
            {editingId ? '更新配置' : '新增配置'}
          </Button>
          {editingId && (
            <Button
              onClick={() => {
                setEditingId(null);
                setHasSavedKey(false);
                form.resetFields();
              }}
            >
              取消编辑
            </Button>
          )}
          <Button
            loading={probingId !== null}
            disabled={configs.length === 0 && editingId == null}
            onClick={() => void runProbe(editingId ?? undefined)}
          >
            测试工具调用
          </Button>
        </Space>
      </Form>
    </>
  );
}

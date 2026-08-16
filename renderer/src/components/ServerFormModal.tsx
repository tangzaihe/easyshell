/**
 * 服务器表单弹窗:添加 / 编辑服务器
 */
import { useEffect } from 'react';
import { App as AntApp, Form, Input, InputNumber, Modal, Radio, Alert } from 'antd';
import { useServerStore } from '../stores';
import { ServerFormValues, ServerRecord } from '../types';

interface Props {
  open: boolean;
  initial?: ServerRecord;
  onClose: () => void;
}

export default function ServerFormModal({ open, initial, onClose }: Props) {
  const { message } = AntApp.useApp();
  const fetchServers = useServerStore((s) => s.fetchServers);
  const [form] = Form.useForm<ServerFormValues>();
  const isEdit = !!initial;

  useEffect(() => {
    if (open) {
      if (initial) {
        form.setFieldsValue({
          name: initial.name,
          host: initial.host,
          port: initial.port,
          username: initial.username,
          authType: initial.authType,
          password: initial.password,
          privateKey: initial.privateKey,
          privateKeyPath: initial.privateKeyPath,
          passphrase: initial.passphrase,
          description: initial.description,
          tags: initial.tags,
        });
      } else {
        form.resetFields();
        form.setFieldsValue({ port: 22, authType: 'password' });
      }
    }
  }, [open, initial, form]);

  const authType = Form.useWatch('authType', form);

  const handleOk = async () => {
    const values = await form.validateFields();
    try {
      if (isEdit && initial) {
        await window.api.server.update(initial.name, values);
        message.success('服务器已更新');
      } else {
        await window.api.server.create(values);
        message.success('服务器已添加');
      }
      fetchServers();
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Modal
      title={isEdit ? `编辑服务器 ${initial?.name}` : '添加服务器'}
      open={open}
      onOk={handleOk}
      onCancel={onClose}
      width={520}
    >
      {isEdit && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="若修改主机、端口或认证信息，保存后需重新连接"
        />
      )}
      <Form form={form} layout="vertical" size="small">
        <Form.Item
          name="name"
          label="名称"
          rules={[{ required: true, message: '请输入名称' }]}
        >
          <Input placeholder="如: web-prod-01" />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input placeholder="可选" />
        </Form.Item>
        <Form.Item name="tags" label="标签(逗号分隔)">
          <Input placeholder="prod, web" />
        </Form.Item>
        <Form.Item
          name="host"
          label="主机"
          rules={[{ required: true, message: '请输入主机地址' }]}
        >
          <Input placeholder="192.168.1.10" />
        </Form.Item>
        <Form.Item name="port" label="端口" rules={[{ required: true }]}>
          <InputNumber min={1} max={65535} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name="username"
          label="用户名"
          rules={[{ required: true, message: '请输入用户名' }]}
        >
          <Input placeholder="root" />
        </Form.Item>
        <Form.Item name="authType" label="认证方式" rules={[{ required: true }]}>
          <Radio.Group>
            <Radio.Button value="password">密码</Radio.Button>
            <Radio.Button value="privateKeyPath">密钥文件</Radio.Button>
            <Radio.Button value="privateKey">密钥内容</Radio.Button>
          </Radio.Group>
        </Form.Item>

        {authType === 'password' && (
          <Form.Item name="password" label="密码">
            <Input.Password placeholder="SSH 密码" />
          </Form.Item>
        )}
        {authType === 'privateKeyPath' && (
          <Form.Item
            name="privateKeyPath"
            label="密钥文件路径"
            rules={[{ required: true, message: '请输入密钥文件路径' }]}
          >
            <Input placeholder="~/.ssh/id_rsa" />
          </Form.Item>
        )}
        {authType === 'privateKey' && (
          <Form.Item
            name="privateKey"
            label="私钥内容"
            rules={[{ required: true, message: '请输入私钥内容' }]}
          >
            <Input.TextArea rows={5} placeholder="-----BEGIN RSA PRIVATE KEY-----" />
          </Form.Item>
        )}
        {(authType === 'privateKeyPath' || authType === 'privateKey') && (
          <Form.Item name="passphrase" label="密钥口令">
            <Input.Password placeholder="可选" />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

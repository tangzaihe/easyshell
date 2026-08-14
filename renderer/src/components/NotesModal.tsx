/**
 * 服务器备注弹窗(用户备注 → 服务器长期记忆)
 */
import { useEffect, useState } from 'react';
import { App as AntApp, Input, Modal } from 'antd';
import { ServerRecord } from '../types';

interface Props {
  server: ServerRecord;
  open: boolean;
  onClose: () => void;
}

export default function NotesModal({ server, open, onClose }: Props) {
  const { message } = AntApp.useApp();
  const [value, setValue] = useState('');

  useEffect(() => {
    if (open) {
      window.api.server.getNotes(server.id).then((notes) => setValue(notes ?? ''));
    }
  }, [open, server.id]);

  const handleSave = async () => {
    await window.api.server.saveNotes(server.id, value);
    message.success('备注已保存,Agent 将据此调整操作');
    onClose();
  };

  return (
    <Modal
      title={`服务器备注 — ${server.name}`}
      open={open}
      onOk={handleSave}
      onCancel={onClose}
      width={560}
      okText="保存"
    >
      <Input.TextArea
        value={value}
        rows={8}
        placeholder={
          '记录该服务器的注意事项,如:\n- 生产服务器,不要在业务高峰期重启\n- 磁盘 /var 分区已 90%,需关注\n- 使用 8G 以上内存时先检查\n\n这些备注会作为长期记忆提供给 AI Agent'
        }
        onChange={(e) => setValue(e.target.value)}
      />
    </Modal>
  );
}

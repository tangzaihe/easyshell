/**
 * 系统设置:文件传输（下载目录 / 大小 / 上传格式）
 */
import { useEffect, useState } from 'react';
import { App as AntApp, Button, Input, InputNumber, Select } from 'antd';
import { FolderOpenOutlined, UndoOutlined } from '@ant-design/icons';
import { TransferSettings } from '../../types';
import { useUIStore } from '../../stores';
import {
  HARD_EDITOR_MAX_FILE_SIZE_MB,
  MIN_EDITOR_MAX_FILE_SIZE_MB,
} from '@easyshell/core/types';

export default function TransferPane() {
  const { message } = AntApp.useApp();
  const [cfg, setCfg] = useState<TransferSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const editorMaxFileSizeMB = useUIStore((s) => s.editorMaxFileSizeMB);
  const setEditorMaxFileSizeMB = useUIStore((s) => s.setEditorMaxFileSizeMB);

  const load = async () => {
    const settings = await window.api.settings.get();
    setCfg(settings.transfer);
  };

  useEffect(() => {
    void load();
  }, []);

  const persist = async (
    patch: Partial<{
      downloadRoot: string;
      maxFileSizeMB: number;
      allowedExtensions: string[];
    }>,
  ) => {
    setSaving(true);
    try {
      const next = await window.api.settings.set({ transfer: patch });
      setCfg(next.transfer);
    } catch (err) {
      message.error(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  if (!cfg) return <div className="settings-hint">加载中…</div>;

  return (
    <>
      <div className="settings-section-label">下载目录</div>
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        从服务器拉取的文件保存到：{cfg.downloadRoot}\服务器名\文件名
        {cfg.downloadRootIsDefault ? '（当前为系统默认）' : ''}
      </div>
      <div className="settings-transfer-row">
        <Input value={cfg.downloadRoot} readOnly />
        <Button
          icon={<FolderOpenOutlined />}
          disabled={saving}
          onClick={() => {
            void (async () => {
              const picked = await window.api.settings.pickDirectory();
              if (picked.canceled) return;
              await persist({ downloadRoot: picked.path });
            })();
          }}
        >
          浏览…
        </Button>
        <Button
          icon={<UndoOutlined />}
          disabled={saving || cfg.downloadRootIsDefault}
          onClick={() => void persist({ downloadRoot: '' })}
        >
          恢复默认
        </Button>
      </div>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        单文件大小上限
      </div>
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        上传和下载均生效，范围 1–4096 MB。
      </div>
      <div className="settings-transfer-row">
        <InputNumber
          min={1}
          max={4096}
          value={cfg.maxFileSizeMB}
          disabled={saving}
          onChange={(value) => {
            if (value == null) return;
            void persist({ maxFileSizeMB: value });
          }}
        />
        <span>MB</span>
      </div>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        编辑器打开上限
      </div>
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        在中栏以文本打开远程文件时生效，与上方传输上限独立。范围 {MIN_EDITOR_MAX_FILE_SIZE_MB}–
        {HARD_EDITOR_MAX_FILE_SIZE_MB} MB，默认 10 MB。压缩包/二进制仍不会打开。
      </div>
      <div className="settings-transfer-row">
        <InputNumber
          min={MIN_EDITOR_MAX_FILE_SIZE_MB}
          max={HARD_EDITOR_MAX_FILE_SIZE_MB}
          value={editorMaxFileSizeMB}
          disabled={saving}
          onChange={(value) => {
            if (value == null) return;
            void (async () => {
              setSaving(true);
              try {
                await setEditorMaxFileSizeMB(value);
              } catch (err) {
                message.error(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
              } finally {
                setSaving(false);
              }
            })();
          }}
        />
        <span>MB</span>
      </div>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        允许上传的格式
      </div>
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        仅限制本机 → 远程的上传。留空表示不限制。下载不受此项影响。
      </div>
      <Select
        mode="tags"
        style={{ width: '100%' }}
        placeholder="例如 jar、conf、yml，回车添加"
        tokenSeparators={[',', '，', ' ']}
        value={cfg.allowedExtensions}
        disabled={saving}
        onChange={(value) => void persist({ allowedExtensions: value })}
        open={false}
      />
    </>
  );
}

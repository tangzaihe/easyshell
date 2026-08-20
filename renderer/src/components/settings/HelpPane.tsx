/**
 * 系统设置:帮助 / 关于 / Windows 更新
 */
import { useEffect, useState } from 'react';
import { App as AntApp, Button, Progress, Space } from 'antd';

interface UpdateStatus {
  state: string;
  message: string;
  version?: string;
  percent?: number;
}

export default function HelpPane() {
  const { message } = AntApp.useApp();
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    void window.api.app.getVersion().then(setVersion);
    return window.api.app.onUpdate(setStatus);
  }, []);

  const openGuide = async () => {
    try {
      await window.api.app.openUserGuide();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const checkUpdate = async () => {
    setBusy(true);
    try {
      const next = await window.api.app.checkUpdate();
      setStatus(next);
      if (next.state === 'error') message.warning(next.message);
      else if (next.state === 'not-available') message.success(next.message);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const quitAndInstall = async () => {
    try {
      await window.api.app.quitAndInstall();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const percent = status?.percent;
  const downloaded = status?.state === 'downloaded';

  return (
    <>
      <div className="settings-section-label">关于</div>
      <p className="settings-hint">
        EasyShell {version || '…'} · 个人桌面运维 Copilot，不是堡垒机或 Ansible。
      </p>

      <div className="settings-section-label" style={{ marginTop: 20 }}>
        使用说明
      </div>
      <p className="settings-hint" style={{ marginBottom: 8 }}>
        安装、加机器、确认卡片、sudo 与数据存放位置都写在说明书里。中间终端里自己敲的命令不会被策略拦截。
      </p>
      <Button onClick={() => void openGuide()}>打开使用说明</Button>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        诊断日志
      </div>
      <p className="settings-hint" style={{ marginBottom: 8 }}>
        仅保存在本机，不会上报。熟人遇到崩溃或 Agent 报错时，把日志文件发回即可排查。
      </p>
      <Button
        onClick={() => {
          void window.api.app.openLogs().catch((err: unknown) => {
            message.error(err instanceof Error ? err.message : String(err));
          });
        }}
      >
        打开日志目录
      </Button>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        更新
      </div>
      <p className="settings-hint" style={{ marginBottom: 8 }}>
        仅打包后的 Windows 安装包会检查 GitHub Releases。开发模式不检查。SNAPSHOT
        版本会跟随后续预发布；正式版不会被拉到 SNAPSHOT。
      </p>
      <Space wrap>
        <Button loading={busy} onClick={() => void checkUpdate()}>
          检查更新
        </Button>
        {downloaded && (
          <Button type="primary" onClick={() => void quitAndInstall()}>
            退出并安装
          </Button>
        )}
      </Space>
      {status?.message && (
        <div className="settings-hint" style={{ marginTop: 8 }}>
          {status.message}
        </div>
      )}
      {status?.state === 'downloading' && typeof percent === 'number' && (
        <Progress percent={Math.round(percent)} size="small" style={{ marginTop: 8, maxWidth: 360 }} />
      )}
    </>
  );
}

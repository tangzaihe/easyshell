/**
 * 系统设置:外观
 */
import { Radio, Slider, Typography } from 'antd';
import { useUIStore } from '../../stores';
import { ThemePreference } from '../../types';

export default function AppearancePane() {
  const themePreference = useUIStore((s) => s.themePreference);
  const fontSize = useUIStore((s) => s.fontSize);
  const setThemePreference = useUIStore((s) => s.setThemePreference);

  return (
    <>
      <div className="settings-section-label">主题</div>
      <Radio.Group
        value={themePreference}
        onChange={(e) => void setThemePreference(e.target.value as ThemePreference)}
        optionType="button"
        buttonStyle="solid"
      >
        <Radio.Button value="light">浅色</Radio.Button>
        <Radio.Button value="dark">深色</Radio.Button>
        <Radio.Button value="system">跟随系统</Radio.Button>
      </Radio.Group>
      <div className="settings-hint" style={{ marginTop: 8 }}>
        跟随系统时，将随操作系统浅色/深色外观自动切换。
      </div>

      <div className="settings-section-label" style={{ marginTop: 24 }}>
        字体大小
      </div>
      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
        即将支持
      </Typography.Text>
      <div className="settings-font-row">
        <span>界面字体</span>
        <Slider disabled min={12} max={18} value={fontSize} style={{ flex: 1 }} />
        <span>{fontSize}px</span>
      </div>
      <div className="settings-font-row">
        <span>终端字体</span>
        <Slider disabled min={12} max={18} value={13} style={{ flex: 1 }} />
        <span>13px</span>
      </div>
    </>
  );
}

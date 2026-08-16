/**
 * 系统设置:外观
 */
import { Radio, Slider } from 'antd';
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '@easyshell/core/types';
import { useUIStore } from '../../stores';
import { ThemePreference } from '../../types';

export default function AppearancePane() {
  const themePreference = useUIStore((s) => s.themePreference);
  const fontSize = useUIStore((s) => s.fontSize);
  const terminalFontSize = useUIStore((s) => s.terminalFontSize);
  const setThemePreference = useUIStore((s) => s.setThemePreference);
  const setFontSize = useUIStore((s) => s.setFontSize);
  const setTerminalFontSize = useUIStore((s) => s.setTerminalFontSize);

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
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        界面字体作用于列表、对话和设置；终端字体作用于 SSH、远程文件和代码块。拖动即可预览，松手后保存。
      </div>
      <div className="settings-font-row">
        <span>界面字体</span>
        <Slider
          min={FONT_SIZE_MIN}
          max={FONT_SIZE_MAX}
          value={fontSize}
          style={{ flex: 1 }}
          onChange={(value) => void setFontSize(value, false)}
          onChangeComplete={(value) => void setFontSize(value, true)}
        />
        <span>{fontSize}px</span>
      </div>
      <div className="settings-font-row">
        <span>终端字体</span>
        <Slider
          min={FONT_SIZE_MIN}
          max={FONT_SIZE_MAX}
          value={terminalFontSize}
          style={{ flex: 1 }}
          onChange={(value) => void setTerminalFontSize(value, false)}
          onChangeComplete={(value) => void setTerminalFontSize(value, true)}
        />
        <span>{terminalFontSize}px</span>
      </div>
    </>
  );
}

/**
 * 系统设置: Agent（迭代上限等）
 */
import { useEffect, useState } from 'react';
import { App as AntApp, InputNumber } from 'antd';
import {
  DEFAULT_MAX_ITERATIONS,
  MAX_MAX_ITERATIONS,
  MIN_MAX_ITERATIONS,
} from '@easyshell/core/agent/constants';
import { AgentSettings } from '../../types';

export default function AgentPane() {
  const { message } = AntApp.useApp();
  const [cfg, setCfg] = useState<AgentSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const settings = await window.api.settings.get();
      setCfg(settings.agent);
    })();
  }, []);

  const persist = async (maxIterations: number) => {
    setSaving(true);
    try {
      const next = await window.api.settings.set({ agent: { maxIterations } });
      setCfg(next.agent);
      message.success('已保存');
    } catch (err) {
      message.error(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  if (!cfg) return <div className="settings-hint">加载中…</div>;

  return (
    <>
      <div className="settings-section-label">工具调用轮次</div>
      <div className="settings-hint" style={{ marginBottom: 8 }}>
        单轮对话里 Agent 连续调用工具的上限。复杂排查可适当调高；达到上限后会汇总进度，回复「继续」可从断点接着做。默认{' '}
        {DEFAULT_MAX_ITERATIONS}，范围 {MIN_MAX_ITERATIONS}–{MAX_MAX_ITERATIONS}。
      </div>
      <div className="settings-transfer-row">
        <span>最大迭代次数</span>
        <InputNumber
          min={MIN_MAX_ITERATIONS}
          max={MAX_MAX_ITERATIONS}
          value={cfg.maxIterations}
          disabled={saving}
          onChange={(value) => {
            if (value == null) return;
            setCfg({ maxIterations: value });
            void persist(value);
          }}
        />
      </div>
    </>
  );
}

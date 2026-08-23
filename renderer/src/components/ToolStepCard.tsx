/**
 * 工具步骤卡：默认折叠，展开后展示截断输出
 */
import { DownOutlined, RightOutlined, RobotOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import {
  formatDurationMs,
  previewToolOutput,
  privilegeLabel,
  ToolTimelineStep,
} from '@easyshell/core/chat/tool-timeline';

interface Props {
  step: ToolTimelineStep;
  expanded: boolean;
  onToggle: () => void;
  waitingConfirm?: boolean;
}

export default function ToolStepCard({ step, expanded, onToggle, waitingConfirm }: Props) {
  const priv = privilegeLabel(step.privilege);
  const status = step.pending
    ? waitingConfirm
      ? '待确认…'
      : '执行中…'
    : step.success
      ? `✔ ${formatDurationMs(step.durationMs)}`.trim()
      : '✘ 失败';
  const body = previewToolOutput(
    [step.output, step.error].filter(Boolean).join('\n') || '(无输出)',
  );
  const headline = step.purpose || step.summary;

  return (
    <div className={`tool-card${step.pending ? ' pending' : ''}${step.success === false ? ' failed' : ''}`}>
      <div className="tool-card-header" onClick={onToggle}>
        <Tooltip title="工具调用">
          <RobotOutlined style={{ color: 'var(--accent)' }} />
        </Tooltip>
        <span className="tool-card-name">{step.tool}</span>
        {headline ? (
          <span
            className={step.purpose ? 'tool-card-purpose' : 'tool-card-summary'}
            title={headline}
          >
            {headline}
          </span>
        ) : null}
        {priv ? <span className="tool-card-badge">{priv}</span> : null}
        <span className="tool-card-status">{status}</span>
        {expanded ? <DownOutlined style={{ fontSize: 10 }} /> : <RightOutlined style={{ fontSize: 10 }} />}
      </div>
      {expanded && (
        <div className="tool-card-body">
          {step.purpose && step.summary && step.summary !== step.purpose ? (
            <div className="tool-card-args" title={step.summary}>
              命令: {step.summary}
            </div>
          ) : null}
          {Object.keys(step.args).length > 0 && (
            <div className="tool-card-args">{JSON.stringify(step.args, null, 2)}</div>
          )}
          <div className={step.success === false ? 'tool-card-output fail' : 'tool-card-output'}>
            {body.text}
          </div>
        </div>
      )}
    </div>
  );
}

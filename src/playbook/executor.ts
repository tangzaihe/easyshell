/**
 * Playbook 执行器
 * YAML 格式的自动化运维流程编排,将多个工具调用编排为可重复执行的流程
 * 支持模板变量替换 {{var}}、错误策略(abort/continue/retry)
 */
import * as fs from 'fs';
import YAML from 'yaml';
import { Playbook, PlaybookStep, ToolContext, ToolResult } from '../types';
import { toolRegistry } from '../tools/registry';

export interface PlaybookCallbacks {
  onStepStart?: (step: PlaybookStep, index: number) => void;
  onStepComplete?: (step: PlaybookStep, index: number, result: ToolResult) => void;
  onStepFailed?: (step: PlaybookStep, index: number, result: ToolResult) => void;
}

export interface StepExecution {
  step: PlaybookStep;
  index: number;
  result: ToolResult;
}

export interface PlaybookResult {
  success: boolean;
  playbook: string;
  stepResults: StepExecution[];
  abortReason?: string;
}

/** 从 YAML 文件加载 Playbook */
export function loadPlaybook(filePath: string): Playbook {
  const content = fs.readFileSync(filePath, 'utf-8');
  const parsed = YAML.parse(content);
  return normalizePlaybook(parsed);
}

/** 从 YAML 字符串解析 Playbook */
export function parsePlaybook(content: string): Playbook {
  const parsed = YAML.parse(content);
  return normalizePlaybook(parsed);
}

function normalizePlaybook(raw: unknown): Playbook {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Playbook 内容为空');
  }
  const obj = raw as Record<string, unknown>;
  if (!obj.name) throw new Error('Playbook 缺少 name 字段');
  if (!Array.isArray(obj.steps)) throw new Error('Playbook 缺少 steps 数组');
  return obj as unknown as Playbook;
}

/**
 * 执行 Playbook
 * @param playbook  Playbook 定义
 * @param context   工具执行上下文(server, sshManager, 模板变量等)
 * @param callbacks 步骤回调
 */
export async function executePlaybook(
  playbook: Playbook,
  context: ToolContext,
  callbacks?: PlaybookCallbacks,
): Promise<PlaybookResult> {
  const stepResults: StepExecution[] = [];

  for (let i = 0; i < playbook.steps.length; i++) {
    const step = playbook.steps[i];
    callbacks?.onStepStart?.(step, i);

    const args = renderTemplate(step.args ?? {}, context);
    let result = await toolRegistry.execute(step.tool, args, context);

    if (!result.success) {
      const strategy = step.onError ?? 'abort';
      if (strategy === 'retry') {
        const retries = step.retries ?? 1;
        for (let r = 0; r < retries && !result.success; r++) {
          result = await toolRegistry.execute(step.tool, args, context);
        }
      }
    }

    if (result.success) {
      callbacks?.onStepComplete?.(step, i, result);
      stepResults.push({ step, index: i, result });
    } else {
      callbacks?.onStepFailed?.(step, i, result);
      stepResults.push({ step, index: i, result });
      const strategy = step.onError ?? 'abort';
      if (strategy === 'abort') {
        return {
          success: false,
          playbook: playbook.name,
          stepResults,
          abortReason: `步骤 "${step.name || step.tool}" 失败: ${result.error ?? '未知错误'}`,
        };
      }
      // continue:继续下一步
    }
  }

  return { success: true, playbook: playbook.name, stepResults };
}

/**
 * 模板变量替换 {{var}} → 实际值
 * 变量来源优先级:context 自定义字段 > context.server 属性
 */
export function renderTemplate(
  args: Record<string, unknown>,
  context: ToolContext,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      out[key] = value.replace(/\{\{\s*(\w[\w.-]*)\s*\}\}/g, (_match, varName: string) => {
        const resolved = resolveTemplateVar(varName, context);
        return resolved !== undefined ? String(resolved) : `{{${varName}}}`;
      });
    } else {
      out[key] = value;
    }
  }
  return out;
}

function resolveTemplateVar(varName: string, context: ToolContext): unknown {
  if (context[varName] !== undefined) return context[varName];
  const server = context.server as Record<string, unknown> | undefined;
  if (server && server[varName] !== undefined) return server[varName];
  const ssh = (context.server?.ssh ?? {}) as Record<string, unknown>;
  if (ssh[varName] !== undefined) return ssh[varName];
  return undefined;
}

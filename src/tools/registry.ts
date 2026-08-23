/**
 * 工具注册表(全局单例)
 * 提供工具的注册、查询、批量注册与安全执行(异常自动捕获)
 * 执行前经 CommandPolicyGate：deny 硬拦截，confirm 等人批准
 */
import { randomUUID } from 'crypto';
import {
  evaluatePolicyStrict,
  formatConfirmError,
  formatDenyError,
  waitForConfirm,
  detectPrivilegeNeed,
  formatPrivilegeUnavailable,
  isPrivilegeFailure,
  privilegeNeedFromFailure,
  privilegeResultToToolResult,
  waitForPrivilege,
} from '../safety';
import {
  ConfirmAction,
  PrivilegeHandoffRequest,
  PrivilegeHandoffResult,
  RegisteredTool,
  ToolContext,
  ToolDefinition,
  ToolExecutor,
  ToolResult,
} from '../types';
import { injectPurposeParam, stripToolPurpose } from '../chat/tool-purpose';

export interface ToolRegistration {
  definition: ToolDefinition;
  executor: ToolExecutor;
}

class ToolRegistry {
  private tools = new Map<string, RegisteredTool>();

  register(name: string, definition: ToolDefinition, executor: ToolExecutor): void {
    if (this.tools.has(name)) {
      throw new Error(`工具 ${name} 已存在,请勿重复注册`);
    }
    this.tools.set(name, { definition, executor });
  }

  registerAll(entries: ToolRegistration[]): void {
    for (const entry of entries) {
      this.register(entry.definition.name, entry.definition, entry.executor);
    }
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  getDefinitions(): ToolDefinition[] {
    return [...this.tools.values()].map((t) => this.definitionForLlm(t.definition));
  }

  getDefinitionsFiltered(names?: string[]): ToolDefinition[] {
    if (!names || names.length === 0) return this.getDefinitions();
    return this.getDefinitions().filter((d) => names.includes(d.name));
  }

  private definitionForLlm(def: ToolDefinition): ToolDefinition {
    return {
      ...def,
      parameters: injectPurposeParam(def.parameters),
    };
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  list(): string[] {
    return [...this.tools.keys()];
  }

  /** 清空注册表(仅供自动化测试隔离用例) */
  reset(): void {
    this.tools.clear();
  }

  /** 执行工具；deny 硬拦截，confirm 需批准后再跑 executor */
  async execute(
    name: string,
    args: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { success: false, error: `未知工具: ${name}` };
    }

    // purpose 仅给用户审查，不参与策略匹配与 executor
    const execArgs = stripToolPurpose(args);
    const decision = evaluatePolicyStrict(name, execArgs);
    if (decision.level === 'deny') {
      return {
        success: false,
        error: formatDenyError(decision),
        data: {
          blocked: true,
          ruleId: decision.ruleId,
          level: 'deny',
          reason: decision.reason,
          matchedCommand: decision.matchedCommand,
        },
      };
    }

    if (decision.level === 'confirm') {
      const action = await this.resolveConfirm(name, execArgs, decision, context);
      if (action !== 'approve') {
        const kind = action === 'timeout' ? 'timeout' : 'deny';
        return {
          success: false,
          error: formatConfirmError(decision, kind),
          data: {
            blocked: true,
            ruleId: decision.ruleId,
            level: 'confirm',
            confirm: action === 'timeout' ? 'timeout' : 'denied',
            reason: decision.reason,
            matchedCommand: decision.matchedCommand,
          },
        };
      }
    }

    const proactive = detectPrivilegeNeed(name, execArgs);
    if (proactive) {
      return this.resolvePrivilege(name, execArgs, proactive, context);
    }

    try {
      const result = await tool.executor(execArgs, context);
      if (isPrivilegeFailure(result)) {
        const reactive = privilegeNeedFromFailure(name, execArgs);
        if (reactive) {
          return this.resolvePrivilege(name, execArgs, reactive, context);
        }
      }
      if (decision.level === 'confirm') {
        return {
          ...result,
          data: {
            ...(typeof result.data === 'object' && result.data ? result.data : {}),
            decision: 'confirm',
            confirm: 'approved',
            ruleId: decision.ruleId,
          },
        };
      }
      return result;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async resolvePrivilege(
    name: string,
    _args: Record<string, unknown>,
    need: { command: string; reason: string; source: 'sudo' | 'permission_denied' },
    context: ToolContext,
  ): Promise<ToolResult> {
    const handler = context.onPrivilegeHandoff;
    if (!handler) {
      return formatPrivilegeUnavailable(need.command);
    }
    const req: PrivilegeHandoffRequest = {
      id: randomUUID(),
      tool: name,
      command: need.command,
      reason: need.reason,
      source: need.source,
      stageWrite:
        name === 'ssh_write_file'
          ? {
              destPath: String(_args.path ?? '').trim(),
              content: String(_args.content ?? ''),
            }
          : undefined,
    };
    const handed: PrivilegeHandoffResult = await waitForPrivilege(handler, req);
    return privilegeResultToToolResult(need.command, handed);
  }

  private async resolveConfirm(
    name: string,
    args: Record<string, unknown>,
    decision: { ruleId?: string; reason?: string },
    context: ToolContext,
  ): Promise<ConfirmAction> {
    const handler = context.onConfirmRequired;
    if (!handler) return 'deny';
    return waitForConfirm(
      handler,
      {
        id: randomUUID(),
        tool: name,
        args,
        ruleId: decision.ruleId ?? 'confirm',
        reason: decision.reason ?? '高危操作，需要确认',
        risk: 'confirm',
      },
      context.confirmTimeoutMs,
    );
  }
}

export const toolRegistry = new ToolRegistry();

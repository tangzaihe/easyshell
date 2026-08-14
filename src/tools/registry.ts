/**
 * 工具注册表(全局单例)
 * 提供工具的注册、查询、批量注册与安全执行(异常自动捕获)
 * 执行前经 CommandPolicyGate 拦截 deny 黑名单
 */
import { evaluatePolicy, formatDenyError } from '../safety';
import {
  RegisteredTool,
  ToolContext,
  ToolDefinition,
  ToolExecutor,
  ToolResult,
} from '../types';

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
    return [...this.tools.values()].map((t) => t.definition);
  }

  getDefinitionsFiltered(names?: string[]): ToolDefinition[] {
    if (!names || names.length === 0) return this.getDefinitions();
    return this.getDefinitions().filter((d) => names.includes(d.name));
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

  /** 执行工具,异常自动捕获为失败结果；deny 黑名单在 executor 之前硬拦截 */
  async execute(
    name: string,
    args: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { success: false, error: `未知工具: ${name}` };
    }

    const decision = evaluatePolicy(name, args);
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

    try {
      return await tool.executor(args, context);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const toolRegistry = new ToolRegistry();

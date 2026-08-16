#!/usr/bin/env node
/**
 * EasyShell CLI 入口
 * 命令:
 *   easyshell [question]                交互式终端(或单次提问)
 *   easyshell playbook <path>           执行 Playbook
 *   easyshell servers                   列出已配置服务器
 */
import * as readline from 'readline';
import chalk from 'chalk';
import { Command } from 'commander';
import { loadConfig, findServer } from '../config/loader';
import { SSHPool } from '../ssh/manager';
import { AgentEngine } from '../agent/engine';
import { registerSSHTools } from '../tools/ssh-tools';
import { registerDiagnosticsTools } from '../tools/diagnostics';
import { loadPlaybook, executePlaybook } from '../playbook/executor';
import { LLMConfig, ServerProfile, SmartShellConfig, ConfirmAction, ConfirmRequest } from '../types';

registerSSHTools();
registerDiagnosticsTools();

const VERSION = '0.2.0';

const confirmRl: { current?: readline.Interface } = {};

function safetyAssumeYes(): boolean {
  return process.env.EASYSHELL_SAFETY_ASSUME_YES === '1';
}

async function askConfirm(req: ConfirmRequest): Promise<ConfirmAction> {
  if (safetyAssumeYes()) return 'approve';
  const prompt = chalk.yellow(
    `\n⚠ 高危操作 [${req.ruleId}]\n  ${req.reason}\n  ${req.tool} ${JSON.stringify(req.args)}\n  批准执行? [y/N] `,
  );
  if (confirmRl.current) {
    const answer = await new Promise<string>((resolve) => {
      confirmRl.current!.question(prompt, resolve);
    });
    return /^\s*y(es)?\s*$/i.test(answer) ? 'approve' : 'deny';
  }
  if (!process.stdin.isTTY) {
    console.error(chalk.red(`高危操作需要确认但当前非交互终端,已拒绝 [${req.ruleId}]`));
    return 'deny';
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>((resolve) => {
      rl.question(prompt, resolve);
    });
    return /^\s*y(es)?\s*$/i.test(answer) ? 'approve' : 'deny';
  } finally {
    rl.close();
  }
}

interface InteractiveOptions {
  config?: string;
  server?: string;
  tool?: string[];
  model?: string;
}

function selectServer(
  config: SmartShellConfig,
  query?: string,
): ServerProfile | undefined {
  if (query) {
    const server = findServer(config, query);
    if (!server) {
      console.error(
        chalk.yellow(`警告: 未找到服务器 "${query}",将在未绑定服务器状态下运行`),
      );
    }
    return server;
  }
  if (config.servers.length === 1) return config.servers[0];
  return undefined;
}

function buildLLMConfig(config: SmartShellConfig, model?: string): LLMConfig {
  const llm = { ...config.llm };
  if (model) llm.model = model;
  if (!llm.apiKey) {
    console.error(
      chalk.red('LLM API Key 未配置,请设置 easyshell.config.yaml 的 llm.apiKey 或环境变量 EASYSHELL_LLM_API_KEY'),
    );
    process.exit(1);
  }
  return llm;
}

async function interactive(
  question: string | undefined,
  options: InteractiveOptions,
): Promise<void> {
  const config = loadConfig(options.config);
  const llm = buildLLMConfig(config, options.model);
  const pool = new SSHPool();
  const server = selectServer(config, options.server);

  let sshManager;
  if (server) {
    const mgr = pool.acquire(server.ssh);
    try {
      await mgr.connect();
      console.log(
        chalk.green(`✔ 已连接服务器 ${server.name} (${server.ssh.host}:${server.ssh.port || 22})`),
      );
    } catch (err) {
      console.error(
        chalk.red(`✘ 连接服务器失败: ${err instanceof Error ? err.message : String(err)}`),
      );
      process.exit(1);
    }
    sshManager = mgr;
  }

  const engine = new AgentEngine(
    llm,
    {
      maxIterations: config.maxIterations,
      systemPrompt: config.systemPrompt || undefined,
      tools: options.tool && options.tool.length > 0 ? options.tool : config.defaultTools,
      onThinking: (iteration) => {
        console.log(chalk.gray(`\n[思考 ${iteration}]`));
      },
      onToolCall: (tool, args) => {
        console.log(chalk.cyan(`\n▶ 调用工具: ${tool}`));
        if (Object.keys(args).length > 0) {
          console.log(chalk.gray(`  ${JSON.stringify(args)}`));
        }
      },
      onToolResult: (tool, result, _args, durationMs) => {
        if (result.success) {
          console.log(chalk.green(`✔ 工具完成: ${tool} (${durationMs}ms)`));
        } else {
          console.log(chalk.red(`✘ 工具失败: ${tool} — ${result.error ?? '未知错误'}`));
        }
      },
      onAssistantMessage: (content) => {
        console.log(chalk.green(`\n${content}`));
      },
      onConfirmRequired: askConfirm,
    },
    { server, sshManager, safetyAssumeYes: safetyAssumeYes() },
  );

  if (question) {
    try {
      await engine.run(question);
    } catch (err) {
      console.error(chalk.red(`\n执行出错: ${err instanceof Error ? err.message : String(err)}`));
      process.exitCode = 1;
    } finally {
      pool.closeAll();
    }
    return;
  }

  startRepl(engine, pool, server);
}

function startRepl(
  engine: AgentEngine,
  pool: SSHPool,
  server: ServerProfile | undefined,
): void {
  const prompt = chalk.blue(`easyshell${server ? `@${server.name}` : ''}> `);
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt,
    terminal: true,
  });

  const shutdown = () => {
    pool.closeAll();
    rl.close();
    process.exit(0);
  };

  console.log(chalk.blue('\nEasyShell 交互终端(输入 help 查看帮助,exit 退出)'));
  rl.prompt();

  confirmRl.current = rl;

  rl.on('line', async (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }
    if (['exit', 'quit', 'q'].includes(input.toLowerCase())) {
      shutdown();
      return;
    }
    if (input === 'help') {
      printHelp(server);
      rl.prompt();
      return;
    }
    try {
      await engine.run(input);
    } catch (err) {
      console.error(
        chalk.red(`\n执行出错: ${err instanceof Error ? err.message : String(err)}`),
      );
    }
    rl.prompt();
  });

  rl.on('close', () => {
    pool.closeAll();
    process.exit(0);
  });
}

function printHelp(server: ServerProfile | undefined): void {
  console.log(chalk.gray(`
可用命令:
  <任意自然语言>   向 Agent 描述运维需求
  exit / quit / q  退出
  help             显示本帮助
${server ? `当前服务器: ${server.name} (${server.ssh.host}:${server.ssh.port || 22})` : '当前未绑定服务器(可用 --server 指定)'}`));
}

async function runPlaybook(playbookPath: string): Promise<void> {
  const options = program.opts() as { config?: string; server?: string };
  const config = loadConfig(options.config);
  const server = selectServer(config, options.server);
  if (!server) {
    console.error(chalk.red('执行 Playbook 需要指定服务器(--server <名称或标签>)'));
    process.exit(1);
  }

  const pool = new SSHPool();
  const mgr = pool.acquire(server.ssh);
  try {
    await mgr.connect();
  } catch (err) {
    console.error(chalk.red(`✘ 连接服务器失败: ${err instanceof Error ? err.message : String(err)}`));
    process.exit(1);
  }

  const playbook = loadPlaybook(playbookPath);
  console.log(chalk.blue(`\n执行 Playbook: ${playbook.name}`));
  if (playbook.description) console.log(chalk.gray(playbook.description));

  const result = await executePlaybook(
    playbook,
    {
      server,
      sshManager: mgr,
      configPath: options.config,
      safetyAssumeYes: safetyAssumeYes(),
      onConfirmRequired: askConfirm,
    },
    {
      onStepStart: (step, index) => {
        console.log(chalk.cyan(`\n[${index + 1}/${playbook.steps.length}] ${step.name || step.tool}`));
      },
      onStepComplete: (_step, _index, stepResult) => {
        if (stepResult.success) {
          console.log(chalk.green(`  ✔ 成功`));
        }
      },
      onStepFailed: (_step, _index, stepResult) => {
        console.log(chalk.red(`  ✘ 失败: ${stepResult.error ?? '未知错误'}`));
      },
    },
  );

  pool.closeAll();

  if (result.success) {
    console.log(chalk.green(`\nPlaybook 执行完成 ✔`));
  } else {
    console.log(chalk.red(`\nPlaybook 执行中止: ${result.abortReason ?? '未知原因'}`));
    process.exitCode = 1;
  }
}

async function listServers(): Promise<void> {
  const options = program.opts() as { config?: string };
  const config = loadConfig(options.config);
  if (config.servers.length === 0) {
    console.log(chalk.gray('尚未配置任何服务器'));
    return;
  }
  console.log(chalk.blue(`\n已配置服务器(${config.servers.length}):`));
  for (const s of config.servers) {
    const tags = s.tags?.length ? ` [${s.tags.join(', ')}]` : '';
    const desc = s.description ? ` — ${s.description}` : '';
    console.log(
      `  ${chalk.green(s.name)}${chalk.gray(tags)}${chalk.gray(`\n    ${s.ssh.host}:${s.ssh.port || 22} (${s.ssh.username})`)}${desc}`,
    );
  }
}

const program = new Command()
  .name('easyshell')
  .version(VERSION)
  .description('LLM 驱动的智能服务器运维 Agent')
  .option('-c, --config <path>', '配置文件路径')
  .option('-s, --server <name>', '目标服务器名称或标签')
  .option('-t, --tool <tool>', '限定可用工具(可多次)', (v, prev) => prev.concat(v), [] as string[])
  .option('-m, --model <model>', '指定 LLM 模型')
  .argument('[question]', '直接提问(单次执行,非交互)')
  .action((question, options) => interactive(question, options));

program
  .command('playbook <path>')
  .description('执行 Playbook 自动化运维流程(全局 -c/-s 选项置于命令前)')
  .action(runPlaybook);

program
  .command('servers')
  .description('列出已配置服务器(全局 -c 选项置于命令前)')
  .action(listServers);

program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red(`CLI 错误: ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
});

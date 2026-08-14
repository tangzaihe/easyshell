/**
 * 测试用 Mock SSH —— 覆盖核心场景,无需真实网络
 */
import { SSHManager } from '../../src/types';

export interface MockSSHOptions {
  /** command 子串 → 返回内容;未命中用 defaultStdout */
  execMap?: Record<string, { code?: number; stdout?: string; stderr?: string }>;
  defaultStdout?: string;
  defaultCode?: number;
  files?: Record<string, string>;
  connectError?: Error;
}

export class MockSSHManager implements SSHManager {
  connectCalls = 0;
  execCalls: string[] = [];
  private connected = false;
  private opts: Required<
    Pick<MockSSHOptions, 'defaultStdout' | 'defaultCode'>
  > &
    MockSSHOptions;

  constructor(opts: MockSSHOptions = {}) {
    this.opts = {
      defaultStdout: opts.defaultStdout ?? 'ok',
      defaultCode: opts.defaultCode ?? 0,
      ...opts,
    };
  }

  async connect(): Promise<void> {
    this.connectCalls += 1;
    if (this.opts.connectError) throw this.opts.connectError;
    this.connected = true;
  }

  async exec(
    command: string,
    _options?: { cwd?: string; timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    this.execCalls.push(command);
    const map = this.opts.execMap ?? {};
    for (const [key, val] of Object.entries(map)) {
      if (command.includes(key)) {
        return {
          code: val.code ?? 0,
          stdout: val.stdout ?? '',
          stderr: val.stderr ?? '',
        };
      }
    }
    return {
      code: this.opts.defaultCode,
      stdout: this.opts.defaultStdout,
      stderr: '',
    };
  }

  async upload(_localPath: string, _remotePath: string): Promise<void> {
    /* no-op */
  }

  async download(_remotePath: string, _localPath: string): Promise<void> {
    /* no-op */
  }

  async readFile(remotePath: string): Promise<string> {
    const content = this.opts.files?.[remotePath];
    if (content === undefined) throw new Error(`文件不存在: ${remotePath}`);
    return content;
  }

  async writeFile(remotePath: string, content: string, _mode?: number): Promise<void> {
    if (!this.opts.files) this.opts.files = {};
    this.opts.files[remotePath] = content;
  }

  async exists(remotePath: string): Promise<boolean> {
    return this.opts.files?.[remotePath] !== undefined;
  }

  disconnect(): void {
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }
}

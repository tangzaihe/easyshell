/**
 * 测试用 Mock SSH —— 覆盖核心场景,无需真实网络
 */
import * as fs from 'fs';
import * as path from 'path';
import { RemoteStat, SSHManager, TransferIoOptions } from '../../src/types';

export interface MockSSHOptions {
  /** command 子串 → 返回内容;未命中用 defaultStdout */
  execMap?: Record<string, { code?: number; stdout?: string; stderr?: string }>;
  defaultStdout?: string;
  defaultCode?: number;
  files?: Record<string, string>;
  directories?: string[];
  connectError?: Error;
  writeError?: Error;
}

export class MockSSHManager implements SSHManager {
  connectCalls = 0;
  execCalls: string[] = [];
  uploads: Array<{ localPath: string; remotePath: string }> = [];
  downloads: Array<{ remotePath: string; localPath: string }> = [];
  private connected = false;
  private opts: Required<Pick<MockSSHOptions, 'defaultStdout' | 'defaultCode'>> & MockSSHOptions;
  private dirSet: Set<string>;

  constructor(opts: MockSSHOptions = {}) {
    this.opts = {
      defaultStdout: opts.defaultStdout ?? 'ok',
      defaultCode: opts.defaultCode ?? 0,
      ...opts,
    };
    this.dirSet = new Set(opts.directories ?? []);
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

  async upload(localPath: string, remotePath: string, opts?: TransferIoOptions): Promise<void> {
    if (opts?.signal?.aborted) throw new Error('已取消');
    this.uploads.push({ localPath, remotePath });
    if (!this.opts.files) this.opts.files = {};
    this.opts.files[remotePath] = `[uploaded:${localPath}]`;
    opts?.onProgress?.(1, 1);
  }

  async download(remotePath: string, localPath: string, opts?: TransferIoOptions): Promise<void> {
    if (opts?.signal?.aborted) throw new Error('已取消');
    const content = this.opts.files?.[remotePath];
    if (content === undefined) throw new Error(`文件不存在: ${remotePath}`);
    this.downloads.push({ remotePath, localPath });
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, content);
    opts?.onProgress?.(content.length, content.length);
  }

  async readFile(remotePath: string): Promise<string> {
    const content = this.opts.files?.[remotePath];
    if (content === undefined) throw new Error(`文件不存在: ${remotePath}`);
    return content;
  }

  async writeFile(remotePath: string, content: string, _mode?: number): Promise<void> {
    if (this.opts.writeError) throw this.opts.writeError;
    if (!this.opts.files) this.opts.files = {};
    this.opts.files[remotePath] = content;
  }

  async exists(remotePath: string): Promise<boolean> {
    return (await this.stat(remotePath)) != null;
  }

  async stat(remotePath: string): Promise<RemoteStat | null> {
    const normalized = remotePath.replace(/\/+$/, '') || '/';
    if (this.dirSet.has(remotePath) || this.dirSet.has(normalized)) {
      return { isDirectory: true, size: 0 };
    }
    const content = this.opts.files?.[remotePath] ?? this.opts.files?.[normalized];
    if (content === undefined) return null;
    return { isDirectory: false, size: content.length };
  }

  disconnect(): void {
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }
}

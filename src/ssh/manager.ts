/**
 * SSH/SFTP 连接管理(基于 ssh2)
 * - SSHConnectionManager:单条连接的所有操作
 * - SSHPool:按 host:port:username 维度缓存连接的连接池
 */
import * as fs from 'fs';
import * as path from 'path';
import { Client, ClientChannel, ConnectConfig, SFTPWrapper } from 'ssh2';
import { SSHConfig, SSHManager } from '../types';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  timeout?: number;
}

export class SSHConnectionManager implements SSHManager {
  private config: SSHConfig;
  private client: Client | null = null;
  private sftp: SFTPWrapper | null = null;
  private connected = false;

  constructor(config: SSHConfig) {
    this.config = config;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getConfig(): SSHConfig {
    return this.config;
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    const connectConfig = this.buildConnectConfig();
    const client = new Client();
    await new Promise<void>((resolve, reject) => {
      client.on('ready', () => resolve());
      client.on('error', (err) => reject(err));
      client.connect(connectConfig);
    });
    this.client = client;
    this.connected = true;
  }

  /**
   * 认证方式优先级:privateKey > privateKeyPath > password
   */
  private buildConnectConfig(): ConnectConfig {
    const { host, port, username, password, privateKey, privateKeyPath, passphrase } =
      this.config;
    const cfg: ConnectConfig = {
      host,
      port: port || 22,
      username,
      readyTimeout: 30_000,
    };
    if (privateKey) {
      cfg.privateKey = privateKey;
    } else if (privateKeyPath) {
      const resolved = privateKeyPath.replace(/^~/, homeDir());
      cfg.privateKey = fs.readFileSync(resolved, 'utf-8');
    } else if (password) {
      cfg.password = password;
    }
    if (passphrase) {
      cfg.passphrase = passphrase;
    }
    return cfg;
  }

  async exec(command: string, options?: ExecOptions): Promise<ExecResult> {
    await this.connect();
    if (!this.client) throw new Error('SSH 连接未建立');
    const timeout = options?.timeout ?? 30_000;
    const fullCommand = options?.cwd ? `cd "${options.cwd}" 2>/dev/null; ${command}` : command;

    return new Promise<ExecResult>((resolve, reject) => {
      this.client!.exec(fullCommand, (err, stream) => {
        if (err) return reject(err);
        let stdout = '';
        let stderr = '';
        let settled = false;

        const finish = (code: number) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          resolve({ code, stdout, stderr });
        };

        const timer = setTimeout(() => {
          try {
            stream.signal('SIGKILL');
          } catch {
            /* ignore */
          }
          stderr += `\n[EasyShell] 命令执行超时(${timeout}ms),已终止`;
          finish(-1);
        }, timeout);

        stream.on('close', (code?: number | null) => finish(code ?? -1));
        stream.on('data', (d: Buffer) => {
          stdout += d.toString();
        });
        stream.stderr.on('data', (d: Buffer) => {
          stderr += d.toString();
        });
        stream.on('error', (e: Error) => {
          if (!settled) {
            settled = true;
            if (timer) clearTimeout(timer);
            reject(e);
          }
        });
      });
    });
  }

  private async getSFTP(): Promise<SFTPWrapper> {
    if (!this.sftp) {
      if (!this.client) throw new Error('SSH 连接未建立');
      this.sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
        this.client!.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)));
      });
    }
    return this.sftp;
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    await this.connect();
    const sftp = await this.getSFTP();
    await new Promise<void>((resolve, reject) => {
      sftp.fastPut(localPath, remotePath, (err) =>
        err ? reject(err) : resolve(),
      );
    });
  }

  async download(remotePath: string, localPath: string): Promise<void> {
    await this.connect();
    const sftp = await this.getSFTP();
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    await new Promise<void>((resolve, reject) => {
      sftp.fastGet(remotePath, localPath, (err) =>
        err ? reject(err) : resolve(),
      );
    });
  }

  async readFile(remotePath: string): Promise<string> {
    await this.connect();
    const sftp = await this.getSFTP();
    const data = await new Promise<Buffer>((resolve, reject) => {
      sftp.readFile(remotePath, (err, buf) =>
        err ? reject(err) : resolve(buf),
      );
    });
    return data.toString('utf-8');
  }

  async writeFile(remotePath: string, content: string, mode?: number): Promise<void> {
    await this.connect();
    const sftp = await this.getSFTP();
    await new Promise<void>((resolve, reject) => {
      sftp.writeFile(remotePath, content, (err) =>
        err ? reject(err) : resolve(),
      );
    });
    if (mode !== undefined) {
      await new Promise<void>((resolve, reject) => {
        sftp.chmod(remotePath, mode, (err) =>
          err ? reject(err) : resolve(),
        );
      });
    }
  }

  async exists(pathStr: string): Promise<boolean> {
    await this.connect();
    const sftp = await this.getSFTP();
    return new Promise<boolean>((resolve) => {
      sftp.stat(pathStr, (err) => resolve(!err));
    });
  }

  /** 列出远程目录内容(SFTP readdir),供文件树/浏览使用 */
  async listDir(
    remotePath: string,
  ): Promise<
    Array<{
      name: string;
      type: 'file' | 'directory' | 'symlink' | 'other';
      size: number;
      mtime: number;
      mode: number;
    }>
  > {
    await this.connect();
    const sftp = await this.getSFTP();
    return new Promise((resolve, reject) => {
      sftp.readdir(remotePath, (err, list) => {
        if (err) return reject(err);
        resolve(
          list.map((item) => ({
            name: item.filename,
            type: item.attrs.isDirectory()
              ? ('directory' as const)
              : item.attrs.isFile()
                ? ('file' as const)
                : item.attrs.isSymbolicLink()
                  ? ('symlink' as const)
                  : ('other' as const),
            size: item.attrs.size,
            mtime: item.attrs.mtime,
            mode: item.attrs.mode,
          })),
        );
      });
    });
  }

  /** 打开交互式 shell(PTY 终端用),返回 ssh2 stream */
  async openShell(options: { cols: number; rows: number }): Promise<ClientChannel> {
    await this.connect();
    if (!this.client) throw new Error('SSH 连接未建立');
    return new Promise<ClientChannel>((resolve, reject) => {
      this.client!.shell(
        { term: 'xterm-256color', cols: options.cols, rows: options.rows },
        (err, stream) => (err ? reject(err) : resolve(stream)),
      );
    });
  }

  disconnect(): void {
    try {
      this.client?.end();
    } catch {
      /* ignore */
    }
    this.client = null;
    this.sftp = null;
    this.connected = false;
  }
}

function homeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || '';
}

/** 连接池:按 host:port:username 缓存连接 */
export class SSHPool {
  private connections = new Map<string, SSHConnectionManager>();

  private keyOf(config: SSHConfig): string {
    return `${config.host}:${config.port || 22}:${config.username}`;
  }

  acquire(config: SSHConfig): SSHConnectionManager {
    const key = this.keyOf(config);
    let conn = this.connections.get(key);
    if (!conn) {
      conn = new SSHConnectionManager(config);
      this.connections.set(key, conn);
    }
    return conn;
  }

  release(config: SSHConfig): void {
    const key = this.keyOf(config);
    const conn = this.connections.get(key);
    if (conn) {
      conn.disconnect();
      this.connections.delete(key);
    }
  }

  closeAll(): void {
    for (const conn of this.connections.values()) {
      conn.disconnect();
    }
    this.connections.clear();
  }

  size(): number {
    return this.connections.size;
  }
}

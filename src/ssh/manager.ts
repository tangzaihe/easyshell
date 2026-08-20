/**
 * SSH/SFTP 连接管理(基于 ssh2)
 * - SSHConnectionManager:单条连接的所有操作
 * - SSHPool:按 host:port:username 维度缓存连接的连接池
 */
import * as fs from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import { Transform } from 'stream';
import { Client, ClientChannel, ConnectConfig, SFTPWrapper } from 'ssh2';
import { RemoteStat, SSHConfig, SSHManager, TransferIoOptions } from '../types';
import {
  fileTypeFromMode,
  parseFsIdentityOutput,
  RemoteDirEntry,
  RemoteIdentity,
  withUnixAccess,
} from './unix-access';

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
  private fsIdentity: RemoteIdentity | null = null;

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

  async stat(remotePath: string): Promise<RemoteStat | null> {
    await this.connect();
    const sftp = await this.getSFTP();
    return new Promise((resolve) => {
      sftp.stat(remotePath, (err, attrs) => {
        if (err || !attrs) return resolve(null);
        resolve({ isDirectory: attrs.isDirectory(), size: Number(attrs.size) || 0 });
      });
    });
  }

  async upload(localPath: string, remotePath: string, opts?: TransferIoOptions): Promise<void> {
    await this.connect();
    const sftp = await this.getSFTP();
    const total = fs.statSync(localPath).size;
    await this.pipeTransfer(fs.createReadStream(localPath), sftp.createWriteStream(remotePath), {
      total,
      opts,
    });
  }

  async download(remotePath: string, localPath: string, opts?: TransferIoOptions): Promise<void> {
    await this.connect();
    const sftp = await this.getSFTP();
    const remote = await this.stat(remotePath);
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    try {
      await this.pipeTransfer(sftp.createReadStream(remotePath), fs.createWriteStream(localPath), {
        total: remote?.size ?? 0,
        opts,
      });
    } catch (err) {
      try {
        fs.unlinkSync(localPath);
      } catch {
        /* ignore partial */
      }
      throw err;
    }
  }

  private async pipeTransfer(
    read: NodeJS.ReadableStream,
    write: NodeJS.WritableStream,
    info: { total: number; opts?: TransferIoOptions },
  ): Promise<void> {
    if (info.opts?.signal?.aborted) {
      throw new Error('已取消');
    }
    let transferred = 0;
    const onAbort = () => {
      (read as { destroy?: (err?: Error) => void }).destroy?.(new Error('已取消'));
      (write as { destroy?: (err?: Error) => void }).destroy?.(new Error('已取消'));
    };
    info.opts?.signal?.addEventListener('abort', onAbort, { once: true });
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        if (info.opts?.signal?.aborted) {
          cb(new Error('已取消'));
          return;
        }
        transferred += chunk.length;
        info.opts?.onProgress?.(transferred, info.total);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(read, counter, write);
    } finally {
      info.opts?.signal?.removeEventListener('abort', onAbort);
    }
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

  /**
   * 当前 SSH 用户的 uid/gid/组 + $HOME。
   * 供文件树默认目录与权限提示使用；身份取不到时 uid=-1（权限 fail-open）。
   */
  async getFsIdentity(): Promise<RemoteIdentity> {
    await this.connect();
    if (this.fsIdentity) return this.fsIdentity;

    const username = this.config.username;
    let parsed = parseFsIdentityOutput('', { username });
    try {
      const result = await this.exec(
        'printf \'%s\\n%s\\n%s\\n%s\\n\' "$(id -u)" "$(id -g)" "$(id -G)" "${HOME:-}"',
        { timeout: 10_000 },
      );
      parsed = parseFsIdentityOutput(result.stdout, { username });
    } catch {
      /* 走 realpath 兜底 */
    }

    if (!parsed.home) {
      parsed.home = await this.sftpRealpath('.').catch(() =>
        username === 'root' ? '/root' : `/home/${username}`,
      );
    }

    this.fsIdentity = parsed;
    return parsed;
  }

  private async sftpRealpath(remotePath: string): Promise<string> {
    const sftp = await this.getSFTP();
    return new Promise((resolve, reject) => {
      sftp.realpath(remotePath, (err, abs) => (err ? reject(err) : resolve(abs)));
    });
  }

  /** 列出远程目录内容(SFTP readdir),供文件树/浏览使用 */
  async listDir(remotePath: string): Promise<RemoteDirEntry[]> {
    await this.connect();
    const identity = await this.getFsIdentity().catch(() => null);
    const sftp = await this.getSFTP();
    const list = await new Promise<Array<{ filename: string; attrs: { mode: number; uid: number; gid: number; size: number; mtime: number } }>>(
      (resolve, reject) => {
        sftp.readdir(remotePath, (err, entries) => (err ? reject(err) : resolve(entries)));
      },
    );

    const entries: RemoteDirEntry[] = list
      .filter((item) => item.filename !== '.' && item.filename !== '..')
      .map((item) =>
        withUnixAccess(identity, {
          name: item.filename,
          type: fileTypeFromMode(item.attrs.mode),
          size: item.attrs.size,
          mtime: item.attrs.mtime,
          mode: item.attrs.mode,
          uid: item.attrs.uid,
          gid: item.attrs.gid,
        }),
      );

    entries.sort((a, b) => {
      const ad = a.type === 'directory' ? 0 : 1;
      const bd = b.type === 'directory' ? 0 : 1;
      if (ad !== bd) return ad - bd;
      return a.name.localeCompare(b.name);
    });
    return entries;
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
    this.fsIdentity = null;
    this.connected = false;
  }
}

function homeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || '';
}

/** 用于判断「同一台机」上的凭据是否变化（不含 host/port/user，那些已在池 key 里） */
export function sshAuthFingerprint(config: SSHConfig): string {
  return [
    config.password ?? '',
    config.privateKey ?? '',
    config.privateKeyPath ?? '',
    config.passphrase ?? '',
  ].join('\0');
}

/** 连接池:按 host:port:username 缓存连接；凭据变化时丢弃旧连接 */
export class SSHPool {
  private connections = new Map<string, SSHConnectionManager>();

  private keyOf(config: SSHConfig): string {
    return `${config.host}:${config.port || 22}:${config.username}`;
  }

  acquire(config: SSHConfig): SSHConnectionManager {
    const key = this.keyOf(config);
    const existing = this.connections.get(key);
    if (existing) {
      if (sshAuthFingerprint(existing.getConfig()) === sshAuthFingerprint(config)) {
        return existing;
      }
      existing.disconnect();
      this.connections.delete(key);
    }
    const conn = new SSHConnectionManager(config);
    this.connections.set(key, conn);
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

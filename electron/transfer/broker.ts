import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { TransferAttachmentLocal, TransferHandle, TransferRuntime, TransferSettings } from '../../src/types';
import { validateUploadFile } from '../../src/transfer/limits';
import { buildServerDownloadDir, isLocalPathAllowed, isPathInside } from '../../src/transfer/paths';

export interface TransferUiEvent {
  type: 'transfer_progress' | 'transfer_done';
  sessionId: string;
  transferId: string;
  kind?: 'upload' | 'download';
  name?: string;
  serverName?: string;
  remotePath?: string;
  localPath?: string;
  transferred?: number;
  total?: number;
  status?: 'success' | 'error' | 'cancelled';
  error?: string;
}

const PROGRESS_THROTTLE_MS = 200;

export class TransferBroker {
  private attachments = new Map<string, TransferAttachmentLocal>();
  private controllers = new Map<string, AbortController>();
  private knownLocal = new Set<string>();
  private lastProgressAt = new Map<string, number>();
  private sessionId = '';
  private serverName = '';

  constructor(
    private readonly deps: {
      sendEvent: (event: TransferUiEvent) => void;
      getSettings: () => TransferSettings;
    },
  ) {}

  setContext(sessionId: string, serverName: string): void {
    this.sessionId = sessionId;
    this.serverName = serverName;
  }

  stageFile(
    localPath: string,
  ): { ok: true; attachment: { id: string; name: string; size: number } } | { ok: false; error: string } {
    const abs = path.resolve(localPath);
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch {
      return { ok: false, error: `文件不存在: ${path.basename(abs)}` };
    }
    if (!st.isFile()) return { ok: false, error: '只能选择普通文件' };
    const name = path.basename(abs);
    const settings = this.deps.getSettings();
    const err = validateUploadFile({
      name,
      size: st.size,
      maxFileBytes: settings.maxFileSizeMB * 1024 * 1024,
      allowedExtensions: settings.allowedExtensions,
    });
    if (err) return { ok: false, error: err };
    const id = `att_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const rec: TransferAttachmentLocal = { id, name, size: st.size, localPath: abs };
    this.attachments.set(id, rec);
    this.knownLocal.add(abs);
    return { ok: true, attachment: { id, name, size: st.size } };
  }

  resolveIds(ids: string[]): TransferAttachmentLocal[] {
    const out: TransferAttachmentLocal[] = [];
    for (const id of ids) {
      const rec = this.attachments.get(id);
      if (rec) out.push(rec);
    }
    return out;
  }

  buildRuntime(serverName: string): TransferRuntime {
    const settings = this.deps.getSettings();
    const downloadDir = buildServerDownloadDir(settings.downloadRoot, serverName);
    const uploadPaths = [...this.attachments.values()].map((a) => a.localPath);
    return {
      resolveAttachment: (id) => this.attachments.get(id),
      downloadDir,
      maxFileBytes: settings.maxFileSizeMB * 1024 * 1024,
      allowedExtensions: settings.allowedExtensions,
      enforceLocalJail: true,
      isLocalPathAllowed: (abs, kind) =>
        isLocalPathAllowed(abs, kind, { uploadPaths, downloadRoot: downloadDir }),
      beginTransfer: (info) => this.begin(info, serverName),
      onTransferProgress: (p) => this.emitProgress({ ...p, serverName }),
      finishTransfer: (id, result) => this.finish(id, result, serverName),
    };
  }

  cancel(id: string): boolean {
    const ac = this.controllers.get(id);
    if (!ac) return false;
    ac.abort();
    return true;
  }

  cancelAll(): void {
    for (const ac of this.controllers.values()) ac.abort();
  }

  isRevealAllowed(localPath: string): boolean {
    const abs = path.resolve(localPath);
    if (this.knownLocal.has(abs)) return true;
    const root = this.deps.getSettings().downloadRoot;
    return isPathInside(root, abs);
  }

  private begin(
    info: {
      kind: 'upload' | 'download';
      name: string;
      remotePath: string;
      localPath?: string;
      total: number;
    },
    serverName: string,
  ): TransferHandle {
    const id = `xfer_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const ac = new AbortController();
    this.controllers.set(id, ac);
    if (info.localPath) this.knownLocal.add(path.resolve(info.localPath));
    this.deps.sendEvent({
      type: 'transfer_progress',
      sessionId: this.sessionId,
      transferId: id,
      kind: info.kind,
      name: info.name,
      serverName,
      remotePath: info.remotePath,
      localPath: info.localPath,
      transferred: 0,
      total: info.total,
    });
    return { id, signal: ac.signal };
  }

  private emitProgress(
    p: {
      id: string;
      kind: 'upload' | 'download';
      name: string;
      serverName?: string;
      remotePath: string;
      localPath?: string;
      transferred: number;
      total: number;
    },
    force = false,
  ): void {
    if (!p.id) return;
    const now = Date.now();
    const last = this.lastProgressAt.get(p.id) ?? 0;
    const done = p.total > 0 && p.transferred >= p.total;
    if (!force && !done && now - last < PROGRESS_THROTTLE_MS) return;
    this.lastProgressAt.set(p.id, now);
    this.deps.sendEvent({
      type: 'transfer_progress',
      sessionId: this.sessionId,
      transferId: p.id,
      kind: p.kind,
      name: p.name,
      serverName: p.serverName ?? this.serverName,
      remotePath: p.remotePath,
      localPath: p.localPath,
      transferred: p.transferred,
      total: p.total,
    });
  }

  private finish(
    id: string,
    result: { status: 'success' | 'error' | 'cancelled'; error?: string; localPath?: string },
    serverName: string,
  ): void {
    this.controllers.delete(id);
    if (result.localPath) this.knownLocal.add(path.resolve(result.localPath));
    this.deps.sendEvent({
      type: 'transfer_done',
      sessionId: this.sessionId,
      transferId: id,
      serverName,
      localPath: result.localPath,
      status: result.status,
      error: result.error,
    });
  }
}

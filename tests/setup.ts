/**
 * Vitest 全局 setup —— Node 环境下 mock electron,避免 crypto/db 加载失败
 */
import { vi } from 'vitest';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (plain: string) => Buffer.from(`enc:${plain}`),
    decryptString: (buf: Buffer) => {
      const s = buf.toString('utf-8');
      return s.startsWith('enc:') ? s.slice(4) : '';
    },
  },
}));

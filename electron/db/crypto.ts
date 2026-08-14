/**
 * 敏感数据加密
 * 使用 Electron safeStorage API:
 *   macOS → Keychain / Windows → DPAPI / Linux → libsecret
 * 非 Electron 环境(纯 Node / 单测)fallback 到 Base64,仅开发用,不具备安全性
 */
const BASE64_PREFIX = 'b64:';

type SafeStorageLike = {
  isEncryptionAvailable: () => boolean;
  encryptString: (plain: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
};

function getSafeStorage(): SafeStorageLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { safeStorage?: SafeStorageLike };
    return electron.safeStorage ?? null;
  } catch {
    return null;
  }
}

export function isEncryptionAvailable(): boolean {
  try {
    const ss = getSafeStorage();
    return !!ss?.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/** 加密明文 → Buffer(null 表示无内容) */
export function encryptText(plain?: string | null): Buffer | null {
  if (!plain) return null;
  if (isEncryptionAvailable()) {
    return getSafeStorage()!.encryptString(plain);
  }
  return Buffer.from(BASE64_PREFIX + Buffer.from(plain, 'utf-8').toString('base64'), 'utf-8');
}

/** 解密 Buffer → 明文(解密失败返回空串) */
export function decryptText(encrypted?: Buffer | null): string {
  if (!encrypted || encrypted.length === 0) return '';
  if (isEncryptionAvailable()) {
    try {
      return getSafeStorage()!.decryptString(encrypted);
    } catch {
      // 可能由非加密环境写入
      return '';
    }
  }
  const raw = encrypted.toString('utf-8');
  if (raw.startsWith(BASE64_PREFIX)) {
    try {
      return Buffer.from(raw.slice(BASE64_PREFIX.length), 'base64').toString('utf-8');
    } catch {
      return '';
    }
  }
  return raw;
}

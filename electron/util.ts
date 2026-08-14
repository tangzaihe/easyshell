/**
 * 服务器记录 ↔ 核心类型 转换工具
 */
import { SSHConfig, ServerProfile, ServerRecord } from '../src/types';

export function serverRecordToSSHConfig(rec: ServerRecord): SSHConfig {
  return {
    host: rec.host,
    port: rec.port,
    username: rec.username,
    password: rec.password,
    privateKey: rec.privateKey,
    privateKeyPath: rec.privateKeyPath,
    passphrase: rec.passphrase,
  };
}

export function serverRecordToProfile(rec: ServerRecord): ServerProfile {
  return {
    name: rec.name,
    description: rec.description,
    tags: rec.tags ? rec.tags.split(',').map((t) => t.trim()).filter(Boolean) : undefined,
    ssh: serverRecordToSSHConfig(rec),
  };
}

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { findServer, loadConfig } from '../../src/config/loader';

describe('config loader', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    delete process.env.EASYSHELL_LLM_API_KEY;
    delete process.env.EASYSHELL_LLM_MODEL;
  });

  function writeConfig(content: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyshell-cfg-'));
    dirs.push(dir);
    const file = path.join(dir, 'easyshell.config.yaml');
    fs.writeFileSync(file, content, 'utf-8');
    return file;
  }

  it('加载 YAML 并用环境变量覆盖 llm', () => {
    const file = writeConfig(`
llm:
  provider: openai
  baseURL: https://example.com
  apiKey: from-file
  model: old-model
servers:
  - name: web1
    tags: [prod]
    ssh:
      host: 1.1.1.1
      port: 22
      username: root
      password: x
`);
    process.env.EASYSHELL_LLM_API_KEY = 'env-key';
    process.env.EASYSHELL_LLM_MODEL = 'env-model';
    const cfg = loadConfig(file);
    expect(cfg.llm.apiKey).toBe('env-key');
    expect(cfg.llm.model).toBe('env-model');
    expect(findServer(cfg, 'web1')?.name).toBe('web1');
    expect(findServer(cfg, '--prod')?.name).toBe('web1');
  });

  it('缺少配置文件抛错', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyshell-empty-'));
    dirs.push(dir);
    expect(() => loadConfig(path.join(dir, 'missing.yaml'))).toThrow();
  });
});

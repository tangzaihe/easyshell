/**
 * 配置加载器(CLI 模式)
 * 支持 easyshell.config.yaml/.yml/.json,dotenv 集成,环境变量覆盖,服务器查找
 * 注意:Electron 桌面端不使用本模块,配置从 SQLite 数据库读取
 */
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import YAML from 'yaml';
import { SmartShellConfig, ServerProfile } from '../types';

dotenv.config();

const CONFIG_FILENAMES = [
  'easyshell.config.yaml',
  'easyshell.config.yml',
  'easyshell.config.json',
];

/** 在指定目录(默认 cwd)下搜索配置文件 */
export function findConfigFile(searchDir?: string): string | null {
  const dir = searchDir || process.cwd();
  for (const name of CONFIG_FILENAMES) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** 加载配置(可选显式路径) */
export function loadConfig(configPath?: string): SmartShellConfig {
  const file = configPath || findConfigFile();
  if (!file) {
    throw new Error(
      '未找到配置文件,请创建 easyshell.config.yaml(参考 easyshell.config.example.yaml),或用 -c 指定路径',
    );
  }
  const raw = fs.readFileSync(file, 'utf-8');
  const parsed = parseConfigContent(raw, file);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`配置文件解析失败: ${file}`);
  }
  const config = parsed as SmartShellConfig;
  if (!config.llm) {
    throw new Error('配置缺少 llm 字段');
  }
  if (!Array.isArray(config.servers)) {
    config.servers = [];
  }
  applyEnvOverrides(config);
  return config;
}

function parseConfigContent(content: string, filePath: string): unknown {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') return JSON.parse(content);
  return YAML.parse(content);
}

/** 环境变量覆盖(EASYSHELL_LLM_*) */
function applyEnvOverrides(config: SmartShellConfig): void {
  const apiKey = process.env.EASYSHELL_LLM_API_KEY;
  const baseURL = process.env.EASYSHELL_LLM_BASE_URL;
  const model = process.env.EASYSHELL_LLM_MODEL;
  const provider = process.env.EASYSHELL_LLM_PROVIDER;

  if (apiKey) config.llm.apiKey = apiKey;
  if (baseURL) config.llm.baseURL = baseURL;
  if (model) config.llm.model = model;
  if (provider) config.llm.provider = provider;
}

/**
 * 查找服务器:先按名称精确匹配,再按标签模糊匹配
 * 标签查询支持 --tag 前缀(如 --prod)
 */
export function findServer(
  config: SmartShellConfig,
  query: string | undefined,
): ServerProfile | undefined {
  if (!query) return undefined;
  const exact = config.servers.find((s) => s.name === query);
  if (exact) return exact;
  const tagQuery = query.replace(/^--/, '').toLowerCase();
  return config.servers.find(
    (s) => s.tags?.some((t) => t.toLowerCase().includes(tagQuery)),
  );
}

/** 返回可用的 LLM 配置(确保 apiKey 非空) */
export function resolveLLMConfig(config: SmartShellConfig) {
  if (!config.llm.apiKey) {
    throw new Error('LLM API Key 未配置,请在 easyshell.config.yaml 或 .env 中设置');
  }
  return config.llm;
}

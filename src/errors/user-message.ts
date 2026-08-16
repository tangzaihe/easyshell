/**
 * 把 SSH / LLM / 通用异常编成短中文，避免把 errno 或堆栈甩给用户
 */

export type UserErrorKind = 'ssh' | 'llm' | 'generic';

function asRecord(err: unknown): Record<string, unknown> {
  if (err && typeof err === 'object') return err as Record<string, unknown>;
  return {};
}

function rawText(err: unknown): string {
  if (err instanceof Error) {
    const extra = [
      (err as Error & { cause?: unknown }).cause,
      (err as { error?: { message?: string } }).error?.message,
    ]
      .filter(Boolean)
      .map((x) => String(x));
    return [err.message, err.name, ...extra].join(' ');
  }
  return String(err ?? '');
}

function httpStatus(err: unknown): number | undefined {
  const rec = asRecord(err);
  const nested = asRecord(rec.error);
  const status = rec.status ?? rec.statusCode ?? nested.status ?? nested.code;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  if (typeof status === 'string' && /^\d{3}$/.test(status)) return Number(status);
  const text = rawText(err);
  const m = text.match(/\b(401|403|404|429|500|502|503)\b/);
  return m ? Number(m[1]) : undefined;
}

function nodeCode(err: unknown): string {
  const rec = asRecord(err);
  const code = rec.code ?? rec.errno;
  return typeof code === 'string' ? code.toUpperCase() : '';
}

export function toUserErrorMessage(err: unknown, kind: UserErrorKind = 'generic'): string {
  const text = rawText(err);
  const lower = text.toLowerCase();
  const code = nodeCode(err);
  const status = httpStatus(err);

  if (kind === 'ssh' || /ssh|authentication|handshake|privatekey/i.test(text)) {
    if (
      /all configured authentication methods failed|authentication failure|permission denied \(publickey|password\)/i.test(
        text,
      ) ||
      recLevel(err) === 'client-authentication'
    ) {
      return '用户名、密码或密钥不正确。请在系统设置 → 服务器配置中核对认证方式。';
    }
    if (/cannot parse privatekey|encrypted private key|passphrase/i.test(text)) {
      return '私钥无法读取。请检查密钥文件，以及是否填写了口令。';
    }
    if (code === 'ECONNREFUSED' || /econnrefused/.test(lower)) {
      return '连不上该地址和端口。请检查主机、端口和本机网络。当前版本不支持跳板机。';
    }
    if (
      code === 'ETIMEDOUT' ||
      code === 'EHOSTUNREACH' ||
      code === 'ENETUNREACH' ||
      /timed out|timeout|ehostunreach/.test(lower)
    ) {
      return '网络超时或主机不可达。请确认服务器在线，以及本机能否直连（不支持跳板）。';
    }
    if (code === 'ENOTFOUND' || /enotfound|getaddrinfo/.test(lower)) {
      return '找不到该主机名。请检查地址是否写对，以及 DNS 是否可用。';
    }
    if (/服务器不存在/.test(text)) return text;
  }

  if (kind === 'llm' || /openai|api key|baseurl|ollama/i.test(text)) {
    if (status === 401 || status === 403 || /invalid.?api.?key|incorrect api key|unauthorized/i.test(text)) {
      return 'API Key 无效或无权限。请到系统设置 → 模型列表检查密钥。';
    }
    if (status === 404 || /model_not_found|does not exist|unknown model/i.test(text)) {
      return '模型名不正确，或该服务不提供此模型。请核对模型列表中的模型字段。';
    }
    if (status === 429 || /rate limit|too many requests/i.test(text)) {
      return '模型服务请求过于频繁，请稍后再试。';
    }
    if (
      code === 'ECONNREFUSED' ||
      /econnrefused|fetch failed|connect econnrefused/.test(lower)
    ) {
      return '模型服务连不上。若使用 Ollama，请确认本机服务已启动；否则检查 Base URL。';
    }
    if (code === 'ENOTFOUND' || /enotfound|getaddrinfo/.test(lower)) {
      return '找不到模型服务地址。请检查 Base URL。';
    }
    if (/timed out|timeout|etimedout/i.test(text)) {
      return '模型服务响应超时。请稍后重试，或换一个端点。';
    }
    if (/thinking mode does not support this tool_choice|does not support this tool_choice/i.test(text)) {
      return '该模型处于思考模式，不支持强制指定 tool_choice。配置已保存。请再点「测试工具调用」（已改为自动探测），或关闭思考模式 / 换 deepseek-chat。';
    }
    if (/Agent 执行已中止|用户已中止/.test(text)) {
      return '已停止本次回答。';
    }
    if (/未配置 LLM/.test(text)) {
      return '还没有激活的模型。请到系统设置 → 模型列表添加并激活，再用「测试工具调用」确认。';
    }
  }

  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return '出现未知错误，请重试。';
  if (compact.length > 180) return `${compact.slice(0, 180)}…`;
  return compact;
}

function recLevel(err: unknown): string {
  const level = asRecord(err).level;
  return typeof level === 'string' ? level : '';
}

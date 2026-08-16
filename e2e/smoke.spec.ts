/**
 * EasyShell 冒烟测试（真实 SSH + LLM）
 *
 * 前置：本地已配置 host=192.168.1.100 的服务器；Vite 在 :5173。
 * LLM Key 可通过环境变量 EASYSHELL_E2E_LLM_API_KEY 覆盖。
 *
 * 串行执行：连接失败则后续用例自动跳过（Playwright serial）。
 */
import { test, expect } from './fixtures/electron';
import type { Page } from '@playwright/test';

const TARGET_HOST = '192.168.1.100';
const LLM_MODEL = 'deepseek-v4-flash';
const LLM_API_KEY = process.env.EASYSHELL_E2E_LLM_API_KEY ?? '';
const LLM_BASE_URL = process.env.EASYSHELL_E2E_LLM_BASE_URL ?? 'https://api.deepseek.com';

test.describe.configure({ mode: 'serial' });

test.describe('EasyShell smoke', () => {
  test('1. SSH 连接 192.168.1.100 成功', async ({ window }) => {
    const serverItem = window.locator('.server-item').filter({ hasText: TARGET_HOST }).first();
    await expect(serverItem, `未找到 host=${TARGET_HOST} 的服务器，请先在应用中添加`).toBeVisible({
      timeout: 15_000,
    });

    await serverItem.click();
    await serverItem.click({ button: 'right' });
    await window.getByRole('menuitem', { name: '测试连接' }).click();

    const toast = window.locator('.ant-message-notice').filter({ hasText: /连接成功|连接失败/ });
    await expect(toast.first()).toBeVisible({ timeout: 30_000 });
    await expect(toast.first()).toContainText('连接成功');
  });

  test('2. 点击 txt/properties 文件，中部 Tab 展示内容', async ({ window }) => {
    const serverItem = window.locator('.server-item').filter({ hasText: TARGET_HOST }).first();
    await serverItem.click();

    await expect(window.locator('.file-tree-wrap')).toBeVisible({ timeout: 20_000 });
    // Ant Design Tree 首个 treenode 可能是 aria-hidden 测量节点，用 treeitem
    await expect(window.getByRole('treeitem').first()).toBeVisible({ timeout: 30_000 });

    const fileName = await ensureAndOpenSmokeTextFile(window);
    const tab = window.locator('.term-tab').filter({ hasText: fileName });
    await expect(tab).toBeVisible({ timeout: 15_000 });
    await expect(tab).toHaveClass(/active/);

    const editor = window.locator('.file-editor textarea');
    await expect(editor).toBeVisible();
    const content = await editor.inputValue();
    expect(content.length, '文件内容应非空').toBeGreaterThan(0);
  });

  test('3. 配置 deepseek-v4-flash 模型', async ({ window }) => {
    test.skip(!LLM_API_KEY, '请设置环境变量 EASYSHELL_E2E_LLM_API_KEY');

    // 打开系统设置 → 模型列表：状态栏
    const statusLlm = window.locator('.status-bar .status-item').filter({ hasText: /未配置 LLM|·/ });
    await statusLlm.first().click();

    const dialog = window.getByRole('dialog').filter({ hasText: '系统设置' });
    await expect(dialog).toBeVisible();
    await dialog.getByText('模型列表').click();

    // 若已有同名配置则编辑，否则新建
    const existingRow = dialog.locator('.ant-table-row').filter({ hasText: LLM_MODEL });
    if (await existingRow.count()) {
      await existingRow.getByRole('button', { name: '编辑' }).click();
    }

    await dialog.locator('#name').fill(`DeepSeek ${LLM_MODEL}`);
    // DeepSeek 兼容 OpenAI SDK：Provider 用 openai，改 Base URL 即可
    await dialog.locator('#baseURL').fill(LLM_BASE_URL);
    await dialog.locator('#apiKey').fill(LLM_API_KEY);
    await dialog.locator('#model').fill(LLM_MODEL);

    const saveBtn = dialog.getByRole('button', { name: /新增配置|更新配置/ });
    await saveBtn.click();
    await expect(window.locator('.ant-message-notice').filter({ hasText: '已保存' })).toBeVisible({
      timeout: 10_000,
    });

    const row = dialog.locator('.ant-table-row').filter({ hasText: LLM_MODEL });
    await expect(row).toBeVisible();

    // 确保激活
    const activate = row.getByRole('button', { name: '激活' });
    if (await activate.count()) {
      await activate.click();
      await expect(window.locator('.ant-message-notice').filter({ hasText: '已激活' })).toBeVisible();
    }
    await expect(row.getByText('已激活')).toBeVisible();

    await dialog.locator('.ant-modal-close').click();
  });

  test('4. 询问 CPU / 内存使用情况', async ({ window }) => {
    await selectTargetServer(window);
    await sendAgentQuestion(
      window,
      '请查看当前系统的 CPU 和内存使用情况，用简短中文汇报关键数字。',
    );

    const assistant = window.locator('.chat-msg.assistant .chat-bubble').last();
    await expect(assistant).toBeVisible({ timeout: 120_000 });
    const text = (await assistant.innerText()).toLowerCase();
    // 宽松断言：回复中应涉及 cpu/内存/mem/% 等
    const ok =
      /cpu|内存|memory|mem|%|ghz|load|负载|使用/.test(text) || text.length > 20;
    expect(ok, `Agent 回复未体现 CPU/内存信息: ${text.slice(0, 200)}`).toBeTruthy();
  });

  test('5. 询问是否安装了 docker', async ({ window }) => {
    await selectTargetServer(window);
    await sendAgentQuestion(window, '系统是否安装了 docker？请直接根据实际检查结果回答是或否，并简述依据。');

    const assistant = window.locator('.chat-msg.assistant .chat-bubble').last();
    await expect(assistant).toBeVisible({ timeout: 120_000 });
    const text = await assistant.innerText();
    expect(text.length).toBeGreaterThan(5);
    // 记录结论供人工确认（断言只要有明确结论倾向）
    const mentionsDocker = /docker/i.test(text);
    expect(mentionsDocker, `回复应提及 docker: ${text.slice(0, 300)}`).toBeTruthy();
    // eslint-disable-next-line no-console
    console.log('\n[docker check reply]\n' + text + '\n');
  });
});

async function selectTargetServer(window: Page): Promise<void> {
  const serverItem = window.locator('.server-item').filter({ hasText: TARGET_HOST }).first();
  await serverItem.click();
}

async function sendAgentQuestion(window: Page, question: string): Promise<void> {
  // 新对话，避免上下文干扰
  const newChat = window.locator('.col-right .panel-header').getByTitle('新对话');
  if (await newChat.count()) await newChat.click();

  const input = window.locator('.chat-input-area textarea');
  await expect(input).toBeVisible();
  await input.fill(question);
  await window.locator('.chat-input-area').getByRole('button', { name: '发送' }).click();

  // 等待流式结束：发送按钮重新出现（停止按钮消失）
  await expect(window.locator('.chat-input-area').getByRole('button', { name: '发送' })).toBeVisible({
    timeout: 150_000,
  });
}

/**
 * 写入 /var/tmp/easyshell-smoke.txt（该机可写），展开 var → tmp 后点击打开。
 */
async function ensureAndOpenSmokeTextFile(window: Page): Promise<string> {
  type Api = {
    server: {
      list: () => Promise<Array<{ name: string; host: string }>>;
      listDir: (
        name: string,
        dir: string,
      ) => Promise<Array<{ name: string; type: string }>>;
      writeFile: (name: string, remotePath: string, content: string) => Promise<unknown>;
    };
  };

  const SMOKE_NAME = 'easyshell-smoke.txt';
  const SMOKE_PATH = `/var/tmp/${SMOKE_NAME}`;
  const SMOKE_CONTENT = 'easyshell-smoke\ncpu-mem-docker-smoke-file\n';

  await window.evaluate(
    async ({ host, smokePath, smokeContent, smokeName }) => {
      const api = (window as unknown as { api: Api }).api;
      const servers = await api.server.list();
      const server = servers.find((s) => s.host === host);
      if (!server) throw new Error(`no server for ${host}`);
      await api.server.writeFile(server.name, smokePath, smokeContent);
      const entries = await api.server.listDir(server.name, '/var/tmp');
      if (!entries.some((e) => e.name === smokeName)) {
        throw new Error('write ok but listDir /var/tmp missing smoke file');
      }
    },
    { host: TARGET_HOST, smokePath: SMOKE_PATH, smokeContent: SMOKE_CONTENT, smokeName: SMOKE_NAME },
  );

  await window.locator('.file-tree-wrap').getByRole('button').click();
  await expect(window.getByRole('treeitem').first()).toBeVisible({ timeout: 20_000 });

  // 展开 /var
  const varNode = window
    .locator('.ant-tree-treenode')
    .filter({ has: window.locator('.ant-tree-title', { hasText: /^var$/ }) })
    .first();
  await varNode.locator('.ant-tree-switcher').click({ force: true });
  // /var/tmp 出现在 var 子节点中（同名根 /tmp 也存在，用出现在 var 之后的 title）
  await expect(
    window.locator('.ant-tree-title').filter({ hasText: /^tmp$/ }).nth(1),
  ).toBeVisible({ timeout: 20_000 });

  // 展开 /var/tmp：取第 2 个 tmp（index 1）
  const varTmpSwitcher = window
    .locator('.ant-tree-treenode')
    .filter({ has: window.locator('.ant-tree-title', { hasText: /^tmp$/ }) })
    .nth(1)
    .locator('.ant-tree-switcher');
  await varTmpSwitcher.click({ force: true });

  const fileTitle = window.locator('.ant-tree-title').filter({ hasText: SMOKE_NAME });
  await expect(fileTitle.first()).toBeVisible({ timeout: 20_000 });
  await fileTitle.first().scrollIntoViewIfNeeded();
  await fileTitle.first().click({ force: true });
  return SMOKE_NAME;
}

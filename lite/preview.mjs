import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GuestUploads } from '../lib/guest-uploads.mjs';
import { LiteService } from './service.mjs';
import { createShare, StateStore } from './state-store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.CO2_LITE_PREVIEW_PORT ?? 55741);
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'co2-lite-preview-'));
const hostname = 'preview.local';
const store = new StateStore(directory, { port, hostname });
const share = createShare({ threadId: '409c30a5-b45a-432c-9f76-6ef96a256c1c', title: '整理项目脚本目录', viewerName: '预览访客' });
const service = new LiteService({
  root, runtimeDir: path.join(directory, '.coop'), store, hostname, port,
  catalog: { contains: async () => false },
  attach: async () => { throw new Error('预览使用演示会话'); },
  ensureAgentPlugin: async () => ({ status: 'unavailable' }),
});

const snapshot = {
  status: 'idle',
  title: share.title,
  revision: 1,
  items: [
    { id: 'example-question', role: 'user', author: { name: '访客' }, text: '帮我梳理 `scripts/` 目录的用途，并给一条可以直接运行的测试命令。' },
    { id: 'example-activity', role: 'activity', text: '检查脚本与项目配置\n已读取 package.json、构建入口和发布脚本。' },
    { id: 'example-answer', role: 'assistant', text: [
      '## scripts/ 目录怎么用',
      '这个目录包含**构建、校验和发布**脚本。日常开发先关注构建和测试入口。',
      '| 用途 | 示例命令 |\n| --- | --- |\n| 运行 Lite 测试 | `npm run lite:test` |\n| 核对公开文件 | `npm run check:public` |',
      '### 快速验证',
      '先运行测试，再检查当前工作区：',
      '```bash\nnpm run lite:test\ngit status --short\n```',
      '> 这是独立预览的演示记录。在下方发送一条消息，即可预览发送和回复。',
      '### 关联需求文档',
      '- [脚本目录决策](/synthetic/decision.md)',
    ].join('\n\n'), files: [{ id: 'a'.repeat(64), name: '脚本目录决策.md', kind: 'markdown', label: '脚本目录决策', syntax: 'link', index: 0 }] },
  ],
};

let stopping;
let started = false;
function stop() {
  return stopping ??= (async () => {
    if (started) await service.close();
    await fs.rm(directory, { recursive: true, force: true });
  })();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void stop());

try {
  await store.open();
  await store.update(state => state.shares.push(share));
  const uploads = new GuestUploads(service.runtimeDir, share.id);
  service.runtimes.set(share.id, {
    snapshot, uploads, uploadsEnabled: true,
    thread: {
      close() {},
      async readFile(id) {
        if (id !== 'a'.repeat(64)) throw new Error('附件不可用');
        return { bytes: Buffer.from('# 脚本目录决策\n\n构建和测试分开执行。\n'), mime: 'application/octet-stream' };
      },
      async submitApproved(text, requestId, { attachments }) {
        snapshot.items.push({ id: requestId, role: 'user', author: { name: '预览访客' }, text },
          { id: `reply-${requestId}`, role: 'assistant', text: `**演示消息已收到。** 本次包含 ${attachments.length} 个附件。` });
        snapshot.revision++;
        service.broadcast(share.id, { type: 'snapshot', snapshot, uploads: true });
        return { kind: 'accepted' };
      },
    },
    rpc: { close() {} },
  });
  await service.start({ loopbackOnly: true });
  started = true;
  console.log(`http://127.0.0.1:${port}/s/${share.id}#token=${share.token}`);
} catch (error) {
  await stop();
  throw error;
}

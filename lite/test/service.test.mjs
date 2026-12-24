import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { AgentClient } from '../../lib/agent-client.mjs';
import { StateStore } from '../state-store.mjs';
import { LiteService } from '../service.mjs';

const thread = { id: '01a1e293-8f21-7af0-9eb6-7f5796bb4918', name: '分析1v1客户端与服务端代码', updatedAt: Date.now(), cwd: '/tmp/work' };
const catalog = { list: async () => ({ threads: [thread], total: 1, nextCursor: null }), contains: async id => id === thread.id };
const offlineAttach = async () => { throw new Error('test desktop offline'); };
const noAgentInstall = async () => ({ status: 'unavailable' });

async function until(predicate, label) {
  for (let index = 0; index < 300; index++) {
    const value = predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function freePort() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function request(port, pathname, { token, method = 'GET', body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, { method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function connectGuest(port, share) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/${share.id}`);
    const timer = setTimeout(() => reject(new Error('guest timeout')), 3000);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: share.token })));
    socket.on('message', bytes => {
      const message = JSON.parse(bytes);
      if (message.type === 'ready') { clearTimeout(timer); resolve({ socket, message }); }
    });
    socket.on('error', reject);
  });
}

test('permanent link survives service restart and stop revokes it', async t => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'co2-lite-service-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const runtimeDir = path.join(directory, '.coop');
  const port = await freePort();
  const store = new StateStore(directory, { port, hostname: 'test.local' });
  const state = await store.open();
  const first = new LiteService({ root, runtimeDir, store, hostname: state.hostname, port, catalog, attach: offlineAttach, ensureAgentPlugin: noAgentInstall });
  await first.start();
  const created = await request(port, '/api/shares', { token: state.ownerToken, method: 'POST', body: { threadId: thread.id, title: thread.name, viewerName: '同事A' } });
  assert.equal(created.status, 201);
  const share = store.snapshot().shares[0];
  const assets = await Promise.all(['guest.css', 'markdown-it.js', 'markdown.js'].map(name =>
    fetch(`http://127.0.0.1:${port}/assets/${name}`)));
  for (const response of assets) {
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
    assert.ok((await response.text()).length);
  }
  const firstGuest = await connectGuest(port, share);
  assert.equal(firstGuest.message.snapshot.status, 'offline');
  firstGuest.socket.close();
  await first.close();

  const restoredStore = new StateStore(directory, { port: 60000, hostname: 'changed.local' });
  const restoredState = await restoredStore.open();
  const second = new LiteService({ root, runtimeDir, store: restoredStore, hostname: restoredState.hostname, port: restoredState.port, catalog, attach: offlineAttach, ensureAgentPlugin: noAgentInstall });
  await second.start();
  const listed = await request(port, '/api/state', { token: restoredState.ownerToken });
  assert.equal(listed.body.shares[0].url, created.body.url);
  const secondGuest = await connectGuest(port, share);
  assert.equal(secondGuest.message.share.viewerName, '同事A');
  secondGuest.socket.close();
  const stopped = await request(port, `/api/shares/${share.id}`, { token: restoredState.ownerToken, method: 'DELETE' });
  assert.equal(stopped.status, 200);
  const gone = await fetch(`http://127.0.0.1:${port}/s/${share.id}`);
  assert.equal(gone.status, 410);
  await second.close();
});

test('one permanent link admits an Agent without approval, submits work, and downloads an image', async t => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'co2-lite-agent-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const runtimeDir = path.join(directory, '.coop');
  const port = await freePort();
  const store = new StateStore(directory, { port, hostname: 'test.local' });
  const state = await store.open();
  const service = new LiteService({ root, runtimeDir, store, hostname: state.hostname, port, catalog, attach: offlineAttach, ensureAgentPlugin: noAgentInstall });
  await service.start();
  t.after(() => service.close());
  const created = await request(port, '/api/shares', { token: state.ownerToken, method: 'POST',
    body: { threadId: thread.id, title: thread.name, viewerName: 'Agent 同事' } });
  assert.equal(created.status, 201);
  const share = store.snapshot().shares[0];
  const imageId = 'a'.repeat(64), fileId = 'b'.repeat(64), submitted = [];
  const name = '决策记录（评审）.md';
  const original = Buffer.from('# 决策\r\n\r\n保留原文。\r\n');
  const snapshot = { type: 'snapshot', title: thread.name, status: 'idle', revision: 1,
    items: [{ id: 'image-message', role: 'assistant', text: '查看截图与决策', images: [{ id: imageId, name: 'screen.png' }],
      files: [{ id: fileId, name, kind: 'markdown' }] }] };
  service.runtimes.set(share.id, { snapshot, uploadsEnabled: true,
    thread: {
      submitApproved: async (text, requestId, options) => {
        assert.equal(options.authorRole, 'agent'); assert.equal(options.canDispatch(), true);
        submitted.push({ text, requestId, author: options.author }); return { kind: 'accepted' };
      },
      readImage: async id => ({ mime: 'image/png', bytes: Buffer.from(id === imageId ? 'synthetic-png' : '') }),
      readFile: async (id, { representation }) => {
        assert.equal(id, fileId);
        assert.equal(representation, 'original');
        return { mime: 'application/octet-stream', bytes: original };
      },
      close() {},
    }, rpc: { close() {} }, uploads: { close() {} } });

  const invite = new URL(created.body.url); invite.hostname = '127.0.0.1';
  const agent = new AgentClient({ invite: invite.href, name: 'Codex B', WebSocketImpl: WebSocket });
  t.after(() => agent.close());
  await agent.connect();
  await until(() => agent.state === 'admitted' && agent.snapshot, 'Agent admission');
  assert.equal(agent.requireApproval, false);
  assert.equal(agent.snapshot.title, thread.name);

  const requestId = agent.propose('请从另一个 Agent 角度检查这段代码');
  await until(() => agent.proposals.get(requestId)?.status === 'accepted', 'Agent proposal acceptance');
  assert.equal(submitted[0].text, '请从另一个 Agent 角度检查这段代码');
  assert.equal(submitted[0].author.name, 'Codex B');
  const image = await agent.fetchAttachment(imageId);
  assert.equal(image.mime, 'image/png');
  assert.equal(image.bytes.toString(), 'synthetic-png');

  const download = `http://127.0.0.1:${port}/api/shares/${share.id}/files/${fileId}?original=1`;
  assert.equal((await fetch(download)).status, 401);
  const downloadOptions = { headers: { 'X-Share-Token': share.token } };
  const response = await fetch(download, downloadOptions);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const filename = response.headers.get('content-disposition').split("filename*=UTF-8''")[1];
  assert.equal(decodeURIComponent(filename), name);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);

  const rotated = await request(port, `/api/shares/${share.id}/rotate`, { token: state.ownerToken, method: 'POST' });
  assert.equal(rotated.status, 200);
  await until(() => agent.state === 'ended', 'Agent revocation');
  assert.equal(agent.endReason, 'revoked');
  assert.equal((await fetch(download, downloadOptions)).status, 401);
});

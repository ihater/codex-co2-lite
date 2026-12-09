import { randomUUID } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { e2ee } from '../lib/e2ee.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATTACHMENT_ID = /^[a-f0-9]{64}$/;
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CHUNK_BYTES = 30 * 1024;
const MAX_BYTES = Object.freeze({ image: 8 * 1024 * 1024, file: 32 * 1024 * 1024 });

function send(socket, value) {
  if (socket.readyState !== WebSocket.OPEN) return false;
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > 192 * 1024) return false;
  socket.send(body);
  return true;
}

function displayName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= 40 ? name : null;
}

function snapshotForAgent(snapshot, share, status) {
  const capabilities = new Set(Array.isArray(snapshot?.capabilities) ? snapshot.capabilities : []);
  capabilities.add('file-original');
  return {
    ...(snapshot ?? {}),
    type: 'snapshot',
    title: snapshot?.title || share.title,
    items: Array.isArray(snapshot?.items) ? snapshot.items : [],
    status: ['idle', 'running'].includes(status) ? status : 'offline',
    revision: Number.isSafeInteger(snapshot?.revision) ? snapshot.revision : 0,
    capabilities: [...capabilities],
  };
}

export class LiteAgentHub {
  constructor({ getShare, getSnapshot, getStatus, submit, fetchAttachment }) {
    if (![getShare, getSnapshot, getStatus, submit, fetchAttachment].every(value => typeof value === 'function')) {
      throw new TypeError('LiteAgentHub callbacks are required');
    }
    Object.assign(this, { getShare, getSnapshot, getStatus, submit, fetchAttachment });
    this.peers = new Map();
  }

  accept(socket) {
    const peer = { id: randomUUID(), socket, stage: 'join', shareId: null, shareToken: null, session: null,
      name: null, participantId: randomUUID(), transfer: false, tail: Promise.resolve() };
    const timer = setTimeout(() => socket.close(4001, 'authentication required'), 10000);
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      if (peer.session) peer.session.close();
      const peers = this.peers.get(peer.shareId);
      peers?.delete(peer);
      if (peers?.size === 0) this.peers.delete(peer.shareId);
    });
    socket.on('message', bytes => {
      peer.tail = peer.tail.then(() => this.receive(peer, bytes)).catch(() => this.fail(peer, 'invalid-message'));
    });
  }

  fail(peer, type = 'e2ee-failed') {
    send(peer.socket, { type });
    peer.socket.close(4002, type);
  }

  deliver(peer, payload, lane = 'default') {
    if (!peer.session || peer.session.broken) return false;
    return send(peer.socket, { type: 'data', payload: peer.session.seal(payload, lane) });
  }

  async receive(peer, bytes) {
    let message;
    try { message = JSON.parse(bytes.toString()); } catch { return this.fail(peer, 'invalid-message'); }
    if (message?.type === 'ping') { send(peer.socket, { type: 'pong' }); return; }
    if (peer.stage === 'join') {
      const share = this.getShare(message?.roomId);
      if (!share || message?.type !== 'join' || message.e2ee !== true || message.inviteToken !== share.token) {
        send(peer.socket, { type: 'join-rejected' }); peer.socket.close(4001, 'invalid invitation'); return;
      }
      peer.shareId = share.id; peer.shareToken = share.token; peer.stage = 'hello';
      send(peer.socket, { type: 'pending', guestId: peer.id, heartbeat: true });
      return;
    }
    const share = this.getShare(peer.shareId);
    if (!share || share.token !== peer.shareToken) { send(peer.socket, { type: 'revoked' }); peer.socket.close(4003, 'link revoked'); return; }
    if (peer.stage === 'hello') {
      const accepted = e2ee.hostAccept({ key: share.e2eeKey, roomId: share.id, guestId: peer.id, hello: message });
      peer.session = accepted.session; peer.stage = 'identity';
      send(peer.socket, { type: 'handshake', payload: accepted.message });
      return;
    }
    let payload, lane;
    try { ({ message: payload, lane } = peer.session.open(message)); }
    catch { this.fail(peer); return; }
    if (peer.stage === 'identity') {
      const keys = payload && typeof payload === 'object' ? Object.keys(payload) : [];
      const name = displayName(payload?.name);
      if (lane !== 'default' || payload?.type !== 'identity' || payload.client !== 'agent' || !name
        || keys.length !== 3 || keys.some(key => !['type', 'name', 'client'].includes(key))) return this.fail(peer, 'invalid-message');
      peer.name = name; peer.stage = 'admitted';
      if (!this.peers.has(peer.shareId)) this.peers.set(peer.shareId, new Set());
      this.peers.get(peer.shareId).add(peer);
      send(peer.socket, { type: 'admitted' });
      this.deliver(peer, { type: 'message-policy', requireApproval: false });
      await this.sendSnapshot(peer);
      return;
    }
    if (peer.stage !== 'admitted' || lane !== 'default') return this.fail(peer, 'invalid-message');
    if (payload.type === 'snapshot-request') { await this.sendSnapshot(peer); return; }
    if (payload.type === 'proposal') { await this.handleProposal(peer, share, payload); return; }
    if (payload.type === 'image-request') { await this.handleAttachment(peer, share, 'image', payload.imageId); return; }
    if (payload.type === 'file-request' && payload.representation === 'original') {
      await this.handleAttachment(peer, share, 'file', payload.fileId); return;
    }
    if (payload.type !== 'transfer-ack') this.fail(peer, 'invalid-message');
  }

  async sendSnapshot(peer, snapshot) {
    const share = this.getShare(peer.shareId);
    if (!share || share.token !== peer.shareToken) return;
    const current = snapshot ?? await this.getSnapshot(peer.shareId);
    this.deliver(peer, snapshotForAgent(current, share, this.getStatus(peer.shareId)));
  }

  async handleProposal(peer, share, payload) {
    if (!UUID.test(payload.requestId ?? '') || typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 8000) {
      this.deliver(peer, { type: 'proposal-status', requestId: payload.requestId, status: 'failed', message: '消息格式无效。' }); return;
    }
    this.deliver(peer, { type: 'proposal-status', requestId: payload.requestId, status: 'processing' });
    try {
      const result = await this.submit({ share, text: payload.text, requestId: payload.requestId,
        author: { id: peer.participantId, name: peer.name, kind: 'agent' },
        canDispatch: () => this.getShare(share.id)?.token === peer.shareToken && peer.stage === 'admitted' });
      this.deliver(peer, { type: 'proposal-status', requestId: payload.requestId,
        status: result?.kind === 'queued' ? 'queued' : 'accepted' });
    } catch (error) {
      this.deliver(peer, { type: 'proposal-status', requestId: payload.requestId, status: 'failed',
        message: String(error?.safeMessage || error?.message || '消息未发送').slice(0, 500) });
    }
  }

  async handleAttachment(peer, share, type, id) {
    if (!ATTACHMENT_ID.test(id ?? '') || peer.transfer) {
      this.deliver(peer, { type: `${type}-unavailable`, [`${type}Id`]: id, ...(peer.transfer ? { reason: 'busy' } : {}) }); return;
    }
    peer.transfer = true;
    try {
      const value = await this.fetchAttachment({ share, type, id });
      const bytes = Buffer.from(value.bytes);
      const mime = type === 'image' ? value.mime : 'application/octet-stream';
      if (bytes.length > MAX_BYTES[type] || type === 'image' && !IMAGE_MIMES.has(mime)) throw new Error('unreadable');
      const total = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
      for (let index = 0; index < total; index++) {
        if (peer.stage !== 'admitted' || this.getShare(share.id)?.token !== peer.shareToken) return;
        const data = bytes.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES).toString('base64');
        const payload = { type: `${type}-chunk`, [`${type}Id`]: id, mime, index, total, data,
          ...(type === 'file' ? { representation: 'original' } : {}) };
        if (!this.deliver(peer, payload)) return;
        if (index + 1 < total) await yieldTurn();
      }
    } catch {
      this.deliver(peer, { type: `${type}-unavailable`, [`${type}Id`]: id, reason: 'unreadable' });
    } finally { peer.transfer = false; }
  }

  broadcastSnapshot(shareId, snapshot) {
    for (const peer of this.peers.get(shareId) ?? []) void this.sendSnapshot(peer, snapshot);
  }

  closeShare(shareId, reason = 'revoked') {
    for (const peer of this.peers.get(shareId) ?? []) {
      this.deliver(peer, { type: 'share-ended', reason });
      peer.stage = 'ended'; peer.socket.close(4003, reason);
    }
    this.peers.delete(shareId);
  }

  close() {
    for (const shareId of [...this.peers.keys()]) this.closeShare(shareId, 'interrupted');
  }
}

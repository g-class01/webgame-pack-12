// Serverless WebRTC: signaling is done by copy-pasting compressed SDP codes.
// Two data channels: "rel" (reliable, ordered) for game events and
// "fast" (unordered, no retransmits) for high-frequency position snapshots.

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const PREFIX = '1V1';

async function compress(str) {
  if (typeof CompressionStream === 'undefined') return 'R' + btoa(unescape(encodeURIComponent(str)));
  const stream = new Blob([str]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return 'Z' + btoa(bin);
}

async function decompress(code) {
  const kind = code[0], body = code.slice(1);
  if (kind === 'R') return decodeURIComponent(escape(atob(body)));
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(stream).text();
}

async function encodeDesc(desc) {
  return PREFIX + ':' + await compress(JSON.stringify({ t: desc.type, s: desc.sdp }));
}

async function decodeDesc(code) {
  code = code.trim().replace(/\s+/g, '');
  if (!code.startsWith(PREFIX + ':')) throw new Error('That does not look like a valid game code.');
  const o = JSON.parse(await decompress(code.slice(PREFIX.length + 1)));
  return { type: o.t, sdp: o.s };
}

function waitIceComplete(pc, timeout = 4000) {
  return new Promise(resolve => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    const timer = setTimeout(done, timeout);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export class Net {
  constructor() {
    this.pc = null;
    this.rel = null;
    this.fast = null;
    this.isHost = false;
    this.connected = false;
    this.rtt = 0;
    this.onOpen = () => {};
    this.onClose = () => {};
    this.onMessage = () => {};
    this._pingTimer = null;
  }

  _makePC() {
    this.close();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    pc.addEventListener('connectionstatechange', () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState) && this.connected) {
        // "disconnected" can recover; give it a moment
        setTimeout(() => {
          if (this.pc === pc && pc.connectionState !== 'connected' && this.connected) this._lost();
        }, pc.connectionState === 'disconnected' ? 4000 : 0);
      }
    });
    return pc;
  }

  _setupChannel(ch) {
    if (ch.label === 'rel') this.rel = ch; else this.fast = ch;
    ch.addEventListener('open', () => this._checkOpen());
    ch.addEventListener('close', () => { if (this.connected) this._lost(); });
    ch.addEventListener('message', e => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.t === 'ping') { this.send({ t: 'pong', ts: msg.ts }); return; }
      if (msg.t === 'pong') { const r = performance.now() - msg.ts; this.rtt = this.rtt ? this.rtt * 0.7 + r * 0.3 : r; return; }
      this.onMessage(msg);
    });
  }

  _checkOpen() {
    if (this.connected) return;
    if (this.rel?.readyState === 'open' && this.fast?.readyState === 'open') {
      this.connected = true;
      this._pingTimer = setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 1000);
      this.onOpen();
    }
  }

  _lost() {
    if (!this.connected) return;
    this.connected = false;
    clearInterval(this._pingTimer);
    this.onClose();
  }

  // Host step 1
  async createOffer() {
    this.isHost = true;
    const pc = this._makePC();
    this._setupChannel(pc.createDataChannel('rel', { ordered: true }));
    this._setupChannel(pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
    await pc.setLocalDescription(await pc.createOffer());
    await waitIceComplete(pc);
    return encodeDesc(pc.localDescription);
  }

  // Joiner step
  async acceptOffer(code) {
    this.isHost = false;
    const desc = await decodeDesc(code);
    if (desc.type !== 'offer') throw new Error('This is a reply code. Paste the HOST code here.');
    const pc = this._makePC();
    pc.addEventListener('datachannel', e => this._setupChannel(e.channel));
    await pc.setRemoteDescription(desc);
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIceComplete(pc);
    return encodeDesc(pc.localDescription);
  }

  // Host step 2
  async acceptAnswer(code) {
    const desc = await decodeDesc(code);
    if (desc.type !== 'answer') throw new Error('This is a host code. Paste the REPLY code from your opponent.');
    if (this.connected) throw new Error('Already connected.');
    if (!this.pc || this.pc.signalingState !== 'have-local-offer') throw new Error('This host code was already used. Press BACK and host again.');
    await this.pc.setRemoteDescription(desc);
  }

  send(msg) {
    if (this.rel?.readyState === 'open') this.rel.send(JSON.stringify(msg));
  }

  sendFast(msg) {
    if (this.fast?.readyState === 'open' && this.fast.bufferedAmount < 16384) this.fast.send(JSON.stringify(msg));
  }

  close() {
    clearInterval(this._pingTimer);
    const wasConnected = this.connected;
    this.connected = false;
    try { this.rel?.close(); this.fast?.close(); this.pc?.close(); } catch {}
    this.pc = this.rel = this.fast = null;
    return wasConnected;
  }
}

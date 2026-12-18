// Real WebRTC mesh voice. Signaling is relayed by the game server
// (Socket.IO 'voiceSignal'); media flows peer-to-peer. Proximity volume
// is applied per remote player based on in-game distance.
export class VoiceChat {
  constructor(socket, getLocalId, onStatus) {
    this.socket = socket;
    this.getLocalId = getLocalId;
    this.onStatus = onStatus || (() => {});
    this.peers = new Map(); // playerId -> {pc, audio, muted}
    this.localStream = null;
    this.mutedAll = false;
    this.pushToTalk = false;
    this.talking = false;
    this.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    socket.on('voiceSignal', ({ from, data }) => this.handleSignal(from, data));
  }

  async enable() {
    if (this.localStream) return true;
    try {
      const res = await fetch('/api/ice-servers');
      if (res.ok) this.iceServers = (await res.json()).iceServers;
    } catch { /* fall back to default STUN */ }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (err) {
      this.onStatus('Microphone denied — voice off. Check browser permissions (HTTPS required).');
      return false;
    }
    this.applyMicState();
    this.onStatus('Voice on 🎙️');
    return true;
  }

  applyMicState() {
    if (!this.localStream) return;
    const on = !this.pushToTalk || this.talking;
    this.localStream.getAudioTracks().forEach(t => { t.enabled = on; });
  }
  setPushToTalk(enabled) { this.pushToTalk = enabled; this.applyMicState(); }
  setTalking(talking) { this.talking = talking; this.applyMicState(); }
  setMutedAll(muted) {
    this.mutedAll = muted;
    this.peers.forEach(p => { p.audio.muted = muted || p.muted; });
  }
  setPlayerMuted(playerId, muted) {
    const p = this.peers.get(playerId);
    if (p) { p.muted = muted; p.audio.muted = muted || this.mutedAll; }
  }
  /** Proximity: full volume within 6 units, silent beyond 30. */
  setProximity(playerId, distance) {
    const p = this.peers.get(playerId);
    if (!p) return;
    p.audio.volume = distance <= 6 ? 1 : Math.max(0, 1 - (distance - 6) / 24);
  }

  peerFor(playerId) {
    let entry = this.peers.get(playerId);
    if (entry) return entry;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const audio = document.createElement('audio');
    audio.autoplay = true; audio.muted = this.mutedAll;
    document.body.appendChild(audio);
    entry = { pc, audio, muted: false };
    this.peers.set(playerId, entry);
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => pc.addTrack(track, this.localStream));
    }
    pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send(playerId, { kind: 'ice', candidate: e.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this.removePeer(playerId);
    };
    return entry;
  }
  send(to, data) { this.socket.emit('voiceSignal', { to, data }); }

  /** Call when a remote player appears; the lexicographically smaller id offers (avoids glare). */
  async connectTo(playerId) {
    if (!this.localStream || playerId === this.getLocalId()) return;
    const { pc } = this.peerFor(playerId);
    if (this.getLocalId() < playerId && pc.signalingState === 'stable' && !pc.localDescription) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.send(playerId, { kind: 'offer', sdp: pc.localDescription });
    }
  }

  async handleSignal(from, data) {
    if (!this.localStream) return;
    const { pc } = this.peerFor(from);
    try {
      if (data.kind === 'offer') {
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send(from, { kind: 'answer', sdp: pc.localDescription });
      } else if (data.kind === 'answer') {
        await pc.setRemoteDescription(data.sdp);
      } else if (data.kind === 'ice' && data.candidate) {
        await pc.addIceCandidate(data.candidate);
      }
    } catch (err) {
      console.warn('voice signal error', err);
    }
  }

  removePeer(playerId) {
    const entry = this.peers.get(playerId);
    if (!entry) return;
    entry.pc.close(); entry.audio.remove();
    this.peers.delete(playerId);
  }
  closeAll() {
    [...this.peers.keys()].forEach(id => this.removePeer(id));
    if (this.localStream) this.localStream.getTracks().forEach(t => t.stop());
    this.localStream = null;
  }
}

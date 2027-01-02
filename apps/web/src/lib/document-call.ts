import { ExternalE2EEKeyProvider, Room, RoomEvent, Track } from 'livekit-client';
import * as mls from 'ts-mls';
import { ed25519 } from '@noble/curves/ed25519.js';
export { callStatus } from './call-status';

type Member = { userId: string; deviceId: string; key: string; requiresP256?: boolean };
type Signed = { data: string; signature: string };
type Event =
  | { type: 'challenge'; nonce: string; userId: string }
  | { type: 'rotate'; id: string; epoch: number; roster: Member[] }
  | { type: 'packages'; epoch: number; packages: (Signed & { deviceId: string })[] }
  | ({ type: 'welcome'; epoch: number } & Signed)
  | { type: 'media'; epoch: number; token: string; url: string }
  | { type: 'denied'; reason: string }
  | { type: 'ended'; reason: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = (bytes: Uint8Array) => mls.bytesToBase64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const decode = (value: string) => mls.base64ToBytes(value.replaceAll('-','+').replaceAll('_','/'));
const bytes = (values: unknown[]) => encoder.encode(JSON.stringify(values));
function identity(credential: mls.Credential) {
  return credential.credentialType === mls.defaultCredentialTypes.basic && 'identity' in credential
    ? decoder.decode(credential.identity) : '';
}

const suiteName = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519';
const compatibilitySuite = 'MLS_128_DHKEMP256_AES128GCM_SHA256_P256';

async function supportsX25519() {
  const { hpke } = await mls.getCiphersuiteImpl(suiteName);
  // Test the same serialized recipient key and HPKE operations used by MLS Welcome.
  const pair = await hpke.generateKeyPair();
  const raw = await hpke.exportPrivateKey(pair.privateKey);
  try {
    const recipient = await hpke.importPrivateKey(raw);
    const info = encoder.encode('Converge HPKE check');
    const probe = crypto.getRandomValues(new Uint8Array(32));
    const { enc, ct } = await hpke.seal(pair.publicKey, probe, info);
    const opened = await hpke.open(recipient, enc, ct, info);
    return opened.length === probe.length && opened.every((byte, index) => byte === probe[index]);
  } finally {
    raw.fill(0);
  }
}

export async function createCallDevice() {
  const requiresP256 = !(await supportsX25519().catch(() => false));
  const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign','verify']).catch(error => {
    if (error.name !== 'NotSupportedError') throw error;
    return undefined;
  });
  if (!keys) {
    // Older WebKit provides WebCrypto but lacks Ed25519. Keep the wire format
    // and MLS suite identical and use the same implementation for both signatures.
    const { secretKey, publicKey } = ed25519.keygen();
    return {
      id: crypto.randomUUID(), key: encode(publicKey), native: false, requiresP256,
      async sign(message: unknown[]) { return encode(ed25519.sign(bytes(message), secretKey)); },
      dispose() { secretKey.fill(0); }
    };
  }
  const key = encode(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
  return {
    id: crypto.randomUUID(), key, native: true, requiresP256,
    async sign(message: unknown[]) {
      return encode(new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, bytes(message))));
    }
  };
}
type Device = Awaited<ReturnType<typeof createCallDevice>>;

function verify(member: Member, message: unknown[], signature: string) {
  if (!ed25519.verify(decode(signature), bytes(message), decode(member.key), { zip215: false }))
    throw Error('Chữ ký thiết bị không hợp lệ.');
}

async function newEpoch(event: Extract<Event, { type: 'rotate' }>, device: Device) {
  const { id, epoch, roster } = event;
  const own = roster.find(p => p.deviceId === device.id);
  if (!own || own.key !== device.key || new Set(roster.map(p => p.deviceId)).size !== roster.length)
    throw Error('Danh sách thiết bị không hợp lệ.');
  const useP256 = roster.some(member => member.requiresP256);
  const suite = await mls.getCiphersuiteImpl(useP256 ? compatibilitySuite : suiteName);
  if (!useP256 && !device.native) {
    suite.signature = {
      async keygen() {
        const { secretKey, publicKey } = ed25519.keygen();
        return { signKey: secretKey, publicKey };
      },
      async sign(key, data) { return ed25519.sign(data, key); },
      async verify(key, data, signature) { return ed25519.verify(signature, data, key, { zip215: false }); }
    };
  }
  const groupId = bytes(['converge-call-v1', id, epoch]);
  const local = await mls.generateKeyPackage({
    credential: { credentialType: mls.defaultCredentialTypes.basic, identity: encoder.encode(device.id) },
    cipherSuite: suite
  });
  const pins = new Map([[device.id, encode(local.publicPackage.leafNode.signaturePublicKey)]]);
  const context: mls.MlsContext = {
    cipherSuite: suite,
    authService: {
      batchSize: 32,
      async validateCredentialBatch(batches) {
        const valid = batches.flat().every(({ credential, signaturePublicKey }) =>
          pins.get(identity(credential)) === encode(signaturePublicKey));
        return valid ? { kind: 'ok' } : { kind: 'error', error: 'Invalid device' };
      }
    }
  };
  const signed = (type: string, data: string) => ['converge-call-v1', id, epoch, type, data];
  const packet = encode(mls.encode(mls.mlsMessageEncoder, {
    wireformat: mls.wireformats.mls_key_package, version: mls.protocolVersions.mls10, keyPackage: local.publicPackage
  }));
  let state: mls.ClientState | undefined;
  return {
    epoch,
    async package() {
      return { type: 'package', epoch, data: packet, signature: await device.sign(signed('package', packet)) };
    },
    async welcome(packages: (Signed & { deviceId: string })[]) {
      if (packages.length !== roster.length) throw Error('Invalid roster');
      const additions: mls.KeyPackage[] = [];
      for (const [index, item] of packages.entries()) {
        const member = roster[index];
        if (member.deviceId !== item.deviceId) throw Error('Invalid roster');
        verify(member, signed('package', item.data), item.signature);
        const message = mls.decode(mls.mlsMessageDecoder, decode(item.data));
        if (message?.wireformat !== mls.wireformats.mls_key_package) throw Error('Invalid package');
        const leaf = message.keyPackage.leafNode;
        if (identity(leaf.credential) !== member.deviceId) throw Error('Invalid identity');
        if (member.deviceId === device.id && packet !== item.data) throw Error('Changed package');
        pins.set(member.deviceId, encode(leaf.signaturePublicKey));
        if (index) additions.push(message.keyPackage);
      }
      if (roster[0].deviceId !== device.id) return;
      state = await mls.createGroup({ context, groupId, keyPackage: local.publicPackage, privateKeyPackage: local.privatePackage });
      let data = 'solo';
      if (additions.length) {
        const extraProposals = await Promise.all(additions.map(keyPackage =>
          mls.processKeyPackage({ context, state: state!, keyPackage })));
        const result = await mls.createCommit({ context, state, extraProposals, ratchetTreeExtension: true });
        state = result.newState;
        result.consumed.forEach(mls.zeroOutUint8Array);
        data = encode(mls.encode(mls.mlsMessageEncoder, result.welcome!));
      }
      return { type: 'welcome', epoch, data, signature: await device.sign(signed('welcome', data)) };
    },
    async accept(welcome: Signed, step: (reason: string) => void) {
      step('MLS_SIGNATURE');
      verify(roster[0], signed('welcome', welcome.data), welcome.signature);
      if (!state) {
        step('MLS_WELCOME');
        const message = mls.decode(mls.mlsMessageDecoder, decode(welcome.data));
        if (message?.wireformat !== mls.wireformats.mls_welcome) throw Error('Invalid welcome');
        step(useP256 ? 'MLS_JOIN_P256' : 'MLS_JOIN_X25519');
        state = await mls.joinGroup({ context, welcome: message.welcome, keyPackage: local.publicPackage, privateKeys: local.privatePackage });
      }
      step('MLS_MEMBERS');
      const members = mls.getGroupMembers(state);
      if (encode(state.groupContext.groupId) !== encode(groupId) || members.length !== roster.length ||
          new Set(members.map(leaf => identity(leaf.credential))).size !== roster.length ||
          members.some(leaf => pins.get(identity(leaf.credential)) !== encode(leaf.signaturePublicKey))) throw Error('Invalid group');
      step('MLS_EXPORT');
      const secret = state.keySchedule.exporterSecret;
      const media = await mls.mlsExporter(secret, 'Converge LiveKit media v1', groupId, 32, suite);
      const confirmation = await mls.mlsExporter(secret, 'Converge confirmation v1', groupId, 32, suite);
      step('MEDIA_KEY');
      const keys = new ExternalE2EEKeyProvider();
      try { await keys.setKey(mls.bytesToArrayBuffer(media)); }
      finally { media.fill(0); }
      return { keys, confirmation: encode(confirmation) };
    }
  };
}

export function openDocumentCall(options: {
  documentId: string; mode: 'start' | 'join'; device: Device;
  tracks?: MediaStreamTrack[]; onRoom?: (room: Room | undefined) => void;
  onEnded?: (reason: string) => void; worker?: () => Worker;
  onDenied?: (reason: string) => void;
  onRoster?: (roster: Member[]) => void;
}) {
  const { device, documentId, mode } = options;
  const tracks = [...options.tracks ?? []];
  const published = new Map<MediaStreamTrack, MediaStreamTrack>();
  const address = new URL('/api/documents/' + documentId + '/call/socket', location.href);
  address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (process.env.NEXT_PUBLIC_SYNC_URL) {
    const sync = new URL(process.env.NEXT_PUBLIC_SYNC_URL, address);
    address.host = sync.host;
    address.protocol = sync.protocol;
  } else if (location.port === '3000') address.port = '3388';
  const socket = new WebSocket(address);
  let epoch: Awaited<ReturnType<typeof newEpoch>> | undefined;
  let keys: ExternalE2EEKeyProvider | undefined;
  let room: Room | undefined;
  let worker: Worker | undefined;
  let generation = 0;
  let closed = false;
  let pending = Promise.resolve();
  for (const track of tracks) track.enabled = false;
  function pause() {
    generation++;
    for (const copy of published.values()) copy.stop();
    published.clear();
    for (const track of tracks) track.enabled = false;
    if (room) {
      void room.disconnect();
      room = undefined;
      options.onRoom?.(undefined);
    }
    worker?.terminate();
    worker = undefined;
    keys = undefined;
    epoch = undefined;
  }
  function close(reason: string) {
    if (closed) return;
    closed = true;
    pause();
    socket.close();
    device.dispose?.();
    for (const track of tracks) track.stop();
    window.removeEventListener('offline', offline);
    options.onEnded?.(reason);
  }
  const offline = () => close('OFFLINE');
  window.addEventListener('offline', offline);
  const send = (value: unknown) => socket.send(JSON.stringify(value));
  socket.onclose = () => close('DISCONNECTED');
  const failedStep = {
    challenge: 'DEVICE_SIGNATURE', rotate: 'MLS_PACKAGE', packages: 'MLS_GROUP',
    welcome: 'MLS_WELCOME', media: 'MEDIA_SETUP'
  };
  socket.onmessage = ({ data }) => {
    const event: Event = JSON.parse(data);
    if (event.type === 'ended') return close(event.reason);
    if (event.type === 'denied') return options.onDenied?.(event.reason);
    if (event.type === 'rotate') {
      pause();
      options.onRoster?.(event.roster);
    }
    const current = generation;
    let failure = failedStep[event.type];
    pending = pending.then(async () => {
      if (closed || current !== generation) return;
      if (event.type === 'challenge') {
        const signature = await device.sign(['converge-device-v1', event.nonce, event.userId, documentId, device.id, mode, device.requiresP256]);
        send({ type: 'enter', mode, deviceId: device.id, key: device.key, requiresP256: device.requiresP256, signature });
      } else if (event.type === 'rotate') {
        const next = await newEpoch(event, device);
        const packet = await next.package();
        if (current !== generation) return;
        epoch = next;
        send(packet);
      } else if (event.epoch === epoch?.epoch) {
        if (event.type === 'packages') {
          const welcome = await epoch.welcome(event.packages);
          if (welcome && current === generation) send(welcome);
        } else if (event.type === 'welcome') {
          const result = await epoch.accept(event, reason => { failure = reason; });
          if (current !== generation) return;
          keys = result.keys;
          send({ type: 'ready', epoch: event.epoch, confirmation: result.confirmation });
        } else if (event.type === 'media') {
          if (!keys || room) throw Error('Invalid media state');
          worker = options.worker?.() ?? new Worker(new URL('livekit-client/e2ee-worker', import.meta.url));
          const active = new Room({ encryption: { keyProvider: keys, worker } });
          room = active;
          const fail = () => { if (room === active) close('MEDIA_FAILED'); };
          active.on(RoomEvent.Reconnecting, fail).on(RoomEvent.SignalReconnecting, fail)
            .on(RoomEvent.Disconnected, fail).on(RoomEvent.EncryptionError, fail)
            .on(RoomEvent.TrackSubscribed, (_, publication) => { if (!publication.isEncrypted) fail(); });
          await active.setE2EEEnabled(true);
          await active.connect(event.url, event.token);
          if (current !== generation) return;
          if (!active.isE2EEEnabled) throw Error('Mã hóa cuộc gọi chưa sẵn sàng.');
          for (const track of [...tracks]) {
            if (current !== generation) return;
            track.enabled = true;
            await publish(active, track);
          }
          if (current === generation) options.onRoom?.(active);
        }
      }
    }).catch(() => { if (current === generation) close(failure); });
  };
  async function publish(active: Room, track: MediaStreamTrack) {
    const copy = track.clone();
    published.set(track, copy);
    const publication = await active.localParticipant.publishTrack(copy, {
      source: track.kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera
    });
    if (!publication.isEncrypted && active === room) {
      close('MEDIA_FAILED');
      throw Error('Mã hóa cuộc gọi chưa sẵn sàng.');
    }
  }
  return {
    async replaceTrack(kind: 'audio' | 'video', next?: MediaStreamTrack) {
      const active = room;
      if (!active || closed || !active.isE2EEEnabled) {
        next?.stop();
        throw Error('Đang kết nối lại cuộc gọi.');
      }
      const index = tracks.findIndex(track => track.kind === kind);
      const previous = tracks[index];
      if (previous) {
        tracks.splice(index, 1);
        previous.stop();
      }
      if (next) {
        next.enabled = false;
        tracks.push(next);
      }
      try {
        const copy = previous && published.get(previous);
        if (copy) {
          published.delete(previous);
          copy.stop();
          await active.localParticipant.unpublishTrack(copy);
        }
        if (next && active === room) {
          next.enabled = true;
          await publish(active, next);
        }
      } catch (error) {
        if (active !== room) return;
        close('MEDIA_FAILED');
        throw error;
      }
    },
    leave() { close('LEFT'); },
    end() { send({ type: 'end' }); }
  };
}

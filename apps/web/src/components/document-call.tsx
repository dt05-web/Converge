"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LockKeyhole, Maximize2, Mic, MicOff, Minimize2, Phone, PhoneOff, Settings2, Video, VideoOff, Volume2, X } from 'lucide-react';
import type { Room, RemoteTrack, Participant } from 'livekit-client';
import type { Member, User } from '@/lib/api';
import type { openDocumentCall } from '@/lib/document-call';
import { callStatus } from '@/lib/call-status';
import { useFocusLayer } from '@/lib/use-focus-layer';
import './document-call.css';

type Props = { documentId: string; user: User; members: Member[]; owner: boolean };
type Kind = 'audio' | 'video';
type Call = ReturnType<typeof openDocumentCall>;
type Status = Awaited<ReturnType<typeof callStatus>>;
type Roster = { userId: string; deviceId: string }[];
type Tracks = Partial<Record<Kind, MediaStreamTrack>>;

const errors: Record<string, string> = {
  ACCESS_REVOKED: 'Bạn không còn quyền tham gia cuộc gọi.',
  OFFLINE: 'Mất kết nối mạng. Hãy tham gia lại khi có mạng.',
  END_FORBIDDEN: 'Chỉ người bắt đầu hoặc chủ tài liệu được kết thúc cuộc gọi.',
  KEY_MISMATCH: 'Không xác nhận được khóa mã hóa của nhóm.',
  KEY_TIMEOUT: 'Quá thời gian thiết lập mã hóa. Hãy thử lại.',
  MEDIA_FAILED: 'Kết nối âm thanh hoặc hình ảnh bị gián đoạn. Hãy tham gia lại.',
  DISCONNECTED: 'Không thể kết nối cuộc gọi. Hãy kiểm tra quyền truy cập và thử lại.',
  DEVICE_SIGNATURE: 'Không thể xác thực chữ ký của thiết bị.',
  MLS_PACKAGE: 'Không thể tạo gói khóa cho cuộc gọi.',
  MLS_GROUP: 'Không thể thiết lập nhóm mã hóa.',
  MLS_SIGNATURE: 'Không thể xác minh chữ ký của thiết bị tạo phòng.',
  MLS_WELCOME: 'Không thể đọc lời mời vào phòng mã hóa.',
  MLS_JOIN_P256: 'Không thể xác nhận khóa phòng bằng MLS (P-256).',
  MLS_JOIN_X25519: 'Không thể xác nhận khóa phòng bằng MLS (X25519).',
  MLS_MEMBERS: 'Không thể xác minh danh sách thiết bị trong phòng mã hóa.',
  MLS_EXPORT: 'Không thể tạo khóa âm thanh và video từ khóa phòng.',
  MEDIA_KEY: 'Trình duyệt không thể nạp khóa mã hóa vào LiveKit.',
  MEDIA_SETUP: 'Không thể kết nối âm thanh và video đã mã hóa.'
};

function Media({ track }: { track: RemoteTrack }) {
  const element = useRef<HTMLMediaElement>(null);
  useEffect(() => {
    const node = element.current!;
    track.attach(node);
    return () => { track.detach(node); };
  }, [track]);
  return track.kind === 'audio'
    ? <audio ref={element as React.Ref<HTMLAudioElement>} autoPlay />
    : <video ref={element as React.Ref<HTMLVideoElement>} autoPlay playsInline muted />;
}

function Preview({ track }: { track: MediaStreamTrack }) {
  const element = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = element.current!;
    video.srcObject = new MediaStream([track]);
    return () => { video.srcObject = null; };
  }, [track]);
  return <video className="call-self" ref={element} autoPlay playsInline muted />;
}

function Tile({ name, video, local, muted, speaking }: {
  name: string; video?: RemoteTrack; local?: MediaStreamTrack; muted: boolean; speaking?: boolean;
}) {
  return <div className={speaking ? 'call-tile speaking' : 'call-tile'}>
    {local ? <Preview track={local} /> : video ? <Media track={video} /> :
      <span className="call-initials" aria-hidden="true">{name.trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toUpperCase()}</span>}
    <span className="call-name">{muted && <MicOff size={13} aria-label="Đã tắt mic" />}<span>{name}</span></span>
  </div>;
}

function Participants({ room, roster, members, user, tracks, compact }: Pick<Props, 'members' | 'user'> & {
  room: Room; roster: Roster; tracks: Tracks; compact: boolean;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(value => value + 1);
    const events = ['trackSubscribed','trackUnsubscribed','trackMuted','trackUnmuted','activeSpeakersChanged',
      'participantConnected','participantDisconnected','audioPlaybackChanged','localTrackPublished','localTrackUnpublished'] as const;
    for (const event of events) room.on(event, update);
    update();
    return () => { for (const event of events) room.off(event, update); };
  }, [room]);
  const peers = roster.filter(p => p.userId !== user.id).map(p => ({
    ...p, participant: room.remoteParticipants.get(p.deviceId),
    name: members.find(m => m.userId === p.userId)?.name ?? 'Người tham gia'
  }));
  const speaker = peers.find(p => p.participant?.isSpeaking) ?? peers[0];
  function track(participant: Participant | undefined, kind: Kind) {
    const publication = [...participant?.trackPublications.values() ?? []].find(p => p.kind === kind);
    return publication?.isEncrypted && !publication.isMuted ? publication.track as RemoteTrack | undefined : undefined;
  }
  return <>
    {peers.map(p => {
      const audio = track(p.participant, 'audio');
      return audio && <Media key={p.deviceId} track={audio} />;
    })}
    {!room.canPlaybackAudio && <button className="call-audio" onClick={() => void room.startAudio()}>
      <Volume2 size={16} />Bật âm thanh
    </button>}
    <div className="call-grid" data-count={peers.length + 1}>
      {(compact ? (speaker ? [speaker] : []) : peers).map(p =>
        <Tile key={p.deviceId} name={p.name} video={track(p.participant, 'video')}
          muted={!p.participant?.isMicrophoneEnabled} speaking={p.participant?.isSpeaking} />)}
      {(!compact || !speaker) && <Tile name="Bạn" local={tracks.video} muted={!tracks.audio} speaking={room.localParticipant.isSpeaking} />}
    </div>
  </>;
}

function DeviceControls({ tracks, busy, toggle }: {
  tracks: Tracks; busy: boolean; toggle: (kind: Kind) => void;
}) {
  const mic = tracks.audio ? 'Tắt mic' : 'Bật mic';
  const camera = tracks.video ? 'Tắt camera' : 'Bật camera';
  return <>
    <button type="button" className="call-control" aria-label={mic} title={mic} aria-pressed={!!tracks.audio}
      disabled={busy} onClick={() => toggle('audio')}>{tracks.audio ? <Mic /> : <MicOff />}</button>
    <button type="button" className="call-control" aria-label={camera} title={camera} aria-pressed={!!tracks.video}
      disabled={busy} onClick={() => toggle('video')}>{tracks.video ? <Video /> : <VideoOff />}</button>
  </>;
}

export function DocumentCall({ documentId, user, members, owner }: Props) {
  const [status, setStatus] = useState<Status>();
  const [setup, setSetup] = useState(false);
  const [active, setActive] = useState(false);
  const [room, setRoom] = useState<Room>();
  const [roster, setRoster] = useState<Roster>([]);
  const [compact, setCompact] = useState(false);
  const [settings, setSettings] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tracks, setTracks] = useState<Tracks>({});
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState<Partial<Record<Kind, string>>>({});
  const [canEnd, setCanEnd] = useState(false);
  const [left, setLeft] = useState(false);
  const call = useRef<Call | null>(null);
  const current = useRef<Tracks>({});
  const generation = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const refresh = useCallback(async () => {
    try {
      const next = await callStatus(documentId);
      setStatus(next);
    } catch { setStatus(undefined); }
  }, [documentId]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (!document.hidden && !call.current) void refresh(); }, 8000);
    const focus = () => { if (!call.current) void refresh(); };
    window.addEventListener('focus', focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', focus);
      generation.current++;
      call.current?.leave();
      for (const track of Object.values(current.current)) track?.stop();
    };
  }, [refresh]);
  const enumerate = useCallback(async () => {
    try { setDevices(await navigator.mediaDevices.enumerateDevices()); } catch { setDevices([]); }
  }, []);
  useEffect(() => {
    if (!setup && !active) return;
    void enumerate();
    navigator.mediaDevices?.addEventListener('devicechange', enumerate);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', enumerate);
  }, [setup, active, enumerate]);
  function reset() {
    generation.current++;
    for (const track of Object.values(current.current)) track?.stop();
    current.current = {};
    setTracks({});
    setBusy(false);
    setSetup(false);
    setSettings(false);
    setCompact(false);
    setConfirmEnd(false);
    setRoom(undefined);
    setActive(false);
    setRoster([]);
    call.current = null;
    void refresh();
  }
  function cancel() {
    setError('');
    reset();
  }
  useFocusLayer(panel, setup, cancel, { returnFocus: launcher, priority: 70 });

  async function changeTrack(kind: Kind, id?: string) {
    if (busy) return;
    const request = generation.current;
    setBusy(true);
    setError('');
    let next: MediaStreamTrack | undefined;
    try {
      const previous = current.current[kind];
      if (!previous || id !== undefined) {
        const deviceId = id ?? selected[kind];
        const constraints = deviceId ? { deviceId: { exact: deviceId } } : true;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: kind === 'audio' ? constraints : false, video: kind === 'video' ? constraints : false
        });
        next = stream.getTracks()[0];
        if (!next) throw Error('No media');
      }
      if (generation.current !== request) { next?.stop(); return; }
      if (call.current) await call.current.replaceTrack(kind, next);
      else previous?.stop();
      if (generation.current !== request) { next?.stop(); return; }
      current.current = { ...current.current };
      if (next) current.current[kind] = next;
      else delete current.current[kind];
      setTracks(current.current);
      if (next) {
        setSelected(value => ({ ...value, [kind]: next?.getSettings().deviceId ?? id ?? '' }));
        next.onended = () => {
          if (current.current[kind] !== next) return;
          current.current = { ...current.current };
          delete current.current[kind];
          void call.current?.replaceTrack(kind).catch(() => {});
          setTracks(current.current);
          setError('Thiết bị đã ngắt kết nối. Hãy chọn lại thiết bị.');
        };
        void enumerate();
      }
    } catch {
      next?.stop();
      if (request === generation.current)
        setError(kind === 'audio' ? 'Không mở được mic. Hãy kiểm tra quyền truy cập và thiết bị.' : 'Không mở được camera. Hãy kiểm tra quyền truy cập và thiết bị.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  async function enter() {
    if (!status || busy || call.current) return;
    if (!window.RTCPeerConnection || !window.crypto?.subtle) {
      setError('Trình duyệt này không hỗ trợ cuộc gọi mã hóa. Hãy dùng trình duyệt khác.');
      return;
    }
    if (!('RTCRtpScriptTransform' in window) && !('createEncodedStreams' in RTCRtpSender.prototype)) {
      setError('Trình duyệt chưa hỗ trợ mã hóa âm thanh và video. Hãy cập nhật iOS hoặc dùng thiết bị khác.');
      return;
    }
    const request = generation.current;
    setError('');
    setBusy(true);
    try {
      const { createCallDevice, openDocumentCall } = await import('@/lib/document-call');
      const device = await createCallDevice();
      if (request !== generation.current) { device.dispose?.(); return; }
      const mode = status.callId ? 'join' : 'start';
      setCanEnd(mode === 'start');
      call.current = openDocumentCall({
        documentId, mode, device, tracks: Object.values(current.current).filter(Boolean),
        onRoster: setRoster,
        onRoom: setRoom,
        onDenied: reason => setError(errors[reason]),
        onEnded: reason => {
          if (request !== generation.current) return;
          reset();
          setError(errors[reason] ?? '');
        }
      });
      setActive(true);
      setSetup(false);
      setSettings(false);
    } catch {
      if (request === generation.current) setError('Không thể thiết lập mã hóa trên thiết bị này.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  if (!status?.enabled && !active && !setup && !error) return null;
  const label = active ? 'Mở cuộc gọi' : status?.callId ? 'Tham gia cuộc gọi' : 'Gọi trong tài liệu';
  const ready = !!room?.isE2EEEnabled;
  const compactLabel = compact ? 'Mở rộng cuộc gọi' : 'Thu nhỏ cuộc gọi';
  const closePanel = () => { if (active) setCompact(true); else cancel(); };
  const panelContent = (active || setup || error) && <section ref={panel}
    className={['document-call', setup ? 'call-setup' : '', compact ? 'call-compact' : '', left ? 'call-left' : ''].join(' ')}
    role={setup ? 'dialog' : 'region'} aria-modal={setup || undefined} aria-label="Cuộc gọi trong tài liệu"
    tabIndex={-1} onKeyDown={e => { if (e.key === 'Escape' && active && !compact) closePanel(); }}>
    <header className="call-header">
      <div className="call-heading">
        {!compact && <strong>{active ? 'Cuộc gọi' : label}{active && roster.length > 0 && <span> · {roster.length} người</span>}</strong>}
        {(active || setup) && <span role="status" className={ready ? 'call-secure' : 'call-pending'}>
          <LockKeyhole size={14} />{ready ? 'Mã hóa đầu cuối' : active ? 'Đang thiết lập mã hóa…' : 'Mã hóa đầu cuối khi kết nối'}
        </span>}
      </div>
      {active ? <button className="call-icon" aria-label={compactLabel} title={compactLabel}
        onClick={() => { setCompact(!compact); setSettings(false); setConfirmEnd(false); }}>
        {compact ? <Maximize2 /> : <Minimize2 />}
      </button> : <button className="call-icon" aria-label="Đóng cuộc gọi" onClick={cancel}><X /></button>}
    </header>
    {setup && <Tile name={user.name} local={tracks.video} muted={!tracks.audio} />}
    {active && room && <Participants room={room} roster={roster} user={user} members={members}
      tracks={tracks} compact={compact} />}
    {active && !room && !compact && <p className="call-wait">Đang kết nối cuộc gọi…</p>}
    {setup && !navigator.mediaDevices?.getUserMedia && <p className="call-error" role="alert">
      Trình duyệt không hỗ trợ mic và camera trên trang này.
    </p>}
    {error && <p className="call-error" role="alert">{error}</p>}
    {(active || setup) && <>
      {settings && !compact && <div className="call-settings">
        {(['audio','video'] as const).map(kind => <label key={kind}>
          {kind === 'audio' ? 'Mic' : 'Camera'}
          <select disabled={busy} value={selected[kind] ?? ''} onChange={event => {
            const id = event.target.value;
            if (tracks[kind]) void changeTrack(kind, id);
            else setSelected(value => ({ ...value, [kind]: id }));
          }}>
            <option value="">Mặc định</option>
            {devices.filter(d => d.kind === kind + 'input' && d.deviceId).map((device, i) =>
              <option key={device.deviceId} value={device.deviceId}>{device.label || (kind === 'audio' ? 'Mic ' : 'Camera ') + (i + 1)}</option>)}
          </select>
        </label>)}
        {active && <button className="call-text" onClick={() => setLeft(!left)}>Chuyển sang bên {left ? 'phải' : 'trái'}</button>}
      </div>}
      <div className="call-controls">
        <DeviceControls tracks={tracks} busy={busy || !navigator.mediaDevices?.getUserMedia || (active && !ready)} toggle={kind => void changeTrack(kind)} />
        {!compact && <button type="button" className="call-control" title="Chọn thiết bị" aria-label="Chọn thiết bị"
          aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 /></button>}
        {active && <button className="call-control hangup" title="Rời cuộc gọi" aria-label="Rời cuộc gọi"
          onClick={() => call.current?.leave()}><PhoneOff /></button>}
      </div>
      {setup && <button className="call-join" disabled={busy || !status || (!status.callId && !status.canStart)} onClick={() => void enter()}>
        <Phone size={17} />{status?.callId ? 'Tham gia' : 'Bắt đầu cuộc gọi'}
      </button>}
      {setup && !status?.callId && !status?.canStart && <p className="call-wait">Chưa có cuộc gọi. Hãy chờ người chỉnh sửa bắt đầu.</p>}
      {active && (canEnd || owner) && !compact && <div className="call-end">
        {confirmEnd ? <><button className="call-text" onClick={() => setConfirmEnd(false)}>Hủy</button>
          <button className="call-text danger" onClick={() => call.current?.end()}>Xác nhận kết thúc</button></> :
          <button className="call-text" onClick={() => setConfirmEnd(true)}>Kết thúc cho mọi người</button>}
      </div>}
    </>}
  </section>;
  return <>
    {status?.enabled && <button type="button" className="document-call-launcher" title={label} aria-label={label}
      ref={launcher} aria-expanded={setup || (active && !compact)}
      onClick={() => {
        if (active) { setCompact(false); return; }
        setError('');
        setSetup(true);
        void refresh();
      }}>
      <Video size={19} />{!active && !!status.participants && <span>{status.participants}</span>}
    </button>}
    {panelContent && createPortal(setup ? <div className="call-backdrop" onMouseDown={event => {
      if (event.currentTarget === event.target) cancel();
    }}>{panelContent}</div> : panelContent, document.body)}
  </>;
}

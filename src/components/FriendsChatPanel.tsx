import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  ArrowLeftRight,
  Check,
  Clock,
  Cloud,
  CornerUpRight,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MoreVertical,
  Pencil,
  Phone,
  PhoneCall,
  PhoneOff,
  Plus,
  RefreshCcw,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { auth, signInUserWithGmail } from '../lib/firebase';
import {
  fetchUserSocialFromCloud,
  syncUserSocialToCloud,
} from '../lib/firebasePublicSync';
import { formatStaffRoleLabel, useLanguage, type AppLang } from '../lib/i18n';
import type {
  ActiveCallSession,
  CallMediaType,
  ChatDirectoryPerson,
  DirectChatMessage,
  DirectConversation,
  FriendRequest,
  UserProfile,
} from '../types/school';

interface SocialOverviewResponse {
  people: ChatDirectoryPerson[];
  friendRequests: FriendRequest[];
  conversations: DirectConversation[];
  activeCalls?: ActiveCallSession[];
  totalUnread: number;
  pendingIncomingCount: number;
  onlineUserIds: string[];
}

interface FriendsChatPanelProps {
  currentUser: UserProfile;
  refreshTick?: number;
  onBadgeChange?: (count: number) => void;
}

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

function unlockSharedAudio() {
  try {
    const ctx = getSharedAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  } catch {
    // Ignore AudioContext unlock issues
  }
}

function playGentleRingTone() {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.setValueAtTime(659.25, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.05, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.45);
  } catch {
    // Ignore ringtone errors
  }
}

function useAudioLevel(stream: MediaStream | null, active: boolean): { level: number; isSpeaking: boolean } {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!active || !stream) {
      setLevel(0);
      return;
    }
    const audioTracks = stream.getAudioTracks().filter((t) => t.readyState !== 'ended');
    if (audioTracks.length === 0) {
      setLevel(0);
      return;
    }
    const ctx = getSharedAudioContext();
    if (!ctx) {
      setLevel(0);
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let silentGain: GainNode | null = null;
    let timerId: number | null = null;

    try {
      const audioOnlyStream = new MediaStream(audioTracks);
      source = ctx.createMediaStreamSource(audioOnlyStream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      // Zero-gain sink ensures Chromium keeps analyzing WebRTC audio without echoing
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(analyser);
      analyser.connect(silentGain);
      silentGain.connect(ctx.destination);

      const data = new Uint8Array(analyser.frequencyBinCount);
      timerId = window.setInterval(() => {
        if (!analyser) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i];
        }
        const avg = sum / (data.length * 255);
        setLevel(avg);
      }, 120);
    } catch {
      setLevel(0);
    }

    return () => {
      if (timerId !== null) window.clearInterval(timerId);
      try {
        source?.disconnect();
        analyser?.disconnect();
        silentGain?.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [stream, active]);

  return { level, isSpeaking: level > 0.03 };
}

function formatCallDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function generateClientMsgId(): string {
  if (typeof window.crypto?.randomUUID === 'function') {
    return `dmsg-${window.crypto.randomUUID().slice(0, 14)}`;
  }
  return `dmsg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatPersonRole(person: ChatDirectoryPerson, lang: AppLang): string {
  if (person.role === 'admin') return 'Director of the School';
  if (person.role === 'student') {
    return person.preferredClass ? `Student · ${person.preferredClass}` : 'Student / Learner';
  }
  if (person.role === 'teacher') {
    const roleLabel = formatStaffRoleLabel(person.staffRole, lang);
    return person.subjectSpecialty ? `${roleLabel} · ${person.subjectSpecialty}` : roleLabel;
  }
  return 'Parent / Guardian';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function MediaStreamVideo({
  stream,
  muted = true,
  mirrored = false,
  className = '',
}: {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream && el.paused) {
      void el.play().catch(() => undefined);
    }
  }, [stream, muted]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={`${className} ${mirrored ? 'scale-x-[-1]' : ''}`}
    />
  );
}

function RemoteAudioElement({
  stream,
  speakerMuted = false,
  retryTrigger = 0,
  onBlockedChange,
}: {
  stream: MediaStream;
  speakerMuted?: boolean;
  retryTrigger?: number;
  onBlockedChange?: (blocked: boolean) => void;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const tryPlay = () => {
      el.muted = speakerMuted;
      el.volume = 1;
      void el
        .play()
        .then(() => onBlockedChange?.(false))
        .catch(() => onBlockedChange?.(true));
    };

    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    tryPlay();

    const handleAddTrack = () => tryPlay();
    stream.addEventListener('addtrack', handleAddTrack);
    return () => {
      stream.removeEventListener('addtrack', handleAddTrack);
    };
  }, [stream, speakerMuted, retryTrigger]);

  return <audio ref={ref} autoPlay playsInline muted={speakerMuted} className="hidden" />;
}

function SpeakingAvatarTile({
  name,
  photoUrl,
  stream,
  statusText,
  large = false,
}: {
  name: string;
  photoUrl?: string;
  stream: MediaStream | null;
  statusText: string;
  large?: boolean;
}) {
  const { isSpeaking } = useAudioLevel(stream, Boolean(stream));
  const ringClass = isSpeaking
    ? 'ring-4 ring-emerald-400 shadow-[0_0_30px_rgba(52,211,153,0.45)] scale-105'
    : 'ring-2 ring-white/20';

  return (
    <div className="flex flex-col items-center justify-center gap-3 text-center px-4">
      <div className="relative">
        {isSpeaking && (
          <span className="absolute -inset-2.5 rounded-full bg-emerald-400/20 animate-ping" />
        )}
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={name}
            referrerPolicy="no-referrer"
            className={`relative rounded-full object-cover transition-all duration-150 ${ringClass} ${
              large ? 'w-24 h-24 sm:w-28 sm:h-28' : 'w-14 h-14'
            }`}
          />
        ) : (
          <div
            className={`relative rounded-full bg-[#14532D] text-white flex items-center justify-center font-semibold transition-all duration-150 ${ringClass} ${
              large ? 'w-24 h-24 sm:w-28 sm:h-28 text-2xl' : 'w-14 h-14 text-base'
            }`}
          >
            {getInitials(name)}
          </div>
        )}
      </div>
      <div>
        <p className={`${large ? 'text-base sm:text-lg' : 'text-xs'} font-semibold text-white`}>
          {name}
        </p>
        <p
          className={`${large ? 'text-xs' : 'text-[11px]'} mt-0.5 ${
            isSpeaking ? 'text-emerald-300 font-medium' : 'text-stone-300'
          }`}
        >
          {isSpeaking ? 'Speaking...' : statusText}
        </p>
      </div>
    </div>
  );
}

export function FriendsChatPanel({
  currentUser,
  refreshTick = 0,
  onBadgeChange,
}: FriendsChatPanelProps) {
  const { lang } = useLanguage();
  const [people, setPeople] = useState<ChatDirectoryPerson[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [conversations, setConversations] = useState<DirectConversation[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(`gsk_social_conv_${currentUser.id}`) || null;
    } catch {
      return null;
    }
  });
  const [filterMode, setFilterMode] = useState<'all' | 'friends' | 'groups' | 'online'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmUnfriendId, setConfirmUnfriendId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [forwardingMsg, setForwardingMsg] = useState<DirectChatMessage | null>(null);
  const [forwardTargetConvId, setForwardTargetConvId] = useState('');
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);

  // Group chat modals state
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [groupMemberSearch, setGroupMemberSearch] = useState('');
  const [selectedGroupMemberIds, setSelectedGroupMemberIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [showAddMembersModal, setShowAddMembersModal] = useState(false);
  const [addMemberIds, setAddMemberIds] = useState<string[]>([]);
  const [addMemberSearch, setAddMemberSearch] = useState('');
  const [addingMembers, setAddingMembers] = useState(false);

  const [showGroupMembersModal, setShowGroupMembersModal] = useState(false);

  // Real-time WebRTC audio/video call state
  const [activeCallsByConv, setActiveCallsByConv] = useState<Record<string, ActiveCallSession>>({});
  const [joinedCall, setJoinedCall] = useState<ActiveCallSession | null>(null);
  const [incomingRingCall, setIncomingRingCall] = useState<{
    call: ActiveCallSession;
    callerName: string;
  } | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteMediaMeta, setRemoteMediaMeta] = useState<
    Record<string, { hasVideo: boolean; hasAudio: boolean; rev: number }>
  >({});
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [isCallExpanded, setIsCallExpanded] = useState(true);
  const [swapSelfAndRemote, setSwapSelfAndRemote] = useState(false);
  const [cameraFacingMode, setCameraFacingMode] = useState<'user' | 'environment'>('user');
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const [audioBlockedPeers, setAudioBlockedPeers] = useState<Record<string, boolean>>({});
  const [audioRetryTick, setAudioRetryTick] = useState(0);
  const [callBusy, setCallBusy] = useState(false);
  const [peerStates, setPeerStates] = useState<Record<string, string>>({});
  const [fbSocialUser, setFbSocialUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [cloudBackingUp, setCloudBackingUp] = useState(false);
  const [socialReadyForCloud, setSocialReadyForCloud] = useState(false);

  const restoredCloudKeyRef = useRef<string | null>(null);
  const selectedConvIdRef = useRef<string | null>(selectedConvId);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const joinedCallRef = useRef<ActiveCallSession | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remotePeerStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const iceRestartTimersRef = useRef<Map<string, number>>(new Map());
  const rtcConfigRef = useRef<RTCConfiguration>({
    iceServers: [
      {
        urls: [
          'stun:stun.l.google.com:19302',
          'stun:stun1.l.google.com:19302',
          'stun:stun2.l.google.com:19302',
          'stun:stun3.l.google.com:19302',
          'stun:stun4.l.google.com:19302',
          'stun:stun.cloudflare.com:3478',
        ],
      },
    ],
    iceCandidatePoolSize: 8,
  });

  useEffect(() => {
    apiFetch<RTCConfiguration>('/api/rtc/ice-config')
      .then((cfg) => {
        if (cfg && Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
          rtcConfigRef.current = { ...cfg, iceCandidatePoolSize: cfg.iceCandidatePoolSize ?? 8 };
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    joinedCallRef.current = joinedCall;
  }, [joinedCall]);

  // Live call duration timer
  useEffect(() => {
    if (!joinedCall) {
      setCallElapsedSec(0);
      return;
    }
    const startMs = Date.parse(joinedCall.startedAt) || Date.now();
    setCallElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    const timer = window.setInterval(() => {
      setCallElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [joinedCall?.id]);

  // Subtle incoming call ring chime while ringing
  useEffect(() => {
    if (!incomingRingCall || joinedCall) return;
    playGentleRingTone();
    const timer = window.setInterval(playGentleRingTone, 2600);
    return () => window.clearInterval(timer);
  }, [incomingRingCall?.call.id, joinedCall?.id]);

  useEffect(() => {
    selectedConvIdRef.current = selectedConvId;
    try {
      if (selectedConvId) {
        window.sessionStorage.setItem(`gsk_social_conv_${currentUser.id}`, selectedConvId);
      } else {
        window.sessionStorage.removeItem(`gsk_social_conv_${currentUser.id}`);
      }
    } catch {
      // Ignore storage errors
    }
  }, [selectedConvId, currentUser.id]);

  function showNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3500);
  }

  function applyOverview(data: SocialOverviewResponse) {
    setPeople(data.people || []);
    setFriendRequests(data.friendRequests || []);
    setConversations(data.conversations || []);
    setOnlineUserIds(data.onlineUserIds || []);
    setSocialReadyForCloud(true);
    if (Array.isArray(data.activeCalls)) {
      const callMap: Record<string, ActiveCallSession> = {};
      for (const c of data.activeCalls) {
        callMap[c.conversationId] = c;
      }
      setActiveCallsByConv(callMap);
    }
    setSelectedConvId((prev) => {
      if (prev && (data.conversations || []).some((c) => c.id === prev)) return prev;
      return data.conversations?.[0]?.id || null;
    });
  }

  async function loadSocialOverview(options: { silent?: boolean } = {}) {
    if (!options.silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await apiFetch<SocialOverviewResponse>('/api/social/overview');
      applyOverview(data);
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load friends and messages.');
      }
    } finally {
      if (!options.silent) {
        setLoading(false);
      }
    }
  }

  async function markConversationRead(convId: string) {
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>(
        `/api/social/conversations/${convId}/read`,
        { method: 'POST' }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
    } catch {
      // Ignore transient read sync failures
    }
  }

  useEffect(() => {
    restoredCloudKeyRef.current = null;
    setSocialReadyForCloud(false);
    void loadSocialOverview();
  }, [currentUser.id]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFbSocialUser(fbUser);
    });
    return () => unsubscribe();
  }, []);

  async function runInitialSocialCloudSync(
    fbUser: FirebaseUser,
    latestState?: {
      people: ChatDirectoryPerson[];
      friendRequests: FriendRequest[];
      conversations: DirectConversation[];
    }
  ) {
    const syncKey = `${fbUser.uid}:${currentUser.id}`;
    restoredCloudKeyRef.current = syncKey;
    try {
      const cloudData = await fetchUserSocialFromCloud();
      let activePeople = latestState?.people ?? people;
      let activeRequests = latestState?.friendRequests ?? friendRequests;
      let activeConvs = latestState?.conversations ?? conversations;
      if (cloudData && (cloudData.friends.length > 0 || cloudData.conversations.length > 0)) {
        const res = await apiFetch<{
          ok: boolean;
          restoredCount: number;
          overview: SocialOverviewResponse;
        }>('/api/social/sync-cloud', {
          method: 'POST',
          body: JSON.stringify(cloudData),
        });
        if (res.overview) {
          applyOverview(res.overview);
          activePeople = res.overview.people || [];
          activeRequests = res.overview.friendRequests || [];
          activeConvs = res.overview.conversations || [];
        }
      }
      await syncUserSocialToCloud({
        currentUserId: currentUser.id,
        people: activePeople,
        friendRequests: activeRequests,
        conversations: activeConvs,
      });
    } catch {
      // Ignore silent cloud sync issues
    }
  }

  useEffect(() => {
    if (!socialReadyForCloud || !fbSocialUser || !fbSocialUser.emailVerified) return;
    const syncKey = `${fbSocialUser.uid}:${currentUser.id}`;
    if (restoredCloudKeyRef.current === syncKey) return;
    void runInitialSocialCloudSync(fbSocialUser);
  }, [socialReadyForCloud, fbSocialUser?.uid, fbSocialUser?.emailVerified, currentUser.id]);

  useEffect(() => {
    if (!socialReadyForCloud || !fbSocialUser || !fbSocialUser.emailVerified) return;
    const syncKey = `${fbSocialUser.uid}:${currentUser.id}`;
    if (restoredCloudKeyRef.current !== syncKey) return;
    const timer = window.setTimeout(() => {
      void syncUserSocialToCloud({
        currentUserId: currentUser.id,
        people,
        friendRequests,
        conversations,
      }).catch(() => undefined);
    }, 750);
    return () => window.clearTimeout(timer);
  }, [
    socialReadyForCloud,
    fbSocialUser?.uid,
    fbSocialUser?.emailVerified,
    currentUser.id,
    friendRequests,
    conversations,
  ]);

  useEffect(() => {
    if (refreshTick > 0 && wsRef.current?.readyState !== WebSocket.OPEN) {
      void loadSocialOverview({ silent: true });
    }
  }, [refreshTick]);

  function closePeerConnection(userId: string) {
    const restartTimer = iceRestartTimersRef.current.get(userId);
    if (restartTimer !== undefined) {
      window.clearTimeout(restartTimer);
      iceRestartTimersRef.current.delete(userId);
    }
    const pc = peerConnectionsRef.current.get(userId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {
        // Ignore close errors
      }
      peerConnectionsRef.current.delete(userId);
    }
    remotePeerStreamsRef.current.delete(userId);
    pendingIceRef.current.delete(userId);
    setPeerStates((prev) => {
      if (!(userId in prev)) return prev;
      const next = { ...prev };
      delete next[userId];
      return next;
    });
    setRemoteStreams((prev) => {
      if (!prev[userId]) return prev;
      const next = { ...prev };
      delete next[userId];
      return next;
    });
    setRemoteMediaMeta((prev) => {
      if (!(userId in prev)) return prev;
      const next = { ...prev };
      delete next[userId];
      return next;
    });
    setAudioBlockedPeers((prev) => {
      if (!(userId in prev)) return prev;
      const next = { ...prev };
      delete next[userId];
      return next;
    });
  }

  function cleanupAllCallMedia() {
    for (const uid of Array.from(peerConnectionsRef.current.keys())) {
      closePeerConnection(uid);
    }
    remotePeerStreamsRef.current.clear();
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStreams({});
    setRemoteMediaMeta({});
    setAudioBlockedPeers({});
    setPeerStates({});
    setIsMicMuted(false);
    setIsCameraOff(false);
    setIsSpeakerMuted(false);
    setSwapSelfAndRemote(false);
    setCameraFacingMode('user');
    setJoinedCall(null);
    joinedCallRef.current = null;
  }

  function sendWsPayload(payload: unknown): boolean {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }

  function syncRemoteStreamState(remoteUserId: string) {
    const peerStream = remotePeerStreamsRef.current.get(remoteUserId);
    if (!peerStream) return;
    for (const t of peerStream.getTracks()) {
      if (t.readyState === 'ended') {
        peerStream.removeTrack(t);
      }
    }
    const hasVideo = peerStream
      .getVideoTracks()
      .some((t) => t.readyState !== 'ended' && !t.muted);
    const hasAudio = peerStream.getAudioTracks().some((t) => t.readyState !== 'ended');
    setRemoteStreams((prev) =>
      prev[remoteUserId] === peerStream ? prev : { ...prev, [remoteUserId]: peerStream }
    );
    setRemoteMediaMeta((prev) => ({
      ...prev,
      [remoteUserId]: {
        hasVideo,
        hasAudio,
        rev: (prev[remoteUserId]?.rev || 0) + 1,
      },
    }));
  }

  async function sendOfferToPeer(
    remoteUserId: string,
    call: ActiveCallSession,
    pc: RTCPeerConnection,
    iceRestart = false
  ) {
    if (pc.signalingState !== 'stable') return;
    try {
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        sendWsPayload({
          type: 'call:signal',
          callId: call.id,
          conversationId: call.conversationId,
          toUserId: remoteUserId,
          signal: {
            type: 'offer',
            sdp: pc.localDescription.toJSON(),
          },
        });
      }
    } catch {
      // Ignore transient negotiation errors
    }
  }

  function getOrCreatePeerConnection(
    remoteUserId: string,
    call: ActiveCallSession
  ): RTCPeerConnection {
    const existing = peerConnectionsRef.current.get(remoteUserId);
    if (existing && existing.connectionState !== 'closed') return existing;
    if (existing) {
      closePeerConnection(remoteUserId);
    }

    const pc = new RTCPeerConnection(rtcConfigRef.current);

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        pc.addTrack(track, localStreamRef.current);
      }
    }
    // Only the offerer should explicitly add recvonly transceivers when lacking local mic/camera;
    // the answerer creates matching transceivers automatically upon setRemoteDescription(offer).
    const isOfferer = currentUser.id.localeCompare(remoteUserId) < 0;
    if (isOfferer) {
      const hasLocalAudio = Boolean(
        localStreamRef.current?.getAudioTracks().some((t) => t.readyState !== 'ended')
      );
      const hasLocalVideo = Boolean(
        localStreamRef.current?.getVideoTracks().some((t) => t.readyState !== 'ended')
      );
      if (!hasLocalAudio) {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore if browser rejects transceiver
        }
      }
      if (call.mediaType === 'video' && !hasLocalVideo) {
        try {
          pc.addTransceiver('video', { direction: 'recvonly' });
        } catch {
          // Ignore if browser rejects transceiver
        }
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWsPayload({
          type: 'call:signal',
          callId: call.id,
          conversationId: call.conversationId,
          toUserId: remoteUserId,
          signal: {
            type: 'ice-candidate',
            candidate: event.candidate.toJSON(),
          },
        });
      }
    };

    pc.ontrack = (event) => {
      let peerStream = remotePeerStreamsRef.current.get(remoteUserId);
      if (!peerStream) {
        peerStream = new MediaStream();
        remotePeerStreamsRef.current.set(remoteUserId, peerStream);
      }
      const incomingTracks =
        event.streams[0]?.getTracks().length ? event.streams[0].getTracks() : [event.track];
      for (const track of incomingTracks) {
        if (track.readyState === 'ended') continue;
        const alreadyHas = peerStream.getTracks().some((t) => t.id === track.id);
        if (!alreadyHas) {
          // Replace any stale ended/duplicate track of the same kind without breaking stream reference
          for (const old of peerStream.getTracks()) {
            if (old.kind === track.kind && old.id !== track.id) {
              peerStream.removeTrack(old);
            }
          }
          peerStream.addTrack(track);
        }
        track.onunmute = () => syncRemoteStreamState(remoteUserId);
        track.onmute = () => syncRemoteStreamState(remoteUserId);
        track.onended = () => syncRemoteStreamState(remoteUserId);
      }
      syncRemoteStreamState(remoteUserId);
    };

    const scheduleIceRestartIfNeeded = () => {
      const active = joinedCallRef.current;
      if (!active || active.id !== call.id) return;
      if (iceRestartTimersRef.current.has(remoteUserId)) return;
      const timer = window.setTimeout(() => {
        iceRestartTimersRef.current.delete(remoteUserId);
        const currentPc = peerConnectionsRef.current.get(remoteUserId);
        const currentCall = joinedCallRef.current;
        if (!currentPc || !currentCall || currentCall.id !== call.id) return;
        if (
          currentPc.iceConnectionState === 'disconnected' ||
          currentPc.iceConnectionState === 'failed' ||
          currentPc.connectionState === 'failed'
        ) {
          try {
            currentPc.restartIce();
          } catch {
            // Ignore browsers without restartIce
          }
          if (currentUser.id.localeCompare(remoteUserId) < 0) {
            void sendOfferToPeer(remoteUserId, currentCall, currentPc, true);
          }
        }
      }, 2200);
      iceRestartTimersRef.current.set(remoteUserId, timer);
    };

    pc.oniceconnectionstatechange = () => {
      setPeerStates((prev) => ({ ...prev, [remoteUserId]: pc.connectionState || pc.iceConnectionState }));
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        const timer = iceRestartTimersRef.current.get(remoteUserId);
        if (timer !== undefined) {
          window.clearTimeout(timer);
          iceRestartTimersRef.current.delete(remoteUserId);
        }
      } else if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
        scheduleIceRestartIfNeeded();
      }
    };

    pc.onconnectionstatechange = () => {
      setPeerStates((prev) => ({ ...prev, [remoteUserId]: pc.connectionState }));
      if (pc.connectionState === 'connected') {
        const timer = iceRestartTimersRef.current.get(remoteUserId);
        if (timer !== undefined) {
          window.clearTimeout(timer);
          iceRestartTimersRef.current.delete(remoteUserId);
        }
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        scheduleIceRestartIfNeeded();
      } else if (pc.connectionState === 'closed') {
        closePeerConnection(remoteUserId);
      }
    };

    peerConnectionsRef.current.set(remoteUserId, pc);
    return pc;
  }

  async function syncPeersForCall(call: ActiveCallSession) {
    for (const pid of call.participantIds) {
      if (pid === currentUser.id) continue;
      if (!peerConnectionsRef.current.has(pid)) {
        const pc = getOrCreatePeerConnection(pid, call);
        // Deterministic offer initiation avoids SDP glare between any two peers
        if (currentUser.id.localeCompare(pid) < 0) {
          await sendOfferToPeer(pid, call, pc);
        }
      }
    }
  }

  async function handleIncomingCallSignal(payload: {
    callId: string;
    conversationId: string;
    fromUserId: string;
    signal: {
      type: 'offer' | 'answer' | 'ice-candidate';
      sdp?: RTCSessionDescriptionInit;
      candidate?: RTCIceCandidateInit;
    };
  }) {
    const active = joinedCallRef.current;
    if (!active || active.id !== payload.callId) return;
    const pc = getOrCreatePeerConnection(payload.fromUserId, active);
    const sig = payload.signal;

    try {
      if (sig.type === 'offer' && sig.sdp) {
        const isPolite = currentUser.id.localeCompare(payload.fromUserId) > 0;
        if (pc.signalingState !== 'stable') {
          if (!isPolite) return;
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        const queued = pendingIceRef.current.get(payload.fromUserId) || [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
        }
        pendingIceRef.current.delete(payload.fromUserId);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          sendWsPayload({
            type: 'call:signal',
            callId: active.id,
            conversationId: active.conversationId,
            toUserId: payload.fromUserId,
            signal: {
              type: 'answer',
              sdp: pc.localDescription.toJSON(),
            },
          });
        }
      } else if (sig.type === 'answer' && sig.sdp) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
          const queued = pendingIceRef.current.get(payload.fromUserId) || [];
          for (const cand of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          }
          pendingIceRef.current.delete(payload.fromUserId);
        }
      } else if (sig.type === 'ice-candidate' && sig.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
        } else {
          const list = pendingIceRef.current.get(payload.fromUserId) || [];
          list.push(sig.candidate);
          pendingIceRef.current.set(payload.fromUserId, list);
        }
      }
    } catch {
      // Ignore WebRTC signaling race conditions
    }
  }

  useEffect(() => {
    return () => {
      cleanupAllCallMedia();
    };
  }, []);

  // Real-time WebSocket connection for instant presence, friend requests, groups, messages & WebRTC calls
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let pongTimeout: number | null = null;
    let attempt = 0;

    function clearTimers() {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (pongTimeout !== null) {
        window.clearTimeout(pongTimeout);
        pongTimeout = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function upsertConversation(nextConv: DirectConversation, incomingMsg?: DirectChatMessage) {
      setConversations((prev) => {
        let merged = nextConv;
        if (incomingMsg && !nextConv.messages.some((m) => m.id === incomingMsg.id)) {
          merged = { ...nextConv, messages: [...nextConv.messages, incomingMsg] };
        }
        const exists = prev.some((c) => c.id === merged.id);
        const list = exists
          ? prev.map((c) => (c.id === merged.id ? merged : c))
          : [merged, ...prev];
        return list.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      });
    }

    function upsertFriendRequest(nextReq: FriendRequest) {
      setFriendRequests((prev) => {
        const exists = prev.some((r) => r.id === nextReq.id);
        const list = exists
          ? prev.map((r) => (r.id === nextReq.id ? nextReq : r))
          : [nextReq, ...prev];
        return list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      });
    }

    function connectWs() {
      if (cancelled) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${wsProto}//${window.location.host}/ws/chat?role=user`);
      wsRef.current = ws;

      ws.onopen = () => {
        const isReconnect = attempt > 0;
        attempt = 0;
        if (isReconnect) {
          void loadSocialOverview({ silent: true });
        }
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
            if (pongTimeout !== null) window.clearTimeout(pongTimeout);
            pongTimeout = window.setTimeout(() => {
              try {
                ws?.close();
              } catch {
                // Ignore close error
              }
            }, 8000);
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type: string;
            people?: ChatDirectoryPerson[];
            friendRequests?: FriendRequest[];
            conversations?: DirectConversation[];
            activeCalls?: ActiveCallSession[];
            onlineUserIds?: string[];
            friendRequest?: FriendRequest;
            friendRequestId?: string;
            conversation?: DirectConversation;
            conversationId?: string;
            message?: DirectChatMessage;
            call?: ActiveCallSession;
            activeCall?: ActiveCallSession;
            callId?: string;
            callerUserId?: string;
            callerName?: string;
            userId?: string;
            userName?: string;
            fromUserId?: string;
            signal?: {
              type: 'offer' | 'answer' | 'ice-candidate';
              sdp?: RTCSessionDescriptionInit;
              candidate?: RTCIceCandidateInit;
            };
            error?: string;
          };

          if (payload.type === 'pong') {
            if (pongTimeout !== null) {
              window.clearTimeout(pongTimeout);
              pongTimeout = null;
            }
            return;
          }

          if (payload.type === 'social:init') {
            applyOverview({
              people: payload.people || [],
              friendRequests: payload.friendRequests || [],
              conversations: payload.conversations || [],
              activeCalls: payload.activeCalls || [],
              totalUnread: 0,
              pendingIncomingCount: 0,
              onlineUserIds: payload.onlineUserIds || [],
            });
          } else if (payload.type === 'social:presence' && Array.isArray(payload.onlineUserIds)) {
            const nextOnline = payload.onlineUserIds;
            setOnlineUserIds(nextOnline);
            const onlineSet = new Set(nextOnline);
            setPeople((prev) => prev.map((p) => ({ ...p, isOnline: onlineSet.has(p.id) })));
          } else if (payload.type === 'social:friend_request' && payload.friendRequest) {
            upsertFriendRequest(payload.friendRequest);
            void loadSocialOverview({ silent: true });
          } else if (payload.type === 'social:friend_updated' && payload.friendRequest) {
            upsertFriendRequest(payload.friendRequest);
            if (payload.conversation) {
              upsertConversation(payload.conversation);
              setSelectedConvId((prev) => prev || payload.conversation!.id);
            }
          } else if (payload.type === 'social:friend_removed' && payload.friendRequestId) {
            setFriendRequests((prev) => prev.filter((r) => r.id !== payload.friendRequestId));
          } else if (payload.type === 'social:group_created' && payload.conversation) {
            upsertConversation(payload.conversation);
            setSelectedConvId((prev) => prev || payload.conversation!.id);
          } else if (payload.type === 'social:group_removed' && payload.conversationId) {
            const removedId = payload.conversationId;
            setConversations((prev) => prev.filter((c) => c.id !== removedId));
            setActiveCallsByConv((prev) => {
              const next = { ...prev };
              delete next[removedId];
              return next;
            });
            if (joinedCallRef.current?.conversationId === removedId) {
              cleanupAllCallMedia();
            }
            if (selectedConvIdRef.current === removedId) {
              setSelectedConvId(null);
            }
          } else if (payload.type === 'social:message' && payload.conversation) {
            upsertConversation(payload.conversation, payload.message);
            if (
              selectedConvIdRef.current === payload.conversation.id &&
              payload.message?.senderUserId !== currentUser.id
            ) {
              void markConversationRead(payload.conversation.id);
            }
          } else if (
            (payload.type === 'social:conversation_updated' ||
              payload.type === 'social:message_updated' ||
              payload.type === 'social:message_deleted') &&
            payload.conversation
          ) {
            upsertConversation(payload.conversation);
            if (payload.activeCall) {
              const activeCall = payload.activeCall;
              setActiveCallsByConv((prev) => ({
                ...prev,
                [activeCall.conversationId]: activeCall,
              }));
            }
          } else if (payload.type === 'call:ring' && payload.call) {
            const call = payload.call;
            setActiveCallsByConv((prev) => ({ ...prev, [call.conversationId]: call }));
            if (payload.callerUserId === currentUser.id) {
              if (localStreamRef.current) {
                joinedCallRef.current = call;
                setJoinedCall(call);
                void syncPeersForCall(call);
              }
            } else if (!joinedCallRef.current) {
              setIncomingRingCall({
                call,
                callerName: payload.callerName || call.initiatorName,
              });
            }
          } else if (payload.type === 'call:participant_joined' && payload.call) {
            const call = payload.call;
            setActiveCallsByConv((prev) => ({ ...prev, [call.conversationId]: call }));
            if (payload.userId === currentUser.id && localStreamRef.current) {
              joinedCallRef.current = call;
              setJoinedCall(call);
              setIncomingRingCall((prev) => (prev?.call.id === call.id ? null : prev));
              void syncPeersForCall(call);
            } else if (joinedCallRef.current?.id === call.id) {
              joinedCallRef.current = call;
              setJoinedCall(call);
              void syncPeersForCall(call);
            }
          } else if (payload.type === 'call:participant_left' && payload.call) {
            const call = payload.call;
            setActiveCallsByConv((prev) => ({ ...prev, [call.conversationId]: call }));
            if (payload.userId) {
              closePeerConnection(payload.userId);
            }
            if (joinedCallRef.current?.id === call.id) {
              if (payload.userId === currentUser.id) {
                cleanupAllCallMedia();
              } else {
                joinedCallRef.current = call;
                setJoinedCall(call);
              }
            }
          } else if (payload.type === 'call:declined' && payload.userName) {
            if (joinedCallRef.current?.id === payload.callId) {
              showNotice(`${payload.userName} declined the call.`);
            }
          } else if (payload.type === 'call:ended' && payload.conversationId) {
            const convId = payload.conversationId;
            setActiveCallsByConv((prev) => {
              const next = { ...prev };
              delete next[convId];
              return next;
            });
            setIncomingRingCall((prev) => (prev?.call.conversationId === convId ? null : prev));
            if (joinedCallRef.current?.conversationId === convId) {
              cleanupAllCallMedia();
              showNotice('Call ended.');
            }
          } else if (
            payload.type === 'call:signal' &&
            payload.callId &&
            payload.conversationId &&
            payload.fromUserId &&
            payload.signal
          ) {
            void handleIncomingCallSignal({
              callId: payload.callId,
              conversationId: payload.conversationId,
              fromUserId: payload.fromUserId,
              signal: payload.signal,
            });
          } else if (payload.type === 'call:error' && payload.error) {
            setError(payload.error);
            cleanupAllCallMedia();
          }
        } catch {
          // Ignore malformed WS messages
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (pongTimeout !== null) {
          window.clearTimeout(pongTimeout);
          pongTimeout = null;
        }
        if (cancelled) return;
        const delay = Math.min(10000, 1000 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connectWs, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    const handleNetworkRecover = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') return;
      attempt = 0;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectWs();
      }
      void loadSocialOverview({ silent: true });
    };

    connectWs();
    window.addEventListener('online', handleNetworkRecover);
    document.addEventListener('visibilitychange', handleNetworkRecover);
    return () => {
      cancelled = true;
      clearTimers();
      window.removeEventListener('online', handleNetworkRecover);
      document.removeEventListener('visibilitychange', handleNetworkRecover);
      ws?.close();
      wsRef.current = null;
    };
  }, [currentUser.id]);

  // Keep parent badge count synced
  const incomingPending = useMemo(
    () =>
      friendRequests.filter((fr) => fr.toUserId === currentUser.id && fr.status === 'pending'),
    [friendRequests, currentUser.id]
  );

  const acceptedRequests = useMemo(
    () => friendRequests.filter((fr) => fr.status === 'accepted'),
    [friendRequests]
  );

  const acceptedFriendIds = useMemo(() => {
    const ids = new Set<string>();
    for (const fr of acceptedRequests) {
      ids.add(fr.fromUserId === currentUser.id ? fr.toUserId : fr.fromUserId);
    }
    return ids;
  }, [acceptedRequests, currentUser.id]);

  function isAuthorizedConversation(conv: DirectConversation): boolean {
    return conv.participantIds.includes(currentUser.id);
  }

  const totalUnread = useMemo(() => {
    return conversations.reduce((sum, conv) => {
      if (!conv.participantIds.includes(currentUser.id)) return sum;
      return sum + (conv.unreadCounts?.[currentUser.id] || 0);
    }, 0);
  }, [conversations, currentUser.id]);

  useEffect(() => {
    onBadgeChange?.(totalUnread + incomingPending.length);
  }, [totalUnread, incomingPending.length, onBadgeChange]);

  const activeConversation = useMemo(() => {
    const conv = conversations.find((c) => c.id === selectedConvId) || null;
    if (!conv || !isAuthorizedConversation(conv)) return null;
    return conv;
  }, [conversations, selectedConvId, currentUser.id]);

  const activeFriend = useMemo(() => {
    if (!activeConversation || activeConversation.isGroup) return null;
    const otherId = activeConversation.participantIds.find((id) => id !== currentUser.id);
    return people.find((p) => p.id === otherId) || null;
  }, [activeConversation, people, currentUser.id]);

  useEffect(() => {
    if (activeConversation && (activeConversation.unreadCounts?.[currentUser.id] || 0) > 0) {
      void markConversationRead(activeConversation.id);
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConversation?.id, activeConversation?.messages.length]);

  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);

  function getRelationshipForUser(personId: string): FriendRequest | undefined {
    return friendRequests.find(
      (fr) =>
        (fr.fromUserId === currentUser.id && fr.toUserId === personId) ||
        (fr.fromUserId === personId && fr.toUserId === currentUser.id)
    );
  }

  function getConversationWithUser(personId: string): DirectConversation | undefined {
    return conversations.find(
      (c) => !c.isGroup && c.participantIds.includes(currentUser.id) && c.participantIds.includes(personId)
    );
  }

  const groupConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((c) => c.isGroup && c.participantIds.includes(currentUser.id))
      .filter((c) => {
        if (!q) return true;
        const nameMatch = (c.name || '').toLowerCase().includes(q);
        const memberMatch = c.participantIds.some((pid) => {
          const person = people.find((p) => p.id === pid);
          return person?.fullName.toLowerCase().includes(q);
        });
        return nameMatch || memberMatch;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [conversations, currentUser.id, searchQuery, people]);

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return people.filter((p) => {
      const isOnline = onlineSet.has(p.id) || p.isOnline;
      const isFriend = acceptedFriendIds.has(p.id);
      if (filterMode === 'friends' && !isFriend) return false;
      if (filterMode === 'online' && !isOnline) return false;
      if (!q) return true;
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.role.toLowerCase().includes(q) ||
        (p.staffRole && p.staffRole.toLowerCase().includes(q)) ||
        (p.subjectSpecialty && p.subjectSpecialty.toLowerCase().includes(q)) ||
        (p.preferredClass && p.preferredClass.toLowerCase().includes(q))
      );
    });
  }, [people, searchQuery, filterMode, onlineSet, acceptedFriendIds]);

  async function handleSendFriendRequest(toUserId: string) {
    setError(null);
    setBusyActionId(toUserId);
    try {
      const res = await apiFetch<{
        friendRequest: FriendRequest;
        conversation?: DirectConversation;
        autoAccepted?: boolean;
      }>('/api/social/friend-requests', {
        method: 'POST',
        body: JSON.stringify({ toUserId }),
      });
      await loadSocialOverview({ silent: true });
      if (res.autoAccepted && res.conversation) {
        setSelectedConvId(res.conversation.id);
        showNotice('Friend request confirmed! Direct chat is now unlocked.');
      } else {
        showNotice('Friend request sent. Chat unlocks once they confirm.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send friend request.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleRespondRequest(requestId: string, action: 'accept' | 'decline') {
    setError(null);
    setBusyActionId(requestId);
    try {
      const res = await apiFetch<{
        friendRequest: FriendRequest;
        conversation?: DirectConversation;
      }>(`/api/social/friend-requests/${requestId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await loadSocialOverview({ silent: true });
      if (action === 'accept' && res.conversation) {
        setSelectedConvId(res.conversation.id);
        showNotice('Friend request confirmed! You can now chat directly.');
      } else {
        showNotice('Friend request declined.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to friend request.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleCancelOrUnfriend(requestId: string, label: string) {
    setError(null);
    setBusyActionId(requestId);
    try {
      await apiFetch(`/api/social/friend-requests/${requestId}`, { method: 'DELETE' });
      setConfirmUnfriendId(null);
      await loadSocialOverview({ silent: true });
      showNotice(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update friend connection.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function openDirectChatWithUser(person: ChatDirectoryPerson) {
    setError(null);
    setConfirmUnfriendId(null);
    const existing = getConversationWithUser(person.id);
    if (existing) {
      setSelectedConvId(existing.id);
      return;
    }
    setBusyActionId(`chat-${person.id}`);
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>(
        '/api/social/conversations/direct',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId: person.id }),
        }
      );
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === res.conversation.id);
        const list = exists
          ? prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          : [res.conversation, ...prev];
        return list.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      });
      setSelectedConvId(res.conversation.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open chat with this user.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleSendMessage(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeConversation) return;
    const text = draft.trim();
    if (!text) return;
    setError(null);
    setDraft('');
    setSending(true);
    const clientMessageId = generateClientMsgId();
    const targetConvId = activeConversation.id;
    const nowIso = new Date().toISOString();
    const optimisticMessage: DirectChatMessage = {
      id: clientMessageId,
      conversationId: targetConvId,
      senderUserId: currentUser.id,
      senderName: currentUser.fullName,
      senderRole: currentUser.role,
      text,
      createdAt: nowIso,
    };
    setConversations((prev) =>
      prev
        .map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messages: c.messages.some((m) => m.id === clientMessageId)
                  ? c.messages
                  : [...c.messages, optimisticMessage],
                updatedAt: nowIso,
              }
            : c
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    );
    try {
      const res = await apiFetch<{
        conversation: DirectConversation;
        message: DirectChatMessage;
      }>(`/api/social/conversations/${targetConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text, clientMessageId }),
      });
      setConversations((prev) =>
        prev
          .map((c) => (c.id === res.conversation.id ? res.conversation : c))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
    } catch (err) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? { ...c, messages: c.messages.filter((m) => m.id !== clientMessageId) }
            : c
        )
      );
      setDraft((curr) => (curr ? curr : text));
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleSaveEdit(msgId: string) {
    if (!activeConversation) return;
    const text = editingText.trim();
    if (!text) return;
    setError(null);
    setBusyMsgId(msgId);
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>(
        `/api/social/conversations/${activeConversation.id}/messages/${msgId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ text }),
        }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      setEditingMsgId(null);
      setEditingText('');
      showNotice('Message updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update message.');
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleDeleteMessage(msgId: string) {
    if (!activeConversation) return;
    setError(null);
    setOpenMenuMsgId(null);
    setBusyMsgId(msgId);
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>(
        `/api/social/conversations/${activeConversation.id}/messages/${msgId}`,
        { method: 'DELETE' }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      showNotice('Message deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete message.');
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleConfirmForward() {
    if (!forwardingMsg || !forwardTargetConvId) return;
    setError(null);
    setBusyMsgId(forwardingMsg.id);
    const clientMessageId = generateClientMsgId();
    try {
      const res = await apiFetch<{
        conversation: DirectConversation;
        message: DirectChatMessage;
      }>(`/api/social/conversations/${forwardTargetConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          text: forwardingMsg.text,
          clientMessageId,
          forwardedFrom: forwardingMsg.senderName,
        }),
      });
      setConversations((prev) =>
        prev
          .map((c) => (c.id === res.conversation.id ? res.conversation : c))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setForwardingMsg(null);
      setForwardTargetConvId('');
      showNotice('Message forwarded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to forward message.');
    } finally {
      setBusyMsgId(null);
    }
  }

  async function acquireMediaStream(mediaType: CallMediaType): Promise<MediaStream | null> {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Audio/video calling requires a browser supporting WebRTC camera and microphone access.');
      return null;
    }
    const audioOpts: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };

    const getAudioOnlyFallback = async (): Promise<MediaStream | null> => {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: audioOpts, video: false });
      } catch {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
    };

    if (mediaType === 'audio') {
      try {
        return await getAudioOnlyFallback();
      } catch (err) {
        setError(
          err instanceof Error
            ? `Microphone access blocked or unavailable (${err.message}). Please allow microphone permission in your browser.`
            : 'Unable to access microphone. Please allow microphone permission in your browser.'
        );
        return null;
      }
    }

    // Tiered camera acquisition: 720p/480p -> 240p -> default video -> video without mic -> audio-only fallback
    const videoConstraintTiers: MediaTrackConstraints[] = [
      { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
      { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } },
      {},
    ];
    for (const vConstraint of videoConstraintTiers) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: audioOpts,
          video: Object.keys(vConstraint).length === 0 ? true : vConstraint,
        });
      } catch {
        // Try next constraint tier
      }
    }

    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch {
      // Fall back to audio-only or video-only
    }

    try {
      const audioOnly = await getAudioOnlyFallback();
      if (audioOnly) {
        showNotice('Camera unavailable — joined with microphone audio and can still watch live video.');
        return audioOnly;
      }
    } catch {
      // Try video-only below if mic hardware is missing
    }

    try {
      const videoOnly = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      showNotice('Microphone unavailable — joined with live camera and can still listen to participants.');
      return videoOnly;
    } catch (err) {
      setError(
        err instanceof Error
          ? `Camera/Microphone access blocked or unavailable (${err.message}). Please allow camera and microphone permissions in your browser.`
          : 'Unable to access microphone or camera. Please allow permissions in your browser.'
      );
      return null;
    }
  }

  async function handleStartOrJoinCall(conversationId: string, mediaType: CallMediaType) {
    if (callBusy) return;
    // Synchronously unlock browser AudioContext on user gesture so incoming voice plays immediately
    unlockSharedAudio();
    setAudioRetryTick((n) => n + 1);

    if (joinedCallRef.current && joinedCallRef.current.conversationId !== conversationId) {
      handleLeaveCall();
    }
    setError(null);
    setCallBusy(true);
    try {
      const existing = activeCallsByConv[conversationId];
      const targetMedia = existing ? existing.mediaType : mediaType;
      const stream = await acquireMediaStream(targetMedia);
      if (!stream) return;

      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMicMuted(stream.getAudioTracks().length === 0);
      setIsCameraOff(stream.getVideoTracks().length === 0);
      setIsSpeakerMuted(false);
      setSwapSelfAndRemote(false);
      setCameraFacingMode('user');
      setIsCallExpanded(true);

      if (existing) {
        const optimisticJoined: ActiveCallSession = existing.participantIds.includes(currentUser.id)
          ? existing
          : { ...existing, participantIds: [...existing.participantIds, currentUser.id] };
        joinedCallRef.current = optimisticJoined;
        setJoinedCall(optimisticJoined);
        setIncomingRingCall(null);
        setSelectedConvId(conversationId);

        const sent = sendWsPayload({
          type: 'call:join',
          conversationId,
          callId: existing.id,
        });
        if (!sent) {
          cleanupAllCallMedia();
          setError('Real-time connection is still syncing. Try again in a moment.');
          return;
        }
      } else {
        const sent = sendWsPayload({
          type: 'call:start',
          conversationId,
          mediaType: targetMedia,
        });
        if (!sent) {
          cleanupAllCallMedia();
          setError('Real-time connection is still syncing. Try again in a moment.');
          return;
        }
        setSelectedConvId(conversationId);
        showNotice(`Calling (${targetMedia === 'video' ? 'Live Video' : 'Audio'})...`);
      }
    } finally {
      setCallBusy(false);
    }
  }

  function handleDeclineIncomingCall() {
    if (!incomingRingCall) return;
    sendWsPayload({
      type: 'call:decline',
      conversationId: incomingRingCall.call.conversationId,
      callId: incomingRingCall.call.id,
    });
    setIncomingRingCall(null);
  }

  function handleLeaveCall() {
    const active = joinedCallRef.current;
    if (active) {
      sendWsPayload({
        type: 'call:leave',
        conversationId: active.conversationId,
        callId: active.id,
      });
    }
    cleanupAllCallMedia();
  }

  function toggleMicMute() {
    unlockSharedAudio();
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMicMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setIsMicMuted(nextMuted);
  }

  function toggleSpeakerMute() {
    unlockSharedAudio();
    setIsSpeakerMuted((prev) => !prev);
    setAudioRetryTick((n) => n + 1);
  }

  async function toggleCamera() {
    unlockSharedAudio();
    const stream = localStreamRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks().filter((t) => t.readyState !== 'ended');
    if (videoTracks.length > 0) {
      const nextOff = !isCameraOff;
      for (const track of videoTracks) {
        track.enabled = !nextOff;
      }
      setIsCameraOff(nextOff);
      return;
    }

    // Dynamically enable camera on an audio-only or fallback call and renegotiate with peers
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is not supported in this browser.');
      return;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: cameraFacingMode, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      const newVideoTrack = camStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      stream.addTrack(newVideoTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      setIsCameraOff(false);

      const active = joinedCallRef.current;
      if (active) {
        const upgradedCall: ActiveCallSession = { ...active, mediaType: 'video' };
        joinedCallRef.current = upgradedCall;
        setJoinedCall(upgradedCall);
        for (const [pid, pc] of peerConnectionsRef.current.entries()) {
          const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (videoSender) {
            await videoSender.replaceTrack(newVideoTrack).catch(() => undefined);
          } else {
            const recvTransceiver = pc
              .getTransceivers()
              .find((tr) => tr.receiver.track?.kind === 'video');
            if (recvTransceiver && recvTransceiver.sender) {
              recvTransceiver.direction = 'sendrecv';
              await recvTransceiver.sender.replaceTrack(newVideoTrack).catch(() => undefined);
            } else {
              pc.addTrack(newVideoTrack, stream);
            }
          }
          await sendOfferToPeer(pid, upgradedCall, pc);
        }
      }
      showNotice('Camera enabled live.');
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not turn on camera (${err.message}). Please allow camera permissions.`
          : 'Could not access camera.'
      );
    }
  }

  async function handleFlipCamera() {
    const stream = localStreamRef.current;
    if (!stream || !navigator.mediaDevices?.getUserMedia) return;
    const nextMode: 'user' | 'environment' =
      cameraFacingMode === 'user' ? 'environment' : 'user';
    try {
      const nextCam = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextMode }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextMode },
          audio: false,
        })
      );
      const newTrack = nextCam.getVideoTracks()[0];
      if (!newTrack) return;
      for (const oldTrack of stream.getVideoTracks()) {
        stream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      stream.addTrack(newTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      setCameraFacingMode(nextMode);
      setIsCameraOff(false);
      for (const pc of peerConnectionsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newTrack).catch(() => undefined);
        }
      }
    } catch {
      showNotice('Only one camera detected on this device.');
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupNameDraft.trim() || selectedGroupMemberIds.length === 0) return;
    setError(null);
    setCreatingGroup(true);
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>('/api/social/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: groupNameDraft.trim(),
          memberIds: selectedGroupMemberIds,
        }),
      });
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === res.conversation.id);
        return exists
          ? prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          : [res.conversation, ...prev];
      });
      setSelectedConvId(res.conversation.id);
      setShowCreateGroupModal(false);
      setGroupNameDraft('');
      setSelectedGroupMemberIds([]);
      setGroupMemberSearch('');
      showNotice(`Group "${res.conversation.name}" created. All added members now have access.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleAddGroupMembers(e: React.FormEvent) {
    e.preventDefault();
    if (!activeConversation?.isGroup || addMemberIds.length === 0) return;
    setError(null);
    setAddingMembers(true);
    try {
      const res = await apiFetch<{ conversation: DirectConversation }>(
        `/api/social/groups/${activeConversation.id}/members`,
        {
          method: 'POST',
          body: JSON.stringify({ memberIds: addMemberIds }),
        }
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      setShowAddMembersModal(false);
      setAddMemberIds([]);
      setAddMemberSearch('');
      showNotice('Added members to the group. They can now access chat and group calls.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add members to group.');
    } finally {
      setAddingMembers(false);
    }
  }

  async function handleRemoveOrLeaveGroup(groupId: string, userId: string, label: string) {
    setError(null);
    setBusyActionId(userId);
    try {
      const res = await apiFetch<{ ok: boolean; conversation: DirectConversation | null }>(
        `/api/social/groups/${groupId}/members/${userId}`,
        { method: 'DELETE' }
      );
      if (userId === currentUser.id) {
        setConversations((prev) => prev.filter((c) => c.id !== groupId));
        setSelectedConvId(null);
        setShowGroupMembersModal(false);
      } else if (res.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === res.conversation!.id ? res.conversation! : c))
        );
      }
      showNotice(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update group membership.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleManualRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadSocialOverview({ silent: true });
      showNotice('Friends, groups & messages synced.');
    } finally {
      setRefreshing(false);
    }
  }

  const onlineCount = people.filter((p) => onlineSet.has(p.id) || p.isOnline).length;
  const activeFriendship = activeFriend ? getRelationshipForUser(activeFriend.id) : undefined;
  const forwardableConversations = conversations.filter(isAuthorizedConversation);
  const activeCallForSelected = activeConversation
    ? activeCallsByConv[activeConversation.id] || null
    : null;
  const isInSelectedCall = Boolean(
    activeCallForSelected && joinedCall?.id === activeCallForSelected.id
  );

  function getConversationLabel(conv: DirectConversation): string {
    if (conv.isGroup) {
      return `${conv.name || 'Group Chat'} (${conv.participantIds.length} members)`;
    }
    const otherId = conv.participantIds.find((id) => id !== currentUser.id);
    const friend = people.find((p) => p.id === otherId);
    return friend ? `${friend.fullName} (${formatPersonRole(friend, lang)})` : conv.id;
  }

  function getUserNameById(uid: string): string {
    if (uid === currentUser.id) return `${currentUser.fullName} (You)`;
    return people.find((p) => p.id === uid)?.fullName || 'Member';
  }

  const joinedCallConversation = joinedCall
    ? conversations.find((c) => c.id === joinedCall.conversationId) || null
    : null;

  async function handleBackupFriendsViaGmail() {
    if (cloudBackingUp) return;
    setError(null);
    setCloudBackingUp(true);
    try {
      const fbUser = await signInUserWithGmail();
      setFbSocialUser(fbUser);
      await runInitialSocialCloudSync(fbUser);
      showNotice('Joined friends and chats are backed up permanently via your Gmail account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Gmail backup.');
    } finally {
      setCloudBackingUp(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#1C1917]">
            People, Groups &amp; Live Calls
          </h2>
          <p className="text-xs text-stone-600 mt-0.5">
            Find anyone logged in or registered at GS Karuganda, message directly like Messenger,
            add friends, create groups, and see or talk together on live video and audio calls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md">
            <span className="w-2 h-2 rounded-full bg-emerald-600" />
            {onlineCount} Online Now
          </span>
          {fbSocialUser?.emailVerified ? (
            <span
              title={fbSocialUser.email || undefined}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md"
            >
              <Cloud className="w-3.5 h-3.5" />
              Friends Synced
            </span>
          ) : (
            <button
              type="button"
              disabled={cloudBackingUp}
              onClick={() => void handleBackupFriendsViaGmail()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#14532D] bg-white border border-[#14532D]/30 hover:bg-[#14532D]/5 rounded-md cursor-pointer disabled:opacity-60"
            >
              <Cloud className="w-3.5 h-3.5" />
              {cloudBackingUp ? 'Syncing...' : 'Keep Friends via Gmail'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSelectedGroupMemberIds([]);
              setGroupNameDraft('');
              setGroupMemberSearch('');
              setShowCreateGroupModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Group
          </button>
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:bg-stone-50 rounded-md cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 text-xs text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md">
          {notice}
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}

      {/* Incoming Call Ring Banner */}
      {incomingRingCall && !joinedCall && (
        <div className="p-4 bg-[#14532D] text-white rounded-lg shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-emerald-400/30">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-white/15 flex items-center justify-center shrink-0 animate-pulse">
              {incomingRingCall.call.mediaType === 'video' ? (
                <Video className="w-5 h-5 text-amber-300" />
              ) : (
                <PhoneCall className="w-5 h-5 text-amber-300" />
              )}
            </div>
            <div>
              <p className="text-sm font-semibold">
                Incoming {incomingRingCall.call.mediaType === 'video' ? 'Live Video' : 'Audio'} Call
                from {incomingRingCall.callerName}
              </p>
              <p className="text-xs text-white/80">
                {conversations.find((c) => c.id === incomingRingCall.call.conversationId)?.isGroup
                  ? `Group: ${conversations.find((c) => c.id === incomingRingCall.call.conversationId)?.name || 'Group Call'}`
                  : 'Tap Answer to speak and see each other live'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={callBusy}
              onClick={() =>
                void handleStartOrJoinCall(
                  incomingRingCall.call.conversationId,
                  incomingRingCall.call.mediaType
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-600 text-white rounded-md cursor-pointer disabled:opacity-50"
            >
              {incomingRingCall.call.mediaType === 'video' ? (
                <Video className="w-3.5 h-3.5" />
              ) : (
                <Phone className="w-3.5 h-3.5" />
              )}
              Answer
            </button>
            <button
              type="button"
              onClick={handleDeclineIncomingCall}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-md cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Persistent Remote Audio Output Elements (always mounted while call is active so both sides hear each other even if minimized) */}
      {joinedCall &&
        Object.entries(remoteStreams).map(([uid, stream]) => {
          const hasAudioTrack = stream.getAudioTracks().some((t) => t.readyState !== 'ended');
          if (!hasAudioTrack) return null;
          return (
            <RemoteAudioElement
              key={`audio-${uid}`}
              stream={stream}
              speakerMuted={isSpeakerMuted}
              retryTrigger={audioRetryTick}
              onBlockedChange={(blocked) =>
                setAudioBlockedPeers((prev) =>
                  prev[uid] === blocked ? prev : { ...prev, [uid]: blocked }
                )
              }
            />
          );
        })}

      {/* Live Video & Audio Call Stage (Facebook Messenger / Instagram Live Style) */}
      {joinedCall && (() => {
        const remoteParticipantIds = joinedCall.participantIds.filter(
          (uid) => uid !== currentUser.id
        );
        const hasAnyBlockedAudio = Object.values(audioBlockedPeers).some(Boolean);
        const hasLocalVideo = Boolean(
          localStream &&
            localStream.getVideoTracks().some((t) => t.readyState !== 'ended') &&
            !isCameraOff
        );
        const isOneToOne = remoteParticipantIds.length <= 1;
        const primaryRemoteId = remoteParticipantIds[0] || null;
        const primaryRemoteStream = primaryRemoteId ? remoteStreams[primaryRemoteId] || null : null;
        const primaryRemoteHasVideo = Boolean(
          primaryRemoteStream &&
            (remoteMediaMeta[primaryRemoteId!]?.hasVideo ??
              primaryRemoteStream.getVideoTracks().some((t) => t.readyState !== 'ended' && !t.muted))
        );
        const isLiveVideoMode =
          joinedCall.mediaType === 'video' || hasLocalVideo || primaryRemoteHasVideo;
        const callTitle = joinedCallConversation
          ? joinedCallConversation.isGroup
            ? joinedCallConversation.name || 'Group Call'
            : getUserNameById(
                joinedCallConversation.participantIds.find((id) => id !== currentUser.id) || ''
              )
          : 'Live Call';

        const handleStageTapUnlock = () => {
          unlockSharedAudio();
          if (hasAnyBlockedAudio) {
            setAudioRetryTick((n) => n + 1);
          }
        };

        return (
          <div
            onPointerDown={handleStageTapUnlock}
            className={
              isCallExpanded
                ? 'fixed inset-0 z-50 bg-[#0B0F0D] text-white flex flex-col select-none'
                : 'bg-[#0E1411] text-white border border-stone-800 rounded-xl overflow-hidden shadow-xl flex flex-col select-none'
            }
          >
            {/* Top Overlay Header */}
            <div className="px-4 sm:px-6 py-3 bg-gradient-to-b from-black/80 via-black/45 to-transparent flex items-center justify-between gap-3 z-20 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-red-600 text-white text-[11px] font-bold tracking-wider uppercase shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  LIVE
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm sm:text-base font-semibold truncate">{callTitle}</p>
                    <span className="font-mono text-xs text-emerald-300 bg-white/10 px-2 py-0.5 rounded tabular-nums shrink-0">
                      {formatCallDuration(callElapsedSec)}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-300 truncate">
                    {remoteParticipantIds.length === 0
                      ? 'Ringing · Waiting for participant to answer...'
                      : `${joinedCall.participantIds.length} active · ${
                          isSpeakerMuted ? 'Speaker Muted' : 'Audio Live'
                        }`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {hasAnyBlockedAudio && (
                  <button
                    type="button"
                    onClick={() => {
                      unlockSharedAudio();
                      setIsSpeakerMuted(false);
                      setAudioRetryTick((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-[#1C1917] rounded-md shadow cursor-pointer animate-pulse"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Tap to Hear Audio
                  </button>
                )}
                {isOneToOne && isLiveVideoMode && primaryRemoteId && (
                  <button
                    type="button"
                    onClick={() => setSwapSelfAndRemote((prev) => !prev)}
                    title="Swap Main & Self Camera"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 text-white rounded-md cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Swap View</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsCallExpanded((prev) => !prev)}
                  title={isCallExpanded ? 'Minimize to Chat' : 'Expand Live Stage'}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 text-white rounded-md cursor-pointer"
                >
                  {isCallExpanded ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Chat View</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Full Screen</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Center Live Stage */}
            <div
              className={`relative flex-1 overflow-hidden flex items-center justify-center ${
                isCallExpanded ? 'min-h-0' : 'h-[340px] sm:h-[400px]'
              }`}
            >
              {isOneToOne && isLiveVideoMode ? (
                <>
                  {/* Main Full-Bleed Video Canvas */}
                  {(() => {
                    const showLocalMain = swapSelfAndRemote || !primaryRemoteId;
                    if (showLocalMain) {
                      return hasLocalVideo ? (
                        <MediaStreamVideo
                          stream={localStream}
                          muted
                          mirrored={cameraFacingMode === 'user'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <SpeakingAvatarTile
                          name={`${currentUser.fullName} (You)`}
                          photoUrl={currentUser.photoUrl}
                          stream={localStream}
                          statusText={
                            remoteParticipantIds.length === 0
                              ? 'Ringing... waiting to connect'
                              : isMicMuted
                                ? 'Microphone Muted'
                                : 'Microphone Live'
                          }
                          large
                        />
                      );
                    }

                    const remotePerson = people.find((p) => p.id === primaryRemoteId);
                    const connState =
                      peerStates[primaryRemoteId!] ||
                      (primaryRemoteStream ? 'connected' : 'connecting');
                    return primaryRemoteHasVideo ? (
                      <MediaStreamVideo
                        stream={primaryRemoteStream}
                        muted
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <SpeakingAvatarTile
                        name={getUserNameById(primaryRemoteId!)}
                        photoUrl={remotePerson?.photoUrl}
                        stream={primaryRemoteStream}
                        statusText={
                          connState === 'connected' || primaryRemoteStream
                            ? 'Listening & Speaking · Camera Off'
                            : connState === 'disconnected' || connState === 'failed'
                              ? 'Reconnecting network...'
                              : 'Connecting live video & audio...'
                        }
                        large
                      />
                    );
                  })()}

                  {/* Floating Picture-in-Picture (PiP) Corner Window (Facebook/Instagram Style) */}
                  {primaryRemoteId && (
                    <button
                      type="button"
                      onClick={() => setSwapSelfAndRemote((prev) => !prev)}
                      title="Click to swap main view and corner view"
                      className="absolute bottom-20 right-4 sm:bottom-24 sm:right-6 w-28 sm:w-44 aspect-[3/4] sm:aspect-video rounded-xl overflow-hidden shadow-2xl border-2 border-white/30 bg-stone-900 z-20 cursor-pointer group"
                    >
                      {(() => {
                        const pipIsRemote = swapSelfAndRemote;
                        if (pipIsRemote) {
                          const remotePerson = people.find((p) => p.id === primaryRemoteId);
                          return primaryRemoteHasVideo ? (
                            <MediaStreamVideo
                              stream={primaryRemoteStream}
                              muted
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-stone-900">
                              <SpeakingAvatarTile
                                name={getUserNameById(primaryRemoteId)}
                                photoUrl={remotePerson?.photoUrl}
                                stream={primaryRemoteStream}
                                statusText="Audio Live"
                              />
                            </div>
                          );
                        }
                        return hasLocalVideo ? (
                          <MediaStreamVideo
                            stream={localStream}
                            muted
                            mirrored={cameraFacingMode === 'user'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-stone-900">
                            <SpeakingAvatarTile
                              name="You"
                              photoUrl={currentUser.photoUrl}
                              stream={localStream}
                              statusText={isMicMuted ? 'Muted' : 'Mic On'}
                            />
                          </div>
                        );
                      })()}
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-medium bg-black/70 text-white rounded">
                        {swapSelfAndRemote ? getUserNameById(primaryRemoteId) : 'You'}
                      </span>
                    </button>
                  )}
                </>
              ) : !isLiveVideoMode && isOneToOne ? (
                /* Instagram / Messenger Live Audio Call Stage */
                <div className="w-full h-full bg-gradient-to-b from-[#112A1E] via-[#121614] to-[#0B0F0D] flex flex-col sm:flex-row items-center justify-center gap-8 sm:gap-14 p-6 pb-24">
                  <SpeakingAvatarTile
                    name={`${currentUser.fullName} (You)`}
                    photoUrl={currentUser.photoUrl}
                    stream={localStream}
                    statusText={isMicMuted ? 'Mic Muted' : 'Mic Active · Speaking Ready'}
                    large
                  />
                  {primaryRemoteId ? (
                    <SpeakingAvatarTile
                      name={getUserNameById(primaryRemoteId)}
                      photoUrl={people.find((p) => p.id === primaryRemoteId)?.photoUrl}
                      stream={primaryRemoteStream}
                      statusText={
                        peerStates[primaryRemoteId] === 'disconnected' ||
                        peerStates[primaryRemoteId] === 'failed'
                          ? 'Reconnecting audio...'
                          : primaryRemoteStream
                            ? 'Voice Connected'
                            : 'Connecting audio...'
                      }
                      large
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-center">
                      <div className="w-24 h-24 rounded-full border-2 border-dashed border-amber-400/60 flex items-center justify-center bg-white/5">
                        <PhoneCall className="w-8 h-8 text-amber-300 animate-pulse" />
                      </div>
                      <p className="text-sm font-medium text-stone-200">Ringing...</p>
                      <p className="text-xs text-stone-400">Waiting for answer</p>
                    </div>
                  )}
                </div>
              ) : (
                /* Group Video / Audio Grid (3+ Participants) */
                <div className="w-full h-full p-4 pb-24 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-center">
                  <div className="relative bg-stone-900 border border-white/15 rounded-xl overflow-hidden aspect-video flex items-center justify-center">
                    {hasLocalVideo ? (
                      <MediaStreamVideo
                        stream={localStream}
                        muted
                        mirrored={cameraFacingMode === 'user'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <SpeakingAvatarTile
                        name={`${currentUser.fullName} (You)`}
                        photoUrl={currentUser.photoUrl}
                        stream={localStream}
                        statusText={isMicMuted ? 'Mic Muted' : 'Mic Active'}
                      />
                    )}
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 text-[11px] font-medium bg-black/70 text-white rounded">
                      You ({currentUser.fullName})
                    </span>
                  </div>

                  {remoteParticipantIds.map((uid) => {
                    const stream = remoteStreams[uid] || null;
                    const hasVideo = Boolean(
                      stream &&
                        (remoteMediaMeta[uid]?.hasVideo ??
                          stream.getVideoTracks().some((t) => t.readyState !== 'ended' && !t.muted))
                    );
                    const connState = peerStates[uid] || (stream ? 'connected' : 'connecting');
                    const person = people.find((p) => p.id === uid);
                    const personName = getUserNameById(uid);
                    return (
                      <div
                        key={uid}
                        className="relative bg-stone-900 border border-white/15 rounded-xl overflow-hidden aspect-video flex items-center justify-center"
                      >
                        {hasVideo ? (
                          <MediaStreamVideo
                            stream={stream}
                            muted
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <SpeakingAvatarTile
                            name={personName}
                            photoUrl={person?.photoUrl}
                            stream={stream}
                            statusText={
                              connState === 'connected' || stream
                                ? 'Voice Connected'
                                : connState === 'disconnected' || connState === 'failed'
                                  ? 'Reconnecting...'
                                  : 'Connecting...'
                            }
                          />
                        )}
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 text-[11px] font-medium bg-black/70 text-white rounded">
                          {personName}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Bottom Floating Glass Control Bar (Facebook / Instagram Style) */}
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 sm:gap-3 px-4 py-2.5 rounded-full bg-black/70 backdrop-blur-md border border-white/15 shadow-2xl">
                <button
                  type="button"
                  onClick={toggleMicMute}
                  title={isMicMuted ? 'Unmute Microphone' : 'Mute Microphone'}
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isMicMuted
                      ? 'bg-amber-500 hover:bg-amber-600 text-[#1C1917]'
                      : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={() => void toggleCamera()}
                  title={isCameraOff ? 'Turn Camera On' : 'Turn Camera Off'}
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isCameraOff
                      ? 'bg-amber-500 hover:bg-amber-600 text-[#1C1917]'
                      : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {isCameraOff ? (
                    <VideoOff className="w-4 h-4" />
                  ) : (
                    <Video className="w-4 h-4" />
                  )}
                </button>

                {hasLocalVideo && (
                  <button
                    type="button"
                    onClick={() => void handleFlipCamera()}
                    title="Flip Camera (Front / Back)"
                    className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <RefreshCcw className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleSpeakerMute}
                  title={isSpeakerMuted ? 'Turn Speaker Audio On' : 'Mute Speaker Audio'}
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isSpeakerMuted || hasAnyBlockedAudio
                      ? 'bg-amber-500 hover:bg-amber-600 text-[#1C1917]'
                      : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {isSpeakerMuted ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleLeaveCall}
                  title="End Call"
                  className="w-12 h-10 sm:w-14 sm:h-11 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center transition-colors cursor-pointer shadow-lg"
                >
                  <PhoneOff className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Directory, Incoming Requests & Friends List */}
        <div className="lg:col-span-5 bg-white border border-stone-200 rounded-lg overflow-hidden flex flex-col">
          {/* Incoming Friend Requests */}
          {incomingPending.length > 0 && (
            <div className="p-4 bg-amber-50/80 border-b border-amber-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                  Incoming Friend Requests ({incomingPending.length})
                </p>
              </div>
              <div className="space-y-2">
                {incomingPending.map((req) => {
                  const sender = people.find((p) => p.id === req.fromUserId);
                  if (!sender) return null;
                  const isOnline = onlineSet.has(sender.id) || sender.isOnline;
                  return (
                    <div
                      key={req.id}
                      className="p-2.5 bg-white border border-amber-200 rounded-md flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative shrink-0">
                          {sender.photoUrl ? (
                            <img
                              src={sender.photoUrl}
                              alt={sender.fullName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-full object-cover border border-stone-200"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-[#14532D]/10 text-[#14532D] flex items-center justify-center text-xs font-semibold">
                              {getInitials(sender.fullName)}
                            </div>
                          )}
                          {isOnline && (
                            <span
                              title="Online now"
                              className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#1C1917] truncate">
                            {sender.fullName}
                          </p>
                          <p className="text-[11px] text-stone-500 truncate">
                            {formatPersonRole(sender, lang)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyActionId === req.id}
                          onClick={() => void handleRespondRequest(req.id, 'accept')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          Confirm
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId === req.id}
                          onClick={() => void handleRespondRequest(req.id, 'decline')}
                          aria-label={`Decline request from ${sender.fullName}`}
                          className="p-1.5 text-stone-500 hover:text-red-700 border border-stone-200 hover:border-red-200 rounded cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search & Filter Controls */}
          <div className="p-4 border-b border-stone-200 space-y-3 bg-[#FAF9F6]">
            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search users or groups..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
              />
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                All ({people.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('friends')}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                  filterMode === 'friends'
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                Friends ({acceptedFriendIds.size})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('groups')}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                  filterMode === 'groups'
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                Groups ({groupConversations.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('online')}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                  filterMode === 'online'
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                Online ({onlineCount})
              </button>
            </div>
          </div>

          {/* Groups + People & Conversations List */}
          <div className="divide-y divide-stone-200 max-h-[520px] overflow-y-auto">
            {(filterMode === 'all' || filterMode === 'groups') && groupConversations.length > 0 && (
              <div className="bg-[#FAF9F6]/60">
                <div className="px-3.5 py-2 flex items-center justify-between border-b border-stone-200">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-600">
                    Groups ({groupConversations.length})
                  </span>
                </div>
                <div className="divide-y divide-stone-200">
                  {groupConversations.map((group) => {
                    const unread = group.unreadCounts?.[currentUser.id] || 0;
                    const lastMsg = group.messages[group.messages.length - 1];
                    const isSelected = activeConversation?.id === group.id;
                    const liveCall = activeCallsByConv[group.id];
                    return (
                      <div
                        key={group.id}
                        className={`p-3.5 transition-colors ${
                          isSelected ? 'bg-[#14532D]/5' : 'bg-white hover:bg-[#FAF9F6]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConvId(group.id);
                              setConfirmUnfriendId(null);
                            }}
                            className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="w-9 h-9 rounded-full bg-[#14532D] text-white flex items-center justify-center shrink-0 mt-0.5">
                              <Users className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-semibold text-[#1C1917] truncate">
                                  {group.name || 'Group Chat'}
                                </p>
                                {liveCall && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded shrink-0">
                                    Live Call
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-stone-500 truncate">
                                {group.participantIds.length} members
                              </p>
                              {lastMsg && (
                                <p className="text-[11px] text-stone-600 truncate mt-1">
                                  {lastMsg.senderUserId === currentUser.id
                                    ? 'You: '
                                    : `${lastMsg.senderName}: `}
                                  {lastMsg.text}
                                </p>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConvId(group.id);
                              setConfirmUnfriendId(null);
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded cursor-pointer shrink-0 ${
                              isSelected
                                ? 'bg-[#14532D] text-white'
                                : 'text-[#14532D] bg-[#14532D]/10 hover:bg-[#14532D]/20'
                            }`}
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>Open</span>
                            {unread > 0 && (
                              <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono bg-amber-400 text-[#1C1917] rounded">
                                {unread}
                              </span>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {filterMode === 'groups' ? (
              groupConversations.length === 0 ? (
                <div className="p-6 text-center text-xs text-stone-500 space-y-2">
                  <Users className="w-5 h-5 text-stone-400 mx-auto" />
                  <p>No groups yet. Click Create Group to start a group conversation &amp; call.</p>
                </div>
              ) : null
            ) : loading ? (
              <div className="p-6 text-center text-xs text-stone-500">
                Loading users and friends...
              </div>
            ) : filteredPeople.length === 0 ? (
              <div className="p-6 text-center text-xs text-stone-500 space-y-1">
                <Users className="w-5 h-5 text-stone-400 mx-auto" />
                <p>No matching users found.</p>
              </div>
            ) : (
              filteredPeople.map((person) => {
                const rel = getRelationshipForUser(person.id);
                const isFriend = rel?.status === 'accepted';
                const conv = getConversationWithUser(person.id);
                const unread = conv?.unreadCounts?.[currentUser.id] || 0;
                const lastMsg = conv?.messages[conv.messages.length - 1];
                const isOnline = onlineSet.has(person.id) || person.isOnline;
                const isSelected = Boolean(conv && activeConversation?.id === conv.id);

                return (
                  <div
                    key={person.id}
                    className={`p-3.5 transition-colors ${
                      isSelected ? 'bg-[#14532D]/5' : 'bg-white hover:bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => void openDirectChatWithUser(person)}
                        className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="relative shrink-0 mt-0.5">
                          {person.photoUrl ? (
                            <img
                              src={person.photoUrl}
                              alt={person.fullName}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-full object-cover border border-stone-200"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-[#F2F0EB] text-[#14532D] border border-stone-200 flex items-center justify-center text-xs font-semibold">
                              {getInitials(person.fullName)}
                            </div>
                          )}
                          <span
                            title={isOnline ? 'Logged in / Online' : 'Offline'}
                            className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-white ${
                              isOnline ? 'bg-emerald-500' : 'bg-stone-300'
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-semibold text-[#1C1917] truncate">
                              {person.fullName}
                            </p>
                            {isOnline && (
                              <span className="text-[10px] font-medium text-emerald-700 shrink-0">
                                · Online
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-stone-500 truncate">
                            {formatPersonRole(person, lang)}
                          </p>
                          {lastMsg && (
                            <p className="text-[11px] text-stone-600 truncate mt-1">
                              {lastMsg.senderUserId === currentUser.id ? 'You: ' : ''}
                              {lastMsg.text}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyActionId === `chat-${person.id}`}
                          onClick={() => void openDirectChatWithUser(person)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded cursor-pointer disabled:opacity-50 ${
                            isSelected
                              ? 'bg-[#14532D] text-white'
                              : 'text-[#14532D] bg-[#14532D]/10 hover:bg-[#14532D]/20'
                          }`}
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>Message</span>
                          {unread > 0 && (
                            <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono bg-amber-400 text-[#1C1917] rounded">
                              {unread}
                            </span>
                          )}
                        </button>

                        {!isFriend &&
                          (rel?.status === 'pending' && rel.fromUserId === currentUser.id ? (
                            <div className="flex items-center gap-0.5">
                              <span
                                title="Friend request pending"
                                className="inline-flex items-center gap-1 px-1.5 py-1.5 text-[10px] font-medium text-stone-600 bg-stone-100 border border-stone-200 rounded"
                              >
                                <Clock className="w-3 h-3" />
                              </span>
                              <button
                                type="button"
                                disabled={busyActionId === rel.id}
                                onClick={() =>
                                  void handleCancelOrUnfriend(rel.id, 'Friend request cancelled.')
                                }
                                title="Cancel friend request"
                                className="p-1 text-stone-400 hover:text-red-700 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : rel?.status === 'pending' && rel.toUserId === currentUser.id ? (
                            <button
                              type="button"
                              disabled={busyActionId === rel.id}
                              onClick={() => void handleRespondRequest(rel.id, 'accept')}
                              title="Confirm friend request"
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyActionId === person.id}
                              onClick={() => void handleSendFriendRequest(person.id)}
                              title="Add Friend"
                              className="p-1.5 text-[#14532D] bg-white border border-[#14532D]/30 hover:bg-[#14532D]/10 rounded cursor-pointer disabled:opacity-50"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Direct or Group Chat Conversation Window */}
        <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden flex flex-col h-[580px]">
          {activeConversation && (activeConversation.isGroup || activeFriend) ? (
            <>
              <header className="px-5 py-3.5 bg-[#FAF9F6] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                {activeConversation.isGroup ? (
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-[#14532D] text-white flex items-center justify-center shrink-0">
                      <Users className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-serif text-base font-semibold text-[#1C1917] truncate">
                        {activeConversation.name || 'Group Chat'}
                      </h3>
                      <p className="text-[11px] text-stone-500 truncate">
                        {activeConversation.participantIds.length} members ·{' '}
                        {activeConversation.participantIds.map(getUserNameById).join(', ')}
                      </p>
                    </div>
                  </div>
                ) : activeFriend ? (
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      {activeFriend.photoUrl ? (
                        <img
                          src={activeFriend.photoUrl}
                          alt={activeFriend.fullName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover border border-stone-200"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-[#14532D]/10 text-[#14532D] flex items-center justify-center text-xs font-semibold">
                          {getInitials(activeFriend.fullName)}
                        </div>
                      )}
                      <span
                        className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-[#FAF9F6] ${
                          onlineSet.has(activeFriend.id) || activeFriend.isOnline
                            ? 'bg-emerald-500'
                            : 'bg-stone-300'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-serif text-base font-semibold text-[#1C1917] truncate">
                          {activeFriend.fullName}
                        </h3>
                        {activeFriendship?.status === 'accepted' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#14532D]">
                            <UserCheck className="w-3.5 h-3.5" />
                            Friends
                          </span>
                        ) : (
                          <span className="text-[11px] text-stone-500">· Direct Chat</span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-500 truncate">
                        {formatPersonRole(activeFriend, lang)} ·{' '}
                        {onlineSet.has(activeFriend.id) || activeFriend.isOnline
                          ? 'Logged in now'
                          : 'Currently offline'}
                      </p>
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {activeCallForSelected && !isInSelectedCall ? (
                    <button
                      type="button"
                      disabled={callBusy}
                      onClick={() =>
                        void handleStartOrJoinCall(
                          activeConversation.id,
                          activeCallForSelected.mediaType
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer disabled:opacity-50"
                    >
                      {activeCallForSelected.mediaType === 'video' ? (
                        <Video className="w-3.5 h-3.5" />
                      ) : (
                        <PhoneCall className="w-3.5 h-3.5" />
                      )}
                      Join Call ({activeCallForSelected.participantIds.length})
                    </button>
                  ) : !isInSelectedCall ? (
                    <>
                      <button
                        type="button"
                        disabled={callBusy}
                        onClick={() => void handleStartOrJoinCall(activeConversation.id, 'audio')}
                        title="Start Audio Call"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#14532D] bg-[#14532D]/10 hover:bg-[#14532D]/20 rounded cursor-pointer disabled:opacity-50"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Audio Call
                      </button>
                      <button
                        type="button"
                        disabled={callBusy}
                        onClick={() => void handleStartOrJoinCall(activeConversation.id, 'video')}
                        title="Start Video Call"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded cursor-pointer disabled:opacity-50"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Video Call
                      </button>
                    </>
                  ) : null}

                  {activeConversation.isGroup ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setAddMemberIds([]);
                          setAddMemberSearch('');
                          setShowAddMembersModal(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowGroupMembersModal(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        Members ({activeConversation.participantIds.length})
                      </button>
                    </>
                  ) : activeFriendship?.status === 'accepted' && activeFriend ? (
                    confirmUnfriendId === activeFriendship.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyActionId === activeFriendship.id}
                          onClick={() =>
                            void handleCancelOrUnfriend(
                              activeFriendship.id,
                              `Removed ${activeFriend.fullName} from friends.`
                            )
                          }
                          className="px-2.5 py-1 text-[11px] font-medium text-white bg-red-700 hover:bg-red-800 rounded cursor-pointer"
                        >
                          Confirm Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUnfriendId(null)}
                          className="px-2 py-1 text-[11px] text-stone-600 border border-stone-300 rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmUnfriendId(activeFriendship.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-stone-600 border border-stone-300 hover:text-red-700 hover:border-red-300 rounded cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        Unfriend
                      </button>
                    )
                  ) : activeFriend && !activeFriendship ? (
                    <button
                      type="button"
                      disabled={busyActionId === activeFriend.id}
                      onClick={() => void handleSendFriendRequest(activeFriend.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#14532D] border border-[#14532D]/30 hover:bg-[#14532D]/10 rounded cursor-pointer disabled:opacity-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Add Friend
                    </button>
                  ) : null}
                </div>
              </header>

              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#FAF9F6]">
                {activeConversation.messages.length === 0 ? (
                  <div className="bg-white border border-stone-200 rounded-md p-4 text-xs text-stone-600 text-center">
                    {activeConversation.isGroup ? (
                      lang === 'kiny' ? (
                        <>
                          Itsinda <strong>{activeConversation.name}</strong> rirakora hamwe
                          n’abanyamuryango {activeConversation.participantIds.length}. Andika ubutumwa
                          cyangwa utangire guhamagara hejuru.
                        </>
                      ) : (
                        <>
                          Group <strong>{activeConversation.name}</strong> is active with{' '}
                          {activeConversation.participantIds.length} members. Write a message or
                          start an audio/video call above.
                        </>
                      )
                    ) : lang === 'kiny' ? (
                      <>
                        Ikiganiro kirafunguye na <strong>{activeFriend?.fullName}</strong>. Andika
                        ubutumwa cyangwa utangire guhamagara mu majwi cyangwa amashusho hejuru.
                      </>
                    ) : (
                      <>
                        Direct chat open with <strong>{activeFriend?.fullName}</strong>. Write a
                        message or start a live audio/video call above.
                      </>
                    )}
                  </div>
                ) : (
                  activeConversation.messages.map((msg) => {
                    const isMine = msg.senderUserId === currentUser.id;
                    const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const isMenuOpen = openMenuMsgId === msg.id;
                    const isEditing = editingMsgId === msg.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[10px] font-medium text-stone-500 mb-1 px-1">
                          {isMine ? 'You' : msg.senderName} · {timeLabel}
                          {msg.editedAt ? ' (edited)' : ''}
                        </span>
                        <div
                          className={`relative flex items-start gap-1 max-w-[85%] ${
                            isMine ? 'flex-row-reverse' : 'flex-row'
                          }`}
                        >
                          <div
                            className={`px-3.5 py-2.5 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words ${
                              isMine
                                ? 'bg-[#14532D] text-white'
                                : 'bg-white border border-stone-200 text-[#1C1917]'
                            }`}
                          >
                            {msg.forwardedFrom && (
                              <p
                                className={`text-[10px] mb-1 italic flex items-center gap-1 ${
                                  isMine ? 'text-white/80' : 'text-stone-500'
                                }`}
                              >
                                <CornerUpRight className="w-3 h-3 shrink-0" />
                                <span>Forwarded from {msg.forwardedFrom}</span>
                              </p>
                            )}
                            {isEditing ? (
                              <div className="space-y-2 min-w-[220px]">
                                <textarea
                                  rows={2}
                                  value={editingText}
                                  onChange={(e) => setEditingText(e.target.value)}
                                  className="w-full px-2.5 py-1.5 text-xs text-stone-900 bg-white border border-stone-300 rounded focus:outline-none"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsgId(null);
                                      setEditingText('');
                                    }}
                                    className="px-2.5 py-1 text-[11px] bg-stone-200 text-stone-800 rounded cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyMsgId === msg.id || !editingText.trim()}
                                    onClick={() => void handleSaveEdit(msg.id)}
                                    className="px-2.5 py-1 text-[11px] bg-emerald-700 text-white rounded cursor-pointer disabled:opacity-50"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              msg.text
                            )}
                          </div>
                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={() => setOpenMenuMsgId(isMenuOpen ? null : msg.id)}
                              aria-label="Message actions"
                              className="p-1 text-stone-400 hover:text-stone-700 rounded hover:bg-stone-200/60 cursor-pointer"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                            {isMenuOpen && (
                              <div
                                className={`absolute top-6 z-20 w-32 bg-white border border-stone-200 rounded-md shadow-lg py-1 text-xs ${
                                  isMine ? 'right-0' : 'left-0'
                                }`}
                              >
                                {isMine && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuMsgId(null);
                                      setEditingMsgId(msg.id);
                                      setEditingText(msg.text);
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>Edit</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuMsgId(null);
                                    setForwardingMsg(msg);
                                    const defaultTarget =
                                      forwardableConversations.find(
                                        (c) => c.id !== activeConversation.id
                                      )?.id || activeConversation.id;
                                    setForwardTargetConvId(defaultTarget);
                                  }}
                                  className="w-full px-3 py-1.5 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                                >
                                  <CornerUpRight className="w-3.5 h-3.5" />
                                  <span>Forward</span>
                                </button>
                                {isMine && (
                                  <button
                                    type="button"
                                    disabled={busyMsgId === msg.id}
                                    onClick={() => void handleDeleteMessage(msg.id)}
                                    className="w-full px-3 py-1.5 text-left text-red-700 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Delete</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form
                onSubmit={(e) => void handleSendMessage(e)}
                className="p-3.5 bg-white border-t border-stone-200 flex items-end gap-2.5 shrink-0"
              >
                <textarea
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMessage();
                    }
                  }}
                  placeholder={
                    activeConversation.isGroup
                      ? `Message ${activeConversation.name || 'group'}...`
                      : `Message ${activeFriend?.fullName || 'friend'}...`
                  }
                  className="flex-1 resize-none px-3.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded-md cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#FAF9F6] space-y-3">
              <div className="w-12 h-12 rounded-full bg-[#14532D]/10 text-[#14532D] flex items-center justify-center">
                <MessageSquare className="w-6 h-6" />
              </div>
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                Select Any Person or Group to Chat &amp; Call
              </h3>
              <p className="text-xs text-stone-600 max-w-sm leading-relaxed">
                {lang === 'kiny' ? (
                  <>
                    Kanda <strong>Ubutumwa</strong> iruhande rw’uwo ushaka ibumoso cyangwa ukore
                    itsinda hejuru kugira ngo muvugane kandi muhamagarane ako kanya.
                  </>
                ) : (
                  <>
                    Click <strong>Message</strong> next to any user on the left or create a group
                    above to send messages and start live audio or video calls right away.
                  </>
                )}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Forward Message Modal */}
      {forwardingMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Forward message"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">Forward Message</h3>
              <button
                type="button"
                onClick={() => {
                  setForwardingMsg(null);
                  setForwardTargetConvId('');
                }}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-[#FAF9F6] border border-stone-200 rounded text-xs text-stone-700 whitespace-pre-wrap break-words">
              {forwardingMsg.text}
            </div>
            {forwardableConversations.length === 0 ? (
              <p className="text-xs text-stone-600">No friend or group conversations available.</p>
            ) : (
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Send to Friend or Group
                </label>
                <select
                  value={forwardTargetConvId}
                  onChange={(e) => setForwardTargetConvId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                >
                  {forwardableConversations.map((conv) => (
                    <option key={conv.id} value={conv.id}>
                      {getConversationLabel(conv)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setForwardingMsg(null);
                  setForwardTargetConvId('');
                }}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !forwardTargetConvId ||
                  busyMsgId === forwardingMsg.id ||
                  forwardableConversations.length === 0
                }
                onClick={() => void handleConfirmForward()}
                className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-50"
              >
                {busyMsgId === forwardingMsg.id ? 'Forwarding...' : 'Forward Message'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Group Modal */}
      {showCreateGroupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create group chat"
        >
          <form
            onSubmit={(e) => void handleCreateGroup(e)}
            className="bg-white border border-stone-200 rounded-lg w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">Create Group</h3>
              <button
                type="button"
                onClick={() => setShowCreateGroupModal(false)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Every member you add can immediately read &amp; write in the group conversation and join
              group audio or video calls.
            </p>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Group Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={groupNameDraft}
                onChange={(e) => setGroupNameDraft(e.target.value)}
                placeholder="e.g. Science Teachers, S4 Parents & Staff"
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Select Members ({selectedGroupMemberIds.length} selected)
              </label>
              <input
                type="text"
                value={groupMemberSearch}
                onChange={(e) => setGroupMemberSearch(e.target.value)}
                placeholder="Search users to add..."
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md mb-2 focus:outline-none"
              />
              <div className="max-h-52 overflow-y-auto border border-stone-200 rounded-md divide-y divide-stone-100">
                {people
                  .filter((p) => {
                    const q = groupMemberSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      p.fullName.toLowerCase().includes(q) ||
                      p.role.toLowerCase().includes(q) ||
                      (p.staffRole && p.staffRole.toLowerCase().includes(q))
                    );
                  })
                  .map((person) => {
                    const checked = selectedGroupMemberIds.includes(person.id);
                    return (
                      <label
                        key={person.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-stone-50 cursor-pointer text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-[#1C1917] truncate">{person.fullName}</p>
                          <p className="text-[11px] text-stone-500 truncate">
                            {formatPersonRole(person, lang)}
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedGroupMemberIds((prev) => [...prev, person.id]);
                            } else {
                              setSelectedGroupMemberIds((prev) =>
                                prev.filter((id) => id !== person.id)
                              );
                            }
                          }}
                          className="rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                        />
                      </label>
                    );
                  })}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateGroupModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  creatingGroup || !groupNameDraft.trim() || selectedGroupMemberIds.length === 0
                }
                className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-50"
              >
                {creatingGroup ? 'Creating...' : 'Create Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Members to Group Modal */}
      {showAddMembersModal && activeConversation?.isGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add group members"
        >
          <form
            onSubmit={(e) => void handleAddGroupMembers(e)}
            className="bg-white border border-stone-200 rounded-lg w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                Add Members to {activeConversation.name}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddMembersModal(false)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={addMemberSearch}
              onChange={(e) => setAddMemberSearch(e.target.value)}
              placeholder="Search users to add..."
              className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none"
            />
            <div className="max-h-56 overflow-y-auto border border-stone-200 rounded-md divide-y divide-stone-100">
              {people
                .filter((p) => !activeConversation.participantIds.includes(p.id))
                .filter((p) => {
                  const q = addMemberSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    p.fullName.toLowerCase().includes(q) ||
                    p.role.toLowerCase().includes(q) ||
                    (p.staffRole && p.staffRole.toLowerCase().includes(q))
                  );
                })
                .map((person) => {
                  const checked = addMemberIds.includes(person.id);
                  return (
                    <label
                      key={person.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-stone-50 cursor-pointer text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#1C1917] truncate">{person.fullName}</p>
                        <p className="text-[11px] text-stone-500 truncate">
                          {formatPersonRole(person, lang)}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setAddMemberIds((prev) => [...prev, person.id]);
                          } else {
                            setAddMemberIds((prev) => prev.filter((id) => id !== person.id));
                          }
                        }}
                        className="rounded border-stone-300 text-[#14532D]"
                      />
                    </label>
                  );
                })}
              {people.filter((p) => !activeConversation.participantIds.includes(p.id)).length ===
                0 && (
                <p className="p-4 text-center text-xs text-stone-500">
                  All directory users are already in this group.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddMembersModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addingMembers || addMemberIds.length === 0}
                className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-50"
              >
                {addingMembers ? 'Adding...' : `Add Selected (${addMemberIds.length})`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Members List / Manage Modal */}
      {showGroupMembersModal && activeConversation?.isGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Group members"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                {activeConversation.name} Members ({activeConversation.participantIds.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowGroupMembersModal(false)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto border border-stone-200 rounded-md divide-y divide-stone-100">
              {activeConversation.participantIds.map((pid) => {
                const isSelf = pid === currentUser.id;
                const person = people.find((p) => p.id === pid);
                const canRemove =
                  !isSelf &&
                  (activeConversation.createdByUserId === currentUser.id ||
                    currentUser.role === 'admin');
                const isOnline = isSelf || onlineSet.has(pid) || person?.isOnline;
                return (
                  <div key={pid} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isOnline ? 'bg-emerald-500' : 'bg-stone-300'
                          }`}
                        />
                        <span className="font-medium text-[#1C1917] truncate">
                          {isSelf ? `${currentUser.fullName} (You)` : person?.fullName || pid}
                        </span>
                        {activeConversation.createdByUserId === pid && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 bg-[#14532D]/10 text-[#14532D] rounded">
                            Creator
                          </span>
                        )}
                      </div>
                      {person && (
                        <p className="text-[11px] text-stone-500 ml-3.5 truncate">
                          {formatPersonRole(person, lang)}
                        </p>
                      )}
                    </div>
                    {canRemove && (
                      <button
                        type="button"
                        disabled={busyActionId === pid}
                        onClick={() =>
                          void handleRemoveOrLeaveGroup(
                            activeConversation.id,
                            pid,
                            `Removed ${person?.fullName || 'member'} from group.`
                          )
                        }
                        className="px-2 py-1 text-[11px] text-red-700 border border-red-200 hover:bg-red-50 rounded cursor-pointer disabled:opacity-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={busyActionId === currentUser.id}
                onClick={() =>
                  void handleRemoveOrLeaveGroup(
                    activeConversation.id,
                    currentUser.id,
                    `You left "${activeConversation.name}".`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                Leave Group
              </button>
              <button
                type="button"
                onClick={() => setShowGroupMembersModal(false)}
                className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

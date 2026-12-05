import { useCallback, useEffect, useRef, useState } from 'react';
import Peer from 'peerjs';

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_SLOTS = 5;
const POMO_STUDY_SECONDS = 25 * 60;
const POMO_BREAK_SECONDS = 5 * 60;

const PEER_OPTIONS = {
  host: '0.peerjs.com',
  port: 443,
  path: '/',
  secure: true,
  debug: 1,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443?transport=tcp',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
    iceCandidatePoolSize: 8,
  },
};

export function generateRoomCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return code;
}

function getRoomCodeFromUrl() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.length >= 4 ? cleaned : null;
}

function detectMobileDevice() {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches &&
    window.innerWidth < 1024;
  const hasDisplayMedia =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  return isMobileUA || isCoarsePointer || !hasDisplayMedia;
}

function createSilentAudioTrack() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    const dst = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(gain);
    gain.connect(dst);
    osc.start();
    const track = dst.stream.getAudioTracks()[0];
    if (track) {
      track.enabled = false;
      track._cleanupCtx = () => {
        try {
          osc.stop();
          ctx.close();
        } catch {
          // ignore
        }
      };
    }
    return track || null;
  } catch {
    return null;
  }
}

function createBlankVideoTrack() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const stream = canvas.captureStream(1);
    const track = stream.getVideoTracks()[0];
    if (track) track.enabled = false;
    return track || null;
  } catch {
    return null;
  }
}

function formatMessageTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.001, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.12 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.5);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1200);
  } catch {
    // ignore
  }
}

export function useStudyRoom({ isChatOpen = false } = {}) {
  const initialRoom = getRoomCodeFromUrl();
  const initialCode = initialRoom || generateRoomCode();

  useEffect(() => {
    if (!initialRoom && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('room', initialCode);
      window.history.replaceState({}, '', url.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [roomCode, setRoomCode] = useState(initialCode);
  const [role, setRole] = useState('host');
  const [reconnectTick, setReconnectTick] = useState(0);
  const [isMobile, setIsMobile] = useState(() => detectMobileDevice());

  const [connectionStatus, setConnectionStatus] = useState('initializing');
  const [statusMessage, setStatusMessage] = useState('Connecting...');
  const [errorMessage, setErrorMessage] = useState(null);

  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [remoteScreenSharing, setRemoteScreenSharing] = useState(false);
  const [remoteMediaState, setRemoteMediaState] = useState({ micOn: true, camOn: true });
  const [mediaWarning, setMediaWarning] = useState(null);

  const [messages, setMessages] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const [pomoMode, setPomoMode] = useState('study');
  const [pomoState, setPomoState] = useState('paused');
  const [pomoTimeRemaining, setPomoTimeRemaining] = useState(POMO_STUDY_SECONDS);

  const [ytState, setYtState] = useState({
    videoId: '',
    action: 'PAUSE',
    time: 0,
    updatedAt: 0,
  });

  const peerRef = useRef(null);
  const dataConnRef = useRef(null);
  const pendingConnsRef = useRef(new Set());
  const pendingIncomingCallRef = useRef(null);
  const callRef = useRef(null);
  const webcamStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const activeStreamRef = useRef(null);
  const discoveryTimerRef = useRef(null);
  const sessionSeqRef = useRef(0);

  const isMicOnRef = useRef(isMicOn);
  const isCameraOnRef = useRef(isCameraOn);
  const isScreenSharingRef = useRef(isScreenSharing);
  const isChatOpenRef = useRef(isChatOpen);
  const pomoRef = useRef({ mode: pomoMode, state: pomoState, timeRemaining: pomoTimeRemaining });
  const ytStateRef = useRef(ytState);
  const ytIncomingCallbackRef = useRef(null);

  useEffect(() => {
    isMicOnRef.current = isMicOn;
  }, [isMicOn]);

  useEffect(() => {
    isCameraOnRef.current = isCameraOn;
  }, [isCameraOn]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
    if (isChatOpen) setUnreadCount(0);
  }, [isChatOpen]);

  useEffect(() => {
    pomoRef.current = { mode: pomoMode, state: pomoState, timeRemaining: pomoTimeRemaining };
  }, [pomoMode, pomoState, pomoTimeRemaining]);

  useEffect(() => {
    ytStateRef.current = ytState;
  }, [ytState]);

  useEffect(() => {
    const onResize = () => setIsMobile(detectMobileDevice());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const sendData = useCallback((payload) => {
    const conn = dataConnRef.current;
    if (conn && conn.open) {
      try {
        conn.send(payload);
        return true;
      } catch (err) {
        console.warn('DataChannel send failed:', err);
      }
    }
    return false;
  }, []);

  const registerYouTubeHandler = useCallback((fn) => {
    ytIncomingCallbackRef.current = fn;
    return () => {
      if (ytIncomingCallbackRef.current === fn) {
        ytIncomingCallbackRef.current = null;
      }
    };
  }, []);

  const applyChatReactionLocally = useCallback((messageId, emoji, actor) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== messageId) return msg;
        const current = msg.reactions || {};
        const actors = current[emoji] || [];
        const exists = actors.includes(actor);
        const nextActors = exists ? actors.filter((a) => a !== actor) : [...actors, actor];
        const nextReactions = { ...current };
        if (nextActors.length === 0) {
          delete nextReactions[emoji];
        } else {
          nextReactions[emoji] = nextActors;
        }
        return { ...msg, reactions: nextReactions };
      })
    );
  }, []);

  const stopScreenShare = useCallback(async () => {
    if (!isScreenSharingRef.current) return;
    isScreenSharingRef.current = false;
    setIsScreenSharing(false);

    const screenStream = screenStreamRef.current;
    if (screenStream) {
      screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }

    const webcamStream = webcamStreamRef.current;
    const webcamVideoTrack = webcamStream?.getVideoTracks()[0] || null;
    if (webcamVideoTrack) {
      webcamVideoTrack.enabled = isCameraOnRef.current;
    }

    const pc = callRef.current?.peerConnection;
    if (pc && webcamVideoTrack) {
      const videoSender =
        pc.getSenders().find((s) => s.track?.kind === 'video') ||
        pc.getSenders().find((s) => !s.track && s.dtmf === null);
      if (videoSender) {
        try {
          await videoSender.replaceTrack(webcamVideoTrack);
        } catch (err) {
          console.warn('Failed to revert video sender:', err);
        }
      }
    }

    if (webcamStream) {
      activeStreamRef.current = webcamStream;
      setLocalStream(webcamStream);
    }

    sendData({ type: 'SCREEN_SHARE_STATUS', active: false });
  }, [sendData]);

  const startScreenShare = useCallback(async () => {
    if (isMobile || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return;
    if (isScreenSharingRef.current) {
      await stopScreenShare();
      return;
    }

    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always', frameRate: { ideal: 30 } },
        audio: false,
      });

      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = screenStream;
      isScreenSharingRef.current = true;
      setIsScreenSharing(true);

      screenTrack.onended = () => {
        stopScreenShare();
      };

      const pc = callRef.current?.peerConnection;
      if (pc) {
        const videoSender =
          pc.getSenders().find((s) => s.track?.kind === 'video') ||
          pc.getSenders().find((s) => !s.track && s.dtmf === null);
        if (videoSender) {
          await videoSender.replaceTrack(screenTrack);
        } else {
          pc.addTrack(screenTrack, activeStreamRef.current || screenStream);
        }
      }

      const audioTracks = webcamStreamRef.current?.getAudioTracks() || [];
      const combined = new MediaStream([screenTrack, ...audioTracks]);
      activeStreamRef.current = combined;
      setLocalStream(combined);

      sendData({ type: 'SCREEN_SHARE_STATUS', active: true });
    } catch (err) {
      if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
        console.warn('Screen share error:', err);
      }
      isScreenSharingRef.current = false;
      setIsScreenSharing(false);
    }
  }, [isMobile, sendData, stopScreenShare]);

  const toggleScreenShare = useCallback(() => {
    if (isScreenSharingRef.current) return stopScreenShare();
    return startScreenShare();
  }, [startScreenShare, stopScreenShare]);

  const toggleMic = useCallback(() => {
    const next = !isMicOnRef.current;
    isMicOnRef.current = next;
    setIsMicOn(next);

    [
      ...(webcamStreamRef.current?.getAudioTracks() || []),
      ...(activeStreamRef.current?.getAudioTracks() || []),
    ].forEach((t) => {
      t.enabled = next;
    });

    sendData({ type: 'MEDIA_STATE', micOn: next, camOn: isCameraOnRef.current });
  }, [sendData]);

  const toggleCamera = useCallback(() => {
    const next = !isCameraOnRef.current;
    isCameraOnRef.current = next;
    setIsCameraOn(next);

    const webcamTrack = webcamStreamRef.current?.getVideoTracks()[0];
    if (webcamTrack && !isScreenSharingRef.current) {
      webcamTrack.enabled = next;
    }

    sendData({ type: 'MEDIA_STATE', micOn: isMicOnRef.current, camOn: next });
  }, [sendData]);

  const sendChatMessage = useCallback(
    (rawText) => {
      const text = rawText.trim();
      if (!text) return false;

      const msg = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        sender: 'You',
        timestamp: formatMessageTime(),
      };

      setMessages((prev) => [...prev, { ...msg, isSelf: true, reactions: {} }]);
      sendData({
        type: 'CHAT_MESSAGE',
        id: msg.id,
        text: msg.text,
        sender: 'Study Partner',
        timestamp: msg.timestamp,
      });
      return true;
    },
    [sendData]
  );

  const toggleChatReaction = useCallback(
    (messageId, emoji) => {
      applyChatReactionLocally(messageId, emoji, 'self');
      sendData({ type: 'CHAT_REACTION', messageId, emoji, sender: 'partner' });
    },
    [applyChatReactionLocally, sendData]
  );

  const sendYouTubeSync = useCallback(
    (action, time = 0, videoId) => {
      setYtState((prev) => ({
        videoId: videoId !== undefined ? videoId : prev.videoId,
        action,
        time,
        updatedAt: Date.now(),
      }));
      sendData({
        type: 'YT_SYNC',
        action,
        time,
        ...(videoId !== undefined ? { videoId } : {}),
      });
    },
    [sendData]
  );

  useEffect(() => {
    if (pomoState !== 'running') return undefined;
    const timer = setInterval(() => {
      setPomoTimeRemaining((prev) => {
        if (prev <= 1) {
          playChime();
          const nextMode = pomoRef.current.mode === 'study' ? 'break' : 'study';
          const nextSeconds = nextMode === 'study' ? POMO_STUDY_SECONDS : POMO_BREAK_SECONDS;
          setPomoMode(nextMode);
          setPomoState('paused');
          return nextSeconds;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [pomoState]);

  const togglePomodoro = useCallback(() => {
    const nextState = pomoRef.current.state === 'running' ? 'paused' : 'running';
    setPomoState(nextState);
    sendData({
      type: 'POMO_SYNC',
      state: nextState,
      timeRemaining: pomoRef.current.timeRemaining,
      mode: pomoRef.current.mode,
    });
  }, [sendData]);

  const resetPomodoro = useCallback(
    (targetMode) => {
      const nextMode = targetMode || pomoRef.current.mode;
      const nextSeconds = nextMode === 'study' ? POMO_STUDY_SECONDS : POMO_BREAK_SECONDS;
      setPomoMode(nextMode);
      setPomoState('paused');
      setPomoTimeRemaining(nextSeconds);
      sendData({
        type: 'POMO_SYNC',
        state: 'paused',
        timeRemaining: nextSeconds,
        mode: nextMode,
      });
    },
    [sendData]
  );

  const cleanupConnection = useCallback(() => {
    if (discoveryTimerRef.current) {
      clearInterval(discoveryTimerRef.current);
      discoveryTimerRef.current = null;
    }
    pendingConnsRef.current.forEach((c) => {
      try {
        c.close();
      } catch {
        // ignore
      }
    });
    pendingConnsRef.current.clear();

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    isScreenSharingRef.current = false;
    setIsScreenSharing(false);
    if (webcamStreamRef.current) {
      activeStreamRef.current = webcamStreamRef.current;
      setLocalStream(webcamStreamRef.current);
    }
    if (dataConnRef.current) {
      try {
        dataConnRef.current.close();
      } catch {
        // ignore
      }
      dataConnRef.current = null;
    }
    if (callRef.current) {
      try {
        callRef.current.close();
      } catch {
        // ignore
      }
      callRef.current = null;
    }
    pendingIncomingCallRef.current = null;
    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // ignore
      }
      peerRef.current = null;
    }
    setRemoteStream(null);
    setRemoteScreenSharing(false);
  }, []);

  const joinRoom = useCallback(
    (rawCode) => {
      const cleaned = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleaned.length < 4) return;
      cleanupConnection();
      const url = new URL(window.location.href);
      url.searchParams.set('room', cleaned);
      window.history.replaceState({}, '', url.toString());
      setRoomCode(cleaned);
      setReconnectTick((t) => t + 1);
    },
    [cleanupConnection]
  );

  const createNewRoom = useCallback(() => {
    const newCode = generateRoomCode();
    cleanupConnection();
    const url = new URL(window.location.href);
    url.searchParams.set('room', newCode);
    window.history.replaceState({}, '', url.toString());
    setRoomCode(newCode);
    setReconnectTick((t) => t + 1);
  }, [cleanupConnection]);

  const reconnectRoom = useCallback(() => {
    cleanupConnection();
    setReconnectTick((t) => t + 1);
  }, [cleanupConnection]);

  // Multi-slot P2P room discovery (slots 0..4):
  // Avoids ghost-host deadlocks when refreshing or when both devices enter the same code simultaneously.
  useEffect(() => {
    const seq = ++sessionSeqRef.current;
    let isCancelled = false;
    const isStale = () => isCancelled || sessionSeqRef.current !== seq;

    const slotPeerId = (slotIdx) => `studysync-${roomCode}-${slotIdx}`;

    const handleDataMessage = (data, activeConn) => {
      if (!data || typeof data !== 'object') return;

      switch (data.type) {
        case 'CHAT_MESSAGE': {
          const incomingMsg = {
            id: data.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text: String(data.text || ''),
            sender: 'Study Partner',
            isSelf: false,
            timestamp: data.timestamp || formatMessageTime(),
            reactions: {},
          };
          setMessages((prev) => {
            if (prev.some((m) => m.id === incomingMsg.id)) return prev;
            return [...prev, incomingMsg];
          });
          if (!isChatOpenRef.current) setUnreadCount((c) => c + 1);
          break;
        }
        case 'CHAT_REACTION': {
          if (data.messageId && data.emoji) {
            applyChatReactionLocally(data.messageId, data.emoji, 'partner');
          }
          break;
        }
        case 'SCREEN_SHARE_STATUS': {
          setRemoteScreenSharing(Boolean(data.active));
          break;
        }
        case 'MEDIA_STATE': {
          setRemoteMediaState({
            micOn: data.micOn !== false,
            camOn: data.camOn !== false,
          });
          break;
        }
        case 'YT_SYNC': {
          setYtState((prev) => ({
            videoId: data.videoId !== undefined ? data.videoId : prev.videoId,
            action: data.action || prev.action,
            time: typeof data.time === 'number' ? data.time : prev.time,
            updatedAt: Date.now(),
          }));
          ytIncomingCallbackRef.current?.(data);
          break;
        }
        case 'POMO_SYNC': {
          if (data.mode === 'study' || data.mode === 'break') setPomoMode(data.mode);
          if (data.state === 'running' || data.state === 'paused') setPomoState(data.state);
          if (typeof data.timeRemaining === 'number' && data.timeRemaining >= 0) {
            setPomoTimeRemaining(Math.floor(data.timeRemaining));
          }
          break;
        }
        case 'MEDIA_READY': {
          // If we are the call initiator and haven't placed the media call yet, place it now
          const peer = peerRef.current;
          const stream = activeStreamRef.current || webcamStreamRef.current;
          if (
            peer &&
            !peer.destroyed &&
            activeConn?.open &&
            stream &&
            !callRef.current &&
            peer.id > activeConn.peer
          ) {
            const call = peer.call(activeConn.peer, stream);
            setupMediaCall(call);
          }
          break;
        }
        case 'SYNC_SNAPSHOT_REQUEST': {
          if (activeConn?.open) {
            activeConn.send({
              type: 'SYNC_SNAPSHOT',
              screenSharing: isScreenSharingRef.current,
              mediaState: {
                micOn: isMicOnRef.current,
                camOn: isCameraOnRef.current,
              },
              pomo: pomoRef.current,
              yt: ytStateRef.current,
            });
          }
          break;
        }
        case 'SYNC_SNAPSHOT': {
          if (typeof data.screenSharing === 'boolean') {
            setRemoteScreenSharing(data.screenSharing);
          }
          if (data.mediaState) {
            setRemoteMediaState({
              micOn: data.mediaState.micOn !== false,
              camOn: data.mediaState.camOn !== false,
            });
          }
          if (data.pomo) {
            if (data.pomo.mode) setPomoMode(data.pomo.mode);
            if (data.pomo.state) setPomoState(data.pomo.state);
            if (typeof data.pomo.timeRemaining === 'number') {
              setPomoTimeRemaining(data.pomo.timeRemaining);
            }
          }
          if (data.yt && data.yt.videoId) {
            setYtState({ ...data.yt, updatedAt: Date.now() });
            ytIncomingCallbackRef.current?.({
              type: 'YT_SYNC',
              action: 'LOAD',
              videoId: data.yt.videoId,
              time: data.yt.time || 0,
              followAction: data.yt.action,
            });
          }
          break;
        }
        default:
          break;
      }
    };

    function setupMediaCall(call) {
      if (!call) return;
      if (callRef.current && callRef.current !== call) {
        try {
          callRef.current.close();
        } catch {
          // ignore
        }
      }
      callRef.current = call;

      call.on('stream', (incomingStream) => {
        if (isStale()) return;
        setRemoteStream(incomingStream);
      });

      call.on('close', () => {
        if (isStale()) return;
        if (callRef.current === call) {
          callRef.current = null;
          setRemoteStream(null);
        }
      });

      call.on('error', (err) => {
        console.warn('MediaConnection error:', err);
      });
    }

    function maybeInitiateCall(conn) {
      const peer = peerRef.current;
      const stream = activeStreamRef.current || webcamStreamRef.current;
      if (!peer || peer.destroyed || !conn?.open || !stream || callRef.current) return;

      // Deterministic tie-breaker: lexicographically larger peer ID places the media call
      if (peer.id > conn.peer) {
        const call = peer.call(conn.peer, stream);
        setupMediaCall(call);
      } else {
        conn.send({ type: 'MEDIA_READY' });
      }
    }

    function attachConnection(conn, isOutgoing) {
      if (!conn || isStale()) return;
      pendingConnsRef.current.add(conn);

      conn.on('open', () => {
        pendingConnsRef.current.delete(conn);
        if (isStale()) {
          conn.close();
          return;
        }

        const myId = peerRef.current?.id || '';
        const existing = dataConnRef.current;

        // Deterministic tie-breaker when both peers probe at the exact same instant:
        // The connection initiated by the lexicographically larger peer ID is canonical.
        if (existing && existing !== conn && existing.open) {
          const newIsCanonical = isOutgoing ? myId > conn.peer : conn.peer > myId;
          if (!newIsCanonical) {
            conn.close();
            return;
          }
          try {
            existing.close();
          } catch {
            // ignore
          }
        }

        dataConnRef.current = conn;

        // Close all other pending discovery attempts
        pendingConnsRef.current.forEach((pending) => {
          if (pending !== conn) {
            try {
              pending.close();
            } catch {
              // ignore
            }
          }
        });
        pendingConnsRef.current.clear();

        if (discoveryTimerRef.current) {
          clearInterval(discoveryTimerRef.current);
          discoveryTimerRef.current = null;
        }

        setConnectionStatus('connected');
        setStatusMessage('Connected P2P');
        setErrorMessage(null);

        conn.send({ type: 'SYNC_SNAPSHOT_REQUEST' });
        conn.send({
          type: 'MEDIA_STATE',
          micOn: isMicOnRef.current,
          camOn: isCameraOnRef.current,
        });
        if (isScreenSharingRef.current) {
          conn.send({ type: 'SCREEN_SHARE_STATUS', active: true });
        }

        maybeInitiateCall(conn);
      });

      conn.on('data', (payload) => {
        if (isStale()) return;
        handleDataMessage(payload, conn);
      });

      conn.on('close', () => {
        pendingConnsRef.current.delete(conn);
        if (isStale()) return;
        if (dataConnRef.current === conn) {
          dataConnRef.current = null;
          setRemoteStream(null);
          setRemoteScreenSharing(false);
          setConnectionStatus('waiting');
          setStatusMessage('Partner disconnected. Waiting for reconnect...');
          startDiscoveryLoop();
        }
      });

      conn.on('error', () => {
        pendingConnsRef.current.delete(conn);
      });
    }

    let currentSlot = 0;

    function probeAllSlots() {
      const peer = peerRef.current;
      if (isStale() || !peer || peer.destroyed || peer.disconnected || dataConnRef.current?.open) {
        return;
      }

      for (let i = 0; i < MAX_SLOTS; i += 1) {
        const targetId = slotPeerId(i);
        if (targetId === peer.id) continue;

        // Skip if we already have an open/connecting pending attempt to this exact target
        const alreadyDialing = Array.from(pendingConnsRef.current).some(
          (c) => c.peer === targetId
        );
        if (alreadyDialing) continue;

        try {
          const conn = peer.connect(targetId, { reliable: true });
          attachConnection(conn, true);
        } catch {
          // ignore
        }
      }
    }

    function startDiscoveryLoop() {
      if (discoveryTimerRef.current) clearInterval(discoveryTimerRef.current);
      probeAllSlots();
      discoveryTimerRef.current = setInterval(() => {
        if (isStale() || dataConnRef.current?.open) {
          clearInterval(discoveryTimerRef.current);
          discoveryTimerRef.current = null;
          return;
        }
        // Clear stale unresolved pending conns before next probe wave
        pendingConnsRef.current.forEach((c) => {
          if (!c.open) {
            try {
              c.close();
            } catch {
              // ignore
            }
          }
        });
        pendingConnsRef.current.clear();
        probeAllSlots();
      }, 3000);
    }

    function claimSlot(slotIdx) {
      if (isStale()) return;
      currentSlot = slotIdx;

      const peerId =
        slotIdx < MAX_SLOTS
          ? slotPeerId(slotIdx)
          : `studysync-${roomCode}-g-${Math.random().toString(36).slice(2, 6)}`;

      setRole(slotIdx === 0 ? 'host' : 'guest');
      setStatusMessage(`Connecting to room ${roomCode}...`);

      const peer = new Peer(peerId, PEER_OPTIONS);
      peerRef.current = peer;

      peer.on('open', () => {
        if (isStale()) return;
        setConnectionStatus('waiting');
        setStatusMessage(`Room ${roomCode} ready — waiting for partner`);
        setErrorMessage(null);
        startDiscoveryLoop();
      });

      peer.on('connection', (incomingConn) => {
        if (isStale()) return;
        attachConnection(incomingConn, false);
      });

      peer.on('call', (incomingCall) => {
        if (isStale()) return;
        const stream = activeStreamRef.current || webcamStreamRef.current;
        if (!stream) {
          pendingIncomingCallRef.current = incomingCall;
          return;
        }
        incomingCall.answer(stream);
        setupMediaCall(incomingCall);
      });

      peer.on('disconnected', () => {
        if (isStale() || peer.destroyed) return;
        if (!dataConnRef.current?.open) {
          setConnectionStatus('reconnecting');
          setStatusMessage('Signaling reconnecting...');
        }
        try {
          peer.reconnect();
        } catch {
          // ignore
        }
      });

      peer.on('error', (err) => {
        if (isStale()) return;

        // Slot already claimed (either live partner or stale ghost) -> immediately try next slot
        if (err?.type === 'unavailable-id') {
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          claimSlot(currentSlot + 1);
          return;
        }

        // `peer-unavailable` is normal during slot probing for empty slots — ignore silently
        if (err?.type === 'peer-unavailable') {
          return;
        }

        console.warn('PeerJS error:', err?.type, err);
        if (!dataConnRef.current?.open) {
          setConnectionStatus('error');
          setErrorMessage(err?.message || 'Network error. Tap Reconnect.');
        }
      });
    }

    async function acquireLocalMedia() {
      if (webcamStreamRef.current) return webcamStreamRef.current;

      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaWarning('Camera/mic unavailable (HTTPS required). Joined in watch/chat mode.');
        const fallback = new MediaStream();
        const blankVideo = createBlankVideoTrack();
        const silentAudio = createSilentAudioTrack();
        if (blankVideo) fallback.addTrack(blankVideo);
        if (silentAudio) fallback.addTrack(silentAudio);
        setIsMicOn(false);
        setIsCameraOn(false);
        return fallback;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        setMediaWarning(null);
        setIsMicOn(true);
        setIsCameraOn(true);
        return stream;
      } catch {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video: false,
          });
          const blankVideo = createBlankVideoTrack();
          if (blankVideo) audioStream.addTrack(blankVideo);
          setMediaWarning('Camera unavailable — joined with microphone only.');
          setIsMicOn(true);
          setIsCameraOn(false);
          return audioStream;
        } catch {
          const fallback = new MediaStream();
          const blankVideo = createBlankVideoTrack();
          const silentAudio = createSilentAudioTrack();
          if (blankVideo) fallback.addTrack(blankVideo);
          if (silentAudio) fallback.addTrack(silentAudio);
          setMediaWarning('Camera & mic blocked — joined in watch/chat mode.');
          setIsMicOn(false);
          setIsCameraOn(false);
          return fallback;
        }
      }
    }

    async function init() {
      setConnectionStatus('initializing');
      setStatusMessage(`Joining room ${roomCode}...`);
      setErrorMessage(null);

      const mediaPromise = acquireLocalMedia();
      claimSlot(0);

      const stream = await mediaPromise;
      if (isStale()) {
        stream.getTracks().forEach((t) => {
          t._cleanupCtx?.();
          t.stop();
        });
        return;
      }

      webcamStreamRef.current = stream;
      activeStreamRef.current = stream;
      setLocalStream(stream);

      if (pendingIncomingCallRef.current) {
        const pendingCall = pendingIncomingCallRef.current;
        pendingIncomingCallRef.current = null;
        pendingCall.answer(stream);
        setupMediaCall(pendingCall);
      }

      if (dataConnRef.current?.open) {
        maybeInitiateCall(dataConnRef.current);
      }
    }

    const handleBeforeUnload = () => {
      try {
        peerRef.current?.destroy();
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    init();

    return () => {
      isCancelled = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      cleanupConnection();
    };
  }, [roomCode, reconnectTick, cleanupConnection, applyChatReactionLocally]);

  useEffect(() => {
    return () => {
      webcamStreamRef.current?.getTracks().forEach((t) => {
        t._cleanupCtx?.();
        t.stop();
      });
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return {
    roomCode,
    role,
    isMobile,
    connectionStatus,
    statusMessage,
    errorMessage,
    mediaWarning,
    localStream,
    remoteStream,
    isMicOn,
    isCameraOn,
    isScreenSharing,
    remoteScreenSharing,
    remoteMediaState,
    messages,
    unreadCount,
    pomoMode,
    pomoState,
    pomoTimeRemaining,
    ytState,
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    sendChatMessage,
    toggleChatReaction,
    sendYouTubeSync,
    registerYouTubeHandler,
    togglePomodoro,
    resetPomodoro,
    joinRoom,
    createNewRoom,
    reconnectRoom,
  };
}

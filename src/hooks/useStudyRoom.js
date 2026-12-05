import { useCallback, useEffect, useRef, useState } from 'react';
import Peer from 'peerjs';

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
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
      { urls: 'stun:stun2.l.google.com:19302' },
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443?transport=tcp',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
    iceCandidatePoolSize: 10,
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
          // Ignore cleanup errors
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
    if (track) {
      track.enabled = false;
    }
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
    // Ignore audio context restriction
  }
}

export function useStudyRoom({ isChatOpen = false } = {}) {
  const initialRoom = getRoomCodeFromUrl();
  const initialCode = initialRoom || generateRoomCode();
  const initialRole = initialRoom
    ? sessionStorage.getItem(`studysync_role_${initialCode}`) === 'host'
      ? 'host'
      : 'guest'
    : 'host';

  // Ensure URL always reflects the active room code on initial load
  useEffect(() => {
    if (!initialRoom && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('room', initialCode);
      window.history.replaceState({}, '', url.toString());
      sessionStorage.setItem(`studysync_role_${initialCode}`, 'host');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [roomCode, setRoomCode] = useState(initialCode);
  const [role, setRole] = useState(initialRole);
  const [isMobile, setIsMobile] = useState(() => detectMobileDevice());

  // Connection state: 'initializing' | 'waiting' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  const [connectionStatus, setConnectionStatus] = useState('initializing');
  const [statusMessage, setStatusMessage] = useState('Setting up camera & mic...');
  const [errorMessage, setErrorMessage] = useState(null);

  // Media streams & controls
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [remoteScreenSharing, setRemoteScreenSharing] = useState(false);
  const [remoteMediaState, setRemoteMediaState] = useState({ micOn: true, camOn: true });
  const [mediaWarning, setMediaWarning] = useState(null);

  // Chat state
  const [messages, setMessages] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  // Synced Pomodoro state
  const [pomoMode, setPomoMode] = useState('study'); // 'study' | 'break'
  const [pomoState, setPomoState] = useState('paused'); // 'running' | 'paused'
  const [pomoTimeRemaining, setPomoTimeRemaining] = useState(POMO_STUDY_SECONDS);

  // Synced YouTube state (kept at room level so switching tabs doesn't lose video)
  const [ytState, setYtState] = useState({
    videoId: '',
    action: 'PAUSE',
    time: 0,
    updatedAt: 0,
  });

  // Refs for stable callbacks without stale closures
  const peerRef = useRef(null);
  const dataConnRef = useRef(null);
  const callRef = useRef(null);
  const webcamStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const activeStreamRef = useRef(null);
  const retryTimerRef = useRef(null);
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
    if (isChatOpen) {
      setUnreadCount(0);
    }
  }, [isChatOpen]);

  useEffect(() => {
    pomoRef.current = { mode: pomoMode, state: pomoState, timeRemaining: pomoTimeRemaining };
  }, [pomoMode, pomoState, pomoTimeRemaining]);

  useEffect(() => {
    ytStateRef.current = ytState;
  }, [ytState]);

  // Keep mobile check accurate on resize/orientation change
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

  const handleDataMessage = useCallback(
    (data) => {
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
          if (!isChatOpenRef.current) {
            setUnreadCount((c) => c + 1);
          }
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
          if (data.mode === 'study' || data.mode === 'break') {
            setPomoMode(data.mode);
          }
          if (data.state === 'running' || data.state === 'paused') {
            setPomoState(data.state);
          }
          if (typeof data.timeRemaining === 'number' && data.timeRemaining >= 0) {
            setPomoTimeRemaining(Math.floor(data.timeRemaining));
          }
          break;
        }

        case 'SYNC_SNAPSHOT_REQUEST': {
          sendData({
            type: 'SYNC_SNAPSHOT',
            screenSharing: isScreenSharingRef.current,
            mediaState: {
              micOn: isMicOnRef.current,
              camOn: isCameraOnRef.current,
            },
            pomo: pomoRef.current,
            yt: ytStateRef.current,
          });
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
    },
    [applyChatReactionLocally, sendData]
  );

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
          console.warn('Failed to revert video sender to webcam track:', err);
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
    if (isMobile || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      return;
    }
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

      // Cleanly revert back to webcam when user stops sharing from browser Chrome bar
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
    if (isScreenSharingRef.current) {
      return stopScreenShare();
    }
    return startScreenShare();
  }, [startScreenShare, stopScreenShare]);

  const toggleMic = useCallback(() => {
    const next = !isMicOnRef.current;
    isMicOnRef.current = next;
    setIsMicOn(next);

    const tracks = [
      ...(webcamStreamRef.current?.getAudioTracks() || []),
      ...(activeStreamRef.current?.getAudioTracks() || []),
    ];
    tracks.forEach((t) => {
      t.enabled = next;
    });

    sendData({
      type: 'MEDIA_STATE',
      micOn: next,
      camOn: isCameraOnRef.current,
    });
  }, [sendData]);

  const toggleCamera = useCallback(() => {
    const next = !isCameraOnRef.current;
    isCameraOnRef.current = next;
    setIsCameraOn(next);

    const webcamTrack = webcamStreamRef.current?.getVideoTracks()[0];
    if (webcamTrack && !isScreenSharingRef.current) {
      webcamTrack.enabled = next;
    }

    sendData({
      type: 'MEDIA_STATE',
      micOn: isMicOnRef.current,
      camOn: next,
    });
  }, [sendData]);

  // Chat actions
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
      sendData({
        type: 'CHAT_REACTION',
        messageId,
        emoji,
        sender: 'partner',
      });
    },
    [applyChatReactionLocally, sendData]
  );

  // YouTube sync emitter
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

  // Pomodoro tick + sync actions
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

  // Room switching helpers
  const cleanupConnection = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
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
      sessionStorage.removeItem(`studysync_role_${cleaned}`);
      const url = new URL(window.location.href);
      url.searchParams.set('room', cleaned);
      window.history.replaceState({}, '', url.toString());
      setRole('guest');
      setRoomCode(cleaned);
    },
    [cleanupConnection]
  );

  const createNewRoom = useCallback(() => {
    const newCode = generateRoomCode();
    cleanupConnection();
    sessionStorage.setItem(`studysync_role_${newCode}`, 'host');
    const url = new URL(window.location.href);
    url.searchParams.set('room', newCode);
    window.history.replaceState({}, '', url.toString());
    setRole('host');
    setRoomCode(newCode);
  }, [cleanupConnection]);

  const switchToHost = useCallback(() => {
    cleanupConnection();
    sessionStorage.setItem(`studysync_role_${roomCode}`, 'host');
    setRole('host');
  }, [cleanupConnection, roomCode]);

  // Main PeerJS + getUserMedia lifecycle
  useEffect(() => {
    const seq = ++sessionSeqRef.current;
    let isCancelled = false;

    const isStale = () => isCancelled || sessionSeqRef.current !== seq;

    async function acquireLocalMedia() {
      if (webcamStreamRef.current) {
        return webcamStreamRef.current;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaWarning('Camera/mic API unavailable (HTTPS required on mobile). Joined in receive-only mode.');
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
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        setMediaWarning(null);
        setIsMicOn(true);
        setIsCameraOn(true);
        return stream;
      } catch {
        // Fallback 1: Try audio-only + blank canvas video track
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
          // Fallback 2: Receive-only synthetic stream so WebRTC DataChannel & remote screen still connect
          const fallback = new MediaStream();
          const blankVideo = createBlankVideoTrack();
          const silentAudio = createSilentAudioTrack();
          if (blankVideo) fallback.addTrack(blankVideo);
          if (silentAudio) fallback.addTrack(silentAudio);
          setMediaWarning('Camera & mic blocked — joined in watch/listen mode.');
          setIsMicOn(false);
          setIsCameraOn(false);
          return fallback;
        }
      }
    }

    function setupDataConnection(conn) {
      if (dataConnRef.current && dataConnRef.current !== conn) {
        try {
          dataConnRef.current.close();
        } catch {
          // ignore
        }
      }
      dataConnRef.current = conn;

      conn.on('open', () => {
        if (isStale()) return;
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
      });

      conn.on('data', (payload) => {
        if (isStale()) return;
        handleDataMessage(payload);
      });

      conn.on('close', () => {
        if (isStale()) return;
        setRemoteStream(null);
        setRemoteScreenSharing(false);
        setConnectionStatus('waiting');
        setStatusMessage(
          role === 'host'
            ? 'Partner disconnected. Waiting for reconnect...'
            : 'Host disconnected. Trying to reconnect...'
        );
      });

      conn.on('error', (err) => {
        console.warn('DataConnection error:', err);
      });
    }

    function setupMediaCall(call) {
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
        setRemoteStream(null);
      });

      call.on('error', (err) => {
        console.warn('MediaConnection error:', err);
      });
    }

    function dialHost(peer, hostPeerId) {
      if (isStale() || peer.destroyed) return;
      setConnectionStatus('connecting');
      setStatusMessage(`Dialing room ${roomCode}...`);

      const conn = peer.connect(hostPeerId, { reliable: true });
      setupDataConnection(conn);

      if (activeStreamRef.current) {
        const call = peer.call(hostPeerId, activeStreamRef.current);
        setupMediaCall(call);
      }
    }

    async function init() {
      setConnectionStatus('initializing');
      setStatusMessage('Preparing camera & microphone...');
      setErrorMessage(null);

      const stream = await acquireLocalMedia();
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

      const hostPeerId = `studysync-${roomCode}-host`;
      const myPeerId =
        role === 'host'
          ? hostPeerId
          : `studysync-${roomCode}-guest-${Math.random().toString(36).slice(2, 6)}`;

      setStatusMessage('Connecting to PeerJS signaling...');
      const peer = new Peer(myPeerId, PEER_OPTIONS);
      peerRef.current = peer;

      peer.on('open', () => {
        if (isStale()) return;
        if (role === 'host') {
          setConnectionStatus('waiting');
          setStatusMessage(`Room ${roomCode} ready — waiting for partner`);
        } else {
          dialHost(peer, hostPeerId);
        }
      });

      peer.on('connection', (conn) => {
        if (isStale()) return;
        setupDataConnection(conn);
      });

      peer.on('call', (incomingCall) => {
        if (isStale()) return;
        incomingCall.answer(activeStreamRef.current || webcamStreamRef.current);
        setupMediaCall(incomingCall);
      });

      peer.on('disconnected', () => {
        if (isStale() || peer.destroyed) return;
        setConnectionStatus('reconnecting');
        setStatusMessage('Signaling disconnected, reconnecting...');
        try {
          peer.reconnect();
        } catch {
          // ignore
        }
      });

      peer.on('error', (err) => {
        if (isStale()) return;
        console.warn('PeerJS error:', err?.type, err);

        if (err?.type === 'peer-unavailable' && role === 'guest') {
          setConnectionStatus('waiting');
          setStatusMessage(`Waiting for host in room ${roomCode}...`);
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            if (!isStale() && !dataConnRef.current?.open) {
              dialHost(peer, hostPeerId);
            }
          }, 3000);
          return;
        }

        if (err?.type === 'unavailable-id' && role === 'host') {
          setConnectionStatus('error');
          setErrorMessage(
            `Room ${roomCode} already has an active host session. Create a new room or join as guest.`
          );
          return;
        }

        setConnectionStatus('error');
        setErrorMessage(err?.message || 'PeerJS connection error occurred.');
      });
    }

    init();

    return () => {
      isCancelled = true;
      cleanupConnection();
    };
  }, [roomCode, role, cleanupConnection, handleDataMessage]);

  // Final unmount cleanup for local media tracks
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
    switchToHost,
  };
}

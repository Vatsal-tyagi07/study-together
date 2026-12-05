import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Plus,
  RotateCcw,
  Tv,
  Users,
  Video,
  VideoOff,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudyRoom } from './hooks/useStudyRoom';
import ChatPanel from './components/ChatPanel';
import YouTubeSync from './components/YouTubeSync';
import PomodoroTimer from './components/PomodoroTimer';

function VideoFeed({
  stream,
  muted = false,
  mirrored = false,
  className = '',
  onAutoplayBlocked,
  videoRefExternal,
}) {
  const internalRef = useRef(null);
  const videoRef = videoRefExternal || internalRef;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    if (!stream) {
      el.srcObject = null;
      return;
    }

    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }

    const attemptPlay = async () => {
      try {
        await el.play();
      } catch (err) {
        if (!muted && (err?.name === 'NotAllowedError' || err?.name === 'AbortError')) {
          onAutoplayBlocked?.();
        }
      }
    };

    attemptPlay();
  }, [stream, muted, onAutoplayBlocked, videoRef]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={`${mirrored ? 'scale-x-[-1]' : ''} ${className}`}
    />
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('screen'); // 'screen' | 'youtube'
  const [isDesktopChatOpen, setIsDesktopChatOpen] = useState(true);
  const [isMobileChatOpen, setIsMobileChatOpen] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  useEffect(() => {
    const onResize = () => setIsDesktopViewport(window.innerWidth >= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isChatOpen = isDesktopViewport ? isDesktopChatOpen : isMobileChatOpen;

  const {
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
  } = useStudyRoom({ isChatOpen });

  // UI states
  const [copiedLink, setCopiedLink] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [swapMainAndPip, setSwapMainAndPip] = useState(false);

  // Zoom & Pan state for inspecting shared screen on mobile / desktop
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0 });
  const stageRef = useRef(null);
  const mainRemoteVideoRef = useRef(null);
  const pipVideoRef = useRef(null);
  const youtubeAudioVideoRef = useRef(null);
  const touchStateRef = useRef({
    mode: null, // 'pan' | 'pinch'
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    startDist: 0,
    startScale: 1,
    lastTap: 0,
  });

  // Reset zoom when screen share ends or tab switches
  useEffect(() => {
    if (!remoteScreenSharing && !isScreenSharing) {
      setZoom({ scale: 1, x: 0, y: 0 });
    }
  }, [remoteScreenSharing, isScreenSharing]);

  const handleCopyInvite = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt('Copy this invite link:', url.toString());
    }
  };

  const handleEnableAudio = useCallback(async () => {
    const targets = [
      mainRemoteVideoRef.current,
      pipVideoRef.current,
      youtubeAudioVideoRef.current,
    ].filter(Boolean);
    for (const el of targets) {
      try {
        await el.play();
      } catch {
        // ignore if element hidden
      }
    }
    setAutoplayBlocked(false);
  }, []);

  const clampPan = useCallback((x, y, scale) => {
    if (scale <= 1) return { x: 0, y: 0 };
    const rect = stageRef.current?.getBoundingClientRect();
    const maxX = rect ? ((scale - 1) * rect.width) / 2 : 300;
    const maxY = rect ? ((scale - 1) * rect.height) / 2 : 300;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const updateZoomScale = useCallback(
    (nextScale) => {
      const clamped = Math.max(1, Math.min(4, Number(nextScale.toFixed(2))));
      setZoom((prev) => {
        const pan = clampPan(prev.x, prev.y, clamped);
        return { scale: clamped, ...pan };
      });
    },
    [clampPan]
  );

  const resetZoom = useCallback(() => {
    setZoom({ scale: 1, x: 0, y: 0 });
  }, []);

  const handleStageTouchStart = (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStateRef.current = {
        ...touchStateRef.current,
        mode: 'pinch',
        startDist: Math.hypot(dx, dy),
        startScale: zoom.scale,
      };
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - touchStateRef.current.lastTap < 280) {
        // Double tap toggles 1x <-> 2.2x zoom
        if (zoom.scale > 1.1) {
          resetZoom();
        } else {
          updateZoomScale(2.2);
        }
        touchStateRef.current.lastTap = 0;
        return;
      }
      touchStateRef.current.lastTap = now;

      if (zoom.scale > 1) {
        touchStateRef.current = {
          ...touchStateRef.current,
          mode: 'pan',
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          originX: zoom.x,
          originY: zoom.y,
        };
      }
    }
  };

  const handleStageTouchMove = (e) => {
    const st = touchStateRef.current;
    if (st.mode === 'pinch' && e.touches.length === 2 && st.startDist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const nextScale = Math.max(1, Math.min(4, st.startScale * (dist / st.startDist)));
      setZoom((prev) => {
        const pan = clampPan(prev.x, prev.y, nextScale);
        return { scale: Number(nextScale.toFixed(2)), ...pan };
      });
    } else if (st.mode === 'pan' && e.touches.length === 1 && zoom.scale > 1) {
      const dx = e.touches[0].clientX - st.startX;
      const dy = e.touches[0].clientY - st.startY;
      const pan = clampPan(st.originX + dx, st.originY + dy, zoom.scale);
      setZoom((prev) => ({ ...prev, ...pan }));
    }
  };

  const handleStageTouchEnd = () => {
    touchStateRef.current.mode = null;
  };

  const handleFullscreenStage = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    if (joinInput.trim().length < 4) return;
    joinRoom(joinInput);
    setJoinInput('');
    setShowJoinModal(false);
  };

  const isConnected = connectionStatus === 'connected';
  const mainStream = swapMainAndPip ? localStream : remoteStream;
  const pipStream = swapMainAndPip ? remoteStream : localStream;
  const mainIsScreen = swapMainAndPip ? isScreenSharing : remoteScreenSharing;
  const pipIsScreen = swapMainAndPip ? remoteScreenSharing : isScreenSharing;

  const statusBadgeColor =
    connectionStatus === 'connected'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : connectionStatus === 'error'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  return (
    <div className="h-[100dvh] w-screen overflow-hidden bg-[#090d16] text-slate-100 flex flex-col">
      {/* Top Navigation & Synced Pomodoro Header */}
      <header className="border-b border-slate-800 bg-[#0f172a]/95 backdrop-blur px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 z-20">
        {/* Brand & Room Pill */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 flex items-center justify-center text-slate-950 font-black text-sm shadow-md shadow-emerald-950/50 shrink-0">
            S2
          </div>
          <div className="hidden lg:block">
            <h1 className="text-sm font-bold tracking-tight text-slate-100 leading-none">
              StudySync
            </h1>
            <p className="text-[11px] text-slate-400 mt-0.5">Private 1-on-1 P2P Room</p>
          </div>

          {/* Room Code + Copy Invite */}
          <div className="flex items-center gap-1 rounded-xl bg-slate-900 border border-slate-700/80 pl-2.5 pr-1 py-1">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 hidden sm:inline">
              Room
            </span>
            <span className="font-mono text-xs sm:text-sm font-bold text-cyan-300 tracking-widest">
              {roomCode}
            </span>
            <button
              type="button"
              onClick={handleCopyInvite}
              aria-label="Copy invite link"
              title="Copy room invite link"
              className="min-h-[36px] px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1 transition-colors active:scale-95"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden sm:inline text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Invite</span>
                </>
              )}
            </button>
          </div>

          {/* Connection Status */}
          <div
            className={`hidden xl:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${statusBadgeColor}`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected
                  ? 'bg-emerald-400'
                  : connectionStatus === 'error'
                  ? 'bg-rose-400'
                  : 'bg-amber-400 animate-pulse'
              }`}
            />
            <span className="truncate max-w-[180px]">
              {isConnected ? 'Connected P2P' : statusMessage}
            </span>
          </div>
        </div>

        {/* Right Header: Synced Pomodoro + Room Switch */}
        <div className="flex items-center gap-2 ml-auto">
          <PomodoroTimer
            mode={pomoMode}
            state={pomoState}
            timeRemaining={pomoTimeRemaining}
            onToggle={togglePomodoro}
            onReset={resetPomodoro}
          />

          <button
            type="button"
            onClick={() => setShowJoinModal(true)}
            title="Join another room or create new room"
            className="min-h-[42px] px-2.5 sm:px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors active:scale-95"
          >
            <Users className="w-4 h-4 text-cyan-400" />
            <span className="hidden sm:inline">Switch Room</span>
          </button>
        </div>
      </header>

      {/* Mobile Autoplay Safeguard Banner */}
      {autoplayBlocked && (
        <button
          type="button"
          onClick={handleEnableAudio}
          className="w-full min-h-[48px] px-4 py-2 bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shrink-0 z-30 shadow-lg active:opacity-90"
        >
          <Volume2 className="w-5 h-5 animate-bounce" />
          <span>Tap to Unmute / Enable Audio</span>
        </button>
      )}

      {/* Warnings / Connection Alert Bar (non-blocking) */}
      {(errorMessage || mediaWarning) && (
        <div className="px-3 sm:px-4 py-1.5 bg-slate-900/90 border-b border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className={errorMessage ? 'text-rose-300' : 'text-amber-300'}>
            {errorMessage || mediaWarning}
          </span>
          {role === 'guest' && !isConnected && (
            <button
              type="button"
              onClick={switchToHost}
              className="underline text-cyan-300 hover:text-cyan-200 font-medium"
            >
              Host room {roomCode} instead
            </button>
          )}
        </div>
      )}

      {/* Main Workspace: Stage + Collapsible Desktop Chat Sidebar */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left/Center Main Stage Column */}
        <main className="flex-1 min-w-0 flex flex-col bg-[#090d16] relative">
          {/* Stage View Toggle Tabs */}
          <div className="px-3 sm:px-4 pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-slate-800/80 shrink-0">
            <div className="inline-flex rounded-xl bg-[#0f172a] p-1 border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('screen')}
                className={`min-h-[40px] sm:min-h-[38px] px-3 sm:px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition-all ${
                  activeTab === 'screen'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Monitor className="w-4 h-4" />
                <span>Screen Share View</span>
                {remoteScreenSharing && activeTab !== 'screen' && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('youtube')}
                className={`min-h-[40px] sm:min-h-[38px] px-3 sm:px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition-all ${
                  activeTab === 'youtube'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Tv className="w-4 h-4" />
                <span>YouTube View</span>
                {ytState.videoId && activeTab !== 'youtube' && (
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                )}
              </button>
            </div>

            {/* Compact live status on small screens */}
            <div className="flex items-center gap-2">
              <span
                className={`xl:hidden inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusBadgeColor}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                <span className="hidden sm:inline">
                  {isConnected ? 'Connected' : 'Waiting'}
                </span>
                <span className="sm:hidden">{isConnected ? 'Live' : 'Wait'}</span>
              </span>
            </div>
          </div>

          {/* Stage Content Area */}
          <div className="flex-1 min-h-0 relative overflow-hidden">
            {/* SCREEN SHARE & WEBCAM STAGE */}
            <div
              ref={stageRef}
              onTouchStart={handleStageTouchStart}
              onTouchMove={handleStageTouchMove}
              onTouchEnd={handleStageTouchEnd}
              onDoubleClick={() => {
                if (zoom.scale > 1.1) resetZoom();
                else updateZoomScale(2);
              }}
              className={`${
                activeTab === 'screen' ? 'flex' : 'hidden'
              } w-full h-full relative items-center justify-center bg-[#090d16] overflow-hidden select-none touch-none`}
            >
              {mainStream ? (
                <div
                  className="w-full h-full flex items-center justify-center transition-transform duration-75 ease-out"
                  style={{
                    transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})`,
                  }}
                >
                  <VideoFeed
                    stream={mainStream}
                    muted={swapMainAndPip || activeTab !== 'screen'}
                    mirrored={swapMainAndPip && !isScreenSharing}
                    videoRefExternal={swapMainAndPip ? undefined : mainRemoteVideoRef}
                    onAutoplayBlocked={() => setAutoplayBlocked(true)}
                    className={`w-full h-full ${
                      mainIsScreen ? 'object-contain bg-black' : 'object-cover'
                    }`}
                  />
                </div>
              ) : (
                /* Waiting for Partner State */
                <div className="p-6 max-w-md w-full mx-4 rounded-2xl bg-[#0f172a] border border-slate-800 text-center shadow-2xl">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-4">
                    <Users className="w-7 h-7" />
                  </div>
                  <h2 className="text-lg font-bold text-slate-100">
                    {role === 'host' ? 'Ready for Study Partner' : `Joining Room ${roomCode}`}
                  </h2>
                  <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
                    {statusMessage}
                  </p>

                  <div className="mt-5 p-3.5 rounded-xl bg-[#090d16] border border-slate-800 flex items-center justify-between gap-3">
                    <div className="text-left">
                      <p className="text-[11px] uppercase tracking-wider text-slate-500">
                        Room Code
                      </p>
                      <p className="font-mono text-xl font-bold text-cyan-300 tracking-[0.2em]">
                        {roomCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm flex items-center gap-2 transition-colors active:scale-95"
                    >
                      {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedLink ? 'Copied!' : 'Copy Link'}</span>
                    </button>
                  </div>

                  {role === 'guest' && (
                    <button
                      type="button"
                      onClick={switchToHost}
                      className="mt-4 min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors"
                    >
                      Host this room instead
                    </button>
                  )}
                </div>
              )}

              {/* Top-left Active Stream Badges */}
              {mainStream && (
                <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 pointer-events-none">
                  <span className="rounded-full bg-slate-950/80 backdrop-blur border border-slate-700/80 px-3 py-1 text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    {mainIsScreen ? (
                      <>
                        <Monitor className="w-3.5 h-3.5 text-emerald-400" />
                        <span>
                          {swapMainAndPip ? 'Your Shared Screen' : 'Partner Screen Share'}
                        </span>
                      </>
                    ) : (
                      <span>{swapMainAndPip ? 'You' : 'Study Partner'}</span>
                    )}
                  </span>

                  {!swapMainAndPip && !remoteMediaState.micOn && (
                    <span className="rounded-full bg-rose-950/85 border border-rose-500/40 px-2.5 py-1 text-xs font-medium text-rose-200 flex items-center gap-1">
                      <MicOff className="w-3.5 h-3.5" />
                      <span>Muted</span>
                    </span>
                  )}
                </div>
              )}

              {/* Zoom & Fullscreen HUD (great for Mobile inspecting Laptop SAT/Desmos screen) */}
              {mainStream && (
                <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1 rounded-xl bg-slate-950/80 backdrop-blur border border-slate-700/80 p-1 shadow-lg">
                  <button
                    type="button"
                    onClick={() => updateZoomScale(zoom.scale - 0.5)}
                    disabled={zoom.scale <= 1}
                    aria-label="Zoom out"
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-mono font-semibold text-slate-200 px-1.5 min-w-[42px] text-center">
                    {zoom.scale.toFixed(1)}x
                  </span>
                  <button
                    type="button"
                    onClick={() => updateZoomScale(zoom.scale + 0.5)}
                    disabled={zoom.scale >= 4}
                    aria-label="Zoom in"
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  {zoom.scale > 1 && (
                    <button
                      type="button"
                      onClick={resetZoom}
                      aria-label="Reset zoom"
                      className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-cyan-300 hover:bg-slate-800 transition-colors"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleFullscreenStage}
                    aria-label="Toggle fullscreen"
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-200 hover:bg-slate-800 transition-colors"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Picture-in-Picture Webcam / Swapped Tile */}
              {pipStream && (
                <div className="absolute top-3 right-3 sm:bottom-3 sm:top-auto z-10 w-28 sm:w-44 aspect-video rounded-xl overflow-hidden bg-slate-900 border-2 border-slate-700/90 shadow-2xl group">
                  <VideoFeed
                    stream={pipStream}
                    muted={!swapMainAndPip || activeTab !== 'screen'}
                    mirrored={!swapMainAndPip && !isScreenSharing}
                    videoRefExternal={swapMainAndPip ? pipVideoRef : undefined}
                    onAutoplayBlocked={() => setAutoplayBlocked(true)}
                    className={`w-full h-full ${
                      pipIsScreen ? 'object-contain bg-black' : 'object-cover'
                    }`}
                  />
                  <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between">
                    <span className="text-[10px] font-medium text-slate-200 truncate">
                      {swapMainAndPip
                        ? 'Partner'
                        : isScreenSharing
                        ? 'Your Screen'
                        : 'You'}
                    </span>
                    {remoteStream && (
                      <button
                        type="button"
                        onClick={() => {
                          setSwapMainAndPip((v) => !v);
                          resetZoom();
                        }}
                        aria-label="Swap main view and picture-in-picture"
                        title="Swap main & corner view"
                        className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-md bg-slate-900/80 hover:bg-slate-800 text-slate-200"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* YOUTUBE WATCH ENGINE VIEW (kept mounted with real layout so YT IFrame onReady always fires) */}
            <div
              className={`${
                activeTab === 'youtube'
                  ? 'flex flex-col relative z-10'
                  : 'flex flex-col absolute inset-0 opacity-0 pointer-events-none -z-10'
              } w-full h-full`}
            >
              {/* Compact Partner & Self Strip while watching YouTube together */}
              {(remoteStream || localStream) && (
                <div className="px-3 sm:px-4 pt-2.5 flex items-center gap-2.5 overflow-x-auto shrink-0">
                  {remoteStream && (
                    <div className="relative h-16 sm:h-20 aspect-video rounded-xl overflow-hidden bg-slate-900 border border-slate-700 shrink-0">
                      <VideoFeed
                        stream={remoteStream}
                        muted={activeTab !== 'youtube'}
                        videoRefExternal={youtubeAudioVideoRef}
                        onAutoplayBlocked={() => setAutoplayBlocked(true)}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-1 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-slate-200">
                        Partner
                      </span>
                    </div>
                  )}
                  {localStream && (
                    <div className="relative h-16 sm:h-20 aspect-video rounded-xl overflow-hidden bg-slate-900 border border-slate-800 shrink-0">
                      <VideoFeed
                        stream={localStream}
                        muted
                        mirrored={!isScreenSharing}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-1 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-slate-300">
                        You
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex-1 min-h-0">
                <YouTubeSync
                  ytState={ytState}
                  onSendSync={sendYouTubeSync}
                  registerYouTubeHandler={registerYouTubeHandler}
                  isConnected={isConnected}
                />
              </div>
            </div>
          </div>

          {/* Bottom Media Controls Bar */}
          <footer className="border-t border-slate-800 bg-[#0f172a]/95 px-3 sm:px-4 py-2.5 flex items-center justify-center sm:justify-between gap-2.5 shrink-0 z-20">
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />
              <span>Zero-server P2P WebRTC</span>
            </div>

            <div className="flex items-center justify-center gap-2.5 sm:gap-3">
              {/* Mic Toggle */}
              <button
                type="button"
                onClick={toggleMic}
                aria-label={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl font-medium text-sm flex items-center justify-center gap-2 border transition-colors active:scale-95 ${
                  isMicOn
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                    : 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/50 text-rose-200'
                }`}
              >
                {isMicOn ? <Mic className="w-4 h-4 text-emerald-400" /> : <MicOff className="w-4 h-4" />}
                <span className="hidden sm:inline">{isMicOn ? 'Mic On' : 'Muted'}</span>
              </button>

              {/* Camera Toggle */}
              <button
                type="button"
                onClick={toggleCamera}
                aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
                className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl font-medium text-sm flex items-center justify-center gap-2 border transition-colors active:scale-95 ${
                  isCameraOn
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                    : 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/50 text-rose-200'
                }`}
              >
                {isCameraOn ? (
                  <Video className="w-4 h-4 text-cyan-400" />
                ) : (
                  <VideoOff className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{isCameraOn ? 'Cam On' : 'Cam Off'}</span>
              </button>

              {/* Desktop-only Share Screen Toggle (hidden on Mobile phones due to OS sandbox restrictions) */}
              {!isMobile && (
                <button
                  type="button"
                  onClick={toggleScreenShare}
                  aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
                  className={`min-h-[44px] px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 border transition-colors active:scale-95 ${
                    isScreenSharing
                      ? 'bg-emerald-500 hover:bg-emerald-400 border-emerald-400 text-slate-950'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                  }`}
                >
                  {isScreenSharing ? (
                    <>
                      <MonitorOff className="w-4 h-4" />
                      <span>Stop Share</span>
                    </>
                  ) : (
                    <>
                      <Monitor className="w-4 h-4 text-emerald-400" />
                      <span>Share Screen</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="hidden sm:block text-xs text-slate-500">
              {isMobile ? 'Mobile View Mode' : 'Desktop Host Ready'}
            </div>
          </footer>
        </main>

        {/* Responsive P2P Chat Panel (320px sidebar on desktop, floating button + sheet on mobile) */}
        <ChatPanel
          messages={messages}
          unreadCount={unreadCount}
          isDesktopOpen={isDesktopChatOpen}
          onToggleDesktop={() => setIsDesktopChatOpen((v) => !v)}
          isMobileOpen={isMobileChatOpen}
          onOpenMobile={() => setIsMobileChatOpen(true)}
          onCloseMobile={() => setIsMobileChatOpen(false)}
          onSendMessage={sendChatMessage}
          onToggleReaction={toggleChatReaction}
          isConnected={isConnected}
        />
      </div>

      {/* Switch / Join Room Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#0f172a] border border-slate-700 p-5 shadow-2xl">
            <h2 className="text-base font-bold text-slate-100">Switch or Join Study Room</h2>
            <p className="text-xs text-slate-400 mt-1">
              Enter your partner&apos;s 6-character room code or start a fresh private room.
            </p>

            <form onSubmit={handleJoinSubmit} className="mt-4 space-y-3">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                placeholder="Enter room code (e.g. K7M9P2)"
                maxLength={12}
                className="w-full min-h-[44px] rounded-xl bg-[#090d16] border border-slate-700 px-3.5 font-mono text-base tracking-widest text-cyan-300 placeholder:text-slate-500 placeholder:tracking-normal placeholder:font-sans focus:outline-none focus:border-cyan-500"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={joinInput.trim().length < 4}
                  className="flex-1 min-h-[44px] rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-sm transition-colors"
                >
                  Join Room
                </button>
                <button
                  type="button"
                  onClick={() => {
                    createNewRoom();
                    setShowJoinModal(false);
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold text-sm flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>New</span>
                </button>
              </div>
            </form>

            <button
              type="button"
              onClick={() => setShowJoinModal(false)}
              className="mt-3 w-full min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

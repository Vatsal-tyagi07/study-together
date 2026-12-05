import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Play, RefreshCw, Tv } from 'lucide-react';

let ytApiPromise = null;

function loadYouTubeIframeAPI() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      resolve(window.YT);
    };

    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

export function extractYouTubeId(input) {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // Raw 11-char YouTube video ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

      const segments = url.pathname.split('/').filter(Boolean);
      const markerIdx = segments.findIndex((s) =>
        ['embed', 'shorts', 'live', 'v'].includes(s)
      );
      if (markerIdx !== -1 && segments[markerIdx + 1]) {
        const candidate = segments[markerIdx + 1];
        return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
      }
    }
  } catch {
    // Fallback regex
    const match = trimmed.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})(?:[&?/]|$)/);
    if (match) return match[1];
  }

  return null;
}

export default function YouTubeSync({
  ytState,
  onSendSync,
  registerYouTubeHandler,
  isConnected,
}) {
  const [urlInput, setUrlInput] = useState('');
  const [inputError, setInputError] = useState('');
  const [apiReady, setApiReady] = useState(Boolean(window.YT?.Player));
  const [playerReady, setPlayerReady] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');

  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const isSyncingRef = useRef(false);
  const syncUnlockTimerRef = useRef(null);
  const lastTimeRef = useRef(0);
  const lastTickWallRef = useRef(Date.now());
  const currentVideoIdRef = useRef(ytState.videoId || '');
  const pendingActionRef = useRef(null);

  const lockSyncBriefly = useCallback((ms = 750) => {
    isSyncingRef.current = true;
    if (syncUnlockTimerRef.current) clearTimeout(syncUnlockTimerRef.current);
    syncUnlockTimerRef.current = setTimeout(() => {
      isSyncingRef.current = false;
    }, ms);
  }, []);

  const flashNotice = useCallback((msg) => {
    setSyncNotice(msg);
    setTimeout(() => {
      setSyncNotice((cur) => (cur === msg ? '' : cur));
    }, 2200);
  }, []);

  // Dynamically inject YouTube IFrame API
  useEffect(() => {
    let active = true;
    loadYouTubeIframeAPI()
      .then(() => {
        if (active) setApiReady(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const applyRemoteAction = useCallback(
    (msg) => {
      const player = playerRef.current;
      if (!player || !playerReady) {
        pendingActionRef.current = msg;
        return;
      }

      const YT = window.YT;
      lockSyncBriefly(850);

      if (msg.action === 'LOAD' && msg.videoId) {
        currentVideoIdRef.current = msg.videoId;
        if (msg.followAction === 'PLAY') {
          player.loadVideoById(msg.videoId, msg.time || 0);
        } else {
          player.cueVideoById(msg.videoId, msg.time || 0);
        }
        lastTimeRef.current = msg.time || 0;
        lastTickWallRef.current = Date.now();
        flashNotice('Partner loaded a video');
        return;
      }

      const currentTime = typeof player.getCurrentTime === 'function' ? player.getCurrentTime() : 0;
      const targetTime = typeof msg.time === 'number' ? msg.time : currentTime;

      if (msg.action === 'SEEK') {
        player.seekTo(targetTime, true);
        lastTimeRef.current = targetTime;
        lastTickWallRef.current = Date.now();
        flashNotice('Synced seek');
        return;
      }

      if (msg.action === 'PLAY') {
        if (Math.abs(currentTime - targetTime) > 1.2) {
          player.seekTo(targetTime, true);
        }
        lastTimeRef.current = targetTime;
        lastTickWallRef.current = Date.now();
        if (player.getPlayerState?.() !== YT?.PlayerState?.PLAYING) {
          player.playVideo();
        }
        flashNotice('Partner pressed Play');
        return;
      }

      if (msg.action === 'PAUSE') {
        if (Math.abs(currentTime - targetTime) > 1.2) {
          player.seekTo(targetTime, true);
        }
        lastTimeRef.current = targetTime;
        lastTickWallRef.current = Date.now();
        if (player.getPlayerState?.() !== YT?.PlayerState?.PAUSED) {
          player.pauseVideo();
        }
        flashNotice('Partner pressed Pause');
      }
    },
    [flashNotice, lockSyncBriefly, playerReady]
  );

  // Register handler with useStudyRoom DataChannel
  useEffect(() => {
    return registerYouTubeHandler((data) => {
      applyRemoteAction(data);
    });
  }, [applyRemoteAction, registerYouTubeHandler]);

  // Create/destroy YT.Player when API is ready and videoId is present
  useEffect(() => {
    if (!apiReady || !ytState.videoId || !containerRef.current) return undefined;

    // If player already exists for another video, load it cleanly without recreating iframe
    if (playerRef.current && playerReady) {
      if (currentVideoIdRef.current !== ytState.videoId) {
        lockSyncBriefly(850);
        currentVideoIdRef.current = ytState.videoId;
        if (ytState.action === 'PLAY') {
          playerRef.current.loadVideoById(ytState.videoId, ytState.time || 0);
        } else {
          playerRef.current.cueVideoById(ytState.videoId, ytState.time || 0);
        }
      }
      return undefined;
    }

    currentVideoIdRef.current = ytState.videoId;
    const mountNode = document.createElement('div');
    mountNode.className = 'w-full h-full';
    containerRef.current.innerHTML = '';
    containerRef.current.appendChild(mountNode);

    const player = new window.YT.Player(mountNode, {
      videoId: ytState.videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        enablejsapi: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          setPlayerReady(true);
          if (pendingActionRef.current) {
            const pending = pendingActionRef.current;
            pendingActionRef.current = null;
            applyRemoteAction(pending);
          } else if (ytState.time > 0) {
            lockSyncBriefly(800);
            player.seekTo(ytState.time, true);
            if (ytState.action === 'PLAY') {
              player.playVideo();
            }
          }
        },
        onStateChange: (event) => {
          if (isSyncingRef.current) return;
          const YTState = window.YT?.PlayerState;
          if (!YTState) return;
          const nowTime =
            typeof event.target.getCurrentTime === 'function'
              ? event.target.getCurrentTime()
              : 0;

          if (event.data === YTState.PLAYING) {
            lastTimeRef.current = nowTime;
            lastTickWallRef.current = Date.now();
            onSendSync('PLAY', nowTime);
          } else if (event.data === YTState.PAUSED) {
            lastTimeRef.current = nowTime;
            lastTickWallRef.current = Date.now();
            onSendSync('PAUSE', nowTime);
          }
        },
      },
    });

    playerRef.current = player;

    return () => {
      // Only destroy on full unmount
    };
  }, [apiReady, ytState.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cleanup player on unmount
  useEffect(() => {
    return () => {
      if (syncUnlockTimerRef.current) clearTimeout(syncUnlockTimerRef.current);
      if (playerRef.current?.destroy) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
      }
      playerRef.current = null;
      setPlayerReady(false);
    };
  }, []);

  // Poll timestamp to detect user scrubbing/seeking
  useEffect(() => {
    if (!playerReady) return undefined;
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (!player || typeof player.getCurrentTime !== 'function') return;
      if (isSyncingRef.current) {
        lastTimeRef.current = player.getCurrentTime();
        lastTickWallRef.current = Date.now();
        return;
      }

      const now = Date.now();
      const elapsedSec = (now - lastTickWallRef.current) / 1000;
      const currentTime = player.getCurrentTime();
      const state = player.getPlayerState?.();
      const isPlaying = state === window.YT?.PlayerState?.PLAYING;
      const rate = typeof player.getPlaybackRate === 'function' ? player.getPlaybackRate() : 1;

      const expectedTime = isPlaying
        ? lastTimeRef.current + elapsedSec * rate
        : lastTimeRef.current;

      if (Math.abs(currentTime - expectedTime) > 1.8) {
        lastTimeRef.current = currentTime;
        lastTickWallRef.current = now;
        onSendSync('SEEK', currentTime);
      } else {
        lastTimeRef.current = currentTime;
        lastTickWallRef.current = now;
      }
    }, 450);

    return () => clearInterval(interval);
  }, [onSendSync, playerReady]);

  const handleLoadVideo = (e) => {
    e.preventDefault();
    const id = extractYouTubeId(urlInput);
    if (!id) {
      setInputError('Enter a valid YouTube URL or 11-character video ID.');
      return;
    }
    setInputError('');
    lockSyncBriefly(850);
    currentVideoIdRef.current = id;
    if (playerRef.current && playerReady) {
      playerRef.current.cueVideoById(id, 0);
    }
    onSendSync('LOAD', 0, id);
    setUrlInput('');
  };

  const handleManualSyncNow = () => {
    const player = playerRef.current;
    if (!player || typeof player.getCurrentTime !== 'function') return;
    const t = player.getCurrentTime();
    const isPlaying = player.getPlayerState?.() === window.YT?.PlayerState?.PLAYING;
    onSendSync(isPlaying ? 'PLAY' : 'PAUSE', t);
    flashNotice('Sent timestamp sync to partner');
  };

  return (
    <div className="flex flex-col h-full w-full bg-[#090d16] p-3 sm:p-4 gap-3 overflow-y-auto">
      {/* URL / ID Bar */}
      <form onSubmit={handleLoadVideo} className="flex flex-col sm:flex-row gap-2 shrink-0">
        <div className="relative flex-1">
          <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (inputError) setInputError('');
            }}
            placeholder="Paste YouTube URL or Video ID (e.g. SAT walkthrough)..."
            className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700/80 pl-10 pr-3.5 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/70 focus:ring-1 focus:ring-cyan-500/40"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="min-h-[44px] flex-1 sm:flex-none px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors active:scale-95"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Load Video</span>
          </button>
          {ytState.videoId && (
            <button
              type="button"
              onClick={handleManualSyncNow}
              disabled={!isConnected}
              title="Push your current timestamp to partner"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors active:scale-95"
            >
              <RefreshCw className="w-4 h-4 text-emerald-400" />
              <span className="hidden sm:inline">Sync Now</span>
            </button>
          )}
        </div>
      </form>

      {inputError && (
        <p className="text-xs text-rose-400 px-1 shrink-0">{inputError}</p>
      )}

      {/* Player Stage */}
      <div className="relative flex-1 min-h-[220px] rounded-2xl overflow-hidden bg-[#0f172a] border border-slate-800 flex items-center justify-center">
        {ytState.videoId ? (
          <>
            <div ref={containerRef} className="w-full h-full" />
            {syncNotice && (
              <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-full bg-slate-950/85 border border-emerald-500/40 px-3 py-1 text-xs font-medium text-emerald-300 shadow-lg backdrop-blur">
                {syncNotice}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center text-center p-6 max-w-sm">
            <div className="w-14 h-14 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mb-4">
              <Tv className="w-7 h-7" />
            </div>
            <h3 className="text-base font-semibold text-slate-100">Synced YouTube Watch Engine</h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-1.5 leading-relaxed">
              Paste any YouTube lecture, Khan Academy walkthrough, or Desmos tutorial above. Play, pause, and seek stay locked in sync with your study partner.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

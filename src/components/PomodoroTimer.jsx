import React from 'react';
import { Coffee, Pause, Play, RotateCcw, Timer } from 'lucide-react';

function formatTimer(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function PomodoroTimer({
  mode,
  state,
  timeRemaining,
  onToggle,
  onReset,
}) {
  const isStudy = mode === 'study';
  const isRunning = state === 'running';

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 rounded-xl bg-slate-900/90 border border-slate-700/80 px-2 sm:px-2.5 py-1">
      {/* Mode Switch Pill */}
      <button
        type="button"
        onClick={() => onReset(isStudy ? 'break' : 'study')}
        title={isStudy ? 'Switch to 5m Break' : 'Switch to 25m Study'}
        className={`min-h-[36px] sm:min-h-[34px] px-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
          isStudy
            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
            : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25'
        }`}
      >
        {isStudy ? <Timer className="w-3.5 h-3.5" /> : <Coffee className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">{isStudy ? 'Study' : 'Break'}</span>
      </button>

      {/* Countdown */}
      <span
        className={`font-mono text-sm sm:text-base font-bold tracking-wider px-1 tabular-nums ${
          isRunning
            ? isStudy
              ? 'text-emerald-300'
              : 'text-cyan-300'
            : 'text-slate-200'
        }`}
      >
        {formatTimer(timeRemaining)}
      </span>

      {/* Start / Pause */}
      <button
        type="button"
        onClick={onToggle}
        aria-label={isRunning ? 'Pause Pomodoro timer' : 'Start Pomodoro timer'}
        title={isRunning ? 'Pause synced timer' : 'Start synced timer'}
        className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors active:scale-95"
      >
        {isRunning ? (
          <Pause className="w-4 h-4 text-amber-300" />
        ) : (
          <Play className="w-4 h-4 text-emerald-400 fill-current" />
        )}
      </button>

      {/* Reset */}
      <button
        type="button"
        onClick={() => onReset(mode)}
        aria-label="Reset Pomodoro timer"
        title="Reset synced timer"
        className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] flex items-center justify-center rounded-lg bg-slate-800/70 hover:bg-slate-700 text-slate-400 hover:text-slate-100 border border-slate-700/70 transition-colors active:scale-95"
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

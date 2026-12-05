import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Send,
  SmilePlus,
  X,
} from 'lucide-react';

const QUICK_REACTIONS = ['👍', '💡', '🔥', '❤️'];

// Matches http(s)://... or www.... URLs safely without HTML injection
const URL_REGEX = /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

function renderTextWithLinks(text) {
  const parts = text.split(URL_REGEX);
  return parts.map((part, index) => {
    if (!part) return null;
    const isUrl = /^(?:https?:\/\/|www\.)/i.test(part);
    if (!isUrl) {
      return <React.Fragment key={index}>{part}</React.Fragment>;
    }

    // Separate trailing punctuation like ".", ",", ")", "!" from the actual URL
    const match = part.match(/^(.*?)([.,!?;:)]*)$/);
    const cleanUrl = match ? match[1] : part;
    const trailing = match ? match[2] : '';
    const href = cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`;

    return (
      <React.Fragment key={index}>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-cyan-400/70 text-cyan-300 hover:text-cyan-200 break-all transition-colors"
        >
          {cleanUrl}
        </a>
        {trailing}
      </React.Fragment>
    );
  });
}

function MessageBubble({ message, onToggleReaction }) {
  const [showPicker, setShowPicker] = useState(false);
  const { id, text, isSelf, timestamp, reactions = {} } = message;
  const reactionEntries = Object.entries(reactions).filter(([, actors]) => actors.length > 0);

  return (
    <div
      className={`group flex flex-col ${isSelf ? 'items-end' : 'items-start'} gap-1`}
      onMouseLeave={() => setShowPicker(false)}
    >
      <div className="flex items-center gap-2 px-1">
        <span className="text-[11px] font-medium text-slate-400">
          {isSelf ? 'You' : 'Study Partner'}
        </span>
        <span className="text-[10px] text-slate-500">{timestamp}</span>
      </div>

      <div className={`relative flex items-end gap-1.5 max-w-[88%] ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}>
        <div
          className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words border shadow-sm ${
            isSelf
              ? 'bg-emerald-500/15 border-emerald-500/35 text-slate-100 rounded-br-sm'
              : 'bg-slate-800/90 border-slate-700/80 text-slate-100 rounded-bl-sm'
          }`}
        >
          {renderTextWithLinks(text)}
        </div>

        {/* Reaction picker trigger */}
        <button
          type="button"
          onClick={() => setShowPicker((v) => !v)}
          aria-label="Add reaction"
          className="min-h-[44px] min-w-[44px] sm:min-h-[28px] sm:min-w-[28px] flex items-center justify-center rounded-full text-slate-500 hover:text-slate-200 hover:bg-slate-800/80 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all shrink-0"
        >
          <SmilePlus className="w-4 h-4" />
        </button>

        {showPicker && (
          <div
            className={`absolute -top-12 z-20 flex items-center gap-1 rounded-full bg-slate-900 border border-slate-700 px-1.5 py-1 shadow-xl ${
              isSelf ? 'right-0' : 'left-0'
            }`}
          >
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onToggleReaction(id, emoji);
                  setShowPicker(false);
                }}
                className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] flex items-center justify-center rounded-full hover:bg-slate-800 text-base transition-transform active:scale-90"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Rendered reactions */}
      {reactionEntries.length > 0 && (
        <div className={`flex flex-wrap gap-1 px-1 ${isSelf ? 'justify-end' : 'justify-start'}`}>
          {reactionEntries.map(([emoji, actors]) => {
            const selfReacted = actors.includes('self');
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => onToggleReaction(id, emoji)}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs border transition-colors ${
                  selfReacted
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:border-slate-600'
                }`}
              >
                <span>{emoji}</span>
                {actors.length > 1 && <span className="text-[11px] font-medium">{actors.length}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ChatFeedAndInput({
  messages,
  onSendMessage,
  onToggleReaction,
  isConnected,
  headerActions,
}) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!draft.trim()) return;
    if (onSendMessage(draft)) {
      setDraft('');
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0f172a]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <MessageSquare className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100 leading-tight">Study Chat</h2>
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  isConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {isConnected ? 'P2P DataChannel live' : 'Waiting for peer'}
            </p>
          </div>
        </div>
        {headerActions}
      </div>

      {/* Message List */}
      <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
            <div className="w-11 h-11 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400 mb-3">
              <MessageSquare className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-300">Zero-lag P2P chat ready</p>
            <p className="text-xs text-slate-500 mt-1 max-w-[220px]">
              Paste SAT question links, formula docs, or quick notes. Messages stay private between you two.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <MessageBubble
              key={msg.id}
              message={msg}
              onToggleReaction={onToggleReaction}
            />
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-800 bg-[#090d16]/70 shrink-0"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message or paste a link..."
            className="flex-1 min-h-[44px] max-h-28 resize-none rounded-xl bg-slate-900 border border-slate-700/80 px-3.5 py-2.5 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/70 focus:ring-1 focus:ring-emerald-500/40"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send message"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-medium transition-colors shrink-0 active:scale-95"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

export default function ChatPanel({
  messages,
  unreadCount,
  isDesktopOpen,
  onToggleDesktop,
  isMobileOpen,
  onOpenMobile,
  onCloseMobile,
  onSendMessage,
  onToggleReaction,
  isConnected,
}) {
  return (
    <>
      {/* Desktop / Laptop Collapsible 320px Right Sidebar */}
      <aside className="hidden md:flex shrink-0 h-full">
        {isDesktopOpen ? (
          <div className="w-[320px] h-full border-l border-slate-800 flex flex-col">
            <ChatFeedAndInput
              messages={messages}
              onSendMessage={onSendMessage}
              onToggleReaction={onToggleReaction}
              isConnected={isConnected}
              headerActions={
                <button
                  type="button"
                  onClick={onToggleDesktop}
                  aria-label="Collapse chat sidebar"
                  title="Collapse chat"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              }
            />
          </div>
        ) : (
          <div className="h-full border-l border-slate-800 bg-[#0f172a] flex flex-col items-center py-3 px-1.5">
            <button
              type="button"
              onClick={onToggleDesktop}
              aria-label="Open chat sidebar"
              title="Open chat"
              className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              <MessageSquare className="w-5 h-5 text-emerald-400" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-bold flex items-center justify-center shadow">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Floating Chat Toggle Button */}
      {!isMobileOpen && (
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open study chat"
          className="md:hidden fixed bottom-20 right-4 z-30 min-h-[48px] px-4 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold shadow-lg shadow-emerald-950/60 flex items-center gap-2 transition-transform active:scale-95"
        >
          <MessageSquare className="w-5 h-5" />
          <span className="text-sm">Chat</span>
          {unreadCount > 0 && (
            <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-slate-950 text-emerald-400 text-xs font-bold flex items-center justify-center">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      )}

      {/* Mobile Slide-Up Bottom Sheet Drawer */}
      {isMobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm">
          <div
            className="flex-1"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="h-[82dvh] w-full rounded-t-2xl overflow-hidden border-t border-slate-700 bg-[#0f172a] shadow-2xl animate-slide-up flex flex-col">
            {/* Drag handle / minimize bar */}
            <div className="flex items-center justify-center pt-2 pb-1 bg-[#0f172a] shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-700" />
            </div>

            <div className="flex-1 min-h-0">
              <ChatFeedAndInput
                messages={messages}
                onSendMessage={onSendMessage}
                onToggleReaction={onToggleReaction}
                isConnected={isConnected}
                headerActions={
                  <button
                    type="button"
                    onClick={onCloseMobile}
                    aria-label="Minimize chat"
                    className="min-h-[44px] px-3 flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 active:scale-95"
                  >
                    <ChevronDown className="w-4 h-4" />
                    <span>Minimize</span>
                    <X className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                }
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

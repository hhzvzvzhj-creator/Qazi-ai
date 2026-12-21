import React, { useMemo, useState } from 'react';
import { History, MessageSquarePlus, Trash2, X, Calendar, MessageSquare } from 'lucide-react';
import type { Conversation } from '../types';
import { readConversationMessagesSync, useFirebase } from '../contexts/FirebaseContext';

interface ChatHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeConversationId: string | null;
  onSelectConversation: (conv: Conversation) => void;
  onNewChat: () => void;
  onDeleteConversation: (conversationId: string) => void;
  onDeleteAll: () => void;
}

function formatChatDate(timestampMs?: number): string {
  if (!timestampMs) return 'Saved chat';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toLocaleDateString();
  }
}

export const ChatHistoryModal: React.FC<ChatHistoryModalProps> = ({
  isOpen,
  onClose,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  onDeleteAll,
}) => {
  const { conversations } = useFirebase();
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const enrichedChats = useMemo(() => {
    if (!isOpen) return [];
    return conversations.map((conv) => {
      const msgs = readConversationMessagesSync(conv.id);
      const firstUserMsg = msgs.find((m) => m.role === 'user');
      const firstMessageText =
        firstUserMsg?.voiceTranscript?.trim() ||
        firstUserMsg?.content?.trim() ||
        conv.title?.trim() ||
        conv.lastMessagePreview?.trim() ||
        'Empty chat';
      const dateMs = conv.updatedAtMs || conv.createdAtMs || firstUserMsg?.createdAtMs;
      return {
        conv,
        firstMessageText,
        dateLabel: formatChatDate(dateMs),
        count: msgs.length || conv.messageCount || 0,
      };
    });
  }, [conversations, isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    setConfirmDeleteAll(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chat history"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[82dvh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B101B] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-950 dark:text-white leading-tight">
                Chat History
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {enrichedChats.length} saved {enrichedChats.length === 1 ? 'chat' : 'chats'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close chat history"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action Row: New chat + Delete all */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 dark:bg-[#070B12]/60 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              handleClose();
            }}
            className="h-9 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>New chat</span>
          </button>

          {enrichedChats.length > 0 && (
            confirmDeleteAll ? (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                  Delete all chats?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteAll();
                    setConfirmDeleteAll(false);
                    handleClose();
                  }}
                  className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAll(false)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(true)}
                className="h-9 px-3 rounded-xl border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete all</span>
              </button>
            )
          )}
        </div>

        {/* Previous Chats List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {enrichedChats.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <MessageSquare className="w-8 h-8 mx-auto text-slate-400/70" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No saved chats yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every chat you start is automatically saved here on your device.
              </p>
            </div>
          ) : (
            enrichedChats.map(({ conv, firstMessageText, dateLabel, count }) => {
              const isActive = conv.id === activeConversationId;
              return (
                <div
                  key={conv.id}
                  className={`flex items-center gap-2 p-2.5 rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-blue-600/10 border-blue-500/35'
                      : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-blue-500/35'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv);
                      handleClose();
                    }}
                    className="flex-1 min-w-0 text-left space-y-1"
                  >
                    <p
                      dir="auto"
                      className={`text-sm font-semibold line-clamp-2 break-words ${
                        isActive ? 'text-blue-700 dark:text-blue-300' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {firstMessageText}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>{dateLabel}</span>
                      </span>
                      {count > 0 && (
                        <span className="tabular-nums">
                          · {count} {count === 1 ? 'msg' : 'msgs'}
                        </span>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteConversation(conv.id)}
                    title="Delete chat"
                    aria-label="Delete chat"
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 shrink-0 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

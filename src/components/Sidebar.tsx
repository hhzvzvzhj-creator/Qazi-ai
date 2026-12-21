import React, { useState } from 'react';
import {
  MessageSquarePlus,
  Search,
  MessageCircle,
  Mic,
  Image as ImageIcon,
  Video,
  Wrench,
  Settings,
  Pencil,
  Trash2,
  Check,
  X,
  Sun,
  Moon,
} from 'lucide-react';
import type { Conversation, NavSection, ThemeMode } from '../types';
import { readConversationMessagesSync, useFirebase } from '../contexts/FirebaseContext';
import { useAppConfig } from '../contexts/AppConfigContext';
import { QaziLogo } from './QaziLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  activeConversationId: string | null;
  onSelectConversation: (conv: Conversation) => void;
  onNewChat: () => void;
  onDeleteConversation?: (conversationId: string) => void;
  onDeleteAllConversations?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  deletedToolIds: string[];
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'chat', label: 'AI Chat', icon: MessageCircle },
  { id: 'voice', label: 'AI Voice', icon: Mic },
  { id: 'image', label: 'Image Studio', icon: ImageIcon },
  { id: 'video', label: 'Video Studio', icon: Video },
  { id: 'tools', label: 'AI Tools', icon: Wrench },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  onDeleteAllConversations,
  mobileOpen,
  onCloseMobile,
  theme,
  onToggleTheme,
  deletedToolIds,
}) => {
  const {
    conversations,
    renameConversationDoc,
    deleteConversationDoc,
    clearAllConversationsDoc,
  } = useFirebase();
  const { appConfig } = useAppConfig();

  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const filteredConversations = conversations.filter((c) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.lastMessagePreview.toLowerCase().includes(q)
    );
  });

  const handleRenameSubmit = async (id: string) => {
    if (editingTitle.trim()) {
      await renameConversationDoc(id, editingTitle.trim());
    }
    setEditingId(null);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-[#0B101B] border-r border-slate-200 dark:border-slate-800/80 w-72 select-none">
      {/* Header */}
      <div className="flex items-center justify-between px-4 h-16 border-b border-slate-200 dark:border-slate-800/80 shrink-0">
        <QaziLogo size={30} />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            title="New Chat"
            aria-label="New Chat"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="p-3 space-y-1 border-b border-slate-200 dark:border-slate-800/80 shrink-0" aria-label="Primary Workspace Navigation">
        {NAV_ITEMS.filter((item) => !deletedToolIds.includes(item.id)).map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full min-h-[42px] px-3 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Search & Chat History */}
      <div className="flex-1 flex flex-col min-h-0 p-3">
        <div className="relative mb-3 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            className="w-full h-9 pl-8 pr-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1.5 mb-2 flex items-center justify-between gap-2">
          <span>Conversations ({filteredConversations.length})</span>
          {conversations.length > 0 && (
            confirmDeleteAll ? (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (onDeleteAllConversations) {
                      onDeleteAllConversations();
                    } else {
                      void clearAllConversationsDoc();
                    }
                    setConfirmDeleteAll(false);
                  }}
                  className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                >
                  Confirm
                </button>
                <span className="text-slate-400">/</span>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAll(false)}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(true)}
                className="text-[11px] font-medium text-red-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
              >
                Delete all
              </button>
            )
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
          {filteredConversations.length === 0 ? (
            <p className="text-xs text-slate-400 px-2 py-4 text-center">
              {searchQuery ? 'No matching chats found.' : `Start a new conversation to chat with ${appConfig.appName}.`}
            </p>
          ) : (
            filteredConversations.map((conv) => {
              const isActive = conv.id === activeConversationId && activeSection === 'chat';
              const isEditing = editingId === conv.id;
              const msgs = readConversationMessagesSync(conv.id);
              const firstUserMsg = msgs.find((m) => m.role === 'user');
              const firstLine =
                conv.title?.trim() ||
                firstUserMsg?.voiceTranscript?.trim() ||
                firstUserMsg?.content?.trim() ||
                conv.lastMessagePreview ||
                'Empty thread';
              const dateMs = conv.updatedAtMs || conv.createdAtMs || firstUserMsg?.createdAtMs;
              const dateText = dateMs
                ? new Date(dateMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                : '';
              return (
                <div
                  key={conv.id}
                  className={`group rounded-xl transition-colors ${
                    isActive
                      ? 'bg-blue-600/10 dark:bg-blue-500/15 border border-blue-600/20'
                      : 'hover:bg-slate-200/60 dark:hover:bg-slate-800/50 border border-transparent'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1 p-1.5">
                      <input
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameSubmit(conv.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-white dark:bg-slate-900 border border-blue-500 text-xs text-slate-950 dark:text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameSubmit(conv.id)}
                        aria-label="Save title"
                        className="p-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 rounded-lg"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(conv);
                          onCloseMobile();
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <p dir="auto" className={`text-xs font-medium truncate ${isActive ? 'text-blue-700 dark:text-blue-300' : 'text-slate-800 dark:text-slate-200'}`}>
                          {firstLine}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {dateText ? `${dateText} · ` : ''}{conv.lastMessagePreview || 'Empty thread'}
                        </p>
                      </button>
                      <div className="flex items-center shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(conv.id);
                            setEditingTitle(conv.title);
                          }}
                          title="Rename chat"
                          aria-label="Rename chat"
                          className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onDeleteConversation) {
                              onDeleteConversation(conv.id);
                            } else {
                              void deleteConversationDoc(conv.id);
                            }
                          }}
                          title="Delete chat"
                          aria-label="Delete chat"
                          className="p-1.5 text-slate-400 hover:text-red-500 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* PWA Install Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 shrink-0">
        <PWAInstallButton variant="full" />
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block h-full shrink-0">{sidebarContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full max-w-[85vw]">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};

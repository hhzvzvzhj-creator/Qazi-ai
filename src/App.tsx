import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Menu,
  MessageCircle,
  Mic,
  Image as ImageIcon,
  Video,
  Wrench,
  Sun,
  Moon,
  Settings,
  Shield,
  MessageSquarePlus,
  History,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  FirebaseProvider,
  makeSafeId,
  readConversationMessagesSync,
  useFirebase,
} from './contexts/FirebaseContext';
import { AppConfigProvider, useAppConfig } from './contexts/AppConfigContext';
import { applyAppThemeStyles } from './lib/appConfig';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { VoiceStudio } from './components/VoiceStudio';
import { ImageStudio } from './components/ImageStudio';
import { VideoStudio } from './components/VideoStudio';
import { ToolsHub } from './components/ToolsHub';
import { SettingsView } from './components/SettingsView';
import { AdminPanelModal } from './components/AdminPanelModal';
import { ChatHistoryModal } from './components/ChatHistoryModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { QaziLogo } from './components/QaziLogo';
import type { AppLanguage, ChatMessage, Conversation, NavSection, ThemeMode } from './types';

const VOICE_STORAGE_KEY = 'qazi_voice_v2';
const DEFAULT_MALE_VOICE = 'achird';

const MOBILE_TABS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'image', label: 'Image', icon: ImageIcon },
  { id: 'video', label: 'Video', icon: Video },
  { id: 'tools', label: 'Tools', icon: Wrench },
];

const QaziAppShell: React.FC = () => {
  const {
    user,
    isVerified,
    profile,
    conversations,
    updateUserPreferences,
    createConversationDoc,
    deleteConversationDoc,
    clearAllConversationsDoc,
    loadConversationMessages,
  } = useFirebase();
  const { appConfig, toolsState } = useAppConfig();

  const [activeSection, setActiveSection] = useState<NavSection>('chat');
  const [selectedHubToolId, setSelectedHubToolId] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [liveVoiceOn, setLiveVoiceOn] = useState(false);
  const [voiceReplyOn, setVoiceReplyOn] = useState<boolean>(
    () => localStorage.getItem('qazi_auto_speak_v1') !== 'false'
  );

  const [theme, setTheme] = useState<ThemeMode>(
    () => (localStorage.getItem('qazi_theme') as ThemeMode) || 'dark'
  );
  const [language, setLanguage] = useState<AppLanguage>(
    () => (localStorage.getItem('qazi_language') as AppLanguage) || 'auto'
  );
  const [voiceName, setVoiceName] = useState<string>(
    () => localStorage.getItem(VOICE_STORAGE_KEY) || DEFAULT_MALE_VOICE
  );

  const ACTIVE_CONV_STORAGE_KEY = 'qazi_active_conversation_id_v1';

  const initialConvState = useMemo(() => {
    const storedId = localStorage.getItem(ACTIVE_CONV_STORAGE_KEY);
    if (storedId) {
      const savedMsgs = readConversationMessagesSync(storedId);
      const existsInConvs = conversations.some((c) => c.id === storedId);
      if (savedMsgs.length > 0 || existsInConvs) {
        return { id: storedId, persisted: true, msgs: savedMsgs };
      }
      return { id: storedId, persisted: false, msgs: [] as ChatMessage[] };
    }
    if (conversations.length > 0) {
      const latestId = conversations[0].id;
      const latestMsgs = readConversationMessagesSync(latestId);
      localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, latestId);
      return { id: latestId, persisted: true, msgs: latestMsgs };
    }
    const freshId = makeSafeId('conv');
    localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, freshId);
    return { id: freshId, persisted: false, msgs: [] as ChatMessage[] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [activeConversationId, setActiveConversationId] = useState<string>(initialConvState.id);
  const [isPersistedConv, setIsPersistedConv] = useState<boolean>(initialConvState.persisted);
  const [messages, setMessages] = useState<ChatMessage[]>(initialConvState.msgs);

  useEffect(() => {
    if (profile?.theme) setTheme(profile.theme);
    if (profile?.language) setLanguage(profile.language);
    if (profile?.voiceName && localStorage.getItem(VOICE_STORAGE_KEY)) {
      setVoiceName(profile.voiceName);
    }
  }, [profile]);

  useEffect(() => {
    if (toolsState.deletedToolIds.includes(activeSection)) {
      setActiveSection('chat');
    }
  }, [activeSection, toolsState.deletedToolIds]);

  const visibleMobileTabs = useMemo(
    () => MOBILE_TABS.filter((tab) => !toolsState.deletedToolIds.includes(tab.id)),
    [toolsState.deletedToolIds]
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('qazi_theme', theme);
    applyAppThemeStyles(appConfig, theme);
  }, [theme, appConfig]);

  const handleThemeChange = useCallback(
    (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      updateUserPreferences({ theme: nextTheme }).catch(() => {});
    },
    [updateUserPreferences]
  );

  const handleLanguageChange = useCallback(
    (nextLang: AppLanguage) => {
      setLanguage(nextLang);
      localStorage.setItem('qazi_language', nextLang);
      updateUserPreferences({ language: nextLang }).catch(() => {});
    },
    [updateUserPreferences]
  );

  const handleVoiceChange = useCallback(
    (nextVoice: string) => {
      setVoiceName(nextVoice);
      localStorage.setItem(VOICE_STORAGE_KEY, nextVoice);
      updateUserPreferences({ voiceName: nextVoice }).catch(() => {});
    },
    [updateUserPreferences]
  );

  const handleNewChat = useCallback(() => {
    const freshId = makeSafeId('conv');
    try {
      localStorage.setItem('qazi_active_conversation_id_v1', freshId);
    } catch {
      // Ignore storage errors
    }
    setActiveConversationId(freshId);
    setIsPersistedConv(false);
    setMessages([]);
    setActiveSection('chat');
  }, []);

  const handleDeleteConversation = useCallback(
    async (convId: string) => {
      await deleteConversationDoc(convId);
      if (convId === activeConversationId) {
        handleNewChat();
      }
    },
    [activeConversationId, deleteConversationDoc, handleNewChat]
  );

  const handleDeleteAllConversations = useCallback(async () => {
    await clearAllConversationsDoc();
    handleNewChat();
  }, [clearAllConversationsDoc, handleNewChat]);

  const handleSelectConversation = useCallback(
    async (conv: Conversation) => {
      try {
        localStorage.setItem('qazi_active_conversation_id_v1', conv.id);
      } catch {
        // Ignore storage errors
      }
      setActiveConversationId(conv.id);
      setIsPersistedConv(true);
      setActiveSection('chat');
      const loaded = await loadConversationMessages(conv.id).catch(() => []);
      setMessages(loaded);
    },
    [loadConversationMessages]
  );

  const handleEnsureConversation = useCallback(
    async (firstPrompt: string): Promise<string> => {
      try {
        localStorage.setItem('qazi_active_conversation_id_v1', activeConversationId);
      } catch {
        // Ignore storage errors
      }
      if (!isPersistedConv && user && isVerified && (profile?.saveHistory ?? true)) {
        await createConversationDoc({
          id: activeConversationId,
          ownerId: user.uid,
          title: firstPrompt.trim().slice(0, 80) || 'New Conversation',
          language,
          toolId: 'chat',
          lastMessagePreview: firstPrompt.trim().slice(0, 240),
          messageCount: 0,
        }).catch(() => {});
        setIsPersistedConv(true);
      }
      return activeConversationId;
    },
    [activeConversationId, createConversationDoc, isPersistedConv, isVerified, language, profile?.saveHistory, user]
  );

  const handleOpenCustomTool = useCallback((toolId: string) => {
    setSelectedHubToolId(toolId);
    setActiveSection('tools');
  }, []);

  const handleSelectSection = useCallback((section: NavSection) => {
    if (section !== 'chat') {
      setLiveVoiceOn(false);
    }
    setActiveSection(section);
  }, []);

  const handleToggleVoiceReply = useCallback(() => {
    setVoiceReplyOn((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.getVoices();
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
          const u = new SpeechSynthesisUtterance('');
          u.volume = 0;
          u.rate = 1;
          u.pitch = 1;
          if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
            window.speechSynthesis.speak(u);
          }
        } catch {
          // Ignore unlock errors
        }
      }
      try {
        localStorage.setItem('qazi_auto_speak_v1', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  return (
    <div className="h-dvh w-full flex flex-col lg:flex-row overflow-hidden bg-white dark:bg-[#070B12] text-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar & Mobile Slide-Over Drawer */}
      <Sidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        activeConversationId={isPersistedConv ? activeConversationId : null}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onDeleteConversation={handleDeleteConversation}
        onDeleteAllConversations={handleDeleteAllConversations}
        mobileOpen={mobileDrawerOpen}
        onCloseMobile={() => setMobileDrawerOpen(false)}
        theme={theme}
        onToggleTheme={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
        deletedToolIds={toolsState.deletedToolIds}
      />

      {/* Main Viewport Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Compact Mobile Top App Bar (52px) with KAZI AI logo + Voice ON/OFF toggle */}
        <header className="lg:hidden h-[52px] px-2.5 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#070B12]/95 backdrop-blur-md flex items-center justify-between gap-1.5 shrink-0 z-30">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open menu and chat history"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <QaziLogo size={24} />
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleVoiceReply}
              aria-pressed={voiceReplyOn}
              aria-label={voiceReplyOn ? 'Voice Replies ON' : 'Voice Replies OFF'}
              className={`min-h-[36px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                voiceReplyOn
                  ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm shadow-emerald-500/30'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {voiceReplyOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{voiceReplyOn ? 'Voice ON' : 'Voice OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryModalOpen(true)}
              title="Chat History"
              aria-label="Open Chat History"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <History className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              title="New Chat"
              aria-label="New Chat"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-blue-600 dark:text-blue-400 hover:bg-blue-600/10"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle theme"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => handleSelectSection('settings')}
              aria-label="Open settings"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Active Workspace View */}
        <main className="flex-1 min-h-0 overflow-hidden pb-16 lg:pb-0 relative">
          {activeSection === 'chat' && (
            <ChatWorkspace
              conversationId={activeConversationId}
              messages={messages}
              setMessages={setMessages}
              language={language}
              onChangeLanguage={handleLanguageChange}
              voiceName={voiceName}
              voiceReplyOn={voiceReplyOn}
              onToggleVoiceReply={handleToggleVoiceReply}
              liveVoiceOn={liveVoiceOn}
              onSetLiveVoiceOn={setLiveVoiceOn}
              onEnsureConversation={handleEnsureConversation}
              onNewChat={handleNewChat}
              onOpenHistory={() => setHistoryModalOpen(true)}
              customTools={toolsState.customTools}
              onOpenCustomTool={handleOpenCustomTool}
            />
          )}

          {activeSection === 'voice' && !toolsState.deletedToolIds.includes('voice') && (
            <VoiceStudio
              voiceName={voiceName}
              onChangeVoice={handleVoiceChange}
              language={language}
            />
          )}

          {activeSection === 'image' && !toolsState.deletedToolIds.includes('image') && <ImageStudio />}

          {activeSection === 'video' && !toolsState.deletedToolIds.includes('video') && <VideoStudio />}

          {activeSection === 'tools' && (
            <ToolsHub
              language={language}
              voiceName={voiceName}
              customTools={toolsState.customTools}
              deletedToolIds={toolsState.deletedToolIds}
              initialToolId={selectedHubToolId}
              onClearInitialTool={() => setSelectedHubToolId(null)}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              theme={theme}
              onChangeTheme={handleThemeChange}
              language={language}
              onChangeLanguage={handleLanguageChange}
              voiceName={voiceName}
              onChangeVoice={handleVoiceChange}
            />
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (64px) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 dark:bg-[#0B101B]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-flow-col auto-cols-fr items-center"
      >
        {visibleMobileTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectSection(tab.id)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
                isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium tracking-tight">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Small Bottom-Right Admin Button */}
      <button
        type="button"
        onClick={() => setAdminModalOpen(true)}
        aria-label="Open Admin Panel"
        className={`fixed right-3 lg:right-4 lg:bottom-4 z-40 h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0D131F]/95 backdrop-blur-md text-slate-900 dark:text-slate-100 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 shadow-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
          activeSection === 'chat' ? 'bottom-[136px]' : 'bottom-[76px]'
        }`}
      >
        <Shield className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        <span>Admin</span>
      </button>

      <AdminPanelModal
        isOpen={adminModalOpen}
        onClose={() => setAdminModalOpen(false)}
        adminToken={adminToken}
        onAdminTokenChange={setAdminToken}
      />

      <ChatHistoryModal
        isOpen={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        activeConversationId={isPersistedConv ? activeConversationId : null}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onDeleteConversation={handleDeleteConversation}
        onDeleteAll={handleDeleteAllConversations}
      />

      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <AppConfigProvider>
          <QaziAppShell />
        </AppConfigProvider>
      </FirebaseProvider>
    </ErrorBoundary>
  );
}

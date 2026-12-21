import React, { createContext, useCallback, useContext, useState } from 'react';
import type {
  AppLanguage,
  ChatMessage,
  Conversation,
  SavedStudioItem,
  ThemeMode,
  UserProfile,
} from '../types';

const CONVERSATIONS_KEY = 'qazi_conversations_v1';
const MESSAGES_PREFIX = 'qazi_messages_v1_';
const STUDIO_ITEMS_KEY = 'qazi_studio_items_v1';
const SAVE_HISTORY_KEY = 'qazi_save_history_v1';

interface LocalUser {
  uid: string;
  displayName: string;
}

interface FirebaseContextValue {
  user: LocalUser;
  authReady: boolean;
  isVerified: boolean;
  profile: UserProfile | null;
  conversations: Conversation[];
  studioItems: SavedStudioItem[];
  firestoreOnline: boolean;
  updateUserPreferences: (
    updates: Partial<Pick<UserProfile, 'displayName' | 'photoURL' | 'theme' | 'language' | 'voiceName' | 'saveHistory'>>
  ) => Promise<void>;
  createConversationDoc: (conv: Omit<Conversation, 'createdAtMs' | 'updatedAtMs'>) => Promise<void>;
  renameConversationDoc: (conversationId: string, title: string) => Promise<void>;
  deleteConversationDoc: (conversationId: string) => Promise<void>;
  clearAllConversationsDoc: () => Promise<void>;
  saveMessageDoc: (msg: Omit<ChatMessage, 'createdAtMs' | 'updatedAtMs'>, previewTitle?: string) => Promise<void>;
  updateMessageDoc: (conversationId: string, messageId: string, content: string) => Promise<void>;
  deleteMessageDoc: (conversationId: string, messageId: string) => Promise<void>;
  loadConversationMessages: (conversationId: string) => Promise<ChatMessage[]>;
  saveStudioItemDoc: (item: Omit<SavedStudioItem, 'createdAtMs'>) => Promise<void>;
  deleteStudioItemDoc: (itemId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

const GUEST_USER: LocalUser = {
  uid: 'qazi_guest',
  displayName: 'QAZI AI User',
};

export function makeSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 64);
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function readConversationMessagesSync(conversationId: string): ChatMessage[] {
  if (!conversationId) return [];
  return readJsonStorage<ChatMessage[]>(`${MESSAGES_PREFIX}${conversationId}`, []);
}

function pruneOldHeavyMediaInStorage(protectedKey: string): void {
  try {
    const convs = readJsonStorage<Conversation[]>(CONVERSATIONS_KEY, []);
    // Prune oldest conversations first, keeping text & transcripts intact
    for (let i = convs.length - 1; i >= 0; i--) {
      const msgKey = `${MESSAGES_PREFIX}${convs[i].id}`;
      if (msgKey === protectedKey) continue;
      const msgs = readJsonStorage<ChatMessage[]>(msgKey, []);
      let changed = false;
      const slim = msgs.map((m) => {
        if (m.imagePreviewUrl || m.audioDataUrl || m.attachmentBase64) {
          changed = true;
          return {
            ...m,
            imagePreviewUrl: undefined,
            audioDataUrl: undefined,
            attachmentBase64: undefined,
          };
        }
        return m;
      });
      if (changed) {
        localStorage.setItem(msgKey, JSON.stringify(slim));
      }
    }
  } catch {
    // Ignore pruning errors
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
  } catch {
    // Quota exceeded: prune heavy media blobs from older chats first, then retry
    pruneOldHeavyMediaInStorage(key);
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Last resort for current thread: strip heavy blobs from the oldest messages in this array if it's a message list
      if (Array.isArray(value)) {
        try {
          const slimCurrent = (value as ChatMessage[]).map((m, idx, arr) =>
            idx < arr.length - 2
              ? { ...m, imagePreviewUrl: undefined, audioDataUrl: undefined, attachmentBase64: undefined }
              : m
          );
          localStorage.setItem(key, JSON.stringify(slimCurrent));
        } catch {
          // Ignore if device storage is completely full
        }
      }
    }
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [profile, setProfile] = useState<UserProfile | null>(() => {
    const storedTheme = (localStorage.getItem('qazi_theme') as ThemeMode) || 'dark';
    const storedLang = (localStorage.getItem('qazi_language') as AppLanguage) || 'auto';
    const storedVoice = localStorage.getItem('qazi_voice') || 'Kore';
    const saveHist = localStorage.getItem(SAVE_HISTORY_KEY) !== 'false';
    return {
      uid: GUEST_USER.uid,
      displayName: GUEST_USER.displayName,
      email: '',
      theme: storedTheme === 'light' ? 'light' : 'dark',
      language: ['auto', 'en', 'ur', 'ar'].includes(storedLang) ? storedLang : 'auto',
      voiceName: storedVoice,
      saveHistory: saveHist,
    };
  });

  const [conversations, setConversations] = useState<Conversation[]>(() =>
    readJsonStorage<Conversation[]>(CONVERSATIONS_KEY, [])
  );
  const [studioItems, setStudioItems] = useState<SavedStudioItem[]>(() =>
    readJsonStorage<SavedStudioItem[]>(STUDIO_ITEMS_KEY, [])
  );

  const updateUserPreferences = useCallback(
    async (
      updates: Partial<Pick<UserProfile, 'displayName' | 'photoURL' | 'theme' | 'language' | 'voiceName' | 'saveHistory'>>
    ) => {
      if (updates.theme) localStorage.setItem('qazi_theme', updates.theme);
      if (updates.language) localStorage.setItem('qazi_language', updates.language);
      if (updates.voiceName) localStorage.setItem('qazi_voice', updates.voiceName);
      if (updates.saveHistory !== undefined) {
        localStorage.setItem(SAVE_HISTORY_KEY, String(Boolean(updates.saveHistory)));
      }
      setProfile((prev) => (prev ? { ...prev, ...updates } : null));
    },
    []
  );

  const createConversationDoc = useCallback(async (conv: Omit<Conversation, 'createdAtMs' | 'updatedAtMs'>) => {
    const now = Date.now();
    const record: Conversation = {
      ...conv,
      ownerId: GUEST_USER.uid,
      title: conv.title.trim().slice(0, 160) || 'New Conversation',
      lastMessagePreview: conv.lastMessagePreview.slice(0, 300),
      createdAtMs: now,
      updatedAtMs: now,
    };
    setConversations((prev) => {
      const next = [record, ...prev.filter((c) => c.id !== record.id)].slice(0, 80);
      writeJsonStorage(CONVERSATIONS_KEY, next);
      return next;
    });
  }, []);

  const renameConversationDoc = useCallback(async (conversationId: string, title: string) => {
    const cleanTitle = title.trim().slice(0, 160);
    if (!cleanTitle) return;
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === conversationId ? { ...c, title: cleanTitle, updatedAtMs: Date.now() } : c
      );
      writeJsonStorage(CONVERSATIONS_KEY, next);
      return next;
    });
  }, []);

  const deleteConversationDoc = useCallback(async (conversationId: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== conversationId);
      writeJsonStorage(CONVERSATIONS_KEY, next);
      return next;
    });
    try {
      localStorage.removeItem(`${MESSAGES_PREFIX}${conversationId}`);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearAllConversationsDoc = useCallback(async () => {
    try {
      const existingConvs = readJsonStorage<Conversation[]>(CONVERSATIONS_KEY, []);
      for (const conv of existingConvs) {
        localStorage.removeItem(`${MESSAGES_PREFIX}${conv.id}`);
      }
      // Also sweep any orphaned message keys stored in localStorage
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(MESSAGES_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
      localStorage.removeItem(CONVERSATIONS_KEY);
    } catch {
      // Ignore storage errors
    }
    setConversations([]);
  }, []);

  const saveMessageDoc = useCallback(
    async (msg: Omit<ChatMessage, 'createdAtMs' | 'updatedAtMs'>, previewTitle?: string) => {
      const now = Date.now();
      const storedMsg: ChatMessage = {
        ...msg,
        ownerId: GUEST_USER.uid,
        // Avoid bloating localStorage with duplicate raw base64; keep compact imagePreviewUrl/audioDataUrl
        attachmentBase64: undefined,
        isTranscribingVoice: undefined,
        imagePreviewUrl:
          msg.imagePreviewUrl && msg.imagePreviewUrl.length < 350000 ? msg.imagePreviewUrl : undefined,
        audioDataUrl:
          msg.audioDataUrl && msg.audioDataUrl.length < 550000 ? msg.audioDataUrl : undefined,
        createdAtMs: now,
        updatedAtMs: now,
      };
      const existing = readJsonStorage<ChatMessage[]>(`${MESSAGES_PREFIX}${msg.conversationId}`, []);
      const idx = existing.findIndex((m) => m.id === storedMsg.id);
      const nextMsgs =
        idx >= 0
          ? existing.map((m, i) => (i === idx ? storedMsg : m))
          : [...existing, storedMsg].slice(-120);
      writeJsonStorage(`${MESSAGES_PREFIX}${msg.conversationId}`, nextMsgs);

      setConversations((prev) => {
        const exists = prev.some((c) => c.id === msg.conversationId);
        const baseList = exists
          ? prev
          : [
              {
                id: msg.conversationId,
                ownerId: GUEST_USER.uid,
                title: (previewTitle || msg.content || 'New Conversation').trim().slice(0, 80),
                language: 'auto' as AppLanguage,
                toolId: 'chat',
                lastMessagePreview: '',
                messageCount: 0,
                createdAtMs: now,
                updatedAtMs: now,
              },
              ...prev,
            ];
        const next = baseList.map((c) =>
          c.id === msg.conversationId
            ? {
                ...c,
                ...(previewTitle ? { title: previewTitle.trim().slice(0, 160) } : {}),
                lastMessagePreview: msg.content.replace(/\s+/g, ' ').trim().slice(0, 280),
                messageCount: nextMsgs.length,
                updatedAtMs: now,
              }
            : c
        );
        next.sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0));
        writeJsonStorage(CONVERSATIONS_KEY, next);
        return next;
      });
    },
    []
  );

  const updateMessageDoc = useCallback(async (conversationId: string, messageId: string, content: string) => {
    const existing = readJsonStorage<ChatMessage[]>(`${MESSAGES_PREFIX}${conversationId}`, []);
    const next = existing.map((m) =>
      m.id === messageId ? { ...m, content: content.slice(0, 32000), updatedAtMs: Date.now() } : m
    );
    writeJsonStorage(`${MESSAGES_PREFIX}${conversationId}`, next);
  }, []);

  const deleteMessageDoc = useCallback(async (conversationId: string, messageId: string) => {
    const existing = readJsonStorage<ChatMessage[]>(`${MESSAGES_PREFIX}${conversationId}`, []);
    const next = existing.filter((m) => m.id !== messageId);
    writeJsonStorage(`${MESSAGES_PREFIX}${conversationId}`, next);
  }, []);

  const loadConversationMessages = useCallback(async (conversationId: string): Promise<ChatMessage[]> => {
    return readJsonStorage<ChatMessage[]>(`${MESSAGES_PREFIX}${conversationId}`, []);
  }, []);

  const saveStudioItemDoc = useCallback(async (item: Omit<SavedStudioItem, 'createdAtMs'>) => {
    const record: SavedStudioItem = {
      ...item,
      ownerId: GUEST_USER.uid,
      createdAtMs: Date.now(),
    };
    setStudioItems((prev) => {
      const next = [record, ...prev.filter((s) => s.id !== record.id)].slice(0, 30);
      writeJsonStorage(STUDIO_ITEMS_KEY, next);
      return next;
    });
  }, []);

  const deleteStudioItemDoc = useCallback(async (itemId: string) => {
    setStudioItems((prev) => {
      const next = prev.filter((s) => s.id !== itemId);
      writeJsonStorage(STUDIO_ITEMS_KEY, next);
      return next;
    });
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user: GUEST_USER,
        authReady: true,
        isVerified: true,
        profile,
        conversations,
        studioItems,
        firestoreOnline: true,
        updateUserPreferences,
        createConversationDoc,
        renameConversationDoc,
        deleteConversationDoc,
        clearAllConversationsDoc,
        saveMessageDoc,
        updateMessageDoc,
        deleteMessageDoc,
        loadConversationMessages,
        saveStudioItemDoc,
        deleteStudioItemDoc,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}

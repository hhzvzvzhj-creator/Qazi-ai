export type ThemeMode = 'dark' | 'light';
export type AppLanguage = 'auto' | 'en' | 'ur' | 'ar';
export type NavSection = 'chat' | 'voice' | 'image' | 'video' | 'tools' | 'settings';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  theme: ThemeMode;
  language: AppLanguage;
  voiceName: string;
  saveHistory: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  language: AppLanguage;
  toolId: string;
  lastMessagePreview: string;
  messageCount: number;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  base64Data?: string;
  textContent?: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentName?: string;
  attachmentType?: string;
  imagePreviewUrl?: string;
  attachmentBase64?: string;
  audioDataUrl?: string;
  audioDurationSec?: number;
  audioWaveform?: number[];
  voiceTranscript?: string;
  isTranscribingVoice?: boolean;
  toolId?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SavedStudioItem {
  id: string;
  ownerId: string;
  kind: 'image' | 'video' | 'tool';
  title: string;
  prompt: string;
  style?: string;
  outputPreview?: string;
  createdAtMs?: number;
}

export interface VoiceOption {
  id: string;
  displayName: string;
  description: string;
  languageCode: string;
}

export interface AiToolDefinition {
  id: string;
  name: string;
  shortDesc: string;
  category: 'Language' | 'Writing' | 'Education' | 'Productivity' | 'Engineering';
  placeholder: string;
  samplePrompt: string;
  supportsAttachment?: boolean;
  isCustom?: boolean;
  options?: {
    label: string;
    choices: string[];
  };
}

export interface CustomToolConfig extends AiToolDefinition {
  systemPrompt?: string;
  createdAt: number;
}

export interface AdminToolsState {
  customTools: CustomToolConfig[];
  deletedToolIds: string[];
}

export interface AppConfig {
  appName: string;
  logoUrl: string;
  primaryColor: string;
  darkBgColor: string;
  surfaceBgColor: string;
  chatPlaceholder: string;
  homeTitle: string;
  homeSubtitle: string;
  customTools: CustomToolConfig[];
  deletedToolIds: string[];
  updatedAt: number;
}

export interface AdminItem {
  id: string;
  title: string;
  createdAt: number;
}

export interface UserMemoryEntry {
  id: string;
  fact: string;
  category: 'identity' | 'preference' | 'note';
  createdAt: number;
}


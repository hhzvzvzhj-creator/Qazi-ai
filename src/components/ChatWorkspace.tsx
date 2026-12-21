import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Send,
  Paperclip,
  ImagePlus,
  Mic,
  MicOff,
  Globe,
  Copy,
  Check,
  Share2,
  Volume2,
  VolumeX,
  RotateCcw,
  Pencil,
  Download,
  X,
  FileText,
  Square,
  AlertCircle,
  Loader2,
  Wrench,
  Trash2,
  Camera,
  Images,
  MessageSquarePlus,
  History,
  Radio,
} from 'lucide-react';
import type { AppLanguage, ChatAttachment, ChatMessage, CustomToolConfig } from '../types';
import { useFirebase, makeSafeId } from '../contexts/FirebaseContext';
import { useAppConfig } from '../contexts/AppConfigContext';
import { DEFAULT_APP_CONFIG } from '../lib/appConfig';
import { apiUrl, wsUrl } from '../lib/apiBase';
import { addMemory, captureExplicitMemories, getMemoryPromptStrings } from '../lib/memoryStore';
import { MarkdownRenderer } from './MarkdownRenderer';
import { QaziLogo } from './QaziLogo';
import { VoiceMessageBubble, formatVoiceTime } from './VoiceMessageBubble';
import { StreamingTTSPlayer, extractReadySpeechChunk } from '../lib/streamingTTS';
import { NativeSpeechController, extractNativeSpeechDelta } from '../lib/speechVoice';
import { SpeechMicSession, type MicSpeechLang } from '../lib/speechRecognition';
import { formatMediaPermissionError, requestCameraPermission } from '../lib/mediaPermissions';

interface ChatWorkspaceProps {
  conversationId: string;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  language: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  voiceName: string;
  voiceReplyOn: boolean;
  onToggleVoiceReply: () => void;
  liveVoiceOn: boolean;
  onSetLiveVoiceOn: (on: boolean) => void;
  onEnsureConversation: (firstPrompt: string) => Promise<string>;
  onNewChat: () => void;
  onOpenHistory?: () => void;
  customTools: CustomToolConfig[];
  onOpenCustomTool: (toolId: string) => void;
}

type LiveVoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'muted' | 'reconnecting';

const STARTER_PROMPTS = [
  {
    title: 'Urdu + English Chat',
    lang: 'اردو & English',
    prompt: 'Explain Artificial Intelligence simply in mixed Urdu and English.',
  },
  {
    title: 'Coding Assistant',
    lang: 'HTML / Python / Java',
    prompt: 'Write a clean responsive HTML & JavaScript to-do app and explain how it works.',
  },
  {
    title: 'World News & Cricket',
    lang: 'Live Updates',
    prompt: 'What are the latest Pakistan cricket and world technology news headlines today?',
  },
  {
    title: 'Study & Math Solver',
    lang: 'All Subjects',
    prompt: 'Solve x^2 - 7x + 12 = 0 step by step and explain factoring clearly.',
  },
];

async function prepareImageAttachment(file: File): Promise<ChatAttachment> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = rawDataUrl;
    });

    const maxDim = 1600;
    const needsResize = img.width > maxDim || img.height > maxDim || file.size > 1.5 * 1024 * 1024;
    if (!needsResize) {
      return {
        name: file.name || `photo-${Date.now()}.png`,
        mimeType: file.type || 'image/png',
        base64Data: rawDataUrl.split(',')[1] || '',
        previewUrl: rawDataUrl,
      };
    }

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, width, height);
      const outputMime = file.type === 'image/png' && file.size < 2.5 * 1024 * 1024 ? 'image/png' : 'image/jpeg';
      const compressedUrl = canvas.toDataURL(outputMime, 0.86);
      return {
        name: file.name || `photo-${Date.now()}.jpg`,
        mimeType: outputMime,
        base64Data: compressedUrl.split(',')[1] || '',
        previewUrl: compressedUrl,
      };
    }
  } catch {
    // Fallback to original image data URL if canvas resize is unsupported
  }

  return {
    name: file.name || `photo-${Date.now()}.png`,
    mimeType: file.type || 'image/png',
    base64Data: rawDataUrl.split(',')[1] || '',
    previewUrl: rawDataUrl,
  };
}

function downsampleFloat32To16kPcmBase64(input: Float32Array, inputSampleRate: number): string {
  let pcm16: Int16Array;
  if (Math.abs(inputSampleRate - 16000) < 100) {
    pcm16 = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  } else {
    const ratio = inputSampleRate / 16000;
    const outputLength = Math.max(1, Math.round(input.length / ratio));
    pcm16 = new Int16Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const srcIdx = i * ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(idx0 + 1, input.length - 1);
      const frac = srcIdx - idx0;
      const sample = input[idx0] + (input[idx1] - input[idx0]) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  conversationId,
  messages,
  setMessages,
  language,
  onChangeLanguage,
  voiceName,
  voiceReplyOn,
  onToggleVoiceReply,
  liveVoiceOn,
  onSetLiveVoiceOn,
  onEnsureConversation,
  onNewChat,
  onOpenHistory,
  customTools,
  onOpenCustomTool,
}) => {
  const {
    user,
    isVerified,
    profile,
    saveMessageDoc,
    updateMessageDoc,
    deleteMessageDoc,
  } = useFirebase();
  const { appConfig } = useAppConfig();

  const [input, setInput] = useState<string>(() => localStorage.getItem('qazi_draft_input_v1') || '');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [blockedSpeech, setBlockedSpeech] = useState<{ msgId: string; text: string } | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  // Mode 2: Mic-to-Text recording & Web Speech Recognition state (when Live Voice is OFF)
  const [micLang, setMicLang] = useState<MicSpeechLang>(() => {
    try {
      const saved = localStorage.getItem('kazi_mic_lang_v1');
      if (saved === 'ur-PK' || saved === 'en-US') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'ur-PK';
  });
  const [listeningSpeech, setListeningSpeech] = useState(false);
  const [youSaidText, setYouSaidText] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveWaveform, setLiveWaveform] = useState<number[]>(() => Array(22).fill(0.22));
  const [transcribing, setTranscribing] = useState(false);

  // Mode 1: Hands-Free Live Voice state (when Live Voice is ON)
  const [liveVoiceStatus, setLiveVoiceStatus] = useState<LiveVoiceStatus>('idle');
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveAudioLevel, setLiveAudioLevel] = useState(0.15);

  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const photoMenuRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Classic voice-note & Web Speech recognition refs (Mode 2)
  const speechSessionRef = useRef<SpeechMicSession | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const clockTimerRef = useRef<number | null>(null);
  const recordedPeaksRef = useRef<number[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const recordingCancelledRef = useRef<boolean>(false);

  // Live TTS, Native SpeechSynthesis & Subtitle refs
  const streamingTtsRef = useRef<StreamingTTSPlayer>(new StreamingTTSPlayer());
  const nativeSpeechRef = useRef<NativeSpeechController>(new NativeSpeechController());
  const voiceReplyOnRef = useRef(voiceReplyOn);
  const subtitleTimersRef = useRef<Set<number>>(new Set());
  const subtitleCursorMsRef = useRef<number>(0);
  const subtitleSeqRef = useRef<number>(0);
  const fullAssistantTextRef = useRef<{ id: string; text: string } | null>(null);

  // Continuous Live Voice WS & Audio refs (Mode 1)
  const liveVoiceOnRef = useRef(liveVoiceOn);
  const liveMutedRef = useRef(liveMuted);
  const liveSessionNonceRef = useRef(0);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveWsReadyRef = useRef(false);
  const liveMicStreamRef = useRef<MediaStream | null>(null);
  const liveAudioCtxRef = useRef<AudioContext | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveReconnectTimerRef = useRef<number | null>(null);
  const liveReconnectAttemptsRef = useRef(0);

  // Per-turn live conversation refs
  const liveUserMsgIdRef = useRef<string | null>(null);
  const liveAssistantMsgIdRef = useRef<string | null>(null);
  const liveInTextRef = useRef('');
  const liveOutTextRef = useRef('');
  const liveToolLinkRef = useRef('');
  const liveTurnHasAudioRef = useRef(false);
  const liveToolPendingRef = useRef(false);
  const liveTtsSessionIdRef = useRef<number | null>(null);
  const liveTurnConvIdRef = useRef<string | null>(null);

  // Latest prop snapshots for async WebSocket callbacks
  const messagesRef = useRef(messages);
  const conversationIdRef = useRef(conversationId);
  const languageRef = useRef(language);
  const voiceNameRef = useRef(voiceName);
  const userRef = useRef(user);
  const isVerifiedRef = useRef(isVerified);
  const saveHistoryRef = useRef(profile?.saveHistory ?? true);
  const onEnsureConversationRef = useRef(onEnsureConversation);
  const saveMessageDocRef = useRef(saveMessageDoc);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    voiceNameRef.current = voiceName;
  }, [voiceName]);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    isVerifiedRef.current = isVerified;
  }, [isVerified]);
  useEffect(() => {
    saveHistoryRef.current = profile?.saveHistory ?? true;
  }, [profile?.saveHistory]);
  useEffect(() => {
    onEnsureConversationRef.current = onEnsureConversation;
  }, [onEnsureConversation]);
  useEffect(() => {
    saveMessageDocRef.current = saveMessageDoc;
  }, [saveMessageDoc]);
  useEffect(() => {
    liveVoiceOnRef.current = liveVoiceOn;
    if (liveVoiceOn) {
      nativeSpeechRef.current.stop();
      setBlockedSpeech(null);
      if (speechSessionRef.current) {
        speechSessionRef.current.cancel();
        speechSessionRef.current = null;
        setListeningSpeech(false);
      }
    }
  }, [liveVoiceOn]);
  useEffect(() => {
    if (language === 'en') {
      setMicLang('en-US');
      speechSessionRef.current?.setLanguage('en-US');
      try {
        localStorage.setItem('kazi_mic_lang_v1', 'en-US');
      } catch {
        // Ignore storage errors
      }
    } else if (language === 'ur') {
      setMicLang('ur-PK');
      speechSessionRef.current?.setLanguage('ur-PK');
      try {
        localStorage.setItem('kazi_mic_lang_v1', 'ur-PK');
      } catch {
        // Ignore storage errors
      }
    }
  }, [language]);
  useEffect(() => {
    voiceReplyOnRef.current = voiceReplyOn;
    if (!voiceReplyOn) {
      nativeSpeechRef.current.stop();
      setBlockedSpeech(null);
      if (!liveVoiceOnRef.current) {
        setSpeakingId(null);
      }
    }
  }, [voiceReplyOn]);
  useEffect(() => {
    return nativeSpeechRef.current.installGlobalUnlock();
  }, []);
  useEffect(() => {
    liveMutedRef.current = liveMuted;
    if (liveVoiceOnRef.current) {
      setLiveVoiceStatus((prev) => {
        if (prev === 'speaking' || prev === 'connecting' || prev === 'reconnecting') return prev;
        return liveMuted ? 'muted' : 'listening';
      });
    }
  }, [liveMuted]);

  useEffect(() => {
    try {
      if (input) {
        localStorage.setItem('qazi_draft_input_v1', input);
      } else {
        localStorage.removeItem('qazi_draft_input_v1');
      }
    } catch {
      // Ignore storage errors
    }
  }, [input]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming, liveVoiceStatus]);

  useEffect(() => {
    setAttachments([]);
    setErrorMsg(null);
    setPhotoMenuOpen(false);
    setEditingMsgId(null);
    setYouSaidText('');
    if (speechSessionRef.current) {
      speechSessionRef.current.cancel();
      speechSessionRef.current = null;
      setListeningSpeech(false);
    }
    // Reset current live turn refs cleanly when user switches or starts New Chat
    liveUserMsgIdRef.current = null;
    liveAssistantMsgIdRef.current = null;
    liveInTextRef.current = '';
    liveOutTextRef.current = '';
    liveToolLinkRef.current = '';
    liveTurnHasAudioRef.current = false;
    liveToolPendingRef.current = false;
    liveTurnConvIdRef.current = null;
  }, [conversationId]);

  useEffect(() => {
    if (!photoMenuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (photoMenuRef.current && !photoMenuRef.current.contains(ev.target as Node)) {
        setPhotoMenuOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPhotoMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [photoMenuOpen]);

  // Keep Web Audio unlocked for Android APK WebView when returning from background or touching screen
  useEffect(() => {
    const resumeAudio = () => {
      if (liveVoiceOnRef.current) {
        streamingTtsRef.current.unlock();
        if (liveAudioCtxRef.current && liveAudioCtxRef.current.state === 'suspended') {
          liveAudioCtxRef.current.resume().catch(() => {});
        }
      }
    };
    const handleVis = () => {
      if (!document.hidden) resumeAudio();
    };
    document.addEventListener('visibilitychange', handleVis);
    window.addEventListener('touchstart', resumeAudio, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', handleVis);
      window.removeEventListener('touchstart', resumeAudio);
    };
  }, []);

  const clearSubtitleTimers = useCallback(() => {
    subtitleSeqRef.current += 1;
    for (const timerId of subtitleTimersRef.current) {
      window.clearTimeout(timerId);
    }
    subtitleTimersRef.current.clear();
    subtitleCursorMsRef.current = 0;
  }, []);

  const scheduleWordReveal = useCallback(
    (
      assistantMsgId: string,
      chunkText: string,
      startDelayMs: number,
      spanMs: number,
      seqId: number
    ) => {
      if (!chunkText || seqId !== subtitleSeqRef.current) return;
      const tokens = chunkText.match(/\S+\s*|\s+/g) ?? [chunkText];
      const nowPerf = performance.now();
      const desiredStart = nowPerf + Math.max(0, startDelayMs);
      let cursor = Math.max(desiredStart, subtitleCursorMsRef.current);
      const wordTokens = tokens.filter((t) => t.trim().length > 0).length;
      const stepMs = Math.min(240, Math.max(55, spanMs / Math.max(1, wordTokens)));

      for (const token of tokens) {
        const delay = Math.max(0, Math.round(cursor - nowPerf));
        if (delay <= 8) {
          if (seqId !== subtitleSeqRef.current) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: `${m.content}${token}` } : m))
          );
        } else {
          const timerId = window.setTimeout(() => {
            subtitleTimersRef.current.delete(timerId);
            if (seqId !== subtitleSeqRef.current) return;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: `${m.content}${token}` } : m))
            );
          }, delay);
          subtitleTimersRef.current.add(timerId);
        }

        if (token.trim().length > 0) {
          cursor += stepMs;
        }
      }

      subtitleCursorMsRef.current = cursor;
    },
    [setMessages]
  );

  const cleanupAudioCapture = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (clockTimerRef.current !== null) {
      window.clearInterval(clockTimerRef.current);
      clockTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
  }, []);

  const stopHandsFreeLiveSession = useCallback(() => {
    liveSessionNonceRef.current += 1;
    liveWsReadyRef.current = false;
    if (liveReconnectTimerRef.current !== null) {
      window.clearTimeout(liveReconnectTimerRef.current);
      liveReconnectTimerRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.onopen = null;
        liveWsRef.current.onmessage = null;
        liveWsRef.current.onerror = null;
        liveWsRef.current.onclose = null;
        liveWsRef.current.close();
      } catch {
        // Ignore close errors
      }
      liveWsRef.current = null;
    }
    if (liveProcessorRef.current) {
      try {
        liveProcessorRef.current.onaudioprocess = null;
        liveProcessorRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      liveProcessorRef.current = null;
    }
    if (liveMicStreamRef.current) {
      liveMicStreamRef.current.getTracks().forEach((t) => t.stop());
      liveMicStreamRef.current = null;
    }
    if (liveAudioCtxRef.current) {
      liveAudioCtxRef.current.close().catch(() => {});
      liveAudioCtxRef.current = null;
    }

    // Finalize any partial spoken text before stopping
    const pendingAsstId = liveAssistantMsgIdRef.current;
    const pendingOutText = `${liveOutTextRef.current}${liveToolLinkRef.current}`.trim();
    clearSubtitleTimers();
    streamingTtsRef.current.stop();
    setSpeakingId(null);

    if (pendingAsstId) {
      if (pendingOutText) {
        setMessages((prev) =>
          prev.map((m) => (m.id === pendingAsstId ? { ...m, content: pendingOutText } : m))
        );
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== pendingAsstId));
      }
    }

    liveUserMsgIdRef.current = null;
    liveAssistantMsgIdRef.current = null;
    liveInTextRef.current = '';
    liveOutTextRef.current = '';
    liveToolLinkRef.current = '';
    liveTurnHasAudioRef.current = false;
    liveToolPendingRef.current = false;
    liveTtsSessionIdRef.current = null;
    liveTurnConvIdRef.current = null;
    setLiveVoiceStatus('idle');
    setLiveAudioLevel(0.15);
  }, [clearSubtitleTimers, setMessages]);

  const startHandsFreeLiveSession = useCallback(async () => {
    stopHandsFreeLiveSession();
    const myNonce = liveSessionNonceRef.current;
    setErrorMsg(null);
    setLiveMuted(false);
    liveMutedRef.current = false;
    setLiveVoiceStatus('connecting');
    streamingTtsRef.current.unlock();

    // Cancel any active classic recording
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      recordingCancelledRef.current = true;
      setRecording(false);
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    cleanupAudioCapture();

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(formatMediaPermissionError(null, 'microphone'));
      onSetLiveVoiceOn(false);
      return;
    }

    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      setErrorMsg(formatMediaPermissionError(err, 'microphone'));
      setLiveVoiceStatus('idle');
      onSetLiveVoiceOn(false);
      return;
    }

    if (myNonce !== liveSessionNonceRef.current || !liveVoiceOnRef.current) {
      micStream.getTracks().forEach((t) => t.stop());
      return;
    }

    liveMicStreamRef.current = micStream;

    // Setup Web Audio capture for continuous 16kHz PCM streaming
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('AudioContext unsupported');
      }
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      liveAudioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(micStream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;

      source.connect(processor);
      processor.connect(zeroGain);
      zeroGain.connect(ctx.destination);
      liveProcessorRef.current = processor;

      let levelTick = 0;
      processor.onaudioprocess = (ev) => {
        if (myNonce !== liveSessionNonceRef.current || !liveVoiceOnRef.current) return;
        const inputData = ev.inputBuffer.getChannelData(0);

        // Visual mic meter (~8fps updates)
        levelTick += 1;
        if (levelTick % 2 === 0) {
          let sumSq = 0;
          for (let i = 0; i < inputData.length; i += 8) {
            sumSq += inputData[i] * inputData[i];
          }
          const rms = Math.sqrt(sumSq / Math.max(1, inputData.length / 8));
          const lvl = liveMutedRef.current ? 0.12 : Math.max(0.15, Math.min(1, rms * 5.2 + 0.15));
          setLiveAudioLevel(lvl);
        }

        if (liveMutedRef.current) return;
        const ws = liveWsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN || !liveWsReadyRef.current) return;

        const pcmB64 = downsampleFloat32To16kPcmBase64(inputData, ctx.sampleRate);
        ws.send(JSON.stringify({ audio: pcmB64 }));
      };
    } catch {
      stopHandsFreeLiveSession();
      setErrorMsg('Could not start microphone audio pipeline on this device.');
      onSetLiveVoiceOn(false);
      return;
    }

    const ensureLiveUserBubble = () => {
      if (liveUserMsgIdRef.current) return liveUserMsgIdRef.current;
      const newId = makeSafeId('msg');
      const convId = liveTurnConvIdRef.current || conversationIdRef.current;
      liveTurnConvIdRef.current = convId;
      liveUserMsgIdRef.current = newId;
      const userMsg: ChatMessage = {
        id: newId,
        ownerId: userRef.current?.uid || 'guest',
        conversationId: convId,
        role: 'user',
        content: '',
        toolId: 'chat',
        createdAtMs: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      return newId;
    };

    const ensureLiveAssistantBubble = () => {
      if (liveAssistantMsgIdRef.current) return liveAssistantMsgIdRef.current;
      const newId = makeSafeId('msg');
      const convId = liveTurnConvIdRef.current || conversationIdRef.current;
      liveTurnConvIdRef.current = convId;
      liveAssistantMsgIdRef.current = newId;
      clearSubtitleTimers();
      fullAssistantTextRef.current = { id: newId, text: '' };

      const ttsSid = streamingTtsRef.current.startSession(() => {
        setSpeakingId((cur) => (cur === newId ? null : cur));
        const snap = fullAssistantTextRef.current;
        if (snap && snap.id === newId && snap.text) {
          clearSubtitleTimers();
          setMessages((prev) =>
            prev.map((m) => (m.id === newId ? { ...m, content: snap.text } : m))
          );
        }
        if (liveVoiceOnRef.current) {
          setLiveVoiceStatus((cur) => {
            if (cur === 'connecting' || cur === 'reconnecting') return cur;
            return liveMutedRef.current ? 'muted' : 'listening';
          });
        }
      });
      liveTtsSessionIdRef.current = ttsSid;
      setSpeakingId(newId);

      const asstMsg: ChatMessage = {
        id: newId,
        ownerId: userRef.current?.uid || 'guest',
        conversationId: convId,
        role: 'assistant',
        content: '',
        toolId: 'chat',
        createdAtMs: Date.now(),
      };
      setMessages((prev) => [...prev, asstMsg]);
      return newId;
    };

    const finalizeLiveTurn = async (interruptedTurn: boolean) => {
      const userId = liveUserMsgIdRef.current;
      const assistantId = liveAssistantMsgIdRef.current;
      const inText = liveInTextRef.current.trim();
      const outText = `${liveOutTextRef.current}${liveToolLinkRef.current}`.trim();
      const linkSuffix = liveToolLinkRef.current;
      const ttsSid = liveTtsSessionIdRef.current;

      liveUserMsgIdRef.current = null;
      liveAssistantMsgIdRef.current = null;
      liveInTextRef.current = '';
      liveOutTextRef.current = '';
      liveToolLinkRef.current = '';
      liveTurnHasAudioRef.current = false;
      liveToolPendingRef.current = false;
      liveTtsSessionIdRef.current = null;
      liveTurnConvIdRef.current = null;

      if (interruptedTurn) {
        clearSubtitleTimers();
        streamingTtsRef.current.stop();
        setSpeakingId(null);
        if (assistantId) {
          if (outText) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: outText } : m))
            );
          } else {
            setMessages((prev) => prev.filter((m) => m.id !== assistantId));
          }
        }
        if (liveVoiceOnRef.current) {
          setLiveVoiceStatus(liveMutedRef.current ? 'muted' : 'listening');
        }
      } else {
        if (assistantId && linkSuffix) {
          scheduleWordReveal(assistantId, linkSuffix, 80, 120, subtitleSeqRef.current);
        }
        if (ttsSid !== null) {
          streamingTtsRef.current.markStreamComplete(ttsSid);
        } else if (liveVoiceOnRef.current) {
          setLiveVoiceStatus(liveMutedRef.current ? 'muted' : 'listening');
        }
      }

      if (inText) {
        captureExplicitMemories(inText);
      }

      const priorCount = messagesRef.current.length;
      const ensuredConvId = await onEnsureConversationRef
        .current(inText || outText || 'Voice Chat')
        .catch(() => conversationIdRef.current);

      if (userRef.current && isVerifiedRef.current && saveHistoryRef.current) {
        if (userId && inText) {
          await saveMessageDocRef
            .current(
              {
                id: userId,
                ownerId: userRef.current.uid,
                conversationId: ensuredConvId,
                role: 'user',
                content: inText,
                toolId: 'chat',
              },
              priorCount <= 2 ? inText.slice(0, 80) : undefined
            )
            .catch(() => {});
        }
        if (assistantId && outText) {
          await saveMessageDocRef
            .current({
              id: assistantId,
              ownerId: userRef.current.uid,
              conversationId: ensuredConvId,
              role: 'assistant',
              content: outText,
              toolId: 'chat',
            })
            .catch(() => {});
        }
      }
    };

    const connectLiveWs = () => {
      if (myNonce !== liveSessionNonceRef.current || !liveVoiceOnRef.current) return;

      const qs = new URLSearchParams({
        voice: voiceNameRef.current || 'achird',
        lang: languageRef.current || 'auto',
        mode: 'assistant',
        greet: '0',
      });

      const ws = new WebSocket(wsUrl(`/ws/live?${qs.toString()}`));
      liveWsRef.current = ws;
      liveWsReadyRef.current = false;

      ws.onmessage = (ev) => {
        if (myNonce !== liveSessionNonceRef.current || !liveVoiceOnRef.current) return;
        try {
          const msg = JSON.parse(String(ev.data));

          if (msg.ready) {
            liveReconnectAttemptsRef.current = 0;
            liveWsReadyRef.current = true;
            setLiveVoiceStatus(liveMutedRef.current ? 'muted' : 'listening');

            const memories = getMemoryPromptStrings();
            const hist = messagesRef.current
              .slice(-10)
              .filter((m) => m.content && m.content.trim() && m.content !== 'Voice message')
              .map((m) => ({ role: m.role, content: m.content }));

            if (memories.length > 0 || hist.length > 0) {
              ws.send(JSON.stringify({ memories, history: hist }));
            }
            return;
          }

          if (msg.inputTranscript) {
            const delta = String(msg.inputTranscript);
            const userMsgId = ensureLiveUserBubble();
            liveInTextRef.current += delta;
            const nextText = liveInTextRef.current;
            setMessages((prev) =>
              prev.map((m) => (m.id === userMsgId ? { ...m, content: nextText } : m))
            );
          }

          if (msg.toolPending) {
            liveToolPendingRef.current = true;
          }

          if (msg.audio) {
            liveToolPendingRef.current = false;
            liveTurnHasAudioRef.current = true;
            setLiveVoiceStatus('speaking');
            ensureLiveAssistantBubble();
            if (liveTtsSessionIdRef.current !== null) {
              streamingTtsRef.current.enqueueLivePcm(
                String(msg.audio),
                24000,
                liveTtsSessionIdRef.current
              );
            }
          }

          if (msg.outputTranscript) {
            liveToolPendingRef.current = false;
            setLiveVoiceStatus('speaking');
            const assistantMsgId = ensureLiveAssistantBubble();
            const delta = String(msg.outputTranscript);
            liveOutTextRef.current += delta;
            fullAssistantTextRef.current = {
              id: assistantMsgId,
              text: `${liveOutTextRef.current}${liveToolLinkRef.current}`,
            };
            const leadMs = Math.min(streamingTtsRef.current.getAudioLeadMs() * 0.45, 220);
            const wordCount = Math.max(1, delta.trim().split(/\s+/).length);
            scheduleWordReveal(assistantMsgId, delta, leadMs, wordCount * 220, subtitleSeqRef.current);
          }

          if (msg.toolLink?.playStoreUrl) {
            const linkName = String(msg.toolLink.appName || 'App');
            liveToolLinkRef.current += `\n\n[Download ${linkName}](${String(msg.toolLink.playStoreUrl)})`;
            if (liveAssistantMsgIdRef.current) {
              fullAssistantTextRef.current = {
                id: liveAssistantMsgIdRef.current,
                text: `${liveOutTextRef.current}${liveToolLinkRef.current}`,
              };
            }
          }

          if (msg.memorySaved?.fact) {
            addMemory(String(msg.memorySaved.fact), msg.memorySaved.category);
          }

          if (msg.interrupted) {
            void finalizeLiveTurn(true);
            return;
          }

          if (msg.turnComplete) {
            if (
              liveToolPendingRef.current &&
              !liveTurnHasAudioRef.current &&
              !liveOutTextRef.current.trim()
            ) {
              return;
            }
            liveToolPendingRef.current = false;
            void finalizeLiveTurn(false);
          }

          if (msg.error) {
            setErrorMsg(String(msg.error));
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        liveWsReadyRef.current = false;
      };

      ws.onclose = () => {
        liveWsReadyRef.current = false;
        if (myNonce !== liveSessionNonceRef.current || !liveVoiceOnRef.current) return;

        // Auto-reconnect smoothly so Live Voice never gets stuck on mobile/Wi-Fi switches
        if (liveReconnectAttemptsRef.current < 5) {
          liveReconnectAttemptsRef.current += 1;
          setLiveVoiceStatus('reconnecting');
          liveReconnectTimerRef.current = window.setTimeout(() => {
            if (myNonce === liveSessionNonceRef.current && liveVoiceOnRef.current) {
              connectLiveWs();
            }
          }, 900);
        } else {
          setErrorMsg('Live Voice connection dropped. Tap Voice ON to reconnect.');
          onSetLiveVoiceOn(false);
        }
      };
    };

    connectLiveWs();
  }, [cleanupAudioCapture, clearSubtitleTimers, onSetLiveVoiceOn, scheduleWordReveal, setMessages, stopHandsFreeLiveSession]);

  // Sync liveVoiceOn prop lifecycle
  useEffect(() => {
    if (liveVoiceOn) {
      void startHandsFreeLiveSession();
    } else {
      stopHandsFreeLiveSession();
    }
    return () => {
      stopHandsFreeLiveSession();
    };
    // Reconnect cleanly if voiceName or language changes while Live Voice is active
  }, [liveVoiceOn, voiceName, language, startHandsFreeLiveSession, stopHandsFreeLiveSession]);

  // Global component unmount cleanup
  useEffect(() => {
    const tts = streamingTtsRef.current;
    const nativeSpeech = nativeSpeechRef.current;
    return () => {
      recordingCancelledRef.current = true;
      if (speechSessionRef.current) {
        speechSessionRef.current.cancel();
        speechSessionRef.current = null;
      }
      clearSubtitleTimers();
      tts.stop();
      nativeSpeech.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
      cleanupAudioCapture();
    };
  }, [cleanupAudioCapture, clearSubtitleTimers]);

  const handleToggleLiveVoice = () => {
    const next = !liveVoiceOn;
    if (next) {
      nativeSpeechRef.current.stop();
      setBlockedSpeech(null);
      streamingTtsRef.current.unlock();
    }
    onSetLiveVoiceOn(next);
  };

  const processSelectedFiles = async (fileList: File[]) => {
    const files = fileList.slice(0, 4);
    const loaded: ChatAttachment[] = [];

    for (const file of files) {
      if (file.type.startsWith('image/')) {
        if (file.size > 20 * 1024 * 1024) {
          setErrorMsg(`"${file.name}" exceeds the 20 MB image limit.`);
          continue;
        }
        const imgAtt = await prepareImageAttachment(file);
        loaded.push(imgAtt);
        continue;
      }

      if (file.size > 8 * 1024 * 1024) {
        setErrorMsg(`"${file.name}" exceeds the 8 MB upload limit.`);
        continue;
      }

      if (file.type === 'application/pdf' || file.type.startsWith('audio/')) {
        const base64Data = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            resolve(res.split(',')[1] || '');
          };
          reader.readAsDataURL(file);
        });
        loaded.push({
          name: file.name,
          mimeType: file.type,
          base64Data,
        });
      } else {
        const textContent = await file.text();
        loaded.push({
          name: file.name,
          mimeType: file.type || 'text/plain',
          textContent: textContent.slice(0, 40000),
        });
      }
    }

    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded].slice(0, 4));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await processSelectedFiles(Array.from(e.target.files ?? []));
    e.target.value = '';
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      await processSelectedFiles(imageFiles);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0) {
      await processSelectedFiles(files);
    }
  };

  const downsampleWaveform = (peaks: number[], targetCount = 24): number[] => {
    if (!peaks.length) {
      return [
        0.28, 0.45, 0.72, 0.54, 0.88, 0.65, 0.42, 0.78, 0.92, 0.6, 0.38, 0.68,
        0.84, 0.52, 0.35, 0.74, 0.86, 0.58, 0.44, 0.7, 0.5, 0.32, 0.48, 0.3,
      ];
    }
    const result: number[] = [];
    for (let i = 0; i < targetCount; i++) {
      const start = Math.floor((i * peaks.length) / targetCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / targetCount));
      let sum = 0;
      for (let j = start; j < end && j < peaks.length; j++) {
        sum += peaks[j];
      }
      const avg = sum / Math.max(1, end - start);
      result.push(Number(Math.max(0.2, Math.min(1, avg)).toFixed(2)));
    }
    return result;
  };

  const handleSelectMicLang = (nextLang: MicSpeechLang) => {
    setMicLang(nextLang);
    try {
      localStorage.setItem('kazi_mic_lang_v1', nextLang);
    } catch {
      // Ignore storage errors
    }
    speechSessionRef.current?.setLanguage(nextLang);
  };

  // Fallback audio transcription when Web Speech API is unavailable or blocked:
  // places recognized Urdu / Roman Urdu / English text into the input box FIRST ("You said: ...") before sending.
  const transcribeMicAudioToInput = async (base64Audio: string, mimeType: string) => {
    setTranscribing(true);
    try {
      const res = await fetch(apiUrl('/api/audio/transcribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType,
          language: micLang,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Voice transcription failed.');

      const transcribedText = typeof data.text === 'string' ? data.text.trim() : '';
      if (!transcribedText) {
        setErrorMsg('Could not detect speech in your recording. Please try speaking clearly.');
        return;
      }

      setYouSaidText(transcribedText);
      setInput(transcribedText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to convert voice to text.');
    } finally {
      setTranscribing(false);
    }
  };

  const startMediaRecorderFallback = async () => {
    if (recording || streaming || transcribing) return;
    setErrorMsg(null);
    recordingCancelledRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(formatMediaPermissionError(null, 'microphone'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime =
        preferredTypes.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordedPeaksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setLiveWaveform(Array(22).fill(0.2));

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioContextRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);

          meterTimerRef.current = window.setInterval(() => {
            analyser.getByteTimeDomainData(dataArr);
            let sumSq = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const norm = (dataArr[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / dataArr.length);
            const level = Math.max(0.18, Math.min(1, rms * 4.2 + 0.14));
            recordedPeaksRef.current.push(level);
            setLiveWaveform((prev) => [...prev.slice(1), level]);
          }, 70);
        }
      } catch {
        meterTimerRef.current = window.setInterval(() => {
          const level = 0.25 + Math.random() * 0.55;
          recordedPeaksRef.current.push(level);
          setLiveWaveform((prev) => [...prev.slice(1), level]);
        }, 90);
      }

      clockTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
      }, 250);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const wasCancelled = recordingCancelledRef.current;
        downsampleWaveform(recordedPeaksRef.current, 24);
        cleanupAudioCapture();

        if (wasCancelled) return;

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 250) {
          setErrorMsg('Voice recording was too short. Please try again.');
          return;
        }

        const audioDataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(blob);
        });
        const base64Audio = audioDataUrl.split(',')[1] || '';
        if (!base64Audio) return;

        await transcribeMicAudioToInput(base64Audio, mimeType);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(150);
      setRecording(true);
    } catch (err) {
      cleanupAudioCapture();
      setErrorMsg(formatMediaPermissionError(err, 'microphone'));
    }
  };

  const stopAndSendVoiceRecording = () => {
    if (!recording) return;
    nativeSpeechRef.current.unlockFromGesture();
    recordingCancelledRef.current = false;
    setRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelVoiceRecording = () => {
    if (!recording) return;
    recordingCancelledRef.current = true;
    setRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioCapture();
    }
  };

  const startSpeechListening = () => {
    if (listeningSpeech || recording || streaming || transcribing) return;
    nativeSpeechRef.current.unlockFromGesture();
    nativeSpeechRef.current.stop();
    setSpeakingId(null);
    setErrorMsg(null);
    setYouSaidText('');
    setListeningSpeech(true);

    const session = new SpeechMicSession(
      micLang,
      {
        onInterimText: (fullText) => {
          setYouSaidText(fullText);
          setInput(fullText);
        },
        onComplete: (finalText) => {
          speechSessionRef.current = null;
          setListeningSpeech(false);
          if (finalText) {
            // Put recognized text in input box FIRST + show "You said: ..." so user can check before sending
            setYouSaidText(finalText);
            setInput(finalText);
          } else {
            setErrorMsg('No clear speech detected. Tap Mic and speak clearly.');
          }
        },
        onPermissionError: (msg) => {
          speechSessionRef.current = null;
          setListeningSpeech(false);
          setErrorMsg(msg);
        },
        onFallbackNeeded: () => {
          speechSessionRef.current = null;
          setListeningSpeech(false);
          void startMediaRecorderFallback();
        },
      },
      1500
    );

    speechSessionRef.current = session;
    session.start();
  };

  const stopSpeechListening = () => {
    if (!listeningSpeech || !speechSessionRef.current) return;
    nativeSpeechRef.current.unlockFromGesture();
    speechSessionRef.current.stopAndFinalize();
  };

  const cancelSpeechListening = () => {
    if (speechSessionRef.current) {
      speechSessionRef.current.cancel();
      speechSessionRef.current = null;
    }
    setListeningSpeech(false);
    setYouSaidText('');
    setInput('');
  };

  const handleMicButtonClick = () => {
    if (liveVoiceOn) {
      setLiveMuted((prev) => !prev);
      return;
    }
    if (listeningSpeech) {
      stopSpeechListening();
      return;
    }
    if (recording) {
      stopAndSendVoiceRecording();
      return;
    }
    startSpeechListening();
  };

  const runCompletion = async (
    promptText: string,
    historyMsgs: ChatMessage[],
    attachedFiles: ChatAttachment[],
    convId: string,
    speakReply = false
  ) => {
    setStreaming(true);
    setErrorMsg(null);
    setBlockedSpeech(null);

    const assistantMsgId = makeSafeId('msg');
    const placeholderAssistant: ChatMessage = {
      id: assistantMsgId,
      ownerId: user?.uid || 'guest',
      conversationId: convId,
      role: 'assistant',
      content: '',
      createdAtMs: Date.now(),
    };

    setMessages((prev) => [...prev, placeholderAssistant]);

    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = '';
    let speechDeltaBuffer = '';
    let isFirstSpeechChunk = true;
    let ttsSessionId: number | null = null;
    let nativeSessionId: number | null = null;
    const useLivePcmMode = speakReply && liveVoiceOnRef.current;
    const useNativeSpeech = speakReply && !useLivePcmMode;
    clearSubtitleTimers();
    const revealSeq = subtitleSeqRef.current;

    if (useLivePcmMode) {
      ttsSessionId = streamingTtsRef.current.startSession(() => {
        setSpeakingId((cur) => (cur === assistantMsgId ? null : cur));
        if (accumulated) {
          clearSubtitleTimers();
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accumulated } : m))
          );
        }
      });
      setSpeakingId(assistantMsgId);
    } else if (useNativeSpeech) {
      nativeSpeechRef.current.unlockFromGesture();
      nativeSessionId = nativeSpeechRef.current.startSession(assistantMsgId, {
        onStart: () => {
          setBlockedSpeech((cur) => (cur?.msgId === assistantMsgId ? null : cur));
          setSpeakingId(assistantMsgId);
        },
        onEnd: () => {
          setSpeakingId((cur) => (cur === assistantMsgId ? null : cur));
        },
        onBlocked: (blockedId, fullText) => {
          setSpeakingId((cur) => (cur === blockedId ? null : cur));
          setBlockedSpeech({ msgId: blockedId || assistantMsgId, text: fullText || accumulated });
        },
      });
      setSpeakingId(assistantMsgId);
    }

    let includedHistoryImages = 0;
    const serializedHistory = historyMsgs
      .slice()
      .reverse()
      .map((m) => {
        const inlineImgBase64 =
          m.attachmentBase64 ||
          (m.imagePreviewUrl && m.imagePreviewUrl.includes(',')
            ? m.imagePreviewUrl.split(',')[1]
            : undefined);
        const inlineImgMime =
          m.attachmentType?.startsWith('image/')
            ? m.attachmentType
            : m.imagePreviewUrl?.startsWith('data:image/')
              ? m.imagePreviewUrl.slice(5, m.imagePreviewUrl.indexOf(';'))
              : undefined;
        const canIncludeImg =
          m.role === 'user' &&
          Boolean(inlineImgBase64) &&
          Boolean(inlineImgMime) &&
          includedHistoryImages < 2;
        if (canIncludeImg) includedHistoryImages++;
        return {
          role: m.role,
          content: m.content,
          ...(canIncludeImg
            ? { attachmentBase64: inlineImgBase64, attachmentType: inlineImgMime }
            : {}),
        };
      })
      .reverse();

    try {
      const response = await fetch(apiUrl('/api/chat/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: promptText,
          toolId: 'chat',
          language,
          useWebSearch,
          memories: getMemoryPromptStrings(),
          history: serializedHistory,
          attachments: attachedFiles.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            base64Data: a.base64Data,
            textContent: a.textContent,
          })),
        }),
      });

      if (!response.ok || !response.body) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to stream response.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const block of lines) {
          const line = block.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          const parsed = JSON.parse(payloadStr);
          if (parsed.error) {
            throw new Error(parsed.error);
          }
          if (parsed.memorySaved?.fact) {
            addMemory(String(parsed.memorySaved.fact), parsed.memorySaved.category);
          }
          if (parsed.reset) {
            accumulated = '';
            speechDeltaBuffer = '';
            isFirstSpeechChunk = true;
            clearSubtitleTimers();
            if (useLivePcmMode) {
              ttsSessionId = streamingTtsRef.current.startSession(() => {
                setSpeakingId((cur) => (cur === assistantMsgId ? null : cur));
                if (accumulated) {
                  clearSubtitleTimers();
                  setMessages((prev) =>
                    prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accumulated } : m))
                  );
                }
              });
              setSpeakingId(assistantMsgId);
            } else if (useNativeSpeech) {
              nativeSessionId = nativeSpeechRef.current.startSession(assistantMsgId, {
                onStart: () => {
                  setBlockedSpeech((cur) => (cur?.msgId === assistantMsgId ? null : cur));
                  setSpeakingId(assistantMsgId);
                },
                onEnd: () => {
                  setSpeakingId((cur) => (cur === assistantMsgId ? null : cur));
                },
                onBlocked: (blockedId, fullText) => {
                  setSpeakingId((cur) => (cur === blockedId ? null : cur));
                  setBlockedSpeech({ msgId: blockedId || assistantMsgId, text: fullText || accumulated });
                },
              });
              setSpeakingId(assistantMsgId);
            }
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: '' } : m))
            );
          }
          if (parsed.chunk) {
            accumulated += parsed.chunk;
            fullAssistantTextRef.current = { id: assistantMsgId, text: accumulated };

            if (useLivePcmMode && ttsSessionId !== null) {
              speechDeltaBuffer += parsed.chunk;
              while (true) {
                const ready = extractReadySpeechChunk(speechDeltaBuffer, isFirstSpeechChunk, false);
                if (!ready) break;
                streamingTtsRef.current.enqueue(
                  ready.chunk,
                  voiceName,
                  language,
                  ttsSessionId,
                  (rawChunk, delayMs, estDurMs) => {
                    scheduleWordReveal(assistantMsgId, rawChunk, delayMs, estDurMs, revealSeq);
                  }
                );
                speechDeltaBuffer = ready.rest;
                isFirstSpeechChunk = false;
              }
            } else {
              // Show streamed text immediately on screen AND speak sentence-by-sentence via speechSynthesis
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accumulated } : m))
              );
              if (useNativeSpeech && nativeSessionId !== null) {
                nativeSpeechRef.current.setFullTextSnapshot(assistantMsgId, accumulated);
                speechDeltaBuffer += parsed.chunk;
                while (true) {
                  const ready = extractNativeSpeechDelta(speechDeltaBuffer, isFirstSpeechChunk, false);
                  if (!ready) break;
                  nativeSpeechRef.current.enqueueText(
                    ready.chunk,
                    assistantMsgId,
                    language,
                    nativeSessionId,
                    accumulated
                  );
                  speechDeltaBuffer = ready.rest;
                  isFirstSpeechChunk = false;
                }
              }
            }
          }
        }
      }

      if (useLivePcmMode && ttsSessionId !== null) {
        const tail = extractReadySpeechChunk(speechDeltaBuffer, isFirstSpeechChunk, true);
        if (tail && tail.chunk.trim()) {
          streamingTtsRef.current.enqueue(
            tail.chunk,
            voiceName,
            language,
            ttsSessionId,
            (rawChunk, delayMs, estDurMs) => {
              scheduleWordReveal(assistantMsgId, rawChunk, delayMs, estDurMs, revealSeq);
            }
          );
        } else if (speechDeltaBuffer) {
          scheduleWordReveal(assistantMsgId, speechDeltaBuffer, 0, 120, revealSeq);
        }
        streamingTtsRef.current.markStreamComplete(ttsSessionId);
      } else if (useNativeSpeech && nativeSessionId !== null) {
        if (speechDeltaBuffer.trim()) {
          nativeSpeechRef.current.enqueueText(
            speechDeltaBuffer,
            assistantMsgId,
            language,
            nativeSessionId,
            accumulated
          );
        }
        nativeSpeechRef.current.markComplete(nativeSessionId, accumulated);
      }

      if (accumulated.trim() && user && isVerified && (profile?.saveHistory ?? true)) {
        await saveMessageDoc({
          id: assistantMsgId,
          ownerId: user.uid,
          conversationId: convId,
          role: 'assistant',
          content: accumulated,
          toolId: 'chat',
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        clearSubtitleTimers();
        if (useLivePcmMode) {
          streamingTtsRef.current.stop();
          setSpeakingId(null);
        } else if (useNativeSpeech) {
          nativeSpeechRef.current.stop();
          setSpeakingId(null);
        }
        const message = err instanceof Error ? err.message : 'Streaming failed.';
        setErrorMsg(message);
        if (!accumulated) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        }
      } else {
        clearSubtitleTimers();
        if (accumulated) {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accumulated } : m))
          );
        }
        if (ttsSessionId !== null) streamingTtsRef.current.stop();
        if (nativeSessionId !== null) nativeSpeechRef.current.stop();
        setSpeakingId(null);
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const textToSend = (overridePrompt ?? input).trim();
    if ((!textToSend && attachments.length === 0) || streaming) return;
    nativeSpeechRef.current.unlockFromGesture();

    const currentAttachments = [...attachments];
    if (!overridePrompt) {
      setInput('');
      setYouSaidText('');
      setAttachments([]);
    }

    if (textToSend) {
      captureExplicitMemories(textToSend);
    }

    // If Live Voice is active and user types a plain text message, route through live WS for voice + live text
    if (
      liveVoiceOn &&
      currentAttachments.length === 0 &&
      textToSend &&
      liveWsRef.current &&
      liveWsRef.current.readyState === WebSocket.OPEN &&
      liveWsReadyRef.current
    ) {
      streamingTtsRef.current.unlock();
      const activeConvId = await onEnsureConversation(textToSend);
      const userMsgId = makeSafeId('msg');
      const userMsg: ChatMessage = {
        id: userMsgId,
        ownerId: user?.uid || 'guest',
        conversationId: activeConvId,
        role: 'user',
        content: textToSend,
        toolId: 'chat',
        createdAtMs: Date.now(),
      };
      const priorCount = messages.length;
      setMessages((prev) => [...prev, userMsg]);
      if (user && isVerified && (profile?.saveHistory ?? true)) {
        await saveMessageDoc(
          userMsg,
          priorCount === 0 ? textToSend.slice(0, 80) : undefined
        ).catch(() => {});
      }
      liveTurnConvIdRef.current = activeConvId;
      liveWsRef.current.send(JSON.stringify({ text: textToSend }));
      return;
    }

    const firstImage = currentAttachments.find((a) => a.mimeType.startsWith('image/'));
    const aiPrompt =
      textToSend ||
      (firstImage
        ? 'Look carefully at this photo or screenshot and describe or answer what is shown in it.'
        : `Analyze attached file: ${currentAttachments[0]?.name}`);

    const displayContent =
      textToSend || (firstImage ? '📷 Sent a photo' : `Analyzed attached file: ${currentAttachments[0]?.name}`);

    const activeConvId = await onEnsureConversation(textToSend || currentAttachments[0]?.name || 'Photo Chat');
    const userMsgId = makeSafeId('msg');
    const userMessage: ChatMessage = {
      id: userMsgId,
      ownerId: user?.uid || 'guest',
      conversationId: activeConvId,
      role: 'user',
      content: displayContent,
      attachmentName: currentAttachments[0]?.name,
      attachmentType: firstImage?.mimeType || currentAttachments[0]?.mimeType,
      imagePreviewUrl: firstImage?.previewUrl,
      attachmentBase64: firstImage?.base64Data,
      toolId: 'chat',
      createdAtMs: Date.now(),
    };

    const priorMessages = [...messages];
    setMessages((prev) => [...prev, userMessage]);

    if (user && isVerified && (profile?.saveHistory ?? true)) {
      await saveMessageDoc(
        userMessage,
        priorMessages.length === 0 ? (textToSend || firstImage?.name || 'Photo Chat').slice(0, 80) : undefined
      );
    }

    if (liveVoiceOn) {
      streamingTtsRef.current.unlock();
    }
    await runCompletion(aiPrompt, priorMessages, currentAttachments, activeConvId, liveVoiceOn || voiceReplyOnRef.current);
  };

  const handleRegenerateFrom = async (index: number) => {
    if (streaming) return;
    nativeSpeechRef.current.unlockFromGesture();
    const targetMsg = messages[index];
    let userMsgIndex = index;
    if (targetMsg.role === 'assistant') {
      userMsgIndex = index - 1;
    }
    const userMsg = messages[userMsgIndex];
    if (!userMsg || userMsg.role !== 'user') return;

    const removedMessages = messages.slice(userMsgIndex + 1);
    const keptMessages = messages.slice(0, userMsgIndex + 1);
    setMessages(keptMessages);

    if (user && isVerified) {
      for (const rm of removedMessages) {
        await deleteMessageDoc(conversationId, rm.id).catch(() => {});
      }
    }

    const regenAttachments: ChatAttachment[] =
      userMsg.attachmentBase64 && userMsg.attachmentType
        ? [
            {
              name: userMsg.attachmentName || 'photo.jpg',
              mimeType: userMsg.attachmentType,
              base64Data: userMsg.attachmentBase64,
              previewUrl: userMsg.imagePreviewUrl,
            },
          ]
        : [];

    await runCompletion(
      userMsg.content,
      messages.slice(0, userMsgIndex),
      regenAttachments,
      conversationId,
      liveVoiceOn || voiceReplyOnRef.current
    );
  };

  const handleSaveEditAndRegenerate = async (index: number) => {
    const trimmed = editingText.trim();
    if (!trimmed || streaming) return;
    nativeSpeechRef.current.unlockFromGesture();
    const targetMsg = messages[index];
    setEditingMsgId(null);

    captureExplicitMemories(trimmed);

    const removedMessages = messages.slice(index + 1);
    const updatedUserMsg: ChatMessage = { ...targetMsg, content: trimmed };
    const priorHistory = messages.slice(0, index);
    setMessages([...priorHistory, updatedUserMsg]);

    if (user && isVerified) {
      await updateMessageDoc(conversationId, targetMsg.id, trimmed).catch(() => {});
      for (const rm of removedMessages) {
        await deleteMessageDoc(conversationId, rm.id).catch(() => {});
      }
    }

    const editAttachments: ChatAttachment[] =
      targetMsg.attachmentBase64 && targetMsg.attachmentType
        ? [
            {
              name: targetMsg.attachmentName || 'photo.jpg',
              mimeType: targetMsg.attachmentType,
              base64Data: targetMsg.attachmentBase64,
              previewUrl: targetMsg.imagePreviewUrl,
            },
          ]
        : [];

    await runCompletion(
      trimmed,
      priorHistory,
      editAttachments,
      conversationId,
      liveVoiceOn || voiceReplyOnRef.current
    );
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleShare = async (text: string) => {
    if (navigator.share) {
      try {
        await navigator.share({ title: `${appConfig.appName} Response`, text });
        return;
      } catch {
        // User canceled or unsupported
      }
    }
    await navigator.clipboard.writeText(text);
    setCopiedId('shared');
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownloadMarkdown = (text: string, idx: number) => {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kazi-ai-response-${idx + 1}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stopCurrentSpeech = () => {
    clearSubtitleTimers();
    streamingTtsRef.current.stop();
    nativeSpeechRef.current.stop();
    setSpeakingId(null);
    setBlockedSpeech(null);
    const snap = fullAssistantTextRef.current;
    if (snap && snap.text) {
      setMessages((prev) =>
        prev.map((m) => (m.id === snap.id ? { ...m, content: snap.text } : m))
      );
    }
  };

  const handleSpeak = (id: string, text: string) => {
    if (speakingId === id) {
      stopCurrentSpeech();
      return;
    }

    if (!text.trim()) return;
    setErrorMsg(null);
    setBlockedSpeech(null);
    streamingTtsRef.current.stop();

    if (!nativeSpeechRef.current.isSupported()) {
      setErrorMsg('Speech voice is not supported by this browser.');
      return;
    }

    setSpeakingId(id);
    nativeSpeechRef.current.speakNow(text, id, language, {
      onStart: () => {
        setBlockedSpeech(null);
        setSpeakingId(id);
      },
      onEnd: () => {
        setSpeakingId((cur) => (cur === id ? null : cur));
      },
      onBlocked: (blockedId, fullText) => {
        setSpeakingId((cur) => (cur === blockedId ? null : cur));
        setBlockedSpeech({ msgId: blockedId || id, text: fullText || text });
      },
    });
  };

  return (
    <div
      className="flex flex-col h-full bg-white dark:bg-[#070B12] relative"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={handleDrop}
    >
      {isDraggingOver && (
        <div className="absolute inset-0 z-30 bg-blue-600/15 backdrop-blur-xs border-2 border-dashed border-blue-500 flex items-center justify-center pointer-events-none">
          <div className="px-5 py-3 rounded-2xl bg-slate-950 text-white text-sm font-semibold shadow-xl flex items-center gap-2">
            <ImagePlus className="w-5 h-5 text-blue-400" />
            <span>Drop photo or screenshot here to send to {appConfig.appName}</span>
          </div>
        </div>
      )}

      {/* Desktop Top Header / Mobile Compact Language & Tool Bar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 lg:px-6 h-12 lg:h-14 border-b border-slate-200 dark:border-slate-800/80 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden lg:flex items-center">
            <QaziLogo size={24} />
          </div>
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'en', label: 'English' },
                { id: 'ur', label: 'اردو' },
                { id: 'ar', label: 'العربية' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeLanguage(item.id)}
                className={`px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  language === item.id
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Desktop Top Header Voice ON / OFF Toggle (Mobile shows this in the main app header bar) */}
          <button
            type="button"
            onClick={() => {
              nativeSpeechRef.current.unlockFromGesture();
              onToggleVoiceReply();
            }}
            aria-pressed={voiceReplyOn}
            title={voiceReplyOn ? 'Voice Replies ON (tap to mute auto-speak)' : 'Voice Replies OFF (tap to auto-speak replies)'}
            className={`hidden lg:inline-flex h-8 px-3 rounded-xl text-xs font-semibold items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              voiceReplyOn
                ? 'bg-emerald-500 border-emerald-500 text-white shadow-sm shadow-emerald-500/30'
                : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {voiceReplyOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{voiceReplyOn ? 'Voice ON' : 'Voice OFF'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleLiveVoice}
            aria-pressed={liveVoiceOn}
            title={liveVoiceOn ? 'Turn Live Talk OFF' : 'Turn Live Talk ON (Hands-Free Mic)'}
            className={`hidden lg:inline-flex h-8 px-3 rounded-xl text-xs font-semibold items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              liveVoiceOn
                ? 'bg-blue-600 border-blue-600 text-white shadow-sm shadow-blue-600/30'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500/50'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${liveVoiceOn ? 'animate-pulse' : ''}`} />
            <span>{liveVoiceOn ? 'Live ON' : 'Live Talk'}</span>
          </button>

          <button
            type="button"
            onClick={() => setUseWebSearch((v) => !v)}
            className={`h-8 px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              useWebSearch
                ? 'bg-blue-600/10 border-blue-500/40 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Web Search</span>
          </button>

          {onOpenHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              title="Open chat history"
              aria-label="Chat History"
              className="hidden lg:inline-flex h-8 px-2.5 rounded-xl text-xs font-medium items-center gap-1.5 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <History className="w-3.5 h-3.5" />
              <span>History</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopCurrentSpeech();
              onNewChat();
            }}
            title="Start a fresh chat"
            aria-label="New Chat"
            className="h-8 px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Message Feed or Welcome Screen */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-6">
        {messages.length === 0 ? (
          <div className="max-w-3xl mx-auto space-y-8 py-4">
            {/* Hero Banner */}
            <div className="relative rounded-3xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-white min-h-[210px] flex items-end">
              <img
                src="/src/assets/images/qazi_hero_backdrop_1796659558772.jpg"
                alt="KAZI AI sculptural cobalt light backdrop"
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-85"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/60 to-transparent" />
              <div className="relative z-10 p-6 sm:p-8 space-y-2.5 max-w-xl">
                <QaziLogo size={34} />
                <h1 dir="auto" className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                  {appConfig.homeTitle}
                </h1>
                <p dir="auto" className="text-sm text-slate-300 leading-relaxed">
                  {appConfig.homeSubtitle}
                </p>
              </div>
            </div>

            {/* Admin-Added Custom Tools Grid */}
            {customTools.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Added AI Tools</span>
                  <span>{customTools.length} active</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {customTools.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onOpenCustomTool(tool.id)}
                      className="text-left p-4 rounded-2xl border border-blue-500/30 bg-blue-600/5 dark:bg-blue-950/20 hover:border-blue-500 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-950 dark:text-white inline-flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          {tool.name}
                        </span>
                        <span className="text-blue-600 dark:text-blue-400 font-medium">{tool.category}</span>
                      </div>
                      <p dir="auto" className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                        {tool.shortDesc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Starter Prompts Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => handleSend(item.prompt)}
                  className="text-left p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] hover:border-blue-500/50 hover:bg-white dark:hover:bg-slate-900 transition-colors space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{item.title}</span>
                    <span>{item.lang}</span>
                  </div>
                  <p dir="auto" className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                    {item.prompt}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.map((msg, idx) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] sm:max-w-[75%] space-y-1.5">
                    {editingMsgId === msg.id ? (
                      <div className="rounded-2xl border border-blue-500 bg-white dark:bg-slate-900 p-3 space-y-2.5 min-w-[260px] sm:min-w-[380px]">
                        <textarea
                          dir="auto"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          rows={3}
                          className="w-full bg-transparent text-sm text-slate-950 dark:text-white focus:outline-none resize-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveEditAndRegenerate(idx)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
                          >
                            Save & Regenerate
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="group relative">
                        <div
                          dir="auto"
                          className="rounded-2xl rounded-br-md bg-slate-950 dark:bg-blue-600 text-white px-3.5 py-3 text-[15px] leading-relaxed whitespace-pre-wrap space-y-2"
                        >
                          {msg.imagePreviewUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  src: msg.imagePreviewUrl!,
                                  alt: msg.attachmentName || 'Uploaded photo',
                                })
                              }
                              className="block rounded-xl overflow-hidden bg-black/20 hover:opacity-95 transition-opacity"
                            >
                              <img
                                src={msg.imagePreviewUrl}
                                alt={msg.attachmentName || 'Uploaded photo'}
                                className="max-h-64 w-auto max-w-full rounded-xl object-contain"
                              />
                            </button>
                          )}
                          {msg.audioDataUrl ? (
                            <VoiceMessageBubble
                              audioDataUrl={msg.audioDataUrl}
                              durationSec={msg.audioDurationSec}
                              waveform={msg.audioWaveform}
                              transcript={msg.voiceTranscript ?? (msg.content !== 'Voice message' ? msg.content : undefined)}
                              isTranscribing={msg.isTranscribingVoice}
                            />
                          ) : (
                            <>
                              {msg.attachmentName && !msg.imagePreviewUrl && (
                                <div className="flex items-center gap-1.5 text-xs text-blue-200 pb-1.5 border-b border-white/15">
                                  <FileText className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">{msg.attachmentName}</span>
                                </div>
                              )}
                              {msg.content ? (
                                <div>{msg.content}</div>
                              ) : (
                                <div className="text-xs text-blue-100/80 italic">Listening...</div>
                              )}
                            </>
                          )}
                        </div>
                        <div className="flex items-center justify-end gap-1 mt-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          {!msg.audioDataUrl && msg.content && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingText(msg.content);
                              }}
                              title="Edit message"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.voiceTranscript || msg.content)}
                            title="Copy message"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-blue-500" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="w-full space-y-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <QaziLogo size={20} showWordmark={false} />
                      <span>{appConfig.appName}</span>
                    </div>
                    <div className="pl-0 sm:pl-7">
                      {msg.content ? (
                        <MarkdownRenderer content={msg.content} />
                      ) : (
                        <div className="flex items-center gap-2 text-sm text-slate-400 py-2">
                          <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                          <span>{speakingId === msg.id ? 'Starting voice reply...' : 'Generating response...'}</span>
                        </div>
                      )}

                      {msg.content && (
                        <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/70 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {/* Big Prominent Speaker Button on every AI message */}
                            <button
                              type="button"
                              onClick={() => handleSpeak(msg.id, msg.content)}
                              aria-label={speakingId === msg.id ? 'Stop speaking reply' : 'Speak AI reply aloud'}
                              className={`min-h-[44px] px-4 py-2 rounded-2xl text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition-all active:scale-95 ${
                                speakingId === msg.id
                                  ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/30'
                                  : blockedSpeech?.msgId === msg.id
                                    ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 animate-pulse shadow-amber-500/30'
                                    : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/25'
                              }`}
                            >
                              <Volume2 className={`w-5 h-5 ${speakingId === msg.id ? 'animate-pulse' : ''}`} />
                              <span>
                                {speakingId === msg.id
                                  ? 'Speaking... Stop'
                                  : blockedSpeech?.msgId === msg.id
                                    ? 'Tap to hear voice'
                                    : 'Speak'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.content)}
                              className="h-9 px-2.5 rounded-xl text-xs text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors"
                            >
                              {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-blue-500" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRegenerateFrom(idx)}
                              disabled={streaming}
                              className="h-9 px-2.5 rounded-xl text-xs text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Regenerate</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleShare(msg.content)}
                              className="h-9 px-2.5 rounded-xl text-xs text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>{copiedId === 'shared' ? 'Link/Text Copied' : 'Share'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDownloadMarkdown(msg.content, idx)}
                              className="h-9 px-2.5 rounded-xl text-xs text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Save .md</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Autoplay Blocked Fallback Banner ("Tap to hear voice") */}
      {blockedSpeech && (
        <div className="max-w-3xl w-full mx-auto px-3 sm:px-4 pb-2 shrink-0">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-amber-500/15 border border-amber-500/40">
            <button
              type="button"
              onClick={() => handleSpeak(blockedSpeech.msgId, blockedSpeech.text)}
              className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <Volume2 className="w-5 h-5" />
              <span>Tap to hear voice</span>
            </button>
            <button
              type="button"
              onClick={() => setBlockedSpeech(null)}
              aria-label="Dismiss voice prompt"
              className="p-2 rounded-lg text-amber-800 dark:text-amber-200 hover:bg-amber-500/20"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Error Alert */}
      {errorMsg && (
        <div className="max-w-3xl w-full mx-auto px-4 pb-2">
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button type="button" onClick={() => setErrorMsg(null)} className="p-1 hover:opacity-75">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Sleek Live Voice Hands-Free Indicator Bar (no full-screen call modal) */}
      {liveVoiceOn && (
        <div className="px-3 sm:px-4 pb-2 bg-white dark:bg-[#070B12] shrink-0">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-2 px-3 py-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    liveVoiceStatus === 'muted'
                      ? 'bg-amber-500'
                      : liveVoiceStatus === 'speaking'
                        ? 'bg-blue-500'
                        : 'bg-emerald-500'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    liveVoiceStatus === 'muted'
                      ? 'bg-amber-500'
                      : liveVoiceStatus === 'speaking'
                        ? 'bg-blue-600'
                        : 'bg-emerald-500'
                  }`}
                />
              </span>
              <span className="font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                {liveVoiceStatus === 'connecting' && 'Connecting Live Voice...'}
                {liveVoiceStatus === 'reconnecting' && 'Reconnecting Live Voice...'}
                {liveVoiceStatus === 'listening' && 'Listening hands-free — just speak naturally'}
                {liveVoiceStatus === 'speaking' && `${appConfig.appName} speaking + live text...`}
                {liveVoiceStatus === 'muted' && 'Live mic muted (tap Mic to unmute)'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Live mic audio bar */}
              <div className="hidden sm:flex items-center gap-0.5 h-4 w-12" aria-hidden="true">
                {[0.55, 0.85, 1, 0.75, 0.5].map((mult, idx) => (
                  <span
                    key={idx}
                    style={{ height: `${Math.max(20, Math.round(liveAudioLevel * mult * 100))}%` }}
                    className={`flex-1 rounded-full transition-all duration-75 ${
                      liveMuted ? 'bg-amber-500/50' : 'bg-emerald-500'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => onSetLiveVoiceOn(false)}
                className="px-2.5 py-1 rounded-lg bg-slate-900/10 dark:bg-white/10 hover:bg-red-500/20 text-slate-900 dark:text-white font-semibold transition-colors"
              >
                Stop Voice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Composer with ALL 4 controls together: Text input + Mic + Send + Voice ON/OFF */}
      <div className="px-2.5 py-2.5 sm:p-4 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#070B12] shrink-0">
        <div className="max-w-3xl mx-auto">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2.5 mb-2.5">
              {attachments.map((att, i) => (
                <div
                  key={`${att.name}-${i}`}
                  className="relative group inline-flex items-center gap-2 p-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-14 h-14 rounded-lg object-cover bg-slate-950"
                    />
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-1.5 py-1">
                      <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                      <span className="max-w-[140px] truncate text-slate-700 dark:text-slate-200">{att.name}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                    aria-label={`Remove ${att.name}`}
                    className="w-5 h-5 rounded-full bg-slate-900/80 text-white hover:bg-red-600 flex items-center justify-center transition-colors shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Language Selector (URDU / ENGLISH) + Live Mic Listening Status */}
          {!liveVoiceOn && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="px-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Mic Language:
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectMicLang('ur-PK')}
                  aria-pressed={micLang === 'ur-PK'}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold tracking-wide transition-colors ${
                    micLang === 'ur-PK'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  URDU
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectMicLang('en-US')}
                  aria-pressed={micLang === 'en-US'}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold tracking-wide transition-colors ${
                    micLang === 'en-US'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  ENGLISH
                </button>
              </div>

              {listeningSpeech && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-red-500/15 border border-red-500/35 text-red-700 dark:text-red-300 font-semibold">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600" />
                    </span>
                    <span>Listening ({micLang}) — pause 1.5s when done</span>
                  </span>
                  <button
                    type="button"
                    onClick={stopSpeechListening}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors"
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={cancelSpeechListening}
                    aria-label="Cancel voice listening"
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}

          {/* "You said: ..." Transcript Check Banner (populated FIRST in input box before sending) */}
          {(youSaidText || listeningSpeech) && (
            <div className="mb-2.5 flex items-start justify-between gap-2.5 px-3 py-2 rounded-2xl border border-blue-500/30 bg-blue-50/70 dark:bg-blue-950/25 text-xs">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-300">
                  <Mic className="w-3.5 h-3.5 shrink-0" />
                  <span>You said:</span>
                </div>
                <p dir="auto" className="text-sm text-slate-900 dark:text-white font-medium break-words">
                  {youSaidText || (micLang === 'ur-PK' ? 'Speak Urdu, Roman Urdu, or English...' : 'Speak English clearly...')}
                </p>
                {!listeningSpeech && youSaidText && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Check or edit in the box below, then tap Send.
                  </p>
                )}
              </div>
              {!listeningSpeech && (
                <button
                  type="button"
                  onClick={() => setYouSaidText('')}
                  aria-label="Clear You said preview"
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-blue-500/10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {recording ? (
            /* Fallback MediaRecorder Bar (when browser Web Speech API unavailable): converts to input box FIRST */
            <div className="flex items-center gap-2.5 sm:gap-3 rounded-2xl border border-red-500/35 bg-red-50/70 dark:bg-red-950/20 px-2.5 py-2 shadow-sm">
              <button
                type="button"
                onClick={cancelVoiceRecording}
                title="Cancel recording"
                aria-label="Cancel voice recording"
                className="w-11 h-11 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-500/40 flex items-center justify-center shrink-0 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              <div className="flex-1 min-w-0 flex items-center gap-3 px-1">
                <div className="flex items-center gap-2 shrink-0">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600" />
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-red-600 dark:text-red-400">
                    {formatVoiceTime(recordingSeconds)}
                  </span>
                </div>

                <div className="flex-1 flex items-center gap-[3px] h-8 overflow-hidden" aria-hidden="true">
                  {liveWaveform.map((level, i) => (
                    <span
                      key={i}
                      style={{ height: `${Math.round(level * 100)}%` }}
                      className="flex-1 rounded-full bg-red-500/80 dark:bg-red-400/85 transition-all duration-75"
                    />
                  ))}
                </div>

                <span className="hidden sm:inline text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  Listening ({micLang === 'ur-PK' ? 'URDU' : 'ENGLISH'})...
                </span>
              </div>

              <button
                type="button"
                onClick={stopAndSendVoiceRecording}
                title="Stop and convert to text"
                aria-label="Stop and convert voice to text"
                className="w-11 h-11 rounded-full bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white shadow-lg shadow-emerald-600/30 flex items-center justify-center shrink-0 transition-all"
              >
                <Check className="w-5 h-5" />
              </button>
            </div>
          ) : (
            /* Unified Bottom Bar: [1. Text Input Box] + [2. Mic Button] + [3. Send Button] + [4. Voice ON/OFF Button] */
            <div className="flex items-end gap-1.5 sm:gap-2">
              <div className="flex-1 min-w-0 flex items-end gap-0.5 sm:gap-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-1 sm:p-1.5 focus-within:ring-2 focus-within:ring-blue-600/60">
                {/* Direct Gallery Image Picker */}
                <input
                  ref={galleryInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
                  onChange={handleFileChange}
                  className="hidden"
                />
                {/* Direct Camera Capture Picker */}
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="application/pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.py,.html,image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />

                {/* Dedicated Gallery & Camera Photo Button */}
                <div ref={photoMenuRef} className="relative shrink-0">
                  {photoMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Choose photo source"
                      className="absolute bottom-12 left-0 z-40 w-52 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131F] shadow-2xl p-1.5 space-y-1"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPhotoMenuOpen(false);
                          galleryInputRef.current?.click();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left text-xs font-medium text-slate-900 dark:text-slate-100 hover:bg-blue-600/10 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                      >
                        <span className="w-7 h-7 rounded-lg bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                          <Images className="w-4 h-4" />
                        </span>
                        <span className="flex flex-col leading-tight">
                          <span className="font-semibold">Gallery</span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Photos & screenshots</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={async () => {
                          setPhotoMenuOpen(false);
                          const perm = await requestCameraPermission();
                          if (!perm.ok && !perm.shouldFallbackToPicker) {
                            setErrorMsg(perm.error);
                            return;
                          }
                          cameraInputRef.current?.click();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left text-xs font-medium text-slate-900 dark:text-slate-100 hover:bg-emerald-600/10 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                      >
                        <span className="w-7 h-7 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Camera className="w-4 h-4" />
                        </span>
                        <span className="flex flex-col leading-tight">
                          <span className="font-semibold">Camera</span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Take a new photo</span>
                        </span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setPhotoMenuOpen((v) => !v)}
                    title="Photo from Gallery or Camera"
                    aria-label="Open Gallery or Camera photo picker"
                    aria-expanded={photoMenuOpen}
                    className={`min-h-[38px] min-w-[34px] sm:min-w-[38px] flex items-center justify-center rounded-xl transition-colors ${
                      photoMenuOpen
                        ? 'bg-blue-600 text-white'
                        : 'text-blue-600 dark:text-blue-400 hover:bg-blue-600/10'
                    }`}
                  >
                    <ImagePlus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPhotoMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  title="Attach document or file"
                  aria-label="Attach document or file"
                  className="min-h-[38px] min-w-[32px] sm:min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors shrink-0"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                {/* 1. Text Input Box */}
                <textarea
                  dir="auto"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  rows={1}
                  placeholder={
                    listeningSpeech
                      ? `Listening (${micLang === 'ur-PK' ? 'URDU' : 'ENGLISH'})...`
                      : transcribing
                        ? 'Converting voice to text...'
                        : appConfig.chatPlaceholder !== DEFAULT_APP_CONFIG.chatPlaceholder
                          ? appConfig.chatPlaceholder
                          : language === 'ur'
                            ? 'پیغام لکھیں... (Type a message...)'
                            : language === 'ar'
                              ? 'اكتب رسالة...'
                              : appConfig.chatPlaceholder
                  }
                  className="flex-1 min-w-0 max-h-36 min-h-[38px] py-2 px-1 bg-transparent text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none resize-none"
                />
              </div>

              {/* 2. Single Mic Button (Web Speech ur-PK/en-US with 1.5s silence wait when Live OFF; mute/unmute when Live ON) */}
              <button
                type="button"
                onClick={handleMicButtonClick}
                disabled={streaming || transcribing}
                title={
                  liveVoiceOn
                    ? liveMuted
                      ? 'Unmute live microphone'
                      : 'Mute live microphone'
                    : listeningSpeech
                      ? 'Stop listening and review text'
                      : `Speak (${micLang === 'ur-PK' ? 'URDU ur-PK' : 'ENGLISH en-US'})`
                }
                aria-label={
                  liveVoiceOn
                    ? liveMuted
                      ? 'Unmute live mic'
                      : 'Mute live mic'
                    : listeningSpeech
                      ? 'Stop voice listening'
                      : 'Speak into microphone'
                }
                className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-50 ${
                  liveVoiceOn
                    ? liveMuted
                      ? 'bg-amber-500 text-white shadow-md shadow-amber-500/25'
                      : 'bg-emerald-500 text-white shadow-md shadow-emerald-500/25'
                    : listeningSpeech
                      ? 'bg-red-600 text-white shadow-lg shadow-red-600/30 animate-pulse'
                      : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:bg-blue-600/10'
                }`}
              >
                {transcribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : listeningSpeech ? (
                  <Square className="w-4 h-4 fill-current" />
                ) : liveVoiceOn && liveMuted ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </button>

              {/* 3. Send Button */}
              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 transition-colors shrink-0 shadow-sm"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!input.trim() && attachments.length === 0}
                  title="Send message"
                  aria-label="Send message"
                  className={`w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center rounded-full transition-colors shrink-0 shadow-sm ${
                    input.trim() || attachments.length > 0
                      ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/25'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <Send className="w-4 h-4" />
                </button>
              )}

              {/* 4. Hands-Free Live Talk Toggle Button */}
              <button
                type="button"
                onClick={handleToggleLiveVoice}
                aria-pressed={liveVoiceOn}
                title={liveVoiceOn ? 'Turn Live Talk OFF' : 'Turn Live Talk ON (Hands-Free)'}
                aria-label={liveVoiceOn ? 'Live Talk ON' : 'Live Talk OFF'}
                className={`h-10 sm:h-11 px-2.5 sm:px-3.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-all shrink-0 whitespace-nowrap active:scale-95 ${
                  liveVoiceOn
                    ? 'bg-emerald-500 hover:bg-emerald-600 border-emerald-500 text-white shadow-md shadow-emerald-500/30'
                    : 'bg-blue-600 hover:bg-blue-700 border-blue-600 text-white shadow-md shadow-blue-600/25'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${liveVoiceOn ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{liveVoiceOn ? 'Live ON' : 'Live'}</span>
                <span className="sm:hidden text-[11px]">{liveVoiceOn ? 'ON' : 'Live'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Photo Preview Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            aria-label="Close preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};

import type { AppLanguage } from '../types';

export type SpeechLangCode = 'ur-PK' | 'en-US' | 'ar-SA';

export function prepareNativeSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' Code snippet provided. ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/https?:\/\/[^\s]+/g, '')
    .replace(/[*_`>#~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3200);
}

export function detectSpeechLang(text: string, appLang: AppLanguage): SpeechLangCode {
  if (/[\u0600-\u06FF]/.test(text)) {
    const hasUrduOnlyLetters = /[ٹڈڑںہھیےپچژگک]/.test(text);
    if (appLang === 'ar' && !hasUrduOnlyLetters) {
      return 'ar-SA';
    }
    return 'ur-PK';
  }

  const romanUrduMatches = text.match(
    /\b(hai|hain|kya|mera|meri|mere|mujhe|tumhe|aap|tum|hum|nahi|yaad|mausam|aur|mein|main|me|ko|se|ka|ki|ke|karo|batao|shukriya|theek|acha|bohat|bahut|kyun|kaise|kaisa|kaisi|chahiye|raha|rahi|yeh|ye|woh|wo|aaj|kal|bhi|abhi|crore|lakh|abadi|dunya|zindagi)\b/gi
  );
  if (
    (romanUrduMatches && romanUrduMatches.length >= 2) ||
    (appLang === 'ur' && romanUrduMatches && romanUrduMatches.length >= 1)
  ) {
    return 'ur-PK';
  }

  return 'en-US';
}

export function pickVoiceForLang(lang: SpeechLangCode): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const target = lang.toLowerCase();
  const base = target.split('-')[0];

  const exactMatches = voices.filter((v) => v.lang.toLowerCase() === target);
  if (exactMatches.length > 0) {
    const preferred =
      exactMatches.find((v) => /google|natural|online|male|david|mark|daniel/i.test(v.name)) ||
      exactMatches[0];
    return preferred;
  }

  const baseMatches = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  if (baseMatches.length > 0) {
    const preferred =
      baseMatches.find((v) => /google|natural|online|male|david|mark|daniel/i.test(v.name)) ||
      baseMatches[0];
    return preferred;
  }

  return null;
}

export function splitIntoSpeakableChunks(text: string, maxLen = 175): string[] {
  const clean = text.trim();
  if (!clean) return [];

  const rawSentences = clean.split(/(?<=[.!?۔\n])\s+/);
  const chunks: string[] = [];

  for (const sentence of rawSentences) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length <= maxLen) {
      chunks.push(s);
      continue;
    }

    const words = s.split(/\s+/);
    let current = '';
    for (const w of words) {
      if (current && current.length + 1 + w.length > maxLen) {
        chunks.push(current);
        current = w;
      } else {
        current = current ? `${current} ${w}` : w;
      }
    }
    if (current) chunks.push(current);
  }

  return chunks;
}

export function extractNativeSpeechDelta(
  buffer: string,
  isFirstChunk: boolean,
  flushAll: boolean
): { chunk: string; rest: string } | null {
  if (!buffer.trim()) {
    return flushAll ? { chunk: '', rest: '' } : null;
  }
  if (flushAll) {
    return { chunk: buffer, rest: '' };
  }

  // Avoid breaking inside markdown links or code blocks
  const lastOpenBracket = buffer.lastIndexOf('[');
  const lastCloseParen = buffer.lastIndexOf(')');
  if (lastOpenBracket > lastCloseParen && buffer.length - lastOpenBracket < 220) {
    return null;
  }
  const fenceCount = (buffer.match(/```/g) || []).length;
  if (fenceCount % 2 === 1 && buffer.length < 400) {
    return null;
  }

  const minLen = isFirstChunk ? 6 : 20;
  for (let i = minLen; i < buffer.length; i++) {
    const ch = buffer[i];
    if (ch === '.' || ch === '!' || ch === '?' || ch === '۔' || ch === '\n') {
      if (ch === '.' && i + 1 < buffer.length && /\d/.test(buffer[i + 1])) continue;
      return { chunk: buffer.slice(0, i + 1), rest: buffer.slice(i + 1) };
    }
  }

  if (isFirstChunk && buffer.length >= 65) {
    const lastSpace = buffer.lastIndexOf(' ');
    if (lastSpace >= 30) {
      return { chunk: buffer.slice(0, lastSpace), rest: buffer.slice(lastSpace + 1) };
    }
  }

  return null;
}

interface SpeechCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onBlocked?: (msgId: string, fullText: string) => void;
}

export class NativeSpeechController {
  private sessionId = 0;
  private queue: Array<{ text: string; appLang: AppLanguage }> = [];
  private isSpeakingChunk = false;
  private streamDone = false;
  private unlocked = false;
  private fullTextMap = new Map<string, string>();
  private currentMsgId: string | null = null;
  private callbacks: SpeechCallbacks = {};
  private keepAliveTimer: number | null = null;
  private startWatchdogTimer: number | null = null;
  private chunkSafetyTimer: number | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private globalListenersInstalled = false;

  public isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  }

  public installGlobalUnlock(): () => void {
    if (typeof window === 'undefined' || !this.isSupported()) return () => {};
    if (this.globalListenersInstalled) return () => {};
    this.globalListenersInstalled = true;

    // Preload voices list on Android Chrome / Vivo
    try {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices();
      };
    } catch {
      // Ignore
    }

    const handleUserGesture = () => {
      this.unlockFromGesture();
      if (this.unlocked) {
        window.removeEventListener('touchstart', handleUserGesture, true);
        window.removeEventListener('pointerdown', handleUserGesture, true);
        window.removeEventListener('click', handleUserGesture, true);
        window.removeEventListener('keydown', handleUserGesture, true);
      }
    };

    window.addEventListener('touchstart', handleUserGesture, true);
    window.addEventListener('pointerdown', handleUserGesture, true);
    window.addEventListener('click', handleUserGesture, true);
    window.addEventListener('keydown', handleUserGesture, true);

    return () => {
      window.removeEventListener('touchstart', handleUserGesture, true);
      window.removeEventListener('pointerdown', handleUserGesture, true);
      window.removeEventListener('click', handleUserGesture, true);
      window.removeEventListener('keydown', handleUserGesture, true);
      this.globalListenersInstalled = false;
    };
  }

  public unlockFromGesture(): void {
    if (!this.isSupported()) return;
    try {
      window.speechSynthesis.getVoices();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      if (!this.unlocked) {
        // Warm up Chrome / Android WebView speechSynthesis inside a trusted user gesture
        const warmUp = new SpeechSynthesisUtterance('');
        warmUp.volume = 0;
        warmUp.rate = 1;
        warmUp.pitch = 1;
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          window.speechSynthesis.speak(warmUp);
        }
        this.unlocked = true;
      }
    } catch {
      // Ignore unlock errors
    }
  }

  private cancelDelayUntil = 0;

  public startSession(msgId: string, callbacks: SpeechCallbacks): number {
    const hadActive =
      this.isSpeakingChunk ||
      (this.isSupported() && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
    this.stop();
    if (hadActive) {
      this.cancelDelayUntil = Date.now() + 50;
    }
    this.sessionId += 1;
    this.currentMsgId = msgId;
    this.callbacks = callbacks;
    this.streamDone = false;
    this.fullTextMap.set(msgId, '');
    return this.sessionId;
  }

  public setFullTextSnapshot(msgId: string, rawText: string): void {
    this.fullTextMap.set(msgId, rawText);
  }

  public enqueueText(
    rawText: string,
    msgId: string,
    appLang: AppLanguage,
    sessionId: number,
    fullTextSnapshot?: string
  ): void {
    if (sessionId !== this.sessionId || !this.isSupported()) return;
    if (fullTextSnapshot) {
      this.fullTextMap.set(msgId, fullTextSnapshot);
    } else {
      const prev = this.fullTextMap.get(msgId) || '';
      this.fullTextMap.set(msgId, prev ? `${prev} ${rawText}` : rawText);
    }

    const clean = prepareNativeSpeechText(rawText);
    if (!clean) return;

    const chunks = splitIntoSpeakableChunks(clean);
    for (const chunk of chunks) {
      this.queue.push({ text: chunk, appLang });
    }

    if (!this.isSpeakingChunk) {
      const waitMs = Math.max(0, this.cancelDelayUntil - Date.now());
      if (waitMs > 0) {
        this.isSpeakingChunk = true;
        window.setTimeout(() => {
          if (sessionId === this.sessionId) {
            this.isSpeakingChunk = false;
            this.pumpNext(sessionId);
          }
        }, waitMs);
      } else {
        this.pumpNext(sessionId);
      }
    }
  }

  public markComplete(sessionId: number, fullTextSnapshot?: string): void {
    if (sessionId !== this.sessionId) return;
    if (this.currentMsgId && fullTextSnapshot) {
      this.fullTextMap.set(this.currentMsgId, fullTextSnapshot);
    }
    this.streamDone = true;
    if (!this.isSpeakingChunk && this.queue.length === 0) {
      const cb = this.callbacks.onEnd;
      this.clearTimers();
      cb?.();
    }
  }

  public speakNow(
    rawText: string,
    msgId: string,
    appLang: AppLanguage,
    callbacks: SpeechCallbacks
  ): void {
    this.unlockFromGesture();
    const sid = this.startSession(msgId, callbacks);
    this.enqueueText(rawText, msgId, appLang, sid, rawText);
    this.markComplete(sid, rawText);
  }

  public stop(): void {
    this.sessionId += 1;
    this.queue = [];
    this.isSpeakingChunk = false;
    this.streamDone = true;
    this.activeUtterance = null;
    this.clearTimers();

    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  }

  private clearTimers(): void {
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.startWatchdogTimer !== null) {
      window.clearTimeout(this.startWatchdogTimer);
      this.startWatchdogTimer = null;
    }
    if (this.chunkSafetyTimer !== null) {
      window.clearTimeout(this.chunkSafetyTimer);
      this.chunkSafetyTimer = null;
    }
  }

  private ensureKeepAlive(sessionId: number): void {
    if (this.keepAliveTimer !== null) return;
    this.keepAliveTimer = window.setInterval(() => {
      if (sessionId !== this.sessionId || !this.isSupported()) {
        this.clearTimers();
        return;
      }
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }, 3000);
  }

  private pumpNext(sessionId: number): void {
    if (sessionId !== this.sessionId || !this.isSupported()) return;

    if (this.queue.length === 0) {
      this.isSpeakingChunk = false;
      if (this.streamDone) {
        this.clearTimers();
        this.callbacks.onEnd?.();
      }
      return;
    }

    const next = this.queue.shift()!;
    this.isSpeakingChunk = true;

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.getVoices();

      const utter = new SpeechSynthesisUtterance(next.text);
      const speechLang = detectSpeechLang(next.text, next.appLang);
      const chosenVoice = pickVoiceForLang(speechLang);

      utter.lang = speechLang;
      if (chosenVoice) {
        utter.voice = chosenVoice;
      }
      utter.volume = 1;
      utter.rate = 1;
      utter.pitch = 1;

      this.activeUtterance = utter;
      let started = false;
      let settled = false;

      this.ensureKeepAlive(sessionId);

      // Detect autoplay block if browser refuses to start utterance
      if (this.startWatchdogTimer !== null) {
        window.clearTimeout(this.startWatchdogTimer);
      }
      this.startWatchdogTimer = window.setTimeout(() => {
        if (sessionId !== this.sessionId || started || settled) return;
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          settled = true;
          const msgId = this.currentMsgId || '';
          const fullText = this.fullTextMap.get(msgId) || next.text;
          const onBlocked = this.callbacks.onBlocked;
          this.stop();
          onBlocked?.(msgId, fullText);
        }
      }, 1200);

      // Android Chrome failsafe if onend doesn't fire on very long utterances
      const estMs = Math.max(8000, next.text.length * 140 + 4000);
      if (this.chunkSafetyTimer !== null) {
        window.clearTimeout(this.chunkSafetyTimer);
      }
      this.chunkSafetyTimer = window.setTimeout(() => {
        if (sessionId !== this.sessionId || settled) return;
        if (!window.speechSynthesis.speaking) {
          settled = true;
          this.pumpNext(sessionId);
        }
      }, estMs);

      utter.onstart = () => {
        if (sessionId !== this.sessionId) return;
        started = true;
        this.unlocked = true;
        if (this.startWatchdogTimer !== null) {
          window.clearTimeout(this.startWatchdogTimer);
          this.startWatchdogTimer = null;
        }
        this.callbacks.onStart?.();
      };

      utter.onend = () => {
        if (sessionId !== this.sessionId || settled) return;
        settled = true;
        if (this.startWatchdogTimer !== null) {
          window.clearTimeout(this.startWatchdogTimer);
          this.startWatchdogTimer = null;
        }
        if (this.chunkSafetyTimer !== null) {
          window.clearTimeout(this.chunkSafetyTimer);
          this.chunkSafetyTimer = null;
        }
        this.pumpNext(sessionId);
      };

      utter.onerror = (ev) => {
        if (sessionId !== this.sessionId || settled) return;
        settled = true;
        if (this.startWatchdogTimer !== null) {
          window.clearTimeout(this.startWatchdogTimer);
          this.startWatchdogTimer = null;
        }
        if (this.chunkSafetyTimer !== null) {
          window.clearTimeout(this.chunkSafetyTimer);
          this.chunkSafetyTimer = null;
        }

        const errType = String((ev as SpeechSynthesisErrorEvent).error || '');
        if (errType === 'not-allowed' || errType === 'audio-busy') {
          const msgId = this.currentMsgId || '';
          const fullText = this.fullTextMap.get(msgId) || next.text;
          const onBlocked = this.callbacks.onBlocked;
          this.stop();
          onBlocked?.(msgId, fullText);
          return;
        }

        if (errType === 'canceled' || errType === 'interrupted') {
          return;
        }

        this.pumpNext(sessionId);
      };

      window.speechSynthesis.speak(utter);
    } catch {
      const msgId = this.currentMsgId || '';
      const fullText = this.fullTextMap.get(msgId) || next.text;
      const onBlocked = this.callbacks.onBlocked;
      this.stop();
      onBlocked?.(msgId, fullText);
    }
  }
}

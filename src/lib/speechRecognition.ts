export type MicSpeechLang = 'ur-PK' | 'en-US';

export interface SpeechRecognitionResultItem {
  readonly transcript: string;
}

export interface SpeechRecognitionResultEntry {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultItem;
}

export interface SpeechRecognitionEventLike {
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultEntry;
  };
}

export interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    SpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.webkitSpeechRecognition || win.SpeechRecognition || null;
}

export interface SpeechMicCallbacks {
  onInterimText: (fullText: string) => void;
  onComplete: (finalText: string) => void;
  onPermissionError: (message: string) => void;
  onFallbackNeeded: (reason: string) => void;
}

export class SpeechMicSession {
  private lang: MicSpeechLang;
  private silenceTimeoutMs: number;
  private callbacks: SpeechMicCallbacks;
  private committedParts: string[] = [];
  private currentRunFinal = '';
  private currentRunInterim = '';
  private activeRec: SpeechRecognitionLike | null = null;
  private silenceTimer: number | null = null;
  private restartTimer: number | null = null;
  private hasHeardAnySpeech = false;
  private idleRetries = 0;
  private finished = false;
  private cancelled = false;
  private stoppingManually = false;

  constructor(lang: MicSpeechLang, callbacks: SpeechMicCallbacks, silenceTimeoutMs = 1500) {
    this.lang = lang;
    this.callbacks = callbacks;
    this.silenceTimeoutMs = silenceTimeoutMs;
  }

  public setLanguage(nextLang: MicSpeechLang): void {
    if (this.lang === nextLang) return;
    this.lang = nextLang;
    if (this.activeRec && !this.finished && !this.cancelled) {
      // Restart current run cleanly with newly selected ur-PK / en-US language
      try {
        this.activeRec.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }

  public start(): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.callbacks.onFallbackNeeded('SpeechRecognition unsupported');
      return false;
    }
    this.startRun(Ctor);
    return true;
  }

  public stopAndFinalize(): void {
    if (this.finished || this.cancelled) return;
    this.stoppingManually = true;
    this.clearTimers();
    this.finalize(false);
  }

  public cancel(): void {
    if (this.finished || this.cancelled) return;
    this.cancelled = true;
    this.clearTimers();
    this.teardownRec();
  }

  private clearTimers(): void {
    if (this.silenceTimer !== null) {
      window.clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private armSilenceTimer(): void {
    if (this.silenceTimer !== null) {
      window.clearTimeout(this.silenceTimer);
    }
    this.silenceTimer = window.setTimeout(() => {
      if (!this.finished && !this.cancelled) {
        this.finalize(false);
      }
    }, this.silenceTimeoutMs);
  }

  private getCombinedTranscript(): string {
    const tail = this.currentRunFinal || this.currentRunInterim;
    return [...this.committedParts, tail]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private commitCurrentRun(): void {
    const candidate = (this.currentRunFinal || this.currentRunInterim).trim();
    if (candidate) {
      const prevLast = this.committedParts[this.committedParts.length - 1] || '';
      if (candidate.toLowerCase() !== prevLast.toLowerCase()) {
        this.committedParts.push(candidate);
      }
    }
    this.currentRunFinal = '';
    this.currentRunInterim = '';
  }

  private teardownRec(): void {
    if (!this.activeRec) return;
    const rec = this.activeRec;
    this.activeRec = null;
    rec.onspeechstart = null;
    rec.onspeechend = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.abort();
    } catch {
      // Ignore abort errors
    }
  }

  private finalize(aborted: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.clearTimers();
    this.commitCurrentRun();
    this.teardownRec();
    if (!aborted && !this.cancelled) {
      const finalText = this.committedParts
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      this.callbacks.onComplete(finalText);
    }
  }

  private startRun(Ctor: new () => SpeechRecognitionLike): void {
    if (this.finished || this.cancelled || this.stoppingManually) return;
    this.teardownRec();

    try {
      const rec = new Ctor();
      rec.lang = this.lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      this.activeRec = rec;

      rec.onspeechstart = () => {
        if (this.finished || this.cancelled) return;
        if (this.silenceTimer !== null) {
          window.clearTimeout(this.silenceTimer);
          this.silenceTimer = null;
        }
      };

      rec.onresult = (event) => {
        if (this.finished || this.cancelled) return;
        let runFinal = '';
        let runInterim = '';
        for (let i = 0; i < event.results.length; i++) {
          const entry = event.results[i];
          const text = entry?.[0]?.transcript || '';
          if (!text) continue;
          if (entry.isFinal) {
            runFinal += (runFinal ? ' ' : '') + text;
          } else {
            runInterim += (runInterim ? ' ' : '') + text;
          }
        }

        this.currentRunFinal = runFinal.trim();
        this.currentRunInterim = runInterim.trim();

        const combined = this.getCombinedTranscript();
        if (combined) {
          this.hasHeardAnySpeech = true;
          this.idleRetries = 0;
          this.callbacks.onInterimText(combined);
          // Wait until user stops speaking for 1.5 seconds before finalizing
          this.armSilenceTimer();
        }
      };

      rec.onspeechend = () => {
        if (this.finished || this.cancelled) return;
        if (this.hasHeardAnySpeech) {
          this.armSilenceTimer();
        }
      };

      rec.onerror = (ev) => {
        if (this.finished || this.cancelled) return;
        const errCode = String(ev?.error || '');

        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          this.cancelled = true;
          this.clearTimers();
          this.teardownRec();
          this.callbacks.onPermissionError(
            'Microphone permission was denied. Please allow microphone access in your browser or Android app Settings (Site settings / Permissions → Microphone) and try again.'
          );
          return;
        }

        if ((errCode === 'network' || errCode === 'audio-capture') && !this.hasHeardAnySpeech) {
          this.cancelled = true;
          this.clearTimers();
          this.teardownRec();
          this.callbacks.onFallbackNeeded(errCode);
          return;
        }

        // 'no-speech' or 'aborted' handled cleanly by onend
      };

      rec.onend = () => {
        if (this.finished || this.cancelled) return;
        this.commitCurrentRun();

        if (this.stoppingManually) {
          this.finalize(false);
          return;
        }

        // If user already spoke, keep listening across Chrome's continuous=false pause until 1.5s silence expires
        if (this.hasHeardAnySpeech) {
          if (this.silenceTimer === null) {
            this.armSilenceTimer();
          }
          this.restartTimer = window.setTimeout(() => {
            if (!this.finished && !this.cancelled && !this.stoppingManually) {
              const NextCtor = getSpeechRecognitionCtor();
              if (NextCtor) this.startRun(NextCtor);
            }
          }, 80);
          return;
        }

        // No speech heard yet: retry briefly so user has time to start talking
        if (this.idleRetries < 2) {
          this.idleRetries += 1;
          this.restartTimer = window.setTimeout(() => {
            if (!this.finished && !this.cancelled && !this.stoppingManually) {
              const NextCtor = getSpeechRecognitionCtor();
              if (NextCtor) this.startRun(NextCtor);
            }
          }, 120);
          return;
        }

        this.finalize(false);
      };

      rec.start();
    } catch {
      this.cancelled = true;
      this.clearTimers();
      this.teardownRec();
      this.callbacks.onFallbackNeeded('SpeechRecognition failed to start');
    }
  }
}

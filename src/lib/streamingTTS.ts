import { apiUrl } from './apiBase';

export function prepareSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' Code snippet provided. ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/https?:\/\/[^\s]+/g, '')
    .replace(/[*_`>#~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2400);
}

/**
 * Extracts the next speakable clause from the incoming text delta buffer.
 * Uses aggressive short splitting on the very first chunk so speech starts within 1s,
 * and smoother sentence grouping on subsequent chunks.
 */
export function extractReadySpeechChunk(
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

  // Avoid cutting inside an incomplete markdown link like "[Download App](https://..."
  const lastOpenBracket = buffer.lastIndexOf('[');
  const lastCloseParen = buffer.lastIndexOf(')');
  if (lastOpenBracket > lastCloseParen && buffer.length - lastOpenBracket < 220) {
    return null;
  }

  // Avoid cutting inside an unclosed code fence
  const fenceCount = (buffer.match(/```/g) || []).length;
  if (fenceCount % 2 === 1 && buffer.length < 400) {
    return null;
  }

  // 1. Check natural sentence boundary (. ! ? ۔ \n)
  const minSentenceLen = isFirstChunk ? 4 : 18;
  for (let i = minSentenceLen; i < buffer.length; i++) {
    const ch = buffer[i];
    if (ch === '.' || ch === '!' || ch === '?' || ch === '۔' || ch === '\n') {
      if (ch === '.' && i + 1 < buffer.length && /\d/.test(buffer[i + 1])) continue;
      return {
        chunk: buffer.slice(0, i + 1),
        rest: buffer.slice(i + 1),
      };
    }
  }

  // 2. Check clause boundary (, ; : ،) for quick start
  const minClauseLen = isFirstChunk ? 10 : 42;
  for (let i = minClauseLen; i < buffer.length; i++) {
    const ch = buffer[i];
    if (ch === ',' || ch === ';' || ch === ':' || ch === '،') {
      return {
        chunk: buffer.slice(0, i + 1),
        rest: buffer.slice(i + 1),
      };
    }
  }

  // 3. Word-count cutoff so unpunctuated answers still start speaking immediately (<1s)
  const trimmed = buffer.trimStart();
  const words = trimmed.split(/\s+/);
  const maxWords = isFirstChunk ? 4 : 16;
  if (words.length >= maxWords) {
    const lastSpace = buffer.lastIndexOf(' ');
    if (lastSpace >= (isFirstChunk ? 10 : 45)) {
      return {
        chunk: buffer.slice(0, lastSpace),
        rest: buffer.slice(lastSpace + 1),
      };
    }
  }

  return null;
}

interface QueueItem {
  text: string;
  rawText: string;
  voiceName: string;
  lang: string;
  onAudioStart?: (rawText: string, delayMs: number, estimatedDurationMs: number) => void;
}

export class StreamingTTSPlayer {
  private audioCtx: AudioContext | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private activeControllers = new Set<AbortController>();
  private queue: QueueItem[] = [];
  private workerRunning = false;
  private streamClosed = false;
  private sessionId = 0;
  private nextPlayTime = 0;
  private leftoverByte: number | null = null;
  private onFinishCallback: (() => void) | null = null;

  public unlock(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx || this.audioCtx.state === 'closed') {
        try {
          this.audioCtx = new AudioCtx({ sampleRate: 24000 });
        } catch {
          this.audioCtx = new AudioCtx();
        }
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
    } catch {
      // Ignore AudioContext init errors
    }
  }

  public getAudioLeadMs(): number {
    if (!this.audioCtx) return 0;
    return Math.max(0, (this.nextPlayTime - this.audioCtx.currentTime) * 1000);
  }

  public startSession(onFinish?: () => void): number {
    this.stop();
    this.sessionId += 1;
    this.streamClosed = false;
    this.onFinishCallback = onFinish ?? null;
    this.unlock();
    return this.sessionId;
  }

  public enqueue(
    rawText: string,
    voiceName: string,
    lang: string,
    sessionId: number,
    onAudioStart?: (rawText: string, delayMs: number, estimatedDurationMs: number) => void
  ): void {
    if (sessionId !== this.sessionId) return;
    const clean = prepareSpeechText(rawText);
    if (!clean) {
      onAudioStart?.(rawText, 0, 120);
      return;
    }
    this.queue.push({ text: clean, rawText, voiceName, lang, onAudioStart });
    if (!this.workerRunning) {
      void this.processQueue(sessionId);
    }
  }

  /**
   * Direct PCM scheduling for real-time /ws/live audio responses.
   */
  public enqueueLivePcm(base64Chunk: string, sampleRate: number, sessionId: number): number {
    if (sessionId !== this.sessionId) return 0;
    return this.schedulePcmBase64(base64Chunk, sampleRate, sessionId, 0);
  }

  public markStreamComplete(sessionId: number): void {
    if (sessionId !== this.sessionId) return;
    this.streamClosed = true;
    this.checkCompletion(sessionId);
  }

  public stop(): void {
    this.sessionId += 1;
    this.streamClosed = true;
    this.queue = [];
    this.workerRunning = false;
    this.nextPlayTime = 0;
    this.leftoverByte = null;
    this.onFinishCallback = null;

    for (const ctrl of this.activeControllers) {
      ctrl.abort();
    }
    this.activeControllers.clear();

    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped source
      }
    }
    this.activeSources.clear();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private checkCompletion(sessionId: number): void {
    if (sessionId !== this.sessionId) return;
    if (
      this.streamClosed &&
      !this.workerRunning &&
      this.queue.length === 0 &&
      this.activeSources.size === 0
    ) {
      const cb = this.onFinishCallback;
      this.onFinishCallback = null;
      cb?.();
    }
  }

  private async processQueue(sessionId: number): Promise<void> {
    if (this.workerRunning || sessionId !== this.sessionId) return;
    this.workerRunning = true;

    try {
      let isFirstPhrase = true;
      while (this.queue.length > 0 && sessionId === this.sessionId) {
        const item = this.queue.shift()!;
        this.leftoverByte = null;
        await this.streamSinglePhrase(item, sessionId, !isFirstPhrase);
        isFirstPhrase = false;
      }
    } finally {
      if (sessionId === this.sessionId) {
        this.workerRunning = false;
        this.checkCompletion(sessionId);
      }
    }
  }

  private async streamSinglePhrase(
    item: QueueItem,
    sessionId: number,
    addPhrasePause: boolean
  ): Promise<void> {
    if (sessionId !== this.sessionId) return;

    const controller = new AbortController();
    this.activeControllers.add(controller);
    let notifiedTextStart = false;

    const notifyStart = (delayMs: number) => {
      if (notifiedTextStart || sessionId !== this.sessionId) return;
      notifiedTextStart = true;
      const wordCount = Math.max(1, item.text.trim().split(/\s+/).length);
      // Normal speaking pace ~2.6 words/sec (~380ms/word)
      const estDurationMs = Math.max(250, wordCount * 380);
      item.onAudioStart?.(item.rawText, delayMs, estDurationMs);
    };

    try {
      const res = await fetch(apiUrl('/api/audio/tts/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: item.text,
          voiceName: item.voiceName,
          style: 'Calm, clear, natural male normal-paced speaking voice, warm and easy to understand',
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error('Streaming TTS request failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let receivedAnyAudio = false;
      let isFirstChunkOfPhrase = true;

      while (sessionId === this.sessionId) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split('\n\n');
        sseBuffer = blocks.pop() || '';

        for (const block of blocks) {
          if (sessionId !== this.sessionId) break;
          const line = block.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          const parsed = JSON.parse(payloadStr) as { audio?: string; error?: string; sampleRate?: number };
          if (parsed.error) {
            throw new Error(parsed.error);
          }
          if (parsed.audio) {
            receivedAnyAudio = true;
            const pauseSec = isFirstChunkOfPhrase && addPhrasePause ? 0.08 : 0;
            const startDelayMs = this.schedulePcmBase64(
              parsed.audio,
              parsed.sampleRate || 24000,
              sessionId,
              pauseSec
            );
            if (isFirstChunkOfPhrase) {
              notifyStart(startDelayMs);
            }
            isFirstChunkOfPhrase = false;
          }
        }
      }

      if (!receivedAnyAudio && sessionId === this.sessionId) {
        throw new Error('No PCM audio returned.');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError' && sessionId === this.sessionId) {
        notifyStart(0);
        await this.fallbackBrowserSpeak(item.text, item.lang, sessionId);
      }
    } finally {
      this.activeControllers.delete(controller);
    }
  }

  private schedulePcmBase64(
    base64Chunk: string,
    sampleRate: number,
    sessionId: number,
    phrasePauseSec = 0
  ): number {
    if (sessionId !== this.sessionId) return 0;
    this.unlock();
    const ctx = this.audioCtx;
    if (!ctx) return 0;

    const bin = atob(base64Chunk);
    const hasLeftover = this.leftoverByte !== null;
    const totalBytes = bin.length + (hasLeftover ? 1 : 0);
    const usableBytes = totalBytes - (totalBytes % 2);
    if (usableBytes < 2) {
      if (bin.length === 1) {
        this.leftoverByte = bin.charCodeAt(0);
      }
      return 0;
    }

    const bytes = new Uint8Array(usableBytes);
    let writeIdx = 0;
    let readIdx = 0;
    if (hasLeftover) {
      bytes[writeIdx++] = this.leftoverByte!;
      this.leftoverByte = null;
    }
    while (writeIdx < usableBytes) {
      bytes[writeIdx++] = bin.charCodeAt(readIdx++);
    }
    if (readIdx < bin.length) {
      this.leftoverByte = bin.charCodeAt(readIdx);
    }

    const sampleCount = usableBytes / 2;
    const view = new DataView(bytes.buffer);
    const audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = 1.0;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.01, this.nextPlayTime + phrasePauseSec);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      this.checkCompletion(sessionId);
    };
    source.start(startAt);
    return Math.max(0, (startAt - now) * 1000);
  }

  private fallbackBrowserSpeak(text: string, lang: string, sessionId: number): Promise<void> {
    return new Promise((resolve) => {
      if (
        sessionId !== this.sessionId ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        resolve();
        return;
      }
      try {
        const utter = new SpeechSynthesisUtterance(text);
        const hasUrduChars = /[\u0600-\u06FF]/.test(text);
        utter.lang = hasUrduChars ? 'ur-PK' : lang === 'ar' ? 'ar-SA' : 'en-US';
        utter.rate = 0.94;
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      } catch {
        resolve();
      }
    });
  }
}

import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  PhoneOff,
  Volume2,
  Download,
  Copy,
  Check,
  FileAudio,
  Languages,
  AlertCircle,
  Loader2,
  Play,
} from 'lucide-react';
import type { AppLanguage, VoiceOption } from '../types';
import { apiUrl, wsUrl } from '../lib/apiBase';
import { formatMediaPermissionError } from '../lib/mediaPermissions';

interface VoiceStudioProps {
  voiceName: string;
  onChangeVoice: (voice: string) => void;
  language: AppLanguage;
}

function pcmFloatToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export const VoiceStudio: React.FC<VoiceStudioProps> = ({
  voiceName,
  onChangeVoice,
  language,
}) => {
  const [voices, setVoices] = useState<VoiceOption[]>([
    { id: 'achird', displayName: 'Achird', description: 'Natural, warm male voice', languageCode: 'Multilingual' },
    { id: 'Fenrir', displayName: 'Fenrir', description: 'Clear, calm male voice', languageCode: 'Multilingual' },
    { id: 'Charon', displayName: 'Charon', description: 'Deep, calm authoritative voice', languageCode: 'Multilingual' },
    { id: 'Puck', displayName: 'Puck', description: 'Bright conversational male voice', languageCode: 'Multilingual' },
    { id: 'Kore', displayName: 'Kore', description: 'Warm, articulate balanced voice', languageCode: 'Multilingual' },
    { id: 'Zephyr', displayName: 'Zephyr', description: 'Crisp, modern assistant voice', languageCode: 'Multilingual' },
  ]);

  // Live Conversation State
  const [liveMode, setLiveMode] = useState<'assistant' | 'translate'>('assistant');
  const [targetLang, setTargetLang] = useState('ur');
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'active'>('idle');
  const [liveTranscripts, setLiveTranscripts] = useState<Array<{ who: 'you' | 'ai'; text: string }>>([]);
  const [liveError, setLiveError] = useState<string | null>(null);

  // TTS State
  const [ttsText, setTtsText] = useState('');
  const [ttsStyle, setTtsStyle] = useState('');
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  // STT State
  const [sttRecording, setSttRecording] = useState(false);
  const [sttLoading, setSttLoading] = useState(false);
  const [sttResult, setSttResult] = useState('');
  const [sttCopied, setSttCopied] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const sttRecorderRef = useRef<MediaRecorder | null>(null);
  const sttChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    fetch(apiUrl('/api/audio/voices'))
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.voices) && d.voices.length > 0) {
          setVoices(d.voices);
        }
      })
      .catch(() => {});

    return () => {
      stopLiveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopLiveSession = () => {
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    try {
      inputCtxRef.current?.close();
    } catch {
      // ignore
    }
    inputCtxRef.current = null;

    activeSourcesRef.current.forEach((s) => {
      try {
        s.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current = [];

    try {
      outputCtxRef.current?.close();
    } catch {
      // ignore
    }
    outputCtxRef.current = null;
    nextStartTimeRef.current = 0;
    setLiveStatus('idle');
  };

  const startLiveSession = async () => {
    setLiveError(null);
    setLiveStatus('connecting');
    setLiveTranscripts([]);

    if (!navigator.mediaDevices?.getUserMedia) {
      setLiveError(formatMediaPermissionError(null, 'microphone'));
      setLiveStatus('idle');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
    } catch (err) {
      setLiveError(formatMediaPermissionError(err, 'microphone'));
      setLiveStatus('idle');
      return;
    }

    try {

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      void inputCtx.resume().catch(() => {});
      void outputCtx.resume().catch(() => {});
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const params = new URLSearchParams({
        voice: voiceName,
        lang: language,
        mode: liveMode,
        targetLang,
      });
      const ws = new WebSocket(wsUrl(`/ws/live?${params.toString()}`));
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.error) {
          setLiveError(msg.error);
          stopLiveSession();
          return;
        }
        if (msg.ready) {
          setLiveStatus('active');
          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          source.connect(processor);
          processor.connect(inputCtx.destination);
          processor.onaudioprocess = (e) => {
            if (ws.readyState === WebSocket.OPEN) {
              const base64 = pcmFloatToBase64(e.inputBuffer.getChannelData(0));
              ws.send(JSON.stringify({ audio: base64 }));
            }
          };
        }
        if (msg.inputTranscript) {
          setLiveTranscripts((prev) => [...prev.slice(-20), { who: 'you', text: msg.inputTranscript }]);
        }
        if (msg.outputTranscript) {
          setLiveTranscripts((prev) => [...prev.slice(-20), { who: 'ai', text: msg.outputTranscript }]);
        }
        if (msg.interrupted) {
          activeSourcesRef.current.forEach((s) => {
            try {
              s.stop();
            } catch {
              // ignore
            }
          });
          activeSourcesRef.current = [];
          nextStartTimeRef.current = outputCtx.currentTime;
        }
        if (msg.audio && outputCtxRef.current) {
          const floatSamples = base64PcmToFloat32(msg.audio);
          const buf = outputCtxRef.current.createBuffer(1, floatSamples.length, 24000);
          buf.getChannelData(0).set(floatSamples);
          const node = outputCtxRef.current.createBufferSource();
          node.buffer = buf;
          node.connect(outputCtxRef.current.destination);
          const startAt = Math.max(nextStartTimeRef.current, outputCtxRef.current.currentTime);
          node.start(startAt);
          nextStartTimeRef.current = startAt + buf.duration;
          activeSourcesRef.current.push(node);
        }
      };

      ws.onerror = () => {
        setLiveError('Live voice WebSocket connection failed.');
        stopLiveSession();
      };

      ws.onclose = () => {
        if (liveStatus !== 'idle') {
          stopLiveSession();
        }
      };
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Unable to start live voice session.');
      stopLiveSession();
    }
  };

  const handleGenerateTts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ttsText.trim() || ttsLoading) return;
    setTtsLoading(true);
    setTtsError(null);
    try {
      const res = await fetch(apiUrl('/api/audio/tts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: ttsText.trim(),
          voiceName,
          style: ttsStyle.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to synthesize speech.');
      setTtsAudioUrl(data.audioDataUrl);
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'TTS request failed.');
    } finally {
      setTtsLoading(false);
    }
  };

  const handleToggleSttRecord = async () => {
    if (sttRecording) {
      sttRecorderRef.current?.stop();
      setSttRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setLiveError(formatMediaPermissionError(null, 'microphone'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      sttChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) sttChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(sttChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        await transcribeBlob(blob);
      };
      sttRecorderRef.current = recorder;
      recorder.start();
      setSttRecording(true);
    } catch (err) {
      setLiveError(formatMediaPermissionError(err, 'microphone'));
    }
  };

  const handleUploadAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await transcribeBlob(file);
    e.target.value = '';
  };

  const transcribeBlob = async (blob: Blob) => {
    setSttLoading(true);
    try {
      const base64Audio = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.readAsDataURL(blob);
      });
      const res = await fetch(apiUrl('/api/audio/transcribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType: blob.type || 'audio/webm',
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transcription failed');
      setSttResult(data.text || '');
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to transcribe audio.');
    } finally {
      setSttLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
              AI Voice Studio
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Real-time voice conversations, speech-to-text transcription, and multilingual text-to-speech.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Voice</label>
            <select
              value={voiceName}
              onChange={(e) => onChangeVoice(e.target.value)}
              className="h-10 px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {voices.slice(0, 8).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {liveError && (
          <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{liveError}</span>
          </div>
        )}

        {/* Live Voice Conversation Card */}
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 sm:p-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-5 flex flex-col items-center text-center space-y-5">
              {/* Acoustic Ring SVG */}
              <div className="relative w-44 h-44 flex items-center justify-center">
                <svg viewBox="0 0 180 180" className="w-full h-full" aria-hidden="true">
                  <circle cx="90" cy="90" r="82" className="stroke-slate-200 dark:stroke-slate-800 fill-none" strokeWidth="1.5" />
                  <circle
                    cx="90"
                    cy="90"
                    r="64"
                    className={`fill-none transition-all duration-300 ${
                      liveStatus === 'active' ? 'stroke-blue-500' : 'stroke-slate-300 dark:stroke-slate-700'
                    }`}
                    strokeWidth="2.5"
                    strokeDasharray="10 6"
                  />
                  <circle
                    cx="90"
                    cy="90"
                    r="46"
                    className={`${
                      liveStatus === 'active' ? 'fill-blue-600/15 stroke-blue-500' : 'fill-slate-200/50 dark:fill-slate-800/40 stroke-slate-300 dark:stroke-slate-700'
                    }`}
                    strokeWidth="2"
                  />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center">
                  {liveStatus === 'connecting' ? (
                    <Loader2 className="w-9 h-9 animate-spin text-blue-600 dark:text-blue-400" />
                  ) : liveStatus === 'active' ? (
                    <Volume2 className="w-9 h-9 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <Mic className="w-9 h-9 text-slate-600 dark:text-slate-300" />
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                  {liveStatus === 'active'
                    ? 'Live Voice Connected'
                    : liveStatus === 'connecting'
                      ? 'Connecting to QAZI Live...'
                      : 'Real-Time AI Voice'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Speak naturally in English, Urdu, or Arabic with zero-button turn taking.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setLiveMode('assistant')}
                  disabled={liveStatus !== 'idle'}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    liveMode === 'assistant'
                      ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Voice Assistant
                </button>
                <button
                  type="button"
                  onClick={() => setLiveMode('translate')}
                  disabled={liveStatus !== 'idle'}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    liveMode === 'translate'
                      ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  Live Translator
                </button>
              </div>

              {liveMode === 'translate' && (
                <select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  disabled={liveStatus !== 'idle'}
                  className="h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                >
                  <option value="ur">Translate speech to Urdu (اردو)</option>
                  <option value="ar">Translate speech to Arabic (العربية)</option>
                  <option value="en">Translate speech to English</option>
                  <option value="es">Translate speech to Spanish</option>
                  <option value="fr">Translate speech to French</option>
                </select>
              )}

              {liveStatus === 'idle' ? (
                <button
                  type="button"
                  onClick={startLiveSession}
                  className="h-11 px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <Mic className="w-4 h-4" />
                  <span>Start Live Conversation</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopLiveSession}
                  className="h-11 px-6 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>End Call</span>
                </button>
              )}
            </div>

            <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-4 h-72 overflow-y-auto space-y-3">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-100 dark:border-slate-800">
                Live Voice Transcript
              </div>
              {liveTranscripts.length === 0 ? (
                <p className="text-xs text-slate-400 pt-16 text-center">
                  Start the live session and speak into your microphone to see real-time speech transcripts here.
                </p>
              ) : (
                liveTranscripts.map((t, idx) => (
                  <div key={idx} className={`flex ${t.who === 'you' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      dir="auto"
                      className={`max-w-[85%] px-3 py-2 rounded-xl text-xs leading-relaxed ${
                        t.who === 'you'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {t.text}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Bottom 2-Column Split: Text-to-Speech + Speech-to-Text */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Text-to-Speech */}
          <form
            onSubmit={handleGenerateTts}
            className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                Text-to-Speech Synthesis
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Convert English, Urdu, or Arabic text into natural WAV voice audio.
              </p>
            </div>

            <textarea
              dir="auto"
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              rows={4}
              placeholder="Enter text in English, اردو, or العربية to speak aloud..."
              className="w-full p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />

            <input
              type="text"
              value={ttsStyle}
              onChange={(e) => setTtsStyle(e.target.value)}
              placeholder="Optional delivery style (e.g., Calm news anchor, Warm storyteller)"
              className="w-full h-10 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />

            {ttsError && <p className="text-xs text-red-600 dark:text-red-400">{ttsError}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={ttsLoading || !ttsText.trim()}
                className="h-11 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                {ttsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>{ttsLoading ? 'Synthesizing...' : 'Generate Speech'}</span>
              </button>
              {ttsAudioUrl && (
                <a
                  href={ttsAudioUrl}
                  download={`qazi-voice-${voiceName.toLowerCase()}.wav`}
                  className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Download className="w-4 h-4" />
                  <span>Download WAV</span>
                </a>
              )}
            </div>

            {ttsAudioUrl && <audio controls src={ttsAudioUrl} className="w-full mt-2" />}
          </form>

          {/* Speech-to-Text */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                Speech-to-Text Transcription
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Record from your microphone or upload an audio clip for multilingual transcription.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleToggleSttRecord}
                disabled={sttLoading}
                className={`h-11 px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors ${
                  sttRecording
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-950 dark:bg-white text-white dark:text-slate-950 hover:opacity-90'
                }`}
              >
                <Mic className="w-4 h-4" />
                <span>{sttRecording ? 'Stop & Transcribe' : 'Record Microphone'}</span>
              </button>

              <label className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                <FileAudio className="w-4 h-4" />
                <span>Upload Audio</span>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={handleUploadAudioFile}
                  className="hidden"
                />
              </label>
            </div>

            <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 min-h-[140px]">
              {sttLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 py-8 justify-center">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                  <span>Transcribing audio with Gemini...</span>
                </div>
              ) : sttResult ? (
                <p dir="auto" className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {sttResult}
                </p>
              ) : (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Transcribed text will appear here.
                </p>
              )}
            </div>

            {sttResult && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(sttResult);
                  setSttCopied(true);
                  setTimeout(() => setSttCopied(false), 1800);
                }}
                className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200"
              >
                {sttCopied ? <Check className="w-3.5 h-3.5 text-blue-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{sttCopied ? 'Copied' : 'Copy Transcript'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

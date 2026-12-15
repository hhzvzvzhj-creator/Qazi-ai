import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, Mic, Loader2 } from 'lucide-react';

interface VoiceMessageBubbleProps {
  audioDataUrl: string;
  durationSec?: number;
  waveform?: number[];
  transcript?: string;
  isTranscribing?: boolean;
}

const DEFAULT_WAVEFORM = [
  0.28, 0.45, 0.72, 0.54, 0.88, 0.65, 0.42, 0.78, 0.92, 0.6, 0.38, 0.68,
  0.84, 0.52, 0.35, 0.74, 0.86, 0.58, 0.44, 0.7, 0.5, 0.32, 0.48, 0.3,
];

export function formatVoiceTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// Keep at most one voice note playing at a time across the chat feed
let activeAudioInstance: HTMLAudioElement | null = null;
let activePauseCallback: (() => void) | null = null;

export const VoiceMessageBubble: React.FC<VoiceMessageBubbleProps> = ({
  audioDataUrl,
  durationSec = 0,
  waveform,
  transcript,
  isTranscribing = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [resolvedDuration, setResolvedDuration] = useState(durationSec > 0 ? durationSec : 0);

  const bars = useMemo(() => {
    if (Array.isArray(waveform) && waveform.length >= 8) {
      return waveform.slice(0, 28).map((v) => Math.max(0.18, Math.min(1, v)));
    }
    return DEFAULT_WAVEFORM;
  }, [waveform]);

  useEffect(() => {
    const audio = new Audio(audioDataUrl);
    audio.preload = 'metadata';
    audioRef.current = audio;

    const handleLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setResolvedDuration(audio.duration);
      }
    };
    const handleTimeUpdate = () => {
      setCurrentSec(audio.currentTime || 0);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setResolvedDuration(audio.duration);
      }
    };
    const handleEnded = () => {
      setPlaying(false);
      setCurrentSec(0);
      if (activeAudioInstance === audio) {
        activeAudioInstance = null;
        activePauseCallback = null;
      }
    };
    const handlePause = () => {
      setPlaying(false);
    };

    audio.addEventListener('loadedmetadata', handleLoaded);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('pause', handlePause);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoaded);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('pause', handlePause);
      if (activeAudioInstance === audio) {
        activeAudioInstance = null;
        activePauseCallback = null;
      }
    };
  }, [audioDataUrl]);

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }

    if (activeAudioInstance && activeAudioInstance !== audio) {
      activeAudioInstance.pause();
      activePauseCallback?.();
    }

    activeAudioInstance = audio;
    activePauseCallback = () => setPlaying(false);

    try {
      await audio.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  };

  const handleSeek = (barIndex: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const total = resolvedDuration || durationSec;
    if (total <= 0) return;
    const ratio = (barIndex + 0.5) / bars.length;
    audio.currentTime = ratio * total;
    setCurrentSec(audio.currentTime);
  };

  const totalSec = resolvedDuration > 0 ? resolvedDuration : durationSec;
  const progress = totalSec > 0 ? Math.min(1, currentSec / totalSec) : 0;

  return (
    <div className="min-w-[230px] sm:min-w-[270px] space-y-2">
      <div className="flex items-center gap-3">
        {/* Circular Play / Pause Button */}
        <button
          type="button"
          onClick={togglePlayback}
          aria-label={playing ? 'Pause voice message' : 'Play voice message'}
          className="w-11 h-11 rounded-full bg-white/20 hover:bg-white/30 active:scale-95 text-white flex items-center justify-center transition-all shrink-0 shadow-sm"
        >
          {playing ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current translate-x-0.5" />
          )}
        </button>

        {/* Interactive Waveform & Timer */}
        <div className="flex-1 min-w-0 space-y-1.5">
          <div
            className="flex items-center gap-[3px] h-7 cursor-pointer"
            role="slider"
            aria-label="Voice message waveform"
            aria-valuemin={0}
            aria-valuemax={Math.round(totalSec)}
            aria-valuenow={Math.round(currentSec)}
          >
            {bars.map((amp, idx) => {
              const barRatio = (idx + 1) / bars.length;
              const isPlayed = progress > 0 && barRatio <= progress + 0.02;
              const heightPct = Math.round(amp * 100);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSeek(idx)}
                  aria-label={`Seek to ${Math.round(barRatio * 100)}%`}
                  className="flex-1 h-full flex items-center justify-center group"
                >
                  <span
                    style={{ height: `${heightPct}%` }}
                    className={`w-full rounded-full transition-colors ${
                      isPlayed
                        ? 'bg-white'
                        : 'bg-white/40 group-hover:bg-white/65'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[11px] text-white/80 font-mono tabular-nums">
            <span>{playing || currentSec > 0 ? formatVoiceTime(currentSec) : formatVoiceTime(totalSec)}</span>
            <span className="inline-flex items-center gap-1 text-[10px] font-sans text-white/75">
              <Mic className="w-3 h-3" />
              <span>Voice</span>
            </span>
          </div>
        </div>
      </div>

      {/* Voice-to-Text Transcript */}
      {(isTranscribing || transcript) && (
        <div className="pt-2 border-t border-white/15 text-[13px] leading-snug text-white/95">
          {isTranscribing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-white/80">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Converting voice to text...</span>
            </span>
          ) : (
            <p dir="auto" className="whitespace-pre-wrap">{transcript}</p>
          )}
        </div>
      )}
    </div>
  );
};

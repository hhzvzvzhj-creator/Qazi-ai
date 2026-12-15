import React, { useState } from 'react';
import { Video, Upload, Download, AlertCircle, Loader2, Info, Film } from 'lucide-react';
import { useFirebase, makeSafeId } from '../contexts/FirebaseContext';
import { apiUrl } from '../lib/apiBase';

export const VideoStudio: React.FC = () => {
  const { user, isVerified, saveStudioItemDoc } = useFirebase();
  const [mode, setMode] = useState<'text-to-video' | 'image-to-video'>('text-to-video');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState('5s');
  const [resolution, setResolution] = useState<'360p' | '720p' | '1080p'>('720p');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState('image/png');
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageMime(file.type || 'image/png');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setImagePreview(dataUrl);
      setImageBase64(dataUrl.split(',')[1] || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleGenerateVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    if (mode === 'image-to-video' && !imageBase64) {
      setError('Please upload a starting frame image for Image-to-Video.');
      return;
    }

    setLoading(true);
    setError(null);
    setVideoUrl(null);
    setProgressStage('Submitting job to Gemini Omni Flash (Veo)...');

    const timer1 = setTimeout(() => setProgressStage('Rendering video frames and motion physics...'), 4000);
    const timer2 = setTimeout(() => setProgressStage('Encoding MP4 stream...'), 12000);

    try {
      const res = await fetch(apiUrl('/api/video/generate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          aspectRatio,
          duration,
          resolution,
          ...(mode === 'image-to-video' && imageBase64 ? { base64Image: imageBase64, mimeType: imageMime } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Video generation failed.');
      setVideoUrl(data.videoUrl);

      if (user && isVerified) {
        await saveStudioItemDoc({
          id: makeSafeId('vid'),
          ownerId: user.uid,
          kind: 'video',
          title: prompt.trim().slice(0, 80),
          prompt: prompt.trim(),
          style: `${resolution} · ${duration} · ${aspectRatio}`,
          outputPreview: 'Video generated via Gemini Omni Flash',
        }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate video.');
    } finally {
      clearTimeout(timer1);
      clearTimeout(timer2);
      setLoading(false);
      setProgressStage('');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
              AI Video Studio
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Create cinematic clips from text prompts or animate reference images with Gemini Omni Flash.
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 shrink-0">
            <button
              type="button"
              onClick={() => setMode('text-to-video')}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'text-to-video'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Text-to-Video
            </button>
            <button
              type="button"
              onClick={() => setMode('image-to-video')}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'image-to-video'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Image-to-Video
            </button>
          </div>
        </div>

        {/* Model Availability Info */}
        <div className="flex items-start gap-3 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] text-xs text-slate-600 dark:text-slate-300">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <p>
            Video generation uses <code className="font-mono">gemini-omni-1.2-flash</code> on the server. Availability depends on your Gemini API key tier and quota; any API error is shown directly below.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleGenerateVideo}
            className="lg:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4 h-fit"
          >
            {mode === 'image-to-video' && (
              <div>
                <label className="w-full h-28 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 flex flex-col items-center justify-center gap-1.5 cursor-pointer bg-white dark:bg-slate-900/60 overflow-hidden">
                  {imagePreview ? (
                    <img src={imagePreview} alt="Starting frame" className="w-full h-full object-cover" />
                  ) : (
                    <>
                      <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Upload Starting Image
                      </span>
                    </>
                  )}
                  <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                </label>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Motion & Scene Prompt
              </label>
              <textarea
                dir="auto"
                required
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe camera movement, subject motion, lighting, and atmosphere..."
                className="w-full p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Aspect</label>
                <select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16')}
                  className="w-full h-10 px-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Duration</label>
                <select
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
                >
                  <option value="3s">3s</option>
                  <option value="5s">5s</option>
                  <option value="10s">10s</option>
                  <option value="15s">15s</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Resolution</label>
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as '360p' | '720p' | '1080p')}
                  className="w-full h-10 px-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
                >
                  <option value="360p">360p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !prompt.trim()}
              className="w-full h-11 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
              <span>{loading ? 'Generating Video...' : 'Generate Video'}</span>
            </button>
          </form>

          <div className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 flex flex-col items-center justify-center min-h-[380px]">
            {loading ? (
              <div className="text-center space-y-3 max-w-xs">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
                <p className="text-sm font-medium text-slate-900 dark:text-white">{progressStage}</p>
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full w-2/3 bg-blue-600 rounded-full animate-pulse" />
                </div>
              </div>
            ) : videoUrl ? (
              <div className="w-full space-y-4">
                <video
                  src={videoUrl}
                  controls
                  autoPlay
                  loop
                  className="w-full max-h-[420px] rounded-2xl bg-black"
                />
                <div className="flex justify-end">
                  <a
                    href={videoUrl}
                    download="qazi-ai-video.mp4"
                    className="h-10 px-4 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download MP4</span>
                  </a>
                </div>
              </div>
            ) : (
              <div className="text-center space-y-2 max-w-xs">
                <div className="w-12 h-12 rounded-2xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-500">
                  <Film className="w-6 h-6" />
                </div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Video Preview</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Generated MP4 videos will preview and download directly here.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Download,
  Wand2,
  Eraser,
  SlidersHorizontal,
  ScanEye,
  AlertCircle,
  Loader2,
  Info,
} from 'lucide-react';
import { useFirebase, makeSafeId } from '../contexts/FirebaseContext';
import { apiUrl } from '../lib/apiBase';
import { MarkdownRenderer } from './MarkdownRenderer';

const IMAGE_STYLES = [
  'Photorealistic',
  'Minimalist Editorial',
  '3D Architectural',
  'Digital Illustration',
  'Studio Product',
  'Islamic Geometric Art',
];

const ASPECT_RATIOS = ['1:1', '4:3', '16:9', '9:16', '3:4'] as const;

export const ImageStudio: React.FC = () => {
  const { user, isVerified, saveStudioItemDoc } = useFirebase();
  const [tab, setTab] = useState<'generate' | 'edit'>('generate');

  // Generate State
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('Photorealistic');
  const [aspectRatio, setAspectRatio] = useState<(typeof ASPECT_RATIOS)[number]>('1:1');
  const [quality, setQuality] = useState<'standard' | 'hd'>('standard');
  const [genLoading, setGenLoading] = useState(false);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  // Edit / Analyze State
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [uploadedBase64, setUploadedBase64] = useState<string | null>(null);
  const [uploadedMime, setUploadedMime] = useState<string>('image/png');
  const [editInstruction, setEditInstruction] = useState('');
  const [editMode, setEditMode] = useState<'edit' | 'remove-bg' | 'enhance'>('edit');
  const [editLoading, setEditLoading] = useState(false);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  // Vision Analysis (Works on standard Gemini key!)
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisText, setAnalysisText] = useState<string | null>(null);

  // Client-Side Photo Lab Adjustments
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturate, setSaturate] = useState(100);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || genLoading) return;
    setGenLoading(true);
    setGenError(null);
    try {
      const res = await fetch(apiUrl('/api/image/generate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), style, aspectRatio, quality }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image generation failed.');
      setGeneratedUrl(data.imageUrl);
      if (user && isVerified) {
        await saveStudioItemDoc({
          id: makeSafeId('img'),
          ownerId: user.uid,
          kind: 'image',
          title: prompt.trim().slice(0, 80),
          prompt: prompt.trim(),
          style,
          outputPreview: `Generated ${aspectRatio} image (${data.model || 'gemini'})`,
        }).catch(() => {});
      }
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Unable to generate image.');
    } finally {
      setGenLoading(false);
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedMime(file.type || 'image/png');
    setEditedUrl(null);
    setAnalysisText(null);
    setEditError(null);
    setBrightness(100);
    setContrast(100);
    setSaturate(100);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setUploadedPreview(dataUrl);
      setUploadedBase64(dataUrl.split(',')[1] || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAiEdit = async (targetMode: 'edit' | 'remove-bg' | 'enhance') => {
    if (!uploadedBase64 || editLoading) return;
    if (targetMode === 'edit' && !editInstruction.trim()) {
      setEditError('Please describe the edit you want to apply.');
      return;
    }
    setEditMode(targetMode);
    setEditLoading(true);
    setEditError(null);
    try {
      const res = await fetch(apiUrl('/api/image/edit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Image: uploadedBase64,
          mimeType: uploadedMime,
          instruction: editInstruction.trim(),
          mode: targetMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI photo editing failed.');
      setEditedUrl(data.imageUrl);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'AI photo editing failed.');
    } finally {
      setEditLoading(false);
    }
  };

  const handleAnalyzeImage = async () => {
    if (!uploadedBase64 || analysisLoading) return;
    setAnalysisLoading(true);
    setEditError(null);
    try {
      const res = await fetch(apiUrl('/api/image/analyze'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Image: uploadedBase64,
          mimeType: uploadedMime,
          prompt: editInstruction.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image analysis failed.');
      setAnalysisText(data.analysis);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Image analysis failed.');
    } finally {
      setAnalysisLoading(false);
    }
  };

  useEffect(() => {
    if (!uploadedPreview || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturate}%)`;
      ctx.drawImage(img, 0, 0);
    };
    img.src = uploadedPreview;
  }, [uploadedPreview, brightness, contrast, saturate]);

  const downloadAdjustedPhoto = () => {
    if (!canvasRef.current) return;
    const url = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qazi-edited-photo.png';
    a.click();
  };

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Studio Header Banner */}
        <div className="relative rounded-3xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-white min-h-[160px] flex items-end">
          <img
            src="/src/assets/images/qazi_studio_banner_1796659560761.jpg"
            alt="QAZI AI Studio optics and slate studio surface"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/65 to-transparent" />
          <div className="relative z-10 p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4 w-full">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold">AI Image Studio</h1>
              <p className="text-sm text-slate-300 mt-1">
                Generate artwork, edit photos, remove backgrounds, enhance details, or inspect images with Gemini Vision.
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-white/10 backdrop-blur-md shrink-0">
              <button
                type="button"
                onClick={() => setTab('generate')}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'generate' ? 'bg-blue-600 text-white' : 'text-slate-200 hover:text-white'
                }`}
              >
                Text-to-Image
              </button>
              <button
                type="button"
                onClick={() => setTab('edit')}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'edit' ? 'bg-blue-600 text-white' : 'text-slate-200 hover:text-white'
                }`}
              >
                Photo Editor & Vision
              </button>
            </div>
          </div>
        </div>

        {/* Studio Capability Info */}
        <div className="flex items-start gap-3 p-4 rounded-2xl border border-blue-500/25 bg-blue-500/5 text-xs text-slate-700 dark:text-slate-300">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <p>
            Generative image synthesis and AI background removal depend on model availability on your connected Gemini key. Photo Lab adjustments and Gemini Vision Inspection run directly on your active key.
          </p>
        </div>

        {tab === 'generate' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleGenerate}
              className="lg:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4 h-fit"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Image Prompt
                </label>
                <textarea
                  dir="auto"
                  rows={4}
                  required
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe the scene, lighting, subject, and composition..."
                  className="w-full p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Style Preset
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {IMAGE_STYLES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStyle(s)}
                      className={`px-3 py-2 rounded-xl text-xs font-medium border text-left truncate transition-colors ${
                        style === s
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Aspect Ratio
                  </label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as (typeof ASPECT_RATIOS)[number])}
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
                  >
                    {ASPECT_RATIOS.map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Quality Tier
                  </label>
                  <select
                    value={quality}
                    onChange={(e) => setQuality(e.target.value as 'standard' | 'hd')}
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
                  >
                    <option value="standard">Fast (Flash Image)</option>
                    <option value="hd">HD (Nano Banana 2.1)</option>
                  </select>
                </div>
              </div>

              {genError && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{genError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={genLoading || !prompt.trim()}
                className="w-full h-11 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                {genLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
                <span>{genLoading ? 'Generating Image...' : 'Generate Image'}</span>
              </button>
            </form>

            <div className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 flex flex-col items-center justify-center min-h-[380px]">
              {generatedUrl ? (
                <div className="w-full space-y-4">
                  <img
                    src={generatedUrl}
                    alt={prompt}
                    className="w-full max-h-[460px] object-contain rounded-2xl bg-slate-950"
                  />
                  <div className="flex justify-end">
                    <a
                      href={generatedUrl}
                      download="qazi-ai-generated.png"
                      className="h-10 px-4 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download Image</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="text-center space-y-2 max-w-xs">
                  <div className="w-12 h-12 rounded-2xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-500">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Generated artwork preview
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter a prompt and style to create an image with Gemini Image models.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4 h-fit">
              <label className="w-full h-28 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors bg-white dark:bg-slate-900/60">
                <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {uploadedPreview ? 'Replace Uploaded Photo' : 'Upload Photo (PNG, JPG, WebP)'}
                </span>
                <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  AI Instruction / Question
                </label>
                <textarea
                  rows={3}
                  value={editInstruction}
                  onChange={(e) => setEditInstruction(e.target.value)}
                  placeholder="Describe an edit (e.g., change sky to golden hour) or question for Vision analysis..."
                  className="w-full p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!uploadedBase64 || editLoading}
                  onClick={() => handleAiEdit('edit')}
                  className="h-10 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>AI Edit</span>
                </button>
                <button
                  type="button"
                  disabled={!uploadedBase64 || editLoading}
                  onClick={() => handleAiEdit('remove-bg')}
                  className="h-10 px-3 rounded-xl bg-slate-900 dark:bg-white disabled:opacity-40 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Remove BG</span>
                </button>
                <button
                  type="button"
                  disabled={!uploadedBase64 || editLoading}
                  onClick={() => handleAiEdit('enhance')}
                  className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>AI Enhance</span>
                </button>
                <button
                  type="button"
                  disabled={!uploadedBase64 || analysisLoading}
                  onClick={handleAnalyzeImage}
                  className="h-10 px-3 rounded-xl border border-blue-500/40 bg-blue-500/10 disabled:opacity-40 text-blue-700 dark:text-blue-300 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  {analysisLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanEye className="w-3.5 h-3.5" />}
                  <span>Vision Inspect</span>
                </button>
              </div>

              {uploadedPreview && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>Photo Lab Adjustments</span>
                    <button
                      type="button"
                      onClick={downloadAdjustedPhoto}
                      className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Export PNG
                    </button>
                  </div>
                  <label className="block text-[11px] text-slate-500">
                    Brightness ({brightness}%)
                    <input
                      type="range"
                      min={50}
                      max={150}
                      value={brightness}
                      onChange={(e) => setBrightness(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="block text-[11px] text-slate-500">
                    Contrast ({contrast}%)
                    <input
                      type="range"
                      min={50}
                      max={160}
                      value={contrast}
                      onChange={(e) => setContrast(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="block text-[11px] text-slate-500">
                    Saturation ({saturate}%)
                    <input
                      type="range"
                      min={0}
                      max={200}
                      value={saturate}
                      onChange={(e) => setSaturate(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </label>
                </div>
              )}

              {editError && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
              {editLoading && (
                <div className="flex items-center gap-2 text-xs text-blue-600 dark:text-blue-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Processing {editMode} with Gemini...</span>
                </div>
              )}

              {editedUrl ? (
                <div className="space-y-3">
                  <img src={editedUrl} alt="AI edited result" className="w-full max-h-[400px] object-contain rounded-2xl bg-slate-950" />
                  <div className="flex justify-end">
                    <a
                      href={editedUrl}
                      download="qazi-ai-edited.png"
                      className="h-10 px-4 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download AI Result</span>
                    </a>
                  </div>
                </div>
              ) : uploadedPreview ? (
                <div className="space-y-3">
                  <canvas
                    ref={canvasRef}
                    className="w-full max-h-[380px] object-contain rounded-2xl bg-slate-950 mx-auto"
                  />
                </div>
              ) : (
                <div className="h-72 flex flex-col items-center justify-center text-center space-y-2">
                  <Upload className="w-7 h-7 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Upload a photo to edit, enhance, or analyze
                  </p>
                </div>
              )}

              {analysisText && (
                <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                  <div className="text-xs font-semibold text-blue-600 dark:text-blue-400 mb-2">
                    Gemini Vision Analysis
                  </div>
                  <MarkdownRenderer content={analysisText} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

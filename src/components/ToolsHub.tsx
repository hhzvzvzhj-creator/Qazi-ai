import React, { useEffect, useMemo, useState } from 'react';
import {
  Languages,
  PenTool,
  GraduationCap,
  Calculator,
  Code2,
  Briefcase,
  BookOpen,
  Mail,
  FileSpreadsheet,
  FileSearch,
  HelpCircle,
  Sparkles,
  Wrench,
  ArrowLeft,
  Send,
  Paperclip,
  Copy,
  Check,
  Download,
  Volume2,
  Loader2,
  AlertCircle,
  X,
} from 'lucide-react';
import type { AiToolDefinition, AppLanguage, ChatAttachment, CustomToolConfig } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { useFirebase, makeSafeId } from '../contexts/FirebaseContext';
import { apiUrl } from '../lib/apiBase';
import { getMemoryPromptStrings } from '../lib/memoryStore';
import { BUILT_IN_HUB_TOOLS } from '../lib/toolsCatalog';

const TOOL_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  translator: Languages,
  writer: PenTool,
  homework: GraduationCap,
  math: Calculator,
  coding: Code2,
  business: Briefcase,
  story: BookOpen,
  email: Mail,
  summarizer: FileSpreadsheet,
  document: FileSearch,
  qa: HelpCircle,
  learning: Sparkles,
};

const CATEGORIES = ['All', 'Language', 'Writing', 'Education', 'Productivity', 'Engineering'] as const;

interface ToolsHubProps {
  language: AppLanguage;
  voiceName: string;
  customTools: CustomToolConfig[];
  deletedToolIds: string[];
  initialToolId?: string | null;
  onClearInitialTool?: () => void;
}

export const ToolsHub: React.FC<ToolsHubProps> = ({
  language,
  voiceName,
  customTools,
  deletedToolIds,
  initialToolId,
  onClearInitialTool,
}) => {
  const { user, isVerified, saveStudioItemDoc } = useFirebase();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [selectedToolId, setSelectedToolId] = useState<string | null>(initialToolId ?? null);
  const [toolInput, setToolInput] = useState('');
  const [selectedOption, setSelectedOption] = useState('');
  const [attachment, setAttachment] = useState<ChatAttachment | null>(null);
  const [output, setOutput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const allTools: Array<AiToolDefinition & { icon: React.ComponentType<{ className?: string }> }> = useMemo(() => {
    const merged: AiToolDefinition[] = [
      ...customTools,
      ...BUILT_IN_HUB_TOOLS.filter((t) => !deletedToolIds.includes(t.id)),
    ];
    return merged.map((tool) => ({
      ...tool,
      icon: TOOL_ICON_MAP[tool.id] || Wrench,
    }));
  }, [customTools, deletedToolIds]);

  useEffect(() => {
    if (initialToolId) {
      setSelectedToolId(initialToolId);
      setToolInput('');
      setAttachment(null);
      setOutput('');
      setError(null);
      onClearInitialTool?.();
    }
  }, [initialToolId, onClearInitialTool]);

  useEffect(() => {
    if (selectedToolId && !allTools.some((t) => t.id === selectedToolId)) {
      setSelectedToolId(null);
    }
  }, [allTools, selectedToolId]);

  const selectedTool = allTools.find((t) => t.id === selectedToolId) || null;
  const visibleTools = category === 'All' ? allTools : allTools.filter((t) => t.category === category);

  const handleOpenTool = (tool: (typeof allTools)[number]) => {
    setSelectedToolId(tool.id);
    setSelectedOption(tool.options?.choices[0] || '');
    setToolInput('');
    setAttachment(null);
    setOutput('');
    setError(null);
  };

  const handleAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/') || file.type === 'application/pdf') {
      const base64Data = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
        r.readAsDataURL(file);
      });
      setAttachment({ name: file.name, mimeType: file.type, base64Data });
    } else {
      const textContent = await file.text();
      setAttachment({ name: file.name, mimeType: file.type || 'text/plain', textContent: textContent.slice(0, 40000) });
    }
    e.target.value = '';
  };

  const handleRunTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTool || (!toolInput.trim() && !attachment) || loading) return;

    setLoading(true);
    setError(null);
    setOutput('');
    const optionPrefix = selectedOption ? `[Mode / Preference: ${selectedOption}]\n` : '';
    const prompt = `${optionPrefix}${toolInput.trim() || `Analyze attached file: ${attachment?.name}`}`;

    let accumulated = '';
    try {
      const res = await fetch(apiUrl('/api/chat/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          toolId: selectedTool.id,
          language,
          memories: getMemoryPromptStrings(),
          attachments: attachment
            ? [
                {
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  base64Data: attachment.base64Data,
                  textContent: attachment.textContent,
                },
              ]
            : [],
        }),
      });
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Tool execution failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const block of parts) {
          const line = block.trim();
          if (!line.startsWith('data:')) continue;
          const parsed = JSON.parse(line.slice(5).trim());
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.reset) {
            accumulated = '';
            setOutput('');
          }
          if (parsed.chunk) {
            accumulated += parsed.chunk;
            setOutput(accumulated);
          }
        }
      }

      if (accumulated && user && isVerified) {
        await saveStudioItemDoc({
          id: makeSafeId('tool'),
          ownerId: user.uid,
          kind: 'tool',
          title: `${selectedTool.name}: ${toolInput.trim().slice(0, 60) || attachment?.name || 'Run'}`,
          prompt: prompt.slice(0, 1500),
          style: selectedTool.id,
          outputPreview: accumulated.slice(0, 3500),
        }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute tool.');
    } finally {
      setLoading(false);
    }
  };

  const handleSpeakOutput = async () => {
    if (!output || speaking) return;
    setSpeaking(true);
    try {
      const res = await fetch(apiUrl('/api/audio/tts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: output.slice(0, 3000), voiceName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'TTS failed');
      const audio = new Audio(data.audioDataUrl);
      audio.onended = () => setSpeaking(false);
      await audio.play();
    } catch (err) {
      setSpeaking(false);
      setError(err instanceof Error ? err.message : 'Voice playback failed.');
    }
  };

  if (selectedTool) {
    const Icon = selectedTool.icon;
    return (
      <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setSelectedToolId(null)}
              className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>All {allTools.length} Tools</span>
            </button>
            <button
              type="button"
              onClick={() => setToolInput(selectedTool.samplePrompt)}
              className="h-9 px-3 rounded-xl text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
            >
              Try Sample Prompt
            </button>
          </div>

          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Icon className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">{selectedTool.name}</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">{selectedTool.shortDesc}</p>
            </div>
          </div>

          <form
            onSubmit={handleRunTool}
            className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-5 sm:p-6 space-y-4"
          >
            {selectedTool.options && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                  {selectedTool.options.label}:
                </span>
                {selectedTool.options.choices.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => setSelectedOption(choice)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                      selectedOption === choice
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {choice}
                  </button>
                ))}
              </div>
            )}

            <textarea
              dir="auto"
              rows={5}
              value={toolInput}
              onChange={(e) => setToolInput(e.target.value)}
              placeholder={selectedTool.placeholder}
              className="w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Paperclip className="w-4 h-4" />
                  <span>{attachment ? attachment.name : 'Attach File / Image'}</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf,.txt,.md,.csv,.json,.ts,.py,.js"
                    onChange={handleAttach}
                    className="hidden"
                  />
                </label>
                {attachment && (
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    className="p-2 text-slate-400 hover:text-red-500"
                    aria-label="Remove attachment"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || (!toolInput.trim() && !attachment)}
                className="h-11 px-6 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>{loading ? 'Processing...' : `Run ${selectedTool.name}`}</span>
              </button>
            </div>
          </form>

          {error && (
            <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {(output || loading) && (
            <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {selectedTool.name} Result
                </span>
                {output && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(output);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="h-8 px-2.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-blue-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSpeakOutput}
                      className="h-8 px-2.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{speaking ? 'Playing...' : 'Listen'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([output], { type: 'text/markdown;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `qazi-${selectedTool.id}.md`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="h-8 px-2.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                )}
              </div>
              {output ? <MarkdownRenderer content={output} /> : <p className="text-xs text-slate-400">Streaming output...</p>}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
              Specialized AI Tools
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {allTools.length} focused workflows powered by Gemini for translation, writing, math, code, business, and documents.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 overflow-x-auto">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  category === cat
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => handleOpenTool(tool)}
                className="text-left p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] hover:border-blue-500/60 hover:bg-white dark:hover:bg-slate-900 transition-colors flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{tool.category}</span>
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                      {tool.name}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      {tool.shortDesc}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-blue-600 dark:text-blue-400">Open Tool →</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

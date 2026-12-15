import React, { useEffect, useState } from 'react';
import {
  Sun,
  Moon,
  Globe,
  Volume2,
  Shield,
  Smartphone,
  HelpCircle,
  Brain,
  Plus,
  Trash2,
  Link2,
  Check,
} from 'lucide-react';
import type { AppLanguage, ThemeMode, UserMemoryEntry } from '../types';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  addMemory,
  clearAllMemories,
  loadMemories,
  removeMemory,
} from '../lib/memoryStore';
import { getApiBaseUrl, setCustomServerUrl } from '../lib/apiBase';

interface SettingsViewProps {
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  language: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  voiceName: string;
  onChangeVoice: (voice: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onChangeTheme,
  language,
  onChangeLanguage,
  voiceName,
  onChangeVoice,
}) => {
  const {
    profile,
    updateUserPreferences,
    studioItems,
    deleteStudioItemDoc,
  } = useFirebase();

  const [saveHistory, setSaveHistory] = useState(profile?.saveHistory ?? true);
  const [memories, setMemories] = useState<UserMemoryEntry[]>(() => loadMemories());
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<UserMemoryEntry['category']>('note');
  const [confirmClearMem, setConfirmClearMem] = useState(false);

  const [serverUrlInput, setServerUrlInput] = useState(() => getApiBaseUrl());
  const [serverUrlSaved, setServerUrlSaved] = useState(false);

  useEffect(() => {
    const syncMemories = () => setMemories(loadMemories());
    window.addEventListener('kazi-memory-updated', syncMemories);
    return () => window.removeEventListener('kazi-memory-updated', syncMemories);
  }, []);

  const handleToggleHistory = async (next: boolean) => {
    setSaveHistory(next);
    await updateUserPreferences({ saveHistory: next }).catch(() => {});
  };

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryText.trim()) return;
    const updated = addMemory(newMemoryText, newMemoryCategory);
    setMemories(updated);
    setNewMemoryText('');
  };

  const handleRemoveMemory = (id: string) => {
    setMemories(removeMemory(id));
  };

  const handleClearMemories = () => {
    setMemories(clearAllMemories());
    setConfirmClearMem(false);
  };

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomServerUrl(serverUrlInput);
    setServerUrlInput(getApiBaseUrl());
    setServerUrlSaved(true);
    setTimeout(() => setServerUrlSaved(false), 2000);
  };

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-[#070B12] p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6 pb-10">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Settings
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage KAZI AI appearance, permanent memory, voice, multilingual defaults, and Android APK packaging.
          </p>
        </div>

        {/* Preferences Section */}
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-5">
          <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
            App Preferences
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                {theme === 'dark' ? <Moon className="w-4 h-4 text-blue-500" /> : <Sun className="w-4 h-4 text-blue-500" />}
                <span>Theme</span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => onChangeTheme('light')}
                  className={`h-9 rounded-lg text-xs font-medium ${theme === 'light' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500'}`}
                >
                  Light
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTheme('dark')}
                  className={`h-9 rounded-lg text-xs font-medium ${theme === 'dark' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-500'}`}
                >
                  Dark
                </button>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                <Globe className="w-4 h-4 text-blue-500" />
                <span>Default Language</span>
              </div>
              <select
                value={language}
                onChange={(e) => onChangeLanguage(e.target.value as AppLanguage)}
                className="w-full h-10 px-3 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
              >
                <option value="auto">Auto-Detect (Urdu + English)</option>
                <option value="en">English</option>
                <option value="ur">Urdu (اردو)</option>
                <option value="ar">Arabic (العربية)</option>
              </select>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                <Volume2 className="w-4 h-4 text-blue-500" />
                <span>Assistant Voice</span>
              </div>
              <select
                value={voiceName}
                onChange={(e) => onChangeVoice(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white"
              >
                <option value="achird">Achird (Natural Male · Warm)</option>
                <option value="Fenrir">Fenrir (Calm Male · Clear)</option>
                <option value="Charon">Charon (Deep Male)</option>
                <option value="Puck">Puck (Bright Male)</option>
                <option value="algieba">Algieba (Smooth Male)</option>
                <option value="Kore">Kore (Warm Female)</option>
                <option value="Zephyr">Zephyr (Crisp Female)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <Shield className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-950 dark:text-white">Continue Chats Forever</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Keeps your conversation saved permanently so reopening the app always resumes from the same place.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={saveHistory}
              onClick={() => handleToggleHistory(!saveHistory)}
              className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 ${saveHistory ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'}`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white transition-transform ${saveHistory ? 'translate-x-5' : 'translate-x-0'}`}
              />
            </button>
          </div>
        </section>

        {/* Permanent Memory Manager */}
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <Brain className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                  Permanent AI Memory ({memories.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Saved automatically when you say things like &quot;Mera naam...&quot; or &quot;Meri ye baat yaad rakhna&quot;.
                </p>
              </div>
            </div>

            {memories.length > 0 && (
              <div className="flex items-center gap-2">
                {confirmClearMem ? (
                  <>
                    <button
                      type="button"
                      onClick={handleClearMemories}
                      className="px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      Confirm Clear All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearMem(false)}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearMem(true)}
                    className="px-3 py-1.5 rounded-xl border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-medium"
                  >
                    Clear All
                  </button>
                )}
              </div>
            )}
          </div>

          <form onSubmit={handleAddMemory} className="flex flex-col sm:flex-row gap-2">
            <select
              value={newMemoryCategory}
              onChange={(e) => setNewMemoryCategory(e.target.value as UserMemoryEntry['category'])}
              className="h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
            >
              <option value="identity">Identity / Name</option>
              <option value="preference">Like / Dislike</option>
              <option value="note">Important Note</option>
            </select>
            <input
              type="text"
              dir="auto"
              value={newMemoryText}
              onChange={(e) => setNewMemoryText(e.target.value)}
              placeholder="Add something KAZI AI should always remember..."
              className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/50"
            />
            <button
              type="submit"
              disabled={!newMemoryText.trim()}
              className="h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Save Memory</span>
            </button>
          </form>

          {memories.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              No saved memories yet. Tell KAZI AI your name, likes, dislikes, or say &quot;Meri ye baat yaad rakhna...&quot; in voice or chat.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {memories.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span className="px-2 py-0.5 rounded-md bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold uppercase text-[10px] shrink-0">
                      {item.category}
                    </span>
                    <span dir="auto" className="text-slate-900 dark:text-slate-100 break-words">
                      {item.fact}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveMemory(item.id)}
                    aria-label="Delete memory"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Saved Studio Activity */}
        {studioItems.length > 0 && (
          <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Saved Studio & Tool History
            </h2>
            <div className="space-y-2">
              {studioItems.slice(0, 8).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-white truncate">{item.title}</p>
                    <p className="text-slate-500 dark:text-slate-400 truncate">{item.kind} · {item.style || 'standard'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteStudioItemDoc(item.id)}
                    className="text-slate-400 hover:text-red-500 shrink-0"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Android APK Backend Connection & Export Guide */}
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Android APK Connection & Export Guide
            </h2>
          </div>

          <form onSubmit={handleSaveServerUrl} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <Link2 className="w-4 h-4 text-blue-500" />
              <span>APK Live Backend Server URL (optional for bundled offline APKs)</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="https://your-kazi-ai-server.example.com (leave blank on web)"
                className="flex-1 h-10 px-3 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/50"
              />
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                {serverUrlSaved ? <Check className="w-4 h-4" /> : null}
                <span>{serverUrlSaved ? 'Saved' : 'Save URL'}</span>
              </button>
            </div>
          </form>

          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
            <p>
              KAZI AI is built with real WebSocket audio streaming, MediaRecorder, Echo Cancellation, and Capacitor config (<code className="font-mono">capacitor.config.ts</code>) so Live Voice, Mic, Memory, Chat Continue, News, Coding, and Urdu+English all work inside the Android APK.
            </p>
            <ol className="list-decimal ps-5 space-y-1.5">
              <li>Deploy your Node/Express backend (<code className="font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">npm run build &amp;&amp; npm start</code>) over HTTPS so <code className="font-mono">GEMINI_API_KEY</code> remains safe on the server.</li>
              <li>Set <code className="font-mono">VITE_API_BASE_URL</code> or <code className="font-mono">capacitor.config.ts</code> <code className="font-mono">server.url</code> to your deployed HTTPS URL, then run <code className="font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">npx cap add android &amp;&amp; npx cap sync android</code>.</li>
              <li>In <code className="font-mono">AndroidManifest.xml</code>, include <code className="font-mono">INTERNET</code>, <code className="font-mono">RECORD_AUDIO</code>, <code className="font-mono">MODIFY_AUDIO_SETTINGS</code>, and <code className="font-mono">CAMERA</code> permissions, and grant WebChromeClient <code className="font-mono">onPermissionRequest</code> for mic &amp; camera access.</li>
              <li>Build APK in Android Studio (<code className="font-mono">npx cap open android</code> &rarr; <strong>Build &gt; Build APK(s)</strong>). Future Admin Panel updates apply over-the-air without rebuilding the APK.</li>
            </ol>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span>Need help? KAZI AI opens directly with no login required. Only the Admin button is password protected.</span>
          </div>
        </section>
      </div>
    </div>
  );
};

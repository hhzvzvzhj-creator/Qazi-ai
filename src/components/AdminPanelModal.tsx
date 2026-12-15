import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Shield,
  Lock,
  Plus,
  Trash2,
  X,
  Eye,
  EyeOff,
  LogOut,
  AlertCircle,
  Loader2,
  CheckCircle2,
  RotateCcw,
  Wrench,
  Palette,
  Type,
  Upload,
  Save,
} from 'lucide-react';
import { useAppConfig } from '../contexts/AppConfigContext';
import { DEFAULT_APP_CONFIG } from '../lib/appConfig';
import { apiUrl } from '../lib/apiBase';
import { BUILT_IN_HUB_TOOLS, BUILT_IN_STUDIO_TOOLS } from '../lib/toolsCatalog';
import { QaziLogo } from './QaziLogo';

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  adminToken: string | null;
  onAdminTokenChange: (token: string | null) => void;
}

type AdminTab = 'tools' | 'branding' | 'text';

const COLOR_PRESETS = [
  { name: 'Cobalt Blue', primary: '#2563eb', darkBg: '#070B12', surface: '#0D131F' },
  { name: 'Emerald Green', primary: '#10b981', darkBg: '#06100d', surface: '#0b1b16' },
  { name: 'Royal Purple', primary: '#7c3aed', darkBg: '#0a0714', surface: '#120d22' },
  { name: 'Crimson Red', primary: '#e11d48', darkBg: '#12070b', surface: '#1d0c13' },
  { name: 'Amber Gold', primary: '#d97706', darkBg: '#100c06', surface: '#1c150a' },
];

async function resizeLogoFile(file: File): Promise<string> {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read logo file.'));
    reader.readAsDataURL(file);
  });

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image file'));
      el.src = raw;
    });
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/png');
    }
  } catch {
    // Fallback to raw data URL
  }
  return raw;
}

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  isOpen,
  onClose,
  adminToken,
  onAdminTokenChange,
}) => {
  const { appConfig, toolsState, applyIncomingConfig } = useAppConfig();

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('tools');

  // Tab 1: Tools
  const [toolInputText, setToolInputText] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<'add' | 'delete' | 'restore' | 'save' | 'reset' | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Tab 2: Branding & Colors
  const [appNameDraft, setAppNameDraft] = useState(appConfig.appName);
  const [logoUrlDraft, setLogoUrlDraft] = useState(appConfig.logoUrl);
  const [primaryColorDraft, setPrimaryColorDraft] = useState(appConfig.primaryColor);
  const [darkBgColorDraft, setDarkBgColorDraft] = useState(appConfig.darkBgColor);
  const [surfaceBgColorDraft, setSurfaceBgColorDraft] = useState(appConfig.surfaceBgColor);

  // Tab 3: Home & Chat Text
  const [chatPlaceholderDraft, setChatPlaceholderDraft] = useState(appConfig.chatPlaceholder);
  const [homeTitleDraft, setHomeTitleDraft] = useState(appConfig.homeTitle);
  const [homeSubtitleDraft, setHomeSubtitleDraft] = useState(appConfig.homeSubtitle);

  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  const syncDraftsFromConfig = (cfg: typeof appConfig) => {
    setAppNameDraft(cfg.appName);
    setLogoUrlDraft(cfg.logoUrl);
    setPrimaryColorDraft(cfg.primaryColor);
    setDarkBgColorDraft(cfg.darkBgColor);
    setSurfaceBgColorDraft(cfg.surfaceBgColor);
    setChatPlaceholderDraft(cfg.chatPlaceholder);
    setHomeTitleDraft(cfg.homeTitle);
    setHomeSubtitleDraft(cfg.homeSubtitle);
  };

  useEffect(() => {
    if (isOpen) {
      syncDraftsFromConfig(appConfig);
    }
  }, [isOpen, appConfig]);

  const activeToolsList = useMemo(() => {
    const custom = toolsState.customTools.map((t) => ({
      id: t.id,
      name: t.name,
      tag: 'Custom Tool',
    }));
    const studios = BUILT_IN_STUDIO_TOOLS.filter((t) => !toolsState.deletedToolIds.includes(t.id)).map((t) => ({
      id: t.id,
      name: t.name,
      tag: 'Studio',
    }));
    const hub = BUILT_IN_HUB_TOOLS.filter((t) => !toolsState.deletedToolIds.includes(t.id)).map((t) => ({
      id: t.id,
      name: t.name,
      tag: t.category,
    }));
    return [...custom, ...studios, ...hub];
  }, [toolsState]);

  const deletedBuiltInList = useMemo(() => {
    const allBuiltIn = [
      ...BUILT_IN_STUDIO_TOOLS.map((t) => ({ id: t.id, name: t.name })),
      ...BUILT_IN_HUB_TOOLS.map((t) => ({ id: t.id, name: t.name })),
    ];
    return allBuiltIn.filter((t) => toolsState.deletedToolIds.includes(t.id));
  }, [toolsState.deletedToolIds]);

  useEffect(() => {
    if (isOpen && !adminToken) {
      setAuthError(null);
      setPassword('');
      setTimeout(() => passwordInputRef.current?.focus(), 60);
    }
  }, [isOpen, adminToken]);

  useEffect(() => {
    if (isOpen && adminToken) {
      fetch(apiUrl('/api/admin/config'), {
        headers: { Authorization: `Bearer ${adminToken}` },
        cache: 'no-store',
      })
        .then(async (res) => {
          if (res.status === 401) {
            onAdminTokenChange(null);
            return;
          }
          const data = await res.json();
          if (data && typeof data.appName === 'string') {
            const updated = applyIncomingConfig(data);
            syncDraftsFromConfig(updated);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, adminToken, onAdminTokenChange, applyIncomingConfig]);

  useEffect(() => {
    if (selectedId && !activeToolsList.some((t) => t.id === selectedId)) {
      setSelectedId(activeToolsList[0]?.id ?? null);
    } else if (!selectedId && activeToolsList.length > 0) {
      setSelectedId(activeToolsList[0].id);
    }
  }, [activeToolsList, selectedId]);

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setAuthError('Galat Password');
      return;
    }

    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetch(apiUrl('/api/admin/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Galat Password');
        return;
      }
      onAdminTokenChange(data.token);
      if (data.appConfig) {
        const updated = applyIncomingConfig(data.appConfig);
        syncDraftsFromConfig(updated);
      }
      setPassword('');
      setStatusMessage(null);
    } catch {
      setAuthError('Server se connection nahi ho saka.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAddTool = async () => {
    if (!adminToken || actionLoading) return;
    const textToSave = toolInputText.trim();
    if (!textToSave) {
      setStatusMessage({ type: 'error', text: 'Pehle box me naye tool ka naam likhein.' });
      return;
    }

    setActionLoading('add');
    setStatusMessage(null);

    try {
      const res = await fetch(apiUrl('/api/admin/tools'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ text: textToSave }),
      });
      const data = await res.json();
      if (res.status === 401) {
        onAdminTokenChange(null);
        setAuthError('Session expire ho gaya. Dobara password darj karein.');
        return;
      }
      if (!res.ok) {
        setStatusMessage({ type: 'error', text: data.error || 'Tool add nahi ho saka.' });
        return;
      }
      if (data.appConfig) {
        applyIncomingConfig(data.appConfig);
      } else {
        applyIncomingConfig({
          ...appConfig,
          customTools: Array.isArray(data.customTools) ? data.customTools : appConfig.customTools,
          deletedToolIds: Array.isArray(data.deletedToolIds) ? data.deletedToolIds : appConfig.deletedToolIds,
        });
      }
      if (data.added?.id) {
        setSelectedId(data.added.id);
      } else if (data.restoredToolId) {
        setSelectedId(data.restoredToolId);
      }
      setToolInputText('');
      setStatusMessage({
        type: 'success',
        text: data.restoredName
          ? `"${data.restoredName}" wapas app me add ho gaya!`
          : `"${data.added?.name || textToSave}" tool app me add ho gaya!`,
      });
    } catch {
      setStatusMessage({ type: 'error', text: 'Tool add karte waqt error aaya.' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeleteTool = async () => {
    if (!adminToken || actionLoading) return;
    const typedQuery = toolInputText.trim();
    const target = typedQuery || selectedId;
    if (!target) {
      setStatusMessage({ type: 'error', text: 'Delete karne ke liye tool ka naam likhein ya neeche se select karein.' });
      return;
    }

    setActionLoading('delete');
    setStatusMessage(null);
    try {
      const res = typedQuery
        ? await fetch(apiUrl('/api/admin/tools'), {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ query: typedQuery }),
          })
        : await fetch(apiUrl(`/api/admin/tools/${encodeURIComponent(target)}`), {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${adminToken}`,
            },
          });

      const data = await res.json();
      if (res.status === 401) {
        onAdminTokenChange(null);
        setAuthError('Session expire ho gaya. Dobara password darj karein.');
        return;
      }
      if (!res.ok) {
        setStatusMessage({ type: 'error', text: data.error || 'Tool delete nahi ho saka.' });
        return;
      }
      if (data.appConfig) {
        applyIncomingConfig(data.appConfig);
      } else {
        applyIncomingConfig({
          ...appConfig,
          customTools: Array.isArray(data.customTools) ? data.customTools : appConfig.customTools,
          deletedToolIds: Array.isArray(data.deletedToolIds) ? data.deletedToolIds : appConfig.deletedToolIds,
        });
      }
      if (typedQuery) {
        setToolInputText('');
      }
      setStatusMessage({
        type: 'success',
        text: `"${data.deletedName || target}" app se delete kar diya gaya.`,
      });
    } catch {
      setStatusMessage({ type: 'error', text: 'Tool delete karte waqt error aaya.' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleRestoreTool = async (id: string) => {
    if (!adminToken || actionLoading) return;
    setActionLoading('restore');
    setStatusMessage(null);
    try {
      const res = await fetch(apiUrl(`/api/admin/tools/restore/${encodeURIComponent(id)}`), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });
      const data = await res.json();
      if (!res.ok) return;
      if (data.appConfig) {
        applyIncomingConfig(data.appConfig);
      }
      setStatusMessage({ type: 'success', text: 'Tool wapas app me restore ho gaya.' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleLogoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusMessage({ type: 'error', text: 'Sirf image file (PNG, JPG, WebP) select karein.' });
      return;
    }
    const dataUrl = await resizeLogoFile(file);
    setLogoUrlDraft(dataUrl);
    setStatusMessage({ type: 'success', text: 'Logo preview tayyar hai. Save Cloud Settings dabayein.' });
  };

  const handleSaveCloudSettings = async () => {
    if (!adminToken || actionLoading) return;
    setActionLoading('save');
    setStatusMessage(null);
    try {
      const res = await fetch(apiUrl('/api/admin/config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          appName: appNameDraft,
          logoUrl: logoUrlDraft,
          primaryColor: primaryColorDraft,
          darkBgColor: darkBgColorDraft,
          surfaceBgColor: surfaceBgColorDraft,
          chatPlaceholder: chatPlaceholderDraft,
          homeTitle: homeTitleDraft,
          homeSubtitle: homeSubtitleDraft,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        onAdminTokenChange(null);
        setAuthError('Session expire ho gaya. Dobara password darj karein.');
        return;
      }
      if (!res.ok) {
        setStatusMessage({ type: 'error', text: data.error || 'Settings save nahi ho sakin.' });
        return;
      }
      const updated = applyIncomingConfig(data);
      syncDraftsFromConfig(updated);
      setStatusMessage({
        type: 'success',
        text: 'Cloud me save ho gaya! Tamam users aur APK me foran update ho gaya.',
      });
    } catch {
      setStatusMessage({ type: 'error', text: 'Settings save karte waqt error aaya.' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleResetScope = async (scope: 'branding' | 'text') => {
    if (!adminToken || actionLoading) return;
    setActionLoading('reset');
    setStatusMessage(null);
    try {
      const res = await fetch(apiUrl('/api/admin/config/reset'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ scope }),
      });
      const data = await res.json();
      if (!res.ok) return;
      const updated = applyIncomingConfig(data);
      syncDraftsFromConfig(updated);
      setStatusMessage({
        type: 'success',
        text: scope === 'branding' ? 'App Name, Logo aur Colors default ho gaye.' : 'Home aur Chat text default ho gaya.',
      });
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`${appConfig.appName} Admin Panel`}
    >
      <div className="w-full max-w-xl rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B101B] shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-950 dark:text-white leading-tight">
                Admin Panel
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {adminToken ? 'Live Cloud Control — No APK Rebuild Needed' : 'Password Verification'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {adminToken && (
              <button
                type="button"
                onClick={() => {
                  onAdminTokenChange(null);
                  setStatusMessage(null);
                }}
                title="Lock Admin Panel"
                aria-label="Lock Admin Panel"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!adminToken ? (
          /* Password Prompt View */
          <form onSubmit={handleLoginSubmit} className="p-5 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="qazi-admin-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Admin Password Darj Karein
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={passwordInputRef}
                  id="qazi-admin-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Password likhein..."
                  autoComplete="off"
                  className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div
                role="alert"
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-sm font-semibold text-red-600 dark:text-red-400"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={authLoading}
                className="h-10 px-5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white inline-flex items-center gap-2 transition-colors"
              >
                {authLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Open Admin Panel</span>
              </button>
            </div>
          </form>
        ) : (
          /* Unlocked Admin Panel View with Cloud OTA Controls */
          <div className="flex flex-col min-h-0 flex-1">
            {/* Section Tabs */}
            <div className="px-5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('tools');
                    setStatusMessage(null);
                  }}
                  className={`h-9 px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'tools'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Tools</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('branding');
                    setStatusMessage(null);
                  }}
                  className={`h-9 px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'branding'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Palette className="w-3.5 h-3.5" />
                  <span>App & Colors</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('text');
                    setStatusMessage(null);
                  }}
                  className={`h-9 px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'text'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>Home & Chat</span>
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {statusMessage && (
                <div
                  className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-medium ${
                    statusMessage.type === 'success'
                      ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400'
                  }`}
                >
                  {statusMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{statusMessage.text}</span>
                </div>
              )}

              {activeTab === 'tools' && (
                <div className="space-y-4">
                  <div>
                    <textarea
                      id="qazi-admin-item-input"
                      dir="auto"
                      rows={3}
                      value={toolInputText}
                      onChange={(e) => setToolInputText(e.target.value)}
                      placeholder="Yahan jo marzi likho (e.g. Naya tool: AI Logo Maker - Logos banaye | ya delete karne ke liye: AI Photo)"
                      className="w-full p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/60 resize-y min-h-[92px]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={handleAddTool}
                      disabled={actionLoading !== null}
                      className="h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                    >
                      {actionLoading === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                      <span>Add Karo</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDeleteTool}
                      disabled={actionLoading !== null}
                      className="h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                    >
                      {actionLoading === 'delete' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                      <span>Delete Karo</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold">App Tools ({activeToolsList.length})</span>
                      <span>Select karke Delete Karo dabayein</span>
                    </div>

                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {activeToolsList.map((tool) => {
                        const isSelected = selectedId === tool.id;
                        return (
                          <button
                            key={tool.id}
                            type="button"
                            onClick={() => setSelectedId(tool.id)}
                            className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'border-blue-500 bg-blue-600/10 text-slate-950 dark:text-white'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <span dir="auto" className="text-xs font-medium truncate flex-1">
                              {tool.name}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0 px-2 py-0.5 rounded-md bg-slate-200/60 dark:bg-slate-800">
                              {tool.tag}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {deletedBuiltInList.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Deleted Tools ({deletedBuiltInList.length})
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {deletedBuiltInList.map((tool) => (
                          <button
                            key={tool.id}
                            type="button"
                            onClick={() => handleRestoreTool(tool.id)}
                            disabled={actionLoading !== null}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-600 dark:text-slate-300 hover:border-blue-500 inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore {tool.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'branding' && (
                <div className="space-y-4">
                  {/* Live Brand Preview */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between gap-3">
                    <QaziLogo
                      size={34}
                      overrideName={appNameDraft}
                      overrideLogoUrl={logoUrlDraft}
                      overridePrimaryColor={primaryColorDraft}
                    />
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Live Preview</span>
                  </div>

                  {/* App Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="admin-app-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      App Name
                    </label>
                    <input
                      id="admin-app-name"
                      type="text"
                      value={appNameDraft}
                      onChange={(e) => setAppNameDraft(e.target.value)}
                      placeholder="KAZI AI"
                      className="w-full h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/60"
                    />
                  </div>

                  {/* Logo Upload or URL */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="admin-logo-url" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        App Logo (Upload Image or Paste URL)
                      </label>
                      {logoUrlDraft && (
                        <button
                          type="button"
                          onClick={() => setLogoUrlDraft('')}
                          className="text-[11px] font-medium text-red-500 hover:underline"
                        >
                          Reset Default Logo
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={logoFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleLogoFileUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => logoFileInputRef.current?.click()}
                        className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-blue-500 inline-flex items-center gap-1.5 shrink-0"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Logo</span>
                      </button>
                      <input
                        id="admin-logo-url"
                        type="text"
                        value={logoUrlDraft.startsWith('data:') ? '' : logoUrlDraft}
                        onChange={(e) => setLogoUrlDraft(e.target.value)}
                        placeholder={logoUrlDraft.startsWith('data:') ? 'Uploaded image selected' : 'https://... image link'}
                        className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/60"
                      />
                    </div>
                  </div>

                  {/* Quick Color Presets */}
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Color Themes (Quick Select)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {COLOR_PRESETS.map((preset) => (
                        <button
                          key={preset.name}
                          type="button"
                          onClick={() => {
                            setPrimaryColorDraft(preset.primary);
                            setDarkBgColorDraft(preset.darkBg);
                            setSurfaceBgColorDraft(preset.surface);
                          }}
                          className="h-8 px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-blue-500"
                        >
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: preset.primary }} />
                          <span>{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Custom Hex Color Pickers */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="admin-color-primary" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Button / Accent Color
                      </label>
                      <div className="flex items-center gap-2 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                        <input
                          id="admin-color-primary"
                          type="color"
                          value={primaryColorDraft}
                          onChange={(e) => setPrimaryColorDraft(e.target.value)}
                          className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                        />
                        <input
                          type="text"
                          value={primaryColorDraft}
                          onChange={(e) => setPrimaryColorDraft(e.target.value)}
                          className="w-full bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="admin-color-darkbg" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Background Color
                      </label>
                      <div className="flex items-center gap-2 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                        <input
                          id="admin-color-darkbg"
                          type="color"
                          value={darkBgColorDraft}
                          onChange={(e) => setDarkBgColorDraft(e.target.value)}
                          className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                        />
                        <input
                          type="text"
                          value={darkBgColorDraft}
                          onChange={(e) => setDarkBgColorDraft(e.target.value)}
                          className="w-full bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="admin-color-surface" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Card / Box Color
                      </label>
                      <div className="flex items-center gap-2 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                        <input
                          id="admin-color-surface"
                          type="color"
                          value={surfaceBgColorDraft}
                          onChange={(e) => setSurfaceBgColorDraft(e.target.value)}
                          className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                        />
                        <input
                          type="text"
                          value={surfaceBgColorDraft}
                          onChange={(e) => setSurfaceBgColorDraft(e.target.value)}
                          className="w-full bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => handleResetScope('branding')}
                      disabled={actionLoading !== null}
                      className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Default</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCloudSettings}
                      disabled={actionLoading !== null}
                      className="h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-sm transition-colors"
                    >
                      {actionLoading === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>Save Cloud Settings</span>
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'text' && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="admin-chat-placeholder" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Chat Placeholder Text (e.g. &quot;Message&quot;)
                    </label>
                    <input
                      id="admin-chat-placeholder"
                      dir="auto"
                      type="text"
                      value={chatPlaceholderDraft}
                      onChange={(e) => setChatPlaceholderDraft(e.target.value)}
                      placeholder={DEFAULT_APP_CONFIG.chatPlaceholder}
                      className="w-full h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/60"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="admin-home-title" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Home Page Main Headline
                    </label>
                    <input
                      id="admin-home-title"
                      dir="auto"
                      type="text"
                      value={homeTitleDraft}
                      onChange={(e) => setHomeTitleDraft(e.target.value)}
                      placeholder={DEFAULT_APP_CONFIG.homeTitle}
                      className="w-full h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/60"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="admin-home-subtitle" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Home Page Subtitle Text
                    </label>
                    <textarea
                      id="admin-home-subtitle"
                      dir="auto"
                      rows={3}
                      value={homeSubtitleDraft}
                      onChange={(e) => setHomeSubtitleDraft(e.target.value)}
                      placeholder={DEFAULT_APP_CONFIG.homeSubtitle}
                      className="w-full p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/60 resize-y"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => handleResetScope('text')}
                      disabled={actionLoading !== null}
                      className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Default</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCloudSettings}
                      disabled={actionLoading !== null}
                      className="h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-sm transition-colors"
                    >
                      {actionLoading === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>Save Cloud Settings</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

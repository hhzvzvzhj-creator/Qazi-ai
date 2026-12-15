import type { AppConfig, CustomToolConfig } from '../types';

export const DEFAULT_APP_CONFIG: AppConfig = {
  appName: 'KAZI AI',
  logoUrl: '',
  primaryColor: '#2563eb',
  darkBgColor: '#070B12',
  surfaceBgColor: '#0D131F',
  chatPlaceholder: 'Type a message...',
  homeTitle: 'Think faster in English, Urdu, and Arabic.',
  homeSubtitle:
    'Talk hands-free with Live Voice, type or send voice notes, share photos, write code, and remember every detail forever.',
  customTools: [],
  deletedToolIds: [],
  updatedAt: 0,
};

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6})$/;

export function normalizeHexColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  if (/^#([0-9a-fA-F]{3})$/.test(trimmed)) {
    const h = trimmed.slice(1);
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase();
  }
  return fallback;
}

export function sanitizeLogoUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/') && trimmed.length <= 450000) return trimmed;
  if ((trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) && trimmed.length <= 2000) {
    return trimmed;
  }
  return '';
}

export function sanitizeAppConfig(raw: Partial<AppConfig> | null | undefined, base: AppConfig = DEFAULT_APP_CONFIG): AppConfig {
  const src = raw ?? {};
  const appName =
    typeof src.appName === 'string' && src.appName.trim()
      ? src.appName.trim().slice(0, 60)
      : base.appName;

  const chatPlaceholder =
    typeof src.chatPlaceholder === 'string' && src.chatPlaceholder.trim()
      ? src.chatPlaceholder.trim().slice(0, 140)
      : base.chatPlaceholder;

  const homeTitle =
    typeof src.homeTitle === 'string' && src.homeTitle.trim()
      ? src.homeTitle.trim().slice(0, 200)
      : base.homeTitle;

  const homeSubtitle =
    typeof src.homeSubtitle === 'string' && src.homeSubtitle.trim()
      ? src.homeSubtitle.trim().slice(0, 500)
      : base.homeSubtitle;

  const logoUrl =
    src.logoUrl === ''
      ? ''
      : typeof src.logoUrl === 'string'
        ? sanitizeLogoUrl(src.logoUrl)
        : base.logoUrl;

  const customTools: CustomToolConfig[] = Array.isArray(src.customTools)
    ? src.customTools.filter((t): t is CustomToolConfig => Boolean(t && typeof t.id === 'string' && typeof t.name === 'string'))
    : base.customTools;

  const deletedToolIds: string[] = Array.isArray(src.deletedToolIds)
    ? Array.from(new Set(src.deletedToolIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)))
    : base.deletedToolIds;

  return {
    appName,
    logoUrl,
    primaryColor: normalizeHexColor(src.primaryColor, base.primaryColor),
    darkBgColor: normalizeHexColor(src.darkBgColor, base.darkBgColor),
    surfaceBgColor: normalizeHexColor(src.surfaceBgColor, base.surfaceBgColor),
    chatPlaceholder,
    homeTitle,
    homeSubtitle,
    customTools,
    deletedToolIds,
    updatedAt: typeof src.updatedAt === 'number' ? src.updatedAt : Date.now(),
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHexColor(hex, '#2563eb').slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

function shiftHex(hex: string, amount: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const nr = clamp(r + amount);
  const ng = clamp(g + amount);
  const nb = clamp(b + amount);
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function hexAlpha(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function applyAppThemeStyles(config: AppConfig, themeMode: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return;

  const root = document.documentElement;
  root.style.setProperty('--qazi-primary', config.primaryColor);
  root.style.setProperty('--qazi-primary-hover', shiftHex(config.primaryColor, -22));
  root.style.setProperty('--qazi-primary-light', shiftHex(config.primaryColor, 36));
  root.style.setProperty('--qazi-dark-bg', config.darkBgColor);
  root.style.setProperty('--qazi-surface-bg', config.surfaceBgColor);

  // Sync browser title and meta tags dynamically
  document.title = config.appName === 'KAZI AI' ? 'KAZI AI — Smart AI Assistant' : config.appName;
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appleTitle) appleTitle.setAttribute('content', config.appName);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute(
      'content',
      themeMode === 'dark'
        ? config.darkBgColor.toLowerCase() === DEFAULT_APP_CONFIG.darkBgColor.toLowerCase()
          ? '#0f172a'
          : config.darkBgColor
        : '#FFFFFF'
    );
  }

  const styleId = 'qazi-ota-theme-style';
  let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;

  const hasCustomPrimary = config.primaryColor.toLowerCase() !== DEFAULT_APP_CONFIG.primaryColor.toLowerCase();
  const hasCustomDarkBg = config.darkBgColor.toLowerCase() !== DEFAULT_APP_CONFIG.darkBgColor.toLowerCase();
  const hasCustomSurface = config.surfaceBgColor.toLowerCase() !== DEFAULT_APP_CONFIG.surfaceBgColor.toLowerCase();

  if (!hasCustomPrimary && !hasCustomDarkBg && !hasCustomSurface) {
    if (styleEl) styleEl.textContent = '';
    return;
  }

  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }

  const rules: string[] = [];

  if (hasCustomPrimary) {
    const p = config.primaryColor;
    const pHover = shiftHex(p, -20);
    const pLight = shiftHex(p, 40);
    rules.push(`
      [class~="bg-blue-600"], html.dark [class~="dark:bg-blue-600"] { background-color: ${p} !important; }
      [class~="hover:bg-blue-700"]:hover { background-color: ${pHover} !important; }
      [class~="text-blue-600"], [class~="text-blue-500"] { color: ${p} !important; }
      html.dark [class~="dark:text-blue-400"], html.dark [class~="dark:text-blue-300"] { color: ${pLight} !important; }
      [class~="border-blue-500"], [class~="hover:border-blue-500"]:hover { border-color: ${p} !important; }
      [class~="bg-blue-600/10"], [class~="bg-blue-600/15"] { background-color: ${hexAlpha(p, 0.14)} !important; }
      [class~="bg-blue-600/5"], html.dark [class~="dark:bg-blue-950/20"] { background-color: ${hexAlpha(p, 0.08)} !important; }
      [class~="border-blue-500/30"], [class~="border-blue-500/40"], [class~="border-blue-600/20"] { border-color: ${hexAlpha(p, 0.38)} !important; }
      [class~="focus-within:ring-blue-600/60"]:focus-within, [class~="focus:ring-blue-600/60"]:focus, [class~="focus:ring-blue-600"]:focus {
        --tw-ring-color: ${hexAlpha(p, 0.55)} !important;
        border-color: ${p} !important;
      }
    `);
  }

  if (hasCustomDarkBg) {
    const bg = config.darkBgColor;
    const sidebarBg = shiftHex(bg, 6);
    rules.push(`
      html.dark body,
      html.dark [class~="dark:bg-[#070B12]"],
      html.dark [class~="dark:bg-[#070B12]/95"] { background-color: ${bg} !important; }
      html.dark [class~="dark:bg-[#0B101B]"],
      html.dark [class~="dark:bg-[#0B101B]/95"] { background-color: ${sidebarBg} !important; }
    `);
  }

  if (hasCustomSurface) {
    const surf = config.surfaceBgColor;
    rules.push(`
      html.dark [class~="dark:bg-[#0D131F]"],
      html.dark [class~="dark:bg-[#0D131F]/95"],
      html.dark [class~="dark:bg-slate-900"] { background-color: ${surf} !important; }
    `);
  }

  styleEl.textContent = rules.join('\n');
}

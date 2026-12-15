import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { AdminToolsState, AppConfig } from '../types';
import { DEFAULT_APP_CONFIG, sanitizeAppConfig } from '../lib/appConfig';
import { apiUrl } from '../lib/apiBase';

const CONFIG_CACHE_KEY = 'qazi_app_config_cache_v1';
const CONFIG_CHANNEL_NAME = 'qazi_app_config_sync';

interface AppConfigContextValue {
  appConfig: AppConfig;
  setAppConfig: React.Dispatch<React.SetStateAction<AppConfig>>;
  applyIncomingConfig: (next: Partial<AppConfig>) => AppConfig;
  refreshAppConfig: () => Promise<void>;
  toolsState: AdminToolsState;
}

const AppConfigContext = createContext<AppConfigContextValue>({
  appConfig: DEFAULT_APP_CONFIG,
  setAppConfig: () => {},
  applyIncomingConfig: (next) => sanitizeAppConfig(next),
  refreshAppConfig: async () => {},
  toolsState: { customTools: [], deletedToolIds: [] },
});

function readCachedConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_CACHE_KEY);
    if (!raw) return DEFAULT_APP_CONFIG;
    return sanitizeAppConfig(JSON.parse(raw) as Partial<AppConfig>);
  } catch {
    return DEFAULT_APP_CONFIG;
  }
}

function writeCachedConfig(config: AppConfig): void {
  try {
    localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export const AppConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [appConfig, setAppConfig] = useState<AppConfig>(() => readCachedConfig());
  const channelRef = useRef<BroadcastChannel | null>(null);

  const applyIncomingConfig = useCallback((next: Partial<AppConfig>, broadcast = true): AppConfig => {
    const sanitized = sanitizeAppConfig(next);
    setAppConfig(sanitized);
    writeCachedConfig(sanitized);
    if (broadcast && channelRef.current) {
      try {
        channelRef.current.postMessage(sanitized);
      } catch {
        // Ignore broadcast error
      }
    }
    return sanitized;
  }, []);

  const refreshAppConfig = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/public/config'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<AppConfig>;
      const sanitized = sanitizeAppConfig(data);
      setAppConfig(sanitized);
      writeCachedConfig(sanitized);
    } catch {
      // Keep cached/current config when offline
    }
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CONFIG_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (ev) => {
        if (ev.data && typeof ev.data === 'object') {
          const sanitized = sanitizeAppConfig(ev.data as Partial<AppConfig>);
          setAppConfig(sanitized);
          writeCachedConfig(sanitized);
        }
      };
    }

    refreshAppConfig();

    // Real-time OTA push via SSE (falls back cleanly to focus/interval sync on serverless hosts)
    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource(apiUrl('/api/public/config/stream'));
        eventSource.addEventListener('config', (ev: MessageEvent) => {
          try {
            const parsed = JSON.parse(String(ev.data)) as Partial<AppConfig>;
            const sanitized = sanitizeAppConfig(parsed);
            setAppConfig(sanitized);
            writeCachedConfig(sanitized);
          } catch {
            // Ignore malformed SSE payload
          }
        });
      } catch {
        // Ignore EventSource error
      }
    }

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshAppConfig();
      }
    };

    const interval = window.setInterval(refreshAppConfig, 15000);
    window.addEventListener('focus', refreshAppConfig);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshAppConfig);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      eventSource?.close();
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, [refreshAppConfig]);

  const toolsState: AdminToolsState = {
    customTools: appConfig.customTools,
    deletedToolIds: appConfig.deletedToolIds,
  };

  return (
    <AppConfigContext.Provider
      value={{
        appConfig,
        setAppConfig,
        applyIncomingConfig,
        refreshAppConfig,
        toolsState,
      }}
    >
      {children}
    </AppConfigContext.Provider>
  );
};

export function useAppConfig(): AppConfigContextValue {
  return useContext(AppConfigContext);
}

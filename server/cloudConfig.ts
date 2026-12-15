import fs from 'fs';
import path from 'path';
import { DEFAULT_APP_CONFIG, sanitizeAppConfig } from '../src/lib/appConfig.ts';
import type { AdminToolsState, AppConfig } from '../src/types.ts';

const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, '') || '';
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const UPSTASH_KEY = 'qazi_ai:app_config_v1';

const JSONBIN_ID = process.env.JSONBIN_BIN_ID || '';
const JSONBIN_KEY = process.env.JSONBIN_API_KEY || '';

export function hasExternalCloudKv(): boolean {
  return Boolean((UPSTASH_URL && UPSTASH_TOKEN) || (JSONBIN_ID && JSONBIN_KEY));
}

async function readExternalKv(): Promise<Partial<AppConfig> | null> {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      const res = await fetch(`${UPSTASH_URL}/get/${encodeURIComponent(UPSTASH_KEY)}`, {
        headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        if (typeof data.result === 'string' && data.result.trim()) {
          return JSON.parse(data.result) as Partial<AppConfig>;
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  if (JSONBIN_ID && JSONBIN_KEY) {
    try {
      const res = await fetch(`https://api.jsonbin.io/v3/b/${encodeURIComponent(JSONBIN_ID)}/latest`, {
        headers: { 'X-Master-Key': JSONBIN_KEY, 'X-Access-Key': JSONBIN_KEY },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = (await res.json()) as { record?: Partial<AppConfig> };
        if (data.record && typeof data.record === 'object') {
          return data.record;
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  return null;
}

async function writeExternalKv(config: AppConfig): Promise<void> {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      await fetch(`${UPSTASH_URL}/set/${encodeURIComponent(UPSTASH_KEY)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${UPSTASH_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(JSON.stringify(config)),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-fatal
    }
  }

  if (JSONBIN_ID && JSONBIN_KEY) {
    try {
      await fetch(`https://api.jsonbin.io/v3/b/${encodeURIComponent(JSONBIN_ID)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Key': JSONBIN_KEY,
          'X-Access-Key': JSONBIN_KEY,
        },
        body: JSON.stringify(config),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-fatal
    }
  }
}

export function loadLocalAppConfig(configFile: string, legacyToolsFile?: string): AppConfig {
  try {
    if (fs.existsSync(configFile)) {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Partial<AppConfig>;
      return sanitizeAppConfig(parsed);
    }
    if (legacyToolsFile && fs.existsSync(legacyToolsFile)) {
      const legacy = JSON.parse(fs.readFileSync(legacyToolsFile, 'utf8')) as Partial<AdminToolsState>;
      const migrated = sanitizeAppConfig({
        ...DEFAULT_APP_CONFIG,
        customTools: Array.isArray(legacy.customTools) ? legacy.customTools : [],
        deletedToolIds: Array.isArray(legacy.deletedToolIds) ? legacy.deletedToolIds : [],
        updatedAt: Date.now(),
      });
      saveLocalAppConfig(configFile, migrated);
      return migrated;
    }
  } catch {
    // Fallback to clean defaults
  }
  return { ...DEFAULT_APP_CONFIG };
}

export function saveLocalAppConfig(configFile: string, config: AppConfig): void {
  try {
    const dir = path.dirname(configFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
}

export async function syncLoadAppConfig(configFile: string, legacyToolsFile?: string): Promise<AppConfig> {
  const local = loadLocalAppConfig(configFile, legacyToolsFile);
  if (hasExternalCloudKv()) {
    const remote = await readExternalKv();
    if (remote) {
      const merged = sanitizeAppConfig(remote, local);
      if ((merged.updatedAt || 0) >= (local.updatedAt || 0)) {
        saveLocalAppConfig(configFile, merged);
        return merged;
      }
    }
  }
  return local;
}

export async function syncSaveAppConfig(configFile: string, config: AppConfig): Promise<AppConfig> {
  const stamped = sanitizeAppConfig({ ...config, updatedAt: Date.now() });
  saveLocalAppConfig(configFile, stamped);
  if (hasExternalCloudKv()) {
    await writeExternalKv(stamped);
  }
  return stamped;
}

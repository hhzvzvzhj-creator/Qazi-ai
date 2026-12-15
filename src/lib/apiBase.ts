export function getApiBaseUrl(): string {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('kazi_server_url_v1') : '';
    if (stored && /^https?:\/\//i.test(stored.trim())) {
      return stored.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage access errors
  }

  const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL;
  if (envBase && /^https?:\/\//i.test(envBase.trim())) {
    return envBase.trim().replace(/\/+$/, '');
  }

  return '';
}

export function apiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export function wsUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) {
    const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}${cleanPath}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${cleanPath}`;
}

export function setCustomServerUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  try {
    if (cleaned && /^https?:\/\//i.test(cleaned)) {
      localStorage.setItem('kazi_server_url_v1', cleaned);
    } else {
      localStorage.removeItem('kazi_server_url_v1');
    }
  } catch {
    // Ignore storage errors
  }
}

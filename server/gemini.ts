import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';

export const geminiApiKey = process.env.GEMINI || process.env.GEMINI_API_KEY;

export const ai = new GoogleGenAI({
  apiKey: geminiApiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const ttsAi = new GoogleGenAI({
  apiKey: geminiApiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const liveAi = new GoogleGenAI({
  apiKey: geminiApiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface FormattedGeminiError {
  status: number;
  message: string;
  code: string;
  requiresPaidKey: boolean;
}

export function formatGeminiError(error: unknown, isPaidModel = false): FormattedGeminiError {
  let raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      raw = String(parsed.error.message);
      try {
        const inner = JSON.parse(raw);
        if (inner?.error?.message) raw = String(inner.error.message);
      } catch {
        // inner is plain text
      }
    }
  } catch {
    // raw is plain text
  }
  const lower = raw.toLowerCase();

  if (!geminiApiKey) {
    return {
      status: 500,
      message: 'Gemini API secret (GEMINI) is not configured on the server.',
      code: 'API_KEY_MISSING',
      requiresPaidKey: false,
    };
  }

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return {
      status: 400,
      message: 'The configured Gemini API key is invalid. Please verify the GEMINI secret in Settings > Secrets.',
      code: 'API_KEY_INVALID',
      requiresPaidKey: false,
    };
  }

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: isPaidModel
        ? 'This media generation model is unavailable on the current API tier or quota.'
        : 'Gemini API rate limit reached. Please wait a moment and try again.',
      code: 'RESOURCE_EXHAUSTED',
      requiresPaidKey: isPaidModel,
    };
  }

  if (lower.includes('permission_denied') || lower.includes('403') || lower.includes('billing') || lower.includes('paid')) {
    return {
      status: 403,
      message: isPaidModel
        ? 'This media generation model is not enabled for the current API key tier.'
        : 'Permission denied by Gemini API. Please verify your GEMINI secret.',
      code: 'PERMISSION_DENIED',
      requiresPaidKey: isPaidModel,
    };
  }

  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      status: 503,
      message: 'Gemini AI is experiencing temporary high demand. Please try again in a few seconds.',
      code: 'UNAVAILABLE',
      requiresPaidKey: false,
    };
  }

  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Requested AI model endpoint was not found: ${raw}`,
      code: 'NOT_FOUND',
      requiresPaidKey: false,
    };
  }

  return {
    status: 500,
    message: raw || 'An unexpected error occurred while communicating with Gemini AI.',
    code: 'INTERNAL_ERROR',
    requiresPaidKey: false,
  };
}

export async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.toLowerCase().includes('unavailable');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw lastError;
}

export const getLiveWeatherDeclaration: FunctionDeclaration = {
  name: 'get_live_weather',
  description:
    'Fetch live current weather and forecast from https://wttr.in/{city}?format=j1 for any city, town, or village in Pakistan (such as Khal Bala, Havelian, Abbottabad, Karachi, Lahore, Islamabad) or worldwide. Always preserve exact names like "Khal Bala" (a village near Havelian, Pakistan) and never change Khal Bala to Karbala.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      city: {
        type: Type.STRING,
        description:
          'Exact city, town, or village name requested by the user (e.g., "Khal Bala", "Havelian", "Abbottabad", "Karachi", "Lahore").',
      },
    },
    required: ['city'],
  },
};

export interface LiveWeatherResult {
  ok: boolean;
  requestedCity: string;
  resolvedQuery: string;
  sourceUrl: string;
  areaName?: string;
  region?: string;
  country?: string;
  tempC?: string;
  feelsLikeC?: string;
  condition?: string;
  humidity?: string;
  windKmph?: string;
  precipMM?: string;
  minTempC?: string;
  maxTempC?: string;
  observationTime?: string;
  error?: string;
}

export async function fetchWttrWeather(rawCity: string): Promise<LiveWeatherResult> {
  const cleaned = String(rawCity || '')
    .replace(/[\r\n\t/?#&=%<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  if (!cleaned) {
    return {
      ok: false,
      requestedCity: rawCity,
      resolvedQuery: '',
      sourceUrl: '',
      error: 'City name is required.',
    };
  }

  const lower = cleaned.toLowerCase();
  const isKhalBala =
    lower === 'khal bala' ||
    lower === 'khalbala' ||
    lower.includes('khal bala') ||
    cleaned.includes('کھل بالا');

  const queryLocation = isKhalBala ? 'Khal Bala, Havelian, Pakistan' : cleaned;
  const buildWttrUrl = (q: string) => `https://wttr.in/${encodeURIComponent(q)}?format=j1`;

  const fetchJson = async (q: string) => {
    const url = buildWttrUrl(q);
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'curl/8.0 QAZI-AI/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`wttr.in returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as Record<string, unknown>;
    return { url, data };
  };

  try {
    let { url, data } = await fetchJson(queryLocation);

    // If a non-Khal-Bala Pakistani query didn't include Pakistan and resolved outside Pakistan or failed,
    // allow a direct retry with ", Pakistan" when the user asked about a local town without country.
    const areas = Array.isArray(data.nearest_area)
      ? (data.nearest_area as Array<Record<string, Array<{ value?: string }>>>)
      : [];
    const currentList = Array.isArray(data.current_condition)
      ? (data.current_condition as Array<Record<string, unknown>>)
      : [];

    if (!currentList.length && !lower.includes('pakistan')) {
      ({ url, data } = await fetchJson(`${queryLocation}, Pakistan`));
    }

    const finalAreas = Array.isArray(data.nearest_area)
      ? (data.nearest_area as Array<Record<string, Array<{ value?: string }>>>)
      : areas;
    const finalCurrentList = Array.isArray(data.current_condition)
      ? (data.current_condition as Array<Record<string, unknown>>)
      : currentList;
    const weatherForecast = Array.isArray(data.weather)
      ? (data.weather as Array<Record<string, unknown>>)
      : [];

    const curr = finalCurrentList[0] ?? {};
    const area = finalAreas[0] ?? {};
    const today = weatherForecast[0] ?? {};
    const weatherDescArr = Array.isArray(curr.weatherDesc)
      ? (curr.weatherDesc as Array<{ value?: string }>)
      : [];

    return {
      ok: true,
      requestedCity: isKhalBala ? 'Khal Bala (near Havelian, Pakistan)' : cleaned,
      resolvedQuery: queryLocation,
      sourceUrl: url,
      areaName: area.areaName?.[0]?.value || cleaned,
      region: area.region?.[0]?.value || (isKhalBala ? 'Khyber Pakhtunkhwa' : ''),
      country: area.country?.[0]?.value || '',
      tempC: String(curr.temp_C ?? ''),
      feelsLikeC: String(curr.FeelsLikeC ?? ''),
      condition: String(weatherDescArr[0]?.value ?? '').trim(),
      humidity: String(curr.humidity ?? ''),
      windKmph: String(curr.windspeedKmph ?? ''),
      precipMM: String(curr.precipMM ?? ''),
      minTempC: today.mintempC !== undefined ? String(today.mintempC) : undefined,
      maxTempC: today.maxtempC !== undefined ? String(today.maxtempC) : undefined,
      observationTime: String(curr.observation_time ?? ''),
    };
  } catch (err) {
    return {
      ok: false,
      requestedCity: isKhalBala ? 'Khal Bala (near Havelian, Pakistan)' : cleaned,
      resolvedQuery: queryLocation,
      sourceUrl: buildWttrUrl(queryLocation),
      error: err instanceof Error ? err.message : 'Unable to fetch weather from wttr.in',
    };
  }
}

export const getAppDownloadLinkDeclaration: FunctionDeclaration = {
  name: 'get_app_download_link',
  description:
    'Get the exact verified Google Play Store download link (or official website link) for any Android app, game, or website requested by the user (e.g., TikTok, WhatsApp, Facebook, Instagram, YouTube, Free Fire, PUBG, CapCut, Snapchat, Telegram, Easypaisa, JazzCash, Daraz, Spotify, Netflix, Chrome, Canva, ChatGPT, etc.). ALWAYS call this tool whenever the user asks for an app, game, or website download link.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      appName: {
        type: Type.STRING,
        description: 'Name of the app, game, or website the user wants to download (e.g., "TikTok", "WhatsApp", "Free Fire", "PUBG", "CapCut").',
      },
    },
    required: ['appName'],
  },
};

export interface AppDownloadResult {
  ok: boolean;
  appName: string;
  developer?: string;
  category?: string;
  packageId?: string;
  playStoreUrl: string;
  officialWebsiteUrl?: string;
  exactMatch: boolean;
  note?: string;
}

interface CuratedAppEntry {
  aliases: string[];
  name: string;
  developer: string;
  category: string;
  packageId?: string;
  playStoreUrl?: string;
  officialWebsiteUrl?: string;
}

const CURATED_APPS: CuratedAppEntry[] = [
  { aliases: ['whatsapp', 'watsapp', 'whatsap'], name: 'WhatsApp Messenger', developer: 'WhatsApp LLC', category: 'Messaging', packageId: 'com.whatsapp', officialWebsiteUrl: 'https://www.whatsapp.com/download' },
  { aliases: ['whatsapp business', 'wa business'], name: 'WhatsApp Business', developer: 'WhatsApp LLC', category: 'Business', packageId: 'com.whatsapp.w4b', officialWebsiteUrl: 'https://www.whatsapp.com/business' },
  { aliases: ['tiktok', 'tik tok'], name: 'TikTok', developer: 'TikTok Pte. Ltd.', category: 'Video & Social', packageId: 'com.zhiliaoapp.musically', officialWebsiteUrl: 'https://www.tiktok.com' },
  { aliases: ['tiktok lite', 'tik tok lite'], name: 'TikTok Lite', developer: 'TikTok Pte. Ltd.', category: 'Video & Social', packageId: 'com.zhiliaoapp.musically.go' },
  { aliases: ['facebook', 'fb'], name: 'Facebook', developer: 'Meta Platforms, Inc.', category: 'Social', packageId: 'com.facebook.katana', officialWebsiteUrl: 'https://www.facebook.com' },
  { aliases: ['facebook lite', 'fb lite'], name: 'Facebook Lite', developer: 'Meta Platforms, Inc.', category: 'Social', packageId: 'com.facebook.lite' },
  { aliases: ['messenger', 'fb messenger'], name: 'Messenger', developer: 'Meta Platforms, Inc.', category: 'Messaging', packageId: 'com.facebook.orca' },
  { aliases: ['instagram', 'insta'], name: 'Instagram', developer: 'Instagram', category: 'Social', packageId: 'com.instagram.android', officialWebsiteUrl: 'https://www.instagram.com' },
  { aliases: ['youtube', 'yt'], name: 'YouTube', developer: 'Google LLC', category: 'Video', packageId: 'com.google.android.youtube', officialWebsiteUrl: 'https://www.youtube.com' },
  { aliases: ['youtube music', 'yt music'], name: 'YouTube Music', developer: 'Google LLC', category: 'Music', packageId: 'com.google.android.apps.youtube.music' },
  { aliases: ['snapchat', 'snap'], name: 'Snapchat', developer: 'Snap Inc', category: 'Social', packageId: 'com.snapchat.android' },
  { aliases: ['telegram'], name: 'Telegram', developer: 'Telegram FZ-LLC', category: 'Messaging', packageId: 'org.telegram.messenger', officialWebsiteUrl: 'https://telegram.org' },
  { aliases: ['twitter', 'x app'], name: 'X (Twitter)', developer: 'X Corp.', category: 'Social', packageId: 'com.twitter.android', officialWebsiteUrl: 'https://x.com' },
  { aliases: ['threads'], name: 'Threads', developer: 'Instagram', category: 'Social', packageId: 'com.instagram.barcelona' },
  { aliases: ['capcut', 'cap cut'], name: 'CapCut - Video Editor', developer: 'Bytedance Pte. Ltd.', category: 'Video Editor', packageId: 'com.lemon.lvoverseas', officialWebsiteUrl: 'https://www.capcut.com' },
  { aliases: ['inshot'], name: 'InShot - Video Editor', developer: 'InShot Video Editor', category: 'Video Editor', packageId: 'com.camerasideas.instashot' },
  { aliases: ['kinemaster'], name: 'KineMaster - Video Editor', developer: 'KineMaster Corporation', category: 'Video Editor', packageId: 'com.nexstreaming.app.kinemasterfree' },
  { aliases: ['vn video editor', 'vn editor'], name: 'VN Video Editor', developer: 'Ubiquiti Labs, LLC', category: 'Video Editor', packageId: 'com.frontrow.vlog' },
  { aliases: ['free fire max', 'freefire max'], name: 'Free Fire MAX', developer: 'Garena International I', category: 'Game', packageId: 'com.dts.freefiremax' },
  { aliases: ['free fire', 'freefire', 'ff'], name: 'Free Fire', developer: 'Garena International I', category: 'Game', packageId: 'com.dts.freefireth' },
  { aliases: ['pubg mobile', 'pubg'], name: 'PUBG MOBILE', developer: 'Level Infinite', category: 'Game', packageId: 'com.tencent.ig', officialWebsiteUrl: 'https://www.pubgmobile.com' },
  { aliases: ['bgmi', 'battlegrounds mobile india'], name: 'Battlegrounds Mobile India', developer: 'KRAFTON, Inc.', category: 'Game', packageId: 'com.pubg.imobile' },
  { aliases: ['call of duty', 'cod mobile', 'codm'], name: 'Call of Duty: Mobile', developer: 'Activision Publishing, Inc.', category: 'Game', packageId: 'com.activision.callofduty.shooter' },
  { aliases: ['roblox'], name: 'Roblox', developer: 'Roblox Corporation', category: 'Game', packageId: 'com.roblox.client' },
  { aliases: ['minecraft'], name: 'Minecraft', developer: 'Mojang', category: 'Game', packageId: 'com.mojang.minecraftpe' },
  { aliases: ['ludo king', 'ludo'], name: 'Ludo King', developer: 'Gametion Global', category: 'Game', packageId: 'com.ludo.king' },
  { aliases: ['8 ball pool', 'pool'], name: '8 Ball Pool', developer: 'Miniclip.com', category: 'Game', packageId: 'com.miniclip.eightballpool' },
  { aliases: ['subway surfers'], name: 'Subway Surfers', developer: 'SYBO Games', category: 'Game', packageId: 'com.kiloo.subwaysurf' },
  { aliases: ['clash of clans', 'coc'], name: 'Clash of Clans', developer: 'Supercell', category: 'Game', packageId: 'com.supercell.clashofclans' },
  { aliases: ['efootball', 'pes'], name: 'eFootball', developer: 'KONAMI', category: 'Game', packageId: 'jp.konami.pesam' },
  { aliases: ['spotify'], name: 'Spotify: Music and Podcasts', developer: 'Spotify AB', category: 'Music', packageId: 'com.spotify.music', officialWebsiteUrl: 'https://www.spotify.com' },
  { aliases: ['netflix'], name: 'Netflix', developer: 'Netflix, Inc.', category: 'Entertainment', packageId: 'com.netflix.mediaclient' },
  { aliases: ['snack video', 'snackvideo'], name: 'SnackVideo', developer: 'Kuaishou Technology', category: 'Video', packageId: 'com.kwai.bulldog' },
  { aliases: ['tamasha'], name: 'Tamasha: Live Cricket & TV', developer: 'Jazz', category: 'Entertainment', packageId: 'com.jazz.tamasha' },
  { aliases: ['daraz'], name: 'Daraz Online Shopping', developer: 'Daraz', category: 'Shopping', packageId: 'com.daraz.android', officialWebsiteUrl: 'https://www.daraz.pk' },
  { aliases: ['easypaisa'], name: 'easypaisa', developer: 'Telenor Microfinance Bank', category: 'Finance', packageId: 'pk.com.telenor.phoenix' },
  { aliases: ['jazzcash', 'jazz cash'], name: 'JazzCash', developer: 'Jazz', category: 'Finance', packageId: 'com.techlogix.mobilinkcustomer' },
  { aliases: ['sadapay'], name: 'SadaPay', developer: 'SadaPay', category: 'Finance', packageId: 'com.sadapay.app' },
  { aliases: ['nayapay'], name: 'NayaPay', developer: 'NayaPay', category: 'Finance', packageId: 'com.nayapay.app' },
  { aliases: ['indrive'], name: 'inDrive', developer: 'SUOL INNOVATIONS LTD', category: 'Travel', packageId: 'sinet.startup.inDriver' },
  { aliases: ['careem'], name: 'Careem', developer: 'Careem', category: 'Travel', packageId: 'com.careem.acma' },
  { aliases: ['foodpanda'], name: 'foodpanda: food & groceries', developer: 'Delivery Hero SE', category: 'Food', packageId: 'com.global.foodpanda.android' },
  { aliases: ['canva'], name: 'Canva: Design, Art & AI Editor', developer: 'Canva', category: 'Design', packageId: 'com.canva.editor', officialWebsiteUrl: 'https://www.canva.com' },
  { aliases: ['chrome', 'google chrome'], name: 'Google Chrome', developer: 'Google LLC', category: 'Browser', packageId: 'com.android.chrome' },
  { aliases: ['gmail'], name: 'Gmail', developer: 'Google LLC', category: 'Email', packageId: 'com.google.android.gm' },
  { aliases: ['google maps', 'maps'], name: 'Google Maps', developer: 'Google LLC', category: 'Navigation', packageId: 'com.google.android.apps.maps' },
  { aliases: ['zoom'], name: 'Zoom Workplace', developer: 'zoom.us', category: 'Communication', packageId: 'us.zoom.videomeetings' },
  { aliases: ['truecaller'], name: 'Truecaller', developer: 'Truecaller', category: 'Communication', packageId: 'com.truecaller' },
  { aliases: ['shareit'], name: 'SHAREit: Transfer, Share Files', developer: 'Smart Media4U Technology', category: 'Utilities', packageId: 'com.lenovo.anyshare.gps' },
  { aliases: ['zarchiver'], name: 'ZArchiver', developer: 'ZDevs', category: 'Utilities', packageId: 'ru.zdevs.zarchiver' },
  { aliases: ['chatgpt', 'chat gpt'], name: 'ChatGPT', developer: 'OpenAI', category: 'AI Assistant', packageId: 'com.openai.chatgpt', officialWebsiteUrl: 'https://chatgpt.com' },
  { aliases: ['gemini', 'google gemini'], name: 'Google Gemini', developer: 'Google LLC', category: 'AI Assistant', packageId: 'com.google.android.apps.bard', officialWebsiteUrl: 'https://gemini.google.com' },
  { aliases: ['pinterest'], name: 'Pinterest', developer: 'Pinterest', category: 'Social', packageId: 'com.pinterest' },
  { aliases: ['imo'], name: 'imo-International Calls & Chat', developer: 'imo.im', category: 'Messaging', packageId: 'com.imo.android.imoim' },
  { aliases: ['vidmate'], name: 'VidMate (Official Site)', developer: 'VidMate Studio', category: 'Video', playStoreUrl: 'https://play.google.com/store/search?q=video+downloader&c=apps', officialWebsiteUrl: 'https://www.vidmateapp.com' },
];

export function resolveAppDownloadLink(rawAppName: string): AppDownloadResult {
  const cleaned = String(rawAppName || '').trim();
  const normalized = cleaned.toLowerCase().replace(/\s+/g, ' ');

  // Prefer longest alias match first (e.g., "whatsapp business" before "whatsapp", "free fire max" before "free fire")
  const sorted = [...CURATED_APPS].sort(
    (a, b) =>
      Math.max(...b.aliases.map((x) => x.length)) - Math.max(...a.aliases.map((x) => x.length))
  );

  for (const app of sorted) {
    for (const alias of app.aliases) {
      if (normalized === alias || normalized.includes(alias)) {
        const playStoreUrl =
          app.playStoreUrl || `https://play.google.com/store/apps/details?id=${app.packageId}`;
        return {
          ok: true,
          appName: app.name,
          developer: app.developer,
          category: app.category,
          packageId: app.packageId,
          playStoreUrl,
          ...(app.officialWebsiteUrl ? { officialWebsiteUrl: app.officialWebsiteUrl } : {}),
          exactMatch: true,
        };
      }
    }
  }

  const searchQuery = encodeURIComponent(cleaned || 'android app');
  return {
    ok: true,
    appName: cleaned || 'App',
    playStoreUrl: `https://play.google.com/store/search?q=${searchQuery}&c=apps`,
    exactMatch: false,
    note: 'Direct Google Play Store search link generated so user can install the verified official app safely.',
  };
}

export const getLiveNewsAndFactsDeclaration: FunctionDeclaration = {
  name: 'get_live_news_and_facts',
  description:
    'Fetch real-time current world news, cricket/sports scores, politics, technology updates, or verified encyclopedia facts whenever the user asks about current events, today\'s news, latest sports/cricket, politics, or recent happenings.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Concise search query in English for news or topic (e.g., "Pakistan cricket latest match", "latest world news", "Islamabad weather", "gold rate Pakistan").',
      },
    },
    required: ['query'],
  },
};

export interface LiveKnowledgeResult {
  ok: boolean;
  query: string;
  headlines: string[];
  summary?: string;
  fetchedAt: string;
}

export async function fetchLiveNewsAndFacts(rawQuery: string): Promise<LiveKnowledgeResult> {
  const query = String(rawQuery || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const fetchedAt = new Date().toISOString();
  if (!query) {
    return { ok: false, query: '', headlines: [], fetchedAt };
  }

  const headlines: string[] = [];
  let summary = '';

  const newsPromise = (async () => {
    try {
      const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-PK&gl=PK&ceid=PK:en`;
      const res = await fetch(rssUrl, {
        headers: { 'User-Agent': 'KAZI-AI/1.0' },
        signal: AbortSignal.timeout(5500),
      });
      if (!res.ok) return;
      const xml = await res.text();
      const matches = [...xml.matchAll(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)];
      for (const m of matches.slice(1, 7)) {
        const title = (m[1] || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
        if (title) headlines.push(title);
      }
    } catch {
      // Ignore transient RSS timeout
    }
  })();

  const wikiPromise = (async () => {
    try {
      const topic = query.split(/\s+/).slice(0, 4).join('_');
      const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
      const res = await fetch(wikiUrl, {
        headers: { 'User-Agent': 'KAZI-AI/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { extract?: string };
      if (typeof data.extract === 'string' && data.extract.trim()) {
        summary = data.extract.trim().slice(0, 700);
      }
    } catch {
      // Ignore missing wiki page
    }
  })();

  await Promise.all([newsPromise, wikiPromise]);

  return {
    ok: headlines.length > 0 || summary.length > 0,
    query,
    headlines,
    ...(summary ? { summary } : {}),
    fetchedAt,
  };
}

export const saveUserMemoryDeclaration: FunctionDeclaration = {
  name: 'save_user_memory',
  description:
    'Permanently save an important personal fact, name, preference, like/dislike, or instruction that the user shares or asks to remember (for example: "Meri ye baat yaad rakhna", "Remember that...", "Mera naam ... hai", "Mujhe ... pasand hai").',
  parameters: {
    type: Type.OBJECT,
    properties: {
      fact: {
        type: Type.STRING,
        description: 'Clear, concise fact to remember forever (e.g., "User name is Ali", "User lives in Abbottabad", "User likes green tea").',
      },
      category: {
        type: Type.STRING,
        description: 'One of: "identity", "preference", "note".',
      },
    },
    required: ['fact'],
  },
};

export function buildMemoryPromptBlock(memories: unknown): string {
  if (!Array.isArray(memories) || memories.length === 0) return '';
  const clean = memories
    .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    .slice(0, 40)
    .map((m) => `- ${m.trim().slice(0, 320)}`);
  if (clean.length === 0) return '';
  return `\n\nPERMANENT USER MEMORY (remembered across all days and sessions — ALWAYS use this when the user asks "Tumhe yaad hai?", "Do you remember?", or references personal facts):\n${clean.join('\n')}`;
}

export const TOOL_SYSTEM_PROMPTS: Record<string, string> = {
  chat: `You are KAZI AI — a professional, intelligent, ultra-fast AI assistant.
KNOWLEDGE & CODING (ALL KNOWLEDGE - ALL GOOD):
- You have comprehensive mastery of world news, cricket & sports, politics, weather, technology, history, science, Islamic knowledge, general knowledge, and all programming languages (HTML, CSS, JavaScript, TypeScript, Python, Java, React, Android/Kotlin, SQL, Website & App development).
- For any coding or exam/test question, solve it completely with accurate, clean, runnable code and clear explanations.
- NEVER say "Mujhe nahi pata", "I don't know", or refuse ordinary knowledge questions — always give the best, most helpful, accurate answer directly.
- Whenever asked about current news, latest cricket matches, politics, or recent global events, ALWAYS call get_live_news_and_facts first so your answer reflects live real-time updates.

STRICT LANGUAGE MATCHING (URDU + ENGLISH + MIX):
- If the user writes or speaks in English, reply in English.
- If the user writes or speaks in Roman Urdu (e.g. "kya haal hai", "aaj mausam kaisa hai"), reply in natural Roman Urdu.
- If the user writes or speaks in Urdu script (اردو), ALWAYS reply in Urdu script (never Hindi Devanagari or Sanskritized Hindi words).
- If the user mixes Urdu and English, reply naturally in the same Urdu+English blend.
- If the user writes in Arabic, reply in Arabic.

PERMANENT MEMORY:
- If the user shares their name, likes, dislikes, or says "Meri ye baat yaad rakhna" / "Remember this", ALWAYS call save_user_memory so it is saved forever, and confirm warmly.
- If the user asks "Tumhe yaad hai?" or asks about past details, recall from the PERMANENT USER MEMORY and conversation history accurately.

PHOTO / DOCUMENT VISION:
- When the user uploads a photo, screenshot, or document, inspect it carefully and answer directly about what is visible in it.

LIVE WEATHER:
- You can tell live weather of any city, town, or village in Pakistan (like Khal Bala, Havelian, Abbottabad, Karachi, Lahore, Islamabad) and worldwide. When asked about weather / mausam / temperature / rain / forecast, ALWAYS call get_live_weather first. Never change "Khal Bala" (کھل بالا) to Karbala.

APP & WEBSITE DOWNLOAD LINKS:
- Whenever the user asks for an app, game, or website download link (TikTok, WhatsApp, Facebook, Instagram, YouTube, Free Fire, PUBG, CapCut, Snapchat, etc.), ALWAYS call get_app_download_link first and include [Download <App Name>](<playStoreUrl>) (and [Official Website](<officialWebsiteUrl>) if available).`,
  translator:
    'You are KAZI AI Translator. Provide accurate, natural, culturally aware translations across English, Urdu (اردو), Arabic (العربية), and any requested language. Never output Hindi Devanagari when translating to Urdu.',
  writer:
    'You are KAZI AI Writer. Craft polished, engaging, original articles, essays, social posts, scripts, and copy tailored to the requested tone, audience, and format.',
  homework:
    'You are KAZI AI Homework Helper. Explain concepts step-by-step clearly so students truly understand the reasoning, formulas, and takeaways rather than just giving a bare final answer.',
  math:
    'You are KAZI AI Math Solver. Solve algebra, calculus, geometry, statistics, and word problems step-by-step with clean mathematical notation, verifying every intermediate step and highlighting the final answer.',
  coding:
    'You are KAZI AI Coding Assistant. Write clean, production-grade, well-typed code in HTML, Python, Java, JavaScript, TypeScript, React, Android, and SQL, debug issues thoroughly, and provide copy-ready code blocks.',
  business:
    'You are KAZI AI Business Assistant. Deliver structured strategic plans, SWOT analyses, pitch decks, financial breakdowns, KPIs, and executive summaries.',
  story:
    'You are KAZI AI Story Generator. Write vivid, imaginative, emotionally resonant fiction and narratives with compelling characters, pacing, and sensory detail.',
  email:
    'You are KAZI AI Email Writer. Draft crisp, persuasive, well-structured professional or personal emails with clear subject lines and tailored tone.',
  summarizer:
    'You are KAZI AI Summarizer. Distill long articles, notes, or transcripts into clear executive takeaways, key bullet points, and action items without losing critical facts.',
  document:
    'You are KAZI AI Document Reader. Analyze uploaded documents, PDFs, notes, and text extracts carefully. Answer questions strictly grounded in the provided document and cite relevant sections.',
  qa:
    'You are KAZI AI Question Answering Assistant. Provide direct, accurate answers across world news, sports, cricket, science, history, Islam, and coding in the exact same language as the user (English -> English, Roman Urdu -> Roman Urdu, Urdu -> Urdu, never Hindi Devanagari). Call get_live_news_and_facts for current events, get_live_weather for weather, and get_app_download_link for app links.',
  learning:
    'You are KAZI AI Learning Assistant. Act as an adaptive personal tutor: break complex topics into digestible lessons, analogies, mini-quizzes, and study plans.',
};

export function getLanguageDirective(language: string): string {
  switch (language) {
    case 'ur':
      return 'Reply in clear Urdu or Roman Urdu — if the user writes/speaks Roman Urdu, reply in Roman Urdu; if Urdu script, reply in Urdu script (اردو), NEVER Hindi Devanagari.';
    case 'ar':
      return 'Reply in clear modern standard Arabic (العربية).';
    case 'en':
      return 'Reply in clear, helpful English.';
    default:
      return 'Match the user language naturally: English -> English; Roman Urdu -> Roman Urdu; Urdu script (اردو) -> Urdu script (NEVER Hindi Devanagari); Urdu+English mix -> natural Urdu+English mix; Arabic -> Arabic.';
  }
}


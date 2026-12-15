import crypto from 'crypto';
import { Modality, ThinkingLevel } from '@google/genai';
import {
  ai,
  ttsAi,
  liveAi,
  geminiApiKey,
  formatGeminiError,
  withRetry,
  TOOL_SYSTEM_PROMPTS,
  getLanguageDirective,
  getLiveWeatherDeclaration,
  fetchWttrWeather,
  getAppDownloadLinkDeclaration,
  resolveAppDownloadLink,
  getLiveNewsAndFactsDeclaration,
  fetchLiveNewsAndFacts,
  saveUserMemoryDeclaration,
  buildMemoryPromptBlock,
} from '../../server/gemini.ts';
import {
  BUILT_IN_HUB_TOOLS,
  BUILT_IN_STUDIO_TOOLS,
  matchToolIdByQuery,
  parseCustomToolInput,
} from '../../src/lib/toolsCatalog.ts';
import { DEFAULT_APP_CONFIG, sanitizeAppConfig } from '../../src/lib/appConfig.ts';
import { syncLoadAppConfig, syncSaveAppConfig } from '../../server/cloudConfig.ts';
import type { AppConfig, CustomToolConfig } from '../../src/types.ts';

const ALLOWED_LANGUAGES = new Set(['auto', 'en', 'ur', 'ar']);
const ALLOWED_ASPECT_RATIOS = new Set(['1:1', '3:4', '4:3', '9:16', '16:9']);
const isValidVoiceId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);

const ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(process.env.ADMIN_PASSCODE || 'qazi_netlify_admin_secret_v1')
    .digest('hex');

const ADMIN_FALLBACK_SALT = '366ac217203d561ee8d3149f8728cf4f';
const ADMIN_FALLBACK_HASH =
  '7086a95371660ce779e5a74cf2f6fe1f9d10f3a14378260f8bb8032060c8f9860186b1e2af083af8ddecd192a1ef0367eb0cb434cf6be72c6dfaf22662c03752';

const CONFIG_TMP_FILE = '/tmp/qazi-app-config.json';
const LEGACY_TOOLS_TMP_FILE = '/tmp/qazi-admin-tools.json';

function verifyAdminPasscode(candidate: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const derived = crypto.scryptSync(candidate, ADMIN_FALLBACK_SALT, 64);
  const expected = Buffer.from(ADMIN_FALLBACK_HASH, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function signAdminToken(): string {
  const exp = Date.now() + 2 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(authHeader: string | null): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return decoded?.role === 'admin' && typeof decoded?.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

function findToolDisplayName(cfg: AppConfig, toolId: string): string {
  const custom = cfg.customTools.find((t) => t.id === toolId);
  if (custom) return custom.name;
  const studio = BUILT_IN_STUDIO_TOOLS.find((t) => t.id === toolId);
  if (studio) return studio.name;
  const hub = BUILT_IN_HUB_TOOLS.find((t) => t.id === toolId);
  if (hub) return hub.name;
  return toolId;
}

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
  attachmentBase64?: string;
  attachmentType?: string;
}

interface AttachmentInput {
  name: string;
  mimeType: string;
  base64Data?: string;
  textContent?: string;
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawPath = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api');
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (rawPath === '/api/health' && method === 'GET') {
    return jsonResponse({ ok: true, hasGeminiKey: Boolean(geminiApiKey) });
  }

  if (rawPath === '/api/public/items' && method === 'GET') {
    return jsonResponse({ items: [] });
  }

  const appConfig = await syncLoadAppConfig(CONFIG_TMP_FILE, LEGACY_TOOLS_TMP_FILE);
  const toolsState = {
    customTools: appConfig.customTools,
    deletedToolIds: appConfig.deletedToolIds,
  };

  if (rawPath === '/api/public/config' && method === 'GET') {
    return jsonResponse(appConfig);
  }

  if (rawPath === '/api/public/config/stream' && method === 'GET') {
    return new Response(`event: config\ndata: ${JSON.stringify(appConfig)}\n\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  }

  if (rawPath === '/api/public/tools' && method === 'GET') {
    return jsonResponse(toolsState);
  }

  if (rawPath === '/api/admin/login' && method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !verifyAdminPasscode(password)) {
      return jsonResponse({ error: 'Galat Password' }, 401);
    }
    return jsonResponse({ ok: true, token: signAdminToken(), toolsState, appConfig });
  }

  if (rawPath.startsWith('/api/admin/')) {
    if (!verifyAdminToken(req.headers.get('authorization'))) {
      return jsonResponse({ error: 'Unauthorized admin session.' }, 401);
    }

    if (rawPath === '/api/admin/config' && method === 'GET') {
      return jsonResponse(appConfig);
    }

    if (rawPath === '/api/admin/config' && method === 'PUT') {
      const patch = (await req.json().catch(() => ({}))) as Partial<AppConfig>;
      const merged = sanitizeAppConfig(
        {
          ...appConfig,
          ...(typeof patch.appName === 'string' ? { appName: patch.appName } : {}),
          ...(typeof patch.logoUrl === 'string' ? { logoUrl: patch.logoUrl } : {}),
          ...(typeof patch.primaryColor === 'string' ? { primaryColor: patch.primaryColor } : {}),
          ...(typeof patch.darkBgColor === 'string' ? { darkBgColor: patch.darkBgColor } : {}),
          ...(typeof patch.surfaceBgColor === 'string' ? { surfaceBgColor: patch.surfaceBgColor } : {}),
          ...(typeof patch.chatPlaceholder === 'string' ? { chatPlaceholder: patch.chatPlaceholder } : {}),
          ...(typeof patch.homeTitle === 'string' ? { homeTitle: patch.homeTitle } : {}),
          ...(typeof patch.homeSubtitle === 'string' ? { homeSubtitle: patch.homeSubtitle } : {}),
        },
        appConfig
      );
      const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, merged);
      return jsonResponse(saved);
    }

    if (rawPath === '/api/admin/config/reset' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const scope = typeof body.scope === 'string' ? body.scope : 'all';
      const next: AppConfig =
        scope === 'branding'
          ? {
              ...appConfig,
              appName: DEFAULT_APP_CONFIG.appName,
              logoUrl: DEFAULT_APP_CONFIG.logoUrl,
              primaryColor: DEFAULT_APP_CONFIG.primaryColor,
              darkBgColor: DEFAULT_APP_CONFIG.darkBgColor,
              surfaceBgColor: DEFAULT_APP_CONFIG.surfaceBgColor,
            }
          : scope === 'text'
            ? {
                ...appConfig,
                chatPlaceholder: DEFAULT_APP_CONFIG.chatPlaceholder,
                homeTitle: DEFAULT_APP_CONFIG.homeTitle,
                homeSubtitle: DEFAULT_APP_CONFIG.homeSubtitle,
              }
            : {
                ...DEFAULT_APP_CONFIG,
                customTools: appConfig.customTools,
                deletedToolIds: appConfig.deletedToolIds,
              };
      const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, next);
      return jsonResponse(saved);
    }

    if (rawPath === '/api/admin/tools' && method === 'GET') {
      return jsonResponse(toolsState);
    }

    if (rawPath === '/api/admin/tools' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      if (!rawText) {
        return jsonResponse({ error: 'Pehle box me tool ka naam likhein.' }, 400);
      }
      const matchedBuiltIn = matchToolIdByQuery(rawText, []);
      if (matchedBuiltIn && appConfig.deletedToolIds.includes(matchedBuiltIn)) {
        const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, {
          ...appConfig,
          deletedToolIds: appConfig.deletedToolIds.filter((id) => id !== matchedBuiltIn),
        });
        return jsonResponse({
          restoredToolId: matchedBuiltIn,
          restoredName: findToolDisplayName(saved, matchedBuiltIn),
          customTools: saved.customTools,
          deletedToolIds: saved.deletedToolIds,
          appConfig: saved,
        });
      }

      const { name, shortDesc, category } = parseCustomToolInput(rawText);
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 28) || 'tool';

      const newTool: CustomToolConfig = {
        id: `custom_${slug}_${crypto.randomBytes(2).toString('hex')}`,
        name,
        shortDesc,
        category,
        placeholder: `Write your request for ${name}...`,
        samplePrompt: `Help me with ${name}`,
        supportsAttachment: true,
        isCustom: true,
        systemPrompt: `You are ${appConfig.appName} — ${name}. ${shortDesc} Deliver accurate, helpful, structured output in the user's requested language.`,
        createdAt: Date.now(),
      };
      const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, {
        ...appConfig,
        customTools: [newTool, ...appConfig.customTools],
      });
      return jsonResponse(
        {
          added: newTool,
          customTools: saved.customTools,
          deletedToolIds: saved.deletedToolIds,
          appConfig: saved,
        },
        201
      );
    }

    if ((rawPath === '/api/admin/tools' || rawPath.startsWith('/api/admin/tools/')) && method === 'DELETE') {
      let clean = '';
      if (rawPath === '/api/admin/tools') {
        const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        clean = typeof body.query === 'string' ? body.query.trim() : '';
      } else {
        clean = decodeURIComponent(rawPath.slice('/api/admin/tools/'.length)).trim();
      }
      if (!clean) {
        return jsonResponse({ error: 'Delete karne ke liye tool select karein ya naam likhein.' }, 400);
      }

      const matchedId = matchToolIdByQuery(clean, appConfig.customTools) || clean;
      const customIdx = appConfig.customTools.findIndex(
        (t) => t.id === matchedId || t.name.toLowerCase() === clean.toLowerCase()
      );
      if (customIdx !== -1) {
        const removed = appConfig.customTools[customIdx];
        const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, {
          ...appConfig,
          customTools: appConfig.customTools.filter((_, i) => i !== customIdx),
        });
        return jsonResponse({
          deletedId: removed.id,
          deletedName: removed.name,
          customTools: saved.customTools,
          deletedToolIds: saved.deletedToolIds,
          appConfig: saved,
        });
      }

      const isBuiltIn =
        BUILT_IN_STUDIO_TOOLS.some((t) => t.id === matchedId) ||
        BUILT_IN_HUB_TOOLS.some((t) => t.id === matchedId);
      if (isBuiltIn) {
        const nextDeleted = appConfig.deletedToolIds.includes(matchedId)
          ? appConfig.deletedToolIds
          : [...appConfig.deletedToolIds, matchedId];
        const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, {
          ...appConfig,
          deletedToolIds: nextDeleted,
        });
        return jsonResponse({
          deletedId: matchedId,
          deletedName: findToolDisplayName(saved, matchedId),
          customTools: saved.customTools,
          deletedToolIds: saved.deletedToolIds,
          appConfig: saved,
        });
      }

      return jsonResponse({ error: `"${clean}" naam ka koi tool nahi mila.` }, 404);
    }

    if (rawPath.startsWith('/api/admin/tools/restore/') && method === 'POST') {
      const targetId = decodeURIComponent(rawPath.slice('/api/admin/tools/restore/'.length)).trim();
      const saved = await syncSaveAppConfig(CONFIG_TMP_FILE, {
        ...appConfig,
        deletedToolIds: appConfig.deletedToolIds.filter((id) => id !== targetId),
      });
      return jsonResponse({
        restoredToolId: targetId,
        customTools: saved.customTools,
        deletedToolIds: saved.deletedToolIds,
        appConfig: saved,
      });
    }
  }

  if (rawPath === '/api/weather' && method === 'GET') {
    const city = (url.searchParams.get('city') || '').trim();
    if (!city) {
      return jsonResponse({ error: 'City parameter is required.' }, 400);
    }
    const weather = await fetchWttrWeather(city);
    return jsonResponse(weather, weather.ok ? 200 : 502);
  }

  if (rawPath === '/api/chat/stream' && method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const requestedToolId = typeof body.toolId === 'string' ? body.toolId : 'chat';
    const customTool = appConfig.customTools.find((t) => t.id === requestedToolId);
    const toolId = customTool
      ? customTool.id
      : TOOL_SYSTEM_PROMPTS[requestedToolId]
        ? requestedToolId
        : 'chat';
    const language = typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language) ? body.language : 'auto';
    const useWebSearch = Boolean(body.useWebSearch);
    const memories = Array.isArray(body.memories) ? body.memories : [];
    const history: ChatHistoryItem[] = Array.isArray(body.history) ? (body.history as ChatHistoryItem[]).slice(-24) : [];
    const attachments: AttachmentInput[] = Array.isArray(body.attachments)
      ? (body.attachments as AttachmentInput[]).slice(0, 4)
      : [];

    if (!prompt && attachments.length === 0) {
      return jsonResponse({ error: 'Prompt or attachment is required.' }, 400);
    }
    if (prompt.length > 32000) {
      return jsonResponse({ error: 'Prompt exceeds maximum allowed length (32,000 characters).' }, 400);
    }

    const baseToolPrompt = customTool
      ? customTool.systemPrompt || `You are KAZI AI — ${customTool.name}. ${customTool.shortDesc}`
      : TOOL_SYSTEM_PROMPTS[toolId];
    const memoryBlock = buildMemoryPromptBlock(memories);
    const systemInstruction = `${baseToolPrompt}${memoryBlock}\n\nLanguage instruction: ${getLanguageDirective(language)}`;

    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
    for (const item of history) {
      if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
      const histParts: Array<Record<string, unknown>> = [];
      if (
        item.role === 'user' &&
        typeof item.attachmentBase64 === 'string' &&
        item.attachmentBase64 &&
        typeof item.attachmentType === 'string' &&
        item.attachmentType.startsWith('image/')
      ) {
        histParts.push({ inlineData: { mimeType: item.attachmentType, data: item.attachmentBase64 } });
      }
      histParts.push({ text: item.content.slice(0, 16000) });
      contents.push({ role: item.role === 'assistant' ? 'model' : 'user', parts: histParts });
    }

    const currentParts: Array<Record<string, unknown>> = [];
    for (const att of attachments) {
      if (att.textContent && typeof att.textContent === 'string') {
        currentParts.push({ text: `[Attached document: ${att.name}]\n${att.textContent.slice(0, 40000)}` });
      } else if (att.base64Data && att.mimeType) {
        currentParts.push({ inlineData: { mimeType: att.mimeType, data: att.base64Data } });
      }
    }
    if (prompt) {
      currentParts.push({ text: prompt });
    }
    contents.push({ role: 'user', parts: currentParts });

    const decls = [
      getLiveWeatherDeclaration,
      getAppDownloadLinkDeclaration,
      getLiveNewsAndFactsDeclaration,
      saveUserMemoryDeclaration,
    ];

    const buildModelConfig = (allowGoogleSearch: boolean, useLowThinking: boolean): Record<string, unknown> => {
      const cfg: Record<string, unknown> = { systemInstruction };
      if (toolId === 'chat' || toolId === 'qa') {
        if (allowGoogleSearch) {
          cfg.tools = [{ googleSearch: {} }, { functionDeclarations: decls }];
          cfg.toolConfig = { includeServerSideToolInvocations: true };
        } else {
          cfg.tools = [{ functionDeclarations: decls }];
        }
      } else if (allowGoogleSearch) {
        cfg.tools = [{ googleSearch: {} }, { functionDeclarations: [getLiveNewsAndFactsDeclaration] }];
        cfg.toolConfig = { includeServerSideToolInvocations: true };
      }
      if (useLowThinking) {
        cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      return cfg;
    };

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sendEvent = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };
        let sentAnyChunk = false;

        const streamWithTools = async (modelName: string, useLowThinking: boolean, allowGoogleSearch: boolean) => {
          const turnContents = contents.map((c) => ({ role: c.role, parts: [...c.parts] }));
          const modelConfig = buildModelConfig(allowGoogleSearch, useLowThinking);

          for (let step = 0; step < 3; step++) {
            const genStream = await ai.models.generateContentStream({
              model: modelName,
              contents: turnContents,
              config: modelConfig,
            });
            const collectedParts: Array<Record<string, unknown>> = [];
            const pendingCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> = [];

            for await (const chunk of genStream) {
              const candidateParts = chunk.candidates?.[0]?.content?.parts;
              if (Array.isArray(candidateParts)) {
                for (const part of candidateParts) {
                  collectedParts.push(part as unknown as Record<string, unknown>);
                  if (part.functionCall?.name) {
                    pendingCalls.push({
                      id: part.functionCall.id,
                      name: part.functionCall.name,
                      args: (part.functionCall.args as Record<string, unknown>) ?? {},
                    });
                  }
                }
              }
              if (chunk.text) {
                sentAnyChunk = true;
                sendEvent({ chunk: chunk.text });
              }
            }

            if (pendingCalls.length === 0) break;
            turnContents.push({ role: 'model', parts: collectedParts });

            const functionResponses: Array<Record<string, unknown>> = [];
            for (const call of pendingCalls) {
              if (call.name === 'get_live_weather') {
                const cityArg = typeof call.args?.city === 'string' ? call.args.city : prompt;
                const weatherResult = await fetchWttrWeather(cityArg);
                functionResponses.push({
                  functionResponse: {
                    ...(call.id ? { id: call.id } : {}),
                    name: 'get_live_weather',
                    response: weatherResult as unknown as Record<string, unknown>,
                  },
                });
              } else if (call.name === 'get_app_download_link') {
                const appArg = typeof call.args?.appName === 'string' ? call.args.appName : prompt;
                const appResult = resolveAppDownloadLink(appArg);
                functionResponses.push({
                  functionResponse: {
                    ...(call.id ? { id: call.id } : {}),
                    name: 'get_app_download_link',
                    response: appResult as unknown as Record<string, unknown>,
                  },
                });
              } else if (call.name === 'get_live_news_and_facts') {
                const queryArg = typeof call.args?.query === 'string' ? call.args.query : prompt;
                const knowledgeResult = await fetchLiveNewsAndFacts(queryArg);
                functionResponses.push({
                  functionResponse: {
                    ...(call.id ? { id: call.id } : {}),
                    name: 'get_live_news_and_facts',
                    response: knowledgeResult as unknown as Record<string, unknown>,
                  },
                });
              } else if (call.name === 'save_user_memory') {
                const factArg = typeof call.args?.fact === 'string' ? call.args.fact.trim() : '';
                const rawCat = typeof call.args?.category === 'string' ? call.args.category : 'note';
                const category = rawCat === 'identity' || rawCat === 'preference' ? rawCat : 'note';
                if (factArg) {
                  sendEvent({ memorySaved: { fact: factArg, category } });
                }
                functionResponses.push({
                  functionResponse: {
                    ...(call.id ? { id: call.id } : {}),
                    name: 'save_user_memory',
                    response: { ok: Boolean(factArg), saved: factArg, category },
                  },
                });
              }
            }
            if (functionResponses.length === 0) break;
            turnContents.push({ role: 'user', parts: functionResponses });
          }
        };

        try {
          try {
            await streamWithTools('gemini-3.5-flash-lite', false, useWebSearch);
          } catch (primaryErr) {
            const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
            const isTransient =
              msg.includes('503') ||
              msg.includes('429') ||
              msg.toLowerCase().includes('resource_exhausted') ||
              msg.toLowerCase().includes('unavailable') ||
              msg.toLowerCase().includes('high demand');
            if (!isTransient) throw primaryErr;
            if (sentAnyChunk) sendEvent({ reset: true });
            try {
              await withRetry(() => streamWithTools('gemini-3.5-flash-lite', false, false));
            } catch {
              if (sentAnyChunk) sendEvent({ reset: true });
              await withRetry(() => streamWithTools('gemini-4-hydrogen', true, false));
            }
          }
          sendEvent({ done: true });
        } catch (err) {
          const formatted = formatGeminiError(err, false);
          sendEvent({ error: formatted.message, code: formatted.code });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }

  if (rawPath === '/api/audio/transcribe' && method === 'POST') {
    try {
      const { base64Audio, mimeType, language } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof base64Audio !== 'string' || !base64Audio) {
        return jsonResponse({ error: 'Audio data is required.' }, 400);
      }
      const safeMime =
        typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0].trim()
          : 'audio/webm';
      const langHint =
        language === 'ur' || language === 'ur-PK'
          ? 'Listen carefully to the spoken audio. Primary language is Urdu (ur-PK) and English words may appear. If the speaker speaks Urdu or Roman Urdu (e.g. "Aaj mausam kaisa hai"), transcribe the exact spoken words in Roman Urdu or Urdu script — DO NOT translate to English and NEVER output Devanagari Hindi script. Output only the exact transcription text.'
          : language === 'en' || language === 'en-US'
            ? 'Listen carefully to the spoken English (en-US) audio. Transcribe the exact spoken English words accurately. Output only the transcription text.'
            : language === 'ar'
              ? 'The audio may be in Arabic or English. Transcribe accurately in the spoken script. Output only the spoken words.'
              : 'Auto-detect Urdu (ur-PK) and English (en-US). If the speaker speaks Urdu or Roman Urdu (like "Aaj mausam kaisa hai"), keep the exact Urdu or Roman Urdu words verbatim — DO NOT translate them into English and NEVER output Devanagari Hindi script. If they speak English, write exact English. Output only the clean transcription text.';

      const audioParts = [
        { inlineData: { mimeType: safeMime, data: base64Audio } },
        { text: langHint },
      ];

      let response;
      try {
        response = await withRetry(() =>
          ttsAi.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: { parts: audioParts },
          })
        );
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const lower = msg.toLowerCase();
        const shouldFallback =
          lower.includes('404') ||
          lower.includes('not_found') ||
          lower.includes('503') ||
          lower.includes('unavailable') ||
          lower.includes('429') ||
          lower.includes('resource_exhausted');
        if (!shouldFallback) throw primaryErr;

        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: { parts: audioParts },
            })
          );
        } catch {
          response = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: { parts: audioParts },
          });
        }
      }

      return jsonResponse({ text: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      return jsonResponse({ error: formatted.message, code: formatted.code }, formatted.status);
    }
  }

  if (rawPath === '/api/audio/tts' && method === 'POST') {
    try {
      const { text, voiceName, style } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof text !== 'string' || !text.trim()) {
        return jsonResponse({ error: 'Text is required for speech synthesis.' }, 400);
      }
      const selectedVoice = isValidVoiceId(voiceName) ? voiceName : 'achird';
      const speechPart: Record<string, unknown> = {
        text: text.trim().slice(0, 4000),
        speechMetadata: {
          style:
            typeof style === 'string' && style.trim()
              ? style.trim().slice(0, 120)
              : 'Calm, clear, natural male normal-paced speaking voice, warm and easy to understand',
        },
      };
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [{ role: 'user', parts: [speechPart] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } } },
        },
      });
      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return jsonResponse({ error: 'No audio returned by TTS model.' }, 502);
      }
      return jsonResponse({ audioDataUrl: `data:audio/wav;base64,${base64Audio}`, voiceName: selectedVoice });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      return jsonResponse({ error: formatted.message, code: formatted.code }, formatted.status);
    }
  }

  if (rawPath === '/api/audio/tts/stream' && method === 'POST') {
    const { text, voiceName, style } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim()) {
      return jsonResponse({ error: 'Text is required for speech synthesis.' }, 400);
    }
    const selectedVoice = isValidVoiceId(voiceName) ? voiceName : 'achird';
    const cleanText = text.trim().slice(0, 2500);
    const speechPart: Record<string, unknown> = {
      text: cleanText,
      speechMetadata: {
        style:
          typeof style === 'string' && style.trim()
            ? style.trim().slice(0, 120)
            : 'Calm, clear, natural male normal-paced speaking voice, warm and easy to understand',
      },
    };

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sendEvent = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };
        let sentAnyAudio = false;
        try {
          const responseStream = await ttsAi.models.generateContentStream({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [{ role: 'user', parts: [speechPart] }],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } } },
            },
          });
          for await (const chunk of responseStream) {
            const parts = chunk.candidates?.[0]?.content?.parts ?? [];
            for (const part of parts) {
              if (part.inlineData?.data) {
                sentAnyAudio = true;
                sendEvent({ audio: part.inlineData.data, sampleRate: 24000 });
              }
            }
          }
          sendEvent({ done: true });
        } catch (err) {
          if (!sentAnyAudio) {
            try {
              await new Promise<void>((resolve, reject) => {
                let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
                let finished = false;
                const finish = (errArg?: unknown) => {
                  if (finished) return;
                  finished = true;
                  try {
                    liveSession?.close();
                  } catch {
                    // ignore
                  }
                  if (errArg) reject(errArg);
                  else resolve();
                };
                liveAi.live
                  .connect({
                    model: 'gemini-4-live',
                    config: {
                      responseModalities: [Modality.AUDIO],
                      speechConfig: {
                        voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } },
                      },
                      systemInstruction:
                        'You are a natural text-to-speech reader. Speak ONLY the exact text provided by the user clearly at a normal calm conversational pace. Do not add greetings or extra words.',
                    },
                    callbacks: {
                      onmessage: (message) => {
                        if (finished) return;
                        const content = message.serverContent;
                        for (const part of content?.modelTurn?.parts ?? []) {
                          if (part.inlineData?.data) {
                            sentAnyAudio = true;
                            sendEvent({ audio: part.inlineData.data, sampleRate: 24000 });
                          }
                        }
                        if (content?.turnComplete) {
                          finish();
                        }
                      },
                      onerror: (liveErr) => finish(liveErr),
                      onclose: () => finish(),
                    },
                  })
                  .then((sess) => {
                    liveSession = sess;
                    if (finished) {
                      finish();
                      return;
                    }
                    sess.sendRealtimeInput({ text: cleanText });
                  })
                  .catch(finish);
              });
              sendEvent({ done: true });
              return;
            } catch (fallbackErr) {
              const formatted = formatGeminiError(fallbackErr, false);
              sendEvent({ error: formatted.message, code: formatted.code });
              return;
            }
          }
          const formatted = formatGeminiError(err, false);
          sendEvent({ error: formatted.message, code: formatted.code });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }

  if (rawPath === '/api/audio/voices' && method === 'GET') {
    const fallbackVoices = [
      { id: 'Kore', displayName: 'Kore', description: 'Warm, articulate balanced voice', languageCode: 'Multilingual' },
      { id: 'Puck', displayName: 'Puck', description: 'Energetic, bright conversational voice', languageCode: 'Multilingual' },
      { id: 'Charon', displayName: 'Charon', description: 'Deep, calm authoritative voice', languageCode: 'Multilingual' },
      { id: 'Fenrir', displayName: 'Fenrir', description: 'Clear, expressive storytelling voice', languageCode: 'Multilingual' },
      { id: 'Zephyr', displayName: 'Zephyr', description: 'Crisp, modern assistant voice', languageCode: 'Multilingual' },
    ];
    try {
      const result = await liveAi.voices.list({ type: ['prebuilt'], page_size: 20 });
      const voices = (result.voices ?? []).slice(0, 12).map((v) => ({
        id: v.id ?? 'Kore',
        displayName: v.display_name ?? v.id ?? 'Voice',
        description: v.description ?? 'Preset Gemini voice',
        languageCode: Array.isArray(v.language_code) ? v.language_code.join(', ') : (v.language_code ?? 'Multilingual'),
      }));
      return jsonResponse({ voices: voices.length > 0 ? voices : fallbackVoices });
    } catch {
      return jsonResponse({ voices: fallbackVoices });
    }
  }

  if (rawPath === '/api/image/generate' && method === 'POST') {
    try {
      const { prompt, style, aspectRatio, quality } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return jsonResponse({ error: 'Image prompt is required.' }, 400);
      }
      const safeAspect = typeof aspectRatio === 'string' && ALLOWED_ASPECT_RATIOS.has(aspectRatio) ? aspectRatio : '1:1';
      const styleSuffix = typeof style === 'string' && style !== 'none' && style.trim() ? `, in ${style.trim()} style` : '';
      const fullPrompt = `${prompt.trim().slice(0, 2000)}${styleSuffix}`;
      const model = quality === 'hd' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

      const response = await ai.models.generateContent({
        model,
        contents: { parts: [{ text: fullPrompt }] },
        config: { imageConfig: { aspectRatio: safeAspect, ...(model === 'gemini-nano-banana-2.1' ? { imageSize: '1K' } : {}) } },
      });

      let imageUrl: string | null = null;
      let textOutput = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          imageUrl = `data:${part.inlineData.mimeType ?? 'image/png'};base64,${part.inlineData.data}`;
        } else if (part.text) {
          textOutput += part.text;
        }
      }
      if (!imageUrl) return jsonResponse({ error: 'The model did not return an image asset.' }, 502);
      return jsonResponse({ imageUrl, caption: textOutput, model });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      return jsonResponse({ error: formatted.message, code: formatted.code, requiresPaidKey: formatted.requiresPaidKey }, formatted.status);
    }
  }

  if (rawPath === '/api/image/edit' && method === 'POST') {
    try {
      const { base64Image, mimeType, instruction, mode } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof base64Image !== 'string' || !base64Image) {
        return jsonResponse({ error: 'Source image is required.' }, 400);
      }
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png';
      let promptText = typeof instruction === 'string' ? instruction.trim() : '';
      if (mode === 'remove-bg') {
        promptText = `Remove the background cleanly and isolate the main subject on a pure solid studio background. ${promptText}`.trim();
      } else if (mode === 'enhance') {
        promptText = `Enhance lighting, sharpness, color balance, and clarity while preserving natural detail and subject identity. ${promptText}`.trim();
      }
      if (!promptText) return jsonResponse({ error: 'Editing instruction is required.' }, 400);

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: { parts: [{ inlineData: { data: base64Image, mimeType: safeMime } }, { text: promptText.slice(0, 1500) }] },
      });
      let imageUrl: string | null = null;
      let textOutput = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          imageUrl = `data:${part.inlineData.mimeType ?? 'image/png'};base64,${part.inlineData.data}`;
        } else if (part.text) {
          textOutput += part.text;
        }
      }
      if (!imageUrl) return jsonResponse({ error: 'The model did not return an edited image.' }, 502);
      return jsonResponse({ imageUrl, caption: textOutput });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      return jsonResponse({ error: formatted.message, code: formatted.code, requiresPaidKey: formatted.requiresPaidKey }, formatted.status);
    }
  }

  if (rawPath === '/api/image/analyze' && method === 'POST') {
    try {
      const { base64Image, mimeType, prompt } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof base64Image !== 'string' || !base64Image) {
        return jsonResponse({ error: 'Image data is required.' }, 400);
      }
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png';
      const userPrompt =
        typeof prompt === 'string' && prompt.trim()
          ? prompt.trim().slice(0, 2000)
          : 'Analyze this image in detail: describe the subject, composition, colors, any visible text, and suggest improvements.';

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: { parts: [{ inlineData: { mimeType: safeMime, data: base64Image } }, { text: userPrompt }] },
      });
      return jsonResponse({ analysis: response.text ?? '' });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      return jsonResponse({ error: formatted.message, code: formatted.code }, formatted.status);
    }
  }

  if (rawPath === '/api/video/generate' && method === 'POST') {
    try {
      const { prompt, aspectRatio, duration, resolution, base64Image, mimeType } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return jsonResponse({ error: 'Video prompt is required.' }, 400);
      }
      const safeAspect = aspectRatio === '9:16' ? '9:16' : '16:9';
      const safeResolution = typeof resolution === 'string' && ['360p', '720p', '1080p'].includes(resolution) ? resolution : '720p';
      const safeDuration = typeof duration === 'string' && /^(?:[3-9]|1[0-5])s$/.test(duration) ? duration : '5s';
      const input =
        typeof base64Image === 'string' && base64Image
          ? [
              {
                type: 'image' as const,
                mime_type: typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png',
                data: base64Image,
              },
              { type: 'text' as const, text: prompt.trim().slice(0, 1500) },
            ]
          : prompt.trim().slice(0, 1500);

      const interaction = await ai.interactions.create(
        {
          model: 'gemini-omni-1.2-flash',
          input,
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: 'video',
            aspect_ratio: safeAspect,
            duration: safeDuration,
            resolution: safeResolution,
          },
        },
        { timeout: 300000 }
      );
      const videoPart = interaction.output_video;
      if (!videoPart || (!videoPart.data && !videoPart.uri)) {
        return jsonResponse({ error: 'No video output returned by Gemini Omni Flash.' }, 502);
      }
      return jsonResponse({
        videoUrl: videoPart.data
          ? `data:${videoPart.mime_type || 'video/mp4'};base64,${videoPart.data}`
          : videoPart.uri,
        mimeType: videoPart.mime_type || 'video/mp4',
      });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      return jsonResponse({ error: formatted.message, code: formatted.code, requiresPaidKey: formatted.requiresPaidKey }, formatted.status);
    }
  }

  return jsonResponse({ error: `Route not found: ${rawPath}` }, 404);
}

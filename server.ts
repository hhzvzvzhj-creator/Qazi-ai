import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import { LiveServerMessage, Modality, ThinkingLevel } from '@google/genai';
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
} from './server/gemini.ts';
import {
  BUILT_IN_HUB_TOOLS,
  BUILT_IN_STUDIO_TOOLS,
  matchToolIdByQuery,
  parseCustomToolInput,
} from './src/lib/toolsCatalog.ts';
import { DEFAULT_APP_CONFIG, sanitizeAppConfig } from './src/lib/appConfig.ts';
import { loadLocalAppConfig, syncLoadAppConfig, syncSaveAppConfig } from './server/cloudConfig.ts';
import type { AdminToolsState, AppConfig, CustomToolConfig } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_LANGUAGES = new Set(['auto', 'en', 'ur', 'ar']);
const ALLOWED_ASPECT_RATIOS = new Set(['1:1', '3:4', '4:3', '9:16', '16:9']);
const isValidVoiceId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);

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

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const PORT = 3000;

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(geminiApiKey),
    });
  });

  app.get('/qazi-ai-netlify.zip', (_req, res) => {
    const zipPath = path.resolve(__dirname, '.exports', 'qazi-ai-netlify.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'Export package not generated yet.' });
      return;
    }
    res.download(zipPath, 'qazi-ai-netlify.zip');
  });

  // Admin Panel Security & State (Passcode verified strictly server-side)
  const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  const ADMIN_FALLBACK_SALT = '366ac217203d561ee8d3149f8728cf4f';
  const ADMIN_FALLBACK_HASH =
    '7086a95371660ce779e5a74cf2f6fe1f9d10f3a14378260f8bb8032060c8f9860186b1e2af083af8ddecd192a1ef0367eb0cb434cf6be72c6dfaf22662c03752';

  const verifyAdminPasscode = (candidate: string): boolean => {
    const envPass = process.env.ADMIN_PASSCODE?.trim();
    if (envPass) {
      const a = crypto.createHash('sha256').update(candidate).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      return crypto.timingSafeEqual(a, b);
    }
    const derived = crypto.scryptSync(candidate, ADMIN_FALLBACK_SALT, 64);
    const expected = Buffer.from(ADMIN_FALLBACK_HASH, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  };

  const signAdminToken = (): string => {
    const exp = Date.now() + 2 * 60 * 60 * 1000;
    const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
    const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  };

  const verifyAdminToken = (authHeader?: string): boolean => {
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
  };

  const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!verifyAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Unauthorized admin session.' });
      return;
    }
    next();
  };

  // Persistent Cloud OTA Config (App Name, Colors, Logo, Placeholder, Home Text, Tools)
  const DATA_DIR = path.resolve(__dirname, '.data');
  const APP_CONFIG_FILE = path.join(DATA_DIR, 'app-config.json');
  const LEGACY_TOOLS_FILE = path.join(DATA_DIR, 'admin-tools.json');

  let appConfig: AppConfig = loadLocalAppConfig(APP_CONFIG_FILE, LEGACY_TOOLS_FILE);
  syncLoadAppConfig(APP_CONFIG_FILE, LEGACY_TOOLS_FILE)
    .then((remote) => {
      appConfig = remote;
    })
    .catch(() => {});

  const configSubscribers = new Set<express.Response>();

  const broadcastAppConfig = (cfg: AppConfig) => {
    const payload = `event: config\ndata: ${JSON.stringify(cfg)}\n\n`;
    for (const client of configSubscribers) {
      if (!client.writableEnded) {
        client.write(payload);
      } else {
        configSubscribers.delete(client);
      }
    }
  };

  const persistAndBroadcastConfig = async (nextConfig: AppConfig): Promise<AppConfig> => {
    appConfig = await syncSaveAppConfig(APP_CONFIG_FILE, nextConfig);
    broadcastAppConfig(appConfig);
    return appConfig;
  };

  const getToolsState = (): AdminToolsState => ({
    customTools: appConfig.customTools,
    deletedToolIds: appConfig.deletedToolIds,
  });

  const findToolDisplayName = (toolId: string): string => {
    const custom = appConfig.customTools.find((t) => t.id === toolId);
    if (custom) return custom.name;
    const studio = BUILT_IN_STUDIO_TOOLS.find((t) => t.id === toolId);
    if (studio) return studio.name;
    const hub = BUILT_IN_HUB_TOOLS.find((t) => t.id === toolId);
    if (hub) return hub.name;
    return toolId;
  };

  app.get('/api/public/items', (_req, res) => {
    res.json({ items: [] });
  });

  app.get('/api/public/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(appConfig);
  });

  app.get('/api/public/config/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.write(`event: config\ndata: ${JSON.stringify(appConfig)}\n\n`);

    configSubscribers.add(res);
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      configSubscribers.delete(res);
    });
  });

  app.get('/api/public/tools', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(getToolsState());
  });

  app.post('/api/admin/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || !verifyAdminPasscode(password)) {
      res.status(401).json({ error: 'Galat Password' });
      return;
    }
    const token = signAdminToken();
    res.json({ ok: true, token, toolsState: getToolsState(), appConfig });
  });

  app.get('/api/admin/config', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(appConfig);
  });

  app.put('/api/admin/config', requireAdmin, async (req, res) => {
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<AppConfig>;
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
    const saved = await persistAndBroadcastConfig(merged);
    res.json(saved);
  });

  app.post('/api/admin/config/reset', requireAdmin, async (req, res) => {
    const scope = typeof req.body?.scope === 'string' ? req.body.scope : 'all';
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
    const saved = await persistAndBroadcastConfig(next);
    res.json(saved);
  });

  app.get('/api/admin/tools', requireAdmin, (_req, res) => {
    res.json(getToolsState());
  });

  app.post('/api/admin/tools', requireAdmin, async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Pehle box me tool ka naam likhein.' });
      return;
    }

    // If Admin types the name of a previously deleted built-in tool, restore it directly
    const matchedBuiltIn = matchToolIdByQuery(rawText, []);
    if (matchedBuiltIn && appConfig.deletedToolIds.includes(matchedBuiltIn)) {
      const next = {
        ...appConfig,
        deletedToolIds: appConfig.deletedToolIds.filter((id) => id !== matchedBuiltIn),
      };
      const saved = await persistAndBroadcastConfig(next);
      res.status(200).json({
        restoredToolId: matchedBuiltIn,
        restoredName: findToolDisplayName(matchedBuiltIn),
        customTools: saved.customTools,
        deletedToolIds: saved.deletedToolIds,
        appConfig: saved,
      });
      return;
    }

    const { name, shortDesc, category } = parseCustomToolInput(rawText);
    const slug = name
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

    const next = {
      ...appConfig,
      customTools: [newTool, ...appConfig.customTools],
    };
    const saved = await persistAndBroadcastConfig(next);
    res.status(201).json({
      added: newTool,
      customTools: saved.customTools,
      deletedToolIds: saved.deletedToolIds,
      appConfig: saved,
    });
  });

  const handleDeleteTool = async (targetQueryOrId: string, res: express.Response) => {
    const clean = targetQueryOrId.trim();
    if (!clean) {
      res.status(400).json({ error: 'Delete karne ke liye tool select karein ya naam likhein.' });
      return;
    }

    const matchedId = matchToolIdByQuery(clean, appConfig.customTools) || clean;

    const customIdx = appConfig.customTools.findIndex(
      (t) => t.id === matchedId || t.name.toLowerCase() === clean.toLowerCase()
    );
    if (customIdx !== -1) {
      const removed = appConfig.customTools[customIdx];
      const nextCustom = appConfig.customTools.filter((_, i) => i !== customIdx);
      const saved = await persistAndBroadcastConfig({ ...appConfig, customTools: nextCustom });
      res.json({
        deletedId: removed.id,
        deletedName: removed.name,
        customTools: saved.customTools,
        deletedToolIds: saved.deletedToolIds,
        appConfig: saved,
      });
      return;
    }

    const isBuiltIn =
      BUILT_IN_STUDIO_TOOLS.some((t) => t.id === matchedId) ||
      BUILT_IN_HUB_TOOLS.some((t) => t.id === matchedId);
    if (isBuiltIn) {
      const nextDeleted = appConfig.deletedToolIds.includes(matchedId)
        ? appConfig.deletedToolIds
        : [...appConfig.deletedToolIds, matchedId];
      const saved = await persistAndBroadcastConfig({ ...appConfig, deletedToolIds: nextDeleted });
      res.json({
        deletedId: matchedId,
        deletedName: findToolDisplayName(matchedId),
        customTools: saved.customTools,
        deletedToolIds: saved.deletedToolIds,
        appConfig: saved,
      });
      return;
    }

    res.status(404).json({ error: `"${clean}" naam ka koi tool nahi mila.` });
  };

  app.delete('/api/admin/tools', requireAdmin, async (req, res) => {
    const queryText = typeof req.body?.query === 'string' ? req.body.query : '';
    await handleDeleteTool(queryText, res);
  });

  app.delete('/api/admin/tools/:id', requireAdmin, async (req, res) => {
    const targetId = typeof req.params.id === 'string' ? req.params.id : '';
    await handleDeleteTool(targetId, res);
  });

  app.post('/api/admin/tools/restore/:id', requireAdmin, async (req, res) => {
    const targetId = typeof req.params.id === 'string' ? req.params.id : '';
    const nextDeleted = appConfig.deletedToolIds.filter((id) => id !== targetId);
    const saved = await persistAndBroadcastConfig({ ...appConfig, deletedToolIds: nextDeleted });
    res.json({
      restoredToolId: targetId,
      customTools: saved.customTools,
      deletedToolIds: saved.deletedToolIds,
      appConfig: saved,
    });
  });

  // 0. Direct Live Weather Lookup Endpoint (wttr.in)
  app.get('/api/weather', async (req, res) => {
    const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    if (!city) {
      res.status(400).json({ error: 'City parameter is required.' });
      return;
    }
    const weather = await fetchWttrWeather(city);
    res.status(weather.ok ? 200 : 502).json(weather);
  });

  // 1. Streaming Chat & AI Tools Endpoint (SSE)
  app.post('/api/chat/stream', async (req, res) => {
    const body = req.body ?? {};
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
    const history: ChatHistoryItem[] = Array.isArray(body.history) ? body.history.slice(-24) : [];
    const attachments: AttachmentInput[] = Array.isArray(body.attachments) ? body.attachments.slice(0, 4) : [];

    if (!prompt && attachments.length === 0) {
      res.status(400).json({ error: 'Prompt or attachment is required.' });
      return;
    }

    if (prompt.length > 32000) {
      res.status(400).json({ error: 'Prompt exceeds maximum allowed length (32,000 characters).' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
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
          histParts.push({
            inlineData: {
              mimeType: item.attachmentType,
              data: item.attachmentBase64,
            },
          });
        }
        histParts.push({ text: item.content.slice(0, 16000) });
        contents.push({
          role: item.role === 'assistant' ? 'model' : 'user',
          parts: histParts,
        });
      }

      const currentParts: Array<Record<string, unknown>> = [];
      for (const att of attachments) {
        if (att.textContent && typeof att.textContent === 'string') {
          currentParts.push({
            text: `[Attached document: ${att.name}]\n${att.textContent.slice(0, 40000)}`,
          });
        } else if (att.base64Data && att.mimeType) {
          currentParts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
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
        const cfg: Record<string, unknown> = {
          systemInstruction,
        };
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

      let sentAnyChunk = false;

      const streamWithTools = async (modelName: string, useLowThinking: boolean, allowGoogleSearch: boolean) => {
        const turnContents = contents.map((c) => ({ role: c.role, parts: [...c.parts] }));
        const modelConfig = buildModelConfig(allowGoogleSearch, useLowThinking);

        for (let step = 0; step < 3; step++) {
          const stream = await ai.models.generateContentStream({
            model: modelName,
            contents: turnContents,
            config: modelConfig,
          });

          const collectedParts: Array<Record<string, unknown>> = [];
          const pendingCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> = [];

          for await (const chunk of stream) {
            const candidateParts = chunk.candidates?.[0]?.content?.parts;
            if (Array.isArray(candidateParts)) {
              for (const part of candidateParts) {
                const partObj = part as unknown as Record<string, unknown>;
                collectedParts.push(partObj);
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

          if (pendingCalls.length === 0) {
            break;
          }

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

          if (functionResponses.length === 0) {
            break;
          }

          turnContents.push({ role: 'user', parts: functionResponses });
        }
      };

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

        if (sentAnyChunk) {
          sendEvent({ reset: true });
        }

        try {
          // If googleSearch caused 429 quota, retry cleanly without built-in googleSearch (using zero-quota live news/wiki tool)
          await withRetry(() => streamWithTools('gemini-3.5-flash-lite', false, false));
        } catch {
          if (sentAnyChunk) {
            sendEvent({ reset: true });
          }
          await withRetry(() => streamWithTools('gemini-4-hydrogen', true, false));
        }
      }

      sendEvent({ done: true });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      sendEvent({ error: formatted.message, code: formatted.code });
      res.end();
    }
  });

  // 2. Audio Transcription (gemini-3.5-transcribe)
  app.post('/api/audio/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType, language } = req.body ?? {};
      if (typeof base64Audio !== 'string' || !base64Audio) {
        res.status(400).json({ error: 'Audio data is required.' });
        return;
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

      res.json({ text: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 3. Text-to-Speech (gemini-3.8-flash-lite-tts)
  app.post('/api/audio/tts', async (req, res) => {
    try {
      const { text, voiceName, style } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const selectedVoice = isValidVoiceId(voiceName) ? voiceName : 'achird';
      const cleanText = text.trim().slice(0, 4000);
      const speechPart: Record<string, unknown> = {
        text: cleanText,
        speechMetadata: {
          style:
            typeof style === 'string' && style.trim()
              ? style.trim().slice(0, 120)
              : 'Calm, clear, natural male normal-paced speaking voice, warm and easy to understand',
        },
      };

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [speechPart],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'No audio returned by TTS model.' });
        return;
      }

      res.json({
        audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
        voiceName: selectedVoice,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 3b. Streaming Text-to-Speech (gemini-3.8-flash-lite-tts with liveAi fallback -> 24kHz L16 PCM SSE chunks)
  app.post('/api/audio/tts/stream', async (req, res) => {
    const { text, voiceName, style } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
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

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    let sentAnyAudio = false;

    try {
      const responseStream = await ttsAi.models.generateContentStream({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [speechPart],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
          abortSignal: abortController.signal,
        },
      });

      for await (const chunk of responseStream) {
        if (abortController.signal.aborted) break;
        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          const pcmBase64 = part.inlineData?.data;
          if (pcmBase64) {
            sentAnyAudio = true;
            sendEvent({ audio: pcmBase64, sampleRate: 24000 });
          }
        }
      }

      if (!abortController.signal.aborted) {
        sendEvent({ done: true });
      }
      res.end();
    } catch (err) {
      if (!abortController.signal.aborted && !sentAnyAudio) {
        // Fallback to gemini-4-live audio synthesis when TTS model hits quota/429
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

            abortController.signal.addEventListener('abort', () => finish(), { once: true });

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
                  onmessage: (message: LiveServerMessage) => {
                    if (abortController.signal.aborted || finished) return;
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
                if (abortController.signal.aborted || finished) {
                  finish();
                  return;
                }
                sess.sendRealtimeInput({ text: cleanText });
              })
              .catch(finish);
          });

          if (!abortController.signal.aborted) {
            sendEvent({ done: true });
          }
          res.end();
          return;
        } catch (fallbackErr) {
          if (!abortController.signal.aborted) {
            const formatted = formatGeminiError(fallbackErr, false);
            sendEvent({ error: formatted.message, code: formatted.code });
          }
          res.end();
          return;
        }
      }

      if (!abortController.signal.aborted) {
        const formatted = formatGeminiError(err, false);
        sendEvent({ error: formatted.message, code: formatted.code });
      }
      res.end();
    }
  });

  // 4. List Available Voices
  app.get('/api/audio/voices', async (_req, res) => {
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
      res.json({ voices: voices.length > 0 ? voices : fallbackVoices });
    } catch {
      res.json({ voices: fallbackVoices });
    }
  });

  // 5. Image Generation (Paid Gemini model: gemini-3.1-flash-lite-image / gemini-nano-banana-2.1)
  app.post('/api/image/generate', async (req, res) => {
    try {
      const { prompt, style, aspectRatio, quality } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Image prompt is required.' });
        return;
      }

      const safeAspect = typeof aspectRatio === 'string' && ALLOWED_ASPECT_RATIOS.has(aspectRatio) ? aspectRatio : '1:1';
      const styleSuffix = typeof style === 'string' && style !== 'none' && style.trim() ? `, in ${style.trim()} style` : '';
      const fullPrompt = `${prompt.trim().slice(0, 2000)}${styleSuffix}`;
      const model = quality === 'hd' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

      const response = await ai.models.generateContent({
        model,
        contents: { parts: [{ text: fullPrompt }] },
        config: {
          imageConfig: {
            aspectRatio: safeAspect,
            ...(model === 'gemini-nano-banana-2.1' ? { imageSize: '1K' } : {}),
          },
        },
      });

      let imageUrl: string | null = null;
      let textOutput = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          imageUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          textOutput += part.text;
        }
      }

      if (!imageUrl) {
        res.status(502).json({ error: 'The model did not return an image asset.' });
        return;
      }

      res.json({ imageUrl, caption: textOutput, model });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        requiresPaidKey: formatted.requiresPaidKey,
      });
    }
  });

  // 6. Image Editing / Background Removal / Enhancement (gemini-3.1-flash-lite-image)
  app.post('/api/image/edit', async (req, res) => {
    try {
      const { base64Image, mimeType, instruction, mode } = req.body ?? {};
      if (typeof base64Image !== 'string' || !base64Image) {
        res.status(400).json({ error: 'Source image is required.' });
        return;
      }
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png';

      let promptText = typeof instruction === 'string' ? instruction.trim() : '';
      if (mode === 'remove-bg') {
        promptText = `Remove the background cleanly and isolate the main subject on a pure solid studio background. ${promptText}`.trim();
      } else if (mode === 'enhance') {
        promptText = `Enhance lighting, sharpness, color balance, and clarity while preserving natural detail and subject identity. ${promptText}`.trim();
      }
      if (!promptText) {
        res.status(400).json({ error: 'Editing instruction is required.' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [
            { inlineData: { data: base64Image, mimeType: safeMime } },
            { text: promptText.slice(0, 1500) },
          ],
        },
      });

      let imageUrl: string | null = null;
      let textOutput = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          imageUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          textOutput += part.text;
        }
      }

      if (!imageUrl) {
        res.status(502).json({ error: 'The model did not return an edited image.' });
        return;
      }

      res.json({ imageUrl, caption: textOutput });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        requiresPaidKey: formatted.requiresPaidKey,
      });
    }
  });

  // 7. Image Vision Analysis (Standard gemini-4-hydrogen — works on free or paid key)
  app.post('/api/image/analyze', async (req, res) => {
    try {
      const { base64Image, mimeType, prompt } = req.body ?? {};
      if (typeof base64Image !== 'string' || !base64Image) {
        res.status(400).json({ error: 'Image data is required.' });
        return;
      }
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png';
      const userPrompt =
        typeof prompt === 'string' && prompt.trim()
          ? prompt.trim().slice(0, 2000)
          : 'Analyze this image in detail: describe the subject, composition, colors, any visible text, and suggest improvements.';

      let response;
      try {
        response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType: safeMime, data: base64Image } },
              { text: userPrompt },
            ],
          },
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isTransient =
          msg.includes('503') ||
          msg.includes('429') ||
          msg.toLowerCase().includes('resource_exhausted') ||
          msg.toLowerCase().includes('unavailable') ||
          msg.toLowerCase().includes('high demand');
        if (!isTransient) throw primaryErr;
        response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: {
              parts: [
                { inlineData: { mimeType: safeMime, data: base64Image } },
                { text: userPrompt },
              ],
            },
          })
        );
      }

      res.json({ analysis: response.text ?? '' });
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 8. Video Generation (Text-to-Video & Image-to-Video via gemini-omni-1.2-flash)
  app.post('/api/video/generate', async (req, res) => {
    try {
      const { prompt, aspectRatio, duration, resolution, base64Image, mimeType } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Video prompt is required.' });
        return;
      }

      const safeAspect = aspectRatio === '9:16' ? '9:16' : '16:9';
      const safeResolution = ['360p', '720p', '1080p'].includes(resolution) ? resolution : '720p';
      const safeDuration = typeof duration === 'string' && /^(?:[3-9]|1[0-5])s$/.test(duration) ? duration : '5s';

      const input =
        typeof base64Image === 'string' && base64Image
          ? [
              {
                type: 'image' as const,
                mime_type: typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png',
                data: base64Image,
              },
              {
                type: 'text' as const,
                text: prompt.trim().slice(0, 1500),
              },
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
        res.status(502).json({ error: 'No video output returned by Gemini Omni Flash.' });
        return;
      }

      res.json({
        videoUrl: videoPart.data
          ? `data:${videoPart.mime_type || 'video/mp4'};base64,${videoPart.data}`
          : videoPart.uri,
        mimeType: videoPart.mime_type || 'video/mp4',
      });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        requiresPaidKey: formatted.requiresPaidKey,
      });
    }
  });

  // 9. WebSocket Bridge for Real-Time Gemini Live AI Voice (/ws/live)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, reqUrl);
      });
    }
  });

  wss.on('connection', async (clientWs: WebSocket, reqUrl: URL) => {
    const voiceParam = reqUrl.searchParams.get('voice') || 'achird';
    const voiceName = isValidVoiceId(voiceParam) ? voiceParam : 'achird';
    const langParam = reqUrl.searchParams.get('lang') || 'auto';
    const modeParam = reqUrl.searchParams.get('mode') || 'assistant'; // 'assistant' or 'translate'
    const targetLang = reqUrl.searchParams.get('targetLang') || 'ur';
    const shouldGreet = reqUrl.searchParams.get('greet') === '1';
    const manualVad = reqUrl.searchParams.get('manualVad') === '1';

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosed = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    };

    try {
      if (modeParam === 'translate') {
        session = await liveAi.live.connect({
          model: 'gemini-4-live-translate',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode: targetLang,
              echoTargetLanguage: false,
            },
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (isClosed || clientWs.readyState !== WebSocket.OPEN) return;
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                clientWs.send(JSON.stringify({ inputTranscript: content.inputTranscription.text }));
              }
              if (content?.outputTranscription?.text) {
                clientWs.send(JSON.stringify({ outputTranscript: content.outputTranscription.text }));
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
                }
              }
              if (content?.interrupted) {
                clientWs.send(JSON.stringify({ interrupted: true }));
              }
              if (content?.turnComplete) {
                clientWs.send(JSON.stringify({ turnComplete: true }));
              }
            },
            onerror: (err) => {
              if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ error: String(err) }));
              }
            },
            onclose: () => {
              if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
                clientWs.close();
              }
            },
          },
        });
      } else {
        const brandName = appConfig.appName || 'KAZI AI';
        const chatVoiceInstruction = [
          `You are ${brandName}, a smart, warm, highly knowledgeable assistant inside a ChatGPT-style Live Voice & Chat app.`,
          `Speak with a natural, warm male voice at a normal, calm conversational speed—clear and natural, never fast or rushed.`,
          `Start answering right away in 1 to 3 clear, natural sentences unless asked for a detailed breakdown or code.`,
          `Never read asterisks, markdown symbols, or raw URLs aloud.`,
          `ALL KNOWLEDGE: You know world news, cricket & sports, politics, weather, technology, history, science, Islam, and all coding languages (HTML, Python, Java, Web/App dev). Never say "Mujhe nahi pata" — always give the best accurate answer.`,
          `Live news & facts: when asked about current world news, cricket matches, politics, or recent happenings, call get_live_news_and_facts first.`,
          `Permanent memory: when the user shares their name, likes, dislikes, or says "Meri ye baat yaad rakhna" / "Remember this", call save_user_memory first so it is stored permanently, and acknowledge warmly. When asked "Tumhe yaad hai?", answer accurately from the memory context provided in conversation.`,
          `CRITICAL SCRIPT & LANGUAGE RULE: Support BOTH Urdu + English + mix. If the user speaks English, reply in English. If Roman Urdu or Urdu, ALWAYS reply in natural Roman Urdu or Urdu script (اردو)—NEVER output Devanagari Hindi script or Sanskritized Hindi words! If mixed Urdu+English, reply naturally in mixed Urdu+English. If Arabic, reply in Arabic.`,
          `Live weather: when asked about weather or temperature anywhere, ALWAYS call get_live_weather first. Khal Bala is a village near Havelian, Pakistan (never confuse Khal Bala with Karbala).`,
          `App downloads: when asked for an app, game, or website download link (TikTok, WhatsApp, Facebook, Instagram, YouTube, Free Fire, PUBG, CapCut, etc.), ALWAYS call get_app_download_link first and give a short friendly reply saying the download link is below.`,
          getLanguageDirective(langParam),
        ].join(' ');

        session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(manualVad
              ? { realtimeInputConfig: { automaticActivityDetection: { disabled: true } } }
              : {}),
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            tools: [
              {
                functionDeclarations: [
                  getLiveWeatherDeclaration,
                  getAppDownloadLinkDeclaration,
                  getLiveNewsAndFactsDeclaration,
                  saveUserMemoryDeclaration,
                ],
              },
            ],
            systemInstruction: chatVoiceInstruction,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (isClosed || clientWs.readyState !== WebSocket.OPEN) return;

              const functionCalls = message.toolCall?.functionCalls;
              if (functionCalls && functionCalls.length > 0 && session) {
                const activeSession = session;
                clientWs.send(JSON.stringify({ toolPending: true }));
                Promise.all(
                  functionCalls.map(async (fc) => {
                    if (fc.name === 'get_live_weather') {
                      const rawCity =
                        fc.args && typeof (fc.args as Record<string, unknown>).city === 'string'
                          ? String((fc.args as Record<string, unknown>).city)
                          : 'Khal Bala';
                      const result = await fetchWttrWeather(rawCity);
                      return { id: fc.id, name: fc.name, response: { result } };
                    }
                    if (fc.name === 'get_app_download_link') {
                      const rawApp =
                        fc.args && typeof (fc.args as Record<string, unknown>).appName === 'string'
                          ? String((fc.args as Record<string, unknown>).appName)
                          : '';
                      const result = resolveAppDownloadLink(rawApp);
                      if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
                        clientWs.send(JSON.stringify({ toolLink: result }));
                      }
                      return { id: fc.id, name: fc.name, response: { result } };
                    }
                    if (fc.name === 'get_live_news_and_facts') {
                      const rawQuery =
                        fc.args && typeof (fc.args as Record<string, unknown>).query === 'string'
                          ? String((fc.args as Record<string, unknown>).query)
                          : '';
                      const result = await fetchLiveNewsAndFacts(rawQuery);
                      return { id: fc.id, name: fc.name, response: { result } };
                    }
                    if (fc.name === 'save_user_memory') {
                      const factArg =
                        fc.args && typeof (fc.args as Record<string, unknown>).fact === 'string'
                          ? String((fc.args as Record<string, unknown>).fact).trim()
                          : '';
                      const rawCat =
                        fc.args && typeof (fc.args as Record<string, unknown>).category === 'string'
                          ? String((fc.args as Record<string, unknown>).category)
                          : 'note';
                      const category = rawCat === 'identity' || rawCat === 'preference' ? rawCat : 'note';
                      if (factArg && !isClosed && clientWs.readyState === WebSocket.OPEN) {
                        clientWs.send(JSON.stringify({ memorySaved: { fact: factArg, category } }));
                      }
                      return { id: fc.id, name: fc.name, response: { ok: Boolean(factArg), saved: factArg } };
                    }
                    return { id: fc.id, name: fc.name, response: { error: 'Unsupported tool' } };
                  })
                )
                  .then((functionResponses) => {
                    if (!isClosed) {
                      activeSession.sendToolResponse({ functionResponses });
                    }
                  })
                  .catch(() => {});
              }

              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                clientWs.send(JSON.stringify({ inputTranscript: content.inputTranscription.text }));
              }
              if (content?.outputTranscription?.text) {
                clientWs.send(JSON.stringify({ outputTranscript: content.outputTranscription.text }));
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
                }
              }
              if (content?.interrupted) {
                clientWs.send(JSON.stringify({ interrupted: true }));
              }
              if (content?.turnComplete) {
                clientWs.send(JSON.stringify({ turnComplete: true }));
              }
            },
            onerror: (err) => {
              if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ error: String(err) }));
              }
            },
            onclose: () => {
              if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
                clientWs.close();
              }
            },
          },
        });
      }

      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ ready: true }));

        if (shouldGreet && modeParam !== 'translate' && session) {
          const greetPrompt =
            langParam === 'ur'
              ? 'Caller just connected. Greet warmly in 3 to 5 spoken Urdu words.'
              : langParam === 'ar'
                ? 'Caller just connected. Greet warmly in 3 to 5 spoken Arabic words.'
                : 'Caller just connected. Greet warmly in 3 to 5 words like "Hello, I\'m listening!"';
          try {
            session.sendRealtimeInput({ text: greetPrompt });
          } catch {
            // Ignore greeting error if session already closed
          }
        }
      }

      pingTimer = setInterval(() => {
        if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
          try {
            clientWs.ping();
          } catch {
            // Ignore ping errors
          }
        }
      }, 20000);
    } catch (err) {
      const formatted = formatGeminiError(err, false);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ error: formatted.message }));
        clientWs.close();
      }
      cleanup();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || isClosed) return;
      try {
        const msg = JSON.parse(raw.toString());
        const turnsToSend: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
        if (Array.isArray(msg.memories) && msg.memories.length > 0) {
          const memBlock = buildMemoryPromptBlock(msg.memories);
          if (memBlock) {
            turnsToSend.push({
              role: 'user',
              parts: [{ text: `[Context - Permanent User Memory to always remember and recall when asked]${memBlock}` }],
            });
          }
        }
        if (Array.isArray(msg.history) && msg.history.length > 0) {
          const histTurns = msg.history
            .slice(-12)
            .filter(
              (item: unknown): item is { role?: string; content?: string } =>
                Boolean(item && typeof item === 'object' && typeof (item as { content?: unknown }).content === 'string')
            )
            .map((item: { role?: string; content?: string }) => ({
              role: item.role === 'assistant' ? ('model' as const) : ('user' as const),
              parts: [{ text: String(item.content || '').slice(0, 2000) }],
            }))
            .filter((t: { parts: Array<{ text: string }> }) => t.parts[0].text.trim().length > 0);
          turnsToSend.push(...histTurns);
        }
        if (turnsToSend.length > 0) {
          session.sendClientContent({ turns: turnsToSend, turnComplete: false });
        } else if (msg.activityStart === true) {
          session.sendRealtimeInput({ activityStart: {} });
        } else if (msg.activityEnd === true) {
          session.sendRealtimeInput({ activityEnd: {} });
        } else if (typeof msg.audio === 'string' && msg.audio) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.audioStreamEnd === true) {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } else if (typeof msg.text === 'string' && msg.text.trim()) {
          session.sendRealtimeInput({ text: msg.text.trim() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  // Vite / Static Middleware
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use((req, _res, next) => {
      if (req.url === '/sw.js') {
        req.url = '/dev-sw.js?dev-sw';
      }
      next();
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QAZI AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QAZI AI server:', err);
  process.exit(1);
});

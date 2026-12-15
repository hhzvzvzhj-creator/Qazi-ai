import type { AiToolDefinition, CustomToolConfig } from '../types';

export interface StudioToolEntry {
  id: 'image' | 'video' | 'voice';
  name: string;
  shortDesc: string;
  aliases: string[];
}

export const BUILT_IN_STUDIO_TOOLS: StudioToolEntry[] = [
  {
    id: 'image',
    name: 'AI Photo (Image Studio)',
    shortDesc: 'Generate artwork, edit photos, remove backgrounds, and inspect images.',
    aliases: ['ai photo', 'photo', 'photos', 'image', 'images', 'image studio', 'photo editor', 'ai image', 'ai photos'],
  },
  {
    id: 'video',
    name: 'AI Video (Video Studio)',
    shortDesc: 'Create cinematic videos from text prompts or animate reference images.',
    aliases: ['ai video', 'video', 'videos', 'video studio'],
  },
  {
    id: 'voice',
    name: 'AI Voice (Voice Studio)',
    shortDesc: 'Real-time voice conversations, speech-to-text, and text-to-speech.',
    aliases: ['ai voice', 'voice', 'voice studio', 'speech'],
  },
];

export const BUILT_IN_HUB_TOOLS: AiToolDefinition[] = [
  {
    id: 'translator',
    name: 'AI Translator',
    shortDesc: 'Natural translations across English, Urdu, Arabic, and 50+ languages.',
    category: 'Language',
    placeholder: 'Paste text to translate and specify target language if needed...',
    samplePrompt: 'Translate into Urdu and Arabic: "Innovation begins when curiosity meets discipline."',
    options: { label: 'Target Language', choices: ['Auto / Specified', 'Urdu (اردو)', 'Arabic (العربية)', 'English', 'Spanish', 'French'] },
  },
  {
    id: 'writer',
    name: 'AI Writer',
    shortDesc: 'Articles, essays, blog posts, and polished long-form copy.',
    category: 'Writing',
    placeholder: 'Describe your topic, target audience, and desired word count...',
    samplePrompt: 'Write a 300-word LinkedIn article on how mobile-first AI assistants boost productivity.',
    options: { label: 'Tone', choices: ['Professional', 'Persuasive', 'Conversational', 'Academic'] },
  },
  {
    id: 'homework',
    name: 'AI Homework Helper',
    shortDesc: 'Step-by-step explanations for science, history, and assignments.',
    category: 'Education',
    placeholder: 'Enter your homework question or attach a photo/worksheet...',
    samplePrompt: 'Explain photosynthesis clearly for a high school student with the balanced chemical equation.',
    supportsAttachment: true,
  },
  {
    id: 'math',
    name: 'AI Math Solver',
    shortDesc: 'Solve algebra, calculus, geometry, and word problems step by step.',
    category: 'Education',
    placeholder: 'Type an equation, word problem, or upload a math photo...',
    samplePrompt: 'Find the derivative and critical points of f(x) = x^3 - 6x^2 + 9x + 2.',
    supportsAttachment: true,
  },
  {
    id: 'coding',
    name: 'AI Coding Assistant',
    shortDesc: 'Write clean TypeScript, Python, SQL, debug errors, and refactor.',
    category: 'Engineering',
    placeholder: 'Describe a feature, paste an error stack trace, or attach code...',
    samplePrompt: 'Write an Express rate-limiter middleware in TypeScript using a sliding window map.',
    supportsAttachment: true,
    options: { label: 'Focus', choices: ['Write Code', 'Debug & Fix', 'Code Review', 'Optimize'] },
  },
  {
    id: 'business',
    name: 'AI Business Assistant',
    shortDesc: 'SWOT analysis, launch roadmaps, pricing models, and executive memos.',
    category: 'Productivity',
    placeholder: 'Describe your business idea, market, or strategic challenge...',
    samplePrompt: 'Create a 90-day go-to-market plan and SWOT analysis for a mobile SaaS startup.',
    options: { label: 'Deliverable', choices: ['Strategy Plan', 'SWOT Analysis', 'Pitch Outline', 'Market Research'] },
  },
  {
    id: 'story',
    name: 'AI Story Generator',
    shortDesc: 'Original fiction, dialogue, worldbuilding, and short stories.',
    category: 'Writing',
    placeholder: 'Enter genre, characters, setting, and plot hook...',
    samplePrompt: 'Write a suspenseful short story about a watchmaker in Lahore who finds a clock that runs backward.',
    options: { label: 'Genre', choices: ['Sci-Fi', 'Mystery', 'Drama', 'Historical', 'Adventure'] },
  },
  {
    id: 'email',
    name: 'AI Email Writer',
    shortDesc: 'Crisp professional emails, follow-ups, pitches, and replies.',
    category: 'Writing',
    placeholder: 'Who are you emailing and what outcome do you want?',
    samplePrompt: 'Draft a polite follow-up email after a senior product engineer interview.',
    options: { label: 'Style', choices: ['Formal', 'Friendly', 'Concise', 'Follow-up'] },
  },
  {
    id: 'summarizer',
    name: 'AI Summarizer',
    shortDesc: 'Distill articles, transcripts, and reports into clear action points.',
    category: 'Productivity',
    placeholder: 'Paste text or upload a document to summarize...',
    samplePrompt: 'Summarize key takeaways and action items from our Q4 product roadmap notes.',
    supportsAttachment: true,
    options: { label: 'Format', choices: ['Executive Bullets', 'One-Paragraph', 'Action Items', 'Detailed Outline'] },
  },
  {
    id: 'document',
    name: 'AI Document Reader',
    shortDesc: 'Upload PDFs, text, CSV, or markdown files and ask deep questions.',
    category: 'Productivity',
    placeholder: 'Upload a file below and ask what you want extracted or explained...',
    samplePrompt: 'Extract all key dates, obligations, and risks from this attached document.',
    supportsAttachment: true,
  },
  {
    id: 'qa',
    name: 'AI Question Answering',
    shortDesc: 'Fast, structured, reliable answers across general knowledge.',
    category: 'Language',
    placeholder: 'Ask any factual, technical, or everyday question...',
    samplePrompt: 'Compare WebSockets vs Server-Sent Events (SSE) for mobile web apps.',
  },
  {
    id: 'learning',
    name: 'AI Learning Assistant',
    shortDesc: 'Interactive study guides, quizzes, flashcards, and guided lessons.',
    category: 'Education',
    placeholder: 'What skill or subject do you want to master?',
    samplePrompt: 'Build a 7-day crash course and 5-question quiz on PostgreSQL indexing.',
    options: { label: 'Level', choices: ['Beginner', 'Intermediate', 'Advanced'] },
  },
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/^(remove|delete|hatao|hataye|khatam karo|add|add karo)\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchToolIdByQuery(
  rawQuery: string,
  customTools: CustomToolConfig[] = []
): string | null {
  const normalized = normalizeText(rawQuery);
  if (!normalized) return null;

  // 1. Check custom tools first (exact then partial)
  for (const ct of customTools) {
    const ctName = normalizeText(ct.name);
    if (ct.id.toLowerCase() === rawQuery.trim().toLowerCase() || ctName === normalized) {
      return ct.id;
    }
  }
  for (const ct of customTools) {
    const ctName = normalizeText(ct.name);
    if (ctName.includes(normalized) || normalized.includes(ctName)) {
      return ct.id;
    }
  }

  // 2. Check built-in studio tools (exact alias/name first)
  for (const st of BUILT_IN_STUDIO_TOOLS) {
    if (st.id === normalized || normalizeText(st.name) === normalized || st.aliases.includes(normalized)) {
      return st.id;
    }
  }

  // 3. Check built-in hub tools (exact id/name)
  for (const ht of BUILT_IN_HUB_TOOLS) {
    if (ht.id === normalized || normalizeText(ht.name) === normalized) {
      return ht.id;
    }
  }

  // 4. Partial match across studio aliases and hub tools
  for (const st of BUILT_IN_STUDIO_TOOLS) {
    if (st.aliases.some((alias) => normalized.includes(alias) || alias.includes(normalized))) {
      return st.id;
    }
  }
  for (const ht of BUILT_IN_HUB_TOOLS) {
    const htName = normalizeText(ht.name);
    if (htName.includes(normalized) || normalized.includes(htName) || normalized.includes(ht.id)) {
      return ht.id;
    }
  }

  return null;
}

export function parseCustomToolInput(rawText: string): {
  name: string;
  shortDesc: string;
  category: AiToolDefinition['category'];
} {
  const cleaned = rawText.trim().slice(0, 1500);
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let name = cleaned;
  let shortDesc = '';

  if (lines.length >= 2) {
    name = lines[0].slice(0, 80);
    shortDesc = lines.slice(1).join(' ').slice(0, 260);
  } else {
    const sepMatch = cleaned.match(/^([^:\-|—]{2,60}?)\s*(?::|-|—|\|)\s+(.+)$/);
    if (sepMatch) {
      name = sepMatch[1].trim().slice(0, 80);
      shortDesc = sepMatch[2].trim().slice(0, 260);
    } else {
      name = cleaned.slice(0, 80);
      shortDesc = `Custom AI tool for ${name}. Powered by QAZI AI.`;
    }
  }

  const lower = `${name} ${shortDesc}`.toLowerCase();
  let category: AiToolDefinition['category'] = 'Productivity';
  if (/translat|urdu|arabic|english|language/.test(lower)) category = 'Language';
  else if (/writ|story|essay|email|blog|poet|caption/.test(lower)) category = 'Writing';
  else if (/math|study|learn|homework|school|exam|quiz|science/.test(lower)) category = 'Education';
  else if (/code|program|dev|bug|script|sql|html|react/.test(lower)) category = 'Engineering';

  return { name, shortDesc, category };
}

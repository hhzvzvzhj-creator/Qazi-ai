import type { UserMemoryEntry } from '../types';

const MEMORY_STORAGE_KEY = 'kazi_permanent_memory_v1';

export function loadMemories(): UserMemoryEntry[] {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is UserMemoryEntry =>
        Boolean(item && typeof item.id === 'string' && typeof item.fact === 'string' && item.fact.trim())
    );
  } catch {
    return [];
  }
}

function saveMemoriesList(items: UserMemoryEntry[]): UserMemoryEntry[] {
  const trimmed = items.slice(0, 120);
  try {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(trimmed));
    window.dispatchEvent(new CustomEvent('kazi-memory-updated', { detail: trimmed }));
  } catch {
    // Ignore quota errors
  }
  return trimmed;
}

export function addMemory(
  rawFact: string,
  category: UserMemoryEntry['category'] = 'note'
): UserMemoryEntry[] {
  const clean = rawFact.replace(/\s+/g, ' ').trim().slice(0, 320);
  if (!clean || clean.length < 3) return loadMemories();

  const existing = loadMemories();
  const norm = clean.toLowerCase();
  const duplicate = existing.some(
    (m) => m.fact.toLowerCase() === norm || m.fact.toLowerCase().includes(norm)
  );
  if (duplicate) return existing;

  const entry: UserMemoryEntry = {
    id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fact: clean,
    category,
    createdAt: Date.now(),
  };

  return saveMemoriesList([entry, ...existing]);
}

export function removeMemory(id: string): UserMemoryEntry[] {
  const next = loadMemories().filter((m) => m.id !== id);
  return saveMemoriesList(next);
}

export function clearAllMemories(): UserMemoryEntry[] {
  return saveMemoriesList([]);
}

/**
 * Automatically captures explicit identity, preference, and "yaad rakhna / remember this" statements
 * from user messages so memory is always reliable even before model tool-calls run.
 */
export function captureExplicitMemories(text: string): UserMemoryEntry[] {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length < 4) return loadMemories();

  const patterns: Array<{ re: RegExp; category: UserMemoryEntry['category']; prefix?: string }> = [
    { re: /(?:my name is|call me|i am called)\s+([a-zA-Z0-9\u0600-\u06FF ._-]{2,40})/i, category: 'identity', prefix: 'User name: ' },
    { re: /(?:mera naam|mera nam|میرا نام)\s+([a-zA-Z0-9\u0600-\u06FF ._-]{2,40}?)(?:\s+(?:hai|ha|ہے)|$|[.,!?])/i, category: 'identity', prefix: 'User name: ' },
    { re: /(?:meri ye baat yaad rakhna|ye baat yaad rakhna|yaad rakhna|yaad rakho|remember that|remember this|save this|میری یہ بات یاد رکھنا|یاد رکھنا)[:,\-\s]+(.{4,240})/i, category: 'note' },
    { re: /(?:i live in|i am from|main .* rehta|main .* se hoon)\s+(.{3,80})/i, category: 'identity' },
    { re: /(?:i like|i love|mujhe .* pasand hai|i dislike|i hate|mujhe .* pasand nahi)\s+(.{2,100})/i, category: 'preference' },
  ];

  let latest = loadMemories();
  for (const { re, category, prefix } of patterns) {
    const match = trimmed.match(re);
    if (match) {
      const extracted = (match[1] || trimmed).trim();
      const fact = prefix ? `${prefix}${extracted}` : category === 'preference' ? match[0].trim() : extracted;
      if (fact.length >= 4 && !/^(what|kya|tumhe|do you)/i.test(fact)) {
        latest = addMemory(fact, category);
      }
    }
  }
  return latest;
}

export function getMemoryPromptStrings(limit = 40): string[] {
  return loadMemories()
    .slice(0, limit)
    .map((m) => `[${m.category}] ${m.fact}`);
}

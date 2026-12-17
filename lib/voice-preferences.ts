'use client';

export interface TomatitoVoicePrefs {
  /** 'auto' selects the most natural Spanish voice available on the device, or an exact SpeechSynthesisVoice.voiceURI */
  voiceURI: string;
  /** Speaking speed: 0.9 (slow), 1.0 (normal), 1.1 (lively) */
  rate: number;
}

export const VOICE_PREFS_STORAGE_KEY = 'mi_casa_tomatito_voice_v1';
export const VOICE_PREFS_EVENT = 'tomatito-voice-changed';

export const DEFAULT_VOICE_PREFS: TomatitoVoicePrefs = {
  voiceURI: 'auto',
  rate: 1.0,
};

export interface RankedSpanishVoice {
  voice: SpeechSynthesisVoice;
  label: string;
  score: number;
  isNatural: boolean;
}

export function loadVoicePrefs(): TomatitoVoicePrefs {
  if (typeof window === 'undefined') return DEFAULT_VOICE_PREFS;
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_PREFS;
    const parsed = JSON.parse(raw) as Partial<TomatitoVoicePrefs>;
    const voiceURI =
      typeof parsed.voiceURI === 'string' && parsed.voiceURI.trim()
        ? parsed.voiceURI.trim()
        : 'auto';
    const rate =
      typeof parsed.rate === 'number' && Number.isFinite(parsed.rate)
        ? Math.min(1.25, Math.max(0.8, parsed.rate))
        : 1.0;
    return { voiceURI, rate };
  } catch {
    return DEFAULT_VOICE_PREFS;
  }
}

export function saveVoicePrefs(prefs: TomatitoVoicePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(VOICE_PREFS_EVENT, { detail: prefs }));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

/**
 * Scores Spanish voices from most natural (Neural/Natural/Online/Google Network/Enhanced)
 * down to legacy/robotic local synthesizers (eSpeak, compact, etc.).
 */
export function scoreSpanishVoice(voice: SpeechSynthesisVoice): {
  score: number;
  isNatural: boolean;
} {
  const lang = (voice.lang || '').toLowerCase().replace('_', '-');
  const name = (voice.name || '').toLowerCase();
  const uri = (voice.voiceURI || '').toLowerCase();
  const combined = `${name} ${uri}`;

  let score = 0;

  // Prefer Spain Spanish (es-ES), then general Spanish
  if (lang === 'es-es') {
    score += 45;
  } else if (lang.startsWith('es')) {
    score += 22;
  } else {
    return { score: -100, isNatural: false };
  }

  let isNatural = false;

  // High-quality neural / cloud / enhanced voices
  if (/natural|neural|wavenet|studio|premium|enhanced|siri|online/i.test(combined)) {
    score += 60;
    isNatural = true;
  }

  // Android Chrome & Google high-quality Spanish network voices (e.g. es-es-x-eef-network, Google español)
  if (/google/.test(combined) && /network|español|spanish/i.test(combined)) {
    score += 50;
    isNatural = true;
  } else if (/network/i.test(combined)) {
    score += 42;
    isNatural = true;
  } else if (!voice.localService) {
    // Cloud voices are generally far less robotic than offline compact engines
    score += 32;
    isNatural = true;
  }

  // Known pleasant Spanish voice names across Apple, Microsoft, and Google
  if (
    /elvira|alvaro|álvaro|elena|helena|lucia|lucía|monica|mónica|jorge|marisol|paloma|paulina|dario|darío|sabina|laura|pablo|irene|conchita|sergio/i.test(
      combined
    )
  ) {
    score += 24;
  }

  // Penalize robotic/legacy voices
  if (/espeak|pico|compact|eloquence|festival|mbrola|robot|local$/i.test(combined)) {
    score -= 45;
    isNatural = false;
  }

  return { score, isNatural };
}

function getRegionLabel(lang: string): string {
  const norm = (lang || '').toLowerCase().replace('_', '-');
  if (norm === 'es-es') return 'España';
  if (norm === 'es-mx') return 'México';
  if (norm === 'es-us') return 'EE. UU.';
  if (norm === 'es-ar') return 'Argentina';
  if (norm === 'es-co') return 'Colombia';
  return 'Español';
}

export function formatVoiceDisplayName(
  voice: SpeechSynthesisVoice,
  isNatural: boolean,
  indexFallback: number
): string {
  const region = getRegionLabel(voice.lang);
  let cleanName = (voice.name || '')
    .replace(/^microsoft\s+/i, '')
    .replace(/\s*-\s*spanish\s*\([^)]+\)/i, '')
    .replace(/\s*\(spain\)/i, '')
    .replace(/\s*\(españa\)/i, '')
    .replace(/\s+online\s*\(natural\)/i, '')
    .trim();

  // Android often exposes cryptic IDs like "es-es-x-eef-network" or "es-es-x-eea-local"
  if (/^es-[a-z]{2}-x-[a-z0-9-]+$/i.test(cleanName)) {
    const isNetwork = /network/i.test(cleanName);
    const code = cleanName.split('-')[3]?.toUpperCase() || String(indexFallback + 1);
    cleanName = isNetwork ? `Voz natural ${code}` : `Voz del dispositivo ${code}`;
  }

  if (!cleanName) {
    cleanName = `Voz en español ${indexFallback + 1}`;
  }

  const qualityTag = isNatural ? ' · Natural' : '';
  return `${cleanName} (${region}${qualityTag})`;
}

export function getRankedSpanishVoices(
  voices: SpeechSynthesisVoice[]
): RankedSpanishVoice[] {
  const spanish = voices.filter((v) =>
    (v.lang || '').toLowerCase().replace('_', '-').startsWith('es')
  );

  const scored = spanish.map((voice, idx) => {
    const { score, isNatural } = scoreSpanishVoice(voice);
    return {
      voice,
      score,
      isNatural,
      label: formatVoiceDisplayName(voice, isNatural, idx),
    };
  });

  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'es'));
  return scored;
}

export function pickPreferredSpanishVoice(
  voices: SpeechSynthesisVoice[],
  preferredURI: string = 'auto'
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;

  if (preferredURI && preferredURI !== 'auto') {
    const exact = voices.find((v) => v.voiceURI === preferredURI);
    if (exact) return exact;
  }

  const ranked = getRankedSpanishVoices(voices);
  return ranked[0]?.voice || null;
}

/**
 * Strips Markdown formatting, URLs, and emojis so Tomatito reads sentences cleanly
 * without pronouncing symbols like "asterisco".
 */
export function cleanTextForSpeech(rawText: string): string {
  const cleaned = rawText
    // Remove markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove bold/italic/code/header markers
    .replace(/[*_`#~>]/g, '')
    // Convert numbered list prefixes at line starts into natural pauses
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^\s*[-•]\s+/gm, '')
    // Strip emojis & pictographs so TTS does not read emoji names aloud
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    // Turn line breaks into natural sentence pauses
    .replace(/\n+/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= 520) return cleaned;

  // Cut cleanly at the last sentence boundary before 520 chars
  const slice = cleaned.slice(0, 520);
  const lastStop = Math.max(
    slice.lastIndexOf('.'),
    slice.lastIndexOf('!'),
    slice.lastIndexOf('?')
  );
  return lastStop > 180 ? slice.slice(0, lastStop + 1) : slice;
}

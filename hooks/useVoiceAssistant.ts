'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  DEFAULT_VOICE_PREFS,
  RankedSpanishVoice,
  TomatitoVoicePrefs,
  VOICE_PREFS_EVENT,
  cleanTextForSpeech,
  getRankedSpanishVoices,
  loadVoicePrefs,
  pickPreferredSpanishVoice,
} from '@/lib/voice-preferences';

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

const emptySubscribe = () => () => {};
const getSpeechInputSnapshot = () => Boolean(getSpeechRecognitionCtor());
const getSpeechOutputSnapshot = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window;
const getServerFalseSnapshot = () => false;

export function useVoiceAssistant(onFinalTranscript?: (text: string) => void) {
  const speechInputSupported = useSyncExternalStore(
    emptySubscribe,
    getSpeechInputSnapshot,
    getServerFalseSnapshot
  );
  const speechOutputSupported = useSyncExternalStore(
    emptySubscribe,
    getSpeechOutputSnapshot,
    getServerFalseSnapshot
  );

  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [voiceError, setVoiceError] = useState('');
  // Enabled by default for microphone-initiated conversations (AssistantDrawer ONLY speaks on microphone input)
  const [voiceRepliesEnabled, setVoiceRepliesEnabled] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<RankedSpanishVoice[]>([]);
  const [voicePrefs, setVoicePrefs] = useState<TomatitoVoicePrefs>(DEFAULT_VOICE_PREFS);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onFinalRef = useRef(onFinalTranscript);
  const voicePrefsRef = useRef<TomatitoVoicePrefs>(voicePrefs);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  useEffect(() => {
    voicePrefsRef.current = voicePrefs;
  }, [voicePrefs]);

  // Load saved voice preferences & subscribe to updates from SettingsView
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPrefs = () => {
      const loaded = loadVoicePrefs();
      setVoicePrefs(loaded);
      voicePrefsRef.current = loaded;
    };

    const timer = window.setTimeout(syncPrefs, 0);
    window.addEventListener(VOICE_PREFS_EVENT, syncPrefs);
    window.addEventListener('storage', syncPrefs);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(VOICE_PREFS_EVENT, syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  // Load & rank Spanish SpeechSynthesis voices (including async Android/Chrome voiceschanged)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const refreshVoices = () => {
      const raw = window.speechSynthesis.getVoices();
      if (raw.length > 0) {
        setAvailableVoices(getRankedSpanishVoices(raw));
      }
    };

    const initialTimer = window.setTimeout(refreshVoices, 0);
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
    // Fallback second check for mobile browsers that populate voices asynchronously
    const retryTimer = window.setTimeout(refreshVoices, 600);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearTimeout(retryTimer);
      window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }, []);

  const speakSpanish = useCallback(
    (rawText: string, overridePrefs?: Partial<TomatitoVoicePrefs>) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const clean = cleanTextForSpeech(rawText);
      if (!clean) return;

      const activePrefs: TomatitoVoicePrefs = {
        ...voicePrefsRef.current,
        ...overridePrefs,
      };

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = 'es-ES';
      utterance.rate = activePrefs.rate || 1.0;
      utterance.pitch = 1.02;

      const voices = window.speechSynthesis.getVoices();
      const selected = pickPreferredSpanishVoice(voices, activePrefs.voiceURI);
      if (selected) {
        utterance.voice = selected;
        utterance.lang = selected.lang || 'es-ES';
      }

      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utterance);
    },
    []
  );

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors if already stopped
    }
    setListening(false);
  }, []);

  const startListening = useCallback(() => {
    setVoiceError('');
    setInterimText('');
    stopSpeaking();

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError('Tu navegador no admite dictado por voz. Puedes escribir con normalidad.');
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = 'es-ES';
      rec.continuous = false;
      rec.interimResults = true;

      let finalCaptured = '';

      rec.onstart = () => {
        setListening(true);
      };

      rec.onresult = (event) => {
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            finalCaptured += `${text} `;
          } else {
            interim += text;
          }
        }
        setInterimText((finalCaptured + interim).trim());
      };

      rec.onerror = (event) => {
        setListening(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceError('Permite el acceso al micrófono en el navegador para hablar con Tomatito.');
        } else if (event.error === 'no-speech') {
          setVoiceError('No te he escuchado. Pulsa el micrófono e inténtalo de nuevo.');
        } else if (event.error !== 'aborted') {
          setVoiceError('No se pudo escuchar bien la voz. Puedes escribir tu mensaje.');
        }
      };

      rec.onend = () => {
        setListening(false);
        const trimmed = finalCaptured.trim();
        setInterimText('');
        if (trimmed && onFinalRef.current) {
          onFinalRef.current(trimmed);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setListening(false);
      setVoiceError('No se pudo iniciar el micrófono en este dispositivo.');
    }
  }, [stopSpeaking]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore cleanup errors
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  return {
    speechInputSupported,
    speechOutputSupported,
    availableVoices,
    voicePrefs,
    listening,
    interimText,
    voiceError,
    voiceRepliesEnabled,
    setVoiceRepliesEnabled,
    speaking,
    startListening,
    stopListening,
    speakSpanish,
    stopSpeaking,
  };
}

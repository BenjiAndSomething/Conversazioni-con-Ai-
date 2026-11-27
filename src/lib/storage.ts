import type {
  AssistantSettings,
  SessionPreset,
  TurnEvent,
  VoiceProfile,
} from '../types/voice';
import { DEFAULT_SETTINGS } from './addressee';

const PROFILES_KEY = 'voxa_voice_profiles_v1';
const SETTINGS_KEY = 'voxa_settings_v1';
const TURNS_KEY = 'voxa_turn_history_v1';
const PRESETS_KEY = 'voxa_session_presets_v1';
const ACTIVE_PRESET_KEY = 'voxa_active_preset_id_v1';

export function loadVoiceProfiles(): VoiceProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Remove any legacy demo profiles (e.g. Marco/Giulia) so Voxa learns real voices from scratch
      const cleaned = (parsed as VoiceProfile[]).filter((p) => !p.isDemo);
      if (cleaned.length !== parsed.length) {
        saveVoiceProfiles(cleaned);
      }
      return cleaned;
    }
  } catch {
    // ignore corrupted storage
  }
  return [];
}

export function saveVoiceProfiles(profiles: VoiceProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSettings(): AssistantSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AssistantSettings>;
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: AssistantSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function loadTurnHistory(): TurnEvent[] {
  try {
    const raw = localStorage.getItem(TURNS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as TurnEvent[];
    }
  } catch {
    // ignore
  }
  return [];
}

export function saveTurnHistory(turns: TurnEvent[]): void {
  try {
    // Omit large base64 audio payloads from persistent storage to avoid quota exhaustion
    const compact = turns.slice(0, 40).map((t) => ({
      ...t,
      replyAudioBase64: undefined,
    }));
    localStorage.setItem(TURNS_KEY, JSON.stringify(compact));
  } catch {
    // ignore
  }
}

export function loadSessionPresets(): SessionPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return (parsed as SessionPreset[]).map((preset) => ({
        ...preset,
        settings: { ...DEFAULT_SETTINGS, ...(preset.settings || {}) },
        profiles: Array.isArray(preset.profiles)
          ? preset.profiles.filter((p) => !p.isDemo)
          : [],
      }));
    }
  } catch {
    // ignore corrupted storage
  }
  return [];
}

export function saveSessionPresets(presets: SessionPreset[]): void {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}

export function loadActivePresetId(): string | null {
  try {
    const raw = localStorage.getItem(ACTIVE_PRESET_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveActivePresetId(presetId: string | null): void {
  try {
    if (presetId) {
      localStorage.setItem(ACTIVE_PRESET_KEY, presetId);
    } else {
      localStorage.removeItem(ACTIVE_PRESET_KEY);
    }
  } catch {
    // ignore
  }
}

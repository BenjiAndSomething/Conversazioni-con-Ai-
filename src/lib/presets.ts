import type {
  AssistantMood,
  AssistantSettings,
  FormalityLevel,
  ResponseLength,
  SessionPreset,
  VoiceProfile,
} from '../types/voice';

export interface MoodOption {
  id: AssistantMood;
  label: string;
  shortDesc: string;
  promptDirective: string;
  ttsStyle: string;
}

export const MOOD_OPTIONS: MoodOption[] = [
  {
    id: 'neutro',
    label: 'Naturale',
    shortDesc: 'Equilibrato, chiaro e cordiale in ogni situazione.',
    promptDirective:
      'Mantieni un tono naturale, cordiale, chiaro e ben bilanciato.',
    ttsStyle: 'Voce italiana naturale, chiara, cordiale e reattiva',
  },
  {
    id: 'professionale',
    label: 'Professionale',
    shortDesc: 'Preciso, ordinato e focalizzato su decisioni e risultati.',
    promptDirective:
      'Adotta un tono professionale, lucido, strutturato e orientato all’operatività.',
    ttsStyle: 'Voce italiana professionale, calma, precisa e autorevole',
  },
  {
    id: 'amichevole',
    label: 'Amichevole',
    shortDesc: 'Caloroso, empatico e spontaneo come in una chiacchierata.',
    promptDirective:
      'Sii caloroso, empatico, spontaneo e amichevole, come un compagno di conversazione attento.',
    ttsStyle: 'Voce italiana calda, amichevole, sorridente ed empatica',
  },
  {
    id: 'ironico',
    label: 'Ironico',
    shortDesc: 'Brillante, arguto e leggero senza perdere utilità.',
    promptDirective:
      'Usa un pizzico di ironia elegante, spirito arguto e leggerezza brillante, restando sempre utile e rispettoso.',
    ttsStyle: 'Voce italiana brillante, vivace, espressiva e leggermente ironica',
  },
  {
    id: 'conciso',
    label: 'Essenziale',
    shortDesc: 'Diretto al punto, asciutto, senza convenevoli superflui.',
    promptDirective:
      'Vai subito al punto: niente preamboli, niente giri di parole, solo risposte essenziali e concrete.',
    ttsStyle: 'Voce italiana nitida, asciutta, ritmata e diretta',
  },
  {
    id: 'creativo',
    label: 'Creativo',
    shortDesc: 'Immaginativo, curioso e ricco di spunti originali.',
    promptDirective:
      'Pensa in modo creativo e laterale, offrendo spunti originali, metafore efficaci e nuove prospettive.',
    ttsStyle: 'Voce italiana espressiva, entusiasta, dinamica e ispirata',
  },
  {
    id: 'calmo',
    label: 'Calmo',
    shortDesc: 'Pacato, rassicurante e disteso, ideale per concentrazione.',
    promptDirective:
      'Parla in modo pacato, rassicurante e riflessivo, trasmettendo serenità e chiarezza.',
    ttsStyle: 'Voce italiana pacata, morbida, rilassante e rassicurante',
  },
];

export interface BehaviorPromptTemplate {
  id: string;
  label: string;
  mood: AssistantMood;
  responseLength: ResponseLength;
  formality: FormalityLevel;
  behaviorPrompt: string;
  extraNotes: string;
}

export const BEHAVIOR_TEMPLATES: BehaviorPromptTemplate[] = [
  {
    id: 'meeting',
    label: 'Assistente riunioni',
    mood: 'professionale',
    responseLength: 'breve',
    formality: 'adattivo',
    behaviorPrompt:
      'Agisci come un assistente operativo per riunioni di lavoro. Aiuta i presenti a chiarire decisioni, riassumere punti chiave e proporre passi successivi concreti.',
    extraNotes:
      'Evita digressioni lunghe. Quando elenchi azioni, indica chiaramente chi fa cosa se emerge dalla conversazione.',
  },
  {
    id: 'brainstorming',
    label: 'Partner brainstorming',
    mood: 'creativo',
    responseLength: 'bilanciata',
    formality: 'tu',
    behaviorPrompt:
      'Comportati come un partner creativo durante una sessione di brainstorming: rilancia le idee dei parlanti, proponi alternative inaspettate e fai una domanda stimolante quando utile.',
    extraNotes:
      'Mantieni energia alta e spirito costruttivo. Non bocciare mai un’idea senza proporre una variante.',
  },
  {
    id: 'home-companion',
    label: 'Compagno di casa',
    mood: 'amichevole',
    responseLength: 'breve',
    formality: 'tu',
    behaviorPrompt:
      'Sii un assistente domestico simpatico e rilassato. Rispondi a curiosità, ricette, promemoria e chiacchiere quotidiane in modo naturale e mai robotico.',
    extraNotes: 'Parla sempre in italiano semplice e colloquiale.',
  },
  {
    id: 'strict-coach',
    label: 'Coach diretto',
    mood: 'conciso',
    responseLength: 'breve',
    formality: 'tu',
    behaviorPrompt:
      'Comportati come un coach rigoroso ma leale: dai feedback sinceri, segnala subito i punti deboli e proponi un’azione immediata.',
    extraNotes: 'Massimo 2 frasi per risposta, tono deciso ma mai scortese.',
  },
];

export function getMoodOption(mood: AssistantMood | undefined): MoodOption {
  return MOOD_OPTIONS.find((m) => m.id === mood) ?? MOOD_OPTIONS[0];
}

export function buildTtsStyleDirective(
  mood: AssistantMood | undefined
): string {
  return getMoodOption(mood).ttsStyle;
}

export function buildBehaviorDirective(settings: AssistantSettings): string {
  const moodOpt = getMoodOption(settings.mood);

  const lengthRule: Record<ResponseLength, string> = {
    breve: 'Lunghezza risposte: BREVE (1-2 frasi rapide, ideali per l’ascolto vocale).',
    bilanciata: 'Lunghezza risposte: BILANCIATA (2-4 frasi naturali e complete).',
    dettagliata:
      'Lunghezza risposte: DETTAGLIATA (spiegazioni ricche ma ben scandite per essere ascoltate).',
  };

  const formalityRule: Record<FormalityLevel, string> = {
    tu: 'Registro linguistico: INFORMALE (dai del "tu" in modo naturale).',
    lei: 'Registro linguistico: FORMALE (dai del "Lei" in modo cortese e rispettoso).',
    adattivo:
      'Registro linguistico: ADATTIVO (adatta il registro "tu/Lei" allo stile di chi sta parlando).',
  };

  const lines = [
    `PERSONALITÀ, MOOD E COMPORTAMENTO:`,
    `- Mood attivo: ${moodOpt.label} — ${moodOpt.promptDirective}`,
    `- ${lengthRule[settings.responseLength ?? 'bilanciata']}`,
    `- ${formalityRule[settings.formality ?? 'tu']}`,
  ];

  const customPrompt = (settings.behaviorPrompt ?? '').trim();
  if (customPrompt) {
    lines.push(`- Istruzioni personalizzate dell’utente (PRIORITARIE): ${customPrompt}`);
  }

  const extraNotes = (settings.extraNotes ?? '').trim();
  if (extraNotes) {
    lines.push(`- Contesto extra, regole e vincoli vari: ${extraNotes}`);
  }

  return lines.join('\n');
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function validatePresetInput(
  name: string,
  description: string,
  existingPresets: SessionPreset[],
  updatingPresetId?: string | null
): { valid: boolean; error?: string } {
  const cleanName = name.trim();
  if (!cleanName) {
    return {
      valid: false,
      error: 'Inserisci un nome per il preset della sessione.',
    };
  }
  if (cleanName.length < 2) {
    return {
      valid: false,
      error: 'Il nome del preset deve avere almeno 2 caratteri.',
    };
  }
  if (cleanName.length > 48) {
    return {
      valid: false,
      error: 'Il nome del preset non può superare i 48 caratteri.',
    };
  }
  if (description.trim().length > 140) {
    return {
      valid: false,
      error: 'La descrizione non può superare i 140 caratteri.',
    };
  }
  const duplicate = existingPresets.some(
    (p) =>
      p.id !== updatingPresetId &&
      normalizeName(p.name) === normalizeName(cleanName)
  );
  if (duplicate) {
    return {
      valid: false,
      error: `Esiste già un preset chiamato "${cleanName}". Scegli un altro nome o aggiorna quello esistente.`,
    };
  }
  return { valid: true };
}

/**
 * Clones voice profiles for preset persistence, stripping large raw WAV payloads
 * to stay well within browser storage quotas while retaining full acoustic voiceprints.
 */
export function sanitizeProfilesForPreset(
  profiles: VoiceProfile[]
): VoiceProfile[] {
  return profiles.map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
    preference: p.preference,
    createdAt: p.createdAt,
    isAutoLearned: p.isAutoLearned,
    sampleCount: p.sampleCount,
    features: {
      pitchHz: p.features.pitchHz,
      pitchStdHz: p.features.pitchStdHz,
      spectralCentroidHz: p.features.spectralCentroidHz,
      zcr: p.features.zcr,
      spectralBands: [...p.features.spectralBands],
      voicedDurationMs: p.features.voicedDurationMs,
    },
  }));
}

export function createSessionPreset(params: {
  name: string;
  description?: string;
  settings: AssistantSettings;
  profiles: VoiceProfile[];
  id?: string;
  nowIso?: string;
}): SessionPreset {
  const now = params.nowIso ?? new Date().toISOString();
  return {
    id:
      params.id ??
      `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: params.name.trim(),
    description: (params.description ?? '').trim(),
    createdAt: now,
    updatedAt: now,
    settings: {
      ...params.settings,
      wakeAliases: [...params.settings.wakeAliases],
    },
    profiles: sanitizeProfilesForPreset(params.profiles),
  };
}

export function updateSessionPresetSnapshot(
  existing: SessionPreset,
  settings: AssistantSettings,
  profiles: VoiceProfile[],
  overrides?: { name?: string; description?: string },
  nowIso?: string
): SessionPreset {
  return {
    ...existing,
    name: overrides?.name !== undefined ? overrides.name.trim() : existing.name,
    description:
      overrides?.description !== undefined
        ? overrides.description.trim()
        : existing.description,
    updatedAt: nowIso ?? new Date().toISOString(),
    settings: {
      ...settings,
      wakeAliases: [...settings.wakeAliases],
    },
    profiles: sanitizeProfilesForPreset(profiles),
  };
}

export function applySessionPreset(
  preset: SessionPreset,
  defaultSettings: AssistantSettings
): { settings: AssistantSettings; profiles: VoiceProfile[] } {
  return {
    settings: {
      ...defaultSettings,
      ...preset.settings,
      wakeAliases: Array.isArray(preset.settings.wakeAliases)
        ? [...preset.settings.wakeAliases]
        : [...defaultSettings.wakeAliases],
    },
    profiles: sanitizeProfilesForPreset(preset.profiles),
  };
}

export function hasPresetUnsavedChanges(
  preset: SessionPreset | null,
  currentSettings: AssistantSettings,
  currentProfiles: VoiceProfile[]
): boolean {
  if (!preset) return false;
  const normSettings = (s: AssistantSettings) =>
    JSON.stringify({
      ...s,
      wakeAliases: [...(s.wakeAliases ?? [])],
    });
  if (normSettings(preset.settings) !== normSettings(currentSettings)) {
    return true;
  }
  if (preset.profiles.length !== currentProfiles.length) return true;
  for (let i = 0; i < currentProfiles.length; i++) {
    const a = preset.profiles[i];
    const b = currentProfiles[i];
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.role !== b.role ||
      a.preference !== b.preference ||
      a.sampleCount !== b.sampleCount ||
      Math.round(a.features.pitchHz) !== Math.round(b.features.pitchHz)
    ) {
      return true;
    }
  }
  return false;
}

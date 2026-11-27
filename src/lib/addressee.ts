import type {
  AddresseeVerdict,
  AssistantSettings,
  VoiceProfile,
} from '../types/voice';
import { buildBehaviorDirective } from './presets';

export interface LocalAddresseeInput {
  transcript: string;
  speakerName: string;
  enrolledSpeakerNames: string[];
  settings: AssistantSettings;
  secondsSinceLastAiReply: number | null;
  lastAddressedSpeakerName: string | null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Evaluates locally whether a spoken utterance is calling/addressing Gemini,
 * addressing another person in the room, mentioning Gemini in third person,
 * or continuing an active conversation turn.
 */
export function analyzeAddresseeLocal(
  input: LocalAddresseeInput
): AddresseeVerdict {
  const raw = input.transcript.trim();
  const normalized = normalizeText(raw);

  if (!normalized) {
    return {
      isAddressedToAI: false,
      targetName: 'Nessuno',
      category: 'ambient_chatter',
      reason: 'Nessun parlato rilevato nella frase.',
      confidence: 1,
    };
  }

  const wakeCandidates = [
    input.settings.wakeWord,
    ...input.settings.wakeAliases,
  ]
    .map((w) => w.trim())
    .filter(Boolean);

  // Check if utterance explicitly addresses another enrolled person at the start or vocative end
  const otherNames = input.enrolledSpeakerNames.filter(
    (name) => normalizeText(name) !== normalizeText(input.speakerName)
  );

  for (const otherName of otherNames) {
    const normOther = normalizeText(otherName);
    if (!normOther) continue;
    const vocativeStart = new RegExp(
      `^(?:ehi\\s+|ciao\\s+|scusa\\s+|senti\\s+|dimmi\\s+)?${escapeRegex(normOther)}(?:\\s*[,:!?.]|\\s+(?:mi|puoi|hai|sei|vieni|passami|guarda|ascolta|sai|vuoi))`,
      'i'
    );
    if (vocativeStart.test(normalized)) {
      return {
        isAddressedToAI: false,
        targetName: otherName,
        category: 'other_person',
        reason: `${input.speakerName} si sta rivolgendo direttamente a ${otherName}, non a ${input.settings.wakeWord}.`,
        confidence: 0.92,
      };
    }
  }

  // Check direct wake-word vocative patterns vs third-person mentions
  for (const wake of wakeCandidates) {
    const normWake = normalizeText(wake);
    if (!normWake) continue;
    const escaped = escapeRegex(normWake);

    // 1. Third-person mention patterns ("secondo me Gemini...", "ieri Gemini ha detto...", "parlavo di Gemini", "cosa ne pensi di Gemini")
    const thirdPersonPattern = new RegExp(
      `(?:di|su|con|secondo|ieri|oggi|quando|perche|che|cosa\\s+ha\\s+fatto|come\\s+funziona|usare|usa|usato|chiesto\\s+a|detto\\s+a)\\s+${escaped}\\b|\\b${escaped}\\s+(?:e\\s+stato|e\\s+molto|ha\\s+detto|ha\\s+risposto|funziona|costa|ci\\s+ha|mi\\s+ha|sembra)`,
      'i'
    );

    // 2. Vocative direct-call patterns:
    // Start of sentence ("Ehi Gemini, ...", "Gemini aiutami", "Scusa Gemini...")
    // End of sentence ("..., Gemini?", "..., vero Gemini?")
    // Imperative/question immediately after wake word ("Gemini, ...", "Gemini puoi...")
    const directStartPattern = new RegExp(
      `^(?:ehi\\s+|hey\\s+|ok\\s+|ciao\\s+|scusa\\s+|senti\\s+|dimmi\\s+|pronto\\s+|per\\s+favore\\s+)?${escaped}(?:\\s*[,:!?.]|\\s+|$)`,
      'i'
    );
    const directEndPattern = new RegExp(
      `(?:[,;]|\\s+vero|\\s+eh|\\s+grazie|\\s+per\\s+favore)\\s*${escaped}[?!.]*$`,
      'i'
    );

    const hasWake = new RegExp(`\\b${escaped}\\b`, 'i').test(normalized);
    if (hasWake) {
      const midSentenceCall = new RegExp(
        `\\b(?:ehi|hey|ok|scusa|senti|dimmi|ciao)\\s+${escaped}(?:\\s*[,:!?.]|\\s+|$)`,
        'i'
      );

      if (
        directStartPattern.test(normalized) ||
        directEndPattern.test(normalized) ||
        midSentenceCall.test(normalized)
      ) {
        // Double-check it isn't a third-person declarative starting with "Gemini è..." or "Gemini ha detto..."
        const thirdPersonStart = new RegExp(
          `^${escaped}\\s+(?:e\\s+un|e\\s+molto|e\\s+stato|ha\\s+detto|ha\\s+fatto|ci\\s+ha|sembra|funziona\\s+bene|ieri|oggi)`,
          'i'
        );
        if (!thirdPersonStart.test(normalized)) {
          return {
            isAddressedToAI: true,
            targetName: input.settings.wakeWord,
            category: 'direct_call',
            reason: `Chiamata diretta rilevata tramite "${wake}".`,
            matchedWakeWord: wake,
            confidence: 0.96,
          };
        }
      }

      if (thirdPersonPattern.test(normalized) || hasWake) {
        return {
          isAddressedToAI: false,
          targetName: 'Conversazione tra presenti',
          category: 'third_person_mention',
          reason: `"${wake}" è stato citato in terza persona senza interpellarlo direttamente.`,
          confidence: 0.87,
        };
      }
    }
  }

  // Always-on mode overrides selective gating when no other person was explicitly addressed
  if (!input.settings.selectiveAttention) {
    return {
      isAddressedToAI: true,
      targetName: input.settings.wakeWord,
      category: 'always_on',
      reason: 'Modalità conversazione libera attiva: ogni frase viene inviata a Gemini.',
      confidence: 0.9,
    };
  }

  // Active follow-up conversation window
  const withinWindow =
    input.secondsSinceLastAiReply !== null &&
    input.secondsSinceLastAiReply >= 0 &&
    input.secondsSinceLastAiReply <= input.settings.followUpWindowSec;

  const sameSpeakerOrUnknown =
    !input.lastAddressedSpeakerName ||
    normalizeText(input.lastAddressedSpeakerName) ===
      normalizeText(input.speakerName);

  if (withinWindow && sameSpeakerOrUnknown) {
    return {
      isAddressedToAI: true,
      targetName: input.settings.wakeWord,
      category: 'active_followup',
      reason: `Proseguimento della conversazione attiva con ${input.speakerName} (${Math.round(input.secondsSinceLastAiReply!)}s dall'ultima risposta).`,
      confidence: 0.84,
    };
  }

  return {
    isAddressedToAI: false,
    targetName: 'Conversazione ambientale',
    category: 'ambient_chatter',
    reason: `Nessuna chiamata a "${input.settings.wakeWord}" rilevata; l'assistente rimane in ascolto silenzioso.`,
    confidence: 0.88,
  };
}

/**
 * Validates new voice profile form input without silently substituting fallbacks.
 */
export function validateSpeakerProfileInput(
  name: string,
  role: string,
  existingNames: string[]
): { valid: boolean; error?: string } {
  const cleanName = name.trim();
  if (!cleanName) {
    return {
      valid: false,
      error: 'Inserisci il nome della persona prima di registrare la voce.',
    };
  }
  if (cleanName.length < 2) {
    return {
      valid: false,
      error: 'Il nome deve contenere almeno 2 caratteri.',
    };
  }
  if (cleanName.length > 32) {
    return {
      valid: false,
      error: 'Il nome non può superare i 32 caratteri.',
    };
  }
  const duplicate = existingNames.some(
    (existing) => normalizeText(existing) === normalizeText(cleanName)
  );
  if (duplicate) {
    return {
      valid: false,
      error: `Esiste già un profilo vocale chiamato "${cleanName}". Scegli un nome diverso.`,
    };
  }
  if (role.trim().length > 48) {
    return {
      valid: false,
      error: 'Il ruolo non può superare i 48 caratteri.',
    };
  }
  return { valid: true };
}

/**
 * Builds the dynamic Italian system instruction injected into Gemini Live
 * (`gemini-3.8-live`) so Gemini knows every enrolled speaker, their tone preference,
 * and the selective-addressing rules.
 */
export function buildGeminiLiveSystemInstruction(
  profiles: VoiceProfile[],
  settings: AssistantSettings
): string {
  const speakerLines =
    profiles.length > 0
      ? profiles
          .map(
            (p) =>
              `- ${p.name} (${p.role || 'Voce rilevata'}, tono vocale medio ~${Math.round(p.features.pitchHz || 150)} Hz): ${p.preference || 'Risposta naturale in italiano'}`
          )
          .join('\n')
      : '- Nessuna voce categorizzata ancora: Voxa sta analizzando automaticamente le voci nella stanza (Parlante 1, Parlante 2...).';

  const aliases = [settings.wakeWord, ...settings.wakeAliases]
    .filter(Boolean)
    .join(', ');

  const behaviorBlock = buildBehaviorDirective(settings);

  return [
    `Sei ${settings.wakeWord}, un assistente vocale intelligente connesso direttamente a Gemini.`,
    `Parli in italiano naturale, chiaro e reattivo.`,
    ``,
    behaviorBlock,
    ``,
    `VOCI CATEGORIZZATE NELLA STANZA:`,
    speakerLines,
    ``,
    `REGOLE DI RICONOSCIMENTO DEL PARLANTE E DEL DESTINATARIO:`,
    `1. Non inventare MAI nomi propri di persona casuali. Usa le categorie vocali rilevate (es. Parlante 1, Parlante 2) solo per distinguere chi sta parlando, e usa un nome proprio solo se la persona si presenta esplicitamente o il profilo è stato rinominato.`,
    `2. Nomi di chiamata a cui rispondi: ${aliases}.`,
    settings.selectiveAttention
      ? `3. ATTENZIONE SELETTIVA ATTIVA: Se le persone nella stanza stanno parlando tra loro o ti citano solo in terza persona senza chiamarti, rispondi in modo brevissimo solo se esplicitamente interpellato, altrimenti segnala che resti in ascolto silenzioso.`
      : `3. CONVERSAZIONE LIBERA ATTIVA: Rispondi a tutte le richieste rivolte nella stanza in modo fluido e collaborativo.`,
    `4. FILTRO RUMORI DI SOTTOFONDO: Ignora completamente rumori ambientali, colpi di tosse, respiri, sbadigli, clic di tastiera, versi non verbali, musica o TV in sottofondo. Non inventare mai parole da suoni non chiari e non rispondere a rumori.`,
  ].join('\n');
}

export const DEFAULT_SETTINGS: AssistantSettings = {
  wakeWord: 'Gemini',
  wakeAliases: ['Voxa', 'Assistente'],
  voiceName: 'Zephyr',
  recognitionThreshold: 0.68,
  followUpWindowSec: 12,
  selectiveAttention: true,
  autoSpeakReplies: true,
  listeningMode: 'selective',
  noiseFilterLevel: 'balanced',
  autoCategorizeVoices: true,
  mood: 'neutro',
  responseLength: 'bilanciata',
  formality: 'tu',
  behaviorPrompt: '',
  extraNotes: '',
};

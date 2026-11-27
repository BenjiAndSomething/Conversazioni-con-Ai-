import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type {
  AnalyzeTurnRequest,
  AnalyzeTurnResponse,
  AssistantMood,
  AssistantSettings,
  VoiceProfile,
} from './src/types/voice.ts';
import {
  analyzeAddresseeLocal,
  buildGeminiLiveSystemInstruction,
  DEFAULT_SETTINGS,
} from './src/lib/addressee.ts';
import {
  buildBehaviorDirective,
  buildTtsStyleDirective,
} from './src/lib/presets.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Chiave GEMINI_API_KEY non configurata. Configura la chiave nel pannello Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY non configurata')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 403,
      message:
        'Accesso a Gemini negato o chiave API non valida. Verifica la chiave in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Quota Gemini temporaneamente esaurita. Riprova tra qualche istante.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      message:
        'Il servizio Gemini è momentaneamente sovraccarico. Riprova tra pochi secondi.',
    };
  }
  return {
    status: 500,
    message: `Errore di comunicazione con Gemini: ${raw}`,
  };
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('overloaded') ||
    msg.includes('ECONNRESET')
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function synthesizeReplyWav(
  ai: GoogleGenAI,
  text: string,
  voiceName: string,
  mood?: AssistantMood
): Promise<{ data: string; mimeType: string } | null> {
  const cleanText = text.trim();
  if (!cleanText) return null;
  const ttsStyle = buildTtsStyleDirective(mood);
  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: ttsStyle,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voiceName || 'Zephyr',
          },
        },
      },
    },
  });

  const part = response.candidates?.[0]?.content?.parts?.[0];
  const base64Audio = part?.inlineData?.data;
  if (!base64Audio) return null;
  return {
    data: base64Audio,
    mimeType: part?.inlineData?.mimeType || 'audio/wav',
  };
}

async function transcribeAndClassifyAudio(
  ai: GoogleGenAI,
  audioWavBase64: string
): Promise<{
  audioType: 'speech' | 'background_noise' | 'non_verbal' | 'silence';
  detectedSound: string;
  transcript: string;
  reason: string;
}> {
  const audioPart = {
    inlineData: {
      mimeType: 'audio/wav',
      data: audioWavBase64,
    },
  };

  const instruction = [
    `Ascolta attentamente questo breve segmento audio proveniente da un microfono ambientale in una stanza.`,
    `Il tuo compito è distinguere RIGOROSAMENTE la vera voce umana parlata dai suoni di sottofondo o versi non verbali, SENZA MAI inventare o allucinare parole da rumori.`,
    ``,
    `Regole:`,
    `- Se senti SOLO rumori ambientali, fruscio, ronzio, ventola, clic di tastiera/mouse, colpi, urti, traffico, porte, musica o TV lontana senza parlato chiaro: TYPE = background_noise.`,
    `- Se senti SOLO versi non verbali (tosse, starnuto, sospiro, respiro, sbadiglio, borbottio, risata, raschiarsi la gola): TYPE = non_verbal.`,
    `- Se è silenzio o audio impercettibile: TYPE = silence.`,
    `- Imposta TYPE = speech SOLO se riesci a comprendere chiaramente parole umane pronunciate.`,
    ``,
    `Rispondi ESCLUSIVAMENTE con queste 4 righe (nessun altro testo):`,
    `TYPE: <speech|background_noise|non_verbal|silence>`,
    `SOUND: <nome breve del suono in italiano se non è speech, es. "Fruscio o ronzio ambientale", "Colpi o clic meccanici", "Colpo di tosse", "Respiro o sospiro", "Verso non verbale", altrimenti "nessuno">`,
    `TRANSCRIPT: <trascrizione fedele se TYPE è speech, altrimenti lascia vuoto>`,
    `REASON: <breve spiegazione in italiano di ciò che hai udito>`,
  ].join('\n');

  const response = await Promise.race([
    ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: { parts: [audioPart, { text: instruction }] },
    }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error('503 UNAVAILABLE: timeout trascrizione audio')),
        15000
      )
    ),
  ]);

  const raw = (response.text ?? '').trim();
  const typeMatch = raw.match(/TYPE:\s*(speech|background_noise|non_verbal|silence)/i);
  const soundMatch = raw.match(/SOUND:\s*(.+)/i);
  const transcriptMatch = raw.match(/TRANSCRIPT:\s*(.*)/i);
  const reasonMatch = raw.match(/REASON:\s*(.+)/i);

  if (typeMatch) {
    const audioType = typeMatch[1].toLowerCase() as
      | 'speech'
      | 'background_noise'
      | 'non_verbal'
      | 'silence';
    const soundRaw = (soundMatch?.[1] ?? '').trim();
    const detectedSound =
      audioType === 'speech' || soundRaw.toLowerCase() === 'nessuno'
        ? ''
        : soundRaw || 'Suono di sottofondo non verbale';
    const transcript =
      audioType === 'speech' ? (transcriptMatch?.[1] ?? '').trim() : '';
    const reason =
      (reasonMatch?.[1] ?? '').trim() ||
      (audioType === 'speech'
        ? 'Parlato umano chiaro trascritto.'
        : 'Suono non verbale o rumore di sottofondo rilevato nell’audio.');

    // Extra safety guard: if model said speech but produced empty/punctuation-only text
    if (audioType === 'speech' && transcript.replace(/[^\p{L}\p{N}]/gu, '').length < 2) {
      return {
        audioType: 'background_noise',
        detectedSound: detectedSound || 'Rumore ambientale senza parole chiare',
        transcript: '',
        reason: 'Nessuna parola comprensibile rilevata nella registrazione.',
      };
    }

    return { audioType, detectedSound, transcript, reason };
  }

  // Fallback parser if gemini-3.5-transcribe returned plain transcription or sound tags like [noise], [cough]
  const bracketSoundMatch = raw.match(/^\[([^\]]+)\]$/);
  const cleaned = raw.replace(/\[[^\]]+\]/g, '').trim();
  if (!cleaned || cleaned.replace(/[^\p{L}\p{N}]/gu, '').length < 2) {
    const tag = bracketSoundMatch?.[1]?.trim();
    return {
      audioType: 'background_noise',
      detectedSound: tag
        ? `Suono rilevato: ${tag}`
        : 'Rumore di sottofondo o suono non verbale',
      transcript: '',
      reason: 'Audio riconosciuto come suono di sottofondo privo di parlato.',
    };
  }

  return {
    audioType: 'speech',
    detectedSound: '',
    transcript: cleaned,
    reason: 'Parlato umano trascritto dall’audio.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      models: {
        live: 'gemini-3.8-live',
        transcribe: 'gemini-3.5-transcribe',
        analyzer: 'gemini-3.1-flash-lite',
        tts: 'gemini-3.8-flash-lite-tts',
      },
    });
  });

  /**
   * Multimodal turn analyzer: listens to raw WAV audio (if present) via gemini-3.5-transcribe
   * to separate genuine speech from background noise/non-verbal sounds, then fuses local
   * acoustic voiceprint matching with semantic comprehension to determine WHO spoke and
   * WHETHER Gemini was addressed/called, responding with text + Gemini TTS ONLY when addressed.
   */
  app.post('/api/analyze-turn', async (req, res) => {
    try {
      const body = req.body as AnalyzeTurnRequest;
      if (!body || (!body.transcript?.trim() && !body.audioWavBase64)) {
        res.status(400).json({
          error: 'È necessario fornire una frase o una registrazione audio.',
        });
        return;
      }

      const ai = createGeminiClient();
      const settings: AssistantSettings = {
        ...DEFAULT_SETTINGS,
        ...(body.settings || {}),
      };
      const profiles = Array.isArray(body.profiles) ? body.profiles : [];
      const enrolledNames = profiles.map((p) => p.name);

      // Step 1: If raw WAV audio is supplied without text, transcribe & classify sound vs speech
      // using gemini-3.5-transcribe first so noises/grunts/clicks never hallucinate words.
      let resolvedTranscript = body.transcript?.trim() || '';
      if (!resolvedTranscript && body.audioWavBase64) {
        const audioCheck = await transcribeAndClassifyAudio(
          ai,
          body.audioWavBase64
        );
        if (audioCheck.audioType !== 'speech' || !audioCheck.transcript) {
          const payload: AnalyzeTurnResponse = {
            audioType: audioCheck.audioType,
            detectedSound:
              audioCheck.detectedSound || 'Suono di sottofondo non verbale',
            transcript: '',
            speakerName: 'Ambiente',
            speakerConfidence: 0,
            isAddressedToAI: false,
            targetName: 'Suono filtrato',
            category: 'background_sound',
            reason: audioCheck.reason,
            assistantReply: null,
            replyAudioBase64: null,
            replyAudioMimeType: null,
          };
          res.json(payload);
          return;
        }
        resolvedTranscript = audioCheck.transcript;
      }

      // Compute deterministic local baseline verdict on the resolved speech transcript
      const localHint = resolvedTranscript
        ? analyzeAddresseeLocal({
            transcript: resolvedTranscript,
            speakerName: body.acousticSpeakerName || 'Voce sconosciuta',
            enrolledSpeakerNames: enrolledNames,
            settings,
            secondsSinceLastAiReply: body.secondsSinceLastAiReply ?? null,
            lastAddressedSpeakerName: body.lastAddressedSpeakerName ?? null,
          })
        : null;

      const profilesDescription =
        profiles.length > 0
          ? profiles
              .map(
                (p) =>
                  `- ${p.name} (Ruolo: ${p.role || 'Utente'}, pitch tipico: ${Math.round(p.pitchHz || 0)} Hz, preferenza stile: ${p.preference || 'naturale'})`
              )
              .join('\n')
          : '- Nessun profilo registrato';

      const recentHistoryDescription =
        Array.isArray(body.recentTurns) && body.recentTurns.length > 0
          ? body.recentTurns
              .slice(-6)
              .map(
                (t) =>
                  `[${t.secondsAgo}s fa] ${t.speakerName}: "${t.transcript}" -> ${
                    t.isAddressedToAI
                      ? `Gemini ha risposto: "${t.assistantReply ?? ''}"`
                      : 'Ignorato (non rivolto a Gemini)'
                  }`
              )
              .join('\n')
          : 'Nessun turno precedente nella stanza.';

      const wakeList = [settings.wakeWord, ...(settings.wakeAliases || [])]
        .filter(Boolean)
        .join(', ');
      const behaviorDirective = buildBehaviorDirective(settings);

      const promptText = [
        `Analizza questo turno vocale in una stanza dove è attivo l'assistente AI "${settings.wakeWord}".`,
        ``,
        behaviorDirective,
        ``,
        `PROFILI VOCALI REGISTRATI:`,
        profilesDescription,
        ``,
        `SEGNALE BIOMETRICO ACUSTICO LOCALE:`,
        `- Parlante stimato acusticamente: ${body.acousticSpeakerName || 'Voce sconosciuta'}`,
        `- Confidenza acustica: ${Math.round((body.acousticConfidence || 0) * 100)}%`,
        body.pitchHz ? `- Frequenza fondamentale rilevata: ${Math.round(body.pitchHz)} Hz` : '',
        ``,
        `CONTESTO CONVERSAZIONE RECENTE:`,
        recentHistoryDescription,
        `- Secondi dall'ultima risposta di ${settings.wakeWord}: ${body.secondsSinceLastAiReply !== null && body.secondsSinceLastAiReply !== undefined ? Math.round(body.secondsSinceLastAiReply) : 'nessuna risposta precedente'}`,
        `- Ultimo parlante che ha dialogato con ${settings.wakeWord}: ${body.lastAddressedSpeakerName || 'nessuno'}`,
        ``,
        `REGOLE DI ATTENZIONE SELETTIVA:`,
        `- Modalità attenzione selettiva: ${settings.selectiveAttention ? 'ATTIVA (rispondi SOLO se interpellato o in proseguimento diretto entro ' + settings.followUpWindowSec + 's)' : 'DISATTIVA (conversazione libera: rispondi sempre tranne se la frase è esplicitamente rivolta a un altra persona presente)'}`,
        `- Nomi/parole di chiamata validi per l'AI: ${wakeList}`,
        localHint
          ? `- Analisi euristica preliminare: isAddressedToAI=${localHint.isAddressedToAI}, categoria=${localHint.category}, destinatario=${localHint.targetName} (${localHint.reason})`
          : '',
        `TRASCRIZIONE RICEVUTA: "${resolvedTranscript}"`,
        ``,
        `ISTRUZIONI RIGOROSE:`,
        `0. CLASSIFICAZIONE SUONO VS PARLATO ("audioType" e "detectedSound"):`,
        `   - Se la trascrizione rappresenta solo un suono non verbale (es. "[tosse]", "ehm", "mmm", "ahhh", rumore), imposta audioType="non_verbal" o "background_noise", detectedSound con il nome in italiano, transcript="", isAddressedToAI=false, category="background_sound", targetName="Suono filtrato", assistantReply="".`,
        `   - Altrimenti imposta audioType="speech" e detectedSound="".`,
        `1. Se audioType è "speech", conferma fedelmente la frase pronunciata in "transcript".`,
        `2. Determina CHI sta parlando ("speakerName"): usa ESATTAMENTE l'etichetta acustica ricevuta (es. "Parlante 1", "Parlante 2", "Voce in analisi A", oppure il nome personalizzato se l'utente ha rinominato il profilo). NON INVENTARE MAI nomi propri casuali. Se è un rumore di sottofondo, imposta speakerName="Ambiente".`,
        `3. Determina A CHI è rivolta la parola ("targetName") e se "${settings.wakeWord}" è stato effettivamente interpellato o chiamato ("isAddressedToAI"):`,
        `   - TRUE ("direct_call"): chi parla chiama direttamente "${settings.wakeWord}" o uno dei suoi alias ("Ehi Gemini...", "Gemini aiutami", "...vero Gemini?").`,
        `   - TRUE ("active_followup"): il parlante sta continuando naturalmente la risposta appena data da "${settings.wakeWord}" entro ${settings.followUpWindowSec}s senza rivolgersi a un'altra persona.`,
        `   - TRUE ("always_on"): solo se l'attenzione selettiva è disattiva e la frase non è rivolta a un'altra persona presente.`,
        `   - FALSE ("other_person"): chi parla si rivolge a un'altra persona nella stanza.`,
        `   - FALSE ("third_person_mention"): "${settings.wakeWord}" è solo menzionato in terza persona parlando con altri (es. "Ieri Gemini ci ha dato un buon consiglio").`,
        `   - FALSE ("ambient_chatter"): frase generica tra presenti non rivolta all'AI.`,
        `   - FALSE ("background_sound"): rumore ambientale, verso, tosse, clic o suono non verbale.`,
        `4. Spiega brevemente in italiano in "reason" perché hai classificato il suono/parlante/destinatario in questo modo.`,
        `5. SOLO SE audioType è "speech" E isAddressedToAI è true, scrivi in "assistantReply" una risposta in italiano che segua FEDELMENTE il mood, il registro, la lunghezza, il prompt di comportamento e le note extra configurati sopra. Se speakerName è una categoria automatica ("Parlante 1", "Voce in analisi..."), rispondi in modo diretto senza salutare artificialmente con "Ciao Parlante 1". Altrimenti lascia "assistantReply" come stringa vuota "".`,
      ]
        .filter(Boolean)
        .join('\n');

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          audioType: {
            type: Type.STRING,
            description:
              'Uno tra: speech (parlato chiaro), background_noise (rumori ambientali/oggetti/TV), non_verbal (tosse/respiro/versi/risate), silence (silenzio).',
          },
          detectedSound: {
            type: Type.STRING,
            description:
              'Nome del suono di sottofondo identificato in italiano se audioType non è speech, altrimenti stringa vuota.',
          },
          transcript: {
            type: Type.STRING,
            description:
              'Trascrizione fedele della frase pronunciata se audioType è speech, altrimenti stringa vuota.',
          },
          speakerName: {
            type: Type.STRING,
            description:
              'Etichetta del parlante (es. "Parlante 1", "Parlante 2", "Voce in analisi A", nome rinominato dall utente, oppure "Ambiente" per rumori). Mai inventare nomi casuali.',
          },
          isAddressedToAI: {
            type: Type.BOOLEAN,
            description:
              'True solo se audioType è speech e l assistente AI è stato effettivamente chiamato, interpellato o è in proseguimento diretto.',
          },
          targetName: {
            type: Type.STRING,
            description:
              'Destinatario della frase (es. "Gemini", "Altra persona", "Conversazione tra presenti", "Suono filtrato").',
          },
          category: {
            type: Type.STRING,
            description:
              'Uno tra: direct_call, active_followup, always_on, other_person, third_person_mention, ambient_chatter, background_sound',
          },
          reason: {
            type: Type.STRING,
            description:
              'Spiegazione breve e chiara in italiano della decisione sul suono, parlante e destinatario.',
          },
          assistantReply: {
            type: Type.STRING,
            description:
              'Risposta parlata di Gemini solo se audioType è speech e isAddressedToAI è true, altrimenti stringa vuota.',
          },
        },
        required: [
          'audioType',
          'detectedSound',
          'transcript',
          'speakerName',
          'isAddressedToAI',
          'targetName',
          'category',
          'reason',
          'assistantReply',
        ],
      };

      const modelAttempts: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
        { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ];

      let aiResponse: Awaited<ReturnType<typeof ai.models.generateContent>> | null =
        null;
      let lastErr: unknown = null;

      for (let idx = 0; idx < modelAttempts.length; idx++) {
        const attempt = modelAttempts[idx];
        try {
          aiResponse = await Promise.race([
            ai.models.generateContent({
              model: attempt.model,
              contents: promptText,
              config: {
                thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error('503 UNAVAILABLE: timeout modello')),
                15000
              )
            ),
          ]);
          break;
        } catch (err) {
          lastErr = err;
          if (!isTransientError(err) || idx === modelAttempts.length - 1) {
            throw err;
          }
          await sleep(400);
        }
      }

      if (!aiResponse) {
        throw lastErr ?? new Error('Nessuna risposta ricevuta da Gemini.');
      }

      const parsed = JSON.parse((aiResponse.text ?? '{}').trim()) as {
        audioType?: AnalyzeTurnResponse['audioType'];
        detectedSound?: string;
        transcript?: string;
        speakerName?: string;
        isAddressedToAI?: boolean;
        targetName?: string;
        category?: AnalyzeTurnResponse['category'];
        reason?: string;
        assistantReply?: string;
      };

      const validAudioTypes = new Set([
        'speech',
        'background_noise',
        'non_verbal',
        'silence',
      ]);
      const audioType: AnalyzeTurnResponse['audioType'] =
        parsed.audioType && validAudioTypes.has(parsed.audioType)
          ? parsed.audioType
          : 'speech';

      const isBackgroundSound =
        audioType !== 'speech' || parsed.category === 'background_sound';

      const validCategories = new Set([
        'direct_call',
        'active_followup',
        'always_on',
        'other_person',
        'third_person_mention',
        'ambient_chatter',
        'background_sound',
      ]);

      const category: AnalyzeTurnResponse['category'] = isBackgroundSound
        ? 'background_sound'
        : parsed.category && validCategories.has(parsed.category)
          ? parsed.category
          : parsed.isAddressedToAI
            ? 'direct_call'
            : 'ambient_chatter';

      const isAddressedToAI = !isBackgroundSound && Boolean(parsed.isAddressedToAI);
      const detectedSound = isBackgroundSound
        ? parsed.detectedSound?.trim() ||
          (audioType === 'non_verbal'
            ? 'Suono o verso non verbale'
            : audioType === 'silence'
              ? 'Silenzio ambientale'
              : 'Rumore di sottofondo')
        : null;

      const assistantReply =
        isAddressedToAI && parsed.assistantReply?.trim()
          ? parsed.assistantReply.trim()
          : null;

      let replyAudioBase64: string | null = null;
      let replyAudioMimeType: string | null = null;

      if (assistantReply && settings.autoSpeakReplies) {
        try {
          const audioResult = await synthesizeReplyWav(
            ai,
            assistantReply,
            settings.voiceName,
            settings.mood
          );
          if (audioResult) {
            replyAudioBase64 = audioResult.data;
            replyAudioMimeType = audioResult.mimeType;
          }
        } catch (ttsErr) {
          // Return text reply even if TTS temporarily fails, logging cleanly
          console.warn('TTS synthesis skipped:', ttsErr);
        }
      }

      const payload: AnalyzeTurnResponse = {
        audioType,
        detectedSound,
        transcript: isBackgroundSound
          ? ''
          : parsed.transcript?.trim() || resolvedTranscript || '',
        speakerName: isBackgroundSound
          ? 'Ambiente'
          : parsed.speakerName?.trim() ||
            body.acousticSpeakerName ||
            'Voce sconosciuta',
        speakerConfidence: isBackgroundSound ? 0 : body.acousticConfidence ?? 0,
        isAddressedToAI,
        targetName: isBackgroundSound
          ? 'Nessuno (suono filtrato)'
          : parsed.targetName?.trim() ||
            (isAddressedToAI
              ? settings.wakeWord
              : 'Conversazione tra presenti'),
        category,
        reason:
          parsed.reason?.trim() ||
          (isBackgroundSound
            ? `Rilevato suono di sottofondo (${detectedSound}): ignorato senza trascrivere parole.`
            : isAddressedToAI
              ? `Interpellato direttamente (${settings.wakeWord}).`
              : 'Conversazione non rivolta a Gemini.'),
        assistantReply,
        replyAudioBase64,
        replyAudioMimeType,
      };

      res.json(payload);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voiceName, mood } = req.body as {
        text?: string;
        voiceName?: string;
        mood?: AssistantMood;
      };
      if (!text?.trim()) {
        res.status(400).json({ error: 'Testo mancante per la sintesi vocale.' });
        return;
      }
      const ai = createGeminiClient();
      const audio = await synthesizeReplyWav(
        ai,
        text.trim(),
        voiceName || 'Zephyr',
        mood
      );
      if (!audio) {
        res.status(502).json({ error: 'Nessun audio generato da Gemini.' });
        return;
      }
      res.json({ audioBase64: audio.data, mimeType: audio.mimeType });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Mount Vite middleware in dev or serve static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  // Direct Gemini Live API WebSocket bridge (/ws/live)
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/live' });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null =
      null;
    let isClosing = false;

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type: string;
          profiles?: VoiceProfile[];
          settings?: AssistantSettings;
          data?: string;
          text?: string;
          speakerName?: string;
          confidence?: number;
          pitchHz?: number;
        };

        if (msg.type === 'init') {
          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // ignore previous session cleanup error
            }
            liveSession = null;
          }

          const ai = createGeminiClient();
          const settings: AssistantSettings = {
            ...DEFAULT_SETTINGS,
            ...(msg.settings || {}),
          };
          const profiles = Array.isArray(msg.profiles) ? msg.profiles : [];
          const systemInstruction = buildGeminiLiveSystemInstruction(
            profiles,
            settings
          );

          liveSession = await ai.live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: settings.voiceName || 'Zephyr',
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSend({
                    type: 'input_transcript',
                    text: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  safeSend({
                    type: 'output_transcript',
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }
                if (content?.interrupted) {
                  safeSend({ type: 'interrupted' });
                }
                if (content?.turnComplete) {
                  safeSend({ type: 'turn_complete' });
                }
              },
              onerror: (event) => {
                safeSend({
                  type: 'error',
                  error:
                    event?.message || 'Errore nella sessione Gemini Live.',
                });
              },
              onclose: () => {
                if (!isClosing) {
                  safeSend({ type: 'closed' });
                }
              },
            },
          });

          safeSend({ type: 'ready', model: 'gemini-3.8-live' });
          return;
        }

        if (!liveSession) return;

        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
          return;
        }

        if (msg.type === 'speaker_hint' && msg.speakerName) {
          try {
            liveSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[Identificazione vocale acustica in corso: parlante=${msg.speakerName}, confidenza=${Math.round((msg.confidence || 0) * 100)}%, pitch=${Math.round(msg.pitchHz || 0)}Hz]`,
                    },
                  ],
                },
              ],
              turnComplete: false,
            });
          } catch {
            // Non-fatal if session isn't accepting hints during active turn
          }
          return;
        }

        if (msg.type === 'text' && msg.text) {
          const prefix = msg.speakerName ? `[Parla ${msg.speakerName}]: ` : '';
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [{ text: `${prefix}${msg.text}` }],
              },
            ],
            turnComplete: true,
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        safeSend({ type: 'error', error: formatted.message });
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    const mode = IS_PROD ? 'production' : 'development';
    const distExists = fs.existsSync(path.resolve(__dirname, 'dist'));
    console.log(
      `Voxa Gemini server running on http://0.0.0.0:${PORT} (${mode}, dist=${distExists})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

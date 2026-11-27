import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalyzeTurnRequest,
  AnalyzeTurnResponse,
  AssistantSettings,
  ListeningMode,
  PendingVoiceCluster,
  SessionPreset,
  SpeakerMatchResult,
  TurnEvent,
  VoiceProfile,
  VoiceprintFeatures,
} from './types/voice';
import {
  loadActivePresetId,
  loadSessionPresets,
  loadSettings,
  loadTurnHistory,
  loadVoiceProfiles,
  saveActivePresetId,
  saveSessionPresets,
  saveSettings,
  saveTurnHistory,
  saveVoiceProfiles,
} from './lib/storage';
import {
  encodePcm16ToWavBase64,
  extractVoiceprint,
  matchSpeaker,
  synthesizeTestVoiceSignal,
} from './lib/voiceprint';
import { processVoiceObservation } from './lib/autoDiarization';
import { analyzeAddresseeLocal, DEFAULT_SETTINGS } from './lib/addressee';
import {
  applySessionPreset,
  createSessionPreset,
  updateSessionPresetSnapshot,
} from './lib/presets';
import {
  installGlobalAudioUnlock,
  LivePcmPlayer,
  playWavBase64,
  RoomAudioListener,
  stopAudioPlayback,
  unlockPlaybackAudio,
} from './lib/audioClient';
import { ConsoleView } from './components/ConsoleView';
import { PresetsAndBehaviorView } from './components/PresetsAndBehaviorView';
import { VoiceProfilesView } from './components/VoiceProfilesView';
import { SimulatorView } from './components/SimulatorView';
import { SettingsView } from './components/SettingsView';

type TabKey = 'console' | 'presets' | 'profiles' | 'simulator' | 'settings';

const NAV_ITEMS: Array<{ key: TabKey; label: string }> = [
  { key: 'console', label: 'Console Vocale' },
  { key: 'presets', label: 'Preset & Mood' },
  { key: 'profiles', label: 'Voci Registrate' },
  { key: 'simulator', label: 'Simulatore Stanza' },
  { key: 'settings', label: 'Impostazioni' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('console');
  const [profiles, setProfiles] = useState<VoiceProfile[]>(() =>
    loadVoiceProfiles()
  );
  const [settings, setSettings] = useState<AssistantSettings>(() =>
    loadSettings()
  );
  const [turns, setTurns] = useState<TurnEvent[]>(() => loadTurnHistory());
  const [presets, setPresets] = useState<SessionPreset[]>(() =>
    loadSessionPresets()
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(() => {
    const savedId = loadActivePresetId();
    const loadedPresets = loadSessionPresets();
    return savedId && loadedPresets.some((p) => p.id === savedId)
      ? savedId
      : null;
  });

  const [isConnected, setIsConnected] = useState(false);
  const [isMicActive, setIsMicActive] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activeSpeakerMatch, setActiveSpeakerMatch] =
    useState<SpeakerMatchResult | null>(null);
  const [pendingClusters, setPendingClusters] = useState<PendingVoiceCluster[]>(
    []
  );
  const [waveformBars, setWaveformBars] = useState<number[]>(() =>
    new Array(24).fill(0)
  );
  const [waveformRms, setWaveformRms] = useState(0);
  const [liveInputBuffer, setLiveInputBuffer] = useState('');
  const [liveOutputBuffer, setLiveOutputBuffer] = useState('');
  const [latestSimulatedTurn, setLatestSimulatedTurn] =
    useState<TurnEvent | null>(null);

  // Refs for fresh state inside WebSocket & AudioWorklet/ScriptProcessor callbacks
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const pendingClustersRef = useRef(pendingClusters);
  pendingClustersRef.current = pendingClusters;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const activeSpeakerRef = useRef<SpeakerMatchResult | null>(
    activeSpeakerMatch
  );
  activeSpeakerRef.current = activeSpeakerMatch;

  /**
   * Runs unsupervised acoustic voice observation: matches existing Parlante N profiles,
   * tracks new voices in pending analysis clusters first, and auto-categorizes them as
   * Parlante 1, Parlante 2, Parlante 3... once consistent vocal evidence is gathered.
   */
  const observeVoiceFeatures = useCallback((features: VoiceprintFeatures) => {
    const outcome = processVoiceObservation({
      features,
      profiles: profilesRef.current,
      pendingClusters: pendingClustersRef.current,
      threshold: settingsRef.current.recognitionThreshold,
      autoCategorize: settingsRef.current.autoCategorizeVoices,
    });
    if (outcome.profiles !== profilesRef.current) {
      profilesRef.current = outcome.profiles;
      setProfiles(outcome.profiles);
    }
    if (outcome.pendingClusters !== pendingClustersRef.current) {
      pendingClustersRef.current = outcome.pendingClusters;
      setPendingClusters(outcome.pendingClusters);
    }
    setActiveSpeakerMatch(outcome.match);
    return outcome;
  }, []);

  const lastAiReplyTimestampRef = useRef<number | null>(null);
  const lastAddressedSpeakerRef = useRef<string | null>(null);
  const liveInputAccRef = useRef('');
  const liveOutputAccRef = useRef('');
  const wsRef = useRef<WebSocket | null>(null);
  const listenerRef = useRef<RoomAudioListener | null>(null);
  const livePlayerRef = useRef<LivePcmPlayer | null>(null);

  // Persist profiles, settings, and turn history
  useEffect(() => {
    saveVoiceProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    saveSettings(settings);
    listenerRef.current?.setNoiseFilterLevel(settings.noiseFilterLevel);
  }, [settings]);

  useEffect(() => {
    saveTurnHistory(turns);
  }, [turns]);

  useEffect(() => {
    saveSessionPresets(presets);
  }, [presets]);

  useEffect(() => {
    saveActivePresetId(activePresetId);
  }, [activePresetId]);

  useEffect(() => {
    return installGlobalAudioUnlock();
  }, []);

  const stopSession = useCallback(() => {
    listenerRef.current?.stop();
    listenerRef.current = null;
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    livePlayerRef.current?.dispose();
    livePlayerRef.current = null;
    stopAudioPlayback();

    setIsMicActive(false);
    setIsConnected(false);
    setIsUserSpeaking(false);
    setIsAiSpeaking(false);
    setWaveformRms(0);
    setWaveformBars(new Array(24).fill(0));
    setLiveInputBuffer('');
    setLiveOutputBuffer('');
    liveInputAccRef.current = '';
    liveOutputAccRef.current = '';
  }, []);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  /**
   * Sends a captured audio WAV or text utterance to our server-side Gemini endpoint
   * (`/api/analyze-turn`), updates conversation state, and plays Gemini's reply audio.
   */
  const runTurnAnalysis = useCallback(
    async (params: {
      source: TurnEvent['source'];
      transcript?: string;
      audioWavBase64?: string;
      acousticFeatures?: VoiceprintFeatures;
      acousticSpeakerId: string | null;
      acousticSpeakerName: string;
      acousticConfidence: number;
      pitchHz?: number;
      markAsSimulated?: boolean;
    }) => {
      setIsAnalyzing(true);
      setErrorMessage(null);
      try {
        const now = Date.now();
        const currSettings = settingsRef.current;
        const currProfiles = profilesRef.current;
        const currTurns = turnsRef.current;

        const secondsSinceLastAiReply =
          lastAiReplyTimestampRef.current !== null
            ? Math.max(0, (now - lastAiReplyTimestampRef.current) / 1000)
            : null;

        const payload: AnalyzeTurnRequest = {
          transcript: params.transcript,
          audioWavBase64: params.audioWavBase64,
          acousticSpeakerId: params.acousticSpeakerId,
          acousticSpeakerName: params.acousticSpeakerName,
          acousticConfidence: params.acousticConfidence,
          pitchHz: params.pitchHz,
          profiles: currProfiles.map((p) => ({
            id: p.id,
            name: p.name,
            role: p.role,
            preference: p.preference,
            pitchHz: p.features.pitchHz,
          })),
          recentTurns: currTurns
            .filter((t) => t.verdict.category !== 'background_sound')
            .slice(0, 6)
            .reverse()
            .map((t) => ({
              speakerName: t.speakerName,
              transcript: t.transcript,
              assistantReply: t.assistantReply,
              isAddressedToAI: t.verdict.isAddressedToAI,
              secondsAgo: Math.max(
                0,
                Math.round((now - new Date(t.timestamp).getTime()) / 1000)
              ),
            })),
          settings: currSettings,
          secondsSinceLastAiReply,
          lastAddressedSpeakerName: lastAddressedSpeakerRef.current,
        };

        const response = await fetch('/api/analyze-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        const data = (await response.json()) as Partial<AnalyzeTurnResponse> & {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(
            data.error || 'Errore nella comunicazione con Gemini.'
          );
        }

        const isBackgroundSound =
          data.category === 'background_sound' ||
          (data.audioType !== undefined && data.audioType !== 'speech');
        const isAddressed = !isBackgroundSound && Boolean(data.isAddressedToAI);

        // Only update automatic speaker observation / Parlante N categorization on confirmed human speech
        let resolvedSpeakerId = params.acousticSpeakerId;
        let resolvedSpeakerName = data.speakerName || params.acousticSpeakerName;
        let resolvedConfidence =
          data.speakerConfidence ?? params.acousticConfidence;

        if (!isBackgroundSound && params.acousticFeatures) {
          const obs = observeVoiceFeatures(params.acousticFeatures);
          resolvedSpeakerId = obs.match.matchedProfile?.id ?? null;
          resolvedSpeakerName = obs.match.speakerName;
          resolvedConfidence = obs.match.confidence;
        }

        const turn: TurnEvent = {
          id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          source: params.source,
          speakerId: isBackgroundSound ? null : resolvedSpeakerId,
          speakerName: isBackgroundSound ? 'Ambiente' : resolvedSpeakerName,
          speakerConfidence: isBackgroundSound ? 0 : resolvedConfidence,
          pitchHz: isBackgroundSound ? undefined : params.pitchHz,
          transcript: isBackgroundSound
            ? ''
            : data.transcript || params.transcript || '',
          detectedSound: isBackgroundSound
            ? data.detectedSound || 'Suono di sottofondo non verbale'
            : undefined,
          verdict: {
            isAddressedToAI: isAddressed,
            targetName: isBackgroundSound
              ? 'Suono filtrato'
              : data.targetName ||
                (isAddressed ? currSettings.wakeWord : 'Conversazione tra presenti'),
            category: isBackgroundSound
              ? 'background_sound'
              : data.category ||
                (isAddressed ? 'direct_call' : 'ambient_chatter'),
            reason:
              data.reason ||
              (isBackgroundSound
                ? 'Suono di sottofondo identificato e ignorato per evitare false trascrizioni.'
                : isAddressed
                  ? 'Interpellato direttamente.'
                  : 'Non rivolto a Gemini.'),
            confidence: 0.94,
          },
          assistantReply: isBackgroundSound
            ? undefined
            : data.assistantReply || undefined,
          replyAudioBase64: isBackgroundSound
            ? undefined
            : data.replyAudioBase64 || undefined,
          replyAudioMimeType: isBackgroundSound
            ? undefined
            : data.replyAudioMimeType || undefined,
        };

        if (isAddressed && turn.assistantReply) {
          lastAiReplyTimestampRef.current = Date.now();
          lastAddressedSpeakerRef.current = turn.speakerName;
        }

        setTurns((prev) => [turn, ...prev]);
        if (params.markAsSimulated) {
          setLatestSimulatedTurn(turn);
        }

        if (
          isAddressed &&
          turn.assistantReply &&
          currSettings.autoSpeakReplies
        ) {
          let audioData = turn.replyAudioBase64;
          let audioMime = turn.replyAudioMimeType || 'audio/wav';

          if (!audioData) {
            try {
              const ttsRes = await fetch('/api/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  text: turn.assistantReply,
                  voiceName: currSettings.voiceName,
                  mood: currSettings.mood,
                }),
              });
              const ttsJson = (await ttsRes.json()) as {
                audioBase64?: string;
                mimeType?: string;
              };
              if (ttsRes.ok && ttsJson.audioBase64) {
                audioData = ttsJson.audioBase64;
                audioMime = ttsJson.mimeType || 'audio/wav';
              }
            } catch {
              // handled below if audioData remains empty
            }
          }

          if (audioData) {
            setIsAiSpeaking(true);
            listenerRef.current?.setPausedForAiPlayback(true);
            try {
              await playWavBase64(audioData, audioMime);
            } catch {
              setErrorMessage(
                'Il browser ha bloccato l’audio automatico: clicca "Ascolta" sulla risposta per sbloccare la voce di Gemini.'
              );
            } finally {
              setIsAiSpeaking(false);
              window.setTimeout(() => {
                listenerRef.current?.setPausedForAiPlayback(false);
              }, 350);
            }
          }
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Errore imprevisto durante la richiesta a Gemini.'
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    [observeVoiceFeatures]
  );

  /**
   * Starts either Selective Room Listening (VAD + Gemini multimodal speaker/addressee analysis)
   * or Direct Gemini Live Full-Duplex WebSocket Streaming (`gemini-3.8-live`).
   */
  const startSession = useCallback(
    async (modeOverride?: ListeningMode) => {
      const mode = modeOverride ?? settingsRef.current.listeningMode;
      setErrorMessage(null);
      stopSession();

      try {
        if (mode === 'live_direct') {
          const protocol =
            window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
          wsRef.current = ws;

          const player = new LivePcmPlayer((speaking) =>
            setIsAiSpeaking(speaking)
          );
          livePlayerRef.current = player;

          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(() => {
              reject(
                new Error(
                  'Timeout durante la connessione a Gemini Live. Riprova.'
                )
              );
            }, 12000);

            ws.onopen = () => {
              ws.send(
                JSON.stringify({
                  type: 'init',
                  profiles: profilesRef.current,
                  settings: settingsRef.current,
                })
              );
            };

            ws.onerror = () => {
              window.clearTimeout(timeout);
              reject(new Error('Impossibile aprire il canale Gemini Live.'));
            };

            ws.onmessage = (event) => {
              try {
                const msg = JSON.parse(event.data) as {
                  type: string;
                  text?: string;
                  data?: string;
                  error?: string;
                };

                if (msg.type === 'ready') {
                  window.clearTimeout(timeout);
                  setIsConnected(true);
                  resolve();
                  return;
                }

                if (msg.type === 'error') {
                  window.clearTimeout(timeout);
                  setErrorMessage(
                    msg.error || 'Errore dalla sessione Gemini Live.'
                  );
                  reject(new Error(msg.error || 'Errore Gemini Live.'));
                  return;
                }

                if (msg.type === 'input_transcript' && msg.text) {
                  liveInputAccRef.current += msg.text;
                  setLiveInputBuffer(liveInputAccRef.current.trim());
                }

                if (msg.type === 'output_transcript' && msg.text) {
                  liveOutputAccRef.current += msg.text;
                  setLiveOutputBuffer(liveOutputAccRef.current.trim());
                }

                if (msg.type === 'audio' && msg.data) {
                  player.enqueueBase64Pcm24k(msg.data);
                }

                if (msg.type === 'interrupted') {
                  player.interrupt();
                }

                if (msg.type === 'turn_complete') {
                  const inText = liveInputAccRef.current.trim();
                  const outText = liveOutputAccRef.current.trim();
                  if (inText || outText) {
                    const activeSpk = activeSpeakerRef.current;
                    const speakerName = activeSpk?.isRecognized
                      ? activeSpk.speakerName
                      : 'Voce sconosciuta';
                    const localVerdict = analyzeAddresseeLocal({
                      transcript: inText || '(Audio in diretta)',
                      speakerName,
                      enrolledSpeakerNames: profilesRef.current.map(
                        (p) => p.name
                      ),
                      settings: settingsRef.current,
                      secondsSinceLastAiReply: 0,
                      lastAddressedSpeakerName: speakerName,
                    });

                    const newTurn: TurnEvent = {
                      id: `live-${Date.now()}`,
                      timestamp: new Date().toISOString(),
                      source: 'live_stream',
                      speakerId: activeSpk?.matchedProfile?.id ?? null,
                      speakerName,
                      speakerConfidence: activeSpk?.confidence ?? 0,
                      transcript: inText || '(Intervento vocale diretto)',
                      verdict: outText
                        ? {
                            ...localVerdict,
                            isAddressedToAI: true,
                            targetName: settingsRef.current.wakeWord,
                          }
                        : localVerdict,
                      assistantReply: outText || undefined,
                    };
                    setTurns((prev) => [newTurn, ...prev]);
                    lastAiReplyTimestampRef.current = Date.now();
                    lastAddressedSpeakerRef.current = speakerName;
                  }
                  liveInputAccRef.current = '';
                  liveOutputAccRef.current = '';
                  setLiveInputBuffer('');
                  setLiveOutputBuffer('');
                }

                if (msg.type === 'closed') {
                  setIsConnected(false);
                }
              } catch {
                // ignore malformed frames
              }
            };
          });
        } else {
          setIsConnected(true);
        }

        // Start microphone acoustic listener with adaptive noise-floor & speech filter
        const listener = new RoomAudioListener();
        listenerRef.current = listener;
        await listener.start(
          mode,
          {
            onLevel: (rms, bars) => {
              setWaveformRms(rms);
              setWaveformBars(bars);
            },
            onSpeechStateChange: (speaking) => {
              setIsUserSpeaking(speaking);
            },
            onLivePcmChunk: (base64Pcm) => {
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(
                  JSON.stringify({ type: 'audio', data: base64Pcm })
                );
              }
            },
            onAcousticSample: (features) => {
              if (mode === 'live_direct') {
                const outcome = observeVoiceFeatures(features);
                if (
                  outcome.match.isRecognized &&
                  wsRef.current?.readyState === WebSocket.OPEN
                ) {
                  wsRef.current.send(
                    JSON.stringify({
                      type: 'speaker_hint',
                      speakerName: outcome.match.speakerName,
                      confidence: outcome.match.confidence,
                      pitchHz: features.pitchHz,
                    })
                  );
                }
              } else {
                const previewMatch = matchSpeaker(
                  features,
                  profilesRef.current,
                  settingsRef.current.recognitionThreshold
                );
                setActiveSpeakerMatch(previewMatch);
              }
            },
            onBackgroundSoundFiltered: (result) => {
              const noiseTurn: TurnEvent = {
                id: `noise-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                timestamp: new Date().toISOString(),
                source: 'microphone',
                speakerId: null,
                speakerName: 'Ambiente',
                speakerConfidence: 0,
                transcript: '',
                detectedSound: result.detectedSound,
                verdict: {
                  isAddressedToAI: false,
                  targetName: 'Suono filtrato',
                  category: 'background_sound',
                  reason: result.reason,
                  confidence: 0.9,
                },
              };
              setTurns((prev) => [noiseTurn, ...prev]);
            },
            onUtteranceComplete: ({ wavBase64, features }) => {
              const previewMatch = matchSpeaker(
                features,
                profilesRef.current,
                settingsRef.current.recognitionThreshold
              );
              const hintName = previewMatch.isRecognized
                ? previewMatch.speakerName
                : settingsRef.current.autoCategorizeVoices
                  ? 'Voce in analisi'
                  : 'Voce sconosciuta';
              void runTurnAnalysis({
                source: 'microphone',
                audioWavBase64: wavBase64,
                acousticFeatures: features,
                acousticSpeakerId: previewMatch.matchedProfile?.id ?? null,
                acousticSpeakerName: hintName,
                acousticConfidence: previewMatch.confidence,
                pitchHz: features.pitchHz,
              });
            },
          },
          settingsRef.current.noiseFilterLevel
        );

        setIsMicActive(true);
      } catch (err) {
        stopSession();
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Impossibile attivare il microfono o connettersi a Gemini.'
        );
      }
    },
    [observeVoiceFeatures, runTurnAnalysis, stopSession]
  );

  const handleToggleConnection = useCallback(() => {
    unlockPlaybackAudio();
    if (isMicActive || isConnected) {
      stopSession();
    } else {
      void startSession();
    }
  }, [isMicActive, isConnected, startSession, stopSession]);

  const handleChangeMode = useCallback(
    (mode: ListeningMode) => {
      unlockPlaybackAudio();
      setSettings((prev) => ({ ...prev, listeningMode: mode }));
      if (isMicActive || isConnected) {
        void startSession(mode);
      }
    },
    [isMicActive, isConnected, startSession]
  );

  const handleSubmitTextTurn = useCallback(
    async (speakerId: string, text: string, markAsSimulated = false) => {
      unlockPlaybackAudio();
      const profile = profilesRef.current.find((p) => p.id === speakerId);

      // Synthetic acoustic channels let users test real auto-categorization (Voce in analisi -> Parlante 1/2/3)
      const simPitchMap: Record<string, number> = {
        'sim-voice-a': 118,
        'sim-voice-b': 216,
        'sim-voice-c': 162,
      };
      const simPitch = simPitchMap[speakerId];

      if (!profile && simPitch) {
        const features = extractVoiceprint(
          synthesizeTestVoiceSignal(simPitch, 0.85, 16000),
          16000
        );
        const obs = observeVoiceFeatures(features);
        await runTurnAnalysis({
          source: markAsSimulated ? 'simulator' : 'text_input',
          transcript: text,
          acousticSpeakerId: obs.match.matchedProfile?.id ?? null,
          acousticSpeakerName: obs.match.speakerName,
          acousticConfidence: obs.match.confidence,
          pitchHz: features.pitchHz,
          markAsSimulated,
        });
        return;
      }

      const speakerName = profile
        ? profile.name
        : settingsRef.current.autoCategorizeVoices
          ? 'Voce in analisi'
          : 'Voce sconosciuta';
      const confidence = profile ? 0.94 : 0;

      if (profile) {
        setActiveSpeakerMatch({
          matchedProfile: profile,
          speakerName: profile.name,
          confidence,
          isRecognized: true,
          candidates: [
            { profileId: profile.id, name: profile.name, score: confidence },
          ],
        });
      }

      await runTurnAnalysis({
        source: markAsSimulated ? 'simulator' : 'text_input',
        transcript: text,
        acousticSpeakerId: profile?.id ?? null,
        acousticSpeakerName: speakerName,
        acousticConfidence: confidence,
        pitchHz: profile?.features.pitchHz,
        markAsSimulated,
      });
    },
    [observeVoiceFeatures, runTurnAnalysis]
  );

  const handleSimulateNoiseAudio = useCallback(
    async (noiseKind: 'ambient_hiss' | 'knocks_and_clicks') => {
      unlockPlaybackAudio();
      const sampleRate = 16000;
      const durationSec = 1.2;
      const samples = new Float32Array(Math.floor(sampleRate * durationSec));
      let seed = noiseKind === 'ambient_hiss' ? 1337 : 4242;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed / 0xffffffff) * 2 - 1;
      };

      if (noiseKind === 'ambient_hiss') {
        for (let i = 0; i < samples.length; i++) {
          const hum = 0.04 * Math.sin((2 * Math.PI * 55 * i) / sampleRate);
          samples[i] = hum + nextRand() * 0.14;
        }
      } else {
        // Sharp percussive knocks / keyboard clicks
        const pulseCenters = [0.22, 0.55, 0.88];
        for (let i = 0; i < samples.length; i++) {
          const t = i / sampleRate;
          let v = nextRand() * 0.015;
          for (const c of pulseCenters) {
            const dt = t - c;
            if (dt >= 0 && dt < 0.045) {
              const env = Math.exp(-dt * 95);
              v += env * (0.45 * nextRand() + 0.25 * Math.sin(2 * Math.PI * 190 * dt));
            }
          }
          samples[i] = Math.max(-1, Math.min(1, v));
        }
      }

      const wavBase64 = encodePcm16ToWavBase64(samples, sampleRate);
      await runTurnAnalysis({
        source: 'simulator',
        audioWavBase64: wavBase64,
        acousticSpeakerId: null,
        acousticSpeakerName: 'Voce sconosciuta',
        acousticConfidence: 0,
        markAsSimulated: true,
      });
    },
    [runTurnAnalysis]
  );

  const handleReplayAudio = useCallback(async (turn: TurnEvent) => {
    if (!turn.assistantReply) return;
    unlockPlaybackAudio();
    setErrorMessage(null);
    setIsAiSpeaking(true);
    listenerRef.current?.setPausedForAiPlayback(true);
    try {
      if (turn.replyAudioBase64) {
        await playWavBase64(
          turn.replyAudioBase64,
          turn.replyAudioMimeType || 'audio/wav'
        );
      } else {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: turn.assistantReply,
            voiceName: settingsRef.current.voiceName,
            mood: settingsRef.current.mood,
          }),
        });
        const data = (await res.json()) as {
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        };
        if (!res.ok || !data.audioBase64) {
          throw new Error(data.error || 'Audio non disponibile.');
        }
        await playWavBase64(data.audioBase64, data.mimeType || 'audio/wav');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Impossibile riprodurre l’audio della risposta.'
      );
    } finally {
      setIsAiSpeaking(false);
      window.setTimeout(() => {
        listenerRef.current?.setPausedForAiPlayback(false);
      }, 350);
    }
  }, []);

  const handleStopSpeaking = useCallback(() => {
    stopAudioPlayback();
    livePlayerRef.current?.interrupt();
    setIsAiSpeaking(false);
    listenerRef.current?.setPausedForAiPlayback(false);
  }, []);

  const handleToggleAutoSpeak = useCallback(() => {
    unlockPlaybackAudio();
    setSettings((prev) => ({
      ...prev,
      autoSpeakReplies: !prev.autoSpeakReplies,
    }));
  }, []);

  const handleAddProfile = useCallback((profile: VoiceProfile) => {
    setProfiles((prev) => [profile, ...prev]);
  }, []);

  const handleDeleteProfile = useCallback((id: string) => {
    setProfiles((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleRenameProfile = useCallback((id: string, newName: string) => {
    const clean = newName.trim();
    if (clean.length < 2) return;
    setProfiles((prev) =>
      prev.map((p) => (p.id === id ? { ...p, name: clean } : p))
    );
    setTurns((prev) =>
      prev.map((t) => (t.speakerId === id ? { ...t, speakerName: clean } : t))
    );
  }, []);

  const handleResetVoices = useCallback(() => {
    profilesRef.current = [];
    pendingClustersRef.current = [];
    setProfiles([]);
    setPendingClusters([]);
    setActiveSpeakerMatch(null);
  }, []);

  const handleSaveNewPreset = useCallback(
    (params: {
      name: string;
      description: string;
      selectedProfileIds: string[];
    }) => {
      const selectedProfiles = profilesRef.current.filter((p) =>
        params.selectedProfileIds.includes(p.id)
      );
      const created = createSessionPreset({
        name: params.name,
        description: params.description,
        settings: settingsRef.current,
        profiles: selectedProfiles,
      });
      setPresets((prev) => [created, ...prev]);
      setActivePresetId(created.id);
    },
    []
  );

  const handleLoadPreset = useCallback(
    (presetId: string) => {
      const target = presets.find((p) => p.id === presetId);
      if (!target) return;
      const restored = applySessionPreset(target, DEFAULT_SETTINGS);
      settingsRef.current = restored.settings;
      profilesRef.current = restored.profiles;
      pendingClustersRef.current = [];
      setSettings(restored.settings);
      setProfiles(restored.profiles);
      setPendingClusters([]);
      setActiveSpeakerMatch(null);
      setActivePresetId(target.id);
      if (isMicActive || isConnected) {
        void startSession(restored.settings.listeningMode);
      }
    },
    [isConnected, isMicActive, presets, startSession]
  );

  const handleUpdatePreset = useCallback(
    (presetId: string, selectedProfileIds?: string[]) => {
      const chosenProfiles = selectedProfileIds
        ? profilesRef.current.filter((p) => selectedProfileIds.includes(p.id))
        : profilesRef.current;
      setPresets((prev) =>
        prev.map((preset) =>
          preset.id === presetId
            ? updateSessionPresetSnapshot(
                preset,
                settingsRef.current,
                chosenProfiles
              )
            : preset
        )
      );
      setActivePresetId(presetId);
    },
    []
  );

  const handleDuplicatePreset = useCallback((presetId: string) => {
    setPresets((prev) => {
      const source = prev.find((p) => p.id === presetId);
      if (!source) return prev;
      let candidateName = `${source.name} (Copia)`;
      let counter = 2;
      while (
        prev.some(
          (p) => p.name.toLowerCase() === candidateName.toLowerCase()
        )
      ) {
        candidateName = `${source.name} (Copia ${counter++})`;
      }
      const copy = createSessionPreset({
        name: candidateName,
        description: source.description,
        settings: source.settings,
        profiles: source.profiles,
      });
      return [copy, ...prev];
    });
  }, []);

  const handleDeletePreset = useCallback((presetId: string) => {
    setPresets((prev) => prev.filter((p) => p.id !== presetId));
    setActivePresetId((curr) => (curr === presetId ? null : curr));
  }, []);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111318] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-[#E4E7EC]">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#console"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('console');
            }}
            className="font-display text-xl font-bold tracking-tight text-[#111318] whitespace-nowrap shrink-0"
          >
            Voxa
          </a>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav
            aria-label="Navigazione principale"
            className="hidden md:flex items-center gap-7"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? 'text-[#111318] border-[#2563EB]'
                      : 'text-[#525866] border-transparent hover:text-[#111318]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleToggleConnection}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                isMicActive || isConnected
                  ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                  : 'bg-[#111318] text-white hover:bg-[#1E293B]'
              }`}
            >
              {isMicActive || isConnected
                ? 'Disconnetti'
                : 'Connetti a Gemini'}
            </button>
          </div>
        </div>

        {/* Mobile navigation row (non-sticky to stay well under mobile sticky cap) */}
        <nav
          aria-label="Navigazione mobile"
          className="md:hidden border-t border-[#E4E7EC] px-4 py-2 flex items-center gap-4 overflow-x-auto"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                aria-current={active ? 'page' : undefined}
                className={`py-1 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 ${
                  active
                    ? 'text-[#111318] border-[#2563EB]'
                    : 'text-[#525866] border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Workspace */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {errorMessage && activeTab !== 'console' && (
          <div
            role="alert"
            className="mb-6 flex items-start justify-between gap-4 bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl px-4 py-3 text-sm"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-medium underline underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#7F1D1D]"
            >
              Chiudi
            </button>
          </div>
        )}
        {activeTab === 'console' && (
          <ConsoleView
            profiles={profiles}
            pendingClusters={pendingClusters}
            presets={presets}
            activePresetId={activePresetId}
            settings={settings}
            turns={turns}
            isConnected={isConnected}
            isMicActive={isMicActive}
            isAnalyzing={isAnalyzing}
            isAiSpeaking={isAiSpeaking}
            isUserSpeaking={isUserSpeaking}
            liveInputBuffer={liveInputBuffer}
            liveOutputBuffer={liveOutputBuffer}
            activeSpeakerMatch={activeSpeakerMatch}
            waveformBars={waveformBars}
            waveformRms={waveformRms}
            errorMessage={errorMessage}
            onDismissError={() => setErrorMessage(null)}
            onToggleConnection={handleToggleConnection}
            onChangeMode={handleChangeMode}
            onSubmitTextTurn={(speakerId, text) =>
              handleSubmitTextTurn(speakerId, text, false)
            }
            onReplayAudio={handleReplayAudio}
            onToggleAutoSpeak={handleToggleAutoSpeak}
            onStopSpeaking={handleStopSpeaking}
            onClearHistory={() => {
              setTurns([]);
              lastAiReplyTimestampRef.current = null;
              lastAddressedSpeakerRef.current = null;
            }}
            onResetVoices={handleResetVoices}
            onLoadPreset={handleLoadPreset}
            onGoToProfiles={() => setActiveTab('profiles')}
            onGoToPresets={() => setActiveTab('presets')}
          />
        )}

        {activeTab === 'presets' && (
          <PresetsAndBehaviorView
            settings={settings}
            profiles={profiles}
            presets={presets}
            activePresetId={activePresetId}
            onUpdateSettings={(next) => setSettings(next)}
            onSaveNewPreset={handleSaveNewPreset}
            onLoadPreset={handleLoadPreset}
            onUpdatePreset={handleUpdatePreset}
            onDuplicatePreset={handleDuplicatePreset}
            onDeletePreset={handleDeletePreset}
          />
        )}

        {activeTab === 'profiles' && (
          <VoiceProfilesView
            profiles={profiles}
            pendingClusters={pendingClusters}
            threshold={settings.recognitionThreshold}
            wakeWord={settings.wakeWord}
            autoCategorize={settings.autoCategorizeVoices}
            onAddProfile={handleAddProfile}
            onDeleteProfile={handleDeleteProfile}
            onRenameProfile={handleRenameProfile}
            onResetVoices={handleResetVoices}
          />
        )}

        {activeTab === 'simulator' && (
          <SimulatorView
            profiles={profiles}
            pendingClusters={pendingClusters}
            settings={settings}
            latestSimulatedTurn={latestSimulatedTurn}
            isAnalyzing={isAnalyzing}
            onSimulateUtterance={(speakerId, text) =>
              handleSubmitTextTurn(speakerId, text, true)
            }
            onSimulateNoiseAudio={handleSimulateNoiseAudio}
            onReplayAudio={handleReplayAudio}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={(next) => setSettings(next)}
          />
        )}
      </main>
    </div>
  );
}

import { useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  Mic,
  MicOff,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  AlertCircle,
} from 'lucide-react';
import type {
  AssistantSettings,
  ListeningMode,
  PendingVoiceCluster,
  SessionPreset,
  SpeakerMatchResult,
  TurnEvent,
  VoiceProfile,
} from '../types/voice';
import { getMoodOption } from '../lib/presets';
import { WaveformCanvas } from './WaveformCanvas';

interface ConsoleViewProps {
  profiles: VoiceProfile[];
  pendingClusters: PendingVoiceCluster[];
  presets: SessionPreset[];
  activePresetId: string | null;
  settings: AssistantSettings;
  turns: TurnEvent[];
  isConnected: boolean;
  isMicActive: boolean;
  isAnalyzing: boolean;
  isAiSpeaking: boolean;
  isUserSpeaking: boolean;
  liveInputBuffer: string;
  liveOutputBuffer: string;
  activeSpeakerMatch: SpeakerMatchResult | null;
  waveformBars: number[];
  waveformRms: number;
  errorMessage: string | null;
  onDismissError: () => void;
  onToggleConnection: () => void;
  onChangeMode: (mode: ListeningMode) => void;
  onSubmitTextTurn: (speakerId: string, text: string) => Promise<void>;
  onReplayAudio: (turn: TurnEvent) => Promise<void>;
  onToggleAutoSpeak: () => void;
  onStopSpeaking: () => void;
  onClearHistory: () => void;
  onResetVoices: () => void;
  onLoadPreset: (presetId: string) => void;
  onGoToProfiles: () => void;
  onGoToPresets: () => void;
}

const CATEGORY_LABEL: Record<TurnEvent['verdict']['category'], string> = {
  direct_call: 'Chiamata diretta',
  active_followup: 'Seguito conversazione',
  always_on: 'Conversazione libera',
  other_person: 'Rivolto ad altra persona',
  third_person_mention: 'Citazione in terza persona',
  ambient_chatter: 'Conversazione ambientale',
  background_sound: 'Suono di sottofondo',
};

const NOISE_LEVEL_LABEL: Record<AssistantSettings['noiseFilterLevel'], string> = {
  low: 'Basso',
  balanced: 'Bilanciato',
  high: 'Alto',
};

export function ConsoleView({
  profiles,
  pendingClusters,
  presets,
  activePresetId,
  settings,
  turns,
  isConnected,
  isMicActive,
  isAnalyzing,
  isAiSpeaking,
  isUserSpeaking,
  liveInputBuffer,
  liveOutputBuffer,
  activeSpeakerMatch,
  waveformBars,
  waveformRms,
  errorMessage,
  onDismissError,
  onToggleConnection,
  onChangeMode,
  onSubmitTextTurn,
  onReplayAudio,
  onToggleAutoSpeak,
  onStopSpeaking,
  onClearHistory,
  onResetVoices,
  onLoadPreset,
  onGoToProfiles,
  onGoToPresets,
}: ConsoleViewProps) {
  const activeMood = getMoodOption(settings.mood);
  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;
  const [filter, setFilter] = useState<'all' | 'addressed' | 'ignored' | 'noise'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [quickSpeakerId, setQuickSpeakerId] = useState<string>(
    profiles[0]?.id ?? 'sim-voice-a'
  );
  const [quickText, setQuickText] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);

  const selectedQuickSpeakerId =
    quickSpeakerId === 'sim-voice-a' ||
    quickSpeakerId === 'sim-voice-b' ||
    quickSpeakerId === 'unknown' ||
    profiles.some((p) => p.id === quickSpeakerId)
      ? quickSpeakerId
      : profiles[0]?.id ?? 'sim-voice-a';

  const latestTurn = turns[0] ?? null;

  const filteredTurns = turns.filter((turn) => {
    const isNoise = turn.verdict.category === 'background_sound';
    if (filter === 'addressed' && !turn.verdict.isAddressedToAI) return false;
    if (filter === 'ignored' && (turn.verdict.isAddressedToAI || isNoise))
      return false;
    if (filter === 'noise' && !isNoise) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        turn.transcript.toLowerCase().includes(q) ||
        (turn.detectedSound ?? '').toLowerCase().includes(q) ||
        turn.speakerName.toLowerCase().includes(q) ||
        (turn.assistantReply ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const addressedCount = turns.filter((t) => t.verdict.isAddressedToAI).length;
  const noiseCount = turns.filter(
    (t) => t.verdict.category === 'background_sound'
  ).length;
  const ignoredCount = turns.length - addressedCount - noiseCount;

  const waveStatus = isAiSpeaking
    ? 'speaking_ai'
    : isAnalyzing
      ? 'thinking'
      : isUserSpeaking
        ? 'speaking_user'
        : isMicActive || isConnected
          ? 'listening'
          : 'idle';

  const statusHeadline = isAiSpeaking
    ? `${settings.wakeWord} sta rispondendo`
    : isAnalyzing
      ? 'Analisi parlante e destinatario con Gemini...'
      : isUserSpeaking
        ? 'Voce rilevata nella stanza'
        : isMicActive
          ? settings.listeningMode === 'live_direct'
            ? 'Connesso a Gemini Live — microfono aperto'
            : 'In ascolto selettivo della stanza'
          : 'Pronto per ascoltare e riconoscere le voci';

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) {
      setQuickError('Scrivi una frase da inviare a Gemini.');
      return;
    }
    setQuickError(null);
    const textToSend = quickText.trim();
    setQuickText('');
    await onSubmitTextTurn(selectedQuickSpeakerId, textToSend);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left Primary Column: Acoustic Stage + Live Dialogue Feed */}
      <div className="lg:col-span-8 space-y-8 min-w-0">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start justify-between gap-4 bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl px-4 py-3 text-sm"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              className="text-xs font-medium underline underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#7F1D1D]"
            >
              Chiudi
            </button>
          </div>
        )}

        {/* Focal Anchor: Live Acoustic Stage */}
        <section
          aria-label="Stato ascolto vocale Gemini"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-[#111318] text-balance">
                {statusHeadline}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#525866]">
                <span>
                  Parola chiave:{' '}
                  <strong className="font-medium text-[#111318]">
                    {settings.wakeWord}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Attenzione:{' '}
                  <strong className="font-medium text-[#111318]">
                    {settings.selectiveAttention
                      ? 'Solo se interpellato'
                      : 'Sempre attivo'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Filtro rumori:{' '}
                  <strong className="font-medium text-[#111318]">
                    {NOISE_LEVEL_LABEL[settings.noiseFilterLevel]}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Mood:{' '}
                  <strong className="font-medium text-[#111318]">
                    {activeMood.label}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeSpeakerMatch?.isRecognized
                    ? `Parlante attivo: ${activeSpeakerMatch.speakerName} (${Math.round(activeSpeakerMatch.confidence * 100)}%)`
                    : pendingClusters.length > 0
                      ? `Analisi di ${pendingClusters.length} ${pendingClusters.length === 1 ? 'nuova voce' : 'nuove voci'} in corso`
                      : profiles.length > 0
                        ? `${profiles.length} ${profiles.length === 1 ? 'voce categorizzata' : 'voci categorizzate'}`
                        : 'Apprendimento voci automatico attivo'}
                </span>
              </div>
            </div>

            {/* Segmented Mode Control */}
            <div
              role="group"
              aria-label="Modalità connessione Gemini"
              className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg shrink-0 self-start"
            >
              <button
                type="button"
                onClick={() => onChangeMode('selective')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  settings.listeningMode === 'selective'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#525866] hover:text-[#111318]'
                }`}
              >
                Ascolto selettivo
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('live_direct')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  settings.listeningMode === 'live_direct'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#525866] hover:text-[#111318]'
                }`}
              >
                Gemini Live diretto
              </button>
            </div>
          </div>

          {/* Acoustic Waveform Canvas */}
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] px-4 py-3">
            <WaveformCanvas
              bars={waveformBars}
              rms={waveformRms}
              status={waveStatus}
            />
            {(liveInputBuffer || liveOutputBuffer) && (
              <div className="mt-3 pt-3 border-t border-[#E4E7EC] space-y-1.5 text-sm">
                {liveInputBuffer && (
                  <p className="text-[#334155]">
                    <span className="font-medium text-[#111318]">
                      In ingresso:{' '}
                    </span>
                    {liveInputBuffer}
                  </p>
                )}
                {liveOutputBuffer && (
                  <p className="text-[#1D4ED8]">
                    <span className="font-medium">{settings.wakeWord}: </span>
                    {liveOutputBuffer}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Primary Microphone Action + Quick Spoken Text Input */}
          <div className="flex flex-col md:flex-row md:items-center gap-3 pt-1">
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleConnection}
                className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isMicActive || isConnected
                    ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                    : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                }`}
              >
                {isMicActive || isConnected ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span>Ferma ascolto</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span>
                      {settings.listeningMode === 'live_direct'
                        ? 'Avvia Gemini Live'
                        : 'Attiva microfono'}
                    </span>
                  </>
                )}
              </button>

              {isAiSpeaking ? (
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  aria-label="Ferma voce di Gemini"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-sm font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <VolumeX className="w-4 h-4" />
                  <span>Ferma voce</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onToggleAutoSpeak}
                  aria-pressed={settings.autoSpeakReplies}
                  aria-label={
                    settings.autoSpeakReplies
                      ? 'Disattiva risposta vocale automatica'
                      : 'Attiva risposta vocale automatica'
                  }
                  className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    settings.autoSpeakReplies
                      ? 'text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7]'
                      : 'text-[#525866] bg-[#F1F3F6] hover:bg-[#E4E7EC]'
                  }`}
                >
                  {settings.autoSpeakReplies ? (
                    <>
                      <Volume2 className="w-4 h-4" />
                      <span>Voce attiva</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4" />
                      <span>Voce muta</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <form
              onSubmit={handleQuickSubmit}
              className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0"
            >
              <label htmlFor="quick-speaker-select" className="sr-only">
                Parlante per invio rapido
              </label>
              <select
                id="quick-speaker-select"
                value={selectedQuickSpeakerId}
                onChange={(e) => setQuickSpeakerId(e.target.value)}
                className="px-3 py-2.5 text-sm bg-[#F8FAFC] border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB] shrink-0"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="sim-voice-a">Nuova voce A (auto-analisi)</option>
                <option value="sim-voice-b">Nuova voce B (auto-analisi)</option>
                <option value="unknown">Voce non identificata</option>
              </select>

              <div className="flex-1 flex items-center gap-2 min-w-0">
                <label htmlFor="quick-utterance-input" className="sr-only">
                  Invia una frase parlata a Gemini
                </label>
                <input
                  id="quick-utterance-input"
                  type="text"
                  value={quickText}
                  onChange={(e) => {
                    setQuickText(e.target.value);
                    if (quickError) setQuickError(null);
                  }}
                  placeholder={`Es. "Ehi ${settings.wakeWord}, che ore sono?"`}
                  className="w-full min-w-0 px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
                />
                <button
                  type="submit"
                  disabled={isAnalyzing}
                  aria-label="Invia frase a Gemini"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>Invia</span>
                </button>
              </div>
            </form>
          </div>
          {quickError && (
            <p role="alert" className="text-xs text-[#DC2626]">
              {quickError}
            </p>
          )}
        </section>

        {/* Live Transcript & Addressee Feed */}
        <section
          aria-label="Registro voci e risposte"
          className="bg-white border border-[#E4E7EC] rounded-2xl"
        >
          <div className="px-6 py-4 border-b border-[#E4E7EC] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#111318]">
                Registro parlato e comprensione destinatario
              </h2>
              <p className="text-xs text-[#525866] mt-0.5 font-mono tabular-nums whitespace-nowrap">
                {turns.length} eventi · {addressedCount} interpellati ·{' '}
                {ignoredCount} ignorati · {noiseCount} rumori
              </p>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="turn-search" className="sr-only">
                  Cerca nella cronologia
                </label>
                <input
                  id="turn-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cerca..."
                  className="pl-8 pr-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#D0D5DD] rounded-lg w-28 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
                />
              </div>

              <div
                role="group"
                aria-label="Filtra eventi vocali"
                className="inline-flex items-center p-0.5 bg-[#F1F3F6] rounded-lg shrink-0"
              >
                {(
                  [
                    ['all', 'Tutti'],
                    ['addressed', 'Interpellati'],
                    ['ignored', 'Ignorati'],
                    ['noise', 'Rumori'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      filter === key
                        ? 'bg-white text-[#111318] shadow-xs'
                        : 'text-[#525866] hover:text-[#111318]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {turns.length > 0 && (
                <button
                  type="button"
                  onClick={onClearHistory}
                  aria-label="Svuota cronologia conversazione"
                  className="p-1.5 text-[#667085] hover:text-[#DC2626] rounded-md transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {filteredTurns.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <p className="text-sm font-medium text-[#111318]">
                {turns.length === 0
                  ? 'Nessuna voce rilevata ancora'
                  : 'Nessun risultato per il filtro attivo'}
              </p>
              <p className="text-xs text-[#667085] max-w-md mx-auto">
                {turns.length === 0
                  ? `Attiva il microfono oppure invia una frase qui sopra: Voxa riconoscerà chi sta parlando e risponderà con Gemini solo quando viene chiamato "${settings.wakeWord}".`
                  : 'Prova a cambiare filtro o a cancellare il testo di ricerca.'}
              </p>
            </div>
          ) : (
            <ul
              data-testid="turn-history-list"
              className="divide-y divide-[#E4E7EC]"
            >
              {filteredTurns.map((turn) => {
                const addressed = turn.verdict.isAddressedToAI;
                const isBackgroundSound =
                  turn.verdict.category === 'background_sound';
                const timeStr = new Date(turn.timestamp).toLocaleTimeString(
                  'it-IT',
                  {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  }
                );

                return (
                  <li key={turn.id} className="px-6 py-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#525866]">
                        <span className="font-semibold text-[#111318] text-sm">
                          {turn.speakerName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {isBackgroundSound
                            ? 'Filtro acustico'
                            : turn.speakerConfidence > 0
                              ? `Match ${Math.round(turn.speakerConfidence * 100)}%`
                              : 'Identità testuale'}
                        </span>
                        {!isBackgroundSound && turn.pitchHz ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {Math.round(turn.pitchHz)} Hz
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <time className="font-mono tabular-nums text-[#667085]">
                          {timeStr}
                        </time>
                      </div>

                      <div
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          isBackgroundSound
                            ? 'text-[#475569]'
                            : addressed
                              ? 'text-[#15803D]'
                              : 'text-[#B45309]'
                        }`}
                      >
                        {isBackgroundSound ? (
                          <AudioLines className="w-3.5 h-3.5 shrink-0" />
                        ) : addressed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          {isBackgroundSound
                            ? 'Rumore filtrato'
                            : addressed
                              ? `Interpellato: ${turn.verdict.targetName}`
                              : `Ignorato · Rivolto a ${turn.verdict.targetName}`}
                        </span>
                      </div>
                    </div>

                    {isBackgroundSound ? (
                      <p className="text-[15px] leading-relaxed font-medium text-[#334155]">
                        {turn.detectedSound || 'Suono di sottofondo rilevato'}
                      </p>
                    ) : (
                      <p className="text-[15px] leading-relaxed text-[#111318]">
                        “{turn.transcript}”
                      </p>
                    )}

                    <p className="text-xs text-[#667085]">
                      {CATEGORY_LABEL[turn.verdict.category]} —{' '}
                      {turn.verdict.reason}
                    </p>

                    {turn.assistantReply && (
                      <div className="bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl px-4 py-3 flex items-start justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs font-semibold text-[#1D4ED8]">
                            Risposta di {settings.wakeWord}
                          </div>
                          <p className="text-sm leading-relaxed text-[#1E293B]">
                            {turn.assistantReply}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onReplayAudio(turn)}
                          aria-label={`Ascolta risposta di ${settings.wakeWord}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Ascolta</span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Right Secondary Column: Addressee Decision Inspector + Room Voice Roster */}
      <aside className="lg:col-span-4 space-y-6 min-w-0">
        {/* Latest Addressee Decision Inspector */}
        <section
          aria-label="Ultimo rilevamento destinatario"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#111318]">
              Ultimo rilevamento
            </h2>
            {latestTurn && (
              <span className="text-xs font-mono tabular-nums text-[#667085]">
                {new Date(latestTurn.timestamp).toLocaleTimeString('it-IT', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>

          {!latestTurn ? (
            <p className="text-xs leading-relaxed text-[#667085]">
              Appena una persona parlerà, qui vedrai chi è stato riconosciuto,
              se {settings.wakeWord} è stato chiamato e il motivo della
              decisione.
            </p>
          ) : (
            <dl className="space-y-3 text-sm divide-y divide-[#F1F3F6]">
              <div className="flex items-baseline justify-between gap-3 pt-1">
                <dt className="text-xs text-[#667085]">
                  {latestTurn.verdict.category === 'background_sound'
                    ? 'Sorgente'
                    : 'Parlante'}
                </dt>
                <dd className="font-semibold text-[#111318] text-right">
                  {latestTurn.speakerName}{' '}
                  {latestTurn.speakerConfidence > 0 && (
                    <span className="font-mono tabular-nums text-xs font-normal text-[#667085]">
                      ({Math.round(latestTurn.speakerConfidence * 100)}%)
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 pt-3">
                <dt className="text-xs text-[#667085]">
                  {latestTurn.verdict.category === 'background_sound'
                    ? 'Suono identificato'
                    : 'Destinatario'}
                </dt>
                <dd
                  className={`font-semibold text-right ${
                    latestTurn.verdict.category === 'background_sound'
                      ? 'text-[#475569]'
                      : latestTurn.verdict.isAddressedToAI
                        ? 'text-[#15803D]'
                        : 'text-[#B45309]'
                  }`}
                >
                  {latestTurn.verdict.category === 'background_sound'
                    ? latestTurn.detectedSound || 'Suono di sottofondo'
                    : latestTurn.verdict.targetName}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 pt-3">
                <dt className="text-xs text-[#667085]">Azione Gemini</dt>
                <dd className="font-medium text-[#111318] text-right">
                  {latestTurn.verdict.category === 'background_sound'
                    ? 'Rumore filtrato (non trascritto)'
                    : latestTurn.verdict.isAddressedToAI
                      ? 'Risposta attivata'
                      : 'Silenzio mantenuto'}
                </dd>
              </div>
              <div className="pt-3 space-y-1">
                <dt className="text-xs text-[#667085]">Motivazione</dt>
                <dd className="text-xs leading-relaxed text-[#334155]">
                  {latestTurn.verdict.reason}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* Session Preset & Behavior Mood Quick Card */}
        <section
          aria-label="Preset sessione e mood attivo"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Sessione e mood
              </h2>
              <p className="text-xs text-[#667085] mt-0.5">
                {activePreset
                  ? `Preset: ${activePreset.name}`
                  : 'Sessione libera'}
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToPresets}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Configura</span>
            </button>
          </div>

          <div className="text-xs text-[#525866] flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Mood:{' '}
              <strong className="font-medium text-[#111318]">
                {activeMood.label}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Voce:{' '}
              <strong className="font-medium text-[#111318]">
                {settings.voiceName}
              </strong>
            </span>
          </div>

          {settings.behaviorPrompt.trim() ? (
            <p className="text-xs text-[#334155] bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl px-3 py-2 line-clamp-2 leading-relaxed">
              {settings.behaviorPrompt.trim()}
            </p>
          ) : (
            <p className="text-xs text-[#667085] leading-relaxed">
              Nessun prompt personalizzato attivo. Imposta istruzioni, mood o
              salva un preset con le voci dalla scheda Preset &amp; Mood.
            </p>
          )}

          {presets.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="console-preset-select"
                className="block text-xs font-medium text-[#525866]"
              >
                Cambia preset salvato
              </label>
              <select
                id="console-preset-select"
                value={activePresetId ?? ''}
                onChange={(e) => {
                  if (e.target.value) {
                    onLoadPreset(e.target.value);
                  }
                }}
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
              >
                <option value="" disabled>
                  Seleziona un preset...
                </option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name} ({preset.profiles.length}{' '}
                    {preset.profiles.length === 1 ? 'voce' : 'voci'})
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>

        {/* Room Voice Roster (Auto-Categorized Parlante 1, 2, 3... + Live Analysis) */}
        <section
          aria-label="Voci rilevate nella stanza"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Voci nella stanza
              </h2>
              <p className="text-xs text-[#667085] mt-0.5 font-mono tabular-nums">
                {profiles.length} categorizzate
                {pendingClusters.length > 0
                  ? ` · ${pendingClusters.length} in analisi`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {(profiles.length > 0 || pendingClusters.length > 0) && (
                <button
                  type="button"
                  onClick={onResetVoices}
                  className="text-xs font-medium text-[#667085] hover:text-[#DC2626] whitespace-nowrap"
                >
                  Azzera
                </button>
              )}
              <button
                type="button"
                onClick={onGoToProfiles}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Gestisci</span>
              </button>
            </div>
          </div>

          {pendingClusters.length > 0 && (
            <div className="space-y-2">
              {pendingClusters.map((cluster) => (
                <div
                  key={cluster.id}
                  data-testid="pending-voice-cluster"
                  className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] px-3.5 py-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#111318]">
                      {cluster.tempLabel}
                    </span>
                    <span className="font-mono tabular-nums text-[#2563EB]">
                      {cluster.sampleCount}/{cluster.requiredSamples} campioni
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#E4E7EC] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.round((cluster.sampleCount / cluster.requiredSamples) * 100))}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-[#667085] font-mono tabular-nums">
                    Analisi timbro ~{Math.round(cluster.features.pitchHz)} Hz
                    prima di assegnare Parlante {profiles.length + 1}
                  </p>
                </div>
              ))}
            </div>
          )}

          {profiles.length === 0 ? (
            pendingClusters.length === 0 && (
              <p className="text-xs leading-relaxed text-[#667085]">
                Nessuna voce categorizzata ancora. Attiva il microfono: Voxa
                analizzerà da sola ogni voce durante la conversazione e la
                assegnerà automaticamente come{' '}
                <strong className="font-medium text-[#111318]">
                  Parlante 1
                </strong>
                ,{' '}
                <strong className="font-medium text-[#111318]">
                  Parlante 2
                </strong>
                , ecc.
              </p>
            )
          ) : (
            <ul className="divide-y divide-[#F1F3F6]">
              {profiles.map((profile) => {
                const isActiveSpeaker =
                  activeSpeakerMatch?.matchedProfile?.id === profile.id;
                const badgeText = /^parlante\s+(\d+)$/i.test(profile.name)
                  ? `P${profile.name.replace(/^parlante\s+/i, '')}`
                  : profile.name.slice(0, 2).toUpperCase();
                return (
                  <li
                    key={profile.id}
                    className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                          isActiveSpeaker
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#F1F3F6] text-[#334155]'
                        }`}
                      >
                        {badgeText}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#111318] truncate">
                          {profile.name}
                        </div>
                        <div className="text-xs text-[#667085] truncate">
                          {profile.isAutoLearned
                            ? 'Auto'
                            : profile.role || 'Registrato'}{' '}
                          ·{' '}
                          <span className="font-mono tabular-nums">
                            {Math.round(profile.features.pitchHz)} Hz
                          </span>
                          {profile.sampleCount
                            ? ` · ${profile.sampleCount} camp.`
                            : ''}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setQuickSpeakerId(profile.id)}
                      aria-label={`Seleziona ${profile.name} per invio rapido`}
                      className={`text-xs font-medium px-2.5 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        selectedQuickSpeakerId === profile.id
                          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'text-[#525866] hover:bg-[#F1F3F6] hover:text-[#111318]'
                      }`}
                    >
                      {selectedQuickSpeakerId === profile.id ? 'Attivo' : 'Usa'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

import { useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  Play,
  Volume2,
  VolumeX,
  Loader2,
} from 'lucide-react';
import type {
  AssistantSettings,
  PendingVoiceCluster,
  TurnEvent,
  VoiceProfile,
} from '../types/voice';

interface SimulatorViewProps {
  profiles: VoiceProfile[];
  pendingClusters: PendingVoiceCluster[];
  settings: AssistantSettings;
  latestSimulatedTurn: TurnEvent | null;
  isAnalyzing: boolean;
  onSimulateUtterance: (speakerId: string, transcript: string) => Promise<void>;
  onSimulateNoiseAudio?: (
    noiseKind: 'ambient_hiss' | 'knocks_and_clicks'
  ) => Promise<void>;
  onReplayAudio: (turn: TurnEvent) => Promise<void>;
}

interface RoomScenario {
  id: string;
  title: string;
  expected: 'addressed' | 'ignored';
  speakerPreferenceIndex: number;
  buildPhrase: (wakeWord: string, otherName: string) => string;
}

const SCENARIOS: RoomScenario[] = [
  {
    id: 'direct-call',
    title: 'Chiamata diretta con parola di attivazione',
    expected: 'addressed',
    speakerPreferenceIndex: 0,
    buildPhrase: (wake) =>
      `Ehi ${wake}, presentati in una frase breve e dimmi che ci sei.`,
  },
  {
    id: 'to-other-person',
    title: 'Frase rivolta a un’altra persona nella stanza',
    expected: 'ignored',
    speakerPreferenceIndex: 0,
    buildPhrase: (_wake, other) =>
      `Scusa ${other}, hai già chiuso la finestra in cucina prima di uscire?`,
  },
  {
    id: 'third-person-mention',
    title: 'Menzione di Gemini in terza persona',
    expected: 'ignored',
    speakerPreferenceIndex: 1,
    buildPhrase: (wake) =>
      `Secondo me ieri ${wake} ci ha dato davvero un ottimo suggerimento per la riunione.`,
  },
  {
    id: 'followup-question',
    title: 'Domanda di proseguimento subito dopo una risposta',
    expected: 'addressed',
    speakerPreferenceIndex: 0,
    buildPhrase: () =>
      `E mi puoi aggiungere un consiglio rapido anche per domani mattina?`,
  },
  {
    id: 'vocative-end',
    title: 'Richiamo vocativo a fine frase',
    expected: 'addressed',
    speakerPreferenceIndex: 1,
    buildPhrase: (wake) =>
      `Qual è la capitale della Norvegia, me lo ricordi ${wake}?`,
  },
  {
    id: 'ambient-chat',
    title: 'Chiacchiera generica non rivolta all’AI',
    expected: 'ignored',
    speakerPreferenceIndex: 1,
    buildPhrase: () =>
      `Che traffico stamattina, ci ho messo venti minuti solo per trovare parcheggio.`,
  },
];

export function SimulatorView({
  profiles,
  pendingClusters,
  settings,
  latestSimulatedTurn,
  isAnalyzing,
  onSimulateUtterance,
  onSimulateNoiseAudio,
  onReplayAudio,
}: SimulatorViewProps) {
  const [speakerId, setSpeakerId] = useState<string>(
    profiles[0]?.id ?? 'sim-voice-a'
  );
  const [customPhrase, setCustomPhrase] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [runningScenarioId, setRunningScenarioId] = useState<string | null>(
    null
  );

  const selectedSpeakerId =
    speakerId === 'sim-voice-a' ||
    speakerId === 'sim-voice-b' ||
    speakerId === 'sim-voice-c' ||
    speakerId === 'unknown' ||
    profiles.some((p) => p.id === speakerId)
      ? speakerId
      : profiles[0]?.id ?? 'sim-voice-a';

  const currentSpeaker = profiles.find((p) => p.id === selectedSpeakerId);

  const handleRunScenario = async (scenario: RoomScenario) => {
    const fallbackSimIds = ['sim-voice-a', 'sim-voice-b', 'sim-voice-c'];
    const targetSpeaker = profiles[scenario.speakerPreferenceIndex];
    const targetId =
      targetSpeaker?.id ??
      fallbackSimIds[scenario.speakerPreferenceIndex % fallbackSimIds.length];
    const otherForScenario =
      profiles.find((p) => p.id !== targetId)?.name ?? 'Parlante 2';
    const phrase = scenario.buildPhrase(settings.wakeWord, otherForScenario);
    setSpeakerId(targetId);
    setRunningScenarioId(scenario.id);
    try {
      await onSimulateUtterance(targetId, phrase);
    } finally {
      setRunningScenarioId(null);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPhrase.trim()) {
      setValidationError('Scrivi una frase di prova prima di inviare.');
      return;
    }
    setValidationError(null);
    setRunningScenarioId('custom');
    try {
      await onSimulateUtterance(selectedSpeakerId, customPhrase.trim());
    } finally {
      setRunningScenarioId(null);
    }
  };

  const handleRunNoiseTest = async (
    noiseKind: 'ambient_hiss' | 'knocks_and_clicks'
  ) => {
    if (!onSimulateNoiseAudio) return;
    setRunningScenarioId(noiseKind);
    try {
      await onSimulateNoiseAudio(noiseKind);
    } finally {
      setRunningScenarioId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111318]">
            Simulatore conversazione in stanza
          </h1>
          <p className="mt-1 text-sm text-[#525866] max-w-2xl">
            Verifica in tempo reale con Gemini come l’assistente distingue chi
            sta parlando e decide se rispondere o restare in silenzio.
          </p>
        </div>
      </div>

      {/* Latest Result Banner */}
      {latestSimulatedTurn && (
        <section
          aria-label="Esito ultima simulazione Gemini"
          data-testid="simulator-result-card"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-4"
        >
          {(() => {
            const isNoise =
              latestSimulatedTurn.verdict.category === 'background_sound';
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="font-semibold text-[#111318]">
                      {isNoise
                        ? 'Sorgente: Ambiente'
                        : `Parlante riconosciuto: ${latestSimulatedTurn.speakerName}`}
                    </span>
                    <span aria-hidden="true" className="text-[#98A2B3]">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-xs text-[#525866]">
                      {isNoise
                        ? 'Suono di sottofondo identificato'
                        : `Match ${Math.round(latestSimulatedTurn.speakerConfidence * 100)}%`}
                    </span>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
                      isNoise
                        ? 'text-[#475569]'
                        : latestSimulatedTurn.verdict.isAddressedToAI
                          ? 'text-[#15803D]'
                          : 'text-[#B45309]'
                    }`}
                  >
                    {isNoise ? (
                      <AudioLines className="w-4 h-4 shrink-0" />
                    ) : latestSimulatedTurn.verdict.isAddressedToAI ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <VolumeX className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {isNoise
                        ? 'Rumore filtrato (non trascritto)'
                        : latestSimulatedTurn.verdict.isAddressedToAI
                          ? `Interpellato: ${latestSimulatedTurn.verdict.targetName}`
                          : `Ignorato · Rivolto a ${latestSimulatedTurn.verdict.targetName}`}
                    </span>
                  </div>
                </div>

                {isNoise ? (
                  <p className="text-[15px] font-medium text-[#334155]">
                    {latestSimulatedTurn.detectedSound ||
                      'Suono di sottofondo non verbale'}
                  </p>
                ) : (
                  <p className="text-[15px] text-[#111318]">
                    “{latestSimulatedTurn.transcript}”
                  </p>
                )}

                <p className="text-xs text-[#525866]">
                  Motivazione Gemini: {latestSimulatedTurn.verdict.reason}
                </p>

                {latestSimulatedTurn.assistantReply ? (
                  <div className="bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl px-4 py-3 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#1D4ED8]">
                        Risposta di {settings.wakeWord}
                      </div>
                      <p className="text-sm text-[#1E293B] leading-relaxed">
                        {latestSimulatedTurn.assistantReply}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onReplayAudio(latestSimulatedTurn)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Ascolta</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-xs font-medium text-[#667085] bg-[#F8FAFC] border border-[#E4E7EC] rounded-lg px-3.5 py-2.5">
                    {isNoise
                      ? `${settings.wakeWord} ha riconosciuto un suono di sottofondo e lo ha scartato senza interpretarlo come parola.`
                      : `${settings.wakeWord} ha compreso di non essere stato chiamato ed è rimasto in silenzio.`}
                  </div>
                )}
              </>
            );
          })()}
        </section>
      )}

      {/* Custom Phrase Test */}
      <section
        aria-label="Testa una frase personalizzata"
        className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-4"
      >
        <h2 className="text-base font-semibold text-[#111318]">
          Frase personalizzata
        </h2>
        <form
          onSubmit={handleCustomSubmit}
          className="flex flex-col sm:flex-row gap-3"
        >
          <label htmlFor="sim-speaker" className="sr-only">
            Seleziona parlante
          </label>
          <select
            id="sim-speaker"
            value={selectedSpeakerId}
            onChange={(e) => setSpeakerId(e.target.value)}
            className="px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({Math.round(p.features.pitchHz)} Hz)
              </option>
            ))}
            <option value="sim-voice-a">Voce test A (~118 Hz · auto-analisi)</option>
            <option value="sim-voice-b">Voce test B (~216 Hz · auto-analisi)</option>
            <option value="sim-voice-c">Voce test C (~162 Hz · auto-analisi)</option>
            <option value="unknown">Voce non identificata</option>
          </select>

          <label htmlFor="sim-phrase" className="sr-only">
            Frase da testare
          </label>
          <input
            id="sim-phrase"
            type="text"
            value={customPhrase}
            onChange={(e) => {
              setCustomPhrase(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder={`Es. "${settings.wakeWord}, imposta un promemoria" oppure "Hai preso le chiavi?"`}
            className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
          />

          <button
            type="submit"
            disabled={isAnalyzing}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {runningScenarioId === 'custom' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            <span>Analizza con Gemini</span>
          </button>
        </form>
        {validationError && (
          <p role="alert" className="text-xs text-[#DC2626]">
            {validationError}
          </p>
        )}
        <p className="text-xs text-[#667085]">
          Sorgente selezionata:{' '}
          <strong className="font-medium text-[#111318]">
            {currentSpeaker
              ? currentSpeaker.name
              : selectedSpeakerId === 'sim-voice-a'
                ? 'Voce test A (verrà analizzata e categorizzata)'
                : selectedSpeakerId === 'sim-voice-b'
                  ? 'Voce test B (verrà analizzata e categorizzata)'
                  : selectedSpeakerId === 'sim-voice-c'
                    ? 'Voce test C (verrà analizzata e categorizzata)'
                    : 'Voce non identificata'}
          </strong>
          {pendingClusters.length > 0 && (
            <span className="ml-2 font-mono tabular-nums text-[#2563EB]">
              · {pendingClusters.length} in analisi
            </span>
          )}
        </p>

        {onSimulateNoiseAudio && (
          <div className="pt-4 border-t border-[#F1F3F6] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-[#111318]">
                Test suoni di sottofondo (audio reale verso Gemini)
              </h3>
              <p className="text-xs text-[#667085]">
                Invia audio non verbale per verificare che Gemini lo identifichi
                come rumore senza inventare parole.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => void handleRunNoiseTest('ambient_hiss')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {runningScenarioId === 'ambient_hiss' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <AudioLines className="w-3.5 h-3.5" />
                )}
                <span>Testa fruscio / ronzio</span>
              </button>
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => void handleRunNoiseTest('knocks_and_clicks')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {runningScenarioId === 'knocks_and_clicks' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <AudioLines className="w-3.5 h-3.5" />
                )}
                <span>Testa colpi / clic</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Scenario Grid */}
      <section aria-label="Scenari preconfigurati" className="space-y-4">
        <h2 className="text-base font-semibold text-[#111318]">
          Scenari di riconoscimento parlante e chiamata
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {SCENARIOS.map((scenario) => {
            const fallbackLabels = ['Voce test A', 'Voce test B', 'Voce test C'];
            const speaker = profiles[scenario.speakerPreferenceIndex];
            const speakerLabel =
              speaker?.name ??
              fallbackLabels[
                scenario.speakerPreferenceIndex % fallbackLabels.length
              ];
            const other =
              profiles.find((p) => p.id !== speaker?.id)?.name ?? 'Parlante 2';
            const phrase = scenario.buildPhrase(settings.wakeWord, other);
            const isThisRunning = runningScenarioId === scenario.id;

            return (
              <div
                key={scenario.id}
                className="bg-white border border-[#E4E7EC] rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="text-xs text-[#667085]">
                    <span>Parla: {speakerLabel}</span>
                    <span aria-hidden="true"> · </span>
                    <span
                      className={
                        scenario.expected === 'addressed'
                          ? 'text-[#15803D] font-medium'
                          : 'text-[#B45309] font-medium'
                      }
                    >
                      {scenario.expected === 'addressed'
                        ? 'Atteso: Risponde'
                        : 'Atteso: Silenzio'}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#111318]">
                    {scenario.title}
                  </h3>
                  <p className="text-sm text-[#334155] leading-relaxed">
                    “{phrase}”
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => void handleRunScenario(scenario)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {isThisRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>Esegui test con Gemini</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

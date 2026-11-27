import { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  AssistantSettings,
  FormalityLevel,
  ResponseLength,
  SessionPreset,
  VoiceProfile,
} from '../types/voice';
import {
  BEHAVIOR_TEMPLATES,
  getMoodOption,
  hasPresetUnsavedChanges,
  MOOD_OPTIONS,
  validatePresetInput,
} from '../lib/presets';
import { playWavBase64, unlockPlaybackAudio } from '../lib/audioClient';

interface PresetsAndBehaviorViewProps {
  settings: AssistantSettings;
  profiles: VoiceProfile[];
  presets: SessionPreset[];
  activePresetId: string | null;
  onUpdateSettings: (next: AssistantSettings) => void;
  onSaveNewPreset: (params: {
    name: string;
    description: string;
    selectedProfileIds: string[];
  }) => void;
  onLoadPreset: (presetId: string) => void;
  onUpdatePreset: (presetId: string, selectedProfileIds?: string[]) => void;
  onDuplicatePreset: (presetId: string) => void;
  onDeletePreset: (presetId: string) => void;
}

export function PresetsAndBehaviorView({
  settings,
  profiles,
  presets,
  activePresetId,
  onUpdateSettings,
  onSaveNewPreset,
  onLoadPreset,
  onUpdatePreset,
  onDuplicatePreset,
  onDeletePreset,
}: PresetsAndBehaviorViewProps) {
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [selectedVoiceIds, setSelectedVoiceIds] = useState<string[]>(() =>
    profiles.map((p) => p.id)
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isTestingMood, setIsTestingMood] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Keep selectedVoiceIds synced when new voices are discovered or profiles change
  const profileIdsKey = profiles.map((p) => p.id).join(',');
  useEffect(() => {
    setSelectedVoiceIds(profiles.map((p) => p.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileIdsKey]);

  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;
  const hasUnsavedChanges = hasPresetUnsavedChanges(
    activePreset,
    settings,
    profiles
  );
  const activeMood = getMoodOption(settings.mood);

  const showNotice = (msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  const toggleVoiceSelection = (id: string) => {
    setSelectedVoiceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCreatePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validatePresetInput(presetName, presetDesc, presets);
    if (!validation.valid) {
      setFormError(validation.error ?? 'Dati del preset non validi.');
      return;
    }
    setFormError(null);
    onSaveNewPreset({
      name: presetName.trim(),
      description: presetDesc.trim(),
      selectedProfileIds: selectedVoiceIds,
    });
    const voiceCount = selectedVoiceIds.length;
    showNotice(
      `Preset "${presetName.trim()}" salvato con ${voiceCount} ${voiceCount === 1 ? 'voce' : 'voci'}.`
    );
    setPresetName('');
    setPresetDesc('');
  };

  const handlePreviewMoodVoice = async () => {
    unlockPlaybackAudio();
    setPreviewError(null);
    setIsTestingMood(true);
    try {
      const sampleText =
        settings.mood === 'ironico'
          ? `Ciao, sono ${settings.wakeWord}. Prometto di fare il bravo, ma solo se mi fai domande interessanti.`
          : settings.mood === 'professionale'
            ? `Buongiorno, sono ${settings.wakeWord}. Sono pronto a supportare la sessione in modo ordinato e preciso.`
            : settings.mood === 'conciso'
              ? `Pronto. Chiamami quando servi.`
              : settings.mood === 'calmo'
                ? `Ciao, sono ${settings.wakeWord}. Prendiamoci tutto il tempo che serve, ti ascolto con calma.`
                : settings.mood === 'creativo'
                  ? `Ehi! Sono ${settings.wakeWord}, pronto a ribaltare le idee e trovare spunti fuori dal comune.`
                  : settings.mood === 'amichevole'
                    ? `Ciao! Sono ${settings.wakeWord}, dimmi pure di cosa parliamo oggi.`
                    : `Ciao, sono ${settings.wakeWord}. Ti ascolto con il mood ${activeMood.label.toLowerCase()}.`;

      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: sampleText,
          voiceName: settings.voiceName,
          mood: settings.mood,
        }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Impossibile riprodurre l’anteprima.');
      }
      await playWavBase64(data.audioBase64, data.mimeType || 'audio/wav');
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Errore anteprima vocale.'
      );
    } finally {
      setIsTestingMood(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left Column: Behavior Prompt, Mood, Style & Extra Context */}
      <div className="lg:col-span-7 space-y-6 min-w-0">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111318]">
            Comportamento, mood e preset di sessione
          </h1>
          <p className="mt-1 text-sm text-[#525866]">
            Definisci come deve comportarsi {settings.wakeWord}, scegli il mood
            e salva preset completi che conservano anche le voci della stanza.
          </p>
        </div>

        {/* Mood Selector */}
        <section
          aria-label="Mood e tono dell’assistente"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Mood e personalità
              </h2>
              <p className="text-xs text-[#667085] mt-0.5">
                Modula sia il modo in cui Gemini risponde sia l’espressività
                della voce ({settings.voiceName}).
              </p>
            </div>
            <button
              type="button"
              disabled={isTestingMood}
              onClick={() => void handlePreviewMoodVoice()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isTestingMood ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              <span>Prova voce e mood</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Seleziona il mood di Gemini"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            {MOOD_OPTIONS.map((option) => {
              const selected = settings.mood === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    onUpdateSettings({ ...settings, mood: option.id })
                  }
                  className={`text-left px-4 py-3 rounded-xl border transition-colors ${
                    selected
                      ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                      : 'border-[#E4E7EC] bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="text-sm font-semibold text-[#111318]">
                    {option.label}
                  </div>
                  <div className="text-xs text-[#525866] mt-0.5 leading-relaxed">
                    {option.shortDesc}
                  </div>
                </button>
              );
            })}
          </div>

          {previewError && (
            <p role="alert" className="text-xs text-[#DC2626]">
              {previewError}
            </p>
          )}

          {/* Style Controls: Length & Formality */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[#F1F3F6]">
            <div className="space-y-2">
              <span
                id="response-length-label"
                className="block text-sm font-medium text-[#111318]"
              >
                Lunghezza risposte
              </span>
              <div
                role="group"
                aria-labelledby="response-length-label"
                className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
              >
                {(
                  [
                    ['breve', 'Breve'],
                    ['bilanciata', 'Bilanciata'],
                    ['dettagliata', 'Dettagliata'],
                  ] as Array<[ResponseLength, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={settings.responseLength === value}
                    onClick={() =>
                      onUpdateSettings({ ...settings, responseLength: value })
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      settings.responseLength === value
                        ? 'bg-white text-[#111318] shadow-xs'
                        : 'text-[#525866] hover:text-[#111318]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span
                id="formality-label"
                className="block text-sm font-medium text-[#111318]"
              >
                Registro linguistico
              </span>
              <div
                role="group"
                aria-labelledby="formality-label"
                className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
              >
                {(
                  [
                    ['tu', 'Informale (tu)'],
                    ['lei', 'Formale (Lei)'],
                    ['adattivo', 'Adattivo'],
                  ] as Array<[FormalityLevel, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={settings.formality === value}
                    onClick={() =>
                      onUpdateSettings({ ...settings, formality: value })
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      settings.formality === value
                        ? 'bg-white text-[#111318] shadow-xs'
                        : 'text-[#525866] hover:text-[#111318]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Behavior System Prompt & Extra Rules */}
        <section
          aria-label="Prompt di comportamento e istruzioni varie"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Prompt di comportamento e istruzioni
              </h2>
              <p className="text-xs text-[#667085] mt-0.5">
                Scrivi liberamente ruolo, carattere, obiettivi o regole che
                Gemini seguirà in ogni risposta vocale.
              </p>
            </div>
            {(settings.behaviorPrompt || settings.extraNotes) && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    behaviorPrompt: '',
                    extraNotes: '',
                  })
                }
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#667085] hover:text-[#DC2626] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Svuota prompt</span>
              </button>
            )}
          </div>

          {/* Starter Behavior Templates */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#525866]">
              Modelli rapidi di comportamento
            </span>
            <div className="flex flex-wrap gap-2">
              {BEHAVIOR_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      mood: tpl.mood,
                      responseLength: tpl.responseLength,
                      formality: tpl.formality,
                      behaviorPrompt: tpl.behaviorPrompt,
                      extraNotes: tpl.extraNotes,
                    })
                  }
                  className="px-3 py-1.5 text-xs font-medium text-[#334155] bg-[#F1F3F6] hover:bg-[#E4E7EC] hover:text-[#111318] rounded-lg transition-colors whitespace-nowrap"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="behavior-prompt-input"
              className="block text-sm font-medium text-[#111318]"
            >
              Come deve comportarsi {settings.wakeWord} (Prompt principale)
            </label>
            <textarea
              id="behavior-prompt-input"
              rows={4}
              value={settings.behaviorPrompt}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  behaviorPrompt: e.target.value,
                })
              }
              placeholder="Es. Comportati come un regista creativo: fai domande stimolanti, proponi idee originali e aiuta il gruppo a convergere su una scelta..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="extra-notes-input"
              className="block text-sm font-medium text-[#111318]"
            >
              Contesto extra, regole o divieti vari (opzionale)
            </label>
            <textarea
              id="extra-notes-input"
              rows={3}
              value={settings.extraNotes}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  extraNotes: e.target.value,
                })
              }
              placeholder="Es. Evita inglesismi, rispondi sempre in italiano semplice, siamo in una riunione di design di un'app mobile..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
            <p className="text-xs text-[#667085]">
              Le modifiche si applicano subito alla sessione attiva e vengono
              incluse quando salvi un preset.
            </p>
          </div>
        </section>
      </div>

      {/* Right Column: Save & Manage Session Presets with Voices */}
      <aside className="lg:col-span-5 space-y-6 min-w-0">
        {/* Create / Update Preset Form */}
        <section
          aria-label="Salva preset della sessione"
          className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-semibold text-[#111318]">
              Salva preset della sessione
            </h2>
            <p className="text-xs text-[#667085] mt-0.5">
              Conserva insieme voci riconosciute, mood, prompt di comportamento,
              voce di Gemini e impostazioni di ascolto.
            </p>
          </div>

          <form onSubmit={handleCreatePreset} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="preset-name-input"
                className="block text-sm font-medium text-[#111318]"
              >
                Nome del preset
              </label>
              <input
                id="preset-name-input"
                type="text"
                value={presetName}
                onChange={(e) => {
                  setPresetName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Es. Riunione Design, Serata Amici, Studio"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="preset-desc-input"
                className="block text-sm font-medium text-[#111318]"
              >
                Descrizione breve (opzionale)
              </label>
              <input
                id="preset-desc-input"
                type="text"
                value={presetDesc}
                onChange={(e) => setPresetDesc(e.target.value)}
                placeholder="Es. Stanza con 3 parlanti e tono creativo"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
              />
            </div>

            {/* Voices included in this session preset */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#111318]">
                  Voci da includere ({selectedVoiceIds.length}/{profiles.length})
                </span>
                {profiles.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedVoiceIds(profiles.map((p) => p.id))
                      }
                      className="text-[#2563EB] hover:underline"
                    >
                      Tutte
                    </button>
                    <span className="text-[#D0D5DD]" aria-hidden="true">
                      /
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedVoiceIds([])}
                      className="text-[#667085] hover:text-[#111318]"
                    >
                      Nessuna
                    </button>
                  </div>
                )}
              </div>

              {profiles.length === 0 ? (
                <p className="text-xs text-[#667085] bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl px-3.5 py-3 leading-relaxed">
                  Nessuna voce categorizzata al momento. Puoi comunque salvare
                  il preset con mood e prompt, e aggiornarlo dopo aver rilevato
                  Parlante 1, Parlante 2, ecc.
                </p>
              ) : (
                <div className="bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl divide-y divide-[#E4E7EC] max-h-48 overflow-y-auto">
                  {profiles.map((profile) => {
                    const checked = selectedVoiceIds.includes(profile.id);
                    return (
                      <label
                        key={profile.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-white/70 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleVoiceSelection(profile.id)}
                            className="w-4 h-4 accent-[#2563EB] shrink-0"
                          />
                          <span className="text-sm font-medium text-[#111318] truncate">
                            {profile.name}
                          </span>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-[#667085] shrink-0">
                          {Math.round(profile.features.pitchHz)} Hz
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="text-xs text-[#525866] font-mono tabular-nums">
              Mood: {activeMood.label} · Voce: {settings.voiceName} ·{' '}
              {selectedVoiceIds.length}{' '}
              {selectedVoiceIds.length === 1 ? 'voce' : 'voci'}
            </div>

            {formError && (
              <p
                role="alert"
                className="text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2"
              >
                {formError}
              </p>
            )}

            {statusMessage && (
              <p
                role="status"
                className="text-xs font-medium text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-3 py-2 flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{statusMessage}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="w-4 h-4" />
                <span>Salva nuovo preset</span>
              </button>

              {activePreset && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdatePreset(activePreset.id, selectedVoiceIds);
                    showNotice(
                      `Preset "${activePreset.name}" aggiornato con la sessione corrente.`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Aggiorna attivo</span>
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Saved Presets List */}
        <section
          aria-label="Preset di sessione salvati"
          className="bg-white border border-[#E4E7EC] rounded-2xl"
        >
          <div className="px-6 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Preset salvati ({presets.length})
              </h2>
              <p className="text-xs text-[#667085] mt-0.5">
                {activePreset
                  ? `Sessione attiva: ${activePreset.name}${hasUnsavedChanges ? ' · modifiche non salvate' : ''}`
                  : 'Seleziona un preset per caricare voci e comportamento'}
              </p>
            </div>
          </div>

          {presets.length === 0 ? (
            <div className="px-6 py-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#111318]">
                Nessun preset salvato ancora
              </p>
              <p className="text-xs text-[#667085] max-w-xs mx-auto leading-relaxed">
                Configura mood, prompt e voci della stanza, poi salva qui la tua
                prima sessione riutilizzabile.
              </p>
            </div>
          ) : (
            <ul
              data-testid="saved-presets-list"
              className="divide-y divide-[#E4E7EC]"
            >
              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                const presetMood = getMoodOption(preset.settings.mood);
                const voiceNames = preset.profiles.map((p) => p.name);
                const updatedDate = new Date(
                  preset.updatedAt
                ).toLocaleDateString('it-IT', {
                  day: '2-digit',
                  month: 'short',
                });

                return (
                  <li key={preset.id} className="px-6 py-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-[#111318] truncate">
                            {preset.name}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Attivo</span>
                            </span>
                          )}
                        </div>
                        {preset.description && (
                          <p className="text-xs text-[#525866] mt-0.5">
                            {preset.description}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onDeletePreset(preset.id);
                          showNotice(`Preset "${preset.name}" eliminato.`);
                        }}
                        aria-label={`Elimina preset ${preset.name}`}
                        className="p-1.5 text-[#667085] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="text-xs text-[#525866] font-mono tabular-nums">
                      {presetMood.label} · {preset.settings.voiceName} ·{' '}
                      {preset.profiles.length}{' '}
                      {preset.profiles.length === 1 ? 'voce' : 'voci'} ·{' '}
                      {updatedDate}
                    </div>

                    <div className="text-xs text-[#667085] space-y-1">
                      <p className="truncate">
                        <span className="font-medium text-[#334155]">
                          Voci:{' '}
                        </span>
                        {voiceNames.length > 0
                          ? voiceNames.join(', ')
                          : 'Nessuna voce salvata'}
                      </p>
                      {preset.settings.behaviorPrompt.trim() && (
                        <p className="line-clamp-2">
                          <span className="font-medium text-[#334155]">
                            Prompt:{' '}
                          </span>
                          {preset.settings.behaviorPrompt.trim()}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadPreset(preset.id);
                          showNotice(
                            `Preset "${preset.name}" caricato (${preset.profiles.length} ${preset.profiles.length === 1 ? 'voce' : 'voci'}).`
                          );
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]'
                            : 'bg-[#111318] text-white hover:bg-[#1E293B]'
                        }`}
                      >
                        <Play className="w-3 h-3" />
                        <span>{isActive ? 'Ricarica' : 'Carica'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePreset(preset.id);
                          showNotice(
                            `Preset "${preset.name}" aggiornato con le voci e impostazioni attuali.`
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-[#F1F3F6] hover:bg-[#E4E7EC] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Aggiorna</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onDuplicatePreset(preset.id);
                          showNotice(`Preset "${preset.name}" duplicato.`);
                        }}
                        aria-label={`Duplica preset ${preset.name}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#525866] hover:text-[#111318] hover:bg-[#F1F3F6] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Duplica</span>
                      </button>
                    </div>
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

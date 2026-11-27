import { useEffect, useState } from 'react';
import { Volume2, CheckCircle2, Loader2 } from 'lucide-react';
import type {
  AssistantSettings,
  GeminiVoiceName,
  NoiseFilterLevel,
} from '../types/voice';
import { playWavBase64, unlockPlaybackAudio } from '../lib/audioClient';

interface SettingsViewProps {
  settings: AssistantSettings;
  onUpdateSettings: (next: AssistantSettings) => void;
}

const VOICES: Array<{ id: GeminiVoiceName; description: string }> = [
  { id: 'Zephyr', description: 'Chiara, bilanciata e naturale' },
  { id: 'Kore', description: 'Calda, espressiva e professionale' },
  { id: 'Puck', description: 'Brillante, energica e colloquiale' },
  { id: 'Charon', description: 'Profonda, calma e autorevole' },
  { id: 'Fenrir', description: 'Decisa, nitida e ritmata' },
];

export function SettingsView({
  settings,
  onUpdateSettings,
}: SettingsViewProps) {
  const [wakeWord, setWakeWord] = useState(settings.wakeWord);
  const [aliasesText, setAliasesText] = useState(
    settings.wakeAliases.join(', ')
  );
  const [savedNotice, setSavedNotice] = useState(false);
  const [wakeError, setWakeError] = useState<string | null>(null);
  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const [voiceTestError, setVoiceTestError] = useState<string | null>(null);

  useEffect(() => {
    setWakeWord(settings.wakeWord);
    setAliasesText(settings.wakeAliases.join(', '));
  }, [settings.wakeWord, settings.wakeAliases]);

  const handleSaveWake = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanWake = wakeWord.trim();
    if (cleanWake.length < 2) {
      setWakeError('La parola di chiamata deve avere almeno 2 caratteri.');
      return;
    }
    setWakeError(null);
    const aliases = aliasesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateSettings({
      ...settings,
      wakeWord: cleanWake,
      wakeAliases: aliases,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handlePreviewVoice = async () => {
    unlockPlaybackAudio();
    setVoiceTestError(null);
    setIsTestingVoice(true);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `Ciao, sono ${settings.wakeWord}. Ti ascolto e riconosco la tua voce quando mi chiami.`,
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
      setVoiceTestError(
        err instanceof Error ? err.message : 'Errore anteprima vocale.'
      );
    } finally {
      setIsTestingVoice(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#111318]">
          Impostazioni ascolto e chiamata
        </h1>
        <p className="mt-1 text-sm text-[#525866]">
          Configura il nome con cui interpellare Gemini, la sensibilità del
          riconoscimento vocale e la voce di risposta.
        </p>
      </div>

      {/* Wake Word & Aliases */}
      <form
        onSubmit={handleSaveWake}
        className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-4"
      >
        <h2 className="text-base font-semibold text-[#111318]">
          Parola di attivazione e alias
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="wake-word-input"
              className="block text-sm font-medium text-[#111318]"
            >
              Nome principale dell’AI
            </label>
            <input
              id="wake-word-input"
              type="text"
              value={wakeWord}
              onChange={(e) => {
                setWakeWord(e.target.value);
                if (wakeError) setWakeError(null);
              }}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="wake-aliases-input"
              className="block text-sm font-medium text-[#111318]"
            >
              Alias alternativi (separati da virgola)
            </label>
            <input
              id="wake-aliases-input"
              type="text"
              value={aliasesText}
              onChange={(e) => setAliasesText(e.target.value)}
              placeholder="Voxa, Assistente"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>
        </div>

        {wakeError && (
          <p role="alert" className="text-xs text-[#DC2626]">
            {wakeError}
          </p>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            className="px-4 py-2 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
          >
            Salva parola chiave
          </button>
          {savedNotice && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]"
            >
              <CheckCircle2 className="w-4 h-4" />
              Impostazioni salvate
            </span>
          )}
        </div>
      </form>

      {/* Attention & Acoustic Recognition */}
      <section className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-6">
        <h2 className="text-base font-semibold text-[#111318]">
          Regole di attenzione e biometria vocale
        </h2>

        <div className="flex items-start justify-between gap-6">
          <div>
            <label
              htmlFor="toggle-selective"
              className="text-sm font-medium text-[#111318] block"
            >
              Rispondi solo se interpellato
            </label>
            <p className="text-xs text-[#667085] mt-0.5">
              Quando attivo, Gemini ignora le conversazioni tra persone nella
              stanza e interviene solo quando viene chiamato per nome o durante
              una conversazione attiva.
            </p>
          </div>
          <input
            id="toggle-selective"
            type="checkbox"
            checked={settings.selectiveAttention}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                selectiveAttention: e.target.checked,
              })
            }
            className="w-5 h-5 accent-[#2563EB] mt-0.5 shrink-0 cursor-pointer"
          />
        </div>

        <div className="flex items-start justify-between gap-6 pt-4 border-t border-[#F1F3F6]">
          <div>
            <label
              htmlFor="toggle-autospeak"
              className="text-sm font-medium text-[#111318] block"
            >
              Riproduci automaticamente la voce di Gemini
            </label>
            <p className="text-xs text-[#667085] mt-0.5">
              Sintetizza e pronuncia subito ogni risposta di Gemini tramite
              audio neurale.
            </p>
          </div>
          <input
            id="toggle-autospeak"
            type="checkbox"
            checked={settings.autoSpeakReplies}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                autoSpeakReplies: e.target.checked,
              })
            }
            className="w-5 h-5 accent-[#2563EB] mt-0.5 shrink-0 cursor-pointer"
          />
        </div>

        <div className="flex items-start justify-between gap-6 pt-4 border-t border-[#F1F3F6]">
          <div>
            <label
              htmlFor="toggle-autocategorize"
              className="text-sm font-medium text-[#111318] block"
            >
              Categorizzazione automatica voci (Parlante 1, 2, 3...)
            </label>
            <p className="text-xs text-[#667085] mt-0.5">
              Analizza in autonomia le voci durante la conversazione e le
              assegna automaticamente a Parlante 1, Parlante 2, ecc. senza nomi
              preimpostati.
            </p>
          </div>
          <input
            id="toggle-autocategorize"
            type="checkbox"
            checked={settings.autoCategorizeVoices}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                autoCategorizeVoices: e.target.checked,
              })
            }
            className="w-5 h-5 accent-[#2563EB] mt-0.5 shrink-0 cursor-pointer"
          />
        </div>

        <div className="space-y-2 pt-4 border-t border-[#F1F3F6]">
          <div className="flex items-center justify-between text-sm">
            <label
              htmlFor="threshold-slider"
              className="font-medium text-[#111318]"
            >
              Soglia riconoscimento vocale
            </label>
            <span className="font-mono tabular-nums text-xs text-[#111318]">
              {Math.round(settings.recognitionThreshold * 100)}%
            </span>
          </div>
          <input
            id="threshold-slider"
            type="range"
            min={55}
            max={90}
            step={1}
            value={Math.round(settings.recognitionThreshold * 100)}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                recognitionThreshold: Number(e.target.value) / 100,
              })
            }
            className="w-full accent-[#2563EB]"
          />
          <p className="text-xs text-[#667085]">
            Valori più alti riducono falsi riconoscimenti in stanze rumorose.
          </p>
        </div>

        <div className="space-y-2 pt-4 border-t border-[#F1F3F6]">
          <div className="flex items-center justify-between text-sm">
            <label
              htmlFor="followup-slider"
              className="font-medium text-[#111318]"
            >
              Finestra di proseguimento conversazione
            </label>
            <span className="font-mono tabular-nums text-xs text-[#111318]">
              {settings.followUpWindowSec} s
            </span>
          </div>
          <input
            id="followup-slider"
            type="range"
            min={0}
            max={30}
            step={2}
            value={settings.followUpWindowSec}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                followUpWindowSec: Number(e.target.value),
              })
            }
            className="w-full accent-[#2563EB]"
          />
          <p className="text-xs text-[#667085]">
            Entro questa finestra dopo una risposta, lo stesso parlante può
            continuare senza ripetere “{settings.wakeWord}”.
          </p>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-[#F1F3F6]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <span
                id="noise-filter-label"
                className="text-sm font-medium text-[#111318] block"
              >
                Filtro rumori e suoni di sottofondo
              </span>
              <p className="text-xs text-[#667085] mt-0.5">
                Riconosce e scarta colpi di tosse, versi, sospiri, clic, ronzii
                e fruscii prima che vengano interpretati come parole.
              </p>
            </div>
            <div
              role="group"
              aria-labelledby="noise-filter-label"
              className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg shrink-0 self-start"
            >
              {(
                [
                  ['low', 'Basso'],
                  ['balanced', 'Bilanciato'],
                  ['high', 'Alto'],
                ] as Array<[NoiseFilterLevel, string]>
              ).map(([level, label]) => (
                <button
                  key={level}
                  type="button"
                  aria-pressed={settings.noiseFilterLevel === level}
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      noiseFilterLevel: level,
                    })
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    settings.noiseFilterLevel === level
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

      {/* Gemini Voice Selector */}
      <section className="bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-[#111318]">
            Voce di Gemini
          </h2>
          <button
            type="button"
            disabled={isTestingVoice}
            onClick={() => void handlePreviewVoice()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isTestingVoice ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
            <span>Ascolta anteprima</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {VOICES.map((voice) => {
            const active = settings.voiceName === voice.id;
            return (
              <button
                key={voice.id}
                type="button"
                onClick={() =>
                  onUpdateSettings({ ...settings, voiceName: voice.id })
                }
                className={`text-left px-4 py-3 rounded-xl border transition-colors ${
                  active
                    ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                    : 'border-[#E4E7EC] bg-white hover:bg-[#F8FAFC]'
                }`}
              >
                <div className="text-sm font-semibold text-[#111318]">
                  {voice.id}
                </div>
                <div className="text-xs text-[#525866] mt-0.5">
                  {voice.description}
                </div>
              </button>
            );
          })}
        </div>

        {voiceTestError && (
          <p role="alert" className="text-xs text-[#DC2626]">
            {voiceTestError}
          </p>
        )}
      </section>
    </div>
  );
}

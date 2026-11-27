import { useState } from 'react';
import {
  Mic,
  Trash2,
  CheckCircle2,
  AudioWaveform,
  ShieldCheck,
  Pencil,
  Check,
  RotateCcw,
} from 'lucide-react';
import type {
  PendingVoiceCluster,
  SpeakerMatchResult,
  VoiceProfile,
} from '../types/voice';
import { validateSpeakerProfileInput } from '../lib/addressee';
import {
  encodePcm16ToWavBase64,
  extractVoiceprint,
  matchSpeaker,
  synthesizeTestVoiceSignal,
} from '../lib/voiceprint';
import { captureMicVoiceSample } from '../lib/audioClient';

interface VoiceProfilesViewProps {
  profiles: VoiceProfile[];
  pendingClusters: PendingVoiceCluster[];
  threshold: number;
  wakeWord: string;
  autoCategorize: boolean;
  onAddProfile: (profile: VoiceProfile) => void;
  onDeleteProfile: (id: string) => void;
  onRenameProfile: (id: string, newName: string) => void;
  onResetVoices: () => void;
}

const CALIBRATION_PHRASES = [
  'Ciao Gemini, questa è la mia voce. Quando ti chiamo per nome, riconosci che sto parlando io.',
  'Ehi Gemini, imposta il mio profilo vocale e ricordati come preferisco ricevere le risposte.',
  'Buongiorno Gemini, sto calibrando il mio timbro vocale per le conversazioni nella stanza.',
];

export function VoiceProfilesView({
  profiles,
  pendingClusters,
  threshold,
  wakeWord,
  autoCategorize,
  onAddProfile,
  onDeleteProfile,
  onRenameProfile,
  onResetVoices,
}: VoiceProfilesViewProps) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [preference, setPreference] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const [recordRms, setRecordRms] = useState(0);
  const [phraseIndex, setPhraseIndex] = useState(0);

  // Studio calibration pitch option when microphone is unavailable
  const [studioPitch, setStudioPitch] = useState<number>(158);

  // Live verification state
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<SpeakerMatchResult | null>(
    null
  );
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const handleEnrollWithMic = async () => {
    setSuccessMsg(null);
    const validation = validateSpeakerProfileInput(
      name,
      role,
      profiles.map((p) => p.name)
    );
    if (!validation.valid) {
      setFormError(validation.error ?? 'Dati non validi.');
      return;
    }

    setFormError(null);
    setIsRecording(true);
    setRecordProgress(0);

    try {
      const { samples, sampleRate } = await captureMicVoiceSample(
        4000,
        (progress, rms) => {
          setRecordProgress(progress);
          setRecordRms(rms);
        }
      );

      const features = extractVoiceprint(samples, sampleRate);
      if (features.voicedDurationMs < 250) {
        setFormError(
          'Audio troppo silenzioso. Avvicinati al microfono e leggi ad alta voce la frase di calibrazione.'
        );
        return;
      }

      const wavBase64 = encodePcm16ToWavBase64(
        samples.subarray(0, Math.min(samples.length, sampleRate * 3)),
        sampleRate
      );

      const newProfile: VoiceProfile = {
        id: `voice-${Date.now()}`,
        name: name.trim(),
        role: role.trim() || 'Membro stanza',
        preference: preference.trim() || 'Risposte naturali in italiano',
        createdAt: new Date().toISOString(),
        features,
        sampleWavBase64: wavBase64,
        isDemo: false,
      };

      onAddProfile(newProfile);
      setSuccessMsg(
        `Profilo vocale di ${newProfile.name} registrato (${Math.round(features.pitchHz)} Hz).`
      );
      setName('');
      setRole('');
      setPreference('');
      setPhraseIndex((idx) => (idx + 1) % CALIBRATION_PHRASES.length);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Impossibile accedere al microfono.'
      );
    } finally {
      setIsRecording(false);
      setRecordProgress(0);
      setRecordRms(0);
    }
  };

  const handleEnrollWithStudioTone = (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg(null);
    const validation = validateSpeakerProfileInput(
      name,
      role,
      profiles.map((p) => p.name)
    );
    if (!validation.valid) {
      setFormError(validation.error ?? 'Dati non validi.');
      return;
    }

    setFormError(null);
    const signal = synthesizeTestVoiceSignal(studioPitch, 1.2, 16000);
    const features = extractVoiceprint(signal, 16000);

    const newProfile: VoiceProfile = {
      id: `voice-${Date.now()}`,
      name: name.trim(),
      role: role.trim() || 'Membro stanza',
      preference: preference.trim() || 'Risposte naturali in italiano',
      createdAt: new Date().toISOString(),
      features,
      isDemo: false,
    };

    onAddProfile(newProfile);
    setSuccessMsg(
      `Profilo vocale di ${newProfile.name} salvato con impronta acustica a ${Math.round(features.pitchHz)} Hz.`
    );
    setName('');
    setRole('');
    setPreference('');
  };

  const handleVerifyVoice = async () => {
    setVerifyError(null);
    setVerifyResult(null);
    setIsVerifying(true);
    try {
      const { samples, sampleRate } = await captureMicVoiceSample(
        3000,
        (progress, rms) => {
          setRecordProgress(progress);
          setRecordRms(rms);
        }
      );
      const features = extractVoiceprint(samples, sampleRate);
      if (features.voicedDurationMs < 200) {
        setVerifyError('Nessuna voce chiara rilevata. Parla per 3 secondi.');
        return;
      }
      const match = matchSpeaker(features, profiles, threshold);
      setVerifyResult(match);
    } catch (err) {
      setVerifyError(
        err instanceof Error
          ? err.message
          : 'Errore durante la verifica dal microfono.'
      );
    } finally {
      setIsVerifying(false);
      setRecordProgress(0);
      setRecordRms(0);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left: Voice Enrollment Form */}
      <section
        aria-label="Registra una nuova voce"
        className="lg:col-span-6 bg-white border border-[#E4E7EC] rounded-2xl p-6 space-y-6"
      >
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111318]">
            Voci rilevate e registrazione manuale
          </h1>
          <p className="mt-1 text-sm text-[#525866]">
            {autoCategorize
              ? `Voxa parte da zero: durante l’ascolto analizza automaticamente le voci nella stanza e le assegna come Parlante 1, Parlante 2, ecc. Qui puoi anche registrare o rinominare un profilo.`
              : `Registra l’impronta acustica di una voce affinché ${wakeWord} possa riconoscerla durante la conversazione.`}
          </p>
        </div>

        <form onSubmit={handleEnrollWithStudioTone} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="speaker-name"
              className="block text-sm font-medium text-[#111318]"
            >
              Etichetta o nome parlante
            </label>
            <input
              id="speaker-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="Es. Parlante 1 oppure un nome personalizzato"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="speaker-role"
                className="block text-sm font-medium text-[#111318]"
              >
                Ruolo o relazione
              </label>
              <input
                id="speaker-role"
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Es. Proprietario, Collega"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="speaker-pitch-preset"
                className="block text-sm font-medium text-[#111318]"
              >
                Timbro di calibrazione rapida
              </label>
              <select
                id="speaker-pitch-preset"
                value={studioPitch}
                onChange={(e) => setStudioPitch(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
              >
                <option value={105}>Voce profonda (~105 Hz)</option>
                <option value={158}>Voce media (~158 Hz)</option>
                <option value={235}>Voce alta (~235 Hz)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="speaker-preference"
              className="block text-sm font-medium text-[#111318]"
            >
              Preferenza di risposta di Gemini (opzionale)
            </label>
            <input
              id="speaker-preference"
              type="text"
              value={preference}
              onChange={(e) => setPreference(e.target.value)}
              placeholder="Es. Risposte brevi e dirette, tono formale"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#111318] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>

          {/* Calibration phrase box */}
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-4 space-y-2">
            <div className="text-xs font-medium text-[#525866]">
              Frase di calibrazione vocale (leggi ad alta voce per 4 secondi)
            </div>
            <p className="text-sm font-medium text-[#111318] leading-relaxed">
              “{CALIBRATION_PHRASES[phraseIndex].replace('Gemini', wakeWord)}”
            </p>
            {isRecording && (
              <div className="pt-2 space-y-1.5">
                <div className="h-2 w-full bg-[#E4E7EC] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2563EB] transition-all duration-100"
                    style={{ width: `${Math.round(recordProgress * 100)}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs font-mono tabular-nums text-[#525866]">
                  <span>Acquisizione voce in corso...</span>
                  <span>
                    Livello {Math.min(100, Math.round(recordRms * 450))}%
                  </span>
                </div>
              </div>
            )}
          </div>

          {formError && (
            <p
              role="alert"
              className="text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2"
            >
              {formError}
            </p>
          )}

          {successMsg && (
            <p
              role="status"
              className="text-xs font-medium text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-3 py-2 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={isRecording}
              onClick={() => void handleEnrollWithMic()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="w-4 h-4" />
              <span>
                {isRecording
                  ? 'Registrazione 4s...'
                  : 'Registra con microfono (4s)'}
              </span>
            </button>

            <button
              type="submit"
              disabled={isRecording}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <AudioWaveform className="w-4 h-4" />
              <span>Salva con calibrazione rapida</span>
            </button>
          </div>
        </form>
      </section>

      {/* Right: Enrolled Profiles List + Live Voice Check */}
      <div className="lg:col-span-6 space-y-6">
        <section
          aria-label="Elenco profili vocali salvati"
          className="bg-white border border-[#E4E7EC] rounded-2xl"
        >
          <div className="px-6 py-4 border-b border-[#E4E7EC] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111318]">
                Voci categorizzate ({profiles.length})
              </h2>
              <p className="text-xs text-[#667085] mt-0.5 font-mono tabular-nums">
                {pendingClusters.length > 0
                  ? `${pendingClusters.length} in analisi · `
                  : ''}
                Soglia riconoscimento {Math.round(threshold * 100)}%
              </p>
            </div>
            <div className="flex items-center gap-2">
              {(profiles.length > 0 || pendingClusters.length > 0) && (
                <button
                  type="button"
                  onClick={onResetVoices}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#525866] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Ricomincia da zero</span>
                </button>
              )}
              <button
                type="button"
                disabled={isVerifying || profiles.length === 0}
                onClick={() => void handleVerifyVoice()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111318] bg-[#F1F3F6] hover:bg-[#E4E7EC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{isVerifying ? 'Ascolto 3s...' : 'Verifica voce'}</span>
              </button>
            </div>
          </div>

          {pendingClusters.length > 0 && (
            <div className="px-6 py-4 bg-[#F8FAFC] border-b border-[#E4E7EC] space-y-2.5">
              <div className="text-xs font-semibold text-[#111318]">
                Voci attualmente in analisi (prima della categorizzazione)
              </div>
              {pendingClusters.map((cluster) => (
                <div
                  key={cluster.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="font-medium text-[#334155]">
                    {cluster.tempLabel} · ~{Math.round(cluster.features.pitchHz)} Hz
                  </span>
                  <span className="font-mono tabular-nums text-[#2563EB]">
                    Campione {cluster.sampleCount}/{cluster.requiredSamples}
                  </span>
                </div>
              ))}
            </div>
          )}

          {verifyError && (
            <div className="px-6 py-3 bg-[#FEF2F2] border-b border-[#FECACA] text-xs text-[#991B1B]">
              {verifyError}
            </div>
          )}

          {verifyResult && (
            <div className="px-6 py-3.5 bg-[#F8FAFC] border-b border-[#E4E7EC] space-y-1.5">
              <div className="text-xs font-semibold text-[#111318]">
                Risultato verifica vocale:{' '}
                <span
                  className={
                    verifyResult.isRecognized
                      ? 'text-[#15803D]'
                      : 'text-[#B45309]'
                  }
                >
                  {verifyResult.speakerName} (
                  {Math.round(verifyResult.confidence * 100)}%)
                </span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#525866]">
                {verifyResult.candidates.map((c) => (
                  <span key={c.profileId}>
                    {c.name}: {Math.round(c.score * 100)}%
                  </span>
                ))}
              </div>
            </div>
          )}

          {profiles.length === 0 ? (
            <div className="px-6 py-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#111318]">
                Nessuna voce categorizzata ancora
              </p>
              <p className="text-xs text-[#667085] max-w-sm mx-auto">
                Avvia l’ascolto nella Console Vocale: Voxa analizzerà
                automaticamente ogni voce durante la conversazione e creerà
                Parlante 1, Parlante 2, Parlante 3 senza nomi casuali.
              </p>
            </div>
          ) : (
            <ul
              data-testid="enrolled-profiles-list"
              className="divide-y divide-[#E4E7EC]"
            >
              {profiles.map((profile) => {
                const isEditing = editingId === profile.id;
                return (
                  <li
                    key={profile.id}
                    className="px-6 py-4 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1 flex-1">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (editingName.trim().length >= 2) {
                              onRenameProfile(profile.id, editingName.trim());
                              setEditingId(null);
                            }
                          }}
                          className="flex items-center gap-2"
                        >
                          <label
                            htmlFor={`rename-${profile.id}`}
                            className="sr-only"
                          >
                            Nuovo nome per {profile.name}
                          </label>
                          <input
                            id={`rename-${profile.id}`}
                            type="text"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            autoFocus
                            className="px-2.5 py-1 text-sm bg-white border border-[#2563EB] rounded-md text-[#111318] focus:outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Salva nuovo nome"
                            className="p-1.5 text-[#15803D] hover:bg-[#F0FDF4] rounded-md"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#111318]">
                          <span>{profile.name}</span>
                          <span className="text-xs font-normal text-[#667085]">
                            ·{' '}
                            {profile.isAutoLearned
                              ? 'Categorizzato automaticamente'
                              : profile.role}
                          </span>
                        </div>
                      )}
                      <p className="text-xs text-[#525866] truncate">
                        {profile.preference}
                      </p>
                      <div className="text-xs font-mono tabular-nums text-[#667085]">
                        Pitch medio {Math.round(profile.features.pitchHz)} Hz ·
                        Centroide{' '}
                        {Math.round(profile.features.spectralCentroidHz)} Hz
                        {profile.sampleCount
                          ? ` · ${profile.sampleCount} campioni`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(profile.id);
                          setEditingName(profile.name);
                        }}
                        aria-label={`Rinomina ${profile.name}`}
                        className="p-2 text-[#667085] hover:text-[#111318] hover:bg-[#F1F3F6] rounded-lg transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(profile.id)}
                        aria-label={`Elimina profilo vocale ${profile.name}`}
                        className="p-2 text-[#667085] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

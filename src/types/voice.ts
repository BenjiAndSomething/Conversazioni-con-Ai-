export type ListeningMode = 'selective' | 'live_direct';

export type GeminiVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

export interface VoiceprintFeatures {
  /** Fundamental frequency in Hz (typical human voice: 80–320 Hz) */
  pitchHz: number;
  /** Standard deviation of pitch across voiced frames */
  pitchStdHz: number;
  /** Spectral centroid in Hz (timbre brightness) */
  spectralCentroidHz: number;
  /** Zero-crossing rate (0–1) */
  zcr: number;
  /** L2-normalized 16-band log energy spectral envelope */
  spectralBands: number[];
  /** Duration of analyzed voiced audio in milliseconds */
  voicedDurationMs: number;
}

export interface VoiceProfile {
  id: string;
  name: string;
  role: string;
  preference: string;
  createdAt: string;
  features: VoiceprintFeatures;
  /** Optional short base64 WAV clip (16kHz mono) captured during enrollment for multimodal reference */
  sampleWavBase64?: string;
  /** True when Voxa discovered and categorized this voice automatically (Parlante 1, 2, 3...) */
  isAutoLearned?: boolean;
  /** Number of acoustic voice samples merged into this profile centroid */
  sampleCount?: number;
  /** Legacy flag used to clean up previously seeded demo profiles */
  isDemo?: boolean;
}

export interface PendingVoiceCluster {
  id: string;
  /** Temporary label while Voxa observes and analyzes the voice before categorizing */
  tempLabel: string;
  features: VoiceprintFeatures;
  sampleCount: number;
  requiredSamples: number;
  totalVoicedMs: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface SpeakerCandidateScore {
  profileId: string;
  name: string;
  score: number;
}

export interface SpeakerMatchResult {
  matchedProfile: VoiceProfile | null;
  speakerName: string;
  confidence: number; // 0..1
  isRecognized: boolean;
  candidates: SpeakerCandidateScore[];
}

export type NoiseFilterLevel = 'low' | 'balanced' | 'high';

export type AddresseeCategory =
  | 'direct_call'
  | 'active_followup'
  | 'always_on'
  | 'other_person'
  | 'third_person_mention'
  | 'ambient_chatter'
  | 'background_sound';

export interface AddresseeVerdict {
  isAddressedToAI: boolean;
  targetName: string;
  category: AddresseeCategory;
  reason: string;
  matchedWakeWord?: string;
  confidence: number; // 0..1
}

export interface TurnEvent {
  id: string;
  timestamp: string;
  source: 'microphone' | 'live_stream' | 'simulator' | 'text_input';
  speakerId: string | null;
  speakerName: string;
  speakerConfidence: number;
  pitchHz?: number;
  transcript: string;
  /** Identified background sound / non-verbal noise label when not clear speech */
  detectedSound?: string;
  verdict: AddresseeVerdict;
  assistantReply?: string;
  replyAudioBase64?: string;
  replyAudioMimeType?: string;
  error?: string;
}

export type AssistantMood =
  | 'neutro'
  | 'professionale'
  | 'amichevole'
  | 'ironico'
  | 'conciso'
  | 'creativo'
  | 'calmo';

export type ResponseLength = 'breve' | 'bilanciata' | 'dettagliata';

export type FormalityLevel = 'tu' | 'lei' | 'adattivo';

export interface AssistantSettings {
  wakeWord: string;
  wakeAliases: string[];
  voiceName: GeminiVoiceName;
  recognitionThreshold: number; // 0.55..0.90
  followUpWindowSec: number; // 0..30
  selectiveAttention: boolean;
  autoSpeakReplies: boolean;
  listeningMode: ListeningMode;
  noiseFilterLevel: NoiseFilterLevel;
  /** Automatically analyze unknown voices and categorize them as Parlante 1, 2, 3... */
  autoCategorizeVoices: boolean;
  /** Conversational mood / emotional tone */
  mood: AssistantMood;
  /** Preferred spoken reply length */
  responseLength: ResponseLength;
  /** Formality register (tu / lei / adaptive) */
  formality: FormalityLevel;
  /** Custom user-authored system prompt describing how Gemini should behave */
  behaviorPrompt: string;
  /** Extra session context, rules, or constraints */
  extraNotes: string;
}

export interface SessionPreset {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  settings: AssistantSettings;
  profiles: VoiceProfile[];
}

export interface AnalyzeTurnRequest {
  transcript?: string;
  audioWavBase64?: string;
  acousticSpeakerName: string;
  acousticSpeakerId: string | null;
  acousticConfidence: number;
  pitchHz?: number;
  profiles: Array<{
    id: string;
    name: string;
    role: string;
    preference: string;
    pitchHz: number;
  }>;
  recentTurns: Array<{
    speakerName: string;
    transcript: string;
    assistantReply?: string;
    isAddressedToAI: boolean;
    secondsAgo: number;
  }>;
  settings: AssistantSettings;
  secondsSinceLastAiReply: number | null;
  lastAddressedSpeakerName: string | null;
}

export interface AnalyzeTurnResponse {
  audioType: 'speech' | 'background_noise' | 'non_verbal' | 'silence';
  detectedSound: string | null;
  transcript: string;
  speakerName: string;
  speakerConfidence: number;
  isAddressedToAI: boolean;
  targetName: string;
  category: AddresseeCategory;
  reason: string;
  assistantReply: string | null;
  replyAudioBase64: string | null;
  replyAudioMimeType: string | null;
}

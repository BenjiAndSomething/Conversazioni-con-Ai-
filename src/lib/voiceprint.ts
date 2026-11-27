import type {
  SpeakerCandidateScore,
  SpeakerMatchResult,
  VoiceProfile,
  VoiceprintFeatures,
} from '../types/voice';

const NUM_BANDS = 16;
const BAND_EDGES_HZ = [
  80, 140, 220, 320, 450, 620, 840, 1120, 1480, 1940, 2500, 3200, 4050, 5050,
  6200, 7400, 8000,
];

/**
 * Estimates fundamental frequency (F0 pitch) in Hz using normalized autocorrelation
 * constrained to the human speech range (75 Hz – 350 Hz).
 */
export function estimatePitchHz(
  frame: Float32Array,
  sampleRate: number
): number {
  const n = frame.length;
  if (n < 64) return 0;

  // Remove DC offset and compute energy
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;

  let energy = 0;
  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = frame[i] - mean;
    centered[i] = v;
    energy += v * v;
  }

  const rms = Math.sqrt(energy / n);
  if (rms < 0.008) return 0;

  const minLag = Math.max(2, Math.floor(sampleRate / 350));
  const maxLag = Math.min(n - 2, Math.floor(sampleRate / 75));

  let bestLag = 0;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let normA = 0;
    let normB = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = centered[i];
      const b = centered[i + lag];
      cross += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB);
    const corr = denom > 1e-9 ? cross / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag === 0 || bestCorr < 0.35) return 0;
  return Math.round((sampleRate / bestLag) * 10) / 10;
}

/**
 * Computes a lightweight 16-band spectral magnitude profile via Goertzel / DFT
 * across logarithmic voice frequency centers, plus spectral centroid.
 */
function computeFrameSpectrum(
  frame: Float32Array,
  sampleRate: number
): { bands: number[]; centroidHz: number } {
  const n = frame.length;
  const bands = new Array<number>(NUM_BANDS).fill(0);
  let weightedSum = 0;
  let magSum = 0;

  // Use a Hann window to suppress spectral leakage
  const windowed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    windowed[i] = frame[i] * w;
  }

  for (let b = 0; b < NUM_BANDS; b++) {
    const fLow = BAND_EDGES_HZ[b];
    const fHigh = BAND_EDGES_HZ[b + 1];
    const fCenter = Math.min((fLow + fHigh) * 0.5, sampleRate * 0.48);

    // Goertzel algorithm for target center frequency
    const k = Math.round((n * fCenter) / sampleRate);
    const omega = (2 * Math.PI * k) / n;
    const coeff = 2 * Math.cos(omega);
    let q0 = 0;
    let q1 = 0;
    let q2 = 0;
    for (let i = 0; i < n; i++) {
      q0 = coeff * q1 - q2 + windowed[i];
      q2 = q1;
      q1 = q0;
    }
    const power = Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff);
    const mag = Math.sqrt(power) / n;
    bands[b] = Math.log1p(mag * 1000);
    weightedSum += fCenter * mag;
    magSum += mag;
  }

  const centroidHz = magSum > 1e-9 ? weightedSum / magSum : 0;
  return { bands, centroidHz };
}

/**
 * Normalizes a vector to unit L2 length for volume-invariant speaker comparison.
 */
export function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-9) return vec.map(() => 0);
  return vec.map((v) => Math.round((v / norm) * 10000) / 10000);
}

/**
 * Extracts a compact, volume-invariant acoustic voiceprint from mono PCM audio.
 */
export function extractVoiceprint(
  samples: Float32Array,
  sampleRate: number
): VoiceprintFeatures {
  const frameSize = Math.min(1024, Math.max(256, Math.round(sampleRate * 0.04)));
  const hopSize = Math.floor(frameSize / 2);

  const pitches: number[] = [];
  const bandAccum = new Array<number>(NUM_BANDS).fill(0);
  let centroidAccum = 0;
  let zcrAccum = 0;
  let voicedFrames = 0;

  for (let offset = 0; offset + frameSize <= samples.length; offset += hopSize) {
    const frame = samples.subarray(offset, offset + frameSize);

    let energy = 0;
    let crossings = 0;
    for (let i = 0; i < frame.length; i++) {
      energy += frame[i] * frame[i];
      if (i > 0 && ((frame[i - 1] >= 0 && frame[i] < 0) || (frame[i - 1] < 0 && frame[i] >= 0))) {
        crossings++;
      }
    }
    const rms = Math.sqrt(energy / frame.length);
    if (rms < 0.01) continue;

    voicedFrames++;
    zcrAccum += crossings / frame.length;

    const pitch = estimatePitchHz(frame, sampleRate);
    if (pitch > 0) pitches.push(pitch);

    const { bands, centroidHz } = computeFrameSpectrum(frame, sampleRate);
    for (let b = 0; b < NUM_BANDS; b++) bandAccum[b] += bands[b];
    centroidAccum += centroidHz;
  }

  if (voicedFrames === 0) {
    return {
      pitchHz: 0,
      pitchStdHz: 0,
      spectralCentroidHz: 0,
      zcr: 0,
      spectralBands: new Array<number>(NUM_BANDS).fill(0),
      voicedDurationMs: 0,
    };
  }

  // Median pitch is robust to occasional octave jumps
  let pitchHz = 0;
  let pitchStdHz = 0;
  if (pitches.length > 0) {
    const sorted = [...pitches].sort((a, b) => a - b);
    pitchHz = sorted[Math.floor(sorted.length / 2)];
    const meanP = pitches.reduce((a, b) => a + b, 0) / pitches.length;
    const variance =
      pitches.reduce((acc, p) => acc + (p - meanP) * (p - meanP), 0) /
      pitches.length;
    pitchStdHz = Math.round(Math.sqrt(variance) * 10) / 10;
  }

  const avgBands = bandAccum.map((v) => v / voicedFrames);
  const spectralBands = l2Normalize(avgBands);
  const spectralCentroidHz = Math.round(centroidAccum / voicedFrames);
  const zcr = Math.round((zcrAccum / voicedFrames) * 10000) / 10000;
  const voicedDurationMs = Math.round((voicedFrames * hopSize * 1000) / sampleRate);

  return {
    pitchHz: Math.round(pitchHz * 10) / 10,
    pitchStdHz,
    spectralCentroidHz,
    zcr,
    spectralBands,
    voicedDurationMs,
  };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-9) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Computes acoustic similarity (0..1) combining spectral envelope cosine similarity,
 * pitch distance in semitones, and spectral centroid closeness.
 */
export function computeVoiceSimilarity(
  sample: VoiceprintFeatures,
  reference: VoiceprintFeatures
): number {
  const bandSim = cosineSimilarity(sample.spectralBands, reference.spectralBands);

  let pitchSim = 0.5;
  if (sample.pitchHz > 0 && reference.pitchHz > 0) {
    // Semitone distance: 12 * |log2(f1/f2)|. 0 semitones = 1.0, 6+ semitones drops strongly
    const semitones = Math.abs(12 * Math.log2(sample.pitchHz / reference.pitchHz));
    pitchSim = Math.exp(-(semitones * semitones) / 18);
  }

  let centroidSim = 0.5;
  if (sample.spectralCentroidHz > 0 && reference.spectralCentroidHz > 0) {
    const ratioDiff =
      Math.abs(sample.spectralCentroidHz - reference.spectralCentroidHz) /
      Math.max(sample.spectralCentroidHz, reference.spectralCentroidHz);
    centroidSim = Math.max(0, 1 - ratioDiff * 1.4);
  }

  const combined = bandSim * 0.52 + pitchSim * 0.36 + centroidSim * 0.12;
  return Math.round(Math.max(0, Math.min(1, combined)) * 1000) / 1000;
}

/**
 * Matches a live voiceprint against all enrolled profiles.
 */
export function matchSpeaker(
  features: VoiceprintFeatures,
  profiles: VoiceProfile[],
  threshold = 0.68
): SpeakerMatchResult {
  if (profiles.length === 0 || features.voicedDurationMs < 80) {
    return {
      matchedProfile: null,
      speakerName: 'Voce sconosciuta',
      confidence: 0,
      isRecognized: false,
      candidates: [],
    };
  }

  const candidates: SpeakerCandidateScore[] = profiles
    .map((profile) => ({
      profileId: profile.id,
      name: profile.name,
      score: computeVoiceSimilarity(features, profile.features),
    }))
    .sort((a, b) => b.score - a.score);

  const top = candidates[0];
  if (top && top.score >= threshold) {
    const matchedProfile =
      profiles.find((p) => p.id === top.profileId) ?? null;
    return {
      matchedProfile,
      speakerName: top.name,
      confidence: top.score,
      isRecognized: true,
      candidates,
    };
  }

  return {
    matchedProfile: null,
    speakerName: 'Voce sconosciuta',
    confidence: top ? top.score : 0,
    isRecognized: false,
    candidates,
  };
}

/**
 * Generates a realistic synthetic harmonic voice signal (fundamental + formants)
 * for deterministic voice calibration fallback & unit tests.
 */
export function synthesizeTestVoiceSignal(
  fundamentalHz: number,
  durationSec = 1.2,
  sampleRate = 16000
): Float32Array {
  const length = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.min(1, i / 400) * Math.min(1, (length - i) / 400);
    // Fundamental + 4 natural vocal harmonics with formant weighting
    const vibrato = 1 + 0.008 * Math.sin(2 * Math.PI * 5 * t);
    const f0 = fundamentalHz * vibrato;
    const s =
      0.5 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(2 * Math.PI * f0 * 2 * t) +
      0.16 * Math.sin(2 * Math.PI * f0 * 3 * t) +
      0.09 * Math.sin(2 * Math.PI * f0 * 4 * t) +
      0.05 * Math.sin(2 * Math.PI * f0 * 5 * t);
    out[i] = s * 0.45 * envelope;
  }
  return out;
}

/**
 * Converts mono Float32Array (-1..1) to raw 16-bit PCM little-endian base64
 * (exact format required by Gemini Live API at 16kHz).
 */
export function float32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }
  return uint8ToBase64(bytes);
}

/**
 * Encodes mono Float32Array into a complete 16-bit PCM WAV file as base64.
 */
export function encodePcm16ToWavBase64(
  samples: Float32Array,
  sampleRate = 16000
): string {
  const dataByteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }

  return uint8ToBase64(new Uint8Array(buffer));
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

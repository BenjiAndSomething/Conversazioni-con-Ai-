import { estimatePitchHz } from './voiceprint';

export type NoiseFilterLevel = 'low' | 'balanced' | 'high';

export type AcousticSegmentClass =
  | 'speech'
  | 'background_noise'
  | 'non_verbal'
  | 'silence';

export interface AcousticClassificationResult {
  classification: AcousticSegmentClass;
  shouldSendToGemini: boolean;
  /** Human-readable Italian label for detected background sound */
  detectedSound: string;
  /** Ratio of frames with periodic vocal pitch (0..1) */
  voicedFrameRatio: number;
  /** Ratio of spectral energy inside human speech band 280–3400 Hz (0..1) */
  speechBandRatio: number;
  /** Total active duration in ms */
  activeDurationMs: number;
  /** Signal-to-noise ratio estimate */
  snrRatio: number;
  reason: string;
}

export interface NoiseGateThresholds {
  minRms: number;
  minSnr: number;
  minActiveMs: number;
  minVoicedRatio: number;
  minSpeechBandRatio: number;
  maxHighFreqZcr: number;
}

export function getNoiseGateThresholds(
  level: NoiseFilterLevel
): NoiseGateThresholds {
  if (level === 'high') {
    return {
      minRms: 0.024,
      minSnr: 2.6,
      minActiveMs: 420,
      minVoicedRatio: 0.34,
      minSpeechBandRatio: 0.48,
      maxHighFreqZcr: 0.28,
    };
  }
  if (level === 'low') {
    return {
      minRms: 0.014,
      minSnr: 1.7,
      minActiveMs: 260,
      minVoicedRatio: 0.18,
      minSpeechBandRatio: 0.32,
      maxHighFreqZcr: 0.4,
    };
  }
  // balanced (default)
  return {
    minRms: 0.018,
    minSnr: 2.1,
    minActiveMs: 340,
    minVoicedRatio: 0.26,
    minSpeechBandRatio: 0.4,
    maxHighFreqZcr: 0.33,
  };
}

/**
 * Computes full-spectrum band energy via a 512-point Hann-windowed radix-2 FFT:
 * - low rumble (< 80 Hz: 50/60 Hz mains hum, thumps, wind, vibration)
 * - vocal band (90 Hz – 3450 Hz: male/female F0 fundamentals + F1/F2/F3 formants)
 * - high hiss (> 3800 Hz: air hiss, fan noise, rustling, sibilant static)
 */
function computeBandEnergyProfile(
  frame: Float32Array,
  sampleRate: number
): { low: number; speech: number; high: number } {
  const N = 512;
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const len = Math.min(N, frame.length);

  for (let i = 0; i < len; i++) {
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
    re[i] = frame[i] * hann;
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
    }
  }

  // Iterative Cooley-Tukey radix-2 FFT
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < N; i += size) {
      for (let k = 0; k < half; k++) {
        const angle = step * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const a = i + k;
        const b = a + half;
        const tr = wr * re[b] - wi * im[b];
        const ti = wr * im[b] + wi * re[b];
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }

  let low = 0;
  let speech = 0;
  let high = 0;
  const binHz = sampleRate / N;

  for (let k = 1; k < N / 2; k++) {
    const freq = k * binHz;
    const mag2 = re[k] * re[k] + im[k] * im[k];
    if (freq < 82) {
      low += mag2;
    } else if (freq <= 3450) {
      speech += mag2;
    } else if (freq >= 3800) {
      high += mag2;
    }
  }

  return { low, speech, high };
}

/**
 * Updates the adaptive room ambient noise floor (exponential moving average on quiet frames).
 */
export function updateAdaptiveNoiseFloor(
  currentFloor: number,
  frameRms: number
): number {
  const clamped = Math.max(0.002, Math.min(0.06, frameRms));
  if (frameRms < currentFloor * 1.45) {
    return currentFloor * 0.92 + clamped * 0.08;
  }
  // Very slow upward drift if room gets persistently louder
  return currentFloor * 0.996 + clamped * 0.004;
}

/**
 * Classifies a captured audio segment locally before sending to Gemini:
 * separates genuine voiced human speech from room noises (clicks, knocks,
 * fan hiss, low rumble, breaths/sighs, or silence) so non-speech never causes
 * hallucinated words or glitches.
 */
export function classifyAudioSegment(
  samples: Float32Array,
  sampleRate: number,
  noiseFloorRms = 0.006,
  level: NoiseFilterLevel = 'balanced'
): AcousticClassificationResult {
  const thresholds = getNoiseGateThresholds(level);
  const frameSize = Math.min(1024, Math.max(256, Math.round(sampleRate * 0.04)));
  const hopSize = Math.floor(frameSize / 2);

  let activeFrames = 0;
  let voicedFrames = 0;
  let peakRms = 0;
  let rmsSum = 0;
  let zcrSum = 0;
  let lowEnergySum = 0;
  let speechEnergySum = 0;
  let highEnergySum = 0;
  let suddenSpikes = 0;
  let prevRms = 0;

  const activeThreshold = Math.max(
    thresholds.minRms * 0.75,
    noiseFloorRms * 1.65
  );

  for (let offset = 0; offset + frameSize <= samples.length; offset += hopSize) {
    const frame = samples.subarray(offset, offset + frameSize);
    let energy = 0;
    let crossings = 0;
    for (let i = 0; i < frame.length; i++) {
      energy += frame[i] * frame[i];
      if (
        i > 0 &&
        ((frame[i - 1] >= 0 && frame[i] < 0) ||
          (frame[i - 1] < 0 && frame[i] >= 0))
      ) {
        crossings++;
      }
    }
    const rms = Math.sqrt(energy / frame.length);
    if (rms > peakRms) peakRms = rms;
    if (prevRms > 0 && rms > prevRms * 3.8 && rms > activeThreshold) {
      suddenSpikes++;
    }
    prevRms = rms;

    if (rms < activeThreshold) continue;

    activeFrames++;
    rmsSum += rms;
    zcrSum += crossings / frame.length;

    const pitch = estimatePitchHz(frame, sampleRate);
    if (pitch >= 75 && pitch <= 350) {
      voicedFrames++;
    }

    const bands = computeBandEnergyProfile(frame, sampleRate);
    lowEnergySum += bands.low;
    speechEnergySum += bands.speech;
    highEnergySum += bands.high;
  }

  const activeDurationMs = Math.round(
    (activeFrames * hopSize * 1000) / sampleRate
  );
  const meanRms = activeFrames > 0 ? rmsSum / activeFrames : 0;
  const snrRatio =
    noiseFloorRms > 1e-6 ? Math.round((meanRms / noiseFloorRms) * 100) / 100 : 0;

  if (activeFrames === 0 || peakRms < thresholds.minRms) {
    return {
      classification: 'silence',
      shouldSendToGemini: false,
      detectedSound: 'Silenzio ambientale',
      voicedFrameRatio: 0,
      speechBandRatio: 0,
      activeDurationMs: 0,
      snrRatio,
      reason: 'Livello audio sotto la soglia vocale.',
    };
  }

  const voicedFrameRatio =
    Math.round((voicedFrames / activeFrames) * 1000) / 1000;
  const totalBandEnergy = lowEnergySum + speechEnergySum + highEnergySum;
  const speechBandRatio =
    totalBandEnergy > 1e-9
      ? Math.round((speechEnergySum / totalBandEnergy) * 1000) / 1000
      : 0;
  const lowBandRatio =
    totalBandEnergy > 1e-9 ? lowEnergySum / totalBandEnergy : 0;
  const highBandRatio =
    totalBandEnergy > 1e-9 ? highEnergySum / totalBandEnergy : 0;
  const meanZcr = zcrSum / activeFrames;

  // 1. Short percussive impulse / knock / click / keyboard tap / cough burst
  if (activeDurationMs < thresholds.minActiveMs) {
    const label =
      suddenSpikes > 0 || meanZcr > 0.22
        ? 'Clic, colpo o rumore breve'
        : 'Suono breve non verbale';
    return {
      classification: 'background_noise',
      shouldSendToGemini: false,
      detectedSound: label,
      voicedFrameRatio,
      speechBandRatio,
      activeDurationMs,
      snrRatio,
      reason: `Suono troppo breve (${activeDurationMs} ms) per essere una frase parlata.`,
    };
  }

  // 2. Low-frequency mechanical hum / rumble / chair drag / wind thump
  if (lowBandRatio > 0.62 && voicedFrameRatio < 0.2) {
    return {
      classification: 'background_noise',
      shouldSendToGemini: false,
      detectedSound: 'Vibrazione o rumore a bassa frequenza',
      voicedFrameRatio,
      speechBandRatio,
      activeDurationMs,
      snrRatio,
      reason: 'Energia concentrata su basse frequenze non vocali (ronzio o urto).',
    };
  }

  // 3. Broadband hiss / white noise / fan / rustling / breath
  if (
    voicedFrameRatio < thresholds.minVoicedRatio &&
    (meanZcr > thresholds.maxHighFreqZcr || highBandRatio > 0.42)
  ) {
    return {
      classification: 'background_noise',
      shouldSendToGemini: false,
      detectedSound: 'Fruscio, respiro o rumore di fondo',
      voicedFrameRatio,
      speechBandRatio,
      activeDurationMs,
      snrRatio,
      reason:
        'Suono aperiodico ad alta frequenza privo di armoniche vocali (fruscio o soffio).',
    };
  }

  // 4. General non-harmonic noise / tapping / non-verbal sound
  if (
    voicedFrameRatio < thresholds.minVoicedRatio ||
    speechBandRatio < thresholds.minSpeechBandRatio
  ) {
    return {
      classification: 'non_verbal',
      shouldSendToGemini: false,
      detectedSound: 'Rumore ambientale o verso non verbale',
      voicedFrameRatio,
      speechBandRatio,
      activeDurationMs,
      snrRatio,
      reason: `Profilo acustico non compatibile con voce parlata (periodicità ${Math.round(voicedFrameRatio * 100)}%, banda vocale ${Math.round(speechBandRatio * 100)}%).`,
    };
  }

  // 5. Low SNR relative to ambient floor
  if (snrRatio > 0 && snrRatio < thresholds.minSnr) {
    return {
      classification: 'background_noise',
      shouldSendToGemini: false,
      detectedSound: 'Rumore di sottofondo continuo',
      voicedFrameRatio,
      speechBandRatio,
      activeDurationMs,
      snrRatio,
      reason: `Segnale troppo vicino al rumore di fondo della stanza (SNR ${snrRatio}x).`,
    };
  }

  return {
    classification: 'speech',
    shouldSendToGemini: true,
    detectedSound: 'Voce parlata',
    voicedFrameRatio,
    speechBandRatio,
    activeDurationMs,
    snrRatio,
    reason: 'Segnale vocale chiaro rilevato.',
  };
}

import {
  encodePcm16ToWavBase64,
  extractVoiceprint,
  float32ToPcm16Base64,
} from './voiceprint';
import type { NoiseFilterLevel, VoiceprintFeatures } from '../types/voice';
import {
  classifyAudioSegment,
  getNoiseGateThresholds,
  updateAdaptiveNoiseFloor,
  type AcousticClassificationResult,
} from './noiseFilter';

let sharedAudioCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeBlobUrl: string | null = null;
let activePlaybackResolve: (() => void) | null = null;
let globalUnlockInstalled = false;

function getOrCreateAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Unlocks the shared Web Audio API context synchronously inside a user gesture
 * so asynchronous Gemini voice replies play reliably without autoplay blocks.
 */
export function unlockPlaybackAudio(): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    // Play a 1-sample silent buffer to guarantee unlock on Safari/iOS/Chromium iframes
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore if audio context cannot be created in headless/restricted environment
  }
}

export function installGlobalAudioUnlock(): () => void {
  if (globalUnlockInstalled) return () => {};
  globalUnlockInstalled = true;

  const handler = () => {
    unlockPlaybackAudio();
  };

  window.addEventListener('pointerdown', handler, { passive: true });
  window.addEventListener('keydown', handler, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', handler);
    window.removeEventListener('keydown', handler);
    globalUnlockInstalled = false;
  };
}

export function stopAudioPlayback(): void {
  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // already stopped
    }
    activeBufferSource = null;
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.src = '';
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }
  if (activeBlobUrl) {
    URL.revokeObjectURL(activeBlobUrl);
    activeBlobUrl = null;
  }
  if (activePlaybackResolve) {
    const resolve = activePlaybackResolve;
    activePlaybackResolve = null;
    resolve();
  }
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Plays a base64 WAV (or raw 24kHz PCM fallback) audio response from Gemini
 * through the unlocked Web Audio AudioContext, resolving when speech finishes.
 */
export async function playWavBase64(
  base64: string,
  mimeType = 'audio/wav'
): Promise<void> {
  stopAudioPlayback();

  const bytes = base64ToUint8Array(base64);
  const hasRiffHeader =
    bytes.length > 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;

  // Primary path: Unlocked Web Audio API AudioContext (immune to post-fetch autoplay expiration)
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    let audioBuffer: AudioBuffer;
    if (hasRiffHeader) {
      const arrayBuf: ArrayBuffer = bytes.buffer.slice(0);
      audioBuffer = await ctx.decodeAudioData(arrayBuf);
    } else {
      // Raw 24kHz 16-bit LE PCM fallback
      const sampleCount = Math.floor(bytes.length / 2);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const float32 = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        float32[i] = view.getInt16(i * 2, true) / 32768;
      }
      audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
      audioBuffer.copyToChannel(float32, 0);
    }

    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      const gain = ctx.createGain();
      gain.gain.value = 1.0;
      source.connect(gain);
      gain.connect(ctx.destination);

      activeBufferSource = source;
      activePlaybackResolve = resolve;

      source.onended = () => {
        if (activeBufferSource === source) {
          activeBufferSource = null;
        }
        if (activePlaybackResolve === resolve) {
          activePlaybackResolve = null;
        }
        resolve();
      };

      source.start(0);
    });
    return;
  } catch {
    // Fallback to Blob URL HTMLAudioElement
  }

  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  const url = URL.createObjectURL(blob);
  activeBlobUrl = url;

  await new Promise<void>((resolve, reject) => {
    const audio = new Audio(url);
    audio.volume = 1.0;
    activeHtmlAudio = audio;
    activePlaybackResolve = resolve;

    audio.onended = () => {
      stopAudioPlayback();
      resolve();
    };
    audio.onerror = () => {
      stopAudioPlayback();
      reject(new Error('Riproduzione audio bloccata dal browser.'));
    };

    const playPromise = audio.play();
    if (playPromise) {
      playPromise.catch((err) => {
        stopAudioPlayback();
        reject(err);
      });
    }
  });
}

/**
 * Gapless 24kHz PCM little-endian audio player for Gemini Live API output chunks.
 */
export class LivePcmPlayer {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext({ sampleRate: 24000 });
      this.nextStartTime = 0;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueueBase64Pcm24k(base64: string): void {
    const ctx = this.ensureContext();
    const binary = atob(base64);
    const byteLen = binary.length;
    const bytes = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) bytes[i] = binary.charCodeAt(i);

    const sampleCount = Math.floor(byteLen / 2);
    if (sampleCount === 0) return;

    const view = new DataView(bytes.buffer);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, true) / 32768;
    }

    const buffer = ctx.createBuffer(1, sampleCount, 24000);
    buffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    this.onSpeakingChange?.(true);

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
  }

  interrupt(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // already ended
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.onSpeakingChange?.(false);
  }

  dispose(): void {
    this.interrupt();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}

/**
 * Records a short mono 16kHz microphone clip for voiceprint enrollment or verification.
 */
export async function captureMicVoiceSample(
  durationMs: number,
  onProgress?: (progress: number, rms: number) => void
): Promise<{ samples: Float32Array; sampleRate: number }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Il browser non supporta l’acquisizione microfono in questo contesto.'
    );
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const targetRate = 16000;
  const ctx = new AudioContext({ sampleRate: targetRate });
  const actualRate = ctx.sampleRate;
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  const startTime = performance.now();

  return new Promise((resolve, reject) => {
    let finished = false;

    const cleanup = () => {
      try {
        processor.disconnect();
        source.disconnect();
      } catch {
        // ignore
      }
      stream.getTracks().forEach((t) => t.stop());
      if (ctx.state !== 'closed') {
        void ctx.close();
      }
    };

    processor.onaudioprocess = (event) => {
      if (finished) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      chunks.push(copy);

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      onProgress?.(progress, rms);

      if (elapsed >= durationMs) {
        finished = true;
        cleanup();
        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        resolve({ samples: merged, sampleRate: actualRate });
      }
    };

    try {
      source.connect(processor);
      processor.connect(ctx.destination);
    } catch (err) {
      finished = true;
      cleanup();
      reject(err);
    }
  });
}

export interface RoomListenerCallbacks {
  onLevel: (rms: number, spectrumBars: number[]) => void;
  onSpeechStateChange: (isSpeaking: boolean) => void;
  onLivePcmChunk?: (base64Pcm16k: string) => void;
  onAcousticSample?: (features: VoiceprintFeatures) => void;
  onBackgroundSoundFiltered?: (result: AcousticClassificationResult) => void;
  onUtteranceComplete?: (payload: {
    wavBase64: string;
    features: VoiceprintFeatures;
    durationMs: number;
  }) => void;
}

/**
 * Continuous room microphone capture supporting both:
 * 1) Adaptive noise-gated VAD + speech-vs-noise classification for Selective Attention mode
 * 2) Noise-gated 16kHz PCM streaming for Gemini Live API direct mode
 */
export class RoomAudioListener {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private running = false;

  private speechActive = false;
  private silenceFrames = 0;
  private utteranceChunks: Float32Array[] = [];
  private rollingSpeechChunks: Float32Array[] = [];
  private lastHintTime = 0;
  private pausedForAiPlayback = false;
  private noiseFloor = 0.006;
  private noiseFilterLevel: NoiseFilterLevel = 'balanced';
  private liveHangoverFrames = 0;

  setNoiseFilterLevel(level: NoiseFilterLevel): void {
    this.noiseFilterLevel = level;
  }

  setPausedForAiPlayback(paused: boolean): void {
    this.pausedForAiPlayback = paused;
    if (paused) {
      this.speechActive = false;
      this.silenceFrames = 0;
      this.utteranceChunks = [];
      this.rollingSpeechChunks = [];
    }
  }

  async start(
    mode: 'selective' | 'live_direct',
    callbacks: RoomListenerCallbacks,
    noiseFilterLevel: NoiseFilterLevel = 'balanced'
  ): Promise<void> {
    this.stop();
    this.noiseFilterLevel = noiseFilterLevel;
    this.noiseFloor = 0.006;
    this.liveHangoverFrames = 0;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Accesso al microfono non disponibile in questo browser.'
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    const ctx = new AudioContext({ sampleRate: 16000 });
    const sampleRate = ctx.sampleRate;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    const processor = ctx.createScriptProcessor(4096, 1, 1);

    this.stream = stream;
    this.ctx = ctx;
    this.source = source;
    this.analyser = analyser;
    this.processor = processor;
    this.running = true;
    this.speechActive = false;
    this.silenceFrames = 0;
    this.utteranceChunks = [];
    this.rollingSpeechChunks = [];
    this.lastHintTime = 0;

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const silenceFramesToEnd = Math.max(
      3,
      Math.round((1.15 * sampleRate) / 4096)
    );
    const maxUtteranceChunks = Math.round((14 * sampleRate) / 4096);
    const silentChunkPcm = float32ToPcm16Base64(new Float32Array(4096));

    processor.onaudioprocess = (event) => {
      if (!this.running) return;
      if (this.pausedForAiPlayback && mode === 'selective') {
        callbacks.onLevel(0, new Array(24).fill(0));
        return;
      }
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);

      // Adaptively track room background noise floor on quiet frames
      if (!this.speechActive) {
        this.noiseFloor = updateAdaptiveNoiseFloor(this.noiseFloor, rms);
      }

      const thresholds = getNoiseGateThresholds(this.noiseFilterLevel);
      const dynamicThreshold = Math.max(
        thresholds.minRms,
        this.noiseFloor * thresholds.minSnr * 0.8
      );

      analyser.getByteFrequencyData(freqData);
      const bars: number[] = [];
      for (let i = 0; i < 24; i++) {
        bars.push((freqData[i] ?? 0) / 255);
      }
      callbacks.onLevel(rms, bars);

      const isAboveGate = rms >= dynamicThreshold;

      if (mode === 'live_direct') {
        if (isAboveGate) {
          this.liveHangoverFrames = 6;
          callbacks.onLivePcmChunk?.(float32ToPcm16Base64(copy));
        } else if (this.liveHangoverFrames > 0) {
          this.liveHangoverFrames--;
          callbacks.onLivePcmChunk?.(float32ToPcm16Base64(copy));
        } else {
          // Send digital silence below noise gate so ambient hum/taps do not trigger false Gemini Live turns
          callbacks.onLivePcmChunk?.(silentChunkPcm);
        }
      }

      if (isAboveGate) {
        if (!this.speechActive) {
          this.speechActive = true;
          callbacks.onSpeechStateChange(true);
        }
        this.silenceFrames = 0;
        this.utteranceChunks.push(copy);
        this.rollingSpeechChunks.push(copy);
        if (this.rollingSpeechChunks.length > 6) {
          this.rollingSpeechChunks.shift();
        }

        // Periodically run real-time acoustic voiceprint check during speech
        const now = performance.now();
        if (this.rollingSpeechChunks.length >= 3 && now - this.lastHintTime > 1200) {
          this.lastHintTime = now;
          const mergedRolling = concatFloat32(this.rollingSpeechChunks);
          const features = extractVoiceprint(mergedRolling, sampleRate);
          if (features.voicedDurationMs >= 160) {
            callbacks.onAcousticSample?.(features);
          }
        }
      } else if (this.speechActive) {
        this.silenceFrames++;
        this.utteranceChunks.push(copy);
      }

      const hitMaxLength = this.utteranceChunks.length >= maxUtteranceChunks;
      const endedSpeech =
        this.speechActive && (this.silenceFrames >= silenceFramesToEnd || hitMaxLength);

      if (endedSpeech) {
        this.speechActive = false;
        this.silenceFrames = 0;
        callbacks.onSpeechStateChange(false);

        const merged = concatFloat32(this.utteranceChunks);
        this.utteranceChunks = [];
        this.rollingSpeechChunks = [];

        const durationMs = Math.round((merged.length * 1000) / sampleRate);
        if (mode === 'selective') {
          const check = classifyAudioSegment(
            merged,
            sampleRate,
            this.noiseFloor,
            this.noiseFilterLevel
          );
          if (!check.shouldSendToGemini) {
            if (check.classification !== 'silence') {
              callbacks.onBackgroundSoundFiltered?.(check);
            }
            return;
          }

          const features = extractVoiceprint(merged, sampleRate);
          if (features.voicedDurationMs >= 180) {
            const wavBase64 = encodePcm16ToWavBase64(merged, sampleRate);
            callbacks.onUtteranceComplete?.({
              wavBase64,
              features,
              durationMs,
            });
          }
        }
      }
    };

    source.connect(analyser);
    source.connect(processor);
    processor.connect(ctx.destination);
  }

  stop(): void {
    this.running = false;
    this.speechActive = false;
    this.utteranceChunks = [];
    this.rollingSpeechChunks = [];
    try {
      this.processor?.disconnect();
      this.analyser?.disconnect();
      this.source?.disconnect();
    } catch {
      // ignore
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.stream = null;
    this.ctx = null;
    this.source = null;
    this.analyser = null;
    this.processor = null;
  }
}

function concatFloat32(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

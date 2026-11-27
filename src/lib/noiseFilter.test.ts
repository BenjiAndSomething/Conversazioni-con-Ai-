import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAudioSegment,
  updateAdaptiveNoiseFloor,
} from './noiseFilter';
import { synthesizeTestVoiceSignal } from './voiceprint';

function createWhiteNoise(
  durationSec: number,
  amplitude = 0.08,
  sampleRate = 16000
): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  // Deterministic LCG PRNG for reproducible tests
  let seed = 1337;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const rand = (seed / 0xffffffff) * 2 - 1;
    out[i] = rand * amplitude;
  }
  return out;
}

function createShortKnock(sampleRate = 16000): Float32Array {
  const out = new Float32Array(sampleRate); // 1s buffer
  // 80ms sudden percussive impulse
  const burstLen = Math.floor(0.08 * sampleRate);
  for (let i = 0; i < burstLen; i++) {
    const decay = Math.exp(-i / (burstLen * 0.25));
    out[2000 + i] = Math.sin(2 * Math.PI * 110 * (i / sampleRate)) * 0.35 * decay;
  }
  return out;
}

function createLowHum(durationSec = 1.0, sampleRate = 16000): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    out[i] = 0.09 * Math.sin(2 * Math.PI * 55 * t);
  }
  return out;
}

test('classifyAudioSegment accepts clear human vocal speech', () => {
  const voice = synthesizeTestVoiceSignal(145, 0.9, 16000);
  const res = classifyAudioSegment(voice, 16000, 0.005, 'balanced');
  assert.equal(res.classification, 'speech');
  assert.equal(res.shouldSendToGemini, true);
  assert.ok(res.voicedFrameRatio >= 0.5);
});

test('classifyAudioSegment filters out broadband white noise / fan hiss', () => {
  const noise = createWhiteNoise(0.9, 0.09, 16000);
  const res = classifyAudioSegment(noise, 16000, 0.005, 'balanced');
  assert.equal(res.shouldSendToGemini, false);
  assert.notEqual(res.classification, 'speech');
  assert.ok(res.detectedSound.length > 0);
});

test('classifyAudioSegment filters out short clicks and percussive knocks', () => {
  const knock = createShortKnock(16000);
  const res = classifyAudioSegment(knock, 16000, 0.005, 'balanced');
  assert.equal(res.classification, 'background_noise');
  assert.equal(res.shouldSendToGemini, false);
});

test('classifyAudioSegment filters out low-frequency 55Hz hum / rumble', () => {
  const hum = createLowHum(1.0, 16000);
  const res = classifyAudioSegment(hum, 16000, 0.005, 'balanced');
  assert.equal(res.shouldSendToGemini, false);
  assert.equal(res.classification, 'background_noise');
});

test('classifyAudioSegment detects silence cleanly', () => {
  const quiet = new Float32Array(16000);
  const res = classifyAudioSegment(quiet, 16000, 0.005, 'balanced');
  assert.equal(res.classification, 'silence');
  assert.equal(res.shouldSendToGemini, false);
});

test('updateAdaptiveNoiseFloor adapts smoothly without spiking on speech bursts', () => {
  let floor = 0.005;
  // Quiet ambient frames slightly louder
  for (let i = 0; i < 10; i++) {
    floor = updateAdaptiveNoiseFloor(floor, 0.007);
  }
  assert.ok(floor > 0.0055 && floor < 0.008);
  const beforeBurst = floor;
  // Loud speech burst should barely move the noise floor
  floor = updateAdaptiveNoiseFloor(floor, 0.25);
  assert.ok(floor - beforeBurst < 0.002);
});

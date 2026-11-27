import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodePcm16ToWavBase64,
  estimatePitchHz,
  extractVoiceprint,
  float32ToPcm16Base64,
  matchSpeaker,
  synthesizeTestVoiceSignal,
} from './voiceprint';
import type { VoiceProfile } from '../types/voice';

test('estimatePitchHz accurately detects low male vs high female fundamental frequencies', () => {
  const maleWave = synthesizeTestVoiceSignal(120, 0.3, 16000);
  const femaleWave = synthesizeTestVoiceSignal(225, 0.3, 16000);

  const malePitch = estimatePitchHz(maleWave.subarray(800, 1824), 16000);
  const femalePitch = estimatePitchHz(femaleWave.subarray(800, 1824), 16000);

  assert.ok(malePitch >= 110 && malePitch <= 130, `Expected ~120Hz, got ${malePitch}`);
  assert.ok(femalePitch >= 210 && femalePitch <= 240, `Expected ~225Hz, got ${femalePitch}`);
});

test('matchSpeaker distinguishes categorized voices and rejects unknown voices below threshold', () => {
  const profiles: VoiceProfile[] = [
    {
      id: 'spk-1',
      name: 'Parlante 1',
      role: 'Categorizzato automaticamente',
      preference: 'Naturale',
      createdAt: '2026-11-27T00:00:00.000Z',
      features: extractVoiceprint(synthesizeTestVoiceSignal(118, 1.0, 16000), 16000),
      isAutoLearned: true,
    },
    {
      id: 'spk-2',
      name: 'Parlante 2',
      role: 'Categorizzato automaticamente',
      preference: 'Naturale',
      createdAt: '2026-11-27T00:01:00.000Z',
      features: extractVoiceprint(synthesizeTestVoiceSignal(216, 1.0, 16000), 16000),
      isAutoLearned: true,
    },
  ];

  const speaker1Sample = extractVoiceprint(
    synthesizeTestVoiceSignal(121, 0.8, 16000),
    16000
  );
  const speaker1Match = matchSpeaker(speaker1Sample, profiles, 0.68);
  assert.equal(speaker1Match.isRecognized, true);
  assert.equal(speaker1Match.speakerName, 'Parlante 1');
  assert.ok(speaker1Match.confidence >= 0.75);

  const speaker2Sample = extractVoiceprint(
    synthesizeTestVoiceSignal(214, 0.8, 16000),
    16000
  );
  const speaker2Match = matchSpeaker(speaker2Sample, profiles, 0.68);
  assert.equal(speaker2Match.isRecognized, true);
  assert.equal(speaker2Match.speakerName, 'Parlante 2');
  assert.ok(speaker2Match.confidence >= 0.75);

  // Unknown high-pitched voice far from both profiles with strict threshold
  const unknownSample = extractVoiceprint(
    synthesizeTestVoiceSignal(310, 0.8, 16000),
    16000
  );
  const unknownMatch = matchSpeaker(unknownSample, profiles, 0.82);
  assert.equal(unknownMatch.isRecognized, false);
  assert.equal(unknownMatch.speakerName, 'Voce sconosciuta');
});

test('PCM16 and WAV base64 encoders output valid byte headers and lengths', () => {
  const samples = synthesizeTestVoiceSignal(150, 0.1, 16000); // 1600 samples
  const pcmB64 = float32ToPcm16Base64(samples);
  const pcmBuf = Buffer.from(pcmB64, 'base64');
  assert.equal(pcmBuf.length, samples.length * 2);

  const wavB64 = encodePcm16ToWavBase64(samples, 16000);
  const wavBuf = Buffer.from(wavB64, 'base64');
  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wavBuf.length, 44 + samples.length * 2);
});

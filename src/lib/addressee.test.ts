import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAddresseeLocal,
  buildGeminiLiveSystemInstruction,
  DEFAULT_SETTINGS,
  validateSpeakerProfileInput,
} from './addressee';
import { extractVoiceprint, synthesizeTestVoiceSignal } from './voiceprint';
import type { VoiceProfile } from '../types/voice';

test('detects direct wake-word calls to Gemini', () => {
  const res = analyzeAddresseeLocal({
    transcript: 'Ehi Gemini, mi riassumi gli impegni di oggi?',
    speakerName: 'Marco',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: null,
    lastAddressedSpeakerName: null,
  });

  assert.equal(res.isAddressedToAI, true);
  assert.equal(res.category, 'direct_call');
  assert.equal(res.targetName, 'Gemini');
});

test('ignores conversation directed to another person in the room', () => {
  const res = analyzeAddresseeLocal({
    transcript: 'Giulia, hai chiuso la finestra in cucina?',
    speakerName: 'Marco',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: 4,
    lastAddressedSpeakerName: 'Marco',
  });

  assert.equal(res.isAddressedToAI, false);
  assert.equal(res.category, 'other_person');
  assert.equal(res.targetName, 'Giulia');
});

test('ignores third-person mentions of Gemini without direct address', () => {
  const res = analyzeAddresseeLocal({
    transcript: 'Secondo me Gemini ieri ci ha dato un ottimo consiglio.',
    speakerName: 'Marco',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: null,
    lastAddressedSpeakerName: null,
  });

  assert.equal(res.isAddressedToAI, false);
  assert.equal(res.category, 'third_person_mention');
});

test('recognizes active follow-up within conversation window for the same speaker', () => {
  const res = analyzeAddresseeLocal({
    transcript: 'E per domani invece che tempo farà?',
    speakerName: 'Marco',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: 5,
    lastAddressedSpeakerName: 'Marco',
  });

  assert.equal(res.isAddressedToAI, true);
  assert.equal(res.category, 'active_followup');
});

test('does not trigger follow-up when window expired or another speaker talks generally', () => {
  const expired = analyzeAddresseeLocal({
    transcript: 'E per domani invece?',
    speakerName: 'Marco',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: 25,
    lastAddressedSpeakerName: 'Marco',
  });
  assert.equal(expired.isAddressedToAI, false);
  assert.equal(expired.category, 'ambient_chatter');

  const otherSpeaker = analyzeAddresseeLocal({
    transcript: 'Dove ho lasciato gli occhiali?',
    speakerName: 'Giulia',
    enrolledSpeakerNames: ['Marco', 'Giulia'],
    settings: DEFAULT_SETTINGS,
    secondsSinceLastAiReply: 4,
    lastAddressedSpeakerName: 'Marco',
  });
  assert.equal(otherSpeaker.isAddressedToAI, false);
});

test('validates speaker profile names strictly without fallback substitution', () => {
  assert.equal(validateSpeakerProfileInput('', 'Collega', ['Marco']).valid, false);
  assert.equal(validateSpeakerProfileInput('A', 'Collega', ['Marco']).valid, false);
  assert.equal(validateSpeakerProfileInput('marco', 'Collega', ['Marco']).valid, false);
  assert.equal(validateSpeakerProfileInput('Luca', 'Collega', ['Marco']).valid, true);
});

test('buildGeminiLiveSystemInstruction includes categorized speakers and wake aliases', () => {
  const profiles: VoiceProfile[] = [
    {
      id: 'p1',
      name: 'Parlante 1',
      role: 'Categorizzato automaticamente',
      preference: 'Naturale',
      createdAt: '2026-11-27T00:00:00.000Z',
      features: extractVoiceprint(synthesizeTestVoiceSignal(118, 0.8, 16000), 16000),
      isAutoLearned: true,
    },
    {
      id: 'p2',
      name: 'Parlante 2',
      role: 'Categorizzato automaticamente',
      preference: 'Naturale',
      createdAt: '2026-11-27T00:01:00.000Z',
      features: extractVoiceprint(synthesizeTestVoiceSignal(216, 0.8, 16000), 16000),
      isAutoLearned: true,
    },
  ];
  const prompt = buildGeminiLiveSystemInstruction(profiles, DEFAULT_SETTINGS);
  assert.ok(prompt.includes('Parlante 1'));
  assert.ok(prompt.includes('Parlante 2'));
  assert.ok(prompt.includes('Gemini'));
});

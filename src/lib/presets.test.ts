import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySessionPreset,
  buildBehaviorDirective,
  buildTtsStyleDirective,
  createSessionPreset,
  hasPresetUnsavedChanges,
  updateSessionPresetSnapshot,
  validatePresetInput,
} from './presets';
import { DEFAULT_SETTINGS } from './addressee';
import { extractVoiceprint, synthesizeTestVoiceSignal } from './voiceprint';
import type { VoiceProfile } from '../types/voice';

function makeVoiceProfile(id: string, name: string, pitchHz: number): VoiceProfile {
  return {
    id,
    name,
    role: 'Voce rilevata',
    preference: 'Risposta naturale',
    createdAt: '2026-01-01T10:00:00.000Z',
    isAutoLearned: true,
    sampleCount: 2,
    sampleWavBase64: 'SHOULD_BE_STRIPPED_FOR_PRESET',
    features: extractVoiceprint(synthesizeTestVoiceSignal(pitchHz, 0.8, 16000), 16000),
  };
}

test('validatePresetInput rejects empty, too short, too long, and duplicate names', () => {
  const existing = [
    createSessionPreset({
      id: 'p1',
      name: 'Riunione Team',
      settings: DEFAULT_SETTINGS,
      profiles: [],
    }),
  ];

  assert.equal(validatePresetInput('', '', existing).valid, false);
  assert.equal(validatePresetInput('A', '', existing).valid, false);
  assert.equal(validatePresetInput('a'.repeat(49), '', existing).valid, false);
  assert.equal(
    validatePresetInput('riunione team', '', existing).valid,
    false
  );
  assert.equal(
    validatePresetInput('Riunione Team', '', existing, 'p1').valid,
    true
  );
  assert.equal(
    validatePresetInput('Serata Amici', 'Modalità gioco', existing).valid,
    true
  );
});

test('createSessionPreset clones settings/profiles and strips raw sampleWavBase64', () => {
  const v1 = makeVoiceProfile('v1', 'Parlante 1', 122);
  const customSettings = {
    ...DEFAULT_SETTINGS,
    mood: 'ironico' as const,
    behaviorPrompt: 'Sii arguto e conciso.',
    extraNotes: 'Niente inglesismi.',
  };

  const preset = createSessionPreset({
    name: 'Sessione Studio',
    description: 'Team design',
    settings: customSettings,
    profiles: [v1],
    nowIso: '2026-05-01T12:00:00.000Z',
  });

  assert.equal(preset.name, 'Sessione Studio');
  assert.equal(preset.profiles.length, 1);
  assert.equal(preset.profiles[0].sampleWavBase64, undefined);
  assert.equal(preset.profiles[0].name, 'Parlante 1');
  assert.equal(preset.settings.mood, 'ironico');
  assert.equal(preset.settings.behaviorPrompt, 'Sii arguto e conciso.');

  // Mutating original does not mutate saved preset
  customSettings.wakeAliases.push('NuovoAlias');
  assert.equal(preset.settings.wakeAliases.includes('NuovoAlias'), false);
});

test('applySessionPreset restores both voice profiles and behavior settings safely', () => {
  const v1 = makeVoiceProfile('v1', 'Parlante 1', 120);
  const v2 = makeVoiceProfile('v2', 'Parlante 2', 215);
  const preset = createSessionPreset({
    name: 'Brainstorming',
    settings: {
      ...DEFAULT_SETTINGS,
      mood: 'creativo',
      responseLength: 'breve',
      formality: 'tu',
      voiceName: 'Puck',
      behaviorPrompt: 'Proponi idee laterali.',
      extraNotes: 'Focus su app mobile.',
    },
    profiles: [v1, v2],
  });

  const restored = applySessionPreset(preset, DEFAULT_SETTINGS);
  assert.equal(restored.settings.mood, 'creativo');
  assert.equal(restored.settings.voiceName, 'Puck');
  assert.equal(restored.settings.behaviorPrompt, 'Proponi idee laterali.');
  assert.equal(restored.profiles.length, 2);
  assert.equal(restored.profiles[1].name, 'Parlante 2');

  // Unsaved change detection
  assert.equal(
    hasPresetUnsavedChanges(preset, restored.settings, restored.profiles),
    false
  );
  assert.equal(
    hasPresetUnsavedChanges(
      preset,
      { ...restored.settings, mood: 'calmo' },
      restored.profiles
    ),
    true
  );

  const updated = updateSessionPresetSnapshot(
    preset,
    { ...restored.settings, mood: 'calmo' },
    restored.profiles
  );
  assert.equal(updated.settings.mood, 'calmo');
  assert.equal(
    hasPresetUnsavedChanges(
      updated,
      { ...restored.settings, mood: 'calmo' },
      restored.profiles
    ),
    false
  );
});

test('buildBehaviorDirective and buildTtsStyleDirective reflect mood, formality, length, and custom prompts', () => {
  const directive = buildBehaviorDirective({
    ...DEFAULT_SETTINGS,
    mood: 'professionale',
    responseLength: 'breve',
    formality: 'lei',
    behaviorPrompt: 'Agisci come moderatore esecutivo.',
    extraNotes: 'Cita sempre i prossimi passi.',
  });

  assert.match(directive, /Professionale/);
  assert.match(directive, /BREVE/);
  assert.match(directive, /FORMALE/);
  assert.match(directive, /Agisci come moderatore esecutivo\./);
  assert.match(directive, /Cita sempre i prossimi passi\./);

  const calmStyle = buildTtsStyleDirective('calmo');
  const ironicStyle = buildTtsStyleDirective('ironico');
  assert.notEqual(calmStyle, ironicStyle);
  assert.match(calmStyle, /pacata|rilassante/i);
  assert.match(ironicStyle, /ironica|vivace/i);
});

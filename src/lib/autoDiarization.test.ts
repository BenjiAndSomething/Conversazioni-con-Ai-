import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextSpeakerLabel,
  processVoiceObservation,
} from './autoDiarization';
import { extractVoiceprint, synthesizeTestVoiceSignal } from './voiceprint';
import type { PendingVoiceCluster, VoiceProfile } from '../types/voice';

test('analyzes a new voice first, then automatically categorizes it as Parlante 1 on second sample', () => {
  let profiles: VoiceProfile[] = [];
  let pending: PendingVoiceCluster[] = [];

  // Observation 1: Person A (~120 Hz) speaks for 0.8s -> should stay in analysis phase
  const sampleA1 = extractVoiceprint(
    synthesizeTestVoiceSignal(120, 0.8, 16000),
    16000
  );
  const step1 = processVoiceObservation({
    features: sampleA1,
    profiles,
    pendingClusters: pending,
    threshold: 0.68,
    autoCategorize: true,
  });

  assert.equal(step1.status, 'analyzing');
  assert.equal(step1.profiles.length, 0);
  assert.equal(step1.pendingClusters.length, 1);
  assert.equal(step1.match.speakerName, 'Voce in analisi A');

  profiles = step1.profiles;
  pending = step1.pendingClusters;

  // Observation 2: Same Person A (~123 Hz) speaks again -> promoted to Parlante 1
  const sampleA2 = extractVoiceprint(
    synthesizeTestVoiceSignal(123, 0.8, 16000),
    16000
  );
  const step2 = processVoiceObservation({
    features: sampleA2,
    profiles,
    pendingClusters: pending,
    threshold: 0.68,
    autoCategorize: true,
  });

  assert.equal(step2.status, 'newly_categorized');
  assert.equal(step2.profiles.length, 1);
  assert.equal(step2.pendingClusters.length, 0);
  assert.equal(step2.match.speakerName, 'Parlante 1');
  assert.equal(step2.promotedProfile?.isAutoLearned, true);
  assert.equal(step2.promotedProfile?.sampleCount, 2);
});

test('distinguishes multiple distinct voices and assigns sequential Parlante 1, Parlante 2, Parlante 3', () => {
  let profiles: VoiceProfile[] = [];
  let pending: PendingVoiceCluster[] = [];

  const voices = [115, 215, 162];
  const expectedLabels = ['Parlante 1', 'Parlante 2', 'Parlante 3'];

  for (let idx = 0; idx < voices.length; idx++) {
    const hz = voices[idx];
    const s1 = extractVoiceprint(synthesizeTestVoiceSignal(hz, 0.8, 16000), 16000);
    const r1 = processVoiceObservation({
      features: s1,
      profiles,
      pendingClusters: pending,
      threshold: 0.72,
      autoCategorize: true,
    });
    assert.equal(r1.status, 'analyzing');
    profiles = r1.profiles;
    pending = r1.pendingClusters;

    const s2 = extractVoiceprint(
      synthesizeTestVoiceSignal(hz + 2, 0.8, 16000),
      16000
    );
    const r2 = processVoiceObservation({
      features: s2,
      profiles,
      pendingClusters: pending,
      threshold: 0.72,
      autoCategorize: true,
    });
    assert.equal(r2.status, 'newly_categorized');
    assert.equal(r2.match.speakerName, expectedLabels[idx]);
    profiles = r2.profiles;
    pending = r2.pendingClusters;
  }

  // Now Parlante 1 speaks again -> recognized immediately and sampleCount incremented
  const repeat1 = extractVoiceprint(
    synthesizeTestVoiceSignal(117, 0.8, 16000),
    16000
  );
  const rRepeat = processVoiceObservation({
    features: repeat1,
    profiles,
    pendingClusters: pending,
    threshold: 0.72,
    autoCategorize: true,
  });
  assert.equal(rRepeat.status, 'matched_existing');
  assert.equal(rRepeat.match.speakerName, 'Parlante 1');
  assert.equal(rRepeat.profiles[0].sampleCount, 3);
});

test('getNextSpeakerLabel fills lowest unused Parlante number without random names', () => {
  const dummyFeatures = extractVoiceprint(
    synthesizeTestVoiceSignal(140, 0.6, 16000),
    16000
  );
  const existing: VoiceProfile[] = [
    {
      id: '1',
      name: 'Parlante 1',
      role: 'Auto',
      preference: '',
      createdAt: '',
      features: dummyFeatures,
    },
    {
      id: '3',
      name: 'Parlante 3',
      role: 'Auto',
      preference: '',
      createdAt: '',
      features: dummyFeatures,
    },
  ];
  assert.equal(getNextSpeakerLabel(existing), 'Parlante 2');
});

test('respects autoCategorize=false without creating pending clusters or profiles', () => {
  const s1 = extractVoiceprint(synthesizeTestVoiceSignal(130, 0.8, 16000), 16000);
  const res = processVoiceObservation({
    features: s1,
    profiles: [],
    pendingClusters: [],
    threshold: 0.68,
    autoCategorize: false,
  });
  assert.equal(res.status, 'unknown');
  assert.equal(res.profiles.length, 0);
  assert.equal(res.pendingClusters.length, 0);
});

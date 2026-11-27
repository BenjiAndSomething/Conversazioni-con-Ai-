import type {
  PendingVoiceCluster,
  SpeakerMatchResult,
  VoiceProfile,
  VoiceprintFeatures,
} from '../types/voice';
import {
  computeVoiceSimilarity,
  l2Normalize,
  matchSpeaker,
} from './voiceprint';

export interface VoiceObservationInput {
  features: VoiceprintFeatures;
  profiles: VoiceProfile[];
  pendingClusters: PendingVoiceCluster[];
  threshold: number;
  autoCategorize: boolean;
  /** Number of matching voice observations required before creating Parlante N */
  requiredSamples?: number;
  /** Minimum cumulative voiced duration (ms) before locking in Parlante N */
  minTotalVoicedMs?: number;
  /** A single clear utterance >= this duration (ms) can also complete analysis in one pass */
  singleUtterancePromoteMs?: number;
  nowIso?: string;
}

export type VoiceObservationStatus =
  | 'insufficient_audio'
  | 'matched_existing'
  | 'analyzing'
  | 'newly_categorized'
  | 'unknown';

export interface VoiceObservationOutcome {
  status: VoiceObservationStatus;
  match: SpeakerMatchResult;
  profiles: VoiceProfile[];
  pendingClusters: PendingVoiceCluster[];
  promotedProfile?: VoiceProfile;
  activePendingCluster?: PendingVoiceCluster;
}

/**
 * Smoothly merges a new voiceprint sample into an existing acoustic centroid.
 * Weight is capped so established speakers adapt gently without drifting on noisy turns.
 */
export function mergeVoiceprintFeatures(
  existing: VoiceprintFeatures,
  incoming: VoiceprintFeatures,
  existingSampleCount: number
): VoiceprintFeatures {
  const cappedWeight = Math.min(8, Math.max(1, existingSampleCount));
  const total = cappedWeight + 1;
  const wOld = cappedWeight / total;
  const wNew = 1 / total;

  const bandLen = Math.max(
    existing.spectralBands.length,
    incoming.spectralBands.length
  );
  const blendedBands: number[] = [];
  for (let i = 0; i < bandLen; i++) {
    const a = existing.spectralBands[i] ?? 0;
    const b = incoming.spectralBands[i] ?? 0;
    blendedBands.push(a * wOld + b * wNew);
  }

  return {
    pitchHz:
      Math.round((existing.pitchHz * wOld + incoming.pitchHz * wNew) * 10) / 10,
    pitchStdHz:
      Math.round(
        (existing.pitchStdHz * wOld + incoming.pitchStdHz * wNew) * 10
      ) / 10,
    spectralCentroidHz: Math.round(
      existing.spectralCentroidHz * wOld + incoming.spectralCentroidHz * wNew
    ),
    zcr: Math.round((existing.zcr * wOld + incoming.zcr * wNew) * 10000) / 10000,
    spectralBands: l2Normalize(blendedBands),
    voicedDurationMs: existing.voicedDurationMs + incoming.voicedDurationMs,
  };
}

/**
 * Returns the next sequential neutral speaker label ("Parlante 1", "Parlante 2", "Parlante 3", ...)
 * without ever assigning random personal names.
 */
export function getNextSpeakerLabel(profiles: VoiceProfile[]): string {
  const usedNumbers = new Set<number>();
  for (const p of profiles) {
    const match = p.name.trim().match(/^parlante\s+(\d+)$/i);
    if (match) {
      usedNumbers.add(Number(match[1]));
    }
  }
  let n = 1;
  while (usedNumbers.has(n)) {
    n++;
  }
  return `Parlante ${n}`;
}

function getNextPendingLabel(pendingClusters: PendingVoiceCluster[]): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const used = new Set(pendingClusters.map((c) => c.tempLabel));
  for (let i = 0; i < letters.length; i++) {
    const candidate = `Voce in analisi ${letters[i]}`;
    if (!used.has(candidate)) return candidate;
  }
  return `Voce in analisi ${pendingClusters.length + 1}`;
}

/**
 * Unsupervised voice diarization & progressive categorization engine:
 * 1. Matches incoming speech against already-categorized speakers (Parlante 1, 2, 3...)
 *    and gently refines their acoustic centroid over time.
 * 2. When a new unknown voice speaks, observes and analyzes it in a pending cluster first
 *    ("Voce in analisi A") instead of guessing or assigning random names.
 * 3. Once enough consistent vocal evidence is collected across turns (or a long clear sample),
 *    automatically promotes the cluster to the next neutral label ("Parlante 1", "Parlante 2"...).
 */
export function processVoiceObservation(
  input: VoiceObservationInput
): VoiceObservationOutcome {
  const {
    features,
    profiles,
    pendingClusters,
    threshold,
    autoCategorize,
    requiredSamples = 2,
    minTotalVoicedMs = 700,
    singleUtterancePromoteMs = 3400,
    nowIso = new Date().toISOString(),
  } = input;

  // 1. Ignore acoustic fragments too brief or without a clear vocal pitch
  if (features.voicedDurationMs < 180 || features.pitchHz <= 0) {
    return {
      status: 'insufficient_audio',
      match: {
        matchedProfile: null,
        speakerName: 'Voce in analisi',
        confidence: 0,
        isRecognized: false,
        candidates: [],
      },
      profiles,
      pendingClusters,
    };
  }

  // 2. Compare against already-categorized speaker profiles
  const existingMatch = matchSpeaker(features, profiles, threshold);
  if (existingMatch.isRecognized && existingMatch.matchedProfile) {
    const matched = existingMatch.matchedProfile;
    let updatedProfiles = profiles;

    // Gently refine the acoustic centroid on strong, clean matches
    if (
      existingMatch.confidence >= Math.min(0.9, threshold + 0.04) &&
      features.voicedDurationMs >= 300
    ) {
      const currentCount = matched.sampleCount ?? 1;
      const refinedFeatures = mergeVoiceprintFeatures(
        matched.features,
        features,
        currentCount
      );
      const updatedProfile: VoiceProfile = {
        ...matched,
        features: refinedFeatures,
        sampleCount: currentCount + 1,
      };
      updatedProfiles = profiles.map((p) =>
        p.id === matched.id ? updatedProfile : p
      );
      return {
        status: 'matched_existing',
        match: {
          ...existingMatch,
          matchedProfile: updatedProfile,
        },
        profiles: updatedProfiles,
        pendingClusters,
      };
    }

    return {
      status: 'matched_existing',
      match: existingMatch,
      profiles: updatedProfiles,
      pendingClusters,
    };
  }

  // 3. If automatic categorization is disabled, leave as unknown
  if (!autoCategorize) {
    return {
      status: 'unknown',
      match: existingMatch,
      profiles,
      pendingClusters,
    };
  }

  // 4. Match against currently-observed pending voice clusters (slightly softer cluster threshold)
  const clusterThreshold = Math.max(0.6, threshold - 0.05);
  let bestClusterIdx = -1;
  let bestClusterSim = 0;

  for (let i = 0; i < pendingClusters.length; i++) {
    const sim = computeVoiceSimilarity(features, pendingClusters[i].features);
    if (sim > bestClusterSim) {
      bestClusterSim = sim;
      bestClusterIdx = i;
    }
  }

  // Case A: Matches an existing pending cluster -> accumulate evidence & promote when ready
  if (bestClusterIdx >= 0 && bestClusterSim >= clusterThreshold) {
    const cluster = pendingClusters[bestClusterIdx];
    const nextSampleCount = cluster.sampleCount + 1;
    const nextTotalVoicedMs = cluster.totalVoicedMs + features.voicedDurationMs;
    const mergedFeatures = mergeVoiceprintFeatures(
      cluster.features,
      features,
      cluster.sampleCount
    );

    const readyToPromote =
      nextSampleCount >= requiredSamples &&
      nextTotalVoicedMs >= minTotalVoicedMs;

    if (readyToPromote) {
      const label = getNextSpeakerLabel(profiles);
      const newProfile: VoiceProfile = {
        id: `auto-speaker-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: label,
        role: 'Categorizzato automaticamente',
        preference: 'Risposte naturali e chiare in italiano',
        createdAt: nowIso,
        features: mergedFeatures,
        isAutoLearned: true,
        sampleCount: nextSampleCount,
      };

      const nextProfiles = [...profiles, newProfile];
      const nextPending = pendingClusters.filter((_, i) => i !== bestClusterIdx);
      const promotedConfidence = Math.round(Math.max(0.84, bestClusterSim) * 1000) / 1000;

      return {
        status: 'newly_categorized',
        match: {
          matchedProfile: newProfile,
          speakerName: newProfile.name,
          confidence: promotedConfidence,
          isRecognized: true,
          candidates: [
            {
              profileId: newProfile.id,
              name: newProfile.name,
              score: promotedConfidence,
            },
            ...existingMatch.candidates,
          ],
        },
        profiles: nextProfiles,
        pendingClusters: nextPending,
        promotedProfile: newProfile,
      };
    }

    const updatedCluster: PendingVoiceCluster = {
      ...cluster,
      features: mergedFeatures,
      sampleCount: nextSampleCount,
      totalVoicedMs: nextTotalVoicedMs,
      lastSeenAt: nowIso,
    };
    const nextPending = pendingClusters.map((c, idx) =>
      idx === bestClusterIdx ? updatedCluster : c
    );

    return {
      status: 'analyzing',
      match: {
        matchedProfile: null,
        speakerName: updatedCluster.tempLabel,
        confidence: bestClusterSim,
        isRecognized: false,
        candidates: existingMatch.candidates,
      },
      profiles,
      pendingClusters: nextPending,
      activePendingCluster: updatedCluster,
    };
  }

  // Case B: Brand-new unseen voice
  // If a single continuous utterance is very long & rich (>= singleUtterancePromoteMs), promote directly
  if (features.voicedDurationMs >= singleUtterancePromoteMs) {
    const label = getNextSpeakerLabel(profiles);
    const newProfile: VoiceProfile = {
      id: `auto-speaker-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: label,
      role: 'Categorizzato automaticamente',
      preference: 'Risposte naturali e chiare in italiano',
      createdAt: nowIso,
      features,
      isAutoLearned: true,
      sampleCount: 1,
    };
    return {
      status: 'newly_categorized',
      match: {
        matchedProfile: newProfile,
        speakerName: newProfile.name,
        confidence: 0.86,
        isRecognized: true,
        candidates: [
          { profileId: newProfile.id, name: newProfile.name, score: 0.86 },
          ...existingMatch.candidates,
        ],
      },
      profiles: [...profiles, newProfile],
      pendingClusters,
      promotedProfile: newProfile,
    };
  }

  // Otherwise start observing this new voice first before categorizing it
  const newCluster: PendingVoiceCluster = {
    id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tempLabel: getNextPendingLabel(pendingClusters),
    features,
    sampleCount: 1,
    requiredSamples,
    totalVoicedMs: features.voicedDurationMs,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
  };

  // Keep at most 8 pending clusters in memory (drop oldest if crowded)
  const trimmedPending = [...pendingClusters, newCluster].slice(-8);

  return {
    status: 'analyzing',
    match: {
      matchedProfile: null,
      speakerName: newCluster.tempLabel,
      confidence: 0,
      isRecognized: false,
      candidates: existingMatch.candidates,
    },
    profiles,
    pendingClusters: trimmedPending,
    activePendingCluster: newCluster,
  };
}

import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import {
  AIPlanDraftRecordSchema,
  AIDraftConsentStateSchema,
  AIDraftConsentUpdateSchema,
  AIDraftPlanRequestSchema,
  AIDraftPlanResponseSchema,
  AIDraftSchema,
  ArtManifestRowSchema,
  BodyRecordSchema,
  CustomExerciseSchema,
  ExerciseCatalogueEntrySchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  JournalEntrySchema,
  PhotoSchema,
  PlaceSchema,
  ProfileSchema,
  PullResponseSchema,
  PUSH_BATCH_MAX_RECORDS,
  PushRequestSchema,
  PushResponseSchema,
  RoutineExerciseSchema,
  RoutineSchema,
  ServerRecordSchema,
  SyncRecordSchema,
  WorkoutSchema,
  WorkoutSetSchema,
} from '../src/index.ts';

const ownerId = '99999999-9999-4999-8999-999999999999';
const workoutId = '11111111-1111-4111-8111-111111111111';
const setId = '22222222-2222-4222-8222-222222222222';
const timedSetId = '23232323-2323-4323-8232-323232323232';
const routineId = '33333333-3333-4333-8333-333333333333';
const routineDayId = '44444444-4444-4444-8444-444444444444';
const routineExerciseId = '55555555-5555-4555-8555-555555555555';
const customExerciseId = '66666666-6666-4666-8666-666666666666';
const bodyRecordId = '77777777-7777-4777-8777-777777777777';
const waistRecordId = '78787878-7878-4787-8787-787878787878';
const photoId = '88888888-8888-4888-8888-888888888888';
const journalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const placeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const profileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const aiDraftId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function meta(id: string, version = 1) {
  return {
    id,
    version,
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-01-01T08:00:00.000Z',
    deletedAt: null,
  };
}

const catalogueEntry = {
  id: 'push-up',
  slug: 'push-up',
  name: 'Push-up',
  aliases: ['press-up'],
  primaryMuscles: ['chest'],
  secondaryMuscles: ['triceps', 'shoulders'],
  equipment: 'bodyweight',
  level: 'beginner',
  artId: 'push-up',
  frames: 2,
  instructions: ['Place hands under shoulders.', 'Lower until chest nears floor.'],
  tips: ['Keep a straight line from head to heels.'],
};

const artRow = {
  artId: 'push-up',
  upstreamPath: 'art/push-up-1.svg',
  sourceUrl: 'https://example.com/workout-guide/push-up-1.svg',
  licence: 'CC BY-SA 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  attribution: 'Workout Guide by Bryl Lim, Everkinetic pose artwork by Greg Priday',
  frameCount: 2,
  bytes: 4211,
  change: 'copied unchanged from upstream PNG rendition, geometry unchanged',
};

const workout = {
  ...meta(workoutId),
  date: '2026-01-01',
  title: 'Push day',
  routineId,
  routineDayId,
  placeId,
  notes: '',
  finishedAt: '2026-01-01T09:00:00.000Z',
};

const workingSet = {
  ...meta(setId),
  workoutId,
  exerciseId: 'push-up',
  order: 0,
  setType: 'working',
  reps: 8,
  loadKg: 0,
  durationSec: null,
  rpe: 8,
  rir: 2,
  restSec: 120,
  completed: true,
};

const timedSet = {
  ...meta(timedSetId),
  workoutId,
  exerciseId: 'plank',
  order: 1,
  setType: 'warmup',
  reps: null,
  loadKg: null,
  durationSec: 45,
  rpe: null,
  rir: null,
  restSec: null,
  completed: false,
};

const routineExercise = {
  ...meta(routineExerciseId),
  routineDayId,
  exerciseId: 'push-up',
  order: 0,
  targetSets: 3,
  targetReps: 8,
  targetDurationSec: null,
  loadGuidance: 'Bodyweight; add load only when clean',
  notes: '',
};

const routineDay = {
  ...meta(routineDayId),
  routineId,
  name: 'Day A',
  lightDay: false,
};

const routine = {
  ...meta(routineId),
  name: 'Beginner three-day',
  days: [routineDayId],
  isRotation: false,
  weeklyTarget: 3,
  deloadEveryWeeks: 4,
};

const customExercise = {
  ...meta(customExerciseId),
  slug: null,
  name: 'Archer push-up',
  aliases: [],
  primaryMuscles: ['chest'],
  secondaryMuscles: [],
  equipment: 'bodyweight',
  level: 'intermediate',
  artId: null,
  frames: null,
  instructions: [],
  tips: [],
  mediaRefs: ['device://media/archer-push-up.mp4'],
};

const bodyWeight = {
  ...meta(bodyRecordId),
  date: '2026-01-01',
  kind: 'weight',
  value: 80.5,
  unit: 'kg',
};

const waist = {
  ...meta(waistRecordId),
  date: '2026-01-01',
  kind: 'waist',
  value: 84,
  unit: 'cm',
};

const photo = {
  ...meta(photoId),
  workoutId,
  bodyRecordId: null,
  localRef: 'device://media/push-day.jpg',
  capturedAt: '2026-01-01T09:05:00.000Z',
};

const journalEntry = {
  ...meta(journalId),
  date: '2026-01-01',
  text: 'Good session.',
  photoId,
  videoRef: null,
};

const place = {
  ...meta(placeId),
  name: 'Home gym',
  equipment: ['dumbbell', 'bench'],
};

const profile = {
  ...meta(profileId),
  displayName: 'Alex',
  unitsPreference: 'metric',
  themePreference: 'system',
  weeklyGoal: 3,
  constraintsText: 'No barbell at home.',
};

const aiDayOne = {
  name: 'Day A',
  exercises: [
    {
      exerciseId: 'push-up',
      targetSets: 3,
      targetReps: 8,
      targetDurationSec: null,
      loadGuidance: 'Bodyweight',
    },
  ],
  rationale: 'Chest and triceps basics.',
};

const aiDayTwo = {
  name: 'Day B',
  exercises: [
    {
      exerciseId: 'plank',
      targetSets: 3,
      targetReps: null,
      targetDurationSec: 45,
    },
  ],
  rationale: 'Core finisher, low fatigue.',
};

const aiDraft = {
  name: 'Two-day starter',
  days: [aiDayOne, aiDayTwo],
  constraintsClaimed: ['No barbell'],
};

const aiPlanDraftRecord = {
  ...meta(aiDraftId),
  providerCategory: 'hosted-ai',
  routineId: null,
};

const allRecords = [
  workout,
  workingSet,
  routine,
  routineDay,
  routineExercise,
  customExercise,
  bodyWeight,
  waist,
  photo,
  journalEntry,
  place,
  profile,
];

const serverWorkout = { ownerId, sequence: 41, record: workout };
const serverSet = {
  ownerId,
  sequence: 42,
  record: { ...workingSet, version: 3 },
};

const pushResponse = {
  acceptedIds: [workoutId],
  accepted: [{ id: workoutId, version: 1, sequence: 41 }],
  conflicts: [
    { id: setId, serverVersion: 3, serverRecord: serverSet },
  ],
  rejected: [{ id: profileId, reason: 'foreign_owned' }],
};

const pullResponse = {
  changes: [serverWorkout, serverSet],
  nextSequence: 42,
};

describe('catalogue', () => {
  test('accepts a valid catalogue entry and art row', () => {
    expect(v.safeParse(ExerciseCatalogueEntrySchema, catalogueEntry).success).toBe(true);
    expect(v.safeParse(ArtManifestRowSchema, artRow).success).toBe(true);
  });

  test('allows empty instructions and tips until authored', () => {
    const unauthored = { ...catalogueEntry, instructions: [], tips: [] };
    expect(v.safeParse(ExerciseCatalogueEntrySchema, unauthored).success).toBe(true);
  });

  test('rejects bad frames, empty primary muscles, unknown fields and bad URLs', () => {
    expect(v.safeParse(ExerciseCatalogueEntrySchema, { ...catalogueEntry, frames: 4 }).success).toBe(false);
    expect(v.safeParse(ExerciseCatalogueEntrySchema, { ...catalogueEntry, frames: 1 }).success).toBe(false);
    expect(v.safeParse(ExerciseCatalogueEntrySchema, { ...catalogueEntry, primaryMuscles: [] }).success).toBe(false);
    expect(v.safeParse(ExerciseCatalogueEntrySchema, { ...catalogueEntry, primaryMuscles: ['wings'] }).success).toBe(false);
    expect(v.safeParse(ExerciseCatalogueEntrySchema, { ...catalogueEntry, surprise: true }).success).toBe(false);
    expect(v.safeParse(ArtManifestRowSchema, { ...artRow, sourceUrl: 'not a url' }).success).toBe(false);
    expect(v.safeParse(ArtManifestRowSchema, { ...artRow, frameCount: 0 }).success).toBe(false);
    expect(v.safeParse(ArtManifestRowSchema, { ...artRow, bytes: -1 }).success).toBe(false);
    expect(v.safeParse(ArtManifestRowSchema, { ...artRow, change: '' }).success).toBe(false);
  });
});

describe('records', () => {
  test('accepts a workout with sets', () => {
    const parsedWorkout = v.safeParse(WorkoutSchema, workout);
    expect(parsedWorkout.success).toBe(true);
    if (parsedWorkout.success) {
      expect(parsedWorkout.output.title).toBe('Push day');
      expect(parsedWorkout.output.finishedAt).toBe('2026-01-01T09:00:00.000Z');
    }
    expect(v.safeParse(WorkoutSetSchema, workingSet).success).toBe(true);
    expect(v.safeParse(WorkoutSetSchema, timedSet).success).toBe(true);
    if (parsedWorkout.success) {
      expect(parsedWorkout.output.routineDayId).toBe(routineDayId);
    }
  });

  test('workout without routineDayId parses legacy rows to null, rejects bad ids', () => {
    const { routineDayId: _legacyDayId, ...legacyWorkout } = workout;
    void _legacyDayId;
    const parsedLegacy = v.safeParse(WorkoutSchema, legacyWorkout);
    expect(parsedLegacy.success).toBe(true);
    if (parsedLegacy.success) {
      expect(parsedLegacy.output.routineDayId).toBeNull();
    }
    const parsedNull = v.safeParse(WorkoutSchema, { ...workout, routineDayId: null });
    expect(parsedNull.success).toBe(true);
    if (parsedNull.success) {
      expect(parsedNull.output.routineDayId).toBeNull();
    }
    expect(v.safeParse(WorkoutSchema, { ...workout, routineDayId: 'not-a-uuid' }).success).toBe(false);
  });

  test('accepts routine, custom exercise, place, profile and journal records', () => {
    expect(v.safeParse(RoutineSchema, routine).success).toBe(true);
    expect(v.safeParse(CustomExerciseSchema, customExercise).success).toBe(true);
    expect(v.safeParse(PlaceSchema, place).success).toBe(true);
    expect(v.safeParse(ProfileSchema, profile).success).toBe(true);
    expect(v.safeParse(JournalEntrySchema, journalEntry).success).toBe(true);
    expect(v.safeParse(AIPlanDraftRecordSchema, aiPlanDraftRecord).success).toBe(true);
  });

  test('rejects bad record meta, negative load, fractional reps and unknown fields', () => {
    expect(v.safeParse(WorkoutSchema, { ...workout, version: 0 }).success).toBe(false);
    expect(v.safeParse(WorkoutSchema, { ...workout, id: 'not-a-uuid' }).success).toBe(false);
    expect(v.safeParse(WorkoutSchema, { ...workout, createdAt: '2026-01-01' }).success).toBe(false);
    expect(v.safeParse(WorkoutSetSchema, { ...workingSet, loadKg: -0.5 }).success).toBe(false);
    expect(v.safeParse(WorkoutSetSchema, { ...workingSet, reps: 2.5 }).success).toBe(false);
    expect(v.safeParse(WorkoutSetSchema, { ...workingSet, setType: 'max-effort' }).success).toBe(false);
    expect(v.safeParse(WorkoutSetSchema, { ...workingSet, surprise: true }).success).toBe(false);
  });

  test('rejects a routine exercise with neither reps nor duration', () => {
    expect(v.safeParse(RoutineExerciseSchema, routineExercise).success).toBe(true);
    expect(
      v.safeParse(RoutineExerciseSchema, {
        ...routineExercise,
        targetReps: null,
        targetDurationSec: null,
      }).success,
    ).toBe(false);
    expect(v.safeParse(RoutineSchema, { ...routine, weeklyTarget: 8 }).success).toBe(false);
  });

  test('enforces canonical body units', () => {
    expect(v.safeParse(BodyRecordSchema, bodyWeight).success).toBe(true);
    expect(v.safeParse(BodyRecordSchema, waist).success).toBe(true);
    expect(v.safeParse(BodyRecordSchema, { ...bodyWeight, unit: 'cm' }).success).toBe(false);
    expect(v.safeParse(BodyRecordSchema, { ...waist, unit: 'kg' }).success).toBe(false);
    expect(v.safeParse(BodyRecordSchema, { ...bodyWeight, value: 0 }).success).toBe(false);
  });

  test('requires exactly one photo context', () => {
    expect(v.safeParse(PhotoSchema, photo).success).toBe(true);
    expect(v.safeParse(PhotoSchema, { ...photo, bodyRecordId }).success).toBe(false);
    expect(v.safeParse(PhotoSchema, { ...photo, workoutId: null }).success).toBe(false);
  });
});

describe('sync', () => {
  test('accepts a push request containing every record type', () => {
    expect(v.safeParse(PushRequestSchema, { records: allRecords }).success).toBe(true);
    // AI-draft provenance is device-local: valid on its own schema,
    // but never a sync record.
    expect(v.safeParse(SyncRecordSchema, aiPlanDraftRecord).success).toBe(false);
  });

  test('accepts server wrapper, push response and pull response', () => {
    expect(v.safeParse(ServerRecordSchema, serverSet).success).toBe(true);
    expect(v.safeParse(PushResponseSchema, pushResponse).success).toBe(true);
    expect(v.safeParse(PullResponseSchema, pullResponse).success).toBe(true);
    expect(v.safeParse(PullResponseSchema, { changes: [], nextSequence: 40 }).success).toBe(true);
  });

  test('keeps server-only fields out of client records', () => {
    const sneaked = { ...workout, ownerId, sequence: 7 };
    expect(v.safeParse(PushRequestSchema, { records: [sneaked] }).success).toBe(false);
    expect(v.safeParse(WorkoutSchema, sneaked).success).toBe(false);
  });

  test('caps record version at the Postgres integer maximum', () => {
    expect(v.safeParse(WorkoutSchema, { ...workout, version: 2147483647 }).success).toBe(true);
    expect(v.safeParse(WorkoutSchema, { ...workout, version: 2147483648 }).success).toBe(false);
  });

  test('caps a push batch at the per-transaction record maximum', () => {
    const atCap = Array.from({ length: PUSH_BATCH_MAX_RECORDS }, () => workout);
    const overCap = [...atCap, workout];
    expect(v.safeParse(PushRequestSchema, { records: atCap }).success).toBe(true);
    expect(v.safeParse(PushRequestSchema, { records: overCap }).success).toBe(false);
  });

  test('rejects empty push batches and invalid nested records', () => {
    expect(v.safeParse(PushRequestSchema, { records: [] }).success).toBe(false);
    expect(v.safeParse(PushRequestSchema, { records: [{ nope: true }] }).success).toBe(false);
    expect(v.safeParse(PushRequestSchema, { records: [workout], batchId: 'x' }).success).toBe(false);
  });

  test('rejects a conflict whose serverVersion disagrees with the server record', () => {
    const mismatched = {
      acceptedIds: [],
      accepted: [],
      conflicts: [{ id: setId, serverVersion: 2, serverRecord: serverSet }],
      rejected: [],
    };
    expect(v.safeParse(PushResponseSchema, mismatched).success).toBe(false);
    expect(
      v.safeParse(PushResponseSchema, {
        acceptedIds: [workoutId],
        accepted: [],
        conflicts: [],
        rejected: [],
      }).success,
    ).toBe(false);
  });

  test('rejects out-of-order or duplicate pull sequences', () => {
    expect(
      v.safeParse(PullResponseSchema, {
        changes: [serverSet, serverWorkout],
        nextSequence: 42,
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(PullResponseSchema, {
        changes: [serverWorkout, { ...serverSet, sequence: 41 }],
        nextSequence: 42,
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(PullResponseSchema, { changes: [serverWorkout], nextSequence: 40 }).success,
    ).toBe(false);
  });
});

describe('AI draft', () => {
  test('accepts a valid draft with reps and duration days', () => {
    const parsed = v.safeParse(AIDraftSchema, aiDraft);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.output.days).toHaveLength(2);
      expect(parsed.output.days[0]?.exercises[0]?.targetReps).toBe(8);
    }
  });

  test('rejects malformed drafts whole', () => {
    expect(v.safeParse(AIDraftSchema, { ...aiDraft, days: [] }).success).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: Array.from({ length: 8 }, () => aiDayOne),
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, { ...aiDraft, days: [{ ...aiDayOne, exercises: [] }] }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [{ ...aiDayOne, rationale: '' }],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [
          {
            ...aiDayOne,
            exercises: [{ ...aiDayOne.exercises[0]!, targetReps: null }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [
          {
            ...aiDayOne,
            exercises: [{ ...aiDayOne.exercises[0]!, targetSets: 0 }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [
          {
            ...aiDayOne,
            exercises: [{ ...aiDayOne.exercises[0]!, surprise: true }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(v.safeParse(AIDraftSchema, { ...aiDraft, surprise: true }).success).toBe(false);
    // Caps: targets mirror the routine builder; counts and strings
    // are bounded so a provider cannot return a megabyte draft.
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [
          {
            ...aiDayOne,
            exercises: [{ ...aiDayOne.exercises[0]!, targetSets: 31 }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [
          {
            ...aiDayOne,
            exercises: Array.from({ length: 51 }, () => aiDayOne.exercises[0]!),
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        constraintsClaimed: Array.from({ length: 21 }, () => 'claim'),
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftSchema, {
        ...aiDraft,
        days: [{ ...aiDayOne, rationale: 'x'.repeat(501) }],
      }).success,
    ).toBe(false);
  });
});

describe('AI draft plan request', () => {
  const request = {
    goal: 'Build strength',
    daysPerWeek: 3,
    equipment: ['bodyweight', 'dumbbell'],
    places: ['Home gym'],
    experience: 'beginner',
    constraintsText: 'No barbell.',
    exerciseIds: ['exercise-push-up', 'exercise-squat'],
    recentTrainingSummary: 'Trained push-up twice last week.',
    approvedSummary: 'Trained push-up twice last week.',
  };

  test('accepts a valid request, with or without a per-request user key', () => {
    expect(v.safeParse(AIDraftPlanRequestSchema, request).success).toBe(true);
    // Control characters in a place name are rejected whole.
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, places: ['Home\ngym'] })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, userApiKey: 'k' })
        .success,
    ).toBe(true);
    expect(
      v.safeParse(AIDraftPlanResponseSchema, { draft: aiDraft }).success,
    ).toBe(true);
    expect(
      v.safeParse(AIDraftPlanResponseSchema, { draft: aiDraft, extra: 1 })
        .success,
    ).toBe(false);
  });

  test('rejects unknown fields, owner fields and free-text exercise names', () => {
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, ownerId })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, {
        ...request,
        exerciseNames: ['Push-up'],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, surprise: true })
        .success,
    ).toBe(false);
  });

  test('requires the approved summary to match the inspected summary', () => {
    expect(
      v.safeParse(AIDraftPlanRequestSchema, {
        ...request,
        approvedSummary: 'Something else the user never saw.',
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, {
        ...request,
        recentTrainingSummary: '',
        approvedSummary: '',
      }).success,
    ).toBe(false);
  });

  test('bounds days, equipment, ids and duplicates', () => {
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, daysPerWeek: 0 })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, daysPerWeek: 8 })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, experience: 'pro' })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, { ...request, exerciseIds: [] })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftPlanRequestSchema, {
        ...request,
        exerciseIds: ['exercise-push-up', 'exercise-push-up'],
      }).success,
    ).toBe(false);
  });

  test('consent update and state shapes are strict', () => {
    expect(
      v.safeParse(AIDraftConsentUpdateSchema, { consented: true }).success,
    ).toBe(true);
    expect(
      v.safeParse(AIDraftConsentUpdateSchema, { consented: 'yes' }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftConsentUpdateSchema, {
        consented: true,
        ownerId,
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(AIDraftConsentStateSchema, {
        consented: false,
        grantedAt: null,
        revokedAt: null,
      }).success,
    ).toBe(true);
    expect(
      v.safeParse(AIDraftConsentStateSchema, {
        consented: true,
        grantedAt: '2026-01-01T08:00:00.000Z',
        revokedAt: null,
      }).success,
    ).toBe(true);
    expect(
      v.safeParse(AIDraftConsentStateSchema, {
        consented: true,
        grantedAt: '2026-01-01',
        revokedAt: null,
      }).success,
    ).toBe(false);
  });
});

describe('iso dates', () => {
  test('accepts real calendar dates and timestamps', () => {
    expect(v.safeParse(IsoDateSchema, '2026-02-28').success).toBe(true);
    expect(v.safeParse(IsoDateSchema, '2024-02-29').success).toBe(true);
    expect(v.safeParse(IsoDateTimeSchema, '2026-01-01T08:00:00.000Z').success).toBe(true);
    expect(v.safeParse(IsoDateTimeSchema, '2026-01-01T08:00:00+02:00').success).toBe(true);
  });

  test('rejects impossible dates that a regex alone would admit', () => {
    for (const bad of ['2026-02-31', '2026-02-30', '2023-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00']) {
      expect(v.safeParse(IsoDateSchema, bad).success).toBe(false);
    }
    expect(v.safeParse(WorkoutSchema, { ...workout, date: '2026-02-31' }).success).toBe(false);
  });

  test('rejects impossible timestamps', () => {
    for (const bad of [
      '2026-02-31T08:00:00.000Z',
      '2023-02-29T08:00:00.000Z',
      '2026-01-01T24:00:00.000Z',
      '2026-01-01T08:60:00.000Z',
      '2026-01-01T08:00:60.000Z',
    ]) {
      expect(v.safeParse(IsoDateTimeSchema, bad).success).toBe(false);
    }
    expect(
      v.safeParse(WorkoutSchema, { ...workout, finishedAt: '2026-02-31T09:00:00.000Z' }).success,
    ).toBe(false);
  });
});

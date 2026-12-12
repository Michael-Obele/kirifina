import { describe, expect, test } from 'bun:test';
import type { AIDraft, Workout, WorkoutSet } from '@kirifina/shared';
import {
	buildAIDraftPlanRequest,
	buildRecentTrainingSummary,
	describeAIDraftError,
	draftFromEditable,
	editableDraftFromDraft,
	mapAIDraftToRecords,
	parsePlacesInput,
	validateAIDraft,
	AI_PROVIDER_CATEGORY
} from './draft.ts';
import { ServerClientError } from '../sync/server-client.ts';

const CATALOGUE_IDS = ['exercise-bench-press', 'exercise-squat', 'exercise-plank'];
const NOW = '2026-12-10T08:00:00.000Z';

let idCounter = 0;
function makeId(): string {
	idCounter += 1;
	return '00000000-0000-4000-8000-' + String(idCounter).padStart(12, '0');
}

function validDraft(overrides: Partial<AIDraft> = {}): AIDraft {
	return {
		name: 'Push Pull Legs',
		constraintsClaimed: ['No barbell on Sundays'],
		days: [
			{
				name: 'Push',
				rationale: 'Chest and shoulders first while fresh.',
				exercises: [
					{
						exerciseId: 'exercise-bench-press',
						targetSets: 4,
						targetReps: 8,
						targetDurationSec: null,
						loadGuidance: 'Start light'
					},
					{
						exerciseId: 'exercise-plank',
						targetSets: 3,
						targetReps: null,
						targetDurationSec: 60
					}
				]
			},
			{
				name: 'Legs',
				rationale: 'One compound leg day.',
				exercises: [
					{
						exerciseId: 'exercise-squat',
						targetSets: 3,
						targetReps: 5,
						targetDurationSec: null
					}
				]
			}
		],
		...overrides
	};
}

describe('validateAIDraft', () => {
	test('accepts a valid draft inside the offered catalogue ids', () => {
		const result = validateAIDraft(validDraft(), {
			catalogueIds: CATALOGUE_IDS,
			expectedDaysPerWeek: 2
		});
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.draft.name).toBe('Push Pull Legs');
	});

	test('rejects a draft naming an exercise id that was not sent', () => {
		const draft = validDraft();
		draft.days[0].exercises[0] = { ...draft.days[0].exercises[0], exerciseId: 'exercise-invented' };
		const result = validateAIDraft(draft, {
			catalogueIds: CATALOGUE_IDS,
			expectedDaysPerWeek: 2
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.reason).toBe('unknown_exercise_id');
			expect(result.message).toContain('exercise-invented');
		}
	});

	test('rejects malformed drafts whole', () => {
		const malformedCases: unknown[] = [
			null,
			'not a draft',
			{ name: 'X', days: [{ name: 'D', exercises: [] }], constraintsClaimed: [] },
			{
				name: 'X',
				constraintsClaimed: [],
				days: [
					{
						name: 'D',
						rationale: 'r',
						exercises: [
							{ exerciseId: 'exercise-squat', targetSets: 3, targetReps: null, targetDurationSec: null }
						]
					}
				]
			},
			{
				name: 'X',
				constraintsClaimed: [],
				extraField: true,
				days: [
					{
						name: 'D',
						rationale: 'r',
						exercises: [
							{ exerciseId: 'exercise-squat', targetSets: 3, targetReps: 5, targetDurationSec: null }
						]
					}
				]
			}
		];
		for (const candidate of malformedCases) {
			const result = validateAIDraft(candidate, { catalogueIds: CATALOGUE_IDS });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.reason).toBe('malformed');
		}
	});

	test('rejects the wrong number of days', () => {
		const result = validateAIDraft(validDraft(), {
			catalogueIds: CATALOGUE_IDS,
			expectedDaysPerWeek: 3
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe('day_count');
	});

	test('rejects targets over the routine builder caps', () => {
		const draft = validDraft();
		draft.days[0].exercises[0] = { ...draft.days[0].exercises[0], targetSets: 99 };
		const result = validateAIDraft(draft, { catalogueIds: CATALOGUE_IDS });
		expect(result.ok).toBe(false);
		// The shared schema caps run first now (mirroring the builder
		// caps), so an over-cap target is malformed at that boundary.
		if (!result.ok) expect(result.reason).toBe('malformed');
	});
});

describe('mapAIDraftToRecords', () => {
	test('maps a valid draft to a brand-new routine with provenance', () => {
		idCounter = 0;
		const records = mapAIDraftToRecords(validDraft(), {
			catalogueIds: CATALOGUE_IDS,
			nowIso: NOW,
			makeId
		});
		expect(records.routine.name).toBe('Push Pull Legs');
		expect(records.routine.days).toHaveLength(2);
		expect(records.routine.weeklyTarget).toBe(2);
		expect(records.days.map((day) => day.name)).toEqual(['Push', 'Legs']);
		expect(records.exercises).toHaveLength(3);
		expect(records.exercises[0]).toMatchObject({
			routineDayId: records.days[0].id,
			exerciseId: 'exercise-bench-press',
			order: 0,
			targetSets: 4,
			targetReps: 8,
			loadGuidance: 'Start light'
		});
		expect(records.exercises[1]).toMatchObject({ targetReps: null, targetDurationSec: 60 });
		expect(records.provenance.routineId).toBe(records.routine.id);
		expect(records.provenance.providerCategory).toBe(AI_PROVIDER_CATEGORY);
		// Provenance is minimal local metadata only: no draft text and
		// no goal-derived prompt summary is stored.
		expect(Object.keys(records.provenance).sort()).toEqual(
			['createdAt', 'deletedAt', 'id', 'providerCategory', 'routineId', 'updatedAt', 'version'].sort()
		);
		const ids = [
			records.routine.id,
			...records.days.map((day) => day.id),
			...records.exercises.map((exercise) => exercise.id),
			records.provenance.id
		];
		expect(new Set(ids).size).toBe(ids.length);
	});

	test('throws for an unknown exercise id instead of saving anything', () => {
		const draft = validDraft();
		draft.days[1].exercises[0] = { ...draft.days[1].exercises[0], exerciseId: 'exercise-nope' };
		expect(() =>
			mapAIDraftToRecords(draft, {
				catalogueIds: CATALOGUE_IDS,
				nowIso: NOW,
				makeId
			})
		).toThrow('not in the catalogue ids');
	});
});

describe('editable draft conversion', () => {
	test('maps a draft whose day was removed in preview without the original day count', () => {
		idCounter = 0;
		const oneDay = validDraft({ days: [validDraft().days[0]] });
		const records = mapAIDraftToRecords(oneDay, {
			catalogueIds: CATALOGUE_IDS,
			nowIso: NOW,
			makeId
		});
		expect(records.routine.days).toHaveLength(1);
		expect(records.routine.weeklyTarget).toBe(1);
	});

	test('round-trips a valid draft through the editable model', () => {
		const editable = editableDraftFromDraft(validDraft());
		const uids = [
			...editable.days.map((day) => day.uid),
			...editable.days.flatMap((day) => day.exercises.map((exercise) => exercise.uid))
		];
		expect(uids.every((uid) => uid.length > 0)).toBe(true);
		expect(new Set(uids).size).toBe(uids.length);
		expect(editable.days[0].exercises[1].targetReps).toBe('');
		expect(editable.days[0].exercises[1].targetDurationSec).toBe('60');
		const converted = draftFromEditable(editable);
		expect(converted.ok).toBe(true);
		if (converted.ok) {
			expect(converted.draft.days[0].exercises[0].loadGuidance).toBe('Start light');
			expect(converted.draft.days[0].exercises[1].targetDurationSec).toBe(60);
			expect(converted.draft.constraintsClaimed).toEqual(['No barbell on Sundays']);
		}
	});

	test('rejects blank targets and a missing reps-or-duration', () => {
		const editable = editableDraftFromDraft(validDraft());
		editable.days[0].exercises[0].targetSets = '';
		editable.days[0].exercises[1].targetDurationSec = '';
		const converted = draftFromEditable(editable);
		expect(converted.ok).toBe(false);
		if (!converted.ok) {
			expect(converted.errors.join(' ')).toContain('target sets');
			expect(converted.errors.join(' ')).toContain('target reps or a target duration');
		}
	});

	test('rejects a day left with no exercises', () => {
		const editable = editableDraftFromDraft(validDraft());
		editable.days[1].exercises = [];
		const converted = draftFromEditable(editable);
		expect(converted.ok).toBe(false);
		if (!converted.ok) expect(converted.errors.join(' ')).toContain('at least one exercise');
	});
});

describe('buildAIDraftPlanRequest', () => {
	test('sends the full offered id set and approves the exact inspected summary', () => {
		const summary = 'Recent training: 2 days.';
		const request = buildAIDraftPlanRequest({
			goal: '  Get stronger ',
			daysPerWeek: 3,
			equipment: ['barbell', 'barbell', 'bench'],
			places: ['Home gym'],
			experience: 'intermediate',
			constraintsText: 'Bad left knee',
			catalogueIds: [...CATALOGUE_IDS, 'exercise-squat'],
			recentTrainingSummary: summary
		});
		expect(request.goal).toBe('Get stronger');
		expect(request.exerciseIds).toEqual(CATALOGUE_IDS);
		expect(request.approvedSummary).toBe(summary);
		expect(request.recentTrainingSummary).toBe(summary);
		expect(request.equipment).toEqual(['barbell', 'bench']);
		expect(request.userApiKey).toBeUndefined();
	});

	test('builds a BYOK request with the trimmed per-request key only', () => {
		const summary = 'Recent training: 2 days.';
		const request = buildAIDraftPlanRequest({
			goal: 'Get stronger',
			daysPerWeek: 2,
			equipment: [],
			places: [],
			experience: 'beginner',
			constraintsText: '',
			catalogueIds: CATALOGUE_IDS,
			recentTrainingSummary: summary,
			userApiKey: '  user-key-123  '
		});
		expect(request.userApiKey).toBe('user-key-123');
	});

	test('parsePlacesInput trims, drops blanks and de-duplicates', () => {
		expect(parsePlacesInput(' Home gym, Gym , ,Home gym, Park ')).toEqual([
			'Home gym',
			'Gym',
			'Park'
		]);
	});
});

function workoutFixture(id: string, date: string, finishedAt: string | null): Workout {
	return {
		id,
		version: 1,
		createdAt: date + 'T08:00:00.000Z',
		updatedAt: date + 'T08:00:00.000Z',
		deletedAt: null,
		date,
		title: 'Session',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: 'private notes must never appear in a summary',
		finishedAt
	};
}

function setFixture(
	id: string,
	workoutId: string,
	exerciseId: string,
	overrides: Partial<WorkoutSet> = {}
): WorkoutSet {
	return {
		id,
		version: 1,
		createdAt: '2026-12-01T09:00:00.000Z',
		updatedAt: '2026-12-01T09:00:00.000Z',
		deletedAt: null,
		workoutId,
		exerciseId,
		order: 0,
		setType: 'working',
		reps: 8,
		loadKg: 60,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: true,
		...overrides
	};
}

describe('buildRecentTrainingSummary', () => {
	const names = new Map([
		['exercise-bench-press', 'Bench Press'],
		['exercise-squat', 'Squat']
	]);
	const exerciseName = (id: string) => names.get(id) ?? id;

	test('summarizes finished, completed training inside the window only', () => {
		const workouts = [
			workoutFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-12-08', '2026-12-08T10:00:00.000Z'),
			workoutFixture('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2026-12-09', null),
			workoutFixture('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '2026-10-01', '2026-10-01T10:00:00.000Z')
		];
		const sets = [
			setFixture('dddddddd-dddd-4ddd-8ddd-dddddddddddd', workouts[0].id, 'exercise-bench-press'),
			setFixture('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', workouts[0].id, 'exercise-bench-press', {
				order: 1,
				loadKg: 65,
				reps: 6
			}),
			setFixture('ffffffff-ffff-4fff-8fff-ffffffffffff', workouts[0].id, 'exercise-squat', {
				completed: false
			}),
			setFixture('11111111-1111-4111-8111-111111111111', workouts[1].id, 'exercise-squat'),
			setFixture('22222222-2222-4222-8222-222222222222', workouts[2].id, 'exercise-squat')
		];
		const summary = buildRecentTrainingSummary({
			workouts,
			sets,
			exerciseName,
			today: '2026-12-10'
		});
		expect(summary).toContain('Bench Press');
		expect(summary).toContain('65 kg x 6 reps');
		expect(summary).toContain('2 completed sets');
		expect(summary).not.toContain('Squat');
		expect(summary).not.toContain('private notes');
	});

	test('states plainly when there is no recent training', () => {
		const summary = buildRecentTrainingSummary({
			workouts: [],
			sets: [],
			exerciseName,
			today: '2026-12-10'
		});
		expect(summary).toContain('No finished workouts');
	});

	test('never exceeds the shared summary length cap', () => {
		const workouts = [workoutFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-12-08', '2026-12-08T10:00:00.000Z')];
		const sets: WorkoutSet[] = [];
		for (let index = 0; index < 80; index += 1) {
			sets.push(
				setFixture(
					'00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
					workouts[0].id,
					'exercise-' + index,
					{ order: index }
				)
			);
		}
		const summary = buildRecentTrainingSummary({
			workouts,
			sets,
			exerciseName: (id) => 'Exercise ' + id + ' with a fairly long catalogue name',
			today: '2026-12-10'
		});
		expect(summary.length).toBeLessThanOrEqual(4000);
		expect(summary).toContain('omitted');
	});
});

describe('describeAIDraftError', () => {
	test('maps every structured server code to its own kind', () => {
		const cases: Array<[string, string]> = [
			['ai_consent_required', 'consent_required'],
			['ai_disabled', 'ai_disabled'],
			['ai_not_configured', 'not_configured'],
			['ai_rate_limited', 'rate_limited'],
			['ai_refused', 'refused'],
			['ai_timeout', 'timeout'],
			['timeout', 'timeout'],
			['ai_provider_error', 'provider_error'],
			['ai_invalid_output', 'invalid_output'],
			['invalid_response', 'invalid_output'],
			['validation_failed', 'validation'],
			['unreachable', 'offline']
		];
		for (const [code, kind] of cases) {
			const described = describeAIDraftError(
				new ServerClientError('Server words.', { code, status: 503, unreachable: code === 'unreachable' })
			);
			expect(described.kind).toBe(kind);
			expect(described.message).toContain('manual');
		}
	});

	test('maps a 401 to sign-in expired and unknown failures generically', () => {
		expect(
			describeAIDraftError(new ServerClientError('nope', { code: 'unauthorized', status: 401 })).kind
		).toBe('unauthorized');
		const unknown = describeAIDraftError(new Error('boom'));
		expect(unknown.kind).toBe('unknown');
		expect(unknown.message).toContain('boom');
	});
});
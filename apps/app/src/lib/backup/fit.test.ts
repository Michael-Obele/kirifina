import { describe, expect, test } from 'bun:test';
import FitParser from 'fit-file-parser';
import type { Workout, WorkoutSet } from '@kirifina/shared';
import { encodeWorkoutFit, finishedWorkouts, fitCrc16, workoutDurationSec } from './fit';

function uuid(n: number): string {
	return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

function meta(n: number, at = '2026-12-02T10:00:00.000Z') {
	return { id: uuid(n), version: 1, createdAt: at, updatedAt: at, deletedAt: null };
}

function fixtureWorkout(): Workout {
	return {
		...meta(7),
		date: '2026-12-02',
		title: 'Push day',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: '2026-12-02T11:00:00.000Z'
	};
}

function setBase(n: number, order: number, exerciseId: string, at: string): WorkoutSet {
	return {
		...meta(n, at),
		workoutId: uuid(7),
		exerciseId,
		order,
		setType: 'working',
		reps: null,
		loadKg: null,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: true
	};
}

function fixtureSets(): WorkoutSet[] {
	return [
		{
			...setBase(8, 0, 'bench-press', '2026-12-02T10:02:00.000Z'),
			setType: 'warmup',
			reps: 10,
			loadKg: 40,
			restSec: 60
		},
		{
			...setBase(9, 1, 'bench-press', '2026-12-02T10:05:00.000Z'),
			reps: 8,
			loadKg: 60,
			rpe: 8,
			rir: 2,
			restSec: 90
		},
		{
			...setBase(10, 2, 'plank', '2026-12-02T10:20:00.000Z'),
			durationSec: 45
		},
		{
			...setBase(11, 3, 'bench-press', '2026-12-02T10:25:00.000Z'),
			reps: 8,
			loadKg: 62.5,
			completed: false
		}
	];
}

function isoOf(value: unknown): string {
	return value instanceof Date ? value.toISOString() : String(value);
}

async function parseFit(bytes: Uint8Array) {
	const parser = new FitParser({ force: false, strict: true });
	const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
	return parser.parseAsync(buffer as ArrayBuffer);
}

describe('FIT export', () => {
	test('parses back with the expected sets, loads and session duration', async () => {
		const workout = fixtureWorkout();
		const sets = fixtureSets();
		const bytes = encodeWorkoutFit(workout, sets, {
			'bench-press': 'Bench Press',
			plank: 'Plank'
		});
		expect(Array.from(bytes.slice(8, 12))).toEqual([0x2e, 0x46, 0x49, 0x54]);
		const parsed = await parseFit(bytes);
		const messages = parsed.messages as Record<string, Array<Record<string, unknown>>>;
		expect(messages.file_id[0].type).toBe('activity');
		expect(messages.file_id[0].product_name).toBe('Kirifina');
		expect(messages.workout[0].wkt_name).toBe('Push day');
		expect(messages.workout[0].sport).toBe('fitness_equipment');
		expect(messages.workout[0].num_valid_steps).toBe(3);
		const steps = messages.workout_step;
		expect(steps).toHaveLength(3);
		expect(steps[0].wkt_step_name).toBe('Bench Press set 1');
		expect(steps[0].duration_type).toBe('reps');
		expect(steps[0].duration_value).toBe(10);
		expect(steps[0].intensity).toBe('warmup');
		expect(steps[0].exercise_weight).toBe(40);
		expect(steps[1].wkt_step_name).toBe('Bench Press set 2');
		expect(steps[1].duration_value).toBe(8);
		expect(steps[1].exercise_weight).toBe(60);
		expect(steps[2].wkt_step_name).toBe('Plank set 1');
		expect(steps[2].duration_type).toBe('time');
		expect(steps[2].duration_value).toBe(45000);
		const session = messages.session[0];
		expect(session.sport).toBe('fitness_equipment');
		expect(session.sub_sport).toBe('strength_training');
		expect(session.total_elapsed_time).toBe(3600);
		expect(session.total_timer_time).toBe(3600);
		expect(isoOf(session.start_time)).toBe('2026-12-02T10:00:00.000Z');
		expect(isoOf(session.timestamp)).toBe('2026-12-02T11:00:00.000Z');
		expect(messages.event).toHaveLength(2);
		expect(messages.activity[0].total_timer_time).toBe(3600);
	});

	test('duration falls back to set durations plus rests without timestamps', () => {
		const workout = { ...fixtureWorkout(), createdAt: 'not-a-date', updatedAt: 'not-a-date' };
		const sets = fixtureSets();
		expect(workoutDurationSec(workout, sets)).toBe(45 + 60 + 90);
	});

	test('an unfinished workout cannot be encoded', () => {
		const workout = { ...fixtureWorkout(), finishedAt: null };
		expect(() => encodeWorkoutFit(workout, fixtureSets())).toThrow('finished workout');
	});

	test('finishedWorkouts keeps only finished sessions, newest first', () => {
		const finished = fixtureWorkout();
		const open: Workout = { ...fixtureWorkout(), id: uuid(30), finishedAt: null };
		const older: Workout = {
			...fixtureWorkout(),
			id: uuid(31),
			date: '2026-12-01',
			finishedAt: '2026-12-01T11:00:00.000Z'
		};
		const result = finishedWorkouts([open, older, finished]);
		expect(result.map((workout) => workout.id)).toEqual([uuid(7), uuid(31)]);
	});

	test('CRC is the FIT CRC-16 of the header prefix', () => {
		expect(fitCrc16(new Uint8Array([14, 0x20, 0xc4, 0x52, 0x9a, 0x01, 0, 0, 0x2e, 0x46, 0x49, 0x54]))).toBe(
			0xdca4
		);
	});
});

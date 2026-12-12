import { describe, expect, test } from 'bun:test';
import type { CustomExercise, Workout } from '@kirifina/shared';
import { loadCatalogue } from '../catalogue/data';
import { parseCsv } from './csv';
import { detectImportAdapter, getImportAdapter, IMPORT_ADAPTERS } from './registry';
import { applyImport, countImportConflicts, type ExistingImportIds, type ImportWriter } from './apply';
import { ImportBuilder, parseNumberCell, parseSourceDateTime, slugify } from './builder';
import type { BuilderRow, ImportContext, ImportFileInput } from './types';

/**
 * Fixture tests (M5-T1). Every file below is SYNTHETIC, written from
 * the documented export shape named in its comment. Hevy, Strong and
 * Lyfta are additionally verified against real exports in
 * real-fixtures.test.ts (gitignored /.fixtures/, skipped when absent);
 * the other adapters are synthetic-only until a real file arrives.
 * See docs/evidence/m5/importers.md.
 */

function ctx(overrides: Partial<ImportContext> = {}): ImportContext {
	return {
		catalogue: loadCatalogue(),
		existingCustomExercises: [],
		weightUnitDefault: 'kg',
		today: '2026-12-10',
		nowIso: '2026-12-10T08:00:00.000Z',
		...overrides
	};
}

function file(name: string, text: string): ImportFileInput {
	return { name, text };
}

const HEVY_CSV = [
	'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_lbs,reps,distance_miles,duration_seconds,rpe',
	'Push Day,"28 Mar 2025, 17:29","28 Mar 2025, 18:29",Felt strong,Bench Press,,Touch and go,0,warmup,44,8,,0,',
	'Push Day,"28 Mar 2025, 17:29","28 Mar 2025, 18:29",Felt strong,Bench Press,,Touch and go,1,normal,100,8,,0,8',
	'Push Day,"28 Mar 2025, 17:29","28 Mar 2025, 18:29",Felt strong,Bench Press,,,2,normal,100,8,,0,',
	'Push Day,"28 Mar 2025, 17:29","28 Mar 2025, 18:29",Felt strong,Plank,,,0,normal,,,,60,',
	'Leg Day,"29 Mar 2025, 09:00","29 Mar 2025, 10:00",,Squat,,,0,normal,60,5,,0,',
	'Leg Day,"29 Mar 2025, 09:00","29 Mar 2025, 10:00",,Squat,,,1,normal,60,5,,0,',
	'Bad Day,not a date,, ,Squat,,,0,normal,60,5,,0,',
	'Run Day,"30 Mar 2025, 08:00","30 Mar 2025, 08:20",,Running,,,0,normal,,,3.1,0,',
	''
].join('\n');

const STRONG_CSV = [
	'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
	'2025-03-28 17:29:00,Push Day,1h 9m,Bench Press (Barbell),W1,20,8,0,0,Warmup note,Great session,7',
	'2025-03-28 17:29:00,Push Day,1h 9m,Bench Press (Barbell),1,60,8,0,0,,Great session,',
	'2025-03-28 17:29:00,Push Day,1h 9m,Bench Press (Barbell),2,60,8,0,0,,Great session,',
	'2025-03-28 17:29:00,Push Day,1h 9m,Bench Press (Barbell),Rest Timer,,,,90,,',
	'2025-03-28 17:29:00,Push Day,1h 9m,Squat,1,80,5,0,0,,,',
	''
].join('\n');

const LYFTA_CSV = [
	'Date,Workout Name,Exercise,Set,Weight (kg),Reps,Set Type',
	'2026-10-12,Legs and bench,Barbell Squat,1,60,8,Warmup',
	'2026-10-12,Legs and bench,Barbell Squat,2,80,5,Normal',
	'2026-10-12,Legs and bench,Lever Leg Extension,1,25,12,Normal',
	''
].join('\n');

const LIFTOSAUR_CSV = [
	'Workout DateTime,Program,Day Name,Exercise,Is Warmup Set?,Required Reps,Completed Reps,Is AMRAP?,Required RPE,Completed RPE,Log RPE?,Required Weight Value,Required Weight Unit,Completed Weight Value,Completed Weight Unit,Ask Weight?,Completed Reps Time,Target Muscles,Synergist Muscles,Notes',
	['2026-03-01T10:00:00Z','Push Pull','Bench Day','Bench Press','0','8','8','0','','8','1','','','100','lb','0','','Chest','Triceps','Solid set'].join(','),
	['2026-03-01T10:00:00Z','Push Pull','Bench Day','Bench Press','1','5','5','0','','','','','','60','kg','0','','Chest','Triceps',''].join(','),
	['2026-03-01T10:00:00Z','Push Pull','Bench Day','Plank','0','','','','','','','','','','','0','60','Core','','Timed hold'].join(','),
	''
].join('\n');

const JEFIT_CSV = [
	'### WORKOUT SESSIONS ###',
	'_id,mydate,starttime,starttimie,total_time',
	'1,2023-01-15,1673798400,,3600',
	'2,2023-01-17,1673971200,,1800',
	'###########################',
	'',
	'### EXERCISE LOGS ###',
	'belongsession,ename,logs',
	'1,Barbell Bench Press,"100x5,100x5,102.5x3"',
	'1,Barbell Squat,"120x5,bad-token,120x3"',
	'2,Deadlift,"150x5"',
	'###########################',
	''
].join('\n');

const STRONGLIFTS_CSV = [
	'Date,Workout,Exercise,Set 1 (Reps),Set 1 (KG),Set 2 (Reps),Set 2 (KG),Set 3 (Reps),Set 3 (KG),Notes',
	'2026/01/05,Workout A,Squat,5,60,5,60,0,65,',
	'2026/01/05,Workout A,Bench Press,5,40,5,40,5,40,First note',
	'2026/01/07,Workout B,Squat,5,62.5,5,62.5,5,62.5,',
	''
].join('\n');

const FITNOTES_CSV = [
	'Date,Exercise,Category,Weight,Weight Unit,Reps,Distance,Distance Unit,Time,Comment',
	'15-02-2021,Flat Dumbbell Bench Press,Chest,20,kg,12,,,,',
	'15-02-2021,Overhead Press,Shoulders,30,kg,8,,,,',
	'16-02-2021,Plank,Abs,0,kg,,,,00:01:00,',
	''
].join('\n');

const OPENGYM_CSV = [
	'date,exercise,weight kg,reps,workout name',
	'2026-08-21,Squat,120,5,Leg Day',
	'2026-08-21,Squat,125,4,Leg Day',
	''
].join('\n');

describe('registry and detection', () => {
	test('eight adapters; Hevy, Strong and Lyfta verified against real exports', () => {
		expect(IMPORT_ADAPTERS.map((adapter) => adapter.id)).toEqual([
			'jefit', 'stronglifts', 'liftosaur', 'hevy', 'fitnotes', 'strong', 'lyfta', 'opengym'
		]);
		const verified = IMPORT_ADAPTERS.filter((adapter) => adapter.verifiedAgainstRealExport)
			.map((adapter) => adapter.id)
			.sort();
		expect(verified).toEqual(['hevy', 'lyfta', 'strong']);
	});

	test('each synthetic fixture detects as its own source', () => {
		expect(detectImportAdapter(file('workout_data.csv', HEVY_CSV))?.id).toBe('hevy');
		expect(detectImportAdapter(file('strong.csv', STRONG_CSV))?.id).toBe('strong');
		expect(detectImportAdapter(file('lyfta.csv', LYFTA_CSV))?.id).toBe('lyfta');
		expect(detectImportAdapter(file('liftosaur.csv', LIFTOSAUR_CSV))?.id).toBe('liftosaur');
		expect(detectImportAdapter(file('jefit.csv', JEFIT_CSV))?.id).toBe('jefit');
		expect(detectImportAdapter(file('stronglifts.csv', STRONGLIFTS_CSV))?.id).toBe('stronglifts');
		expect(detectImportAdapter(file('FitNotes_Export.csv', FITNOTES_CSV))?.id).toBe('fitnotes');
		expect(detectImportAdapter(file('opengym.csv', OPENGYM_CSV))?.id).toBe('opengym');
	});

	test('an unknown CSV detects as nothing, and a wrong manual adapter refuses', () => {
		expect(detectImportAdapter(file('mystery.csv', 'foo,bar\n1,2\n'))).toBeNull();
		expect(() => getImportAdapter('hevy')?.parse(file('strong.csv', STRONG_CSV), ctx())).toThrow('Hevy');
	});

	test('csv reader handles quoted commas and a semicolon delimiter', () => {
		const table = parseCsv('a;b\n"x;y";2\n');
		expect(table.delimiter).toBe(';');
		expect(table.rows[0].fields['a']).toBe('x;y');
		const semicolonStronglifts = STRONGLIFTS_CSV.split(',').join(';');
		const parsed = getImportAdapter('stronglifts')?.parse(
			file('stronglifts.csv', semicolonStronglifts),
			ctx()
		);
		expect(parsed?.report.sets).toBe(8);
	});
});

describe('hevy adapter (synthetic fixture)', () => {
	test('known file gives known records, conversions, and skip reasons', () => {
		const adapter = getImportAdapter('hevy');
		const result = adapter?.parse(file('workout_data.csv', HEVY_CSV), ctx());
		expect(result).toBeDefined();
		if (result === undefined) return;
		expect(result.report.workouts).toBe(2);
		expect(result.report.sets).toBe(6);
		expect(result.report.customExercises).toBe(0);
		expect(result.report.imported).toBe(8);
		expect(result.report.skipped).toHaveLength(2);
		expect(result.report.skipped[0].row).toBe(8);
		expect(result.report.skipped[0].reason).toContain('could not be read');
		expect(result.report.skipped[1].row).toBe(9);
		expect(result.report.skipped[1].reason).toContain('Distance-only');

		const push = result.records.workouts.find((workout) => workout.title === 'Push Day');
		expect(push?.date).toBe('2025-03-28');
		expect(push?.finishedAt).toBe('2025-03-28T18:29:00.000Z');
		expect(push?.notes).toContain('Imported from Hevy');
		expect(push?.notes).toContain('Imported from Hevy on 2026-12-10.');
		expect(push?.notes).not.toContain('Unverified against a real export');
		expect(push?.notes).toContain('Felt strong');
		expect(push?.notes).toContain('Bench Press: Touch and go');

		const pushSets = result.records.sets.filter((set) => set.workoutId === push?.id);
		expect(pushSets).toHaveLength(4);
		expect(pushSets[0].setType).toBe('warmup');
		expect(pushSets[0].loadKg).toBe(19.958);
		expect(pushSets[1].loadKg).toBe(45.359);
		expect(pushSets[1].rpe).toBe(8);
		expect(pushSets[1].exerciseId).toBe('exercise-bench-press');
		expect(pushSets[3].durationSec).toBe(60);
		expect(pushSets[3].reps).toBeNull();

		expect(result.specimens[0]).toEqual({
			date: '2025-03-28',
			title: 'Push Day',
			exerciseCount: 2,
			setCount: 4
		});
	});

	test('ids are deterministic: the same file parses to the same ids', () => {
		const adapter = getImportAdapter('hevy');
		const first = adapter?.parse(file('workout_data.csv', HEVY_CSV), ctx());
		const second = adapter?.parse(file('workout_data.csv', HEVY_CSV), ctx());
		expect(second?.records.workouts.map((workout) => workout.id)).toEqual(
			first?.records.workouts.map((workout) => workout.id)
		);
		expect(second?.records.sets.map((set) => set.id)).toEqual(
			first?.records.sets.map((set) => set.id)
		);
	});
});

describe('strong adapter (synthetic fixture)', () => {
	test('warmup letters, rest timer seconds, and plain-weight kilograms', () => {
		const result = getImportAdapter('strong')?.parse(file('strong.csv', STRONG_CSV), ctx());
		expect(result?.report.workouts).toBe(1);
		expect(result?.report.sets).toBe(4);
		expect(result?.report.skipped).toHaveLength(0);
		const workout = result?.records.workouts[0];
		const sets = result?.records.sets ?? [];
		expect(sets[0].setType).toBe('warmup');
		expect(sets[0].rpe).toBe(7);
		expect(sets[0].exerciseId).toBe('exercise-bench-press');
		expect(sets[1].loadKg).toBe(60);
		expect(sets[2].restSec).toBe(90);
		expect(sets[3].exerciseId).toBe('exercise-squat');
		expect(workout?.notes).toContain('Great session');
		expect(result?.report.notes.join(' ')).toContain('no weight unit');
	});

	test('the chosen default unit applies to plain Weight values', () => {
		const result = getImportAdapter('strong')?.parse(
			file('strong.csv', STRONG_CSV),
			ctx({ weightUnitDefault: 'lb' })
		);
		expect(result?.records.sets[1].loadKg).toBe(27.216);
	});
});
describe('lyfta adapter (synthetic fixture)', () => {
	test('documented shape maps, leading equipment strips, unknown becomes custom', () => {
		const result = getImportAdapter('lyfta')?.parse(file('lyfta.csv', LYFTA_CSV), ctx());
		expect(result?.report.workouts).toBe(1);
		expect(result?.report.sets).toBe(3);
		expect(result?.report.customExercises).toBe(1);
		expect(result?.records.sets[0].setType).toBe('warmup');
		expect(result?.records.sets[0].exerciseId).toBe('exercise-squat');
		const custom = result?.records.customExercises[0];
		expect(custom?.slug).toBe('lever-leg-extension');
		expect(result?.records.sets[2].exerciseId).toBe('lever-leg-extension');
	});
});

describe('liftosaur adapter (synthetic fixture)', () => {
	test('completed values win, warmup flag and timed sets map', () => {
		const result = getImportAdapter('liftosaur')?.parse(file('liftosaur.csv', LIFTOSAUR_CSV), ctx());
		expect(result?.report.workouts).toBe(1);
		expect(result?.report.sets).toBe(3);
		expect(result?.records.workouts[0].title).toBe('Bench Day');
		const sets = result?.records.sets ?? [];
		expect(sets[0].loadKg).toBe(45.359);
		expect(sets[0].rpe).toBe(8);
		expect(sets[1].setType).toBe('warmup');
		expect(sets[1].loadKg).toBe(60);
		expect(sets[2].durationSec).toBe(60);
		expect(sets[2].reps).toBeNull();
	});

	test('a JSON backup is refused with instructions, not guessed at', () => {
		expect(() =>
			getImportAdapter('liftosaur')?.parse(file('liftosaur.json', '{"history":[]}'), ctx())
		).toThrow('Export history to CSV');
	});
});

describe('jefit adapter (synthetic fixture)', () => {
	test('sections join, packed sets unpack, a bad token skips one set', () => {
		const result = getImportAdapter('jefit')?.parse(file('jefit.csv', JEFIT_CSV), ctx());
		expect(result?.report.workouts).toBe(2);
		expect(result?.report.sets).toBe(6);
		expect(result?.report.skipped).toHaveLength(1);
		expect(result?.report.skipped[0].row).toBe(10);
		expect(result?.report.skipped[0].reason).toContain('bad-token');
		const sets = result?.records.sets ?? [];
		expect(sets[0].loadKg).toBe(100);
		expect(sets[2].loadKg).toBe(102.5);
		expect(sets[3].exerciseId).toBe('exercise-squat');
	});
});

describe('stronglifts adapter (synthetic fixture)', () => {
	test('paired set columns pivot, 0-rep sets skip, A/B stay separate', () => {
		const result = getImportAdapter('stronglifts')?.parse(
			file('stronglifts.csv', STRONGLIFTS_CSV),
			ctx()
		);
		expect(result?.report.workouts).toBe(2);
		expect(result?.report.sets).toBe(8);
		expect(result?.report.skipped).toHaveLength(1);
		expect(result?.report.skipped[0].reason).toContain('0 reps');
		const workoutA = result?.records.workouts.find((workout) => workout.title === 'Workout A');
		expect(workoutA?.notes).toContain('Bench Press: First note');
	});
});

describe('fitnotes adapter (synthetic fixture)', () => {
	test('android dialect: dd-mm-yyyy dates, category hint, timed sets', () => {
		const result = getImportAdapter('fitnotes')?.parse(file('FitNotes_Export.csv', FITNOTES_CSV), ctx());
		expect(result?.report.workouts).toBe(2);
		expect(result?.report.sets).toBe(3);
		expect(result?.records.workouts[0].date).toBe('2021-02-15');
		const sets = result?.records.sets ?? [];
		expect(sets[1].exerciseId).toBe('exercise-overhead-press');
		expect(sets[2].durationSec).toBe(60);
		const custom = result?.records.customExercises.find(
			(record) => record.slug === 'flat-dumbbell-bench-press'
		);
		expect(custom).toBeDefined();
		expect(custom?.primaryMuscles).toEqual(['chest']);
		expect(custom?.equipment).toBe('dumbbell');
	});
});

describe('opengym csv adapter (synthetic fixture)', () => {
	test('generic headers map through the CSV branch', () => {
		const result = getImportAdapter('opengym')?.parse(file('opengym.csv', OPENGYM_CSV), ctx());
		expect(result?.report.workouts).toBe(1);
		expect(result?.report.sets).toBe(2);
		expect(result?.report.notes.join(' ')).toContain('CSV mapping');
		expect(getImportAdapter('opengym')?.instructions).toContain('one row per set');
	});
});

function emptyExisting(): ExistingImportIds {
	return {
		workoutIds: new Set(),
		setIds: new Set(),
		customIds: new Set(),
		customIdBySlug: new Map()
	};
}

function counterIds(): () => string {
	let counter = 9000;
	return () => {
		counter += 1;
		return '00000000-0000-4000-8000-' + String(counter).padStart(12, '0');
	};
}

function memoryWriter(seedWorkouts: Workout[] = []) {
	const workouts = new Map<string, Workout>(seedWorkouts.map((workout) => [workout.id, workout]));
	const setStore = new Map<string, unknown>();
	const customs = new Map<string, CustomExercise>();
	const writer: ImportWriter = {
		async putCustomExercise(record) {
			customs.set(record.id, record);
		},
		async putWorkout(record) {
			workouts.set(record.id, record);
		},
		async putSet(record) {
			setStore.set(record.id, record);
		}
	};
	return { writer, workouts, setStore, customs };
}

describe('apply: collisions, validation, reuse', () => {
	test('a colliding workout id becomes a new record; the existing one is untouched', async () => {
		const parsed = getImportAdapter('lyfta')?.parse(file('lyfta.csv', LYFTA_CSV), ctx());
		expect(parsed).toBeDefined();
		if (parsed === undefined) return;
		const original = parsed.records.workouts[0];
		const existingRecord: Workout = { ...original, title: 'Already here' };
		const memory = memoryWriter([existingRecord]);
		const existing: ExistingImportIds = {
			...emptyExisting(),
			workoutIds: new Set([original.id])
		};
		expect(countImportConflicts(parsed.records, existing)).toBe(1);
		const report = await applyImport(parsed.records, existing, memory.writer, { newId: counterIds() });
		expect(report.written.workouts).toBe(1);
		expect(report.remappedIds).toBeGreaterThanOrEqual(1);
		expect(memory.workouts.get(original.id)?.title).toBe('Already here');
		const written = [...memory.workouts.values()].find((workout) => workout.title === original.title);
		expect(written).toBeDefined();
		expect(written?.id).not.toBe(original.id);
		for (const setRecord of memory.setStore.values()) {
			expect((setRecord as { workoutId: string }).workoutId).toBe(written?.id);
		}
	});

	test('an existing custom slug is reused, not duplicated', async () => {
		const parsed = getImportAdapter('lyfta')?.parse(file('lyfta.csv', LYFTA_CSV), ctx());
		if (parsed === undefined) return;
		const memory = memoryWriter();
		const existing: ExistingImportIds = {
			...emptyExisting(),
			customIdBySlug: new Map([['lever-leg-extension', '00000000-0000-4000-8000-000000000777']])
		};
		const report = await applyImport(parsed.records, existing, memory.writer, { newId: counterIds() });
		expect(report.reusedCustomExercises).toBe(1);
		expect(report.written.customExercises).toBe(0);
	});

	test('a set failing its shared schema is skipped with a reason, never partially merged', async () => {
		const parsed = getImportAdapter('lyfta')?.parse(file('lyfta.csv', LYFTA_CSV), ctx());
		if (parsed === undefined) return;
		const broken = {
			...parsed.records,
			sets: parsed.records.sets.map((setRecord, index) =>
				index === 0 ? ({ ...setRecord, reps: -3 } as typeof setRecord) : setRecord
			)
		};
		const memory = memoryWriter();
		const report = await applyImport(broken, emptyExisting(), memory.writer);
		expect(report.written.workouts).toBe(1);
		expect(report.written.sets).toBe(2);
		expect(report.skipped.some((entry) => entry.reason.includes('failed its check'))).toBe(true);
	});

	test('a workout that cannot be written takes its sets down with a reason', async () => {
		const parsed = getImportAdapter('lyfta')?.parse(file('lyfta.csv', LYFTA_CSV), ctx());
		if (parsed === undefined) return;
		const memory = memoryWriter();
		const failingWriter: ImportWriter = {
			...memory.writer,
			async putWorkout() {
				throw new Error('disk full (simulated)');
			}
		};
		const report = await applyImport(parsed.records, emptyExisting(), failingWriter);
		expect(report.written.workouts).toBe(0);
		expect(report.written.sets).toBe(0);
		expect(report.failures).toHaveLength(1);
		expect(report.skipped.length).toBe(parsed.records.sets.length);
	});
});

describe('round-1 parsing hardening', () => {
	test('strict decimal parsing: decimal comma is not thousands, hex/exponent rejected', () => {
		expect(parseNumberCell('12,5')).toEqual({ ok: true, value: 12.5 });
		expect(parseNumberCell('1,234.5')).toEqual({ ok: true, value: 1234.5 });
		expect(parseNumberCell('1.234,5')).toEqual({ ok: true, value: 1234.5 });
		expect(parseNumberCell('62.5')).toEqual({ ok: true, value: 62.5 });
		expect(parseNumberCell('0x10').ok).toBe(false);
		expect(parseNumberCell('1e3').ok).toBe(false);
		expect(parseNumberCell('12,34,567').ok).toBe(false);
	});

	test('unicode slugs keep distinct non-latin names distinct', () => {
		expect(slugify('Café Press')).toBe('cafe-press');
		const a = slugify('Присед со штангой');
		const b = slugify('Жим лёжа');
		expect(a).not.toBe(b);
		expect(a).not.toBe('exercise');
		expect(slugify('💪')).not.toBe(slugify('🏋️'));
	});

	test('explicit date order decides ambiguous numeric dates and flags them', () => {
		const dayFirst = parseSourceDateTime('03/04/2026', 'day-first');
		const monthFirst = parseSourceDateTime('03/04/2026', { dateOrder: 'month-first' });
		expect(dayFirst?.date).toBe('2026-04-03');
		expect(monthFirst?.date).toBe('2026-03-04');
		expect(dayFirst?.ambiguous).toBe(true);
		expect(monthFirst?.ambiguous).toBe(true);
		const forced = parseSourceDateTime('28/03/2026', 'day-first');
		expect(forced?.date).toBe('2026-03-28');
		expect(forced?.ambiguous).toBeUndefined();
	});

	test('month-name dates read both orders, with AM/PM hours (real Hevy US locale)', () => {
		const monthFirst = parseSourceDateTime('Oct 13, 2026, 9:50 PM', 'day-first');
		expect(monthFirst?.date).toBe('2026-10-13');
		expect(monthFirst?.iso).toBe('2026-10-13T21:50:00.000Z');
		const midnight = parseSourceDateTime('Oct 13, 2026, 12:05 AM', 'day-first');
		expect(midnight?.iso).toBe('2026-10-13T00:05:00.000Z');
		const dayFirst = parseSourceDateTime('13 Oct 2026, 9:50 PM', 'day-first');
		expect(dayFirst?.date).toBe('2026-10-13');
		expect(dayFirst?.iso).toBe('2026-10-13T21:50:00.000Z');
		const synthetic = parseSourceDateTime('28 Mar 2025, 17:29', 'day-first');
		expect(synthetic?.iso).toBe('2025-03-28T17:29:00.000Z');
	});

	test('liftosaur rows with only required (target) values are skipped', () => {
		const requiredOnly = [
			'Workout DateTime,Program,Day Name,Exercise,Is Warmup Set?,Required Reps,Completed Reps,Is AMRAP?,Required RPE,Completed RPE,Log RPE?,Required Weight Value,Required Weight Unit,Completed Weight Value,Completed Weight Unit,Ask Weight?,Completed Reps Time,Target Muscles,Synergist Muscles,Notes',
			['2026-03-01T10:00:00Z','Push Pull','Bench Day','Bench Press','0','8','','0','','','1','100','lb','','','0','','Chest','Triceps',''].join(','),
			''
		].join('\n');
		const result = getImportAdapter('liftosaur')?.parse(file('liftosaur.csv', requiredOnly), ctx());
		expect(result?.report.sets).toBe(0);
		expect(result?.report.workouts).toBe(0);
		expect(result?.report.skipped.some((entry) => entry.reason.includes('No completed'))).toBe(true);
	});

	test('unit variants normalize and unknown units skip with a reason', () => {
		const strongUnitCsv = [
			'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Weight Unit,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
			'2025-03-28 17:29:00,Push,1h,Bench Press,1,100,lb.,5,0,0,,,',
			'2025-03-28 17:29:00,Push,1h,Squat,1,100,stones,5,0,0,,,',
			''
		].join('\n');
		const result = getImportAdapter('strong')?.parse(file('strong.csv', strongUnitCsv), ctx());
		expect(result?.report.sets).toBe(1);
		expect(result?.records.sets[0].loadKg).toBeCloseTo(45.359, 2);
		expect(result?.report.skipped.some((entry) => entry.reason.includes('stones'))).toBe(true);
	});

	test('ambiguous dates are named in the report notes for a generic adapter', () => {
		const strongAmbiguous = [
			'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
			'03/04/2026,Push,1h,Bench Press,1,60,5,0,0,,,',
			''
		].join('\n');
		const result = getImportAdapter('strong')?.parse(file('strong.csv', strongAmbiguous), ctx());
		expect(result?.records.workouts[0].date).toBe('2026-03-04');
		expect(result?.report.notes.some((note) => note.includes('ambiguous'))).toBe(true);
	});

	test('a custom for a workout whose sets all fail is not created or counted', () => {
		const builder = new ImportBuilder('test', 'Test', false, ctx());
		const row: BuilderRow = {
			row: 2,
			date: '2026-01-01',
			startIso: null,
			endIso: null,
			workoutTitle: 'W',
			workoutGroupKey: 'g',
			workoutNotes: [],
			exerciseName: 'Mystery Curl',
			setType: 'bogus' as unknown as BuilderRow['setType'],
			reps: 5,
			loadKg: 10,
			durationSec: null,
			rpe: null,
			restSec: null,
			exerciseNote: ''
		};
		builder.addRow(row);
		const result = builder.finish();
		expect(result.report.customExercises).toBe(0);
		expect(result.records.customExercises).toEqual([]);
		expect(result.report.skipped.some((entry) => entry.reason.includes('No sets'))).toBe(true);
	});
});
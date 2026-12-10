import type { Workout, WorkoutSet } from '@kirifina/shared';

/**
 * Strava FIT export (M5-T0): one FIT file per finished workout, written
 * by a small hand-rolled encoder for the handful of profile messages a
 * reader needs to show the session:
 *
 *   file_id       activity file, manufacturer development (255)
 *   event         timer start / stop at the session bounds
 *   workout       the session title, sport fitness_equipment (4) with sub_sport strength_training (20),
 *                 num_valid_steps = completed sets
 *   workout_step  one step per completed set, in set order: exercise
 *                 name in the step name, reps or timed duration as the
 *                 step duration, load in kg in notes and in the scaled
 *                 exercise_weight field, warmup sets marked warmup
 *   session       sport, elapsed and timer time (scale 1000, seconds)
 *   activity      totals for the file
 *
 * FIT timestamps count seconds from 1989-12-31 UTC. Strings are UTF-8
 * with a NUL terminator, truncated on a character boundary. The file
 * header (14 bytes, profile 21.188) and the trailing file CRC use the
 * FIT CRC-16 (reflected polynomial 0xA001, initial value 0). No FIT
 * library ships in the app; tests parse this output back with
 * fit-file-parser as a devDependency.
 */

const FIT_EPOCH_MS = 631065600000;
const HEADER_SIZE = 14;
const PROTOCOL_VERSION = 0x20;
const PROFILE_VERSION = 21188;

const BASE_ENUM = 0x00;
const BASE_STRING = 0x07;
const BASE_UINT16 = 0x84;
const BASE_UINT32 = 0x86;

const GLOBAL_FILE_ID = 0;
const GLOBAL_SESSION = 18;
const GLOBAL_EVENT = 21;
const GLOBAL_WORKOUT = 26;
const GLOBAL_WORKOUT_STEP = 27;
const GLOBAL_ACTIVITY = 34;

const FILE_TYPE_ACTIVITY = 4;
const MANUFACTURER_DEVELOPMENT = 255;
const SPORT_FITNESS_EQUIPMENT = 4;
const SUB_SPORT_STRENGTH_TRAINING = 20;
const EVENT_TIMER = 0;
const EVENT_TYPE_START = 0;
const EVENT_TYPE_STOP = 1;
const DURATION_TIME = 0;
const DURATION_OPEN = 5;
const DURATION_REPS = 29;
const TARGET_OPEN = 2;
const INTENSITY_ACTIVE = 0;
const INTENSITY_WARMUP = 2;

const LOCAL_FILE_ID = 0;
const LOCAL_EVENT = 1;
const LOCAL_WORKOUT = 2;
const LOCAL_WORKOUT_STEP = 3;
const LOCAL_SESSION = 4;
const LOCAL_ACTIVITY = 5;

/** FIT CRC-16: reflected polynomial 0xA001, initial value zero. */
export function fitCrc16(bytes: Uint8Array): number {
	let crc = 0;
	for (let index = 0; index < bytes.length; index += 1) {
		let value = crc ^ bytes[index];
		for (let bit = 0; bit < 8; bit += 1) {
			value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
		}
		crc = value;
	}
	return crc;
}

function fitTimestamp(ms: number): number {
	if (!Number.isFinite(ms)) return 0;
	const seconds = Math.floor((ms - FIT_EPOCH_MS) / 1000);
	if (seconds < 0) return 0;
	if (seconds > 0xffffffff) return 0xffffffff;
	return seconds;
}

function truncateUtf8(text: string, maxBytes: number): string {
	let result = '';
	let used = 0;
	for (const char of text) {
		const size = new TextEncoder().encode(char).length;
		if (used + size > maxBytes) break;
		used += size;
		result += char;
	}
	return result;
}

function stringBytes(text: string, maxBytes: number): Uint8Array {
	const encoded = new TextEncoder().encode(truncateUtf8(text, maxBytes));
	const out = new Uint8Array(encoded.length + 1);
	out.set(encoded);
	return out;
}

interface FitField {
	num: number;
	baseType: number;
	bytes: Uint8Array;
}

function uint8Field(num: number, baseType: number, value: number): FitField {
	return { num, baseType, bytes: new Uint8Array([value & 0xff]) };
}

function uint16Field(num: number, value: number): FitField {
	const clamped = Math.max(0, Math.min(0xffff, Math.round(value)));
	return {
		num,
		baseType: BASE_UINT16,
		bytes: new Uint8Array([clamped & 0xff, (clamped >>> 8) & 0xff])
	};
}

function uint32Field(num: number, value: number): FitField {
	const clamped = Math.max(0, Math.min(0xffffffff, Math.round(value)));
	return {
		num,
		baseType: BASE_UINT32,
		bytes: new Uint8Array([
			clamped & 0xff,
			(clamped >>> 8) & 0xff,
			(clamped >>> 16) & 0xff,
			(clamped >>> 24) & 0xff
		])
	};
}

function stringField(num: number, value: string, maxBytes: number): FitField {
	return { num, baseType: BASE_STRING, bytes: stringBytes(value, maxBytes) };
}

class FitWriter {
	private chunks: Uint8Array[] = [];
	private definitions = new Map<string, string>();

	message(local: number, globalNum: number, fields: FitField[]): void {
		const signature =
			String(globalNum) +
			':' +
			fields.map((field) => String(field.num) + '.' + String(field.bytes.length) + '.' + String(field.baseType)).join(',');
		if (this.definitions.get(String(local)) !== signature) {
			this.definitions.set(String(local), signature);
			const definition: number[] = [0x40 | local, 0, 0, globalNum & 0xff, (globalNum >>> 8) & 0xff, fields.length];
			for (const field of fields) {
				definition.push(field.num, field.bytes.length, field.baseType);
			}
			this.chunks.push(new Uint8Array(definition));
		}
		this.chunks.push(new Uint8Array([local]));
		for (const field of fields) this.chunks.push(field.bytes);
	}

	bytes(): Uint8Array {
		const total = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
		const out = new Uint8Array(total);
		let offset = 0;
		for (const chunk of this.chunks) {
			out.set(chunk, offset);
			offset += chunk.length;
		}
		return out;
	}
}

function parseMs(iso: string): number | null {
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? ms : null;
}

function workoutStartMs(workout: Workout): number {
	const created = parseMs(workout.createdAt);
	if (created !== null) return created;
	const fromDate = parseMs(workout.date + 'T00:00:00Z');
	return fromDate ?? FIT_EPOCH_MS;
}

function sortedCompletedSets(sets: readonly WorkoutSet[]): WorkoutSet[] {
	return [...sets]
		.filter((set) => set.completed)
		.sort((a, b) => {
			if (a.order !== b.order) return a.order - b.order;
			if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
			return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
		});
}

/** Session length in whole seconds: finishedAt minus the session start
 * when both are readable, otherwise the completed sets' durations
 * plus their rest periods. */
export function workoutDurationSec(workout: Workout, sets: readonly WorkoutSet[]): number {
	const start = parseMs(workout.createdAt);
	const end = workout.finishedAt === null ? null : parseMs(workout.finishedAt);
	if (start !== null && end !== null && end > start) {
		return Math.floor((end - start) / 1000);
	}
	let total = 0;
	for (const set of sets) {
		if (!set.completed) continue;
		total += set.durationSec ?? 0;
		total += set.restSec ?? 0;
	}
	return total;
}

/** Finished workouts, newest first (date, then finish time). */
export function finishedWorkouts(workouts: readonly Workout[]): Workout[] {
	return workouts
		.filter((workout) => workout.finishedAt !== null)
		.sort((a, b) => {
			if (a.date !== b.date) return a.date < b.date ? 1 : -1;
			const left = a.finishedAt ?? '';
			const right = b.finishedAt ?? '';
			return left < right ? 1 : left > right ? -1 : 0;
		});
}

function stepNotes(set: WorkoutSet): string {
	const parts: string[] = [];
	if (set.reps !== null) parts.push(String(set.reps) + ' reps');
	if (set.loadKg !== null) parts.push(String(set.loadKg) + ' kg');
	if (set.durationSec !== null) parts.push(String(set.durationSec) + ' s');
	if (set.setType !== 'working') parts.push(set.setType);
	if (set.rpe !== null) parts.push('RPE ' + String(set.rpe));
	if (set.rir !== null) parts.push('RIR ' + String(set.rir));
	return parts.join(' - ');
}

/** Encode one finished workout as a FIT activity file. exerciseNames
 * maps exercise ids to display names; unknown ids fall back to the id
 * itself so a step is never blank. Throws when the workout is not
 * finished, because an open session has no end to encode honestly. */
export function encodeWorkoutFit(
	workout: Workout,
	sets: readonly WorkoutSet[],
	exerciseNames: Record<string, string> = {}
): Uint8Array {
	if (workout.finishedAt === null) {
		throw new Error('Only a finished workout can be exported as a FIT file.');
	}
	const completed = sortedCompletedSets(sets);
	const startMs = workoutStartMs(workout);
	const finishedMs = parseMs(workout.finishedAt) ?? startMs;
	const durationSec = workoutDurationSec(workout, sets);
	const endMs = finishedMs > startMs ? finishedMs : startMs + durationSec * 1000;
	const durationMs = durationSec * 1000;
	const writer = new FitWriter();

	writer.message(LOCAL_FILE_ID, GLOBAL_FILE_ID, [
		uint8Field(0, BASE_ENUM, FILE_TYPE_ACTIVITY),
		uint16Field(1, MANUFACTURER_DEVELOPMENT),
		uint16Field(2, 0),
		uint32Field(4, fitTimestamp(endMs)),
		stringField(8, 'Kirifina', 30)
	]);

	writer.message(LOCAL_EVENT, GLOBAL_EVENT, [
		uint8Field(0, BASE_ENUM, EVENT_TIMER),
		uint8Field(1, BASE_ENUM, EVENT_TYPE_START),
		uint32Field(253, fitTimestamp(startMs))
	]);

	const title = workout.title.trim().length > 0 ? workout.title.trim() : 'Workout';
	writer.message(LOCAL_WORKOUT, GLOBAL_WORKOUT, [
		uint16Field(254, 0),
		uint8Field(4, BASE_ENUM, SPORT_FITNESS_EQUIPMENT),
		uint16Field(6, completed.length),
		stringField(8, title, 100)
	]);

	const perExerciseCount = new Map<string, number>();
	completed.forEach((set, index) => {
		const exerciseIndex = (perExerciseCount.get(set.exerciseId) ?? 0) + 1;
		perExerciseCount.set(set.exerciseId, exerciseIndex);
		const exerciseLabel = exerciseNames[set.exerciseId] ?? set.exerciseId;
		const stepName = exerciseLabel + ' set ' + String(exerciseIndex);
		let durationType: number;
		let durationValue: number;
		if (set.durationSec !== null && set.durationSec > 0) {
			durationType = DURATION_TIME;
			durationValue = set.durationSec * 1000;
		} else if (set.reps !== null) {
			durationType = DURATION_REPS;
			durationValue = set.reps;
		} else {
			durationType = DURATION_OPEN;
			durationValue = 0;
		}
		const fields: FitField[] = [
			uint16Field(254, index),
			stringField(0, stepName, 100),
			uint8Field(1, BASE_ENUM, durationType),
			uint32Field(2, durationValue),
			uint8Field(3, BASE_ENUM, TARGET_OPEN),
			uint8Field(7, BASE_ENUM, set.setType === 'warmup' ? INTENSITY_WARMUP : INTENSITY_ACTIVE)
		];
		const notes = stepNotes(set);
		if (notes.length > 0) fields.push(stringField(8, notes, 100));
		if (set.loadKg !== null) fields.push(uint16Field(12, set.loadKg * 100));
		writer.message(LOCAL_WORKOUT_STEP, GLOBAL_WORKOUT_STEP, fields);
	});

	writer.message(LOCAL_EVENT, GLOBAL_EVENT, [
		uint8Field(0, BASE_ENUM, EVENT_TIMER),
		uint8Field(1, BASE_ENUM, EVENT_TYPE_STOP),
		uint32Field(253, fitTimestamp(endMs))
	]);

	writer.message(LOCAL_SESSION, GLOBAL_SESSION, [
		uint8Field(5, BASE_ENUM, SPORT_FITNESS_EQUIPMENT),
		uint8Field(6, BASE_ENUM, SUB_SPORT_STRENGTH_TRAINING),
		uint32Field(7, durationMs),
		uint32Field(8, durationMs),
		uint16Field(26, 1),
		uint32Field(2, fitTimestamp(startMs)),
		uint32Field(253, fitTimestamp(endMs))
	]);

	writer.message(LOCAL_ACTIVITY, GLOBAL_ACTIVITY, [
		uint32Field(0, durationMs),
		uint16Field(1, 1),
		uint8Field(2, BASE_ENUM, 0),
		uint32Field(253, fitTimestamp(endMs))
	]);

	const data = writer.bytes();
	const headerWithoutCrc: number[] = [
		HEADER_SIZE,
		PROTOCOL_VERSION,
		PROFILE_VERSION & 0xff,
		(PROFILE_VERSION >>> 8) & 0xff,
		data.length & 0xff,
		(data.length >>> 8) & 0xff,
		(data.length >>> 16) & 0xff,
		(data.length >>> 24) & 0xff,
		0x2e,
		0x46,
		0x49,
		0x54
	];
	const headerCrc = fitCrc16(new Uint8Array(headerWithoutCrc));
	const header = new Uint8Array(HEADER_SIZE);
	header.set(headerWithoutCrc, 0);
	header[12] = headerCrc & 0xff;
	header[13] = (headerCrc >>> 8) & 0xff;
	const withHeader = new Uint8Array(HEADER_SIZE + data.length);
	withHeader.set(header, 0);
	withHeader.set(data, HEADER_SIZE);
	const fileCrc = fitCrc16(withHeader);
	const out = new Uint8Array(withHeader.length + 2);
	out.set(withHeader, 0);
	out[withHeader.length] = fileCrc & 0xff;
	out[withHeader.length + 1] = (fileCrc >>> 8) & 0xff;
	return out;
}


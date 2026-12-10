import * as v from 'valibot';
import {
	AIDraftPlanRequestSchema,
	AIDraftSchema,
	AIPlanDraftRecordSchema,
	RoutineDaySchema,
	RoutineExerciseSchema,
	RoutineSchema,
	type AIDraft,
	type AIDraftPlanRequest,
	type AIPlanDraftRecord,
	type Equipment,
	type Level,
	type Routine,
	type RoutineDay,
	type RoutineExercise,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';
import {
	MAX_TARGET_DURATION_SEC,
	MAX_TARGET_REPS,
	MAX_TARGET_SETS,
	performanceSetsFrom
} from '../routine/routine.ts';
import { addDays } from '../progress/progress.ts';
import { ServerClientError } from '../sync/server-client.ts';

/** Client deadline for a draft call: the server caps its provider
 * timeout below this (40s max, 30s by default), so the client waits
 * longer than the usual 15s sync deadline rather than giving up
 * first on a slow but valid answer whose quota was already spent. */
export const AI_DRAFT_CLIENT_TIMEOUT_MS = 45000;

/** Short deadline for the availability probes (me + consent) before
 * a draft is even attempted: an unresponsive server must not spin
 * the panel for two sequential draft-length waits. */
export const AI_PROBE_TIMEOUT_MS = 8000;

/** Provider category named in consent and provenance text. Never a
 * model name or price: the operator configures the provider, this
 * app only knows the category (D13). */
export const AI_PROVIDER_CATEGORY = 'AI provider configured on your server';

export const AI_SUMMARY_WINDOW_DAYS = 28;
export const AI_SUMMARY_MAX_LENGTH = 4000;

export type AIDraftValidationReason =
	| 'malformed'
	| 'unknown_exercise_id'
	| 'day_count'
	| 'target_too_large';

export type AIDraftValidation =
	| { ok: true; draft: AIDraft }
	| { ok: false; reason: AIDraftValidationReason; message: string };

function catalogueSet(ids: ReadonlySet<string> | readonly string[]): ReadonlySet<string> {
	return ids instanceof Set ? ids : new Set(ids);
}

function capReason(
	exercise: AIDraft['days'][number]['exercises'][number]
): string | null {
	if (exercise.targetSets > MAX_TARGET_SETS) {
		return 'target sets ' + exercise.targetSets + ' is over the allowed maximum ' + MAX_TARGET_SETS;
	}
	if (exercise.targetReps !== null && exercise.targetReps > MAX_TARGET_REPS) {
		return 'target reps ' + exercise.targetReps + ' is over the allowed maximum ' + MAX_TARGET_REPS;
	}
	if (
		exercise.targetDurationSec !== null &&
		exercise.targetDurationSec > MAX_TARGET_DURATION_SEC
	) {
		return (
			'target duration ' +
			exercise.targetDurationSec +
			' seconds is over the allowed maximum ' +
			MAX_TARGET_DURATION_SEC
		);
	}
	return null;
}

/**
 * Validate a draft the same way it will be saved: strict shared shape,
 * exactly the requested number of days, every exercise id inside the
 * catalogue set the client offered the server, and targets inside the
 * routine builder caps. A draft failing any check is rejected whole,
 * never partially repaired.
 */
export function validateAIDraft(
	value: unknown,
	options: { catalogueIds: ReadonlySet<string> | readonly string[]; expectedDaysPerWeek?: number }
): AIDraftValidation {
	const parsed = v.safeParse(AIDraftSchema, value);
	if (!parsed.success) {
		return {
			ok: false,
			reason: 'malformed',
			message:
				'The draft did not match the expected shape (' +
				parsed.issues.map((issue) => issue.message).join('; ') +
				'). Nothing was saved.'
		};
	}
	const draft = parsed.output;
	if (options.expectedDaysPerWeek !== undefined && draft.days.length !== options.expectedDaysPerWeek) {
		return {
			ok: false,
			reason: 'day_count',
			message:
				'The draft has ' +
				draft.days.length +
				' days but ' +
				options.expectedDaysPerWeek +
				' were requested, so it was rejected whole. Nothing was saved.'
		};
	}
	const allowed = catalogueSet(options.catalogueIds);
	for (const day of draft.days) {
		for (const exercise of day.exercises) {
			if (!allowed.has(exercise.exerciseId)) {
				return {
					ok: false,
					reason: 'unknown_exercise_id',
					message:
						'The draft named exercise id "' +
						exercise.exerciseId +
						'", which is not in the catalogue ids that were sent, so it was rejected whole. Nothing was saved.'
				};
			}
			const cap = capReason(exercise);
			if (cap !== null) {
				return {
					ok: false,
					reason: 'target_too_large',
					message: 'The draft was rejected whole: ' + cap + '. Nothing was saved.'
				};
			}
		}
	}
	return { ok: true, draft };
}

function plural(count: number, singular: string, pluralForm: string): string {
	return count === 1 ? singular : pluralForm;
}

/**
 * The recent-training summary the user inspects before sending. Built
 * only from finished workouts and completed sets on this device, over
 * the last windowDays local days ending today. No workout notes or
 * other free text ever enters it, and the result always fits the
 * shared schema limit.
 */
export function buildRecentTrainingSummary(args: {
	workouts: readonly Workout[];
	sets: readonly WorkoutSet[];
	exerciseName: (exerciseId: string) => string;
	today: string;
	windowDays?: number;
}): string {
	const windowDays = args.windowDays ?? AI_SUMMARY_WINDOW_DAYS;
	const start = addDays(args.today, -(windowDays - 1));
	const recent = performanceSetsFrom(args.workouts, args.sets).filter(
		(set) => set.completed && set.workoutDate >= start && set.workoutDate <= args.today
	);
	if (recent.length === 0) {
		return (
			'No finished workouts in the last ' +
			windowDays +
			' days on this device (checked ' +
			args.today +
			').'
		);
	}
	const trainingDays = new Set(recent.map((set) => set.workoutDate));
	const header =
		'Recent training from ' +
		start +
		' to ' +
		args.today +
		': ' +
		trainingDays.size +
		' training ' +
		plural(trainingDays.size, 'day', 'days') +
		', ' +
		recent.length +
		' completed ' +
		plural(recent.length, 'set', 'sets') +
		' in finished workouts.';
	type Group = {
		dates: Set<string>;
		sets: number;
		lastDate: string;
		topLoadKg: number | null;
		topReps: number | null;
		topDurationSec: number | null;
	};
	const groups = new Map<string, Group>();
	for (const set of recent) {
		const group =
			groups.get(set.exerciseId) ??
			{ dates: new Set<string>(), sets: 0, lastDate: '', topLoadKg: null, topReps: null, topDurationSec: null };
		group.dates.add(set.workoutDate);
		group.sets += 1;
		if (set.workoutDate > group.lastDate) group.lastDate = set.workoutDate;
		if (set.setType === 'working') {
			if (set.loadKg !== null && (group.topLoadKg === null || set.loadKg > group.topLoadKg)) {
				group.topLoadKg = set.loadKg;
				group.topReps = set.reps;
				group.topDurationSec = set.durationSec;
			} else if (group.topLoadKg === null && group.topReps === null && group.topDurationSec === null) {
				group.topReps = set.reps;
				group.topDurationSec = set.durationSec;
			} else if (
				group.topLoadKg === null &&
				set.reps !== null &&
				(group.topReps === null || set.reps > group.topReps)
			) {
				group.topReps = set.reps;
			}
		}
		groups.set(set.exerciseId, group);
	}
	const lines = [...groups.entries()]
		.map(([exerciseId, group]) => {
			const name = args.exerciseName(exerciseId) || exerciseId;
			let top = '';
			if (group.topLoadKg !== null) {
				top =
					' Top set ' +
					group.topLoadKg +
					' kg' +
					(group.topReps !== null ? ' x ' + group.topReps + ' reps' : '') +
					'.';
			} else if (group.topReps !== null) {
				top = ' Best set ' + group.topReps + ' reps.';
			} else if (group.topDurationSec !== null) {
				top = ' Best set ' + group.topDurationSec + ' seconds.';
			}
			return (
				name +
				': ' +
				group.dates.size +
				' training ' +
				plural(group.dates.size, 'day', 'days') +
				', ' +
				group.sets +
				' completed ' +
				plural(group.sets, 'set', 'sets') +
				', last on ' +
				group.lastDate +
				'.' +
				top
			);
		})
		.sort((a, b) => a.localeCompare(b));

	// Fit the shared 4000-char cap by dropping whole exercise lines,
	// newest lines first in sorted order is fine: the user reads the
	// exact final text before sending either way.
	const kept: string[] = [];
	let total = header.length + 1;
	for (const line of lines) {
		if (total + line.length + 1 > AI_SUMMARY_MAX_LENGTH - 80) break;
		kept.push(line);
		total += line.length + 1;
	}
	const dropped = lines.length - kept.length;
	const tail =
		dropped > 0
			? ' (' + dropped + ' more ' + plural(dropped, 'exercise', 'exercises') + ' omitted to fit the limit.)'
			: '';
	return [header, ...kept].join('\n') + tail;
}

/** Parse the comma-separated places field into trimmed, de-duplicated names. */
export function parsePlacesInput(text: string): string[] {
	const seen = new Set<string>();
	const places: string[] = [];
	for (const part of text.split(',')) {
		const name = part.trim();
		if (name.length === 0 || seen.has(name)) continue;
		seen.add(name);
		places.push(name);
	}
	return places;
}

export interface BuildDraftPlanRequestInput {
	goal: string;
	daysPerWeek: number;
	equipment: readonly Equipment[];
	places: readonly string[];
	experience: Level;
	constraintsText: string;
	/** The full allowed catalogue id set actually sent to the server. */
	catalogueIds: readonly string[];
	recentTrainingSummary: string;
	/** Optional device-only BYOK key: sent per request, never synced
	 * or stored server-side. Blank means the server's configured key. */
	userApiKey?: string;
}

/**
 * Build and validate the exact request that leaves the device. The
 * approved summary is the inspected summary string itself, so the
 * server only ever sends the provider the text the user approved.
 * Throws the Valibot issues when any field is invalid.
 */
export function buildAIDraftPlanRequest(input: BuildDraftPlanRequestInput): AIDraftPlanRequest {
	const exerciseIds = [...new Set(input.catalogueIds)];
	const equipment: Equipment[] = [];
	for (const item of input.equipment) {
		if (!equipment.includes(item)) equipment.push(item);
	}
	const userApiKey = input.userApiKey?.trim() ?? '';
	return v.parse(AIDraftPlanRequestSchema, {
		goal: input.goal.trim(),
		daysPerWeek: input.daysPerWeek,
		equipment,
		places: [...input.places],
		experience: input.experience,
		constraintsText: input.constraintsText,
		exerciseIds,
		recentTrainingSummary: input.recentTrainingSummary,
		approvedSummary: input.recentTrainingSummary,
		...(userApiKey.length > 0 ? { userApiKey } : {})
	});
}

let editableUidCounter = 0;

/** Stable local uid for one editable day/exercise row: keys the
 * preview DOM by identity, so removing a row never reuses another
 * row's DOM nodes or moves focus. Local only; never persisted. */
export function newEditableUid(): string {
	editableUidCounter += 1;
	const random = globalThis.crypto?.randomUUID?.() ?? String(editableUidCounter);
	return 'editable-' + random + '-' + String(editableUidCounter);
}

export interface EditableDraftExercise {
	uid: string;
	exerciseId: string;
	targetSets: string;
	targetReps: string;
	targetDurationSec: string;
	loadGuidance: string;
}

export interface EditableDraftDay {
	uid: string;
	name: string;
	rationale: string;
	exercises: EditableDraftExercise[];
}

export interface EditableDraft {
	name: string;
	days: EditableDraftDay[];
	constraintsClaimed: string[];
}

/** Turn a validated draft into the editable preview model (text fields). */
export function editableDraftFromDraft(draft: AIDraft): EditableDraft {
	return {
		name: draft.name,
		constraintsClaimed: [...draft.constraintsClaimed],
		days: draft.days.map((day) => ({
			uid: newEditableUid(),
			name: day.name,
			rationale: day.rationale,
			exercises: day.exercises.map((exercise) => ({
				uid: newEditableUid(),
				exerciseId: exercise.exerciseId,
				targetSets: String(exercise.targetSets),
				targetReps: exercise.targetReps === null ? '' : String(exercise.targetReps),
				targetDurationSec:
					exercise.targetDurationSec === null ? '' : String(exercise.targetDurationSec),
				loadGuidance: exercise.loadGuidance ?? ''
			}))
		}))
	};
}

export type EditableDraftConversion =
	| { ok: true; draft: AIDraft }
	| { ok: false; errors: string[] };

function parseTargetInt(
	raw: string,
	label: string,
	max: number,
	errors: string[],
	prefix: string
): number | null {
	const text = raw.trim();
	if (!/^\d+$/.test(text)) {
		errors.push(prefix + label + ' must be a whole number of at least 1.');
		return null;
	}
	const value = Number(text);
	if (!Number.isSafeInteger(value) || value < 1) {
		errors.push(prefix + label + ' must be a whole number of at least 1.');
		return null;
	}
	if (value > max) {
		errors.push(prefix + label + ' must be at most ' + max + '.');
		return null;
	}
	return value;
}

/** Convert the edited preview back into a draft, validating every target. */
export function draftFromEditable(editable: EditableDraft): EditableDraftConversion {
	const errors: string[] = [];
	const name = editable.name.trim();
	if (name.length === 0) errors.push('Give the routine a name.');
	if (editable.days.length === 0) errors.push('Keep at least one day in the draft.');
	const days: AIDraft['days'] = [];
	editable.days.forEach((day, dayIndex) => {
		const dayLabel = 'Day ' + (dayIndex + 1) + (day.name.trim() ? ' (' + day.name.trim() + ')' : '');
		if (day.name.trim().length === 0) errors.push('Day ' + (dayIndex + 1) + ' needs a name.');
		if (day.rationale.trim().length === 0) {
			errors.push(dayLabel + ' needs a short rationale, or type why this day is shaped this way.');
		}
		if (day.exercises.length === 0) {
			errors.push(dayLabel + ' needs at least one exercise.');
		}
		const exercises: AIDraft['days'][number]['exercises'] = [];
		day.exercises.forEach((exercise, exerciseIndex) => {
			const prefix = dayLabel + ', exercise ' + (exerciseIndex + 1) + ': ';
			const targetSets = parseTargetInt(exercise.targetSets, 'target sets', MAX_TARGET_SETS, errors, prefix);
			let targetReps: number | null = null;
			let targetDurationSec: number | null = null;
			if (exercise.targetReps.trim().length > 0) {
				targetReps = parseTargetInt(exercise.targetReps, 'target reps', MAX_TARGET_REPS, errors, prefix);
			}
			if (exercise.targetDurationSec.trim().length > 0) {
				targetDurationSec = parseTargetInt(
					exercise.targetDurationSec,
					'target duration in seconds',
					MAX_TARGET_DURATION_SEC,
					errors,
					prefix
				);
			}
			if (
				exercise.targetReps.trim().length === 0 &&
				exercise.targetDurationSec.trim().length === 0
			) {
				errors.push(prefix + 'set target reps or a target duration (seconds).');
			}
			const loadGuidance = exercise.loadGuidance.trim();
			exercises.push({
				exerciseId: exercise.exerciseId,
				targetSets: targetSets ?? 1,
				targetReps,
				targetDurationSec,
				...(loadGuidance.length > 0 ? { loadGuidance } : {})
			});
		});
		days.push({ name: day.name.trim(), rationale: day.rationale.trim(), exercises });
	});
	if (errors.length > 0) return { ok: false, errors };
	const parsed = v.safeParse(AIDraftSchema, {
		name,
		days,
		constraintsClaimed: editable.constraintsClaimed
	});
	if (!parsed.success) {
		return {
			ok: false,
			errors: parsed.issues.map((issue) => issue.message)
		};
	}
	return { ok: true, draft: parsed.output };
}

export interface MappedAIDraftRecords {
	routine: Routine;
	days: RoutineDay[];
	exercises: RoutineExercise[];
	provenance: AIPlanDraftRecord;
}

/**
 * Map a validated draft to new routine records: a brand-new routine
 * with fresh ids, never an overwrite of an existing routine. Save-time
 * validation is shape, catalogue membership and caps only — the user
 * may have removed a day in preview, so the originally requested day
 * count is not re-imposed here. The provenance record is device-local
 * minimal metadata: routine link, date (createdAt) and provider
 * category only; no draft text, goal or prompt summary is stored, and
 * no model name is ever stored.
 */
export function mapAIDraftToRecords(
	draft: AIDraft,
	options: {
		catalogueIds: ReadonlySet<string> | readonly string[];
		nowIso: string;
		makeId: () => string;
		providerCategory?: string;
	}
): MappedAIDraftRecords {
	const checked = validateAIDraft(draft, {
		catalogueIds: options.catalogueIds
	});
	if (!checked.ok) throw new Error(checked.message);
	const validDraft = checked.draft;
	const now = options.nowIso;
	const routineId = options.makeId();
	const routine: Routine = {
		id: routineId,
		version: 1,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		name: validDraft.name,
		days: [],
		isRotation: true,
		weeklyTarget: validDraft.days.length,
		deloadEveryWeeks: null
	};
	const days: RoutineDay[] = [];
	const exercises: RoutineExercise[] = [];
	for (const draftDay of validDraft.days) {
		const dayId = options.makeId();
		routine.days.push(dayId);
		days.push({
			id: dayId,
			version: 1,
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			routineId,
			name: draftDay.name,
			lightDay: false
		});
		draftDay.exercises.forEach((draftExercise, order) => {
			exercises.push({
				id: options.makeId(),
				version: 1,
				createdAt: now,
				updatedAt: now,
				deletedAt: null,
				routineDayId: dayId,
				exerciseId: draftExercise.exerciseId,
				order,
				targetSets: draftExercise.targetSets,
				targetReps: draftExercise.targetReps,
				targetDurationSec: draftExercise.targetDurationSec,
				loadGuidance: draftExercise.loadGuidance ?? '',
				notes: ''
			});
		});
	}
	const provenance: AIPlanDraftRecord = {
		id: options.makeId(),
		version: 1,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		providerCategory: options.providerCategory ?? AI_PROVIDER_CATEGORY,
		routineId
	};
	const checkedRoutine = v.safeParse(RoutineSchema, routine);
	if (!checkedRoutine.success) {
		throw new Error(
			'The mapped routine failed its check: ' +
				checkedRoutine.issues.map((issue) => issue.message).join('; ')
		);
	}
	for (const day of days) {
		const checkedDay = v.safeParse(RoutineDaySchema, day);
		if (!checkedDay.success) {
			throw new Error(
				'A mapped day failed its check: ' +
					checkedDay.issues.map((issue) => issue.message).join('; ')
			);
		}
	}
	for (const exercise of exercises) {
		const checkedExercise = v.safeParse(RoutineExerciseSchema, exercise);
		if (!checkedExercise.success) {
			throw new Error(
				'A mapped exercise failed its check: ' +
					checkedExercise.issues.map((issue) => issue.message).join('; ')
			);
		}
	}
	const checkedProvenance = v.safeParse(AIPlanDraftRecordSchema, provenance);
	if (!checkedProvenance.success) {
		throw new Error(
			'The draft provenance record failed its check: ' +
				checkedProvenance.issues.map((issue) => issue.message).join('; ')
		);
	}
	return {
		routine: checkedRoutine.output,
		days,
		exercises,
		provenance: checkedProvenance.output
	};
}

export type AIDraftErrorKind =
	| 'consent_required'
	| 'ai_disabled'
	| 'not_configured'
	| 'rate_limited'
	| 'refused'
	| 'timeout'
	| 'provider_error'
	| 'invalid_output'
	| 'offline'
	| 'unauthorized'
	| 'validation'
	| 'unknown';

export interface AIDraftErrorDescription {
	kind: AIDraftErrorKind;
	title: string;
	message: string;
}

export const MANUAL_BUILDER_HINT =
	'The manual routine builder works fully offline — build it by hand instead.';

function withManualHint(message: string): string {
	return message.includes('manually') ? message : message.replace(/\s*$/, '') + ' ' + MANUAL_BUILDER_HINT;
}

/** Map a failed draft or consent call to the plain state the user sees. */
export function describeAIDraftError(cause: unknown): AIDraftErrorDescription {
	if (cause instanceof ServerClientError) {
		const serverMessage = cause.message.trim();
		switch (cause.code) {
			case 'ai_consent_required':
				return {
					kind: 'consent_required',
					title: 'Consent is needed first',
					message: withManualHint(
						serverMessage ||
							'AI drafting needs your consent first. Review what would be sent, then try again.'
					)
				};
			case 'ai_disabled':
				return {
					kind: 'ai_disabled',
					title: 'AI drafting is turned off',
					message: withManualHint(
						serverMessage || 'AI drafting is turned off on this server.'
					)
				};
			case 'ai_not_configured':
				return {
					kind: 'not_configured',
					title: 'AI drafting is not set up here',
					message: withManualHint(
						serverMessage || 'AI drafting is not configured on this server.'
					)
				};
			case 'ai_rate_limited':
				return {
					kind: 'rate_limited',
					title: 'Daily AI limit reached',
					message: withManualHint(
						serverMessage ||
							'The daily AI draft limit for this account is reached. Try again tomorrow.'
					)
				};
			case 'ai_refused':
				return {
					kind: 'refused',
					title: 'The provider declined this draft',
					message: withManualHint(
						serverMessage || 'The AI provider declined to draft this plan.'
					)
				};
			case 'ai_timeout':
			case 'timeout':
				return {
					kind: 'timeout',
					title: 'AI drafting timed out',
					message: withManualHint(
						serverMessage ||
							'The AI provider took too long to answer. Nothing was saved; retrying is manual, never automatic.'
					)
				};
			case 'ai_provider_error':
				return {
					kind: 'provider_error',
					title: 'The AI provider could not answer',
					message: withManualHint(
						serverMessage || 'The AI provider returned an error.'
					)
				};
			case 'ai_invalid_output':
			case 'invalid_response':
				return {
					kind: 'invalid_output',
					title: 'The draft could not be used',
					message: withManualHint(
						serverMessage ||
							'The AI draft was invalid and was rejected whole. Nothing was saved.'
					)
				};
			case 'validation_failed':
				return {
					kind: 'validation',
					title: 'The request was rejected',
					message: withManualHint(
						serverMessage || 'The server rejected the draft request.'
					)
				};
			case 'unreachable':
				return {
					kind: 'offline',
					title: 'No connection to your server',
					message: withManualHint(
						'This device could not reach the server, so no draft was requested and nothing was sent. ' +
							(serverMessage ? '(' + serverMessage + ')' : '')
					)
				};
			default:
				if (cause.status === 401) {
					return {
						kind: 'unauthorized',
						title: 'Sign-in expired',
						message: withManualHint(
							'Sign in to your server again, then try building your week. Logging keeps working offline.'
						)
					};
				}
				return {
					kind: 'unknown',
					title: 'AI drafting did not finish',
					message: withManualHint(serverMessage || 'Something went wrong while drafting.')
				};
		}
	}
	return {
		kind: 'unknown',
		title: 'AI drafting did not finish',
		message: withManualHint(cause instanceof Error ? cause.message : String(cause))
	};
}

/** The invalid-output description used when local validation rejects a draft. */
export function invalidAIDraftOutput(message: string): AIDraftErrorDescription {
	return {
		kind: 'invalid_output',
		title: 'The draft could not be used',
		message: withManualHint(message)
	};
}

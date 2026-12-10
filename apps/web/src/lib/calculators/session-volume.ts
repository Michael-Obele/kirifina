import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Session volume (M4-T3): sum of load x reps over completed sets.
 * Canonical loads are kilograms. A zero load (bodyweight) or zero
 * reps set contributes zero; negative or absurd entries are errors.
 */
export const SESSION_VOLUME_FORMULA_NAME = 'Volume = sum over sets of (load x reps)';
export const SESSION_VOLUME_EXPLANATION =
	'Session volume is the total work lifted, in kilogram-reps: every set adds its load multiplied by its reps. Bodyweight sets with no load add zero, so volume compares loaded work between sessions rather than counting unweighted reps.';

export interface VolumeSetInput {
	loadKg: number;
	reps: number;
}

export interface SessionVolumeInput {
	sets: VolumeSetInput[];
}

export interface SessionVolumeSetValue extends VolumeSetInput {
	volumeKg: number;
}

export interface SessionVolumeValue {
	totalVolumeKg: number;
	totalReps: number;
	setCount: number;
	sets: SessionVolumeSetValue[];
}

export const MAX_VOLUME_SETS = 200;

export function calculateSessionVolume(
	input: SessionVolumeInput
): Outcome<SessionVolumeValue> {
	const errors: Record<string, string> = {};
	if (!Array.isArray(input.sets) || input.sets.length === 0) {
		errors.sets = 'Add at least one set.';
		return fail(errors);
	}
	if (input.sets.length > MAX_VOLUME_SETS) {
		errors.sets = 'A session here holds at most ' + MAX_VOLUME_SETS + ' sets.';
	}
	input.sets.forEach((set, index) => {
		const label = 'Set ' + (index + 1);
		checkNumber(errors, 'loadKg-' + index, label + ' load', set.loadKg, {
			atLeast: 0,
			atMost: 2000
		});
		checkNumber(errors, 'reps-' + index, label + ' reps', set.reps, {
			atLeast: 0,
			atMost: 1000,
			integer: true
		});
	});
	if (hasErrors(errors)) return fail(errors);

	const sets = input.sets.map((set) => ({
		loadKg: set.loadKg,
		reps: set.reps,
		volumeKg: roundTo(set.loadKg * set.reps, 2)
	}));
	return ok({
		totalVolumeKg: roundTo(sets.reduce((sum, s) => sum + s.volumeKg, 0), 2),
		totalReps: sets.reduce((sum, s) => sum + s.reps, 0),
		setCount: sets.length,
		sets
	});
}
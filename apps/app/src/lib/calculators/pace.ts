import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Pace from time and distance (M4-T3). Canonical inputs: distance km,
 * time seconds. Pace is time divided by distance, reported per
 * kilometre; the screen also shows the same pace per mile.
 */
export const PACE_FORMULA_NAME = 'Pace = time / distance; speed = distance / time';
export const PACE_EXPLANATION =
	'Pace is how long each kilometre takes: time divided by distance. Speed is the same run expressed as kilometres per hour. For even splits, aim to hold the pace steady rather than starting fast and fading.';

export interface PaceInput {
	distanceKm: number;
	timeSec: number;
}

export interface PaceValue {
	distanceKm: number;
	timeSec: number;
	paceSecPerKm: number;
	/** The same pace expressed per mile, for display in miles. */
	paceSecPerMile: number;
	speedKmh: number;
}

export const SECONDS_PER_MILE_FACTOR = 1.609344;

export function calculatePace(input: PaceInput): Outcome<PaceValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'distanceKm', 'Distance', input.distanceKm, {
		above: 0,
		atMost: 10000
	});
	checkNumber(errors, 'timeSec', 'Time', input.timeSec, { above: 0, atMost: 604800 });
	if (hasErrors(errors)) return fail(errors);

	const paceSecPerKm = input.timeSec / input.distanceKm;
	return ok({
		distanceKm: roundTo(input.distanceKm, 4),
		timeSec: Math.round(input.timeSec),
		paceSecPerKm: roundTo(paceSecPerKm, 2),
		paceSecPerMile: roundTo(paceSecPerKm * SECONDS_PER_MILE_FACTOR, 2),
		speedKmh: roundTo(input.distanceKm / (input.timeSec / 3600), 2)
	});
}
import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * RPE-to-load lookup (M4-T3). RPE rates effort by reps left in
 * reserve (10 = no reps left). The chart anchors each whole RPE to
 * the percent of one-rep max a lifter typically holds at that
 * effort; half-steps interpolate linearly between anchors, which
 * keeps the lookup total over 1 to 10 without a second table.
 */
export const RPE_TO_LOAD_FORMULA_NAME =
	'Load = one-rep max x chart percent for the RPE (linear between half-steps)';
export const RPE_TO_LOAD_EXPLANATION =
	'RPE-to-load turns a rated effort into a load: pick the RPE you want to train at and the chart gives that share of your one-rep max. RPE 10 is a true maximum single; each step down leaves roughly another rep in reserve. The chart is a guide, so adjust to bar speed and fatigue.';

export interface RpeAnchor {
	rpe: number;
	percentOneRepMax: number;
}

export const RPE_CHART: RpeAnchor[] = [
	{ rpe: 1, percentOneRepMax: 55 },
	{ rpe: 2, percentOneRepMax: 60 },
	{ rpe: 3, percentOneRepMax: 65 },
	{ rpe: 4, percentOneRepMax: 70 },
	{ rpe: 5, percentOneRepMax: 75 },
	{ rpe: 6, percentOneRepMax: 80 },
	{ rpe: 7, percentOneRepMax: 85 },
	{ rpe: 8, percentOneRepMax: 90 },
	{ rpe: 9, percentOneRepMax: 95 },
	{ rpe: 10, percentOneRepMax: 100 }
];

export interface RpeToLoadInput {
	oneRepMaxKg: number;
	rpe: number;
}

export interface RpeToLoadValue {
	oneRepMaxKg: number;
	rpe: number;
	percentOneRepMax: number;
	loadKg: number;
	/** 10 minus RPE: reps the lifter feels remain. */
	repsInReserve: number;
}

/** Chart percent for any RPE in [1, 10], linear between anchors. */
export function percentForRpe(rpe: number): number {
	if (rpe <= 1) return RPE_CHART[0].percentOneRepMax;
	if (rpe >= 10) return RPE_CHART[RPE_CHART.length - 1].percentOneRepMax;
	for (let i = 0; i < RPE_CHART.length - 1; i += 1) {
		const low = RPE_CHART[i];
		const high = RPE_CHART[i + 1];
		if (rpe >= low.rpe && rpe <= high.rpe) {
			const fraction = (rpe - low.rpe) / (high.rpe - low.rpe);
			return low.percentOneRepMax + fraction * (high.percentOneRepMax - low.percentOneRepMax);
		}
	}
	return RPE_CHART[RPE_CHART.length - 1].percentOneRepMax;
}

export function calculateRpeToLoad(input: RpeToLoadInput): Outcome<RpeToLoadValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'oneRepMaxKg', 'One-rep max load', input.oneRepMaxKg, {
		above: 0,
		atMost: 2000
	});
	checkNumber(errors, 'rpe', 'RPE', input.rpe, { atLeast: 1, atMost: 10 });
	if (hasErrors(errors)) return fail(errors);

	const percentOneRepMax = roundTo(percentForRpe(input.rpe), 2);
	return ok({
		oneRepMaxKg: input.oneRepMaxKg,
		rpe: input.rpe,
		percentOneRepMax,
		loadKg: roundTo((input.oneRepMaxKg * percentOneRepMax) / 100, 2),
		repsInReserve: roundTo(10 - input.rpe, 2)
	});
}
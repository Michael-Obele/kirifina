import { checkNumber, fail, hasErrors, ok, type Outcome } from './shared.ts';

/**
 * Heart-rate zones from maximum heart rate (M4-T3): five zones as
 * percentages of max HR. Boundaries are low-inclusive and
 * high-exclusive (a bpm at a boundary belongs to the higher zone),
 * except the top zone, whose high end is the maximum itself and is
 * included. Adjacent zones therefore share a boundary value without
 * sharing any bpm: each label states both ends explicitly.
 */
export const HEART_RATE_ZONES_FORMULA_NAME = 'Zone bpm = percentage x maximum heart rate';
export const HEART_RATE_ZONES_EXPLANATION =
	'Heart-rate zones split effort from easy recovery to maximum by share of your top heart rate. Zone 2 is conversation-pace aerobic work; zones 4 and 5 are hard efforts to use in short doses. A measured max beats any age formula.';

export interface HeartRateZonesInput {
	maxHeartRateBpm: number;
}

export interface HeartRateZone {
	name: string;
	percentLow: number;
	percentHigh: number;
	lowBpm: number;
	/** Boundary bpm: exclusive for zones 1-4, the inclusive maximum in zone 5. */
	highBpm: number;
	/** e.g. '95 to below 114 bpm' (zone 5: '171 to 190 bpm, top included'). */
	bpmLabel: string;
	/** e.g. '50 to below 60% of max' (zone 5: '90 to 100% of max'). */
	percentLabel: string;
	boundaryNote: string;
}

export interface HeartRateZonesValue {
	maxHeartRateBpm: number;
	zones: HeartRateZone[];
}

const ZONE_DEFS: { name: string; low: number; high: number }[] = [
	{ name: 'Zone 1 - Recovery', low: 50, high: 60 },
	{ name: 'Zone 2 - Aerobic base', low: 60, high: 70 },
	{ name: 'Zone 3 - Tempo', low: 70, high: 80 },
	{ name: 'Zone 4 - Threshold', low: 80, high: 90 },
	{ name: 'Zone 5 - Maximum', low: 90, high: 100 }
];

export function calculateHeartRateZones(
	input: HeartRateZonesInput
): Outcome<HeartRateZonesValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'maxHeartRateBpm', 'Maximum heart rate', input.maxHeartRateBpm, {
		atLeast: 80,
		atMost: 220,
		integer: true
	});
	if (hasErrors(errors)) return fail(errors);

	const max = input.maxHeartRateBpm;
	return ok({
		maxHeartRateBpm: max,
		zones: ZONE_DEFS.map((zone) => {
			const lowBpm = Math.round((max * zone.low) / 100);
			const highBpm = Math.round((max * zone.high) / 100);
			const isTop = zone.high >= 100;
			return {
				name: zone.name,
				percentLow: zone.low,
				percentHigh: zone.high,
				lowBpm,
				highBpm,
				bpmLabel: isTop
					? lowBpm + ' to ' + highBpm + ' bpm, top included'
					: lowBpm + ' to below ' + highBpm + ' bpm',
				percentLabel: isTop
					? zone.low + ' to ' + zone.high + '% of max'
					: zone.low + ' to below ' + zone.high + '% of max',
				boundaryNote: isTop
					? 'Low end included, high end included (maximum).'
					: 'Low end included, high end excluded: a bpm at the top boundary belongs to the next zone.'
			};
		})
	});
}
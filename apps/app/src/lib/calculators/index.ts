import {
	BMI_EXPLANATION,
	BMI_FORMULA_NAME
} from './bmi.ts';
import {
	BODY_FAT_EXPLANATION,
	BODY_FAT_FORMULA_NAME
} from './body-fat.ts';
import {
	CALORIE_TARGET_EXPLANATION,
	CALORIE_TARGET_FORMULA_NAME
} from './calorie-target.ts';
import {
	HEART_RATE_ZONES_EXPLANATION,
	HEART_RATE_ZONES_FORMULA_NAME
} from './heart-rate-zones.ts';
import {
	MACRO_SPLIT_EXPLANATION,
	MACRO_SPLIT_FORMULA_NAME
} from './macro-split.ts';
import {
	MAINTENANCE_EXPLANATION,
	MAINTENANCE_FORMULA_NAME
} from './maintenance-calories.ts';
import {
	ONE_REP_MAX_EXPLANATION,
	ONE_REP_MAX_FORMULA_NAME
} from './one-rep-max.ts';
import {
	PACE_EXPLANATION,
	PACE_FORMULA_NAME
} from './pace.ts';
import {
	PERCENTAGE_TABLE_EXPLANATION,
	PERCENTAGE_TABLE_FORMULA_NAME
} from './percentage-table.ts';
import {
	PLATES_PER_SIDE_EXPLANATION,
	PLATES_PER_SIDE_FORMULA_NAME
} from './plates-per-side.ts';
import {
	RPE_TO_LOAD_EXPLANATION,
	RPE_TO_LOAD_FORMULA_NAME
} from './rpe-to-load.ts';
import {
	SESSION_VOLUME_EXPLANATION,
	SESSION_VOLUME_FORMULA_NAME
} from './session-volume.ts';

/**
 * The twelve Tools calculators (M4-T3), in brief order. Each entry
 * carries the formula name and the plain-language meaning of the
 * number, shown on its panel. Pure functions live in their own
 * modules beside this registry and are re-exported below.
 */
export const CALCULATOR_IDS = [
	'one-rep-max',
	'percentage-table',
	'plates-per-side',
	'session-volume',
	'bmi',
	'body-fat',
	'maintenance-calories',
	'calorie-target',
	'macro-split',
	'pace',
	'heart-rate-zones',
	'rpe-to-load'
] as const;

export type CalculatorId = (typeof CALCULATOR_IDS)[number];

export interface CalculatorCatalogEntry {
	id: CalculatorId;
	title: string;
	blurb: string;
	formulaName: string;
	explanation: string;
}

export const CALCULATOR_CATALOG: CalculatorCatalogEntry[] = [
	{
		id: 'one-rep-max',
		title: 'Estimated 1RM',
		blurb: 'Five named formulas plus a consensus from one set.',
		formulaName: ONE_REP_MAX_FORMULA_NAME,
		explanation: ONE_REP_MAX_EXPLANATION
	},
	{
		id: 'percentage-table',
		title: 'Percentage of max',
		blurb: 'Loads at 50% to 100% of your one-rep max.',
		formulaName: PERCENTAGE_TABLE_FORMULA_NAME,
		explanation: PERCENTAGE_TABLE_EXPLANATION
	},
	{
		id: 'plates-per-side',
		title: 'Plates per side',
		blurb: 'What to load on each end of the bar for a target.',
		formulaName: PLATES_PER_SIDE_FORMULA_NAME,
		explanation: PLATES_PER_SIDE_EXPLANATION
	},
	{
		id: 'session-volume',
		title: 'Session volume',
		blurb: 'Total load x reps across a session of sets.',
		formulaName: SESSION_VOLUME_FORMULA_NAME,
		explanation: SESSION_VOLUME_EXPLANATION
	},
	{
		id: 'bmi',
		title: 'BMI',
		blurb: 'Weight for height, with the healthy weight range.',
		formulaName: BMI_FORMULA_NAME,
		explanation: BMI_EXPLANATION
	},
	{
		id: 'body-fat',
		title: 'Body fat by tape',
		blurb: 'US Navy circumference estimate from four measures.',
		formulaName: BODY_FAT_FORMULA_NAME,
		explanation: BODY_FAT_EXPLANATION
	},
	{
		id: 'maintenance-calories',
		title: 'Maintenance calories',
		blurb: 'Mifflin-St Jeor BMR scaled by your activity.',
		formulaName: MAINTENANCE_FORMULA_NAME,
		explanation: MAINTENANCE_EXPLANATION
	},
	{
		id: 'calorie-target',
		title: 'Calorie target by goal',
		blurb: 'Lose, maintain or gain from a maintenance figure.',
		formulaName: CALORIE_TARGET_FORMULA_NAME,
		explanation: CALORIE_TARGET_EXPLANATION
	},
	{
		id: 'macro-split',
		title: 'Macro split',
		blurb: 'Grams of protein, carbohydrate and fat for a target.',
		formulaName: MACRO_SPLIT_FORMULA_NAME,
		explanation: MACRO_SPLIT_EXPLANATION
	},
	{
		id: 'pace',
		title: 'Pace',
		blurb: 'Pace and speed from a distance and a finish time.',
		formulaName: PACE_FORMULA_NAME,
		explanation: PACE_EXPLANATION
	},
	{
		id: 'heart-rate-zones',
		title: 'Heart-rate zones',
		blurb: 'Five zones as bpm bands from your maximum.',
		formulaName: HEART_RATE_ZONES_FORMULA_NAME,
		explanation: HEART_RATE_ZONES_EXPLANATION
	},
	{
		id: 'rpe-to-load',
		title: 'RPE to load',
		blurb: 'Chart percent of max for a rated effort, as a load.',
		formulaName: RPE_TO_LOAD_FORMULA_NAME,
		explanation: RPE_TO_LOAD_EXPLANATION
	}
];

export function calculatorById(id: string): CalculatorCatalogEntry | undefined {
	return CALCULATOR_CATALOG.find((entry) => entry.id === id);
}

export function isCalculatorId(id: string): id is CalculatorId {
	return (CALCULATOR_IDS as readonly string[]).includes(id);
}

export * from './shared.ts';
export * from './one-rep-max.ts';
export * from './percentage-table.ts';
export * from './plates-per-side.ts';
export * from './session-volume.ts';
export * from './bmi.ts';
export * from './body-fat.ts';
export * from './maintenance-calories.ts';
export * from './calorie-target.ts';
export * from './macro-split.ts';
export * from './pace.ts';
export * from './heart-rate-zones.ts';
export * from './rpe-to-load.ts';
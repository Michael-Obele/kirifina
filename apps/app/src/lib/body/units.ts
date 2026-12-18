import type { BodyRecordKind, UnitsPreference } from '@kirifina/shared';

/**
 * Shared display-units formatting (M4-T2). This is the one helper every
 * load/body display goes through: Progress, the live session, History,
 * Body records and the units setting in More.
 *
 * Storage is always canonical metric (kg for loads and weight, cm for
 * measurements). Display converts at render time only, so a kg reader and
 * a lb reader see the same stored numbers in their own units.
 */
export const LB_PER_KG = 2.2046226218;
export const CM_PER_INCH = 2.54;

export function convertKgToDisplay(kg: number, units: UnitsPreference): number {
	return units === 'imperial' ? kg * LB_PER_KG : kg;
}

export function convertDisplayToKg(displayValue: number, units: UnitsPreference): number {
	return units === 'imperial' ? displayValue / LB_PER_KG : displayValue;
}

export function convertCmToDisplay(cm: number, units: UnitsPreference): number {
	return units === 'imperial' ? cm / CM_PER_INCH : cm;
}

export function convertDisplayToCm(displayValue: number, units: UnitsPreference): number {
	return units === 'imperial' ? displayValue * CM_PER_INCH : displayValue;
}

export function displayWeightUnitLabel(units: UnitsPreference): string {
	return units === 'imperial' ? 'lb' : 'kg';
}

export function displayLengthUnitLabel(units: UnitsPreference): string {
	return units === 'imperial' ? 'in' : 'cm';
}

/** Backwards-compatible name used by the Progress screen and charts. */
export function displayUnitLabel(units: UnitsPreference): string {
	return displayWeightUnitLabel(units);
}

export function isWeightKind(kind: BodyRecordKind): boolean {
	return kind === 'weight';
}

/** Canonical storage unit for a body-record kind (shared schema rule). */
export function canonicalUnitForKind(kind: BodyRecordKind): 'kg' | 'cm' {
	return kind === 'weight' ? 'kg' : 'cm';
}

/** Display unit label for a body-record kind under a units preference. */
export function displayUnitForKind(kind: BodyRecordKind, units: UnitsPreference): string {
	return isWeightKind(kind) ? displayWeightUnitLabel(units) : displayLengthUnitLabel(units);
}

/** Convert a canonical stored value to the number shown for its kind. */
export function canonicalToDisplayValue(
	kind: BodyRecordKind,
	canonicalValue: number,
	units: UnitsPreference
): number {
	return isWeightKind(kind)
		? convertKgToDisplay(canonicalValue, units)
		: convertCmToDisplay(canonicalValue, units);
}

/** Convert a number typed in display units back to canonical storage. */
export function displayToCanonicalValue(
	kind: BodyRecordKind,
	displayValue: number,
	units: UnitsPreference
): number {
	const canonical = isWeightKind(kind)
		? convertDisplayToKg(displayValue, units)
		: convertDisplayToCm(displayValue, units);
	return roundCanonical(canonical);
}

/** Canonical values are stored to two decimals so a lb/inch entry
 * round-trips back to the number the user typed. */
export function roundCanonical(value: number): number {
	return Math.round(value * 100) / 100;
}

/** Plain display number (already in display units): no decimals at 100+, one below. */
export function formatDisplayNumber(value: number): string {
	return new Intl.NumberFormat(undefined, {
		minimumFractionDigits: 0,
		maximumFractionDigits: value >= 100 ? 0 : 1
	}).format(value);
}

/** Precise display number for an editable field, so re-saving an untouched
 * converted value (for example 220.46 lb for 100 kg) does not drift.
 * Values within 0.05 of a whole number snap to it: a 180 lb record stored
 * as 81.65 kg round-trips to 180.006 lb and must prefill as 180, not 180.01. */
export function formatDisplayInputValue(value: number): string {
	const nearestWhole = Math.round(value);
	const cleaned =
		Math.abs(value - nearestWhole) < 0.05 ? nearestWhole : Math.round(value * 100) / 100;
	return new Intl.NumberFormat(undefined, {
		minimumFractionDigits: 0,
		maximumFractionDigits: 2
	}).format(cleaned);
}

/** Compact axis number (already in display units): 2750 becomes 2.8k. */
export function formatDisplayNumberCompact(value: number): string {
	if (value >= 1000) {
		const scaled = value / 1000;
		return (Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1)) + 'k';
	}
	return formatDisplayNumber(value);
}

/** Canonical kg formatted for the reader unit setting, without the unit suffix. */
export function formatDisplayWeight(kg: number, units: UnitsPreference): string {
	return formatDisplayNumber(convertKgToDisplay(kg, units));
}

/** Canonical kg with its display suffix, ready for a load figure. */
export function formatLoadKg(kg: number, units: UnitsPreference): string {
	return formatDisplayWeight(kg, units) + ' ' + displayWeightUnitLabel(units);
}

/** Canonical kg as an editable display-unit string. */
export function displayWeightInputValue(kg: number | null, units: UnitsPreference): string {
	if (kg === null) return '';
	return formatDisplayInputValue(convertKgToDisplay(kg, units));
}

/** A body-record value formatted in the reader units, with suffix. */
export function formatBodyValue(
	kind: BodyRecordKind,
	canonicalValue: number,
	units: UnitsPreference
): string {
	return (
		formatDisplayNumber(canonicalToDisplayValue(kind, canonicalValue, units)) +
		' ' +
		displayUnitForKind(kind, units)
	);
}

/** A canonical delta expressed in display units with the suffix. */
export function formatBodyDelta(
	kind: BodyRecordKind,
	canonicalDelta: number,
	units: UnitsPreference
): string {
	const displayDelta = canonicalToDisplayValue(kind, canonicalDelta, units);
	const magnitude = formatDisplayNumber(Math.abs(displayDelta));
	return magnitude + ' ' + displayUnitForKind(kind, units);
}

/** Long-form units name for explanatory copy. */
export function unitsPreferenceLabel(units: UnitsPreference): string {
	return units === 'imperial' ? 'Pounds and inches' : 'Kilograms and centimetres';
}

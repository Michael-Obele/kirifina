/**
 * Shared helpers for the twelve Tools calculators (M4-T3).
 *
 * Every calculator is a pure function: canonical metric inputs in
 * (kilograms, centimetres, seconds, kcal), a value out, or per-field
 * errors keyed by the input field name so screens can sit each error
 * under its input. Display-unit conversion happens only at the screen
 * edge through $lib/body/units, so a kg reader and a lb reader compute
 * the same canonical result.
 */

export type FieldErrors = Record<string, string>;

export type Outcome<T> =
	| { ok: true; value: T }
	| { ok: false; errors: FieldErrors };

export function ok<T>(value: T): Outcome<T> {
	return { ok: true, value };
}

export function fail<T>(errors: FieldErrors): Outcome<T> {
	return { ok: false, errors };
}

export function hasErrors(errors: FieldErrors): boolean {
	return Object.keys(errors).length > 0;
}

export function roundTo(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	return Math.round(value * factor) / factor;
}

export interface NumberRule {
	/** Value must be strictly above this bound. */
	above?: number;
	/** Value must be at least this bound. */
	atLeast?: number;
	/** Value must be at most this bound. */
	atMost?: number;
	integer?: boolean;
}

/**
 * Validate one numeric field and record a plain-language error under
 * its key. Returns true when the value is usable for computation.
 */
export function checkNumber(
	errors: FieldErrors,
	field: string,
	label: string,
	value: number,
	rule: NumberRule = {}
): boolean {
	if (!Number.isFinite(value)) {
		errors[field] = label + ' must be a number.';
		return false;
	}
	if (rule.integer === true && !Number.isInteger(value)) {
		errors[field] = label + ' must be a whole number.';
		return false;
	}
	if (rule.above !== undefined && !(value > rule.above)) {
		errors[field] = label + ' must be greater than ' + rule.above + '.';
		return false;
	}
	if (rule.atLeast !== undefined && value < rule.atLeast) {
		errors[field] =
			rule.atMost !== undefined
				? label + ' must be between ' + rule.atLeast + ' and ' + rule.atMost + '.'
				: label + ' must be at least ' + rule.atLeast + '.';
		return false;
	}
	if (rule.atMost !== undefined && value > rule.atMost) {
		errors[field] =
			rule.atLeast !== undefined
				? label + ' must be between ' + rule.atLeast + ' and ' + rule.atMost + '.'
				: label + ' must be at most ' + rule.atMost + '.';
		return false;
	}
	return true;
}
import * as v from 'valibot';
import {
	CustomExerciseSchema,
	IsoDateSchema,
	WorkoutSchema,
	WorkoutSetSchema,
	type BodyRegion,
	type CustomExercise,
	type Equipment,
	type ExerciseCatalogueEntry
} from '@kirifina/shared';
import type {
	BuilderRow,
	ImportContext,
	ImportRecordSet,
	ParseResult,
	SkippedImportRow,
	WorkoutSpecimen
} from './types';

/**
 * Shared import builder (M5-T1): value parsing (dates, numbers, units),
 * exercise-name resolution against the catalogue and existing custom
 * exercises, grouping set rows into workouts, deterministic record ids,
 * and the final Valibot validation net.
 *
 * Deterministic ids matter for the collision rule: the same source
 * identity always derives the same uuid, so importing the same file
 * twice produces ids that already exist on the device. apply.ts then
 * remaps those to fresh ids instead of overwriting — a colliding
 * import becomes a new record tied to the source (its workout notes
 * carry the provenance line), never a silent overwrite.
 *
 * The hash below is FNV-1a with four independent states, used only to
 * turn a source identity into a stable uuid. It is a dedupe identity,
 * not a security digest.
 */

const LB_TO_KG = 0.45359237;

export function round3(value: number): number {
	return Math.round(value * 1000) / 1000;
}

/** Convert a weight to canonical kilograms (rounded to 3 decimals so
 * lb conversions do not trail float noise into stored records). */
export function toKg(value: number, unit: 'kg' | 'lb'): number {
	return unit === 'lb' ? round3(value * LB_TO_KG) : value;
}

export interface NumberCell {
	ok: boolean;
	value: number | null;
}

/** Normalize a numeric cell to a plain decimal string, or null when
 * the cell is not a strict decimal number.
 *
 * Accepted spellings (no hex, no exponent, no internal spaces):
 * - plain decimal: "12", "12.5", ".5", with an optional leading sign;
 * - en-US thousands: "1,234" / "1,234.5" (commas every three digits);
 * - decimal comma: "12,5" (a single comma that is not a valid
 *   thousands grouping reads as the decimal separator, so "12,5" is
 *   12.5, never 125);
 * - de-DE style: "1.234,5" (dot thousands, comma decimal).
 * A lone dot is always a decimal point ("1.234" is 1.234), matching
 * the exports these adapters read. */
export function normalizeNumberText(text: string): string | null {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	const sign = trimmed.startsWith('-') ? '-' : trimmed.startsWith('+') ? '+' : '';
	const body = sign === '' ? trimmed : trimmed.slice(1);
	if (body === '' || !/^[0-9][0-9.,]*$|^[.,][0-9]+$/.test(body)) {
		// Also reject a bare "." or "," and any stray characters.
		if (!/^\d[\d.,]*$|^\.\d+$/.test(body)) return null;
	}
	const usThousands = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
	const deThousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/;
	const decimalComma = /^\d+,\d+$/;
	const plain = /^(\d+(\.\d*)?|\.\d+)$/;
	if (usThousands.test(body)) {
		return sign + body.replace(/,/g, '');
	}
	if (/\.\d{3}(\.\d{3})*,/.test(body) && deThousands.test(body)) {
		return sign + body.replace(/\./g, '').replace(',', '.');
	}
	if (decimalComma.test(body)) {
		return body.includes('.')
			? null
			: sign + body.replace(',', '.');
	}
	if (plain.test(body)) return sign + body;
	return null;
}

/** Parse a numeric cell. Empty is ok with a null value; text that is
 * not a strict decimal number (see normalizeNumberText) is not ok, so
 * the caller can skip the row with a reason naming the cell instead
 * of guessing. Hex ("0x10") and exponent ("1e3") spellings are not
 * accepted: no documented export uses them for weights/reps. */
export function parseNumberCell(text: string): NumberCell {
	if (text.trim() === '') return { ok: true, value: null };
	const normalized = normalizeNumberText(text);
	if (normalized === null) return { ok: false, value: null };
	const value = Number(normalized);
	if (!Number.isFinite(value)) return { ok: false, value: null };
	return { ok: true, value };
}

/** Parse an integer cell (reps, seconds). "8.0" is accepted; "8.5" is
 * not an integer and is reported as not ok. */
export function parseIntCell(text: string): NumberCell {
	const parsed = parseNumberCell(text);
	if (!parsed.ok || parsed.value === null) return parsed;
	if (!Number.isInteger(parsed.value)) return { ok: false, value: null };
	return parsed;
}

/** Unicode-aware slug: NFKD splits accented letters ("é" -> "e" +
 * combining mark, stripped below), and letters/digits from every
 * script (\p{L}/\p{N}) are kept, so distinct non-Latin names stay
 * distinct instead of collapsing to one slug. A name with no letters
 * or digits at all (emoji/symbols only) falls back to a hash of the
 * original text, so two different such names still differ. */
export function slugify(text: string): string {
	const slug = text
		.normalize('NFKD')
		.toLowerCase()
		.replace(/\p{M}/gu, '')
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+/, '')
		.replace(/-+$/, '');
	if (slug.length > 0) return slug;
	return 'exercise-' + fnv1a32(text, 0x811c9dc5, 0x01000193).toString(16).padStart(8, '0');
}

const MONTHS: Record<string, number> = {
	jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
	may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
	september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};

function pad2(value: number): string {
	return String(value).padStart(2, '0');
}

function isValidDateParts(year: number, month: number, day: number): boolean {
	return v.safeParse(IsoDateSchema, String(year) + '-' + pad2(month) + '-' + pad2(day)).success;
}

export type SourceDateOrder = 'day-first' | 'month-first';

export interface SourceDateParseOptions {
	/** How numeric a/b/yyyy (and a-b-yyyy) dates read for this source.
	 * Each adapter passes its own documented order; without one the
	 * historical defaults apply (dash = day-first, slash = month-first). */
	dateOrder?: SourceDateOrder;
}

export interface ParsedSourceDateTime {
	date: string;
	iso: string | null;
	/** True when both day/month readings were valid calendar dates and
	 * differ, so the adapter's date order decided the result. Adapters
	 * surface this in the import report instead of swapping silently. */
	ambiguous?: boolean;
}

function buildParsed(
	year: number,
	month: number,
	day: number,
	hour: number | null,
	minute: number | null,
	second: number | null
): ParsedSourceDateTime | null {
	if (!isValidDateParts(year, month, day)) return null;
	const date = String(year) + '-' + pad2(month) + '-' + pad2(day);
	if (hour === null) return { date, iso: null };
	if (hour > 23 || (minute ?? 0) > 59 || (second ?? 0) > 59) return null;
	const iso =
		date + 'T' + pad2(hour) + ':' + pad2(minute ?? 0) + ':' + pad2(second ?? 0) + '.000Z';
	return { date, iso };
}

/**
 * Parse the datetime spellings the documented exports use:
 * - 2026-03-28, 2026-03-28 17:29(:00), ISO with T and an optional zone
 *   (a zoned value is converted to UTC, so its date is the UTC date)
 * - 2026/03/28 with an optional time (StrongLifts)
 * - 28 Mar 2025, 17:29 (Hevy) and Oct 13, 2026, 9:50 PM (Hevy US
 *   locale, month name first with a 12-hour clock)
 * - 28-03-2026 (FitNotes Android writes dd-mm-yyyy — its own sample
 *   rows with days above 12 pin the order; assumed dd-mm throughout)
 * - 03/28/2026 (month-first US, only when the year comes last in
 *   slashes; read after the yyyy/mm/dd form)
 * Naive times are treated as UTC wall time, which keeps the stored
 * date equal to the date the source shows.
 */
function buildNumericParsed(
	year: number,
	first: number,
	second: number,
	layout: 'dash' | 'slash',
	order: SourceDateOrder | undefined,
	hour: number | null,
	minute: number | null,
	secondValue: number | null
): ParsedSourceDateTime | null {
	const dayFirstValid = isValidDateParts(year, second, first);
	const monthFirstValid = isValidDateParts(year, first, second);
	const fallback: SourceDateOrder = layout === 'dash' ? 'day-first' : 'month-first';
	const chosen: SourceDateOrder =
		order ?? fallback;
	let useDayFirst: boolean;
	let ambiguous = false;
	if (dayFirstValid && monthFirstValid) {
		ambiguous = first !== second;
		useDayFirst = chosen === 'day-first';
	} else if (dayFirstValid) {
		useDayFirst = true;
	} else if (monthFirstValid) {
		useDayFirst = false;
	} else {
		useDayFirst = chosen === 'day-first';
	}
	const month = useDayFirst ? second : first;
	const day = useDayFirst ? first : second;
	const parsed = buildParsed(year, month, day, hour, minute, secondValue);
	if (parsed === null) return null;
	return ambiguous ? { ...parsed, ambiguous: true } : parsed;
}

/** Hour from a 12-hour clock cell, or null when the meridiem is
 * present but the hour is outside 1-12. A missing hour stays null
 * (date-only) and a missing meridiem leaves the 24-hour value. */
function hourWithMeridiem(
	hourText: string | undefined,
	meridiemText: string | undefined
): number | null {
	if (hourText === undefined) return null;
	const hour = Number(hourText);
	if (meridiemText === undefined) return hour;
	if (hour < 1 || hour > 12) return null;
	const meridiem = meridiemText.toLowerCase();
	if (meridiem === 'am') return hour === 12 ? 0 : hour;
	return hour === 12 ? 12 : hour + 12;
}

export function parseSourceDateTime(
	raw: string,
	options?: SourceDateParseOptions | SourceDateOrder
): ParsedSourceDateTime | null {
	const dateOrder: SourceDateOrder | undefined =
		typeof options === 'string' ? options : options?.dateOrder;
	const value = raw.trim();
	if (value === '') return null;

	const zoned = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?([Zz]|[+-]\d{2}:?\d{2})$/.exec(value);
	if (zoned !== null) {
		const parsed = new Date(value.replace(' ', 'T'));
		if (Number.isNaN(parsed.getTime())) return null;
		const iso = parsed.toISOString();
		return { date: iso.slice(0, 10), iso };
	}

	const dashed = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[Tt ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
	if (dashed !== null) {
		return buildParsed(
			Number(dashed[1]), Number(dashed[2]), Number(dashed[3]),
			dashed[4] === undefined ? null : Number(dashed[4]),
			dashed[5] === undefined ? null : Number(dashed[5]),
			dashed[6] === undefined ? null : Number(dashed[6])
		);
	}

	const slashedYmd = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
	if (slashedYmd !== null) {
		return buildParsed(
			Number(slashedYmd[1]), Number(slashedYmd[2]), Number(slashedYmd[3]),
			slashedYmd[4] === undefined ? null : Number(slashedYmd[4]),
			slashedYmd[5] === undefined ? null : Number(slashedYmd[5]),
			slashedYmd[6] === undefined ? null : Number(slashedYmd[6])
		);
	}

	const hevyStyle =
		/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:,?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?/.exec(
			value
		);
	if (hevyStyle !== null) {
		const month = MONTHS[hevyStyle[2].toLowerCase()];
		if (month === undefined) return null;
		const hour = hourWithMeridiem(hevyStyle[4], hevyStyle[7]);
		if (hevyStyle[4] !== undefined && hour === null) return null;
		return buildParsed(
			Number(hevyStyle[3]), month, Number(hevyStyle[1]),
			hour,
			hevyStyle[5] === undefined ? null : Number(hevyStyle[5]),
			hevyStyle[6] === undefined ? null : Number(hevyStyle[6])
		);
	}

	// Hevy US locale writes the month name first on a 12-hour clock:
	// "Oct 13, 2026, 9:50 PM" (seen in a real export 2026-12-10).
	const monthFirstStyle =
		/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:,?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?/i.exec(
			value
		);
	if (monthFirstStyle !== null) {
		const month = MONTHS[monthFirstStyle[1].toLowerCase()];
		if (month === undefined) return null;
		const hour = hourWithMeridiem(monthFirstStyle[4], monthFirstStyle[7]);
		if (monthFirstStyle[4] !== undefined && hour === null) return null;
		return buildParsed(
			Number(monthFirstStyle[3]), month, Number(monthFirstStyle[2]),
			hour,
			monthFirstStyle[5] === undefined ? null : Number(monthFirstStyle[5]),
			monthFirstStyle[6] === undefined ? null : Number(monthFirstStyle[6])
		);
	}

	const numericDash = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:[ ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
	if (numericDash !== null) {
		return buildNumericParsed(
			Number(numericDash[3]), Number(numericDash[1]), Number(numericDash[2]), 'dash', dateOrder,
			numericDash[4] === undefined ? null : Number(numericDash[4]),
			numericDash[5] === undefined ? null : Number(numericDash[5]),
			numericDash[6] === undefined ? null : Number(numericDash[6])
		);
	}

	const numericSlash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
	if (numericSlash !== null) {
		return buildNumericParsed(
			Number(numericSlash[3]), Number(numericSlash[1]), Number(numericSlash[2]), 'slash', dateOrder,
			numericSlash[4] === undefined ? null : Number(numericSlash[4]),
			numericSlash[5] === undefined ? null : Number(numericSlash[5]),
			numericSlash[6] === undefined ? null : Number(numericSlash[6])
		);
	}

	return null;
}

/** Clock durations: HH:MM:SS, MM:SS, or a bare second count. */
export function parseClockDuration(text: string): number | null {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	const parts = trimmed.split(':');
	if (parts.some((part) => !/^\d+$/.test(part.trim()))) return null;
	const numbers = parts.map((part) => Number(part.trim()));
	if (numbers.length === 3) {
		if (numbers[1] > 59 || numbers[2] > 59) return null;
		return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
	}
	if (numbers.length === 2) {
		if (numbers[1] > 59) return null;
		return numbers[0] * 60 + numbers[1];
	}
	if (numbers.length === 1) return numbers[0];
	return null;
}

/** Human durations such as "1h 9m", "58m", "2h 38m 12s". Returns null
 * when the text is not exactly a sequence of number+unit pieces. */
export function parseHumanDuration(text: string): number | null {
	const trimmed = text.trim().toLowerCase();
	if (trimmed === '') return null;
	const pieces = [...trimmed.matchAll(/(\d+(?:\.\d+)?)\s*(h|m|s)\b/g)];
	if (pieces.length === 0) return null;
	const remainder = trimmed.replace(/(\d+(?:\.\d+)?)\s*(h|m|s)\b/g, '').trim();
	if (remainder !== '') return null;
	let total = 0;
	for (const piece of pieces) {
		const value = Number(piece[1]);
		const unit = piece[2];
		total += unit === 'h' ? value * 3600 : unit === 'm' ? value * 60 : value;
	}
	return Math.round(total);
}

/** Normalised key for matching an exercise name against the catalogue:
 * lowercase, parenthetical equipment removed ("Bench Press (Barbell)"
 * becomes "bench press"), punctuation become spaces. */
export function normalizeExerciseKey(name: string): string {
	return name
		.normalize('NFKD')
		.toLowerCase()
		.replace(/\p{M}/gu, '')
		.replace(/\([^)]*\)/g, ' ')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim()
		.replace(/\s+/g, ' ');
}

const EQUIPMENT_WORDS: Array<{ phrase: string; equipment: Equipment }> = [
	{ phrase: 'smith machine', equipment: 'smith-machine' },
	{ phrase: 'barbell', equipment: 'barbell' },
	{ phrase: 'dumbbell', equipment: 'dumbbell' },
	{ phrase: 'kettlebell', equipment: 'kettlebell' },
	{ phrase: 'cable', equipment: 'cable' },
	{ phrase: 'machine', equipment: 'machine' },
	{ phrase: 'band', equipment: 'band' },
	{ phrase: 'bench', equipment: 'bench' }
];

/** Equipment words dropped before comparing two exercise names, so a
 * source name without an equipment word ("Bent Over Row") can still meet
 * the catalogue's equipment-qualified one ("Dumbbell Bent Over Row"). */
const EQUIPMENT_NAME_WORDS = new Set([
	...EQUIPMENT_WORDS.flatMap((entry) => entry.phrase.split(' ')),
	'weighted',
	'assisted'
]);

/** The normalized name with equipment words removed. */
function coreExerciseKey(normalizedKey: string): string {
	return normalizedKey
		.split(' ')
		.filter((word) => word.length > 0 && !EQUIPMENT_NAME_WORDS.has(word))
		.join(' ');
}

/** Equipment guessed from the exercise name itself, for custom
 * exercises an import creates. Names that say nothing give 'other'. */
export function equipmentFromName(name: string): Equipment {
	const key = ' ' + normalizeExerciseKey(name) + ' ';
	for (const word of EQUIPMENT_WORDS) {
		if (key.includes(' ' + word.phrase + ' ')) return word.equipment;
	}
	return 'other';
}

/** Equipment a source name mentions anywhere, including a parenthetical
 * such as "Shoulder Press (Dumbbell)", or null when it names none. */
function equipmentMentionedInName(name: string): Equipment | null {
	const key = ' ' + name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
	for (const word of EQUIPMENT_WORDS) {
		if (key.includes(' ' + word.phrase + ' ')) return word.equipment;
	}
	return null;
}

const CATEGORY_REGIONS: Record<string, BodyRegion> = {
	chest: 'chest',
	pecs: 'chest',
	back: 'back',
	lats: 'back',
	shoulders: 'shoulders',
	delts: 'shoulders',
	biceps: 'biceps',
	arms: 'biceps',
	triceps: 'triceps',
	abs: 'core',
	core: 'core',
	legs: 'quadriceps',
	quads: 'quadriceps',
	quadriceps: 'quadriceps',
	hamstrings: 'hamstrings',
	glutes: 'glutes',
	calves: 'calves',
	forearms: 'forearms'
};

/** Coarse muscle hint from a source category cell (FitNotes). Used
 * only for custom exercises an import creates; anything unmapped
 * falls back to 'full-body'. */
export function regionFromCategory(category: string | undefined): BodyRegion {
	if (category === undefined) return 'full-body';
	const region = CATEGORY_REGIONS[category.trim().toLowerCase()];
	return region ?? 'full-body';
}

function fnv1a32(text: string, seed: number, prime: number): number {
	let hash = seed >>> 0;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, prime) >>> 0;
	}
	return hash >>> 0;
}

/** Stable uuid-shaped id for a source identity string. Same identity
 * in, same id out, on every device: re-imports collide visibly and are
 * remapped by apply.ts instead of overwriting. */
export function deterministicUuid(identity: string): string {
	const parts = [
		fnv1a32(identity, 0x811c9dc5, 0x01000193),
		fnv1a32(identity + '#2', 0x811c9dc5, 0x01000193),
		fnv1a32(identity + '#3', 0x9e3779b1, 0x85ebca6b),
		fnv1a32(identity + '#4', 0x27d4eb2f, 0x165667b1)
	];
	const hex = parts.map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
	const chars = hex.split('');
	chars[12] = '5';
	chars[16] = '89ab'[Number.parseInt(hex.charAt(16), 16) & 3];
	const withVariant = chars.join('');
	return (
		withVariant.slice(0, 8) + '-' +
		withVariant.slice(8, 12) + '-' +
		withVariant.slice(12, 16) + '-' +
		withVariant.slice(16, 20) + '-' +
		withVariant.slice(20, 32)
	);
}

export interface ResolvedExercise {
	exerciseId: string;
	/** Present when this name is new everywhere: the custom exercise the
	 * import should create (slug is the exerciseId sets reference). */
	customSlug: string | null;
	customName: string | null;
}

/**
 * Exercise-name resolution, in order:
 * 1. exact normalised catalogue name, then an exact catalogue alias;
 * 2. exact normalised existing custom-exercise name;
 * 3. source name with a leading equipment word removed ("Barbell
 *    Squat" -> "Squat") when that remainder is a catalogue name;
 * 4. otherwise a new custom exercise keyed by slug.
 * Equipment words are never stripped from the middle: "Incline
 * Dumbbell Press" and "Incline Bench Press" are different catalogue
 * entries, and a middle-strip would silently merge them.
 */
export class ExerciseResolver {
	private catalogueByKey = new Map<string, ExerciseCatalogueEntry>();
	/** Equipment-stripped name -> entry, or null when two catalogue entries
	 * share it (ambiguous names are left to the custom-exercise path). */
	private catalogueByCoreKey = new Map<string, ExerciseCatalogueEntry | null>();
	private customSlugByKey = new Map<string, string>();
	private customSlugs = new Set<string>();

	constructor(catalogue: readonly ExerciseCatalogueEntry[], existingCustoms: readonly CustomExercise[]) {
		for (const entry of catalogue) {
			const key = normalizeExerciseKey(entry.name);
			if (!this.catalogueByKey.has(key)) this.catalogueByKey.set(key, entry);
			for (const alias of entry.aliases) {
				const aliasKey = normalizeExerciseKey(alias);
				if (aliasKey.length > 0 && !this.catalogueByKey.has(aliasKey)) {
					this.catalogueByKey.set(aliasKey, entry);
				}
			}
			const core = coreExerciseKey(key);
			if (core.length > 0) {
				this.catalogueByCoreKey.set(core, this.catalogueByCoreKey.has(core) ? null : entry);
			}
		}
		for (const custom of existingCustoms) {
			const key = normalizeExerciseKey(custom.name);
			if (key.length > 0 && !this.customSlugByKey.has(key)) {
				this.customSlugByKey.set(key, custom.slug ?? custom.id);
			}
			if (custom.slug !== null) this.customSlugs.add(custom.slug);
		}
	}

	resolve(name: string): ResolvedExercise {
		const key = normalizeExerciseKey(name);
		const exact = this.catalogueByKey.get(key);
		if (exact !== undefined) return { exerciseId: exact.id, customSlug: null, customName: null };
		const existingCustom = this.customSlugByKey.get(key);
		if (existingCustom !== undefined) {
			return { exerciseId: existingCustom, customSlug: null, customName: null };
		}
		for (const word of ['smith machine', 'barbell', 'dumbbell', 'kettlebell', 'cable', 'machine', 'weighted', 'assisted']) {
			if (key.startsWith(word + ' ')) {
				const remainder = this.catalogueByKey.get(key.slice(word.length + 1));
				if (remainder !== undefined) {
					return { exerciseId: remainder.id, customSlug: null, customName: null };
				}
			}
		}
		// Same movement, different equipment wording: a source's "Lat
		// Pulldown (Cable)" can meet the catalogue's "Lat Pulldown". Only an
		// unambiguous match is used, and a source that names its equipment
		// must agree with the catalogue entry: "Shoulder Press (Dumbbell)"
		// must not become "Machine Shoulder Press".
		const coreMatch = this.catalogueByCoreKey.get(coreExerciseKey(key));
		const namedEquipment = equipmentMentionedInName(name);
		if (
			coreMatch !== undefined &&
			coreMatch !== null &&
			(namedEquipment === null || coreMatch.equipment === namedEquipment)
		) {
			return { exerciseId: coreMatch.id, customSlug: null, customName: null };
		}
		const slug = slugify(name);
		if (this.customSlugs.has(slug)) {
			return { exerciseId: slug, customSlug: null, customName: null };
		}
		this.customSlugs.add(slug);
		return { exerciseId: slug, customSlug: slug, customName: name.trim() };
	}
}

function firstIssueMessage(issues: readonly v.BaseIssue<unknown>[]): string {
	const first = issues[0];
	return first === undefined ? 'invalid record' : first.message;
}

interface WorkoutGroup {
	key: string;
	date: string;
	title: string;
	startIso: string | null;
	endIso: string | null;
	notes: string[];
	rows: BuilderRow[];
}

export class ImportBuilder {
	private rows: BuilderRow[] = [];
	skipped: SkippedImportRow[] = [];
	private notes = new Set<string>();

	constructor(
		private adapterId: string,
		private label: string,
		private verified: boolean,
		private ctx: ImportContext
	) {}

	addNote(note: string): void {
		this.notes.add(note);
	}

	skip(row: number, reason: string): void {
		this.skipped.push({ row, reason });
	}

	/** The most recently added row, so an adapter can still attach a
	 * following Rest Timer row's seconds to it (Strong). */
	lastRow(): BuilderRow | null {
		return this.rows.length > 0 ? this.rows[this.rows.length - 1] : null;
	}

	addRow(row: BuilderRow): void {
		if (!v.safeParse(IsoDateSchema, row.date).success) {
			this.skip(row.row, 'Date "' + row.date + '" is not a real calendar date.');
			return;
		}
		if (row.exerciseName.trim() === '') {
			this.skip(row.row, 'No exercise name.');
			return;
		}
		if (row.loadKg !== null && (!Number.isFinite(row.loadKg) || row.loadKg < 0)) {
			this.skip(row.row, 'Weight is not a usable number.');
			return;
		}
		if (row.reps !== null && (!Number.isInteger(row.reps) || row.reps < 0)) {
			this.skip(row.row, 'Reps is not a whole number.');
			return;
		}
		if (row.durationSec !== null && (!Number.isInteger(row.durationSec) || row.durationSec < 0)) {
			this.skip(row.row, 'Duration is not a whole number of seconds.');
			return;
		}
		if (row.rpe !== null && (row.rpe < 1 || row.rpe > 10)) row.rpe = null;
		this.rows.push(row);
	}

	finish(): ParseResult {
		const groups = new Map<string, WorkoutGroup>();
		for (const row of this.rows) {
			const key = row.date + '|' + row.workoutGroupKey;
			let group = groups.get(key);
			if (group === undefined) {
				group = {
					key,
					date: row.date,
					title: row.workoutTitle.trim() === '' ? 'Imported workout' : row.workoutTitle.trim(),
					startIso: row.startIso,
					endIso: row.endIso,
					notes: [],
					rows: []
				};
				groups.set(key, group);
			}
			if (group.endIso === null && row.endIso !== null) group.endIso = row.endIso;
			for (const note of row.workoutNotes) {
				const trimmed = note.trim();
				if (trimmed !== '' && !group.notes.includes(trimmed)) group.notes.push(trimmed);
			}
			group.rows.push(row);
		}

		const resolver = new ExerciseResolver(this.ctx.catalogue, this.ctx.existingCustomExercises);
		const workouts: ImportRecordSet['workouts'] = [];
		const sets: ImportRecordSet['sets'] = [];
		const customs: CustomExercise[] = [];
		const customBySlug = new Map<string, CustomExercise>();
		const specimens: WorkoutSpecimen[] = [];
		const identityCounts = new Map<string, number>();

		for (const group of groups.values()) {
			const resolvedByName = new Map<string, ResolvedExercise>();
			const exerciseIdsInOrder: string[] = [];
			// Custom candidates for this group only. They become records
			// below, and only once this group's workout and at least one
			// set referencing them have landed, so a dropped workout or
			// dropped sets never leave orphan customs counted as imported.
			const pendingCustoms = new Map<string, { custom: CustomExercise; firstRow: BuilderRow }>();
			for (const row of group.rows) {
				let resolved = resolvedByName.get(row.exerciseName);
				if (resolved === undefined) {
					resolved = resolver.resolve(row.exerciseName);
					resolvedByName.set(row.exerciseName, resolved);
				}
				if (!exerciseIdsInOrder.includes(resolved.exerciseId)) {
					exerciseIdsInOrder.push(resolved.exerciseId);
				}
				if (resolved.customSlug !== null && resolved.customName !== null) {
					if (!customBySlug.has(resolved.customSlug) && !pendingCustoms.has(resolved.customSlug)) {
						const firstRow = row;
						const custom: CustomExercise = {
							id: deterministicUuid('custom-exercise|' + resolved.customSlug),
							version: 1,
							createdAt: this.ctx.nowIso,
							updatedAt: this.ctx.nowIso,
							deletedAt: null,
							slug: resolved.customSlug,
							name: resolved.customName,
							aliases: [],
							primaryMuscles: [regionFromCategory(firstRow.exerciseCategoryHint)],
							secondaryMuscles: [],
							equipment: equipmentFromName(resolved.customName),
							level: 'beginner',
							artId: null,
							frames: null,
							instructions: [],
							tips: [],
							mediaRefs: []
						};
						pendingCustoms.set(resolved.customSlug, { custom, firstRow });
					}
				}
			}

			const identityBase =
				this.adapterId + '|' + group.date + '|' + (group.startIso ?? 'date-only') + '|' + group.title;
			const seen = identityCounts.get(identityBase) ?? 0;
			identityCounts.set(identityBase, seen + 1);
			const workoutIdentity = identityBase + '|' + String(seen);
			const workoutId = deterministicUuid('workout|' + workoutIdentity);

			const provenance =
				'Imported from ' + this.label + ' on ' + this.ctx.today + '.' +
				(this.verified ? '' : ' Unverified against a real export.');
			const exerciseNotes: string[] = [];
			for (const row of group.rows) {
				const note = row.exerciseNote.trim();
				if (note === '') continue;
				const line = row.exerciseName.trim() + ': ' + note;
				if (!exerciseNotes.includes(line)) exerciseNotes.push(line);
			}
			const notesParts = [provenance, ...group.notes, ...exerciseNotes];
			let notes = notesParts.join('\n');
			if (notes.length > 4000) notes = notes.slice(0, 4000) + '\n[notes truncated]';

			const stampIso = group.startIso ?? group.date + 'T12:00:00.000Z';
			const workout = {
				id: workoutId,
				version: 1,
				createdAt: stampIso,
				updatedAt: stampIso,
				deletedAt: null,
				date: group.date,
				title: group.title,
				routineId: null,
				routineDayId: null,
				placeId: null,
				notes,
				finishedAt: group.endIso ?? group.startIso ?? group.date + 'T12:00:00.000Z'
			};
			const parsedWorkout = v.safeParse(WorkoutSchema, workout);
			if (!parsedWorkout.success) {
				const reason = 'Its workout record failed its check: ' + firstIssueMessage(parsedWorkout.issues);
				for (const row of group.rows) this.skip(row.row, reason);
				continue;
			}

			const groupSets: ImportRecordSet['sets'] = [];
			const setCountsByExercise = new Map<string, number>();
			let order = 0;
			for (const row of group.rows) {
				const resolved = resolvedByName.get(row.exerciseName);
				if (resolved === undefined) continue;
				const occurrence = setCountsByExercise.get(resolved.exerciseId) ?? 0;
				setCountsByExercise.set(resolved.exerciseId, occurrence + 1);
				const setRecord = {
					id: deterministicUuid(
						workoutIdentity + '|set|' + resolved.exerciseId + '|' + String(occurrence)
					),
					version: 1,
					createdAt: stampIso,
					updatedAt: stampIso,
					deletedAt: null,
					workoutId: workoutId,
					exerciseId: resolved.exerciseId,
					order,
					setType: row.setType,
					reps: row.reps,
					loadKg: row.loadKg,
					durationSec: row.durationSec,
					rpe: row.rpe,
					rir: null,
					restSec: row.restSec,
					completed: row.completed ?? true
				};
				const parsedSet = v.safeParse(WorkoutSetSchema, setRecord);
				if (!parsedSet.success) {
					this.skip(row.row, 'Set failed its check: ' + firstIssueMessage(parsedSet.issues));
					continue;
				}
				groupSets.push(parsedSet.output);
				order += 1;
			}

			if (groupSets.length === 0) {
				this.skip(group.rows[0].row, 'No sets from this workout could be imported.');
				continue;
			}

			// The workout and its sets landed: customs these sets use
			// become records now. A custom that fails its check is
			// dropped with a skip on the first row that used it; its
			// sets still land under the slug (the exercise name).
			const landedExerciseIds = new Set(groupSets.map((set) => set.exerciseId));
			for (const [slug, pending] of pendingCustoms) {
				if (!landedExerciseIds.has(slug) || customBySlug.has(slug)) continue;
				const parsedCustom = v.safeParse(CustomExerciseSchema, pending.custom);
				if (!parsedCustom.success) {
					this.skip(
						pending.firstRow.row,
						'Custom exercise "' +
							pending.custom.name +
							'" failed its check: ' +
							firstIssueMessage(parsedCustom.issues) +
							'. Its sets were still imported under that name.'
					);
					continue;
				}
				customBySlug.set(slug, parsedCustom.output);
				customs.push(parsedCustom.output);
			}

			workouts.push(parsedWorkout.output);
			sets.push(...groupSets);
			if (specimens.length < 3) {
				specimens.push({
					date: group.date,
					title: group.title,
					exerciseCount: exerciseIdsInOrder.length,
					setCount: groupSets.length
				});
			}
		}

		const validCustoms = customs;
		const ambiguousDateRows = this.rows.filter((row) => row.dateAmbiguous === true).length;
		if (ambiguousDateRows > 0) {
			this.addNote(
				String(ambiguousDateRows) +
					' date(s) in this file were ambiguous (both the day-first and month-first readings are real calendar dates), so the ' +
					this.label +
					' date order was used. Check those workouts if the days look swapped.'
			);
		}

		const skipped = [...this.skipped].sort((a, b) => a.row - b.row);
		return {
			records: { workouts, sets, customExercises: validCustoms },
			report: {
				adapterId: this.adapterId,
				label: this.label,
				verifiedAgainstRealExport: this.verified,
				imported: workouts.length + sets.length + validCustoms.length,
				workouts: workouts.length,
				sets: sets.length,
				customExercises: validCustoms.length,
				skipped,
				notes: [...this.notes]
			},
			specimens
		};
	}
}
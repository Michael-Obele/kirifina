import * as v from 'valibot';
import {
	BodyRecordSchema,
	JournalEntrySchema,
	BodyRecordKinds,
	type BodyRecord,
	type BodyRecordKind,
	type JournalEntry,
	type Profile,
	type UnitsPreference
} from '@kirifina/shared';
import { isValidDateString, localDateString } from '$lib/progress/progress';
import {
	canonicalUnitForKind,
	displayToCanonicalValue,
	displayUnitForKind,
	formatDisplayInputValue,
	canonicalToDisplayValue
} from './units';

/**
 * Pure body-record and journal logic (M4-T2). Storage stays canonical
 * (kg / cm) and every record is checked with the shared Valibot schemas
 * here, at the boundary, before a repository write. Field errors come
 * back keyed by form field so screens can sit them under their input.
 */

export { isValidDateString, localDateString };

export const BODY_KIND_LABELS: Record<BodyRecordKind, string> = {
	weight: 'Weight',
	neck: 'Neck',
	chest: 'Chest',
	waist: 'Waist',
	hips: 'Hips',
	biceps: 'Biceps',
	forearms: 'Forearms',
	thigh: 'Thigh',
	calf: 'Calf',
	shoulders: 'Shoulders',
	wrist: 'Wrist'
};

export const MEASUREMENT_KINDS = BodyRecordKinds.filter((kind) => kind !== 'weight');
export const ALL_BODY_KINDS = [...BodyRecordKinds];

/** Per-kind upper caps in canonical units (kg for weight, cm for every
 * measurement), matching the calculator caps (1000 kg / 300 cm). Without
 * a cap an absurd entry such as 10,000 kg was stored and distorted every
 * trend; the cap is enforced in validateBodyInput and again in
 * validateBodyRecordCandidate, the boundary every body write passes. */
export const BODY_RECORD_MAX_VALUES: Record<BodyRecordKind, number> = {
	weight: 1000,
	neck: 300,
	chest: 300,
	waist: 300,
	hips: 300,
	biceps: 300,
	forearms: 300,
	thigh: 300,
	calf: 300,
	shoulders: 300,
	wrist: 300
};

function bodyValueCapError(
	kind: BodyRecordKind,
	value: number,
	units: UnitsPreference = 'metric'
): string | null {
	const max = BODY_RECORD_MAX_VALUES[kind];
	if (value <= max) return null;
	// The field is labelled in the reader's units, so the limit is too.
	// No thousands grouping: the message is also asserted by tests and
	// read by screen readers, and grouping depends on the device locale.
	const displayMax = Math.round(canonicalToDisplayValue(kind, max, units) * 100) / 100;
	return (
		'Value must be at most ' +
		String(displayMax) +
		' ' +
		displayUnitForKind(kind, units) +
		'. Enter a value scales or a tape could read.'
	);
}

export function bodyKindLabel(kind: BodyRecordKind): string {
	return BODY_KIND_LABELS[kind];
}

export interface RecordMetaInput {
	id: string;
	version: number;
	createdAt: string;
	updatedAt: string;
	deletedAt: string | null;
}

export function freshMeta(id: string, nowIso: string): RecordMetaInput {
	return { id, version: 1, createdAt: nowIso, updatedAt: nowIso, deletedAt: null };
}

export function bumpedMeta(record: { version: number }, nowIso: string): { version: number; updatedAt: string } {
	return { version: record.version + 1, updatedAt: nowIso };
}

export type BodyFieldErrors = {
	date?: string;
	value?: string;
	kind?: string;
	unit?: string;
	form?: string;
};

export type BodyInputResult =
	| {
			success: true;
			data: { date: string; kind: BodyRecordKind; value: number; unit: 'kg' | 'cm' };
	  }
	| { success: false; errors: BodyFieldErrors };

/** Validate one form entry (kind, date, value typed in display units) and
 * convert it to canonical storage. The shared BodyRecordSchema is the
 * authority: the assembled candidate is parsed with it and any issue is
 * mapped back to its field. */
export function validateBodyInput(input: {
	date: string;
	kind: string;
	valueText: string;
	units: UnitsPreference;
}): BodyInputResult {
	const errors: BodyFieldErrors = {};
	const kind = input.kind as BodyRecordKind;
	if (!(BodyRecordKinds as readonly string[]).includes(input.kind)) {
		errors.kind = 'Choose what you are recording.';
	}
	const date = input.date.trim();
	if (date.length === 0) errors.date = 'Enter the date of this record.';
	else if (!isValidDateString(date)) errors.date = 'Enter a real date, for example 2026-12-10.';

	const valueText = input.valueText.trim().replace(',', '.');
	let displayValue: number | null = null;
	if (valueText.length === 0) errors.value = 'Enter a value.';
	else {
		const parsed = Number(valueText);
		if (!Number.isFinite(parsed)) errors.value = 'Enter a number.';
		else if (parsed <= 0) errors.value = 'Enter a value above zero.';
		else displayValue = parsed;
	}
	if (Object.keys(errors).length > 0 || displayValue === null) {
		return { success: false, errors };
	}
	const value = displayToCanonicalValue(kind, displayValue, input.units);
	const capError = bodyValueCapError(kind, value, input.units);
	if (capError !== null) {
		return { success: false, errors: { value: capError } };
	}
	const candidate = { date, kind, value, unit: canonicalUnitForKind(kind) };
	// The schema check needs record meta; the field mapping below only
	// looks at date/kind/value/unit issues, so a throwaway valid meta works.
	const checked = validateBodyRecordCandidate({
		...freshMeta('00000000-0000-4000-8000-000000000000', '2026-01-01T00:00:00.000Z'),
		...candidate
	});
	if (!checked.success) {
		return { success: false, errors: checked.errors };
	}
	return { success: true, data: candidate };
}

export type BodyRecordResult =
	| { success: true; data: BodyRecord }
	| { success: false; errors: BodyFieldErrors };

/** Parse a full candidate record with the shared schema, mapping issues
 * to form fields (value/unit/date/kind) for under-field display. */
export function validateBodyRecordCandidate(candidate: unknown): BodyRecordResult {
	// Per-kind cap before the shared schema: the schema only requires a
	// positive value, so an absurd magnitude would otherwise be stored.
	if (typeof candidate === 'object' && candidate !== null) {
		const fields = candidate as { kind?: unknown; value?: unknown };
		if (
			typeof fields.kind === 'string' &&
			(BodyRecordKinds as readonly string[]).includes(fields.kind) &&
			typeof fields.value === 'number' &&
			Number.isFinite(fields.value)
		) {
			const capError = bodyValueCapError(fields.kind as BodyRecordKind, fields.value);
			if (capError !== null) return { success: false, errors: { value: capError } };
		}
	}
	const parsed = v.safeParse(BodyRecordSchema, candidate);
	if (parsed.success) return { success: true, data: parsed.output };
	const errors: BodyFieldErrors = {};
	for (const issue of parsed.issues) {
		const path = issue.path?.[0]?.key;
		const message = issue.message;
		if (path === 'date' && errors.date === undefined) errors.date = message;
		else if (path === 'value' && errors.value === undefined) errors.value = message;
		else if (path === 'kind' && errors.kind === undefined) errors.kind = message;
		else if (path === 'unit' && errors.unit === undefined) errors.unit = message;
		else if (errors.form === undefined) errors.form = message;
	}
	if (Object.keys(errors).length === 0) errors.form = 'This record could not be saved.';
	return { success: false, errors };
}

/** Build a validated new BodyRecord from form input plus fresh meta. */
export function buildBodyRecord(
	input: { date: string; kind: BodyRecordKind; value: number; unit: 'kg' | 'cm' },
	meta: RecordMetaInput
): BodyRecordResult {
	const parsed = validateBodyRecordCandidate({ ...meta, ...input });
	if (!parsed.success) return parsed;
	return { success: true, data: parsed.data };
}

/** Build a validated edited BodyRecord: same id and createdAt, bumped version. */
export function buildEditedBodyRecord(existing: BodyRecord, input: {
	date: string;
	kind: BodyRecordKind;
	value: number;
	unit: 'kg' | 'cm';
}, nowIso: string): BodyRecordResult {
	return validateBodyRecordCandidate({
		...existing,
		...input,
		version: existing.version + 1,
		updatedAt: nowIso,
		deletedAt: null
	});
}

/** The number to prefill the form with for a stored record, in display units. */
export function displayInputValueForRecord(record: BodyRecord, units: UnitsPreference): string {
	return formatDisplayInputValue(canonicalToDisplayValue(record.kind, record.value, units));
}

/** Records newest first: date, then createdAt as the tiebreak. */
export function sortBodyRecordsNewestFirst(records: readonly BodyRecord[]): BodyRecord[] {
	return [...records].sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
		return b.value - a.value;
	});
}

export function recordsForKind(
	records: readonly BodyRecord[],
	kind: BodyRecordKind
): BodyRecord[] {
	return records
		.filter((record) => record.kind === kind && record.deletedAt === null)
		.sort((a, b) => {
			if (a.date !== b.date) return a.date < b.date ? -1 : 1;
			return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
		});
}

export interface BodySeriesPoint {
	recordId: string;
	date: string;
	/** Stored value (kg for weight, cm for measurements). */
	canonicalValue: number;
	/** Value in the reader's display units, ready to chart. */
	displayValue: number;
}

/** One kind's records oldest first, converted for display; deleted rows never chart. */
export function bodySeriesForKind(
	records: readonly BodyRecord[],
	kind: BodyRecordKind,
	units: UnitsPreference
): BodySeriesPoint[] {
	return recordsForKind(records, kind).map((record) => ({
		recordId: record.id,
		date: record.date,
		canonicalValue: record.value,
		displayValue: canonicalToDisplayValue(kind, record.value, units)
	}));
}

export interface TrendDelta {
	kind: BodyRecordKind;
	latest: BodyRecord;
	previous: BodyRecord;
	/** Canonical-unit change, latest minus previous. */
	deltaCanonical: number;
	direction: 'up' | 'down' | 'flat';
}

/** Latest change for one kind, in canonical units. Null with fewer than
 * two records for the kind. */
export function latestDelta(
	records: readonly BodyRecord[],
	kind: BodyRecordKind
): TrendDelta | null {
	const series = recordsForKind(records, kind);
	if (series.length < 2) return null;
	const latest = series[series.length - 1];
	const previous = series[series.length - 2];
	const deltaCanonical = Math.round((latest.value - previous.value) * 100) / 100;
	return {
		kind,
		latest,
		previous,
		deltaCanonical,
		direction: deltaCanonical > 0 ? 'up' : deltaCanonical < 0 ? 'down' : 'flat'
	};
}

export interface KindTrend {
	kind: BodyRecordKind;
	series: BodyRecord[];
	latest: BodyRecord;
	delta: TrendDelta | null;
}

/** One trend per kind that has at least one record. */
export function bodyTrends(records: readonly BodyRecord[]): KindTrend[] {
	const trends: KindTrend[] = [];
	for (const kind of BodyRecordKinds) {
		const series = recordsForKind(records, kind);
		if (series.length === 0) continue;
		trends.push({
			kind,
			series,
			latest: series[series.length - 1],
			delta: latestDelta(records, kind)
		});
	}
	return trends;
}

/** Polyline points for a small trend line, in a 100 by 36 view box. */
export function trendSparklinePoints(series: readonly BodyRecord[]): string {
	if (series.length === 0) return '';
	if (series.length === 1) return '50,18';
	const values = series.map((record) => record.value);
	const min = Math.min(...values);
	const max = Math.max(...values);
	const spread = max - min;
	return series
		.map((record, index) => {
			const x = 2 + (index * 96) / (series.length - 1);
			const y = spread === 0 ? 18 : 32 - ((record.value - min) / spread) * 28;
			return Math.round(x) + ',' + Math.round(y);
		})
		.join(' ');
}

export type JournalFieldErrors = {
	date?: string;
	text?: string;
	photo?: string;
	video?: string;
	form?: string;
};

export type JournalInputResult =
	| {
			success: true;
			data: { date: string; text: string; photoId: string | null; videoRef: string | null };
	  }
	| { success: false; errors: JournalFieldErrors };

/** Validate one journal form entry. Text is required; photo and video
 * refs are local media ids (local only, never synced). */
export function validateJournalInput(input: {
	date: string;
	text: string;
	photoId: string | null;
	videoRef: string | null;
}): JournalInputResult {
	const errors: JournalFieldErrors = {};
	const date = input.date.trim();
	if (date.length === 0) errors.date = 'Enter the date of this entry.';
	else if (!isValidDateString(date)) errors.date = 'Enter a real date, for example 2026-12-10.';
	const text = input.text.trim();
	if (text.length === 0) errors.text = 'Write a line or two about today.';
	if (Object.keys(errors).length > 0) return { success: false, errors };
	return {
		success: true,
		data: { date, text, photoId: input.photoId, videoRef: input.videoRef }
	};
}

export function validateJournalCandidate(candidate: unknown):
	| { success: true; data: JournalEntry }
	| { success: false; errors: JournalFieldErrors } {
	const parsed = v.safeParse(JournalEntrySchema, candidate);
	if (parsed.success) return { success: true, data: parsed.output };
	const errors: JournalFieldErrors = {};
	for (const issue of parsed.issues) {
		const path = issue.path?.[0]?.key;
		if (path === 'date' && errors.date === undefined) errors.date = issue.message;
		else if (path === 'text' && errors.text === undefined) errors.text = issue.message;
		else if (path === 'photoId' && errors.photo === undefined) errors.photo = issue.message;
		else if (path === 'videoRef' && errors.video === undefined) errors.video = issue.message;
		else if (errors.form === undefined) errors.form = issue.message;
	}
	return { success: false, errors };
}

export function buildJournalEntry(
	input: { date: string; text: string; photoId: string | null; videoRef: string | null },
	meta: RecordMetaInput
): { success: true; data: JournalEntry } | { success: false; errors: JournalFieldErrors } {
	return validateJournalCandidate({ ...meta, ...input });
}

export function buildEditedJournalEntry(
	existing: JournalEntry,
	input: { date: string; text: string; photoId: string | null; videoRef: string | null },
	nowIso: string
): { success: true; data: JournalEntry } | { success: false; errors: JournalFieldErrors } {
	return validateJournalCandidate({
		...existing,
		...input,
		version: existing.version + 1,
		updatedAt: nowIso,
		deletedAt: null
	});
}

export interface JournalDateGroup {
	date: string;
	entries: JournalEntry[];
}

/** Journal newest first, grouped by date with each day newest entry first. */
export function groupJournalByDate(entries: readonly JournalEntry[]): JournalDateGroup[] {
	const byDate = new Map<string, JournalEntry[]>();
	for (const entry of entries) {
		if (entry.deletedAt !== null) continue;
		if (!isValidDateString(entry.date)) continue;
		const group = byDate.get(entry.date) ?? [];
		group.push(entry);
		byDate.set(entry.date, group);
	}
	return [...byDate.entries()]
		.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
		.map(([date, group]) => ({
			date,
			entries: [...group].sort((a, b) =>
				a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
			)
		}));
}

/** Downscale geometry for a progress photo: fit inside maxDimension,
 * never upscale, at least 1px per side. Pure so it is testable without
 * a canvas. */
export function scaledDimensions(
	width: number,
	height: number,
	maxDimension: number
): { width: number; height: number } {
	const safeWidth = Number.isFinite(width) && width > 0 ? width : 1;
	const safeHeight = Number.isFinite(height) && height > 0 ? height : 1;
	const limit = Number.isFinite(maxDimension) && maxDimension > 0 ? maxDimension : 1280;
	const scale = Math.min(1, limit / Math.max(safeWidth, safeHeight));
	return {
		width: Math.max(1, Math.round(safeWidth * scale)),
		height: Math.max(1, Math.round(safeHeight * scale))
	};
}

export const MAX_PHOTO_DIMENSION = 1280;

/** The profile every screen reads: the earliest created one wins, the
 * same rule Progress already used, so all displays agree. */
export function resolveProfile(records: readonly Profile[]): Profile | null {
	if (records.length === 0) return null;
	return [...records].sort((a, b) =>
		a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
	)[0];
}

export function resolveUnits(records: readonly Profile[]): UnitsPreference {
	return resolveProfile(records)?.unitsPreference ?? 'metric';
}

/** A first profile created by the units setting itself. weeklyGoal 0
 * means unset, which Progress already resolves to its labelled default. */
export function buildDefaultProfile(units: UnitsPreference, meta: RecordMetaInput): Profile {
	return {
		...meta,
		displayName: 'Me',
		unitsPreference: units,
		themePreference: 'system',
		weeklyGoal: 0,
		constraintsText: ''
	};
}

export type ProfileChanges = Partial<
	Pick<Profile, 'displayName' | 'unitsPreference' | 'weeklyGoal'>
>;

/** Apply profile field changes as one versioned update, so saving a
 * name, goal and units together bumps the version once. */
export function withProfileChanges(
	profile: Profile,
	changes: ProfileChanges,
	nowIso: string
): Profile {
	return {
		...profile,
		...changes,
		version: profile.version + 1,
		updatedAt: nowIso
	};
}

export function withUnitsPreference(
	profile: Profile,
	units: UnitsPreference,
	nowIso: string
): Profile {
	return withProfileChanges(profile, { unitsPreference: units }, nowIso);
}

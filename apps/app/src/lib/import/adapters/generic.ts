import { field, hasHeader, type CsvRow, type CsvTable } from '../csv';
import {
	ImportBuilder,
	parseClockDuration,
	parseHumanDuration,
	parseIntCell,
	parseNumberCell,
	parseSourceDateTime,
	toKg,
	type SourceDateOrder
} from '../builder';
import type { BuilderRow, ImportContext, ImportSetType, WeightUnitDefault } from '../types';

/**
 * Shared row mapper for the one-row-per-set CSV dialects (Strong,
 * Lyfta, FitNotes iOS shapes, openGym CSV). Each adapter supplies the
 * header names its documented export uses; the mapping rules — units,
 * set types, timed sets, distance-only rows — live here once.
 *
 * Rules worth naming:
 * - A weight column that names its unit (Weight (kg), weight_lbs,
 *   Weight (lbs)) decides the unit. A plain Weight column with a
 *   per-row unit column uses that row's unit. A plain Weight with no
 *   unit anywhere is read in the unit the user chose for files without
 *   units (ImportContext.weightUnitDefault), and the adapter says so
 *   in its report notes.
 * - Weight 0 with reps means bodyweight: the load is null, not 0 kg.
 * - A row with only a distance (no reps, no duration) is skipped: the
 *   set record has no distance field, so inventing one would lose the
 *   number silently instead of reporting it.
 * - A timed row (seconds/duration, no reps) imports as a duration set.
 */

export interface GenericSpec {
	/** How this source's numeric dates (a/b/yyyy, a-b-yyyy) read.
	 * Every generic adapter sets it explicitly; ISO and month-name
	 * dates are unaffected. Ambiguous readings are flagged in the
	 * report (builder dateAmbiguous), never swapped silently. */
	dateOrder?: SourceDateOrder;
	dateHeaders: string[];
	titleHeaders: string[];
	exerciseHeaders: string[];
	startHeaders?: string[];
	endHeaders?: string[];
	weightKgHeaders?: string[];
	weightLbHeaders?: string[];
	weightHeaders?: string[];
	weightUnitHeaders?: string[];
	repsHeaders?: string[];
	/** Seconds-valued duration columns (Seconds, duration_seconds). */
	secondsHeaders?: string[];
	/** Clock or human duration columns (Time, Duration). */
	durationHeaders?: string[];
	distanceHeaders?: string[];
	setTypeHeaders?: string[];
	setOrderHeaders?: string[];
	warmupHeaders?: string[];
	rpeHeaders?: string[];
	rirHeaders?: string[];
	notesHeaders?: string[];
	workoutNotesHeaders?: string[];
	categoryHeaders?: string[];
	/** Grouping discriminator beyond date + title + start. */
	groupExtra?: (row: CsvRow) => string;
	/** Strong Rest Timer rows: set the previous set's restSec. */
	restTimerRows?: boolean;
	/** Plain Weight with no unit anywhere in the file. */
	plainWeightNeedsUnitNote?: string;
}

export function mapSetTypeText(text: string): ImportSetType {
	const value = text.trim().toLowerCase();
	if (value.includes('warmup') || value.includes('warm-up') || value.includes('warm up')) return 'warmup';
	if (value.includes('drop')) return 'drop';
	if (value.includes('failure')) return 'failure';
	if (value.includes('rest-pause') || value.includes('rest pause')) return 'rest-pause';
	if (value.includes('cluster')) return 'cluster';
	return 'working';
}

/** Normalize a unit spelling: case, surrounding parentheses and
 * trailing punctuation ("lb.", "lbs,", "(kg)") are stripped before
 * matching, so common variants do not silently fall back to the
 * default unit (which would mischarge a load by 2.2x). */
function unitFromText(text: string): WeightUnitDefault | null {
	let value = text.trim().toLowerCase().replace(/^\(+/, '').replace(/\)+$/, '').trim();
	while (value.endsWith('.') || value.endsWith(',')) value = value.slice(0, -1).trim();
	if (value === 'kg' || value === 'kgs' || value === 'kilogram' || value === 'kilograms') return 'kg';
	if (value === 'lb' || value === 'lbs' || value === 'pound' || value === 'pounds') return 'lb';
	return null;
}

export function weightUnitOfCell(text: string): WeightUnitDefault | null {
	return unitFromText(text);
}

interface ResolvedWeight {
	ok: boolean;
	reason: string;
	loadKg: number | null;
}

function resolveWeight(row: CsvRow, _table: CsvTable, spec: GenericSpec, ctx: ImportContext): ResolvedWeight {
	const kgCell = spec.weightKgHeaders === undefined ? '' : field(row, ...spec.weightKgHeaders);
	const lbCell = spec.weightLbHeaders === undefined ? '' : field(row, ...spec.weightLbHeaders);
	let cell = '';
	let unit: WeightUnitDefault | null = null;
	if (kgCell !== '') {
		cell = kgCell;
		unit = 'kg';
	} else if (lbCell !== '') {
		cell = lbCell;
		unit = 'lb';
	} else if (spec.weightHeaders !== undefined) {
		cell = field(row, ...spec.weightHeaders);
		if (cell !== '' && spec.weightUnitHeaders !== undefined) {
			const unitCell = field(row, ...spec.weightUnitHeaders);
			if (unitCell.trim() !== '') {
				const rowUnit = unitFromText(unitCell);
				if (rowUnit === null) {
					return {
						ok: false,
						reason:
							'Weight unit "' +
							unitCell.trim() +
							'" could not be read as kg or lb, so this weight was not imported.',
						loadKg: null
					};
				}
				unit = rowUnit;
			}
		}
		if (unit === null) unit = ctx.weightUnitDefault;
	}
	if (cell === '') return { ok: true, reason: '', loadKg: null };
	const parsed = parseNumberCell(cell);
	if (!parsed.ok || parsed.value === null) {
		return { ok: false, reason: 'Weight "' + cell + '" is not a number.', loadKg: null };
	}
	if (parsed.value < 0) {
		return { ok: false, reason: 'Weight "' + cell + '" is negative.', loadKg: null };
	}
	if (parsed.value === 0) return { ok: true, reason: '', loadKg: null };
	return { ok: true, reason: '', loadKg: toKg(parsed.value, unit ?? 'kg') };
}

export function feedGenericRows(
	builder: ImportBuilder,
	table: CsvTable,
	spec: GenericSpec,
	ctx: ImportContext
): void {
	if (spec.plainWeightNeedsUnitNote !== undefined && spec.weightHeaders !== undefined) {
		const hasNamedUnitColumn =
			(spec.weightKgHeaders !== undefined && hasHeader(table, ...spec.weightKgHeaders)) ||
			(spec.weightLbHeaders !== undefined && hasHeader(table, ...spec.weightLbHeaders));
		const hasUnitColumn =
			spec.weightUnitHeaders !== undefined && hasHeader(table, ...spec.weightUnitHeaders);
		if (!hasNamedUnitColumn && !hasUnitColumn) builder.addNote(spec.plainWeightNeedsUnitNote);
	}

	for (const row of table.rows) {
		const exerciseName = field(row, ...spec.exerciseHeaders);
		const dateText = field(row, ...spec.dateHeaders);
		if (exerciseName === '' && dateText === '') continue;

		if (spec.restTimerRows === true && spec.setOrderHeaders !== undefined) {
			const orderCell = field(row, ...spec.setOrderHeaders);
			if (/^rest/i.test(orderCell.trim())) {
				const seconds = parseIntCell(field(row, ...(spec.secondsHeaders ?? [])));
				if (seconds.ok && seconds.value !== null && seconds.value > 0) {
					const previous = builder.lastRow();
					if (previous !== null) previous.restSec = seconds.value;
				}
				continue;
			}
		}

		const parsedDate = parseSourceDateTime(dateText, spec.dateOrder);
		if (parsedDate === null) {
			builder.skip(row.row, 'Date "' + dateText + '" could not be read.');
			continue;
		}
		if (exerciseName.trim() === '') {
			builder.skip(row.row, 'No exercise name.');
			continue;
		}

		const title = spec.titleHeaders.length > 0 ? field(row, ...spec.titleHeaders) : '';
		const startText = spec.startHeaders === undefined ? '' : field(row, ...spec.startHeaders);
		const startParsed = startText === '' ? null : parseSourceDateTime(startText, spec.dateOrder);
		const endText = spec.endHeaders === undefined ? '' : field(row, ...spec.endHeaders);
		const endParsed = endText === '' ? null : parseSourceDateTime(endText, spec.dateOrder);
		const startIso = startParsed?.iso ?? parsedDate.iso;
		const groupKey =
			(startIso ?? parsedDate.date) + '|' + title.trim() +
			(spec.groupExtra === undefined ? '' : '|' + spec.groupExtra(row));

		const repsCell = spec.repsHeaders === undefined ? '' : field(row, ...spec.repsHeaders);
		const repsParsed = parseIntCell(repsCell);
		if (!repsParsed.ok) {
			builder.skip(row.row, 'Reps "' + repsCell + '" is not a whole number.');
			continue;
		}
		let reps = repsParsed.value;

		let durationSec: number | null = null;
		if (spec.secondsHeaders !== undefined) {
			const secondsCell = field(row, ...spec.secondsHeaders);
			const secondsParsed = parseIntCell(secondsCell);
			if (!secondsParsed.ok) {
				builder.skip(row.row, 'Seconds "' + secondsCell + '" is not a whole number.');
				continue;
			}
			if (secondsParsed.value !== null && secondsParsed.value > 0) durationSec = secondsParsed.value;
		}
		if (durationSec === null && spec.durationHeaders !== undefined) {
			const durationCell = field(row, ...spec.durationHeaders);
			if (durationCell !== '') {
				const clock = parseClockDuration(durationCell);
				const seconds = clock ?? parseHumanDuration(durationCell);
				if (seconds !== null && seconds > 0) durationSec = seconds;
			}
		}
		if (reps !== null && reps > 0 && durationSec !== null) durationSec = null;

		const weight = resolveWeight(row, table, spec, ctx);
		if (!weight.ok) {
			builder.skip(row.row, weight.reason);
			continue;
		}

		const distanceCell = spec.distanceHeaders === undefined ? '' : field(row, ...spec.distanceHeaders);
		if (reps === null && durationSec === null) {
			if (distanceCell !== '' && distanceCell !== '0') {
				builder.skip(row.row, 'Distance-only row: Kirifina sets have no distance field, so this set was not imported.');
				continue;
			}
			if (reps === null) reps = null;
		}
		if (reps === 0) reps = null;
		if (reps === null && durationSec === null && weight.loadKg === null) {
			builder.skip(row.row, 'No reps, duration, or weight to import.');
			continue;
		}

		let setType: ImportSetType = 'working';
		if (spec.setTypeHeaders !== undefined) {
			setType = mapSetTypeText(field(row, ...spec.setTypeHeaders));
		}
		if (spec.setOrderHeaders !== undefined) {
			const orderCell = field(row, ...spec.setOrderHeaders).trim();
			const first = orderCell.charAt(0).toUpperCase();
			if (first === 'W') setType = 'warmup';
			else if (first === 'D') setType = 'drop';
			else if (first === 'F') setType = 'failure';
		}
		if (spec.warmupHeaders !== undefined) {
			const warmupCell = field(row, ...spec.warmupHeaders).trim().toLowerCase();
			if (warmupCell === '1' || warmupCell === 'true' || warmupCell === 'yes') setType = 'warmup';
		}

		let rpe: number | null = null;
		if (spec.rpeHeaders !== undefined) {
			const rpeParsed = parseNumberCell(field(row, ...spec.rpeHeaders));
			if (rpeParsed.ok && rpeParsed.value !== null && rpeParsed.value >= 1 && rpeParsed.value <= 10) {
				rpe = rpeParsed.value;
			}
		}

		const workoutNotes: string[] = [];
		if (spec.workoutNotesHeaders !== undefined) {
			const note = field(row, ...spec.workoutNotesHeaders).trim();
			if (note !== '') workoutNotes.push(note);
		}
		const exerciseNote = spec.notesHeaders === undefined ? '' : field(row, ...spec.notesHeaders);
		const category = spec.categoryHeaders === undefined ? undefined : field(row, ...spec.categoryHeaders);

		const builderRow: BuilderRow = {
			row: row.row,
			date: parsedDate.date,
			startIso,
			endIso: endParsed?.iso ?? null,
			workoutTitle: title.trim() === '' ? 'Imported workout' : title.trim(),
			workoutGroupKey: groupKey,
			workoutNotes,
			exerciseName: exerciseName.trim(),
			exerciseCategoryHint: category !== '' ? category : undefined,
			setType,
			reps,
			loadKg: weight.loadKg,
			durationSec,
			rpe,
			restSec: null,
			exerciseNote,
			dateAmbiguous: parsedDate.ambiguous === true
		};
		builder.addRow(builderRow);
	}
}

export function emptyTableError(label: string, expected: string): Error {
	return new Error(label + ' export expected a CSV header row with ' + expected + '. Choose the CSV file the app exported, or pick a different source.');
}
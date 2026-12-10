import { field, hasAllHeaders, hasHeader, parseCsv } from '../csv';
import { ImportBuilder, parseClockDuration, parseIntCell, parseNumberCell, parseSourceDateTime, toKg } from '../builder';
import type { BuilderRow, ImportAdapter } from '../types';
import { emptyTableError, weightUnitOfCell } from './generic';

/**
 * FitNotes spreadsheet export (Android: Settings > Backup/Export >
 * Spreadsheet Export; iOS FitNotes 2: Export workouts as CSV). One row
 * per set, grouped by date; there is no workout name in either
 * dialect, so each date becomes one imported workout.
 * - Android header: Date, Exercise, Category, Weight, Weight Unit,
 *   Reps, Distance, Distance Unit, Time (dates are dd-mm-yyyy).
 * - iOS header: Date, Exercise, Category, Weight (kg), Weight (lbs),
 *   Reps, Distance, Distance Unit, Time, Notes, Kind (Kind letters:
 *   w weight, r reps, d distance, t time).
 * Time is a clock duration for timed sets. Distance-only rows are
 * skipped with a reason (no distance field on a Kirifina set).
 * Category is kept only as a muscle hint for custom exercises.
 */
export const fitnotesAdapter: ImportAdapter = {
	id: 'fitnotes',
	label: 'FitNotes',
	verifiedAgainstRealExport: false,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			return (
				hasAllHeaders(table, 'date', 'exercise', 'category') &&
				(hasHeader(table, 'weight unit') || hasHeader(table, 'weight (kg)') || hasHeader(table, 'weight (kgs)'))
			);
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('FitNotes', 'Date, Exercise, Category, Weight and Reps');
		}
		const builder = new ImportBuilder('fitnotes', 'FitNotes', false, ctx);

		for (const row of table.rows) {
			const dateText = field(row, 'date');
			const parsedDate = parseSourceDateTime(dateText, 'day-first');
			if (parsedDate === null) {
				builder.skip(row.row, 'Date "' + dateText + '" could not be read.');
				continue;
			}
			const exerciseName = field(row, 'exercise');
			if (exerciseName.trim() === '') {
				builder.skip(row.row, 'No exercise name.');
				continue;
			}

			const repsParsed = parseIntCell(field(row, 'reps'));
			if (!repsParsed.ok) {
				builder.skip(row.row, 'Reps "' + field(row, 'reps') + '" is not a whole number.');
				continue;
			}
			let reps = repsParsed.value;
			if (reps === 0) reps = null;

			let durationSec: number | null = null;
			const timeCell = field(row, 'time');
			if (timeCell !== '') {
				const seconds = parseClockDuration(timeCell);
				if (seconds !== null && seconds > 0) durationSec = seconds;
			}
			if (reps !== null && durationSec !== null) durationSec = null;

			let loadKg: number | null = null;
			let weightBad = false;
			const kgCell = field(row, 'weight (kg)', 'weight (kgs)');
			const lbCell = field(row, 'weight (lbs)', 'weight (lb)');
			if (kgCell !== '') {
				const parsed = parseNumberCell(kgCell);
				if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
				else loadKg = parsed.value === 0 ? null : parsed.value;
			} else if (lbCell !== '') {
				const parsed = parseNumberCell(lbCell);
				if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
				else loadKg = parsed.value === 0 ? null : toKg(parsed.value, 'lb');
			} else {
				const plainCell = field(row, 'weight');
				const unitCell = field(row, 'weight unit');
				if (plainCell !== '') {
					const parsed = parseNumberCell(plainCell);
					if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
					else if (parsed.value > 0) {
						const unit = weightUnitOfCell(unitCell);
						if (unit === null) weightBad = true;
						else loadKg = toKg(parsed.value, unit);
					}
				}
			}
			if (weightBad) {
				builder.skip(row.row, 'Weight is not a usable number.');
				continue;
			}

			const distanceCell = field(row, 'distance');
			if (reps === null && durationSec === null) {
				if (distanceCell !== '' && distanceCell !== '0') {
					builder.skip(row.row, 'Distance-only row: Kirifina sets have no distance field, so this set was not imported.');
					continue;
				}
				if (loadKg === null) {
					builder.skip(row.row, 'No reps, duration, or weight to import.');
					continue;
				}
			}

			const builderRow: BuilderRow = {
				row: row.row,
				date: parsedDate.date,
				startIso: parsedDate.iso,
				endIso: null,
				workoutTitle: 'Imported workout',
				workoutGroupKey: parsedDate.date,
				workoutNotes: [],
				exerciseName: exerciseName.trim(),
				exerciseCategoryHint: field(row, 'category') !== '' ? field(row, 'category') : undefined,
				setType: 'working',
				reps,
				loadKg,
				durationSec,
				rpe: null,
				restSec: null,
				dateAmbiguous: parsedDate.ambiguous === true,
				exerciseNote: field(row, 'notes', 'comment', 'comments')
			};
			builder.addRow(builderRow);
		}
		return builder.finish();
	}
};
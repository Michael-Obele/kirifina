import { field, hasAllHeaders, parseCsv } from '../csv';
import { ImportBuilder, parseIntCell, parseNumberCell, parseSourceDateTime, toKg } from '../builder';
import type { BuilderRow, ImportAdapter } from '../types';
import { emptyTableError, weightUnitOfCell } from './generic';

/**
 * Liftosaur history CSV (Settings > Export history to CSV file), one
 * row per set. Documented columns: Workout DateTime, Program,
 * Day Name, Exercise, Is Warmup Set?, Required Reps, Completed Reps,
 * Is AMRAP?, Required RPE, Completed RPE, Log RPE?, Required Weight
 * Value, Required Weight Unit, Completed Weight Value, Completed
 * Weight Unit, Ask Weight?, Completed Reps Time, Target Muscles,
 * Synergist Muscles, Notes.
 *
 * Only Completed values are imported: Required reps/weight are
 * targets the program asked for, not results the user performed, so
 * they are never imported as results. A row with no completed reps,
 * duration, or weight is skipped with a reason. Completed RPE is
 * used as-is (a required RPE is a target, not a result). Completed
 * Reps Time is the duration for timed sets. The Liftosaur JSON backup
 * is a different, program-bearing shape and is not read here: the
 * importer says so instead of guessing at it.
 */
export const liftosaurAdapter: ImportAdapter = {
	id: 'liftosaur',
	label: 'Liftosaur',
	verifiedAgainstRealExport: false,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			return hasAllHeaders(table, 'workout datetime', 'exercise');
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const lowerName = file.name.toLowerCase();
		if (lowerName.endsWith('.json')) {
			throw new Error(
				'This looks like a Liftosaur JSON backup, which this importer does not read. ' +
				"In Liftosaur, use Settings > Export history to CSV file and import that CSV instead."
			);
		}
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('Liftosaur', 'Workout DateTime, Exercise and Is Warmup Set?');
		}
		const builder = new ImportBuilder('liftosaur', 'Liftosaur', false, ctx);

		for (const row of table.rows) {
			const dateText = field(row, 'workout datetime');
			const parsedDate = parseSourceDateTime(dateText, 'month-first');
			if (parsedDate === null) {
				builder.skip(row.row, 'Workout DateTime "' + dateText + '" could not be read.');
				continue;
			}
			const exerciseName = field(row, 'exercise');
			if (exerciseName.trim() === '') {
				builder.skip(row.row, 'No exercise name.');
				continue;
			}

			const repsCell = field(row, 'completed reps');
			const repsParsed = parseIntCell(repsCell);
			if (!repsParsed.ok) {
				builder.skip(row.row, 'Reps "' + repsCell + '" is not a whole number.');
				continue;
			}
			let reps = repsParsed.value;
			if (reps === 0) reps = null;

			let durationSec: number | null = null;
			const timeParsed = parseIntCell(field(row, 'completed reps time'));
			if (timeParsed.ok && timeParsed.value !== null && timeParsed.value > 0) {
				durationSec = timeParsed.value;
			}
			if (reps !== null && durationSec !== null) durationSec = null;

			const weightCell = field(row, 'completed weight value');
			const unitCell = field(row, 'completed weight unit');
			let loadKg: number | null = null;
			if (weightCell !== '') {
				const weightParsed = parseNumberCell(weightCell);
				if (!weightParsed.ok || weightParsed.value === null || weightParsed.value < 0) {
					builder.skip(row.row, 'Weight "' + weightCell + '" is not a usable number.');
					continue;
				}
				if (weightParsed.value > 0) {
					const unit = weightUnitOfCell(unitCell);
					if (unit === null) {
						builder.skip(
							row.row,
							'Completed weight unit "' +
								unitCell.trim() +
								'" could not be read as kg or lb, so this weight was not imported.'
						);
						continue;
					}
					loadKg = toKg(weightParsed.value, unit);
				}
			}
			if (reps === null && durationSec === null && loadKg === null) {
				builder.skip(
					row.row,
					'No completed reps, duration, or weight in this row. Required/target values are not a performed result, so nothing was imported from it.'
				);
				continue;
			}

			let rpe: number | null = null;
			const rpeParsed = parseNumberCell(field(row, 'completed rpe'));
			if (rpeParsed.ok && rpeParsed.value !== null && rpeParsed.value >= 1 && rpeParsed.value <= 10) {
				rpe = rpeParsed.value;
			}

			const warmupCell = field(row, 'is warmup set?').trim().toLowerCase();
			const isWarmup = warmupCell === '1' || warmupCell === 'true' || warmupCell === 'yes';
			const title =
				field(row, 'day name').trim() !== ''
					? field(row, 'day name').trim()
					: field(row, 'program').trim() !== ''
						? field(row, 'program').trim()
						: 'Imported workout';

			const builderRow: BuilderRow = {
				row: row.row,
				date: parsedDate.date,
				startIso: parsedDate.iso,
				endIso: null,
				workoutTitle: title,
				workoutGroupKey: dateText.trim() + '|' + title,
				workoutNotes: [],
				exerciseName: exerciseName.trim(),
				setType: isWarmup ? 'warmup' : 'working',
				reps,
				loadKg,
				durationSec,
				rpe,
				restSec: null,
				completed: true,
				dateAmbiguous: parsedDate.ambiguous === true,
				exerciseNote: field(row, 'notes')
			};
			builder.addRow(builderRow);
		}
		return builder.finish();
	}
};
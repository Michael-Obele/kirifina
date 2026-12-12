import { field, parseCsv } from '../csv';
import { ImportBuilder, parseIntCell, parseNumberCell, parseSourceDateTime, toKg } from '../builder';
import type { BuilderRow, ImportAdapter } from '../types';
import { emptyTableError } from './generic';

/**
 * StrongLifts 5x5 export (Settings > Export Data), one row per
 * exercise per workout, with the sets spread across paired columns:
 * Set 1 (Reps) / Set 1 (KG) ... in kg or lb as the headers say. The
 * file may use semicolons (the shared CSV reader sniffs the
 * delimiter). A set with 0 reps was skipped in the app and is left
 * out here, with a skipped-row reason. Workout A and Workout B on the
 * same day stay two workouts because the workout name is part of the
 * grouping. Optional start/end time columns are used when present.
 */
export const strongliftsAdapter: ImportAdapter = {
	id: 'stronglifts',
	label: 'StrongLifts',
	verifiedAgainstRealExport: false,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			return (
				table.normalizedHeaders.some((header) => /^set 1 \(reps\)$/.test(header)) &&
				table.normalizedHeaders.includes('exercise')
			);
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('StrongLifts', 'Date, Exercise and Set 1 (Reps) columns');
		}
		const builder = new ImportBuilder('stronglifts', 'StrongLifts', false, ctx);

		const setIndexes: number[] = [];
		for (const header of table.normalizedHeaders) {
			const match = /^set (\d+) \(reps\)$/.exec(header);
			if (match !== null) setIndexes.push(Number(match[1]));
		}
		setIndexes.sort((a, b) => a - b);

		for (const row of table.rows) {
			const dateText = field(row, 'date');
			const parsedDate = parseSourceDateTime(dateText, 'month-first');
			if (parsedDate === null) {
				builder.skip(row.row, 'Date "' + dateText + '" could not be read.');
				continue;
			}
			const exerciseName = field(row, 'exercise', 'exercise name');
			if (exerciseName.trim() === '') {
				builder.skip(row.row, 'No exercise name.');
				continue;
			}
			const title =
				field(row, 'workout').trim() !== ''
					? field(row, 'workout').trim()
					: field(row, 'workout name').trim() !== ''
						? field(row, 'workout name').trim()
						: field(row, 'day').trim() !== ''
							? field(row, 'day').trim()
							: 'Imported workout';
			const startParsed = parseSourceDateTime(field(row, 'start time', 'start date'), 'month-first');
			const endParsed = parseSourceDateTime(field(row, 'end time', 'end date'), 'month-first');

			for (const setIndex of setIndexes) {
				const repsCell = row.fields['set ' + String(setIndex) + ' (reps)'] ?? '';
				if (repsCell.trim() === '') continue;
				const repsParsed = parseIntCell(repsCell);
				if (!repsParsed.ok || repsParsed.value === null) {
					builder.skip(row.row, 'Set ' + String(setIndex) + ' reps "' + repsCell + '" is not a whole number.');
					continue;
				}
				if (repsParsed.value === 0) {
					builder.skip(
						row.row,
						'Set ' + String(setIndex) + ' for ' + exerciseName.trim() + ' had 0 reps (skipped in StrongLifts), so it was left out.'
					);
					continue;
				}
				const kgCell = row.fields['set ' + String(setIndex) + ' (kg)'] ?? '';
				const lbCell =
					row.fields['set ' + String(setIndex) + ' (lbs)'] ??
					row.fields['set ' + String(setIndex) + ' (lb)'] ??
					'';
				let loadKg: number | null = null;
				let weightBad = false;
				if (kgCell.trim() !== '') {
					const parsed = parseNumberCell(kgCell);
					if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
					else loadKg = parsed.value === 0 ? null : parsed.value;
				} else if (lbCell.trim() !== '') {
					const parsed = parseNumberCell(lbCell);
					if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
					else loadKg = parsed.value === 0 ? null : toKg(parsed.value, 'lb');
				}
				if (weightBad) {
					builder.skip(row.row, 'Set ' + String(setIndex) + ' weight is not a usable number.');
					continue;
				}
				const builderRow: BuilderRow = {
					row: row.row,
					date: parsedDate.date,
					startIso: startParsed?.iso ?? parsedDate.iso,
					endIso: endParsed?.iso ?? null,
					workoutTitle: title,
					workoutGroupKey:
						(startParsed?.iso ?? parsedDate.date) + '|' + title,
					workoutNotes: [],
					exerciseName: exerciseName.trim(),
					setType: 'working',
					reps: repsParsed.value,
					loadKg,
					durationSec: null,
					rpe: null,
					restSec: null,
					dateAmbiguous: parsedDate.ambiguous === true,
					exerciseNote: field(row, 'notes')
				};
				builder.addRow(builderRow);
			}
		}
		return builder.finish();
	}
};
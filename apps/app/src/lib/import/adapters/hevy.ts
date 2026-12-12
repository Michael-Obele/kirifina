import { field, hasAllHeaders, hasHeader, parseCsv } from '../csv';
import {
	ImportBuilder,
	parseIntCell,
	parseNumberCell,
	parseSourceDateTime,
	toKg
} from '../builder';
import type { BuilderRow, ImportAdapter, ImportSetType } from '../types';
import { emptyTableError, mapSetTypeText } from './generic';

/**
 * Hevy workout export (Profile > Settings > Export & Import Data >
 * Export Workouts), documented as workout_data.csv: one row per set,
 * columns title, start_time, end_time, description, exercise_title,
 * superset_id, exercise_notes, set_index, set_type, weight_kg or
 * weight_lbs, reps, distance_km or distance_miles, duration_seconds,
 * rpe. Timestamps look like "28 Mar 2025, 17:29" or, in the US
 * locale, "Oct 13, 2026, 9:50 PM" (the real file verified 2026-12-10
 * uses the latter). The unit is always in the column name. The
 * separate measurements export is not a
 * workout file and does not detect as Hevy.
 */
function setType(text: string): ImportSetType {
	const mapped = mapSetTypeText(text);
	return mapped;
}

export const hevyAdapter: ImportAdapter = {
	id: 'hevy',
	label: 'Hevy',
	verifiedAgainstRealExport: true,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			return hasAllHeaders(table, 'title', 'start_time', 'exercise_title');
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0 || !hasHeader(table, 'exercise_title')) {
			throw emptyTableError('Hevy', 'title, start_time and exercise_title');
		}
		const hasKg = hasHeader(table, 'weight_kg');
		const hasLbs = hasHeader(table, 'weight_lbs');
		const builder = new ImportBuilder('hevy', 'Hevy', true, ctx);

		for (const row of table.rows) {
			const title = field(row, 'title');
			const startText = field(row, 'start_time');
			const start = parseSourceDateTime(startText, 'day-first');
			if (start === null) {
				builder.skip(row.row, 'Start time "' + startText + '" could not be read.');
				continue;
			}
			const exerciseName = field(row, 'exercise_title');
			if (exerciseName.trim() === '') {
				builder.skip(row.row, 'No exercise name.');
				continue;
			}
			const end = parseSourceDateTime(field(row, 'end_time'), 'day-first');

			const kgCell = field(row, 'weight_kg');
			const lbCell = field(row, 'weight_lbs');
			let loadKg: number | null = null;
			let weightBad = false;
			if (kgCell !== '') {
				const parsed = parseNumberCell(kgCell);
				if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
				else loadKg = parsed.value === 0 ? null : parsed.value;
			} else if (lbCell !== '') {
				const parsed = parseNumberCell(lbCell);
				if (!parsed.ok || parsed.value === null || parsed.value < 0) weightBad = true;
				else loadKg = parsed.value === 0 ? null : toKg(parsed.value, 'lb');
			}
			if (weightBad) {
				builder.skip(row.row, 'Weight is not a usable number.');
				continue;
			}
			if (!hasKg && !hasLbs) builder.addNote('This Hevy file has no weight column; loads were left empty.');

			const repsParsed = parseIntCell(field(row, 'reps'));
			if (!repsParsed.ok) {
				builder.skip(row.row, 'Reps "' + field(row, 'reps') + '" is not a whole number.');
				continue;
			}
			let reps = repsParsed.value;
			if (reps === 0) reps = null;

			const durationParsed = parseIntCell(field(row, 'duration_seconds'));
			if (!durationParsed.ok) {
				builder.skip(row.row, 'Duration is not a whole number of seconds.');
				continue;
			}
			let durationSec = durationParsed.value;
			if (durationSec === 0) durationSec = null;
			if (reps !== null && durationSec !== null) durationSec = null;

			const distanceCell = field(row, 'distance_miles', 'distance_km');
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

			let rpe: number | null = null;
			const rpeParsed = parseNumberCell(field(row, 'rpe'));
			if (rpeParsed.ok && rpeParsed.value !== null && rpeParsed.value >= 1 && rpeParsed.value <= 10) {
				rpe = rpeParsed.value;
			}

			const description = field(row, 'description').trim();
			const builderRow: BuilderRow = {
				row: row.row,
				date: start.date,
				startIso: start.iso,
				endIso: end?.iso ?? null,
				workoutTitle: title.trim() === '' ? 'Imported workout' : title.trim(),
				workoutGroupKey: (start.iso ?? start.date) + '|' + title.trim(),
				workoutNotes: description === '' ? [] : [description],
				exerciseName: exerciseName.trim(),
				setType: setType(field(row, 'set_type')),
				reps,
				loadKg,
				durationSec,
				rpe,
				restSec: null,
				dateAmbiguous: start.ambiguous === true,
				exerciseNote: field(row, 'exercise_notes')
			};
			builder.addRow(builderRow);
		}
		return builder.finish();
	}
};
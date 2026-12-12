import { hasHeader, parseCsv } from '../csv';
import { ImportBuilder } from '../builder';
import type { ImportAdapter } from '../types';
import { emptyTableError, feedGenericRows } from './generic';

/**
 * openGym via the CSV mapping branch (decisions Q7 default: no real
 * openGym export was supplied to verify a native shape, so the generic
 * CSV mapping is the supported path and the importer shows these
 * instructions). The smallest file that works is one row per set with
 * a date, an exercise name, and weight/reps — the column names below
 * are matched ignoring case. This adapter detects last in the
 * registry, so a file a specific adapter recognises never lands here
 * by accident; choosing it manually in the importer always works.
 */
export const OPENGYM_CSV_INSTRUCTIONS =
	'openGym import uses a CSV you prepare: one row per set with a date and an exercise name, plus weight and/or reps. ' +
	'Accepted headers (case does not matter): date or workout date; exercise, exercise name or exercise title; ' +
	'weight kg, weight lbs, or weight with a weight unit column; reps; seconds or time for timed sets; ' +
	'rpe; set type; workout name or title; notes. Example row: 2026-08-21,Squat,120,5 with headers date,exercise,weight kg,reps. ' +
	'Numeric dates like 03/04/2026 are read month-first; when both readings are possible the preview report flags the date as ambiguous.';

export const opengymAdapter: ImportAdapter = {
	id: 'opengym',
	label: 'openGym (CSV mapping)',
	verifiedAgainstRealExport: false,
	instructions: OPENGYM_CSV_INSTRUCTIONS,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			const hasDate = hasHeader(table, 'date', 'workout date');
			const hasExercise = hasHeader(table, 'exercise', 'exercise name', 'exercise title');
			const hasMeasure =
				hasHeader(table, 'weight kg', 'weight lbs', 'weight lb', 'weight', 'reps');
			return hasDate && hasExercise && hasMeasure;
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('openGym CSV', 'a date column and an exercise column');
		}
		const builder = new ImportBuilder('opengym', 'openGym', false, ctx);
		builder.addNote('Imported through the openGym CSV mapping (decisions Q7 default).');
		feedGenericRows(
			builder,
			table,
			{
				dateOrder: 'month-first',
				dateHeaders: ['date', 'workout date'],
				titleHeaders: ['workout name', 'title', 'workout'],
				exerciseHeaders: ['exercise', 'exercise name', 'exercise title'],
				startHeaders: ['start time', 'start date'],
				endHeaders: ['end time'],
				weightKgHeaders: ['weight kg'],
				weightLbHeaders: ['weight lbs', 'weight lb'],
				weightHeaders: ['weight'],
				weightUnitHeaders: ['weight unit', 'unit'],
				repsHeaders: ['reps', 'repetitions'],
				secondsHeaders: ['seconds', 'duration seconds', 'set duration sec'],
				durationHeaders: ['time', 'duration'],
				distanceHeaders: ['distance'],
				setTypeHeaders: ['set type'],
				warmupHeaders: ['warmup', 'is warmup'],
				rpeHeaders: ['rpe', 'rpe rating'],
				notesHeaders: ['notes', 'note', 'comment', 'comments'],
				workoutNotesHeaders: ['workout notes'],
				categoryHeaders: ['category', 'body part', 'muscle group'],
				plainWeightNeedsUnitNote:
					'Plain Weight values without a unit were read as ' +
					(ctx.weightUnitDefault === 'kg' ? 'kilograms' : 'pounds') +
					'. If that is wrong, re-import with the other unit chosen above.'
			},
			ctx
		);
		return builder.finish();
	}
};
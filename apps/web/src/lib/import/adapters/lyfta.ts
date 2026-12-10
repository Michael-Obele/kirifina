import { hasAllHeaders, hasHeader, parseCsv } from '../csv';
import { ImportBuilder } from '../builder';
import type { ImportAdapter } from '../types';
import { emptyTableError, feedGenericRows } from './generic';

/**
 * Lyfta CSV export (Profile > Settings > Export Data). The standard
 * layout third-party readers document is Title, Date, Exercise,
 * Weight, Reps, Set Type (one row per set; Superset id optional).
 * Some guides show Date, Workout Name, Exercise, Set, Weight (kg),
 * Reps. Both dialects are read: a plain Weight column carries no unit
 * and is read in the chosen default unit, with a note saying so.
 * Warmup/drop/failure set types are in the Set Type column.
 */
export const lyftaAdapter: ImportAdapter = {
	id: 'lyfta',
	label: 'Lyfta',
	verifiedAgainstRealExport: false,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			if (hasHeader(table, 'category') || hasHeader(table, 'workout datetime')) return false;
			if (hasHeader(table, 'exercise name')) return false;
			if (!hasAllHeaders(table, 'exercise', 'date')) return false;
			const hasWeight =
				hasHeader(table, 'weight') ||
				hasHeader(table, 'weight (kg)') ||
				hasHeader(table, 'weight (lbs)') ||
				hasHeader(table, 'weight (lb)');
			if (!hasWeight) return false;
			return hasHeader(table, 'reps') && (hasHeader(table, 'set type') || hasHeader(table, 'title') || hasHeader(table, 'workout name'));
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('Lyfta', 'Date, Exercise, Weight and Reps');
		}
		const builder = new ImportBuilder('lyfta', 'Lyfta', false, ctx);
		feedGenericRows(
			builder,
			table,
			{
				dateOrder: 'month-first',
				dateHeaders: ['date', 'workout date'],
				titleHeaders: ['title', 'workout name', 'workout'],
				exerciseHeaders: ['exercise', 'exercise name'],
				weightKgHeaders: ['weight (kg)'],
				weightLbHeaders: ['weight (lbs)', 'weight (lb)'],
				weightHeaders: ['weight'],
				repsHeaders: ['reps'],
				secondsHeaders: ['seconds', 'duration seconds'],
				setTypeHeaders: ['set type'],
				setOrderHeaders: ['set'],
				rpeHeaders: ['rpe'],
				notesHeaders: ['notes'],
				plainWeightNeedsUnitNote:
					'This Lyfta export carries no weight unit, so plain Weight values were read as ' +
					(ctx.weightUnitDefault === 'kg' ? 'kilograms' : 'pounds') +
					'. If that is wrong, re-import with the other unit chosen above.'
			},
			ctx
		);
		return builder.finish();
	}
};
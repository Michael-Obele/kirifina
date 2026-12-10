import { hasAllHeaders, parseCsv } from '../csv';
import { ImportBuilder } from '../builder';
import type { ImportAdapter } from '../types';
import { emptyTableError, feedGenericRows } from './generic';

/**
 * Strong export (Settings > Export Strong Data / Export Data), one row
 * per set with the workout's details repeated. Documented layouts:
 * - plain: Date, Workout Name, Duration, Exercise Name, Set Order,
 *   Weight, Reps, Distance, Seconds, Notes, Workout Notes, RPE
 *   (Weight carries no unit; read in the chosen default unit)
 * - metric: Weight (kg), Duration (sec), Distance (meters), Workout #
 * - per-row units: Weight + Weight Unit (kg/lbs), Workout Duration
 * Set Order is a number, W/D/F letters for warmup/drop/failure sets,
 * or "Rest Timer" (whose Seconds become the previous set's rest).
 */
export const strongAdapter: ImportAdapter = {
	id: 'strong',
	label: 'Strong',
	verifiedAgainstRealExport: false,
	detect(file) {
		if (!file.name.toLowerCase().endsWith('.csv')) return false;
		try {
			const table = parseCsv(file.text);
			return hasAllHeaders(table, 'exercise name', 'set order', 'date');
		} catch {
			return false;
		}
	},
	parse(file, ctx) {
		const table = parseCsv(file.text);
		if (table.rows.length === 0) {
			throw emptyTableError('Strong', 'Date, Workout Name, Exercise Name and Set Order');
		}
		const builder = new ImportBuilder('strong', 'Strong', false, ctx);
		feedGenericRows(
			builder,
			table,
			{
				dateOrder: 'month-first',
				dateHeaders: ['date'],
				titleHeaders: ['workout name', 'workout'],
				exerciseHeaders: ['exercise name', 'exercise'],
				weightKgHeaders: ['weight (kg)'],
				weightHeaders: ['weight'],
				weightUnitHeaders: ['weight unit'],
				repsHeaders: ['reps'],
				secondsHeaders: ['seconds'],
				distanceHeaders: ['distance'],
				setOrderHeaders: ['set order'],
				rpeHeaders: ['rpe'],
				notesHeaders: ['notes'],
				workoutNotesHeaders: ['workout notes'],
				restTimerRows: true,
				plainWeightNeedsUnitNote:
					'This Strong export carries no weight unit, so plain Weight values were read as ' +
					(ctx.weightUnitDefault === 'kg' ? 'kilograms' : 'pounds') +
					'. If that is wrong, re-import with the other unit chosen above.'
			},
			ctx
		);
		return builder.finish();
	}
};
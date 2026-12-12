import { parseCsv } from '../csv';
import { ImportBuilder, parseIntCell, parseNumberCell, parseSourceDateTime, toKg } from '../builder';
import type { BuilderRow, ImportAdapter } from '../types';

/**
 * JEFIT export (jefit.com > Settings > Data Controls > Export Data).
 * Not a flat CSV: sectioned blocks, each a small CSV under a marker.
 *   ### WORKOUT SESSIONS ###
 *   _id,mydate,starttime,starttimie,total_time
 *   ...
 *   ### EXERCISE LOGS ###
 *   belongsession,ename,logs
 *   1,"Barbell Bench Press","100x5,100x5,102.5x3"
 * Each logs token is weight x reps. The file carries no weight unit
 * anywhere, so weights are read in the unit the user chose for files
 * without units, and the report note says so. Weight 0 is bodyweight.
 * Workout names, RPE, and set types are not in the export.
 */

interface JefitSession {
	date: string;
	startIso: string | null;
	endIso: string | null;
	dateAmbiguous?: boolean;
}

function sectionLines(lines: string[], marker: string): string[] | null {
	const start = lines.findIndex((line) => line.trim().toUpperCase() === marker);
	if (start === -1) return null;
	const collected: string[] = [];
	for (let i = start + 1; i < lines.length; i += 1) {
		const line = lines[i];
		if (/^#{3,}/.test(line.trim()) && !line.trim().startsWith(marker)) break;
		collected.push(line);
	}
	return collected;
}

export const jefitAdapter: ImportAdapter = {
	id: 'jefit',
	label: 'JEFIT',
	verifiedAgainstRealExport: false,
	detect(file) {
		const text = file.text.toUpperCase();
		return text.includes('WORKOUT SESSIONS') && text.includes('EXERCISE LOGS');
	},
	parse(file, ctx) {
		const withoutBom = file.text.startsWith('\ufeff') ? file.text.slice(1) : file.text;
		const lines = withoutBom.split(/\r\n|\n|\r/);
		const sessionsText = sectionLines(lines, '### WORKOUT SESSIONS ###');
		const logsText = sectionLines(lines, '### EXERCISE LOGS ###');
		if (sessionsText === null || logsText === null) {
			throw new Error(
				'JEFIT export expected a WORKOUT SESSIONS section and an EXERCISE LOGS section. ' +
				'Choose the CSV file jefit.com exported under Settings > Data Controls > Export Data.'
			);
		}
		const builder = new ImportBuilder('jefit', 'JEFIT', false, ctx);
		builder.addNote(
			'JEFIT exports carry no weight unit, so weights were read as ' +
			(ctx.weightUnitDefault === 'kg' ? 'kilograms' : 'pounds') +
			'. If that is wrong, re-import with the other unit chosen above. ' +
			'JEFIT exports have no workout names, RPE, or set types.'
		);

		const sessions = new Map<string, JefitSession>();
		const sessionsTable = parseCsv(sessionsText.join('\n'));
		for (const row of sessionsTable.rows) {
			const id = row.fields['_id'] ?? '';
			if (id === '') continue;
			const mydate = row.fields['mydate'] ?? '';
			const parsed = parseSourceDateTime(mydate, 'day-first');
			if (parsed === null) continue;
			let startIso = parsed.iso;
			let endIso: string | null = null;
			const startRaw = row.fields['starttime'] ?? row.fields['starttimie'] ?? '';
			const startSeconds = parseNumberCell(startRaw);
			if (startSeconds.ok && startSeconds.value !== null && startSeconds.value > 0) {
				const startDate = new Date(startSeconds.value * 1000);
				if (!Number.isNaN(startDate.getTime())) {
					startIso = startDate.toISOString();
					const totalParsed = parseIntCell(row.fields['total_time'] ?? '');
					if (totalParsed.ok && totalParsed.value !== null && totalParsed.value > 0) {
						endIso = new Date(startSeconds.value * 1000 + totalParsed.value * 1000).toISOString();
					}
				}
			}
			sessions.set(id, { date: parsed.date, startIso, endIso, dateAmbiguous: parsed.ambiguous === true });
		}

		const logsTable = parseCsv(logsText.join('\n'));
		let logsLineOffset = 0;
		for (let i = 0; i < lines.length; i += 1) {
			if (lines[i].trim().toUpperCase() === '### EXERCISE LOGS ###') {
				logsLineOffset = i + 1;
				break;
			}
		}

		for (const row of logsTable.rows) {
			const fileRow = logsLineOffset + row.row;
			const sessionId = row.fields['belongsession'] ?? '';
			const session = sessions.get(sessionId);
			if (session === undefined) {
				builder.skip(fileRow, 'Exercise log points at workout session ' + sessionId + ', which is not in this file.');
				continue;
			}
			const exerciseName = (row.fields['ename'] ?? '').trim();
			if (exerciseName === '') {
				builder.skip(fileRow, 'No exercise name.');
				continue;
			}
			const logsCell = row.fields['logs'] ?? '';
			if (logsCell.trim() === '') {
				builder.skip(fileRow, 'No sets were logged for ' + exerciseName + ' in this workout.');
				continue;
			}
			for (const token of logsCell.split(',')) {
				const trimmed = token.trim();
				if (trimmed === '') continue;
				const match = /^([\d.]+)x(\d+)$/i.exec(trimmed);
				if (match === null) {
					builder.skip(fileRow, 'Set "' + trimmed + '" for ' + exerciseName + ' is not in weight x reps form.');
					continue;
				}
				const weight = Number(match[1]);
				const reps = Number.parseInt(match[2], 10);
				if (!Number.isFinite(weight) || weight < 0) {
					builder.skip(fileRow, 'Set "' + trimmed + '" for ' + exerciseName + ' has no usable weight.');
					continue;
				}
				const builderRow: BuilderRow = {
					row: fileRow,
					date: session.date,
					startIso: session.startIso,
					endIso: session.endIso,
					workoutTitle: 'Imported workout',
					workoutGroupKey: 'session|' + sessionId,
					workoutNotes: [],
					exerciseName,
					setType: 'working',
					reps,
					loadKg: weight === 0 ? null : toKg(weight, ctx.weightUnitDefault),
					durationSec: null,
					rpe: null,
					restSec: null,
					dateAmbiguous: session.dateAmbiguous === true,
					exerciseNote: ''
				};
				builder.addRow(builderRow);
			}
		}
		return builder.finish();
	}
};
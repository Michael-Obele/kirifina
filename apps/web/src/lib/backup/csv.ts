import { BACKUP_ENTITIES, backupEntityFile, type BackupEntityName } from './entities';
import { zipFiles, type BackupSnapshot } from './backup';

/**
 * CSV export (M5-T0): one UTF-8 CSV per entity type, with the columns
 * below as the documented header row. Values are canonical metric
 * (kilograms for loads and body weight, centimetres for measurements,
 * seconds for durations) regardless of the display-units setting; the
 * README text exported alongside the CSVs says so in plain words.
 * Arrays and nested values (a routine's day id list, an exercise's
 * aliases) are written as JSON text in their cell. Null and missing
 * values are empty cells. Files start with a UTF-8 byte-order mark so
 * spreadsheet apps open them as UTF-8.
 */

const META_COLUMNS = ['id', 'version', 'createdAt', 'updatedAt', 'deletedAt'] as const;

export const CSV_COLUMNS: Record<BackupEntityName, readonly string[]> = {
	profiles: [...META_COLUMNS, 'displayName', 'unitsPreference', 'themePreference', 'weeklyGoal', 'constraintsText'],
	places: [...META_COLUMNS, 'name', 'equipment'],
	routines: [...META_COLUMNS, 'name', 'days', 'isRotation', 'weeklyTarget', 'deloadEveryWeeks'],
	routineDays: [...META_COLUMNS, 'routineId', 'name', 'lightDay'],
	routineExercises: [
		...META_COLUMNS,
		'routineDayId',
		'exerciseId',
		'order',
		'targetSets',
		'targetReps',
		'targetDurationSec',
		'loadGuidance',
		'notes'
	],
	customExercises: [
		...META_COLUMNS,
		'slug',
		'name',
		'aliases',
		'primaryMuscles',
		'secondaryMuscles',
		'equipment',
		'level',
		'artId',
		'frames',
		'instructions',
		'tips',
		'mediaRefs'
	],
	workouts: [
		...META_COLUMNS,
		'date',
		'title',
		'routineId',
		'routineDayId',
		'placeId',
		'notes',
		'finishedAt'
	],
	sets: [
		...META_COLUMNS,
		'workoutId',
		'exerciseId',
		'order',
		'setType',
		'reps',
		'loadKg',
		'durationSec',
		'rpe',
		'rir',
		'restSec',
		'completed'
	],
	bodyRecords: [...META_COLUMNS, 'date', 'kind', 'value', 'unit'],
	photos: [...META_COLUMNS, 'workoutId', 'bodyRecordId', 'localRef', 'capturedAt'],
	journalEntries: [...META_COLUMNS, 'date', 'text', 'photoId', 'videoRef'],
	aiPlanDrafts: [...META_COLUMNS, 'promptSummary', 'providerCategory', 'routineId', 'draft']
};

export const CSV_UNITS_NOTE =
	'Units: every number is canonical metric. Loads and body weight are in kilograms (the loadKg and body-record value columns), every other body measurement is in centimetres, and durations (durationSec, restSec, targetDurationSec) are in seconds. Your display-units setting does not change these files.';

export const CSV_README = [
	'Kirifina CSV export',
	'',
	CSV_UNITS_NOTE,
	'',
	'Files are UTF-8, one per entity type. The first row of each file is its header row; the columns are the record fields listed there. Lists (for example a routine days list or an exercise aliases list) are written as JSON text inside their cell. Empty cells are null or unset values.',
	'',
	'Media note: photos.csv and journal-entries.csv reference on-device media by id only. The photo and video files themselves are not in a CSV export; include media in a ZIP backup instead if you need them.'
].join(String.fromCharCode(10));

const CRLF = String.fromCharCode(13) + String.fromCharCode(10);
const UTF8_BOM = String.fromCharCode(0xfeff);

function cellText(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return JSON.stringify(value);
}

/** Neutralize spreadsheet formula injection: a cell whose first
 * non-space character is =, +, -, @, a tab or CR would be evaluated
 * as a formula when the CSV is opened in a spreadsheet app. Prefix
 * such cells with a single quote (displayed as text by spreadsheet
 * apps) before RFC 4180 quoting. */
function neutralizeFormulaCell(text: string): string {
	const first = text.replace(/^[ \t]+/, '').charAt(0);
	if (first === '=' || first === '+' || first === '-' || first === '@') {
		return "'" + text;
	}
	if (text.charAt(0) === String.fromCharCode(9) || text.charAt(0) === String.fromCharCode(13)) {
		return "'" + text;
	}
	return text;
}

function escapeCell(text: string): string {
	const safe = neutralizeFormulaCell(text);
	if (/[",\r\n]/.test(safe)) {
		return '"' + safe.split('"').join('""') + '"';
	}
	return safe;
}

function fieldOf(record: unknown, field: string): unknown {
	if (typeof record === 'object' && record !== null && field in record) {
		return (record as Record<string, unknown>)[field];
	}
	return undefined;
}

/** One entity as CSV text, header row first, CRLF line endings. */
export function entityToCsv(entity: BackupEntityName, records: readonly unknown[]): string {
	const columns = CSV_COLUMNS[entity];
	const lines: string[] = [columns.map(escapeCell).join(',')];
	for (const record of records) {
		lines.push(columns.map((column) => escapeCell(cellText(fieldOf(record, column)))).join(','));
	}
	return UTF8_BOM + lines.join(CRLF) + CRLF;
}

export function csvFileName(entity: BackupEntityName): string {
	return backupEntityFile(entity).replace(/\.json$/, '.csv');
}

/** Every entity as its own CSV plus the README, zipped (kirifina-csv). */
export function createCsvZip(snapshot: BackupSnapshot): Uint8Array {
	const files: Record<string, string | Uint8Array> = {};
	files['README.txt'] = CSV_README + String.fromCharCode(10);
	for (const entity of BACKUP_ENTITIES) {
		files[csvFileName(entity.name)] = entityToCsv(entity.name, snapshot[entity.name]);
	}
	return zipFiles(files);
}

export function csvEntityNames(): readonly BackupEntityName[] {
	return BACKUP_ENTITIES.map((entity) => entity.name);
}

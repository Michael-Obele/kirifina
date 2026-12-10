/**
 * The sync entities a backup covers (M5-T0). One list drives the ZIP
 * layout (one JSON file per entity), the CSV export (one CSV per entity)
 * and the restore report, so the three can never drift apart. The order
 * here is also a safe restore order: parents (profiles, places,
 * routines and their days/exercises, workouts) land before the records
 * that reference them (sets, photos, journal entries).
 */
export const BACKUP_ENTITIES = [
	{ name: 'profiles', label: 'Profiles', file: 'profiles.json' },
	{ name: 'places', label: 'Places', file: 'places.json' },
	{ name: 'routines', label: 'Routines', file: 'routines.json' },
	{ name: 'routineDays', label: 'Routine days', file: 'routine-days.json' },
	{ name: 'routineExercises', label: 'Routine exercises', file: 'routine-exercises.json' },
	{ name: 'customExercises', label: 'Custom exercises', file: 'custom-exercises.json' },
	{ name: 'workouts', label: 'Workouts', file: 'workouts.json' },
	{ name: 'sets', label: 'Sets', file: 'sets.json' },
	{ name: 'bodyRecords', label: 'Body records', file: 'body-records.json' },
	{ name: 'photos', label: 'Photos', file: 'photos.json' },
	{ name: 'journalEntries', label: 'Journal entries', file: 'journal-entries.json' },
	{ name: 'aiPlanDrafts', label: 'AI plan drafts', file: 'ai-plan-drafts.json' }
] as const;

export type BackupEntityName = (typeof BACKUP_ENTITIES)[number]['name'];

export function backupEntityLabel(name: BackupEntityName): string {
	const found = BACKUP_ENTITIES.find((entity) => entity.name === name);
	return found === undefined ? name : found.label;
}

export function backupEntityFile(name: BackupEntityName): string {
	const found = BACKUP_ENTITIES.find((entity) => entity.name === name);
	return found === undefined ? name + '.json' : found.file;
}

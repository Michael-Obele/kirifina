import { describe, expect, test } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import { BACKUP_ENTITIES } from './entities';
import type { BackupSnapshot } from './backup';
import { CSV_COLUMNS, CSV_README, createCsvZip, csvFileName, entityToCsv } from './csv';

const BOM = String.fromCharCode(0xfeff);
const LF = String.fromCharCode(10);

function headerOf(csv: string): string {
	const text = csv.startsWith(BOM) ? csv.slice(BOM.length) : csv;
	const crlf = text.indexOf(String.fromCharCode(13));
	return crlf === -1 ? text : text.slice(0, crlf);
}

describe('CSV export', () => {
	test('every entity header matches the documented columns exactly', () => {
		for (const entity of BACKUP_ENTITIES) {
			const csv = entityToCsv(entity.name, []);
			expect(headerOf(csv)).toBe(CSV_COLUMNS[entity.name].join(','));
			expect(csv.startsWith(BOM)).toBe(true);
		}
	});

	test('rows carry canonical values, JSON lists and empty nulls', () => {
		const setsCsv = entityToCsv('sets', [
			{
				id: 's1',
				version: 2,
				createdAt: '2026-12-02T10:00:00.000Z',
				updatedAt: '2026-12-02T10:01:00.000Z',
				deletedAt: null,
				workoutId: 'w1',
				exerciseId: 'bench-press',
				order: 0,
				setType: 'working',
				reps: 8,
				loadKg: 62.5,
				durationSec: null,
				rpe: 8,
				rir: null,
				restSec: 90,
				completed: true
			}
		]);
		const lines = setsCsv.slice(BOM.length).split(String.fromCharCode(13) + LF);
		expect(lines[0]).toBe(CSV_COLUMNS.sets.join(','));
		expect(lines[1]).toBe(
			's1,2,2026-12-02T10:00:00.000Z,2026-12-02T10:01:00.000Z,,w1,bench-press,0,working,8,62.5,,8,,90,true'
		);
		const routinesCsv = entityToCsv('routines', [
			{
				id: 'r1',
				version: 1,
				createdAt: '2026-12-02T10:00:00.000Z',
				updatedAt: '2026-12-02T10:00:00.000Z',
				deletedAt: null,
				name: 'Push, pull',
				days: ['d1', 'd2'],
				isRotation: false,
				weeklyTarget: 4,
				deloadEveryWeeks: null
			}
		]);
		expect(routinesCsv).toContain('"Push, pull"');
		expect(routinesCsv).toContain('"[""d1"",""d2""]"');
	});

	test('quotes and newlines in text are escaped per RFC 4180', () => {
		const csv = entityToCsv('journalEntries', [
			{
				id: 'j1',
				version: 1,
				createdAt: '2026-12-02T10:00:00.000Z',
				updatedAt: '2026-12-02T10:00:00.000Z',
				deletedAt: null,
				date: '2026-12-02',
				text: 'Felt strong, ' + '"great"' + ' session' + LF + 'again tomorrow',
				photoId: null,
				videoRef: null
			}
		]);
		expect(csv).toContain('"Felt strong, ""great"" session' + LF + 'again tomorrow"');
	});

	test('the all-CSV ZIP holds one file per entity plus the units README', () => {
		const empty: BackupSnapshot = {
			profiles: [],
			places: [],
			routines: [],
			routineDays: [],
			routineExercises: [],
			customExercises: [],
			workouts: [],
			sets: [],
			bodyRecords: [],
			photos: [],
			journalEntries: [],
			aiPlanDrafts: []
		};
		const files = unzipSync(createCsvZip(empty));
		expect(Object.keys(files).sort()).toEqual(
			[...BACKUP_ENTITIES.map((entity) => csvFileName(entity.name)), 'README.txt'].sort()
		);
		expect(strFromU8(files['README.txt'])).toContain('canonical metric');
		expect(strFromU8(files['README.txt'])).toContain('kilograms');
		expect(CSV_README).toContain('centimetres');
	});

	test('formula-leading cells are neutralized before quoting', () => {
		const csv = entityToCsv('journalEntries', [
			{
				id: 'j1', version: 1,
				createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: null,
				date: '2026-12-02', text: '=2+5+cmd', photoId: null, videoRef: null
			},
			{
				id: 'j2', version: 1,
				createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: null,
				date: '2026-12-02', text: '@SUM(A1:A9)', photoId: null, videoRef: null
			},
			{
				id: 'j3', version: 1,
				createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: null,
				date: '2026-12-02', text: '+2+2', photoId: null, videoRef: null
			},
			{
				id: 'j4', version: 1,
				createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: null,
				date: '2026-12-02', text: String.fromCharCode(9) + '=hidden', photoId: null, videoRef: null
			}
		]);
		expect(csv).toContain("'=2+5+cmd");
		expect(csv).toContain("'@SUM(A1:A9)");
		expect(csv).toContain("'+2+2");
		expect(csv).toContain("'" + String.fromCharCode(9) + '=hidden');
		expect(csv).not.toContain(String.fromCharCode(13) + String.fromCharCode(10) + 'j1,1,2026-12-02T10:00:00.000Z,2026-12-02T10:00:00.000Z,,2026-12-02,=');
	});
});

import { describe, expect, test } from 'bun:test';
import type { BodyRecord, JournalEntry, Profile } from '@kirifina/shared';
import {
	bodySeriesForKind,
	bodyTrends,
	buildBodyRecord,
	buildDefaultProfile,
	buildEditedBodyRecord,
	buildJournalEntry,
	displayInputValueForRecord,
	freshMeta,
	groupJournalByDate,
	latestDelta,
	recordsForKind,
	resolveProfile,
	resolveUnits,
	scaledDimensions,
	sortBodyRecordsNewestFirst,
	trendSparklinePoints,
	validateBodyInput,
	validateBodyRecordCandidate,
	validateJournalInput,
	withProfileChanges,
	withUnitsPreference
} from './body';
import {
	canonicalToDisplayValue,
	convertCmToDisplay,
	convertDisplayToCm,
	convertDisplayToKg,
	convertKgToDisplay,
	displayToCanonicalValue,
	formatBodyDelta,
	formatBodyValue,
	formatDisplayWeight
} from './units';

let counter = 0;
function meta(): ReturnType<typeof freshMeta> {
	counter += 1;
	return freshMeta(
		'00000000-0000-4000-8000-' + String(counter).padStart(12, '0'),
		'2026-12-0' + ((counter % 9) + 1) + 'T08:00:00.000Z'
	);
}

function bodyRecord(overrides: Partial<BodyRecord> = {}): BodyRecord {
	const parsed = buildBodyRecord(
		{ date: '2026-12-01', kind: 'weight', value: 80, unit: 'kg' },
		meta()
	);
	if (!parsed.success) throw new Error('fixture failed');
	return { ...parsed.data, ...overrides };
}

function journalEntry(overrides: Partial<JournalEntry> = {}, index = 1): JournalEntry {
	const m = freshMeta(
		'10000000-0000-4000-8000-' + String(index).padStart(12, '0'),
		'2026-12-0' + ((index % 9) + 1) + 'T09:00:00.000Z'
	);
	const parsed = buildJournalEntry(
		{ date: '2026-12-01', text: 'Entry ' + index, photoId: null, videoRef: null },
		m
	);
	if (!parsed.success) throw new Error('fixture failed');
	return { ...parsed.data, ...overrides };
}

describe('unit conversion', () => {
	test('metric is the identity in both directions', () => {
		expect(convertKgToDisplay(80, 'metric')).toBe(80);
		expect(convertDisplayToKg(80, 'metric')).toBe(80);
		expect(convertCmToDisplay(90, 'metric')).toBe(90);
		expect(convertDisplayToCm(90, 'metric')).toBe(90);
	});

	test('kg and lb round-trip', () => {
		const lb = convertKgToDisplay(100, 'imperial');
		expect(lb).toBeCloseTo(220.4623, 3);
		expect(convertDisplayToKg(lb, 'imperial')).toBeCloseTo(100, 6);
		expect(displayToCanonicalValue('weight', 220.46, 'imperial')).toBeCloseTo(100, 0);
	});

	test('cm and inches round-trip', () => {
		const inches = convertCmToDisplay(90, 'imperial');
		expect(inches).toBeCloseTo(35.4331, 3);
		expect(convertDisplayToCm(inches, 'imperial')).toBeCloseTo(90, 6);
		expect(displayToCanonicalValue('waist', 35.4, 'imperial')).toBeCloseTo(89.92, 1);
	});

	test('formatting follows the reader units', () => {
		expect(formatDisplayWeight(62.5, 'metric')).toBe('62.5');
		expect(formatDisplayWeight(62.5, 'imperial')).toBe('138');
		expect(formatBodyValue('weight', 80, 'metric')).toBe('80 kg');
		expect(formatBodyValue('waist', 90, 'metric')).toBe('90 cm');
		expect(formatBodyValue('waist', 90, 'imperial')).toBe('35.4 in');
		expect(formatBodyDelta('weight', -0.5, 'metric')).toBe('0.5 kg');
		expect(formatBodyDelta('weight', -0.5, 'imperial')).toBe('1.1 lb');
	});

	test('canonical values convert by kind, not by a global unit', () => {
		expect(canonicalToDisplayValue('weight', 100, 'imperial')).toBeCloseTo(220.4623, 3);
		expect(canonicalToDisplayValue('chest', 100, 'imperial')).toBeCloseTo(39.3701, 3);
	});
});

describe('measurement validation', () => {
	test('a metric weight validates and stores kilograms', () => {
		const result = validateBodyInput({
			date: '2026-12-10',
			kind: 'weight',
			valueText: '80.5',
			units: 'metric'
		});
		expect(result.success).toBe(true);
		if (result.success) expect(result.data).toEqual({
			date: '2026-12-10',
			kind: 'weight',
			value: 80.5,
			unit: 'kg'
		});
	});

	test('an imperial waist converts to canonical centimetres', () => {
		const result = validateBodyInput({
			date: '2026-12-10',
			kind: 'waist',
			valueText: '35.4',
			units: 'imperial'
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.unit).toBe('cm');
			expect(result.data.value).toBeCloseTo(89.92, 1);
		}
	});

	test('bad values land under the value field', () => {
		for (const valueText of ['', 'abc', '0', '-4']) {
			const result = validateBodyInput({
				date: '2026-12-10',
				kind: 'weight',
				valueText,
				units: 'metric'
			});
			expect(result.success).toBe(false);
			if (!result.success) expect(result.errors.value).toBeDefined();
		}
	});

	test('bad dates land under the date field, including 30 February', () => {
		for (const date of ['', '2026-02-30', '10/12/2026', '2026-13-01']) {
			const result = validateBodyInput({
				date,
				kind: 'neck',
				valueText: '40',
				units: 'metric'
			});
			expect(result.success).toBe(false);
			if (!result.success) expect(result.errors.date).toBeDefined();
		}
	});

	test('absurd values over the per-kind cap are rejected under value', () => {
		for (const input of [
			{ date: '2026-12-10', kind: 'weight', valueText: '1001', units: 'metric' as const },
			{ date: '2026-12-10', kind: 'weight', valueText: '999999', units: 'metric' as const },
			{ date: '2026-12-10', kind: 'waist', valueText: '301', units: 'metric' as const },
			{ date: '2026-12-10', kind: 'wrist', valueText: '5000', units: 'metric' as const }
		]) {
			const result = validateBodyInput(input);
			expect(result.success).toBe(false);
			if (!result.success) expect(result.errors.value).toBeDefined();
		}
		const capped = validateBodyRecordCandidate({ ...bodyRecord(), value: 10000 });
		expect(capped.success).toBe(false);
		if (!capped.success) expect(capped.errors.value).toContain('1000');
	});

	test('values at the per-kind cap still validate', () => {
		const weight = validateBodyInput({
			date: '2026-12-10',
			kind: 'weight',
			valueText: '1000',
			units: 'metric'
		});
		expect(weight.success).toBe(true);
		const waist = validateBodyInput({
			date: '2026-12-10',
			kind: 'waist',
			valueText: '300',
			units: 'metric'
		});
		expect(waist.success).toBe(true);
	});

	test('an unknown kind is rejected', () => {
		const result = validateBodyInput({
			date: '2026-12-10',
			kind: 'ankle',
			valueText: '20',
			units: 'metric'
		});
		expect(result.success).toBe(false);
		if (!result.success) expect(result.errors.kind).toBeDefined();
	});

	test('the shared schema rejects a non-canonical unit combination', () => {
		const result = validateBodyRecordCandidate({
			...bodyRecord(),
			kind: 'weight',
			unit: 'cm'
		});
		expect(result.success).toBe(false);
	});

	test('editing keeps the id and bumps the version', () => {
		const original = bodyRecord();
		const edited = buildEditedBodyRecord(
			original,
			{ date: '2026-12-05', kind: 'weight', value: 79.8, unit: 'kg' },
			'2026-12-11T08:00:00.000Z'
		);
		expect(edited.success).toBe(true);
		if (edited.success) {
			expect(edited.data.id).toBe(original.id);
			expect(edited.data.version).toBe(original.version + 1);
			expect(edited.data.value).toBe(79.8);
		}
	});

	test('edit prefill in imperial keeps the typed precision', () => {
		const record = bodyRecord({ value: 100 });
		expect(displayInputValueForRecord(record, 'imperial')).toBe('220.46');
		expect(displayInputValueForRecord(record, 'metric')).toBe('100');
	});
});

describe('trend deltas', () => {
	function series(): BodyRecord[] {
		return [
			bodyRecord({ date: '2026-11-01', value: 82 }),
			bodyRecord({ date: '2026-11-15', value: 81 }),
			bodyRecord({ date: '2026-12-01', value: 80.5 })
		];
	}

	test('latest delta compares the two newest entries', () => {
		const delta = latestDelta(series(), 'weight');
		expect(delta?.deltaCanonical).toBe(-0.5);
		expect(delta?.direction).toBe('down');
		expect(delta?.latest.date).toBe('2026-12-01');
	});

	test('up and flat directions', () => {
		const up = latestDelta(
			[bodyRecord({ value: 80 }), bodyRecord({ date: '2026-12-02', value: 80.4 })],
			'weight'
		);
		expect(up?.direction).toBe('up');
		const flat = latestDelta(
			[bodyRecord({ value: 80 }), bodyRecord({ date: '2026-12-02', value: 80 })],
			'weight'
		);
		expect(flat?.direction).toBe('flat');
		expect(flat?.deltaCanonical).toBe(0);
	});

	test('fewer than two entries has no delta', () => {
		expect(latestDelta([], 'weight')).toBeNull();
		expect(latestDelta([bodyRecord()], 'weight')).toBeNull();
		expect(latestDelta(series(), 'waist')).toBeNull();
	});

	test('trends are per kind, oldest first, tombstones excluded', () => {
		const records = [
			...series(),
			bodyRecord({ kind: 'waist', date: '2026-12-01', value: 90, unit: 'cm' }),
			bodyRecord({ date: '2026-12-09', value: 70, deletedAt: '2026-12-10T00:00:00.000Z' })
		];
		const trends = bodyTrends(records);
		expect(trends.map((trend) => trend.kind)).toEqual(['weight', 'waist']);
		expect(trends[0].series.map((record) => record.date)).toEqual([
			'2026-11-01',
			'2026-11-15',
			'2026-12-01'
		]);
		expect(recordsForKind(records, 'weight')).toHaveLength(3);
	});

	test('sparkline points span the view box and handle one entry', () => {
		expect(trendSparklinePoints([])).toBe('');
		expect(trendSparklinePoints([bodyRecord()])).toBe('50,18');
		const points = trendSparklinePoints(series()).split(' ');
		expect(points).toHaveLength(3);
		expect(points[0]).toBe('2,4');
		expect(points[2]).toBe('98,32');
	});

	test('records sort newest first by date then creation', () => {
		const sorted = sortBodyRecordsNewestFirst(series());
		expect(sorted.map((record) => record.date)).toEqual([
			'2026-12-01',
			'2026-11-15',
			'2026-11-01'
		]);
	});
});

describe('journal', () => {
	test('empty text is rejected under the text field; refs pass through', () => {
		const empty = validateJournalInput({
			date: '2026-12-10',
			text: '  ',
			photoId: null,
			videoRef: null
		});
		expect(empty.success).toBe(false);
		if (!empty.success) expect(empty.errors.text).toBeDefined();
		const ok = validateJournalInput({
			date: '2026-12-10',
			text: 'Rest day.',
			photoId: '00000000-0000-4000-8000-000000000001',
			videoRef: 'clip-1'
		});
		expect(ok.success).toBe(true);
	});

	test('entries group by date, newest day and newest entry first', () => {
		const entries = [
			journalEntry({ date: '2026-12-01' }, 1),
			journalEntry(
				{ date: '2026-12-10', text: 'Morning', createdAt: '2026-12-10T08:00:00.000Z' },
				2
			),
			journalEntry(
				{ date: '2026-12-10', text: 'Evening', createdAt: '2026-12-10T20:00:00.000Z' },
				9
			),
			journalEntry({ date: '2026-12-05' }, 3),
			journalEntry(
				{ date: '2026-12-10', deletedAt: '2026-12-10T12:00:00.000Z' },
				4
			)
		];
		const groups = groupJournalByDate(entries);
		expect(groups.map((group) => group.date)).toEqual([
			'2026-12-10',
			'2026-12-05',
			'2026-12-01'
		]);
		expect(groups[0].entries.map((entry) => entry.text)).toEqual(['Evening', 'Morning']);
	});
});

describe('photo geometry', () => {
	test('large photos shrink to the cap without upscaling small ones', () => {
		expect(scaledDimensions(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
		expect(scaledDimensions(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 });
		expect(scaledDimensions(800, 600, 1280)).toEqual({ width: 800, height: 600 });
		expect(scaledDimensions(0, 0, 1280)).toEqual({ width: 1, height: 1 });
	});
});

describe('profile units', () => {
	function profile(createdAt: string, units: Profile['unitsPreference'], idSuffix: string): Profile {
		return {
			id: '20000000-0000-4000-8000-' + idSuffix,
			version: 1,
			createdAt,
			updatedAt: createdAt,
			deletedAt: null,
			displayName: 'Me',
			unitsPreference: units,
			themePreference: 'system',
			weeklyGoal: 0,
			constraintsText: ''
		};
	}

	test('the earliest profile wins, and missing profiles mean metric', () => {
		const older = profile('2026-01-01T00:00:00.000Z', 'imperial', '000000000001');
		const newer = profile('2026-02-01T00:00:00.000Z', 'metric', '000000000002');
		expect(resolveProfile([newer, older])?.id).toBe(older.id);
		expect(resolveUnits([newer, older])).toBe('imperial');
		expect(resolveUnits([])).toBe('metric');
	});

	test('changing units bumps the version and keeps the rest', () => {
		const original = profile('2026-01-01T00:00:00.000Z', 'metric', '000000000001');
		const changed = withUnitsPreference(original, 'imperial', '2026-12-10T00:00:00.000Z');
		expect(changed.unitsPreference).toBe('imperial');
		expect(changed.version).toBe(2);
		expect(changed.displayName).toBe('Me');
		const created = buildDefaultProfile('imperial', meta());
		expect(created.unitsPreference).toBe('imperial');
		expect(created.weeklyGoal).toBe(0);
	});

	test('one profile save applies name, goal and units with a single version bump', () => {
		const original = profile('2026-01-01T00:00:00.000Z', 'metric', '000000000001');
		const changed = withProfileChanges(
			original,
			{ displayName: 'Sam', weeklyGoal: 4, unitsPreference: 'imperial' },
			'2026-12-10T00:00:00.000Z'
		);
		expect(changed.displayName).toBe('Sam');
		expect(changed.weeklyGoal).toBe(4);
		expect(changed.unitsPreference).toBe('imperial');
		expect(changed.version).toBe(2);
		expect(changed.updatedAt).toBe('2026-12-10T00:00:00.000Z');
	});
});

describe('bodySeriesForKind', () => {
	test('returns one kind oldest first in display units, skipping deleted rows', () => {
		const later = bodyRecord({ date: '2026-12-08', value: 82 });
		const earlier = bodyRecord({ date: '2026-12-01', value: 80 });
		const deleted = bodyRecord({ date: '2026-12-05', value: 99, deletedAt: '2026-12-09T00:00:00.000Z' });
		const chest = bodyRecord({ date: '2026-12-03', kind: 'chest', value: 100, unit: 'cm' });
		const records = [later, deleted, chest, earlier];
		expect(bodySeriesForKind(records, 'weight', 'metric')).toEqual([
			{ recordId: earlier.id, date: '2026-12-01', canonicalValue: 80, displayValue: 80 },
			{ recordId: later.id, date: '2026-12-08', canonicalValue: 82, displayValue: 82 }
		]);
		const imperial = bodySeriesForKind(records, 'weight', 'imperial');
		expect(imperial[0]?.displayValue).toBeCloseTo(80 * 2.2046226218, 6);
		expect(bodySeriesForKind(records, 'waist', 'metric')).toEqual([]);
	});
});


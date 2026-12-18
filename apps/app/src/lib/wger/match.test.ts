import { describe, expect, test } from 'bun:test';
import { matchScore, normalizeExerciseName, rankMatches } from './match.ts';

const CANDIDATES = [
	{ id: 1, name: 'Barbell Bench Press' },
	{ id: 2, name: 'Bench Press Dumbbell Fly' },
	{ id: 3, name: 'Squat' },
	{ id: 4, name: '2 Handed Kettlebell Swing' },
	{ id: 5, name: 'Barbell Triceps Extension' },
	{ id: 6, name: 'Pull-Up' },
	{ id: 7, name: 'Chin-Up' }
];

describe('normalizeExerciseName', () => {
	test('lowercases, strips accents and punctuation, collapses spaces', () => {
		expect(normalizeExerciseName('  Biceps Curl (Barbell) ')).toBe('biceps curl barbell');
		expect(normalizeExerciseName('Développé Couché')).toBe('developpe couche');
		expect(normalizeExerciseName('Push-Up')).toBe('push up');
		expect(normalizeExerciseName('Squat & Deadlift')).toBe('squat and deadlift');
	});
});

describe('matchScore', () => {
	test('exact names score 1 and unrelated names score low', () => {
		expect(matchScore('Squat', 'squat')).toBe(1);
		expect(matchScore('bench press', 'Barbell Bench Press')).toBeGreaterThan(0.5);
		expect(matchScore('bench press', 'Bench Press Dumbbell Fly')).toBeGreaterThan(0.4);
		expect(matchScore('squat', 'Chin-Up')).toBe(0);
		expect(matchScore('', 'Squat')).toBe(0);
	});
});

describe('rankMatches', () => {
	test('ranks the closest known name first and keeps only plausible results', () => {
		const bench = rankMatches('bench press', CANDIDATES);
		expect(bench[0].exercise.name).toBe('Barbell Bench Press');
		expect(bench.map((match) => match.exercise.name)).not.toContain('Chin-Up');

		const swing = rankMatches('kettlebell swing', CANDIDATES);
		expect(swing[0].exercise.name).toBe('2 Handed Kettlebell Swing');

		const triceps = rankMatches('Barbell Triceps Extension', CANDIDATES);
		expect(triceps[0].exercise.name).toBe('Barbell Triceps Extension');

		expect(rankMatches('zzzz', CANDIDATES)).toEqual([]);
	});

	test('respects the limit and treats spelling variants as the same words', () => {
		expect(rankMatches('bench', CANDIDATES, { limit: 1 })).toHaveLength(1);
		expect(rankMatches('pullup', CANDIDATES)[0].exercise.name).toBe('Pull-Up');
		expect(rankMatches('chinup', CANDIDATES)[0].exercise.name).toBe('Chin-Up');
	});
});

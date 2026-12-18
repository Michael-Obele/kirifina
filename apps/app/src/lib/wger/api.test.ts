import { describe, expect, test } from 'bun:test';
import {
	WGER_ENGLISH_LANGUAGE_ID,
	attributionFor,
	exerciseName,
	parseExerciseInfoPage,
	resolveMediaUrl
} from './api.ts';
import pageFixture from './fixtures/exerciseinfo-page.json';

const INSTANCE = 'https://wger.de';

function fixture(): unknown {
	return structuredClone(pageFixture);
}

describe('parseExerciseInfoPage', () => {
	test('parses a real exerciseinfo page: names, images, thumbnails and attribution', () => {
		const page = parseExerciseInfoPage(fixture(), { instanceUrl: INSTANCE });
		expect(page.count).toBe(988);
		expect(page.next).toContain('offset=100');
		expect(page.exercises.length).toBeGreaterThanOrEqual(2);

		const triceps = page.exercises.find((exercise) => exercise.id === 50);
		expect(triceps).toBeDefined();
		expect(triceps?.name).toBe('Barbell Triceps Extension');
		expect(triceps?.category).toBe('Arms');
		expect(triceps?.images.length).toBe(4);
		const main = triceps?.images.find((image) => image.isMain);
		expect(main).toBeDefined();
		expect(main?.imageUrl.startsWith('https://wger.de/media/')).toBe(true);
		expect(main?.thumbnailUrl).toContain('400x400');
		// The image has an author but no licence title; the exercise-level
		// CC-BY-SA licence and URL fill in, never an invented value.
		expect(main?.attribution.author).toBe('Franpol');
		expect(main?.attribution.licenceShortName).toBe('CC-BY-SA 4');
		expect(main?.attribution.licenceUrl).toContain('creativecommons.org');

		const kettlebell = page.exercises.find((exercise) => exercise.id === 9);
		expect(kettlebell?.name).toBe('2 Handed Kettlebell Swing');
		expect(kettlebell?.images).toEqual([]);
	});

	test('picks the requested language, falling back to the first named translation', () => {
		const translations = [
			{ language: 1, name: 'Kniebeuge' },
			{ language: WGER_ENGLISH_LANGUAGE_ID, name: 'Squat' }
		];
		expect(exerciseName(translations)).toBe('Squat');
		expect(exerciseName(translations, 1)).toBe('Kniebeuge');
		expect(exerciseName([{ language: 9, name: '  Sentadilla  ' }])).toBe('Sentadilla');
		expect(exerciseName([{ language: 2, name: '   ' }])).toBeNull();
		expect(exerciseName([])).toBeNull();
	});

	test('drops exercises with no usable name and images with unusable URLs', () => {
		const raw = {
			count: 1,
			next: null,
			previous: null,
			results: [
				{
					id: 7,
					translations: [{ language: 2, name: 'Named' }],
					images: [
						{ id: 1, image: 'javascript:alert(1)' },
						{ id: 2, image: '/media/relative.png', thumbnails: { small: 'data:text/html,x' } }
					]
				},
				{ id: 8, translations: [{ language: 2, name: '   ' }], images: [] }
			]
		};
		const page = parseExerciseInfoPage(raw, { instanceUrl: 'https://wger.de' });
		expect(page.exercises).toHaveLength(1);
		expect(page.exercises[0].id).toBe(7);
		expect(page.exercises[0].images).toHaveLength(1);
		expect(page.exercises[0].images[0].imageUrl).toBe('https://wger.de/media/relative.png');
		// The unusable thumbnail falls back to the full image.
		expect(page.exercises[0].images[0].thumbnailUrl).toBe('https://wger.de/media/relative.png');
	});

	test('rejects malformed payloads instead of returning half a page', () => {
		expect(() => parseExerciseInfoPage(null, { instanceUrl: INSTANCE })).toThrow();
		expect(() =>
			parseExerciseInfoPage({ count: 'many', next: null, results: [] }, { instanceUrl: INSTANCE })
		).toThrow();
		expect(() =>
			parseExerciseInfoPage({ count: 1, next: null, results: [{ id: 'x' }] }, { instanceUrl: INSTANCE })
		).toThrow();
		const badImages = fixture() as { results: { images: unknown }[] };
		badImages.results[0].images = 'not-an-array';
		expect(() => parseExerciseInfoPage(badImages, { instanceUrl: INSTANCE })).toThrow();
	});
});

describe('resolveMediaUrl', () => {
	test('accepts http(s), resolves relative URLs, rejects other schemes', () => {
		expect(resolveMediaUrl('https://wger.de', 'https://cdn.example.com/a.png')).toBe(
			'https://cdn.example.com/a.png'
		);
		expect(resolveMediaUrl('https://wger.de/sub', '/media/a.png')).toBe(
			'https://wger.de/media/a.png'
		);
		expect(resolveMediaUrl('https://wger.de', 'javascript:alert(1)')).toBeNull();
		expect(resolveMediaUrl('https://wger.de', 'data:image/png;base64,AAAA')).toBeNull();
		expect(resolveMediaUrl('https://wger.de', '   ')).toBeNull();
	});
});

describe('attributionFor', () => {
	test('prefers per-image fields, then the exercise level, then honest unknowns', () => {
		expect(
			attributionFor(
				{ license_title: 'CC BY', license_object_url: 'https://cc/by', license_author: 'Ada' },
				{ license_author: 'Grace', license: { short_name: 'CC-BY-SA 4', url: 'https://cc/sa' } }
			)
		).toEqual({ author: 'Ada', licenceShortName: 'CC BY', licenceUrl: 'https://cc/by' });
		expect(
			attributionFor({}, { license_author: 'Grace', license: { short_name: 'CC-BY-SA 4', url: 'https://cc/sa' } })
		).toEqual({ author: 'Grace', licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc/sa' });
		expect(attributionFor({}, {})).toEqual({
			author: 'Unknown author',
			licenceShortName: 'Unknown licence',
			licenceUrl: ''
		});
	});
});

/**
 * Name matching between the Kirifina exercise catalogue and wger's
 * English exercise names. wger names are often longer ("Barbell Bench
 * Press") than the catalogue's ("Bench Press"), so an exact match alone
 * would miss most pairs. Pure functions, no network or storage.
 */

export interface NamedExercise {
	id: number;
	name: string;
}

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export function normalizeExerciseName(name: string): string {
	return name
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/\s+/g, ' ');
}

function tokens(name: string): string[] {
	const normalized = normalizeExerciseName(name);
	return normalized.length === 0 ? [] : normalized.split(' ');
}

/** A small set of spelling variants wger and the catalogue disagree on. */
const SYNONYMS: Record<string, string> = {
	pressups: 'push ups',
	pressup: 'push up',
	pushups: 'push ups',
	pushup: 'push up',
	pulldowns: 'pull downs',
	pulldown: 'pull down',
	deadlifts: 'deadlift',
	chinups: 'chin ups',
	chinup: 'chin up',
	pullups: 'pull ups',
	pullup: 'pull up',
	situps: 'sit ups',
	situp: 'sit up'
};

function canonicalTokens(name: string): string[] {
	const out: string[] = [];
	for (const token of tokens(name)) {
		const synonym = SYNONYMS[token];
		if (synonym !== undefined) out.push(...synonym.split(' '));
		else out.push(token);
	}
	return out;
}

/**
 * Similarity in [0, 1] between a query name and a candidate name.
 * Exact normalized names score 1; otherwise the score rewards query
 * token coverage (how much of what the user asked for appears in the
 * candidate) and token overlap (Jaccard), so "bench press" ranks
 * "Barbell Bench Press" above "Bench Press Dumbbell Fly".
 */
export function matchScore(query: string, candidate: string): number {
	const queryNorm = normalizeExerciseName(query);
	const candidateNorm = normalizeExerciseName(candidate);
	if (queryNorm.length === 0 || candidateNorm.length === 0) return 0;
	if (queryNorm === candidateNorm) return 1;
	const q = canonicalTokens(query);
	const c = canonicalTokens(candidate);
	if (q.length === 0 || c.length === 0) return 0;
	const candidateSet = new Set(c);
	let shared = 0;
	for (const token of new Set(q)) {
		if (candidateSet.has(token)) shared += 1;
	}
	const coverage = shared / new Set(q).size;
	const union = new Set([...q, ...c]).size;
	const jaccard = union === 0 ? 0 : shared / union;
	const contained =
		(' ' + candidateNorm + ' ').includes(' ' + queryNorm + ' ') ||
		(' ' + queryNorm + ' ').includes(' ' + candidateNorm + ' ');
	const score = 0.6 * coverage + 0.4 * jaccard + (contained ? 0.15 : 0);
	return Math.min(1, score);
}

export interface MatchOptions {
	limit?: number;
	/** Minimum score kept. 0.45 keeps a shared main word ("squat") and
	 * drops unrelated names that only share a generic word. */
	minScore?: number;
}

export interface ExerciseMatch<T extends NamedExercise> {
	exercise: T;
	score: number;
}

/** Rank candidate exercises for a query, best first, dropping weak ones. */
export function rankMatches<T extends NamedExercise>(
	query: string,
	candidates: readonly T[],
	options: MatchOptions = {}
): ExerciseMatch<T>[] {
	const limit = options.limit ?? 8;
	const minScore = options.minScore ?? 0.45;
	const scored: ExerciseMatch<T>[] = [];
	for (const exercise of candidates) {
		const score = matchScore(query, exercise.name);
		if (score >= minScore) scored.push({ exercise, score });
	}
	scored.sort((a, b) => (b.score - a.score) || a.exercise.name.localeCompare(b.exercise.name));
	return scored.slice(0, limit);
}

export interface MediaCounts {
	pictures: number;
	videos: number;
}

/**
 * Rank like rankMatches, but a match that actually has media always
 * beats a bare one: pictures first, then videos, then the name score.
 * A perfect name match with no pictures is useless in a media section
 * when a slightly looser match has them.
 */
export function rankMatchesByMedia<T extends NamedExercise>(
	query: string,
	candidates: readonly T[],
	counts: (exercise: T) => MediaCounts,
	options: MatchOptions = {}
): ExerciseMatch<T>[] {
	const limit = options.limit ?? 8;
	const minScore = options.minScore ?? 0.45;
	const scored: (ExerciseMatch<T> & { media: MediaCounts })[] = [];
	for (const exercise of candidates) {
		const score = matchScore(query, exercise.name);
		if (score < minScore) continue;
		scored.push({ exercise, score, media: counts(exercise) });
	}
	scored.sort(
		(a, b) =>
			Number(b.media.pictures > 0) - Number(a.media.pictures > 0) ||
			Number(b.media.videos > 0) - Number(a.media.videos > 0) ||
			b.score - a.score ||
			a.exercise.name.localeCompare(b.exercise.name)
	);
	return scored.slice(0, limit).map(({ exercise, score }) => ({ exercise, score }));
}

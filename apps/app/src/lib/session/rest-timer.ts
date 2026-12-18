/** Pure rest-timer math. The target end time is stored, never a decrementing
 * counter, so backgrounding, sleep, or a killed process cannot drift it:
 * every read recomputes the remainder from the wall clock. */

export const DEFAULT_REST_SEC = 90;
export const MAX_REST_SEC = 3600;

export type RestStatus = 'idle' | 'running' | 'paused' | 'finished';

export interface RestSnapshot {
	status: RestStatus;
	remainingSec: number;
	overshootSec: number;
	progress: number;
}

/** Clamp any user-entered duration to a whole number of seconds in range. */
export function clampRestDurationSec(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_REST_SEC;
	return Math.min(MAX_REST_SEC, Math.max(0, Math.round(value)));
}

/** Read a rest length saved in device storage. Missing or unreadable
 * values return null so the caller falls back to DEFAULT_REST_SEC; a stored
 * number is clamped exactly like a typed one. */
export function parseStoredRestDuration(raw: string | null): number | null {
	if (raw === null) return null;
	const value = Number(raw);
	if (raw.trim().length === 0 || !Number.isFinite(value)) return null;
	return clampRestDurationSec(value);
}

export function createRestEndsAt(durationSec: number, nowMs: number): number {
	return nowMs + clampRestDurationSec(durationSec) * 1000;
}

/** Seconds left at nowMs. Ceil so a fresh 90s timer reads 1:30, and never
 * more than the full duration: a clock that jumps backwards (now before the
 * start) clamps to the full duration instead of showing extra time. */
export function remainingSecAt(endsAt: number, durationSec: number, nowMs: number): number {
	const raw = Math.ceil((endsAt - nowMs) / 1000);
	const cap = clampRestDurationSec(durationSec);
	return Math.min(cap, Math.max(0, raw));
}

/** Whole seconds past the target once it has passed; 0 while still resting. */
export function overshootSecAt(endsAt: number, nowMs: number): number {
	if (nowMs <= endsAt) return 0;
	return Math.floor((nowMs - endsAt) / 1000);
}

export function isRestFinished(endsAt: number | null, nowMs: number): boolean {
	return endsAt !== null && nowMs >= endsAt;
}

/** Fraction of the rest still to go (1 = just started, 0 = finished). */
export function restProgress(endsAt: number, durationSec: number, nowMs: number): number {
	const cap = clampRestDurationSec(durationSec);
	if (cap === 0) return nowMs >= endsAt ? 0 : 1;
	return Math.min(1, Math.max(0, remainingSecAt(endsAt, cap, nowMs) / cap));
}

export function pauseRestRemainingSec(endsAt: number, nowMs: number): number {
	return Math.max(0, Math.ceil((endsAt - nowMs) / 1000));
}

export function resumeRestEndsAt(remainingSec: number, nowMs: number): number {
	return nowMs + Math.max(0, Math.round(remainingSec)) * 1000;
}

/** Remaining seconds after a +/- nudge (for example 15s), clamped to the
 * same 0..MAX_REST_SEC range as every other rest duration. */
export function nudgedRemainingSec(remainingSec: number, deltaSec: number): number {
	return clampRestDurationSec(remainingSec + deltaSec);
}

/** One read of the timer at nowMs. A paused timer ignores its old target
 * and reports the frozen remainder. */
export function getRestSnapshot(input: {
	endsAt: number | null;
	durationSec: number;
	nowMs: number;
	pausedRemainingSec?: number | null;
}): RestSnapshot {
	const { endsAt, durationSec, nowMs, pausedRemainingSec = null } = input;
	const cap = clampRestDurationSec(durationSec);
	if (pausedRemainingSec !== null) {
		const remaining = Math.min(cap, Math.max(0, Math.round(pausedRemainingSec)));
		return {
			status: 'paused',
			remainingSec: remaining,
			overshootSec: 0,
			progress: cap === 0 ? 0 : remaining / cap
		};
	}
	if (endsAt === null) {
		return { status: 'idle', remainingSec: cap, overshootSec: 0, progress: 1 };
	}
	if (nowMs >= endsAt) {
		return {
			status: 'finished',
			remainingSec: 0,
			overshootSec: overshootSecAt(endsAt, nowMs),
			progress: 0
		};
	}
	const remaining = remainingSecAt(endsAt, cap, nowMs);
	return {
		status: 'running',
		remainingSec: remaining,
		overshootSec: 0,
		progress: restProgress(endsAt, cap, nowMs)
	};
}

/** "1:30" / "12:05" style countdown text (tabular numerals in the UI). */
export function formatCountdownSec(totalSec: number): string {
	const safe = Math.max(0, Math.round(totalSec));
	const minutes = Math.floor(safe / 60);
	const seconds = safe % 60;
	return minutes + ':' + String(seconds).padStart(2, '0');
}
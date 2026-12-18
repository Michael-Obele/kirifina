import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_REST_SEC,
	clampRestDurationSec,
	createRestEndsAt,
	formatCountdownSec,
	getRestSnapshot,
	isRestFinished,
	overshootSecAt,
	parseStoredRestDuration,
	pauseRestRemainingSec,
	remainingSecAt,
	restProgress,
	resumeRestEndsAt,
	nudgedRemainingSec
} from './rest-timer.ts';

const START = 1_700_000_000_000;

describe('clampRestDurationSec', () => {
	test('defaults non-finite input and clamps range', () => {
		expect(DEFAULT_REST_SEC).toBe(90);
		expect(clampRestDurationSec(Number.NaN)).toBe(90);
		expect(clampRestDurationSec(-5)).toBe(0);
		expect(clampRestDurationSec(99999)).toBe(3600);
		expect(clampRestDurationSec(90.6)).toBe(91);
	});
});

describe('parseStoredRestDuration', () => {
	test('missing or unreadable storage falls back to null', () => {
		expect(parseStoredRestDuration(null)).toBeNull();
		expect(parseStoredRestDuration('')).toBeNull();
		expect(parseStoredRestDuration('   ')).toBeNull();
		expect(parseStoredRestDuration('ninety')).toBeNull();
		expect(parseStoredRestDuration('NaN')).toBeNull();
	});

	test('a stored number is clamped like a typed one', () => {
		expect(parseStoredRestDuration('20')).toBe(20);
		expect(parseStoredRestDuration('34.6')).toBe(35);
		expect(parseStoredRestDuration('-5')).toBe(0);
		expect(parseStoredRestDuration('99999')).toBe(3600);
	});
});

describe('remainingSecAt with injected now()', () => {
	test('a fresh timer reads the full duration', () => {
		const endsAt = createRestEndsAt(90, START);
		expect(endsAt).toBe(START + 90_000);
		expect(remainingSecAt(endsAt, 90, START)).toBe(90);
		expect(remainingSecAt(endsAt, 90, START + 1_000)).toBe(89);
		expect(remainingSecAt(endsAt, 90, START + 45_000)).toBe(45);
	});

	test('mid-second reads ceil up so 1ms left still shows 1 second', () => {
		const endsAt = createRestEndsAt(90, START);
		expect(remainingSecAt(endsAt, 90, START + 89_500)).toBe(1);
		expect(remainingSecAt(endsAt, 90, START + 90_000)).toBe(0);
	});

	test('clock skew backwards never shows more than the full duration', () => {
		const endsAt = createRestEndsAt(90, START);
		// Device clock jumps 5 minutes backwards after the timer started.
		expect(remainingSecAt(endsAt, 90, START - 300_000)).toBe(90);
		expect(restProgress(endsAt, 90, START - 300_000)).toBe(1);
	});

	test('overshoot grows after the target passes (finished while away)', () => {
		const endsAt = createRestEndsAt(90, START);
		expect(isRestFinished(endsAt, START + 89_999)).toBe(false);
		expect(isRestFinished(endsAt, START + 90_000)).toBe(true);
		expect(overshootSecAt(endsAt, START + 90_000)).toBe(0);
		expect(overshootSecAt(endsAt, START + 150_000)).toBe(60);
		expect(overshootSecAt(endsAt, START + 10_000)).toBe(0);
	});
});

describe('getRestSnapshot with injected now()', () => {
	test('idle shows the full default duration', () => {
		const snap = getRestSnapshot({ endsAt: null, durationSec: 90, nowMs: START });
		expect(snap.status).toBe('idle');
		expect(snap.remainingSec).toBe(90);
		expect(snap.progress).toBe(1);
	});

	test('running counts down from the target, not a counter', () => {
		const endsAt = createRestEndsAt(90, START);
		// Same read after a simulated sleep: 30s of wall time passed.
		const snap = getRestSnapshot({ endsAt, durationSec: 90, nowMs: START + 30_000 });
		expect(snap.status).toBe('running');
		expect(snap.remainingSec).toBe(60);
		expect(snap.progress).toBeCloseTo(60 / 90);
	});

	test('finished reports overshoot for the away message', () => {
		const endsAt = createRestEndsAt(90, START);
		const snap = getRestSnapshot({ endsAt, durationSec: 90, nowMs: START + 210_000 });
		expect(snap.status).toBe('finished');
		expect(snap.remainingSec).toBe(0);
		expect(snap.overshootSec).toBe(120);
		expect(snap.progress).toBe(0);
	});

	test('paused freezes the remainder regardless of wall clock', () => {
		const endsAt = createRestEndsAt(90, START);
		const snap = getRestSnapshot({
			endsAt,
			durationSec: 90,
			nowMs: START + 600_000,
			pausedRemainingSec: 42
		});
		expect(snap.status).toBe('paused');
		expect(snap.remainingSec).toBe(42);
		expect(snap.overshootSec).toBe(0);
	});
});

describe('pause and resume', () => {
	test('pause captures the remainder and resume re-targets it', () => {
		const endsAt = createRestEndsAt(90, START);
		const remaining = pauseRestRemainingSec(endsAt, START + 30_000);
		expect(remaining).toBe(60);
		const resumed = resumeRestEndsAt(remaining, START + 900_000);
		expect(resumed).toBe(START + 960_000);
		expect(remainingSecAt(resumed, 90, START + 900_000)).toBe(60);
	});
});

describe('nudgedRemainingSec (+/- 15s rest nudges)', () => {
	test('adds and subtracts the nudge', () => {
		expect(nudgedRemainingSec(90, 15)).toBe(105);
		expect(nudgedRemainingSec(90, -15)).toBe(75);
	});

	test('clamps at zero and at the maximum rest', () => {
		expect(nudgedRemainingSec(10, -15)).toBe(0);
		expect(nudgedRemainingSec(3590, 15)).toBe(3600);
	});
});

describe('formatCountdownSec', () => {
	test('formats minutes and seconds', () => {
		expect(formatCountdownSec(90)).toBe('1:30');
		expect(formatCountdownSec(0)).toBe('0:00');
		expect(formatCountdownSec(725)).toBe('12:05');
		expect(formatCountdownSec(-3)).toBe('0:00');
	});
});
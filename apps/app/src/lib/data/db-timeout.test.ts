import { describe, expect, test } from 'bun:test';
import {
	DATABASE_NOT_RESPONDING_MESSAGE,
	DatabaseBlockedSignal,
	DatabaseTimeoutError,
	isDatabaseTimeoutError,
	withDatabaseTimeout
} from './db-timeout.ts';

describe('withDatabaseTimeout', () => {
	test('resolves with the operation value when it settles in time', async () => {
		await expect(withDatabaseTimeout(Promise.resolve(42), 50)).resolves.toBe(42);
	});

	test('rejects with the actionable message when the operation never settles', async () => {
		const never = new Promise<number>(() => undefined);
		const error = await withDatabaseTimeout(never, 20).catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(DatabaseTimeoutError);
		expect(isDatabaseTimeoutError(error)).toBe(true);
		expect((error as Error).message).toBe(DATABASE_NOT_RESPONDING_MESSAGE);
	});

	test('passes through a fast failure unchanged', async () => {
		const boom = new Error('store exploded');
		const error = await withDatabaseTimeout(Promise.reject(boom), 50).catch(
			(cause: unknown) => cause
		);
		expect(error).toBe(boom);
		expect(isDatabaseTimeoutError(error)).toBe(false);
	});
});

describe('DatabaseBlockedSignal', () => {
	test('fire rejects waiters with the actionable message', async () => {
		const signal = new DatabaseBlockedSignal();
		const waiting = signal.promise.catch((cause: unknown) => cause);
		signal.fire();
		const error = await waiting;
		expect(signal.blocked).toBe(true);
		expect(error).toBeInstanceOf(DatabaseTimeoutError);
		expect((error as Error).message).toBe(DATABASE_NOT_RESPONDING_MESSAGE);
	});

	test('reset arms a fresh signal that does not stay rejected', async () => {
		const signal = new DatabaseBlockedSignal();
		signal.fire();
		signal.reset();
		expect(signal.blocked).toBe(false);
		const raced = await Promise.race([
			signal.promise.then(
				() => 'resolved',
				() => 'rejected'
			),
			new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 20))
		]);
		expect(raced).toBe('pending');
	});
});

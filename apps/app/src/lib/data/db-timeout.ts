/**
 * Bounded waits for on-device database work. An IndexedDB open can wait
 * forever when another tab holds an older connection (svelte-idb fires
 * onBlocked, the open promise never settles), so every wait that gates a
 * user action races a timeout and surfaces this message instead of
 * hanging. A timeout never deletes data: the underlying write may still
 * land when the other tab closes.
 */
export const DATABASE_TIMEOUT_MS = 15000;

export const DATABASE_NOT_RESPONDING_MESSAGE =
	'The device database did not respond. Close other Kirifina tabs and reload, then try again.';

export class DatabaseTimeoutError extends Error {
	constructor(message: string = DATABASE_NOT_RESPONDING_MESSAGE) {
		super(message);
		this.name = 'DatabaseTimeoutError';
	}
}

export function isDatabaseTimeoutError(cause: unknown): boolean {
	return cause instanceof DatabaseTimeoutError;
}

/** Race an operation against a timeout that rejects with the actionable
 * database message. The operation itself is left to settle on its own;
 * its late result is ignored by the caller, never acted on. */
export function withDatabaseTimeout<T>(
	operation: Promise<T>,
	timeoutMs: number = DATABASE_TIMEOUT_MS
): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			reject(new DatabaseTimeoutError());
		}, timeoutMs);
		operation.then(
			(value) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				resolve(value);
			},
			(cause: unknown) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				reject(cause);
			}
		);
	});
}

/** One-shot signal for a blocked IndexedDB open. `fire()` rejects every
 * waiter with the actionable message; `reset()` arms a fresh signal once
 * the open settles, so a later successful open is not poisoned by an
 * earlier block. A sink handler is attached immediately so a fire with
 * no current waiter is never an unhandled rejection. */
export class DatabaseBlockedSignal {
	#promise: Promise<never>;
	#reject: ((cause: Error) => void) | null = null;
	#blocked = false;

	constructor() {
		this.#promise = this.#arm();
	}

	#arm(): Promise<never> {
		const promise = new Promise<never>((_resolve, reject) => {
			this.#reject = reject;
		});
		promise.catch(() => undefined);
		return promise;
	}

	get promise(): Promise<never> {
		return this.#promise;
	}

	get blocked(): boolean {
		return this.#blocked;
	}

	fire(): void {
		if (this.#blocked) return;
		this.#blocked = true;
		this.#reject?.(new DatabaseTimeoutError());
		this.#reject = null;
	}

	reset(): void {
		this.#blocked = false;
		this.#promise = this.#arm();
	}
}

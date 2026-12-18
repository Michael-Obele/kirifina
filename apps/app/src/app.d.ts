// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/** Set when the Library opens an exercise, so the detail page's
			 * Back control returns through history (restoring the list's
			 * scroll and focus) instead of pushing a new Library entry. */
			fromLibrary?: boolean;
		}
		// interface Platform {}
	}
}

export {};

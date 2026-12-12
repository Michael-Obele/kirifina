const motionQuery =
	typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)');

let reduced = $state(motionQuery?.matches ?? false);

// Listener only: updating this state from an event callback (never during
// render or a derived) keeps Svelte's state_unsafe_mutation guard happy.
motionQuery?.addEventListener?.('change', (event) => {
	reduced = event.matches;
});

/** Reactive prefers-reduced-motion read shared by every chart (client only). */
export function prefersReducedMotion(): boolean {
	return reduced;
}

/** LayerChart motion prop: no animation at all when reduced motion is on. */
export function chartMotionProp(): 'none' | undefined {
	return prefersReducedMotion() ? 'none' : undefined;
}

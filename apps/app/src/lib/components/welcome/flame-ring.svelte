<script lang="ts">
	type Props = {
		class?: string;
		/** Colour of the flame silhouette. The plate lines use currentColor. */
		flame?: string;
	};

	let { class: className = '', flame = 'var(--w-action)' }: Props = $props();

	// Twelve hour ticks between the groove and the rim, on the same plate.
	const ticks = Array.from({ length: 12 }, (_, index) => {
		const angle = (index * 30 * Math.PI) / 180;
		return {
			x1: 200 + 178 * Math.cos(angle),
			y1: 200 + 178 * Math.sin(angle),
			x2: 200 + 186 * Math.cos(angle),
			y2: 200 + 186 * Math.sin(angle)
		};
	});
</script>

<!-- Scenery derived from the Flame Timer Plate: rim, grooved ring with the
     24 degree notch, the notch dot and the flame as the timer hand. Decorative
     by design; the real mark is rendered intact beside it. -->
<svg
	viewBox="0 0 400 400"
	class={className}
	aria-hidden="true"
	focusable="false"
	role="presentation"
>
	<g fill="none" stroke="currentColor" stroke-width="1">
		<circle cx="200" cy="200" r="196" pathLength="100" class="ring-draw" />
		<circle
			cx="200"
			cy="200"
			r="155"
			pathLength="100"
			stroke-dasharray="93.33 6.67"
			transform="rotate(-33 200 200)"
			class="ring-fade"
		/>
		{#each ticks as tick, index (index)}
			<line
				x1={tick.x1}
				y1={tick.y1}
				x2={tick.x2}
				y2={tick.y2}
				class="ring-fade"
				opacity="0.55"
			/>
		{/each}
	</g>
	<circle cx="321.6" cy="78.4" r="4" fill="currentColor" class="ring-fade" />
	<path
		class="flame"
		fill={flame}
		transform="translate(200 200) scale(20.6) translate(-12 -12)"
		d="M 15.98 8.02 c -0.72 2.25 -0.02 4.86 -1.93 6.77 a 3.42 2.85 0 1 1 -4.84 -4.84 c 1.27 -1.27 2.91 -1.12 4.31 -1 c -0.55 0.93 -0.66 1.68 -0.47 2.5 c 0.98 -1.36 1.87 -2.38 2.93 -3.44 Z"
	/>
</svg>

<style>
	.ring-draw {
		stroke-dasharray: 100;
		stroke-dashoffset: 100;
		animation: ring-draw 650ms ease-out forwards;
	}

	.ring-fade {
		opacity: 0;
		animation: ring-fade 500ms ease-out 180ms forwards;
	}

	.flame {
		opacity: 0;
		animation: flame-in 320ms ease-out 420ms forwards;
	}

	@keyframes ring-draw {
		to {
			stroke-dashoffset: 0;
		}
	}

	@keyframes ring-fade {
		to {
			opacity: 1;
		}
	}

	@keyframes flame-in {
		to {
			opacity: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ring-draw {
			animation: none;
			stroke-dashoffset: 0;
		}

		.ring-fade,
		.flame {
			animation: none;
			opacity: 1;
		}
	}
</style>

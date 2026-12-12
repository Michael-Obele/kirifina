<script lang="ts">
	type Props = {
		/** Hide the mark from assistive tech (a visible wordmark sits beside it). */
		decorative?: boolean;
		label?: string;
		class?: string;
	};

	let { decorative = false, label = 'Kirifina', class: className = '' }: Props = $props();
</script>

<svg
	viewBox="0 0 24 24"
	class={className}
	role={decorative ? undefined : 'img'}
	aria-label={decorative ? undefined : label}
	aria-hidden={decorative || undefined}
	focusable="false"
>
	<path fill-rule="evenodd" fill="currentColor" d="M 2.5 12 A 9.5 9.5 0 1 0 21.5 12 A 9.5 9.5 0 1 0 2.5 12 ZM 19.04 7.43 A 8.4 8.4 0 1 1 16.57 4.96 L 15.59 6.46 A 6.6 6.6 0 1 0 17.54 8.41 ZM 16.8 6.1 A 1.1 1.1 0 1 0 19 6.1 A 1.1 1.1 0 1 0 16.8 6.1 Z" />
	<path fill="var(--brand-flame)" d="M 15.98 8.02 c -0.72 2.25 -0.02 4.86 -1.93 6.77 a 3.42 2.85 0 1 1 -4.84 -4.84 c 1.27 -1.27 2.91 -1.12 4.31 -1 c -0.55 0.93 -0.66 1.68 -0.47 2.5 c 0.98 -1.36 1.87 -2.38 2.93 -3.44 Z" />
</svg>

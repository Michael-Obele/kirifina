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
	<path d="M8.4 13.6h4.6l7.4 7.2h-4.8Z" fill="var(--primary-text)" />
	<path
		d="M8.2 12.6C11 7.6 15.2 4.4 20.2 3.4c.3 5.2-3.3 9.2-8.4 9.9Z"
		fill="var(--accent-text)"
	/>
	<rect x="3.6" y="3" width="5" height="18" rx="2.5" fill="currentColor" />
</svg>

<script lang="ts">
	import { onMount } from 'svelte';
	import { Table2 } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';

	type ChartTableToggleProps = {
		/** id of the <details> element holding this chart's data table. */
		tableId: string;
		label?: string;
	};

	let { tableId, label = 'View as table' }: ChartTableToggleProps = $props();

	// Charts are pointer-only for per-mark values, so this shortcut opens the
	// data table next to the chart for keyboard and phone users. The table's
	// own summary stays as the primary toggle, and its 'toggle' event keeps
	// this button's expanded state in sync when the summary is used instead.
	let expanded = $state(false);

	onMount(() => {
		const details = document.getElementById(tableId);
		if (!(details instanceof HTMLDetailsElement)) return;
		expanded = details.open;
		const sync = () => {
			expanded = details.open;
		};
		details.addEventListener('toggle', sync);
		return () => details.removeEventListener('toggle', sync);
	});

	function toggleTable(): void {
		const details = document.getElementById(tableId);
		if (!(details instanceof HTMLDetailsElement)) return;
		details.open = !details.open;
		if (details.open) {
			details.scrollIntoView({ block: 'nearest' });
			const summary = details.querySelector('summary');
			if (summary instanceof HTMLElement) summary.focus();
		}
	}
</script>

<Button
	type="button"
	variant="outline"
	aria-expanded={expanded}
	aria-controls={tableId}
	onclick={toggleTable}
	class="min-h-11 px-4 text-base"
>
	<Table2 aria-hidden="true" /> {expanded ? 'Hide table' : label}
</Button>

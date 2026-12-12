<script lang="ts">
	import { onMount } from 'svelte';
	import { proofMarkers, type ProofMarker } from '#lib/data/repository.ts';

	let beforeCount = $state<number | null>(null);
	let count = $state<number | null>(null);
	let lastAt = $state<string | null>(null);
	let corruptCount = $state(0);
	let error = $state<string | null>(null);

	onMount(() => {
		let cancelled = false;
		void (async () => {
			try {
				beforeCount = await proofMarkers.count();
				const marker: ProofMarker = {
					id: crypto.randomUUID(),
					at: new Date().toISOString(),
					shell: navigator.userAgent
				};
				await proofMarkers.put(marker);
				const result = await proofMarkers.list();
				if (cancelled) return;
				count = result.records.length;
				corruptCount = result.corrupt.length;
				lastAt =
					result.records.reduce<string | null>(
						(latest, record) => (latest === null || record.at > latest ? record.at : latest),
						null
					) ?? marker.at;
				document.title = 'proof:' + count;
				console.log('[storage-proof] count=' + count);
			} catch (cause) {
				if (!cancelled) error = cause instanceof Error ? cause.message : String(cause);
			}
		})();
		return () => {
			cancelled = true;
		};
	});
</script>

<h1>storage proof</h1>
{#if error}
	<p role="alert">storage proof failed: {error}</p>
{:else if count === null}
	<p>working…</p>
{:else}
	<p>proof count: {count}</p>
	<p>previous count: {beforeCount}</p>
	<p>last: {lastAt}</p>
	{#if corruptCount > 0}
		<p>corrupt rows: {corruptCount}</p>
	{/if}
{/if}
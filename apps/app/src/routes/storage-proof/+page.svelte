<script lang="ts">
	import { onMount } from 'svelte';
	import { ArrowLeft } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { proofMarkers, type ProofMarker } from '#lib/data/repository.ts';

	// Developer diagnostic, reachable by address only (never in the nav).
	// It writes one marker record, reads it back and reports the result;
	// it never touches workouts, body records, journal entries or settings.
	let beforeCount = $state<number | null>(null);
	let count = $state<number | null>(null);
	let lastAt = $state<string | null>(null);
	let corruptCount = $state(0);
	let error = $state<string | null>(null);
	let running = $state(false);
	let runGeneration = 0;

	function formatTimestamp(value: string | null): string {
		if (value === null) return 'Not recorded';
		const parsed = new Date(value);
		if (Number.isNaN(parsed.getTime())) return value;
		return new Intl.DateTimeFormat(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(parsed);
	}

	async function runProof(): Promise<void> {
		const generation = ++runGeneration;
		const isCurrent = () => generation === runGeneration;
		running = true;
		error = null;
		try {
			beforeCount = await proofMarkers.count();
			const marker: ProofMarker = {
				id: crypto.randomUUID(),
				at: new Date().toISOString(),
				shell: navigator.userAgent
			};
			await proofMarkers.put(marker);
			const result = await proofMarkers.list();
			if (!isCurrent()) return;
			count = result.records.length;
			corruptCount = result.corrupt.length;
			lastAt =
				result.records.reduce<string | null>(
					(latest, record) => (latest === null || record.at > latest ? record.at : latest),
					null
				) ?? marker.at;
		} catch (cause) {
			if (isCurrent()) error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			if (isCurrent()) running = false;
		}
	}

	onMount(() => {
		void runProof();
	});
</script>

<div class="w-full">
	<Button href="/more" variant="ghost" class="min-h-11 px-3 text-base">
		<ArrowLeft aria-hidden="true" /> Back to More
	</Button>

	<p class="mt-2 text-sm font-semibold uppercase tracking-widest text-primary-text">
		More · Developer diagnostic
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Storage proof
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		This diagnostic writes one small marker record to this device's local database, reads it
		back, and reports the count. It does not touch workouts, body records, journal entries or
		settings.
	</p>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Read and write check</Card.Title>
		</Card.Header>
		<Card.Content>
			{#if error}
				<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
					The read and write check failed: {error}
				</p>
			{:else if count === null}
				<p aria-busy="true" class="text-base text-muted-foreground">Working…</p>
			{:else}
				<dl class="grid gap-4 text-base sm:grid-cols-2">
					<div>
						<dt class="font-semibold">Markers found</dt>
						<dd class="text-muted-foreground tabular-nums">{count}</dd>
					</div>
					<div>
						<dt class="font-semibold">Before this check</dt>
						<dd class="text-muted-foreground tabular-nums">{beforeCount ?? 'Unknown'}</dd>
					</div>
					<div>
						<dt class="font-semibold">Last marker written</dt>
						<dd class="text-muted-foreground">{formatTimestamp(lastAt)}</dd>
					</div>
					<div>
						<dt class="font-semibold">Unreadable markers</dt>
						<dd class="text-muted-foreground tabular-nums">{corruptCount}</dd>
					</div>
				</dl>
			{/if}
		</Card.Content>
		<Card.Footer>
			<Button
				type="button"
				variant="outline"
				disabled={running}
				onclick={() => void runProof()}
				class="min-h-11 px-4 text-base"
			>
				{running ? 'Checking…' : 'Run the check again'}
			</Button>
		</Card.Footer>
	</Card.Root>
</div>

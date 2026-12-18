<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import * as Accordion from '$lib/components/ui/accordion/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import {
		FEATURED_SOURCES,
		INVENTORY_COUNTS,
		LICENCE_TEXTS,
		RUNTIME_ENTRIES,
		type FeaturedLicenceSource
	} from '$lib/licences/licence-data.generated.ts';

	const artworkSources = FEATURED_SOURCES.filter((source) => source.kind === 'artwork');
	const fontSources = FEATURED_SOURCES.filter((source) => source.kind === 'font');
	const iconSources = FEATURED_SOURCES.filter((source) => source.kind === 'icon');
	const assetSources = FEATURED_SOURCES.filter((source) => source.kind === 'asset');

	let query = $state('');
	const filteredRuntimeEntries = $derived.by(() => {
		const needle = query.trim().toLowerCase();
		if (needle.length === 0) return RUNTIME_ENTRIES;
		return RUNTIME_ENTRIES.filter(
			(entry) =>
				entry.name.toLowerCase().includes(needle) ||
				entry.version.toLowerCase().includes(needle) ||
				entry.licence.toLowerCase().includes(needle)
		);
	});
</script>

{#snippet licenceText(text: string, label: string)}
	<pre
		aria-label={label}
		class="whitespace-pre-wrap rounded-lg border border-border bg-muted p-4 text-sm leading-relaxed text-foreground">{text}</pre>
{/snippet}

{#snippet featuredSource(source: FeaturedLicenceSource)}
	<div class="space-y-3 py-3">
		<p class="text-base leading-relaxed">
			<span class="font-semibold">{source.attribution}</span>
		</p>
		<p class="text-base leading-relaxed text-muted-foreground">{source.detail}</p>
		{#if source.changeNote}
			<p class="text-base leading-relaxed text-muted-foreground">
				Change made by Kirifina: {source.changeNote}.
			</p>
		{/if}
		<p class="text-base leading-relaxed">
			Licence: <span class="font-semibold">{source.licence}</span>
			<a
				href={source.licenceUrl}
				target="_blank"
				rel="noreferrer"
				class="ml-2 font-semibold text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
			>
				Licence text online
			</a>
		</p>
		{@render licenceText(source.text, 'Full licence text for ' + source.name)}
	</div>
{/snippet}

<div class="w-full">
	<Button href="/more/about" variant="outline" class="min-h-11 px-4 text-base">
		<ArrowLeft aria-hidden="true" /> Back to About
	</Button>

	<p class="mt-6 text-sm font-semibold uppercase tracking-widest text-primary-text">About</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Licences and attribution
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Kirifina code is all rights reserved (see About). Everything below is a third-party work
		shipped in this app under its own licence, with the full licence text bundled in the app —
		reading this screen needs no network; the online links are for convenience only.
		{RUNTIME_ENTRIES.length} runtime packages shipped in this app and {INVENTORY_COUNTS.artFiles} artwork
		frames are covered by the generated inventory in the source repository
		(docs/licences/inventory.json).
	</p>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">
				wger exercise media (optional, downloaded)
			</Card.Title>
			<Card.Description class="text-base">
				Exercise names and pictures from wger, fetched only when you turn wger media on in
				More.
			</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-3">
			<p class="text-base leading-relaxed">
				<span class="font-semibold">wger media by the wger contributors (https://wger.de).</span>
				Every wger exercise and image carries its own licence and author in the API, and
				Kirifina shows the author with a licence link on each picture. Most entries are
				Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0).
			</p>
			<p class="text-base leading-relaxed text-muted-foreground">
				Nothing from wger is shipped in this app. Pictures are downloaded on demand to this
				device only, cached in the local media store (never in your records, backups or
				exports), and removed by Delete everything. The full CC BY-SA 4.0 text is bundled
				above under Workout Guide artwork.
			</p>
			<p class="text-base leading-relaxed">
				Licence: <span class="font-semibold">CC BY-SA 4.0</span>
				<a
					href="https://creativecommons.org/licenses/by-sa/4.0/"
					target="_blank"
					rel="noreferrer"
					class="ml-2 font-semibold text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					Licence text online
				</a>
				<a
					href="https://wger.de"
					target="_blank"
					rel="noreferrer"
					class="ml-2 font-semibold text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					wger.de
				</a>
			</p>
		</Card.Content>
	</Card.Root>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Exercise artwork</Card.Title>
			<Card.Description class="text-base">
				{INVENTORY_COUNTS.artExercises} exercise art sets, {INVENTORY_COUNTS.artFiles} frames,
				upstream PNG frames, shown in the active theme's foreground colour.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<Accordion.Root type="multiple" class="w-full">
				{#each artworkSources as source (source.id)}
					<Accordion.Item value={source.id}>
						<Accordion.Trigger class="text-base">{source.name}</Accordion.Trigger>
						<Accordion.Content>
							{@render featuredSource(source)}
						</Accordion.Content>
					</Accordion.Item>
				{/each}
			</Accordion.Root>
		</Card.Content>
	</Card.Root>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Fonts</Card.Title>
		</Card.Header>
		<Card.Content>
			<Accordion.Root type="multiple" class="w-full">
				{#each fontSources as source (source.id)}
					<Accordion.Item value={source.id}>
						<Accordion.Trigger class="text-base">{source.name} — {source.licence}</Accordion.Trigger>
						<Accordion.Content>
							{@render featuredSource(source)}
						</Accordion.Content>
					</Accordion.Item>
				{/each}
			</Accordion.Root>
		</Card.Content>
	</Card.Root>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Icons and other assets</Card.Title>
		</Card.Header>
		<Card.Content>
			<Accordion.Root type="multiple" class="w-full">
				{#each [...iconSources, ...assetSources] as source (source.id)}
					<Accordion.Item value={source.id}>
						<Accordion.Trigger class="text-base">{source.name} — {source.licence}</Accordion.Trigger>
						<Accordion.Content>
							{@render featuredSource(source)}
						</Accordion.Content>
					</Accordion.Item>
				{/each}
			</Accordion.Root>
		</Card.Content>
	</Card.Root>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Runtime dependencies</Card.Title>
			<Card.Description class="text-base">
				{RUNTIME_ENTRIES.length} packages shipped in this app, each with its licence name and
				full licence text. Search by package name, version or licence.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<div class="space-y-2">
				<Label for="licence-runtime-search" class="text-base">Search runtime packages</Label>
				<Input
					id="licence-runtime-search"
					type="search"
					placeholder="e.g. layerchart, MIT, 2.16.0"
					bind:value={query}
					class="min-h-11 text-base"
				/>
			</div>

			{#if filteredRuntimeEntries.length === 0}
				<p role="status" class="mt-4 text-base leading-relaxed text-muted-foreground">
					No runtime packages match “{query.trim()}”. Clear the search to see all
					{RUNTIME_ENTRIES.length} packages.
				</p>
			{:else}
				<p role="status" class="mt-3 text-base text-muted-foreground">
					Showing {filteredRuntimeEntries.length} of {RUNTIME_ENTRIES.length} runtime packages.
				</p>
				<Accordion.Root type="multiple" class="mt-2 w-full">
					{#each filteredRuntimeEntries as entry (entry.name + '@' + entry.version)}
						<Accordion.Item value={entry.name + '@' + entry.version}>
							<Accordion.Trigger class="text-base">
								<span class="flex flex-wrap items-center gap-2">
									<span>{entry.name} {entry.version}</span>
									<Badge variant="secondary">{entry.licence}</Badge>
								</span>
							</Accordion.Trigger>
							<Accordion.Content>
								{@render licenceText(
									LICENCE_TEXTS[entry.textIndex],
									'Full licence text for ' + entry.name + ' ' + entry.licence
								)}
							</Accordion.Content>
						</Accordion.Item>
					{/each}
				</Accordion.Root>
			{/if}
			<p class="mt-4 text-base leading-relaxed text-muted-foreground">
				Development-only packages ({INVENTORY_COUNTS.dev} in the lockfile) are inventoried in
				the source repository but do not ship in this app, so they are not listed here.
			</p>
		</Card.Content>
	</Card.Root>
</div>

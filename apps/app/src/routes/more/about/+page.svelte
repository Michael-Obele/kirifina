<script lang="ts">
	import { ArrowLeft, Scale } from '@lucide/svelte';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import BrandMark from '$lib/components/brand-mark.svelte';
	import {
		APP_VERSION,
		INVENTORY_COUNTS,
		RUNTIME_ENTRIES
	} from '$lib/licences/licence-data.generated.ts';
</script>

<div class="w-full">
	<Button href="/more" variant="outline" class="min-h-11 px-4 text-base">
		<ArrowLeft aria-hidden="true" /> Back to More
	</Button>

	<p class="mt-6 text-sm font-semibold uppercase tracking-widest text-primary-text">About</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		About Kirifina
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Kirifina is an offline-first workout log and planner. Your workouts, body records and journal
		live on this device first; nothing needs a network connection or an account.
	</p>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<div class="flex items-center gap-3">
				<BrandMark decorative class="size-9 shrink-0" />
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Kirifina {APP_VERSION}</Card.Title>
			</div>
			<Card.Description class="text-base">
				Copyright (c) 2026 Michael-Obele. All rights reserved. Kirifina is publicly readable
				source, not open source: no licence to use, copy or redistribute the Kirifina code is
				granted by its public availability.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<p class="text-base leading-relaxed text-muted-foreground">
				Exercise artwork, fonts and icons are not Kirifina code. They are third-party works
				used under their own licences — the artwork under CC BY-SA 4.0 — with every attribution
				and licence text listed on the next screen.
			</p>
		</Card.Content>
	</Card.Root>

	<Card.Root class="mt-6 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">Licences and attribution</Card.Title>
			<Card.Description class="text-base">
				Workout Guide artwork by Bryl Lim and Everkinetic pose artwork by Greg Priday (both
				CC BY-SA 4.0), Barlow fonts (SIL OFL 1.1), Lucide icons (ISC), body-map data, and every
				runtime dependency shipped in this app, each with its full licence text bundled below —
				no network needed.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<dl class="grid grid-cols-1 gap-3 text-base sm:grid-cols-3">
				<div>
					<dt class="font-semibold">Runtime packages in this app</dt>
					<dd class="text-muted-foreground">{RUNTIME_ENTRIES.length}</dd>
				</div>
				<div>
					<dt class="font-semibold">Exercise artwork</dt>
					<dd class="text-muted-foreground">
						{INVENTORY_COUNTS.artExercises} exercises, {INVENTORY_COUNTS.artFiles} frames
					</dd>
				</div>
				<div>
					<dt class="font-semibold">Lockfile packages inventoried</dt>
					<dd class="text-muted-foreground">
						{INVENTORY_COUNTS.lockfilePackages} ({INVENTORY_COUNTS.runtime} runtime in the
						full inventory, {INVENTORY_COUNTS.dev} development-only, {INVENTORY_COUNTS.asset}
						asset packages)
					</dd>
				</div>
			</dl>
		</Card.Content>
		<Card.Footer>
			<Button href="/more/about/licences" class="min-h-11 w-full px-4 text-base sm:w-auto">
				<Scale aria-hidden="true" /> Licences and attribution
			</Button>
		</Card.Footer>
	</Card.Root>
</div>

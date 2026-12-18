<script lang="ts">
	import { onMount } from 'svelte';
	import { Image, RefreshCw } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { getWgerProviderStore } from '$lib/ai/secure-key-store.ts';
	import type { WgerCachedImageRecord } from './cache.ts';
	import { getWgerMediaCache } from './cache-store.ts';
	import { WgerClient } from './client.ts';
	import { loadWgerMediaForExercise, type WgerMediaResult } from './media.ts';

	/**
	 * "wger media" section for an exercise surface. Renders nothing until
	 * the user has enabled wger in More, loads only when opened, and never
	 * blocks logging: it reads and writes the local media cache, shows
	 * cached pictures offline, and states honestly when nothing matches
	 * or nothing is cached. Pictures keep their author and licence line.
	 */
	interface Props {
		exerciseName: string;
		/** Start expanded (the library mounts this only for the selected
		 * exercise; the logging surfaces stay collapsed and quiet). */
		openByDefault?: boolean;
	}

	let { exerciseName, openByDefault = false }: Props = $props();

	const uid = $props.id();
	const headingId = uid + '-heading';
	const panelId = uid + '-panel';

	let configured = $state<boolean | null>(null);
	let instanceUrl = $state('');
	let apiKey = $state('');
	let online = $state(true);
	let open = $state(false);
	let loading = $state(false);
	let result = $state.raw<WgerMediaResult | null>(null);
	let loadError = $state<string | null>(null);
	let expandedKey = $state<string | null>(null);
	let objectUrls = $state.raw<Record<string, string>>({});
	let generation = 0;

	let objectUrlList: string[] = [];

	function disposeUrls(): void {
		for (const url of objectUrlList) URL.revokeObjectURL(url);
		objectUrlList = [];
		objectUrls = {};
	}

	function createUrls(images: readonly WgerCachedImageRecord[]): void {
		const map: Record<string, string> = {};
		for (const image of images) {
			const url = URL.createObjectURL(image.blob);
			objectUrlList.push(url);
			map[image.imageUrl] = url;
		}
		objectUrls = map;
	}

	onMount(() => {
		void getWgerProviderStore()
			.get()
			.then((config) => {
				configured = config.enabled;
				instanceUrl = config.instanceUrl;
				apiKey = config.apiKey;
				if (configured && openByDefault) {
					open = true;
					void loadFor(exerciseName, online);
				}
			})
			.catch(() => {
				configured = false;
			});
		return disposeUrls;
	});

	async function loadFor(name: string, isOnline: boolean): Promise<void> {
		const current = ++generation;
		loading = true;
		loadError = null;
		expandedKey = null;
		disposeUrls();
		try {
			const client = isOnline ? new WgerClient({ instanceUrl, apiKey }) : null;
			const next = await loadWgerMediaForExercise(name, {
				cache: getWgerMediaCache(),
				instanceUrl,
				online: isOnline,
				client,
				now: () => new Date()
			});
			if (current !== generation) return;
			createUrls(next.images);
			result = next;
		} catch (cause) {
			if (current !== generation) return;
			result = null;
			loadError =
				'wger media could not be read on this device. ' +
				(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (current === generation) loading = false;
		}
	}

	/** Opening, retrying and (via a keyed remount in the parent) a new
	 * exercise are the only triggers: no effect synchronises state, and an
	 * offline section simply says so with a Try again button. */
	function toggle(): void {
		open = !open;
		if (open) void loadFor(exerciseName, online);
	}

	const imageGroups = $derived.by(() => {
		const groups: { name: string; images: WgerCachedImageRecord[] }[] = [];
		for (const image of result?.images ?? []) {
			let group = groups.find((entry) => entry.name === image.exerciseName);
			if (group === undefined) {
				group = { name: image.exerciseName, images: [] };
				groups.push(group);
			}
			group.images.push(image);
		}
		return groups;
	});
</script>

<svelte:window bind:online />

{#if configured === true}
	<section class="mt-4 border-t border-border pt-4" aria-labelledby={headingId}>
		<h3 id={headingId} class="font-heading text-lg font-semibold uppercase tracking-wide">
			wger media
		</h3>
		<Button
			type="button"
			variant="outline"
			aria-expanded={open}
			aria-controls={panelId}
			onclick={toggle}
			class="mt-2 min-h-11 px-4 text-base"
		>
			<Image aria-hidden="true" />
			{open ? 'Hide wger media' : 'Show wger media'}
		</Button>

		<div id={panelId} class="mt-3">
			{#if open}
				{#if loading}
					<p aria-busy="true" class="text-base text-muted-foreground">
						Looking up wger media for {exerciseName}…
					</p>
				{:else if loadError}
					<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{loadError}
					</p>
				{:else if result}
					{#if imageGroups.length > 0}
						<div class="flex flex-col gap-5">
							{#each imageGroups as group, groupIndex (group.name)}
								<div>
									<h4 class="text-base font-semibold">{group.name}</h4>
									<ul class="mt-2 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-4">
										{#each group.images as image, index (image.key)}
											{@const expanded = expandedKey === image.key}
											<li class="min-w-0 rounded-lg border border-border bg-background p-2">
												<button
													type="button"
													aria-expanded={expanded}
													aria-controls={uid + '-image-' + groupIndex + '-' + index}
													aria-label={(expanded ? 'Shrink' : 'Enlarge') +
														' wger image for ' +
														image.exerciseName +
														' by ' +
														image.author}
													onclick={() => (expandedKey = expanded ? null : image.key)}
													class="flex min-h-11 min-w-11 w-full items-center justify-center rounded-md bg-muted p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
												>
													{#if objectUrls[image.imageUrl]}
														<img
															src={objectUrls[image.imageUrl]}
															alt=""
															width="160"
															height="160"
															loading="lazy"
															class="aspect-square h-auto max-h-40 w-full rounded object-contain"
														/>
													{:else}
														<span class="py-6 text-sm text-muted-foreground">No preview</span>
													{/if}
												</button>
												<p class="mt-1 text-xs leading-snug text-muted-foreground">
													{image.author}
													·
													{#if image.licenceUrl}
														<a
															href={image.licenceUrl}
															target="_blank"
															rel="noreferrer"
															class="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
														>
															{image.licenceShortName}
														</a>
													{:else}
														{image.licenceShortName}
													{/if}
													· via wger
												</p>
												{#if expanded}
													<div id={uid + '-image-' + groupIndex + '-' + index}>
														{#if objectUrls[image.imageUrl]}
															<img
																src={objectUrls[image.imageUrl]}
																alt={'wger demonstration image for ' +
																	image.exerciseName +
																	' by ' +
																	image.author}
																class="mt-2 max-h-96 w-full rounded object-contain"
															/>
														{/if}
													</div>
												{/if}
											</li>
										{/each}
									</ul>
								</div>
							{/each}
						</div>
					{/if}

					<p
						role={result.state === 'error' ? 'alert' : 'status'}
						class={result.state === 'error'
							? 'mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive'
							: 'mt-3 text-base leading-relaxed text-muted-foreground'}
					>
						{result.message}
						{#if result.state === 'matches' && result.images.length === 0}
							Those wger entries have no pictures yet.
						{/if}
					</p>

					{#if result.state === 'offline-none' || result.state === 'error'}
						<Button
							type="button"
							variant="outline"
							onclick={() => void loadFor(exerciseName, online)}
							class="mt-2 min-h-11 px-4 text-base"
						>
							<RefreshCw aria-hidden="true" /> Try again
						</Button>
					{/if}
				{/if}
			{/if}
		</div>
	</section>
{/if}

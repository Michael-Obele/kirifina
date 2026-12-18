<script lang="ts">
	import { onMount } from 'svelte';
	import { Image, RefreshCw, Video } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { getWgerProviderStore } from '$lib/ai/secure-key-store.ts';
	import type { WgerVideoRef } from './api.ts';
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

	interface ExerciseMediaGroup {
		id: number;
		name: string;
		/** Pictures wger lists for the exercise (downloaded or not). */
		pictures: number;
		videos: WgerVideoRef[];
		/** Pictures downloaded (or saved) on this device, ready to show. */
		images: WgerCachedImageRecord[];
	}

	const exerciseGroups = $derived.by<ExerciseMediaGroup[]>(() => {
		const downloaded = result?.images ?? [];
		return (result?.exercises ?? []).map((exercise) => ({
			id: exercise.id,
			name: exercise.name,
			pictures: exercise.images.length,
			videos: exercise.videos,
			images: downloaded.filter((image) => image.exerciseId === exercise.id)
		}));
	});

	function pictureLabel(count: number): string {
		return count === 1 ? '1 picture' : count + ' pictures';
	}

	function videoLabel(count: number): string {
		return count === 1 ? '1 video' : count + ' videos';
	}

	/** What to say when there is no picture to show, honestly: nothing on
	 * wger, nothing saved offline, or a download that did not work. */
	function emptyPictureText(group: ExerciseMediaGroup): string {
		if (group.pictures === 0) return 'No pictures on wger yet';
		if (result?.state === 'offline-cached' || result?.state === 'offline-none') {
			return 'No pictures saved on this device';
		}
		return 'wger lists ' + pictureLabel(group.pictures) + ', but none could be downloaded on this device';
	}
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
					{#if exerciseGroups.length > 0}
						<div class="flex flex-col gap-5">
							{#each exerciseGroups as group, groupIndex (group.id)}
								<div>
									<h4 class="text-base font-semibold">{group.name}</h4>
									<p class="mt-1 text-sm text-muted-foreground">
										{pictureLabel(group.pictures)}
										·
										{videoLabel(group.videos.length)}
										from wger
									</p>
									{#if group.videos.length > 0}
										<ul class="mt-2 flex list-none flex-col gap-1 p-0">
											{#each group.videos as video, videoIndex (video.id)}
												<li>
													<a
														href={video.videoUrl}
														target="_blank"
														rel="noreferrer"
														class="inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
													>
														<Video aria-hidden="true" />
														{group.videos.length === 1
															? 'Video on wger'
															: 'Video ' + (videoIndex + 1) + ' on wger'}
														<span class="sr-only">(opens in a new tab)</span>
													</a>
												</li>
											{/each}
										</ul>
									{/if}
									{#if group.images.length > 0}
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
									{:else}
										<p class="mt-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
											{emptyPictureText(group)}
										</p>
									{/if}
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

<script lang="ts">
	import { onMount } from 'svelte';
	import { ChevronLeft, ChevronRight, Pause, Play } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';

	/**
	 * Exercise artwork (three frames per exercise in /art/<artId>/).
	 * plan/ux.md: frames cycle slowly (about 2.4s per loop) as a
	 * teaching aid; under prefers-reduced-motion the first frame sits
	 * still and the step buttons advance frames manually. The
	 * interval is the one place allowed to assign frameIndex inside
	 * an $effect: it only runs while cycling, motion is allowed and
	 * the user has not paused, and it clears itself on cleanup.
	 * Dense list thumbnails use the static form (no cycling, no
	 * controls); the live session uses cycling with controls.
	 */
	type ExerciseArtProps = {
		artId: string;
		/** Exercise name, used in the frame control labels. */
		name: string;
		/** Auto-cycle the three frames while motion is allowed. */
		cycling?: boolean;
		/** Show previous / play-pause / next controls (44px each). */
		controls?: boolean;
		/** Tapping the artwork itself pauses/plays (in addition to the
		 * play-pause button). Only rendered while motion is allowed, so
		 * reduced-motion users keep the still first frame plus step
		 * buttons and never meet a dead button. */
		tapToToggle?: boolean;
		boxClass?: string;
		imgClass?: string;
	};

	let {
		artId,
		name,
		cycling = false,
		controls = false,
		tapToToggle = false,
		boxClass = 'flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted ring-1 ring-border',
		imgClass = 'size-14 p-1'
	}: ExerciseArtProps = $props();

	const FRAME_COUNT = 3;
	// One full loop takes about 2.4s (plan/ux.md motion rules).
	const FRAME_MS = 800;

	let frameIndex = $state(0);
	let playing = $state(true);
	let reducedMotion = $state(false);

	const frameSrc = $derived('/art/' + artId + '/frame-' + (frameIndex + 1) + '.png');

	onMount(() => {
		const query = window.matchMedia('(prefers-reduced-motion: reduce)');
		reducedMotion = query.matches;
		const onChange = (event: MediaQueryListEvent) => {
			reducedMotion = event.matches;
		};
		query.addEventListener('change', onChange);
		return () => query.removeEventListener('change', onChange);
	});

	$effect(() => {
		if (!cycling || reducedMotion || !playing) return;
		const interval = window.setInterval(() => {
			frameIndex = (frameIndex + 1) % FRAME_COUNT;
		}, FRAME_MS);
		return () => window.clearInterval(interval);
	});

	function stepFrame(delta: number): void {
		playing = false;
		frameIndex = (frameIndex + delta + FRAME_COUNT) % FRAME_COUNT;
	}
</script>

<div class="shrink-0">
	{#if tapToToggle && !reducedMotion}
		<button
			type="button"
			class={boxClass +
				' cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'}
			onclick={() => (playing = !playing)}
			aria-label={playing ? 'Pause ' + name + ' animation' : 'Play ' + name + ' animation'}
		>
			<img src={frameSrc} alt="" loading="lazy" width="512" height="512" class={imgClass + ' invert dark:invert-0'} />
		</button>
	{:else}
		<div class={boxClass} aria-hidden={controls ? undefined : true}>
			<img src={frameSrc} alt="" loading="lazy" width="512" height="512" class={imgClass + ' invert dark:invert-0'} />
		</div>
	{/if}
	{#if controls}
		<div class="mt-2 flex items-center justify-center gap-2">
			<Button
				type="button"
				variant="outline"
				size="icon"
				onclick={() => stepFrame(-1)}
				aria-label={'Previous frame of ' + name}
				class="min-h-11 min-w-11 shrink-0"
			>
				<ChevronLeft aria-hidden="true" class="size-5" />
			</Button>
			{#if !reducedMotion}
				<Button
					type="button"
					variant="outline"
					size="icon"
					onclick={() => (playing = !playing)}
					aria-label={playing ? 'Pause ' + name + ' animation' : 'Play ' + name + ' animation'}
					class="min-h-11 min-w-11 shrink-0"
				>
					{#if playing}
						<Pause aria-hidden="true" class="size-5" />
					{:else}
						<Play aria-hidden="true" class="size-5" />
					{/if}
				</Button>
			{/if}
			<Button
				type="button"
				variant="outline"
				size="icon"
				onclick={() => stepFrame(1)}
				aria-label={'Next frame of ' + name}
				class="min-h-11 min-w-11 shrink-0"
			>
				<ChevronRight aria-hidden="true" class="size-5" />
			</Button>
			<span class="text-sm text-muted-foreground">Frame {frameIndex + 1} of {FRAME_COUNT}</span>
		</div>
	{/if}
</div>

<script lang="ts">
	import { tick } from 'svelte';
	import { Check, X } from '@lucide/svelte';
	import { BodyRegions, type BodyRegion } from '@kirifina/shared';
	import { Button } from '$lib/components/ui/button/index.js';
	import { regionLabel } from '$lib/catalogue/filter';
	import {
		BACK_BASE_POLYGONS,
		BACK_REGION_POLYGONS,
		FRONT_BASE_POLYGONS,
		FRONT_REGION_POLYGONS
	} from './body-map-data.js';

	type BodyMapProps = {
		selected: readonly BodyRegion[];
		onToggle: (region: BodyRegion) => void;
	};

	let { selected, onToggle }: BodyMapProps = $props();

	const selectedSet = $derived(new Set<BodyRegion>(selected));

	// Figure-local coordinates are x 0-100, y 0-220 (upstream data). The back
	// figure is the same drawing translated by this offset.
	const BACK_OFFSET_X = 112;
	const MIN_HIT_UNITS = 34;
	const HIT_PADDING = 2;

	function isSelected(region: BodyRegion): boolean {
		return selectedSet.has(region);
	}

	function shapeClass(region: BodyRegion): string {
		return isSelected(region) ? 'region-shape is-selected' : 'region-shape';
	}

	function fullBodyClass(): string {
		return isSelected('full-body') ? 'full-body-shape is-selected' : 'full-body-shape';
	}

	function regionAriaLabel(region: BodyRegion): string {
		const label = regionLabel(region);
		return isSelected(region) ? label + ', selected' : label + ', not selected';
	}

	// Native buttons activate with Enter on keydown and with Space on
	// keyup; holding a key down fires auto-repeat keydowns, which must
	// never toggle a region more than once.
	function handleKeydown(event: KeyboardEvent, region: BodyRegion): void {
		if (event.repeat) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			onToggle(region);
		} else if (event.key === ' ') {
			event.preventDefault();
		}
	}

	function handleKeyup(event: KeyboardEvent, region: BodyRegion): void {
		if (event.repeat) return;
		if (event.key === ' ') {
			event.preventDefault();
			onToggle(region);
		}
	}

	async function removeRegion(region: BodyRegion): Promise<void> {
		if (!isSelected(region)) return;
		onToggle(region);
		await tick();
		document.getElementById('region-toggle-' + region)?.focus();
	}

	type Box = { minX: number; minY: number; maxX: number; maxY: number };

	function polygonBox(points: string): Box {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		const nums = points.trim().split(/\s+/).map(Number);
		for (let i = 0; i + 1 < nums.length; i += 2) {
			minX = Math.min(minX, nums[i]);
			maxX = Math.max(maxX, nums[i]);
			minY = Math.min(minY, nums[i + 1]);
			maxY = Math.max(maxY, nums[i + 1]);
		}
		return { minX, minY, maxX, maxY };
	}

	function round1(value: number): number {
		return Math.round(value * 10) / 10;
	}

	// Transparent hit rect per polygon: at least MIN_HIT_UNITS square in
	// figure units (about 48px at a 320px viewport), expanded mostly away
	// from the figure centre so it spills into empty space, not neighbours.
	function hitRect(points: string): { x: number; y: number; width: number; height: number } {
		const box = polygonBox(points);
		const paddedW = box.maxX - box.minX + HIT_PADDING * 2;
		const paddedH = box.maxY - box.minY + HIT_PADDING * 2;
		const width = Math.max(paddedW, MIN_HIT_UNITS);
		const height = Math.max(paddedH, MIN_HIT_UNITS);
		const extraW = width - paddedW;
		const extraH = height - paddedH;
		const centreX = (box.minX + box.maxX) / 2;
		const leftExtra = centreX >= 50 ? extraW * 0.2 : extraW * 0.8;
		// Keep the rect inside the viewBox (figure-local x -4..104, y -4..228)
		// so outward spill at the figure edges stays clickable, not clipped.
		const x = Math.min(Math.max(box.minX - HIT_PADDING - leftExtra, -4), 104 - width);
		const y = Math.min(Math.max(box.minY - HIT_PADDING - extraH / 2, -4), 228 - height);
		return { x: round1(x), y: round1(y), width: round1(width), height: round1(height) };
	}

	type MarkerPoint = { x: number; y: number };

	const MARKER_SIDE: Partial<Record<BodyRegion, 'front' | 'back'>> = {
		chest: 'front',
		back: 'back',
		shoulders: 'front',
		biceps: 'front',
		triceps: 'back',
		forearms: 'front',
		core: 'front',
		glutes: 'back',
		quadriceps: 'front',
		hamstrings: 'back',
		calves: 'back'
	};

	function markerPoint(region: BodyRegion): MarkerPoint | null {
		if (region === 'full-body') return { x: 206, y: 14 };
		const side = MARKER_SIDE[region];
		if (!side) return null;
		const polygons = (side === 'front' ? FRONT_REGION_POLYGONS : BACK_REGION_POLYGONS)[region] ?? [];
		let best: Box | null = null;
		let bestArea = -1;
		for (const points of polygons) {
			const box = polygonBox(points);
			const area = (box.maxX - box.minX) * (box.maxY - box.minY);
			if (area > bestArea) {
				bestArea = area;
				best = box;
			}
		}
		if (!best) return null;
		return {
			x: round1((best.minX + best.maxX) / 2 + (side === 'back' ? BACK_OFFSET_X : 0)),
			y: round1((best.minY + best.maxY) / 2)
		};
	}
</script>

{#snippet checkMarker(region: BodyRegion)}
	{@const marker = markerPoint(region)}
	{#if marker && isSelected(region)}
		<g class="check-marker" aria-hidden="true">
			<circle cx={marker.x} cy={marker.y} r="7" class="check-circle" />
			<text x={marker.x} y={marker.y + 0.5} text-anchor="middle" dominant-baseline="central" class="check-text">✓</text>
		</g>
	{/if}
{/snippet}

{#snippet sideShapes(region: BodyRegion, polygons: readonly string[])}
	{#each polygons as points (points)}
		{@const hit = hitRect(points)}
		<rect x={hit.x} y={hit.y} width={hit.width} height={hit.height} class="region-hit" data-hit-region={region} />
	{/each}
	{#each polygons as points (points)}
		<polygon points={points} class={shapeClass(region)} />
	{/each}
{/snippet}

{#snippet regionGroup(region: BodyRegion)}
	<g
		class="body-region"
		role="button"
		tabindex="0"
		data-body-region={region}
		aria-pressed={isSelected(region)}
		aria-label={regionAriaLabel(region)}
		onclick={() => onToggle(region)}
		onkeydown={(event) => handleKeydown(event, region)}
		onkeyup={(event) => handleKeyup(event, region)}
	>
		{@render sideShapes(region, FRONT_REGION_POLYGONS[region] ?? [])}
		<g transform="translate(112 0)">
			{@render sideShapes(region, BACK_REGION_POLYGONS[region] ?? [])}
		</g>
	</g>
{/snippet}

<div class="w-full">
	<p id="body-map-hint" class="max-w-prose text-base leading-relaxed text-muted-foreground">
		Tap a muscle on the figure, or use the list below. Selected muscles show a filled shape, a
		bold outline and a tick, so selection never depends on colour alone.
	</p>

	<svg
		viewBox="-6 -6 224 248"
		class="relative left-1/2 mt-4 block w-[calc(100%_+_5rem)] max-w-xl -translate-x-1/2"
		role="group"
		aria-label="Body map, front and back views"
		aria-describedby="body-map-hint"
	>
		<title>Body map: front and back views</title>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			data-body-region="full-body"
			aria-pressed={isSelected('full-body')}
			aria-label={regionAriaLabel('full-body')}
			onclick={() => onToggle('full-body')}
			onkeydown={(event) => handleKeydown(event, 'full-body')}
			onkeyup={(event) => handleKeyup(event, 'full-body')}
		>
			<rect x="-5" y="-5" width="222" height="232" class="full-body-hit" data-hit-region="full-body" />
			<rect x="-5" y="-5" width="222" height="232" class={fullBodyClass()} />
			<text x="111" y="7" text-anchor="middle" class="svg-label svg-label-full">Full body</text>
		</g>

		<g class="non-interactive" aria-hidden="true">
			{#each FRONT_BASE_POLYGONS as points (points)}
				<polygon points={points} class="base-shape" />
			{/each}
			<g transform="translate(112 0)">
				{#each BACK_BASE_POLYGONS as points (points)}
					<polygon points={points} class="base-shape" />
				{/each}
			</g>
		</g>

		{@render regionGroup('back')}
		{@render regionGroup('core')}
		{@render regionGroup('chest')}
		{@render regionGroup('glutes')}
		{@render regionGroup('quadriceps')}
		{@render regionGroup('hamstrings')}
		{@render regionGroup('calves')}
		{@render regionGroup('triceps')}
		{@render regionGroup('biceps')}
		{@render regionGroup('shoulders')}
		{@render regionGroup('forearms')}

		{#each BodyRegions as region (region)}
			{@render checkMarker(region)}
		{/each}

		<text x="50" y="240" text-anchor="middle" class="svg-label" aria-hidden="true">Front</text>
		<text x="162" y="240" text-anchor="middle" class="svg-label" aria-hidden="true">Back</text>
	</svg>

	<p class="mt-2 text-base font-semibold">Muscle list</p>
	<p class="mt-1 max-w-prose text-base leading-relaxed text-muted-foreground">
		The same choices as the figure, as text. Use the cross button to remove a selected muscle.
	</p>

	<ul class="mt-4 grid list-none gap-2 p-0 sm:grid-cols-2" aria-label="Muscle regions, text list">
		{#each BodyRegions as region (region)}
			{@const active = isSelected(region)}
			<li class="flex items-stretch gap-2">
				<Button
					id={'region-toggle-' + region}
					type="button"
					variant={active ? 'default' : 'outline'}
					aria-pressed={active}
					onclick={() => onToggle(region)}
					class="min-h-11 min-w-11 flex-1 justify-start gap-2 px-3 text-base"
				>
					{#if active}
						<Check aria-hidden="true" class="size-5 shrink-0" />
					{/if}
					<span>{regionLabel(region)}</span>
					{#if active}
						<span class="text-sm font-semibold">(selected)</span>
					{/if}
				</Button>
				{#if active}
					<Button
						type="button"
						variant="ghost"
						aria-label={'Remove ' + regionLabel(region) + ' from selection'}
						onclick={() => void removeRegion(region)}
						class="min-h-11 min-w-11 shrink-0"
					>
						<X aria-hidden="true" class="size-5" />
					</Button>
				{/if}
			</li>
		{/each}
	</ul>
</div>

<style>
	.body-region {
		cursor: pointer;
	}
	.body-region:focus {
		outline: none;
	}
	.region-shape {
		fill: var(--muted);
		stroke: var(--muted-foreground);
		stroke-width: 1.4;
		stroke-linejoin: round;
		transition:
			fill var(--motion-fast) ease,
			stroke var(--motion-fast) ease,
			stroke-width var(--motion-fast) ease;
	}
	.region-shape.is-selected {
		fill: var(--primary);
		stroke: var(--foreground);
		stroke-width: 2.8;
	}
	.body-region:hover .region-shape:not(.is-selected) {
		fill: color-mix(in srgb, var(--primary) 16%, var(--muted));
	}
	.body-region:focus-visible .region-shape {
		stroke: var(--ring);
		stroke-width: 4;
	}
	.full-body-shape {
		fill: none;
		stroke: var(--muted-foreground);
		stroke-width: 1.6;
		stroke-dasharray: 5 4;
		pointer-events: stroke;
		transition:
			stroke var(--motion-fast) ease,
			stroke-width var(--motion-fast) ease;
	}
	.full-body-shape.is-selected {
		stroke: var(--primary);
		stroke-width: 3.2;
		stroke-dasharray: none;
	}
	.body-region:focus-visible .full-body-shape {
		stroke: var(--ring);
		stroke-width: 4.5;
	}
	.full-body-hit {
		fill: none;
		stroke: transparent;
		stroke-width: 10;
		pointer-events: stroke;
	}
	.region-hit {
		fill: transparent;
		stroke: none;
		pointer-events: all;
	}
	.base-shape {
		fill: var(--muted);
		stroke: var(--muted-foreground);
		stroke-width: 1.1;
		stroke-linejoin: round;
		opacity: 0.55;
	}
	.non-interactive {
		pointer-events: none;
	}
	.check-circle {
		fill: var(--primary);
		stroke: var(--foreground);
		stroke-width: 1.4;
	}
	.check-text {
		fill: var(--primary-foreground);
		font-size: 10px;
		font-weight: 700;
		pointer-events: none;
	}
	.check-marker {
		pointer-events: none;
	}
	.svg-label {
		fill: var(--muted-foreground);
		font-size: 9.5px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		pointer-events: none;
	}
	.svg-label-full {
		letter-spacing: 0.04em;
		text-transform: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.region-shape,
		.full-body-shape {
			transition: none;
		}
	}
</style>

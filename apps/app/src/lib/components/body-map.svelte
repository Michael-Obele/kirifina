<script lang="ts">
	import { tick } from 'svelte';
	import { Check, X } from '@lucide/svelte';
	import { BodyRegions, type BodyRegion } from '@kirifina/shared';
	import { Button } from '$lib/components/ui/button/index.js';
	import { regionLabel } from '$lib/catalogue/filter';
	import {
		BACK_BASE_POLYGONS,
		BACK_OFFSET_X,
		BACK_REGION_POLYGONS,
		BODY_REGION_RENDER_ORDER,
		BODY_REGION_TAB_ORDER,
		FRONT_BASE_POLYGONS,
		FRONT_REGION_POLYGONS,
		FULL_BODY_CHIP,
		FULL_BODY_OUTLINE,
		bodyMapRegionAtPoint
	} from './body-map-data.js';

	type BodyMapProps = {
		selected: readonly BodyRegion[];
		onToggle: (region: BodyRegion) => void;
	};

	let { selected, onToggle }: BodyMapProps = $props();

	const selectedSet = $derived(new Set<BodyRegion>(selected));

	// Figure-local coordinates are x 0-100, y 0-220 (upstream data). The back
	// figure is the same drawing translated by BACK_OFFSET_X.

	function isSelected(region: BodyRegion): boolean {
		return selectedSet.has(region);
	}

	function shapeClass(region: BodyRegion): string {
		return isSelected(region) ? 'region-shape is-selected' : 'region-shape';
	}

	function fullBodyClass(): string {
		return isSelected('full-body') ? 'full-body-shape is-selected' : 'full-body-shape';
	}

	function fullBodyChipClass(): string {
		return isSelected('full-body') ? 'full-body-chip is-selected' : 'full-body-chip';
	}

	function regionAriaLabel(region: BodyRegion): string {
		const label = regionLabel(region);
		return isSelected(region) ? label + ', selected' : label + ', not selected';
	}

	async function removeRegion(region: BodyRegion): Promise<void> {
		if (!isSelected(region)) return;
		onToggle(region);
		await tick();
		document.getElementById('region-toggle-' + region)?.focus();
	}

	// Pointer taps resolve in figure coordinates: the chip, then a polygon
	// (inside wins over the nearest-polygon fallback), then the visible
	// Full body ring. Empty figure margins resolve to nothing (see
	// bodyMapRegionAtPoint). A synthetic click with no pointer position
	// (detail 0, e.g. assistive tech) falls back to the region group it
	// was dispatched on.
	function regionAtEvent(event: MouseEvent): BodyRegion | null {
		const targetRegion = regionFromEventTarget(event);
		if (event.detail === 0) return targetRegion;
		const svg = event.currentTarget as SVGSVGElement | null;
		const matrix = svg?.getScreenCTM();
		if (svg === null || matrix === null || matrix === undefined) return targetRegion;
		const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		if (point.x < -20 || point.x > 244 || point.y < -20 || point.y > 268) return targetRegion;
		return bodyMapRegionAtPoint(point.x, point.y) ?? targetRegion;
	}

	function regionFromEventTarget(event: Event): BodyRegion | null {
		const raw = (event.target as Element | null)?.closest?.('[data-body-region]')?.getAttribute('data-body-region');
		return raw !== undefined && raw !== null && (BodyRegions as readonly string[]).includes(raw)
			? (raw as BodyRegion)
			: null;
	}

	// Roving tabindex: the figure is one Tab stop. Arrow keys move focus
	// through BODY_REGION_TAB_ORDER (front view top to bottom, then back
	// view), so keyboard order follows the drawing. Enter toggles on
	// keydown, Space on keyup, once per press.
	let activeRegion = $state<BodyRegion>('full-body');

	function focusRegion(region: BodyRegion): void {
		activeRegion = region;
		document.getElementById('body-region-' + region)?.focus();
	}

	function handleSvgKeydown(event: KeyboardEvent): void {
		if (event.repeat) return;
		const region = regionFromEventTarget(event);
		if (region === null) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			onToggle(region);
			return;
		}
		if (event.key === ' ') {
			event.preventDefault();
			return;
		}
		const index = BODY_REGION_TAB_ORDER.indexOf(region);
		const count = BODY_REGION_TAB_ORDER.length;
		let next: BodyRegion | null = null;
		if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
			next = BODY_REGION_TAB_ORDER[(index + 1) % count] ?? null;
		} else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
			next = BODY_REGION_TAB_ORDER[(index - 1 + count) % count] ?? null;
		} else if (event.key === 'Home') {
			next = BODY_REGION_TAB_ORDER[0] ?? null;
		} else if (event.key === 'End') {
			next = BODY_REGION_TAB_ORDER[count - 1] ?? null;
		}
		if (next !== null) {
			event.preventDefault();
			focusRegion(next);
		}
	}

	function handleSvgKeyup(event: KeyboardEvent): void {
		if (event.repeat) return;
		if (event.key !== ' ') return;
		const region = regionFromEventTarget(event);
		if (region !== null) {
			event.preventDefault();
			onToggle(region);
		}
	}

	function handleSvgClick(event: MouseEvent): void {
		const region = regionAtEvent(event);
		if (region !== null) onToggle(region);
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
		<polygon points={points} class={shapeClass(region)} />
	{/each}
{/snippet}

{#snippet regionGroup(region: BodyRegion)}
	<g
		class="body-region"
		role="button"
		id={'body-region-' + region}
		tabindex={activeRegion === region ? 0 : -1}
		data-body-region={region}
		aria-pressed={isSelected(region)}
		aria-label={regionAriaLabel(region)}
		onfocus={() => (activeRegion = region)}
	>
		{@render sideShapes(region, FRONT_REGION_POLYGONS[region] ?? [])}
		<g transform="translate(112 0)">
			{@render sideShapes(region, BACK_REGION_POLYGONS[region] ?? [])}
		</g>
	</g>
{/snippet}

<div class="w-full">
	<p id="body-map-hint" class="max-w-prose text-base leading-relaxed text-muted-foreground">
		Tap a muscle on the figure, or use the list below. On a keyboard, Tab reaches the figure once
		and the arrow keys move between muscles. Selected muscles show a filled shape, a bold
		outline and a tick, so selection never depends on colour alone.
	</p>

	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<svg
		viewBox="-6 -6 224 248"
		class="relative left-1/2 mt-4 block w-[calc(100%+4rem)] max-w-[min(36rem,calc(100vw-1rem))] -translate-x-1/2"
		role="group"
		aria-label="Body map, front and back views"
		aria-describedby="body-map-hint"
		onclick={handleSvgClick}
		onkeydown={handleSvgKeydown}
		onkeyup={handleSvgKeyup}
	>
		<title>Body map: front and back views</title>

		<g
			class="body-region"
			role="button"
			id="body-region-full-body"
			tabindex={activeRegion === 'full-body' ? 0 : -1}
			data-body-region="full-body"
			aria-pressed={isSelected('full-body')}
			aria-label={regionAriaLabel('full-body')}
			onfocus={() => (activeRegion = 'full-body')}
		>
			<rect
				x={FULL_BODY_OUTLINE.minX}
				y={FULL_BODY_OUTLINE.minY}
				width={FULL_BODY_OUTLINE.maxX - FULL_BODY_OUTLINE.minX}
				height={FULL_BODY_OUTLINE.maxY - FULL_BODY_OUTLINE.minY}
				class={fullBodyClass()}
			/>
			<rect
				x={FULL_BODY_CHIP.minX}
				y={FULL_BODY_CHIP.minY}
				width={FULL_BODY_CHIP.maxX - FULL_BODY_CHIP.minX}
				height={FULL_BODY_CHIP.maxY - FULL_BODY_CHIP.minY}
				rx="6"
				class={fullBodyChipClass()}
			/>
			<text x="111" y="8" text-anchor="middle" dominant-baseline="central" class="svg-label svg-label-full">Full body</text>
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

		{#each BODY_REGION_RENDER_ORDER as region (region)}
			{@render regionGroup(region)}
		{/each}

		{#each BodyRegions as region (region)}
			{@render checkMarker(region)}
		{/each}

		<text x="50" y="240" text-anchor="middle" class="svg-label" aria-hidden="true">Front</text>
		<text x="162" y="240" text-anchor="middle" class="svg-label" aria-hidden="true">Back</text>
	</svg>

	<h2 class="mt-2 text-base font-semibold">Muscle list</h2>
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
	.full-body-chip {
		fill: var(--background);
		stroke: var(--muted-foreground);
		stroke-width: 1.6;
		stroke-dasharray: 5 4;
		transition:
			stroke var(--motion-fast) ease,
			stroke-width var(--motion-fast) ease;
	}
	.full-body-chip.is-selected {
		stroke: var(--primary);
		stroke-width: 3.2;
		stroke-dasharray: none;
	}
	.body-region:focus-visible .full-body-chip {
		stroke: var(--ring);
		stroke-width: 4;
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
		.full-body-shape,
		.full-body-chip {
			transition: none;
		}
	}
</style>

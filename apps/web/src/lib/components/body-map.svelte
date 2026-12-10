<script lang="ts">
	import { tick } from 'svelte';
	import { Check, X } from '@lucide/svelte';
	import { BodyRegions, type BodyRegion } from '@kirifina/shared';
	import { Button } from '$lib/components/ui/button/index.js';
	import { regionLabel } from '$lib/catalogue/filter';

	type BodyMapProps = {
		selected: readonly BodyRegion[];
		onToggle: (region: BodyRegion) => void;
	};

	let { selected, onToggle }: BodyMapProps = $props();

	const selectedSet = $derived(new Set<BodyRegion>(selected));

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
</script>

{#snippet checkMarker(x: number, y: number, region: BodyRegion)}
	{#if isSelected(region)}
		<g class="check-marker" aria-hidden="true">
			<circle cx={x} cy={y} r="12" class="check-circle" />
			<text x={x} y={y + 1} text-anchor="middle" dominant-baseline="central" class="check-text">✓</text>
		</g>
	{/if}
{/snippet}

<div class="w-full">
	<p id="body-map-hint" class="max-w-prose text-base leading-relaxed text-muted-foreground">
		Tap a muscle on the figure, or use the list below. Selected muscles show a filled shape, a
		bold outline and a tick, so selection never depends on colour alone.
	</p>

	<svg
		viewBox="20 2 400 464"
		class="relative left-1/2 mt-4 block w-[calc(100%_+_3rem)] max-w-xl -translate-x-1/2"
		role="group"
		aria-label="Body map, front and back views"
		aria-describedby="body-map-hint"
	>
		<title>Body map: front and back views</title>

		<!-- Non-interactive body parts: head, neck, pelvis, front shins, feet, hands. -->
		<g class="non-interactive" aria-hidden="true">
			<circle cx="110" cy="42" r="21" class="base-shape" />
			<circle cx="330" cy="42" r="21" class="base-shape" />
			<rect x="100" y="60" width="20" height="18" class="base-shape" />
			<rect x="320" y="60" width="20" height="18" class="base-shape" />
			<rect x="76" y="198" width="68" height="24" rx="8" class="base-shape" />
			<rect x="78" y="306" width="24" height="78" rx="10" class="base-shape" />
			<rect x="118" y="306" width="24" height="78" rx="10" class="base-shape" />
			<ellipse cx="90" cy="392" rx="16" ry="7" class="base-shape" />
			<ellipse cx="130" cy="392" rx="16" ry="7" class="base-shape" />
			<rect x="298" y="386" width="20" height="14" rx="6" class="base-shape" />
			<rect x="342" y="386" width="20" height="14" rx="6" class="base-shape" />
			<ellipse cx="308" cy="406" rx="15" ry="6" class="base-shape" />
			<ellipse cx="352" cy="406" rx="15" ry="6" class="base-shape" />
			<circle cx="52" cy="192" r="9" class="base-shape" />
			<circle cx="168" cy="192" r="9" class="base-shape" />
			<circle cx="272" cy="192" r="9" class="base-shape" />
			<circle cx="374" cy="192" r="9" class="base-shape" />
		</g>

		<!-- Full body: a halo around both figures. The dashed shape is the
		     visual; a thick transparent stroke under it is the hit area, so
		     the target is far wider than the 3-unit visible line. -->
		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('full-body')}
			aria-label={regionAriaLabel('full-body')}
			onclick={() => onToggle('full-body')}
			onkeydown={(event) => handleKeydown(event, 'full-body')}
			onkeyup={(event) => handleKeyup(event, 'full-body')}
		>
			<rect x="30" y="8" width="380" height="424" rx="28" class="full-body-hit" data-hit-region="full-body" />
			<rect x="30" y="8" width="380" height="424" rx="28" class={fullBodyClass()} />
			<text x="220" y="32" text-anchor="middle" class="svg-label svg-label-full">Full body</text>
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('chest')}
			aria-label={regionAriaLabel('chest')}
			onclick={() => onToggle('chest')}
			onkeydown={(event) => handleKeydown(event, 'chest')}
			onkeyup={(event) => handleKeyup(event, 'chest')}
		>
			<rect x="62" y="70" width="96" height="68" class="region-hit" data-hit-region="chest" />
			<rect x="68" y="76" width="84" height="56" rx="10" class={shapeClass('chest')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('core')}
			aria-label={regionAriaLabel('core')}
			onclick={() => onToggle('core')}
			onkeydown={(event) => handleKeydown(event, 'core')}
			onkeyup={(event) => handleKeyup(event, 'core')}
		>
			<rect x="66" y="134" width="88" height="74" class="region-hit" data-hit-region="core" />
			<rect x="74" y="140" width="72" height="62" rx="10" class={shapeClass('core')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('back')}
			aria-label={regionAriaLabel('back')}
			onclick={() => onToggle('back')}
			onkeydown={(event) => handleKeydown(event, 'back')}
			onkeyup={(event) => handleKeyup(event, 'back')}
		>
			<rect x="282" y="70" width="96" height="84" class="region-hit" data-hit-region="back" />
			<rect x="288" y="76" width="84" height="72" rx="10" class={shapeClass('back')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('glutes')}
			aria-label={regionAriaLabel('glutes')}
			onclick={() => onToggle('glutes')}
			onkeydown={(event) => handleKeydown(event, 'glutes')}
			onkeyup={(event) => handleKeyup(event, 'glutes')}
		>
			<rect x="284" y="148" width="92" height="74" class="region-hit" data-hit-region="glutes" />
			<rect x="290" y="154" width="80" height="62" rx="10" class={shapeClass('glutes')} />
			<path d="M330 162 V208" class="detail-line" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('quadriceps')}
			aria-label={regionAriaLabel('quadriceps')}
			onclick={() => onToggle('quadriceps')}
			onkeydown={(event) => handleKeydown(event, 'quadriceps')}
			onkeyup={(event) => handleKeyup(event, 'quadriceps')}
		>
			<rect x="62" y="214" width="100" height="100" class="region-hit" data-hit-region="quadriceps" />
			<rect x="72" y="222" width="34" height="84" rx="14" class={shapeClass('quadriceps')} />
			<rect x="116" y="222" width="34" height="84" rx="14" class={shapeClass('quadriceps')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('hamstrings')}
			aria-label={regionAriaLabel('hamstrings')}
			onclick={() => onToggle('hamstrings')}
			onkeydown={(event) => handleKeydown(event, 'hamstrings')}
			onkeyup={(event) => handleKeyup(event, 'hamstrings')}
		>
			<rect x="282" y="208" width="100" height="102" class="region-hit" data-hit-region="hamstrings" />
			<rect x="292" y="216" width="34" height="84" rx="14" class={shapeClass('hamstrings')} />
			<rect x="336" y="216" width="34" height="84" rx="14" class={shapeClass('hamstrings')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('calves')}
			aria-label={regionAriaLabel('calves')}
			onclick={() => onToggle('calves')}
			onkeydown={(event) => handleKeydown(event, 'calves')}
			onkeyup={(event) => handleKeyup(event, 'calves')}
		>
			<rect x="284" y="298" width="100" height="96" class="region-hit" data-hit-region="calves" />
			<rect x="294" y="304" width="30" height="82" rx="12" class={shapeClass('calves')} />
			<rect x="338" y="304" width="30" height="82" rx="12" class={shapeClass('calves')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('biceps')}
			aria-label={regionAriaLabel('biceps')}
			onclick={() => onToggle('biceps')}
			onkeydown={(event) => handleKeydown(event, 'biceps')}
			onkeyup={(event) => handleKeyup(event, 'biceps')}
		>
			<rect x="22" y="80" width="66" height="72" class="region-hit" data-hit-region="biceps" transform="rotate(6 55 116)" />
			<rect x="132" y="80" width="66" height="72" class="region-hit" data-hit-region="biceps" transform="rotate(-6 165 116)" />
			<rect x="38" y="92" width="34" height="48" rx="15" class={shapeClass('biceps')} transform="rotate(6 55 116)" />
			<rect x="148" y="92" width="34" height="48" rx="15" class={shapeClass('biceps')} transform="rotate(-6 165 116)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('triceps')}
			aria-label={regionAriaLabel('triceps')}
			onclick={() => onToggle('triceps')}
			onkeydown={(event) => handleKeydown(event, 'triceps')}
			onkeyup={(event) => handleKeyup(event, 'triceps')}
		>
			<rect x="240" y="80" width="70" height="72" class="region-hit" data-hit-region="triceps" transform="rotate(6 275 116)" />
			<rect x="328" y="80" width="70" height="72" class="region-hit" data-hit-region="triceps" transform="rotate(-6 363 116)" />
			<rect x="258" y="92" width="36" height="48" rx="15" class={shapeClass('triceps')} transform="rotate(6 276 116)" />
			<rect x="345" y="92" width="36" height="48" rx="15" class={shapeClass('triceps')} transform="rotate(-6 363 116)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('forearms')}
			aria-label={regionAriaLabel('forearms')}
			onclick={() => onToggle('forearms')}
			onkeydown={(event) => handleKeydown(event, 'forearms')}
			onkeyup={(event) => handleKeyup(event, 'forearms')}
		>
			<rect x="20" y="136" width="68" height="68" class="region-hit" data-hit-region="forearms" transform="rotate(4 54 170)" />
			<rect x="132" y="136" width="68" height="68" class="region-hit" data-hit-region="forearms" transform="rotate(-4 166 170)" />
			<rect x="240" y="136" width="68" height="68" class="region-hit" data-hit-region="forearms" transform="rotate(4 274 170)" />
			<rect x="332" y="136" width="68" height="68" class="region-hit" data-hit-region="forearms" transform="rotate(-4 366 170)" />
			<rect x="40" y="144" width="28" height="48" rx="13" class={shapeClass('forearms')} transform="rotate(4 54 168)" />
			<rect x="152" y="144" width="28" height="48" rx="13" class={shapeClass('forearms')} transform="rotate(-4 166 168)" />
			<rect x="260" y="144" width="28" height="48" rx="13" class={shapeClass('forearms')} transform="rotate(4 274 168)" />
			<rect x="352" y="144" width="28" height="48" rx="13" class={shapeClass('forearms')} transform="rotate(-4 366 168)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('shoulders')}
			aria-label={regionAriaLabel('shoulders')}
			onclick={() => onToggle('shoulders')}
			onkeydown={(event) => handleKeydown(event, 'shoulders')}
			onkeyup={(event) => handleKeyup(event, 'shoulders')}
		>
			<ellipse cx="60" cy="68" rx="33" ry="32" class="region-hit" data-hit-region="shoulders" />
			<ellipse cx="160" cy="68" rx="33" ry="32" class="region-hit" data-hit-region="shoulders" />
			<ellipse cx="280" cy="68" rx="33" ry="32" class="region-hit" data-hit-region="shoulders" />
			<ellipse cx="360" cy="68" rx="33" ry="32" class="region-hit" data-hit-region="shoulders" />
			<ellipse cx="60" cy="68" rx="26" ry="20" class={shapeClass('shoulders')} />
			<ellipse cx="160" cy="68" rx="26" ry="20" class={shapeClass('shoulders')} />
			<ellipse cx="280" cy="68" rx="26" ry="20" class={shapeClass('shoulders')} />
			<ellipse cx="360" cy="68" rx="26" ry="20" class={shapeClass('shoulders')} />
		</g>

		{@render checkMarker(110, 104, 'chest')}
		{@render checkMarker(330, 112, 'back')}
		{@render checkMarker(160, 68, 'shoulders')}
		{@render checkMarker(55, 116, 'biceps')}
		{@render checkMarker(276, 116, 'triceps')}
		{@render checkMarker(54, 168, 'forearms')}
		{@render checkMarker(110, 171, 'core')}
		{@render checkMarker(330, 185, 'glutes')}
		{@render checkMarker(88, 264, 'quadriceps')}
		{@render checkMarker(308, 258, 'hamstrings')}
		{@render checkMarker(308, 345, 'calves')}
		{@render checkMarker(404, 30, 'full-body')}

		<text x="110" y="458" text-anchor="middle" class="svg-label" aria-hidden="true">Front</text>
		<text x="330" y="458" text-anchor="middle" class="svg-label" aria-hidden="true">Back</text>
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
		stroke-width: 2;
		transition:
			fill var(--motion-fast) ease,
			stroke var(--motion-fast) ease,
			stroke-width var(--motion-fast) ease;
	}
	.region-shape.is-selected {
		fill: var(--primary);
		stroke: var(--foreground);
		stroke-width: 3.5;
	}
	.body-region:focus-visible .region-shape {
		stroke: var(--ring);
		stroke-width: 5;
	}
	.full-body-shape {
		fill: none;
		stroke: var(--muted-foreground);
		stroke-width: 3;
		stroke-dasharray: 10 7;
		pointer-events: stroke;
		transition:
			stroke var(--motion-fast) ease,
			stroke-width var(--motion-fast) ease;
	}
	.full-body-shape.is-selected {
		stroke: var(--primary);
		stroke-width: 6;
		stroke-dasharray: none;
	}
	.body-region:focus-visible .full-body-shape {
		stroke: var(--ring);
		stroke-width: 7;
	}
	.full-body-hit {
		fill: none;
		stroke: transparent;
		stroke-width: 40;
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
		stroke-width: 2;
	}
	.non-interactive {
		pointer-events: none;
	}
	.detail-line {
		fill: none;
		stroke: var(--primary-foreground);
		stroke-width: 2;
		opacity: 0.55;
		pointer-events: none;
	}
	.check-circle {
		fill: var(--primary);
		stroke: var(--foreground);
		stroke-width: 2.5;
	}
	.check-text {
		fill: var(--primary-foreground);
		font-size: 16px;
		font-weight: 700;
		pointer-events: none;
	}
	.check-marker {
		pointer-events: none;
	}
	.svg-label {
		fill: var(--muted-foreground);
		font-size: 16px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		pointer-events: none;
	}
	.svg-label-full {
		letter-spacing: 0.04em;
		text-transform: none;
	}
</style>

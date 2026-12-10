<script lang="ts">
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

	function handleKeydown(event: KeyboardEvent, region: BodyRegion): void {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onToggle(region);
		}
	}

	function removeRegion(region: BodyRegion): void {
		if (isSelected(region)) onToggle(region);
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
		viewBox="0 0 440 470"
		class="mx-auto mt-4 w-full max-w-xl"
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

		<!-- Full body: a halo around both figures. Selecting it picks the
		     full-body region without covering the other regions. -->
		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('full-body')}
			aria-label={regionAriaLabel('full-body')}
			onclick={() => onToggle('full-body')}
			onkeydown={(event) => handleKeydown(event, 'full-body')}
		>
			<rect x="16" y="10" width="408" height="420" rx="28" class={fullBodyClass()} />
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
		>
			<rect x="70" y="78" width="80" height="54" rx="10" class={shapeClass('chest')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('core')}
			aria-label={regionAriaLabel('core')}
			onclick={() => onToggle('core')}
			onkeydown={(event) => handleKeydown(event, 'core')}
		>
			<rect x="76" y="136" width="68" height="60" rx="10" class={shapeClass('core')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('back')}
			aria-label={regionAriaLabel('back')}
			onclick={() => onToggle('back')}
			onkeydown={(event) => handleKeydown(event, 'back')}
		>
			<rect x="290" y="78" width="80" height="70" rx="10" class={shapeClass('back')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('glutes')}
			aria-label={regionAriaLabel('glutes')}
			onclick={() => onToggle('glutes')}
			onkeydown={(event) => handleKeydown(event, 'glutes')}
		>
			<rect x="292" y="152" width="76" height="60" rx="10" class={shapeClass('glutes')} />
			<path d="M330 160 V204" class="detail-line" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('quadriceps')}
			aria-label={regionAriaLabel('quadriceps')}
			onclick={() => onToggle('quadriceps')}
			onkeydown={(event) => handleKeydown(event, 'quadriceps')}
		>
			<rect x="70" y="218" width="36" height="88" class="region-hit" />
			<rect x="114" y="218" width="36" height="88" class="region-hit" />
			<rect x="74" y="222" width="28" height="82" rx="12" class={shapeClass('quadriceps')} />
			<rect x="118" y="222" width="28" height="82" rx="12" class={shapeClass('quadriceps')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('hamstrings')}
			aria-label={regionAriaLabel('hamstrings')}
			onclick={() => onToggle('hamstrings')}
			onkeydown={(event) => handleKeydown(event, 'hamstrings')}
		>
			<rect x="290" y="212" width="36" height="90" class="region-hit" />
			<rect x="334" y="212" width="36" height="90" class="region-hit" />
			<rect x="294" y="216" width="28" height="82" rx="12" class={shapeClass('hamstrings')} />
			<rect x="338" y="216" width="28" height="82" rx="12" class={shapeClass('hamstrings')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('calves')}
			aria-label={regionAriaLabel('calves')}
			onclick={() => onToggle('calves')}
			onkeydown={(event) => handleKeydown(event, 'calves')}
		>
			<rect x="292" y="300" width="32" height="86" class="region-hit" />
			<rect x="336" y="300" width="32" height="86" class="region-hit" />
			<rect x="296" y="304" width="24" height="80" rx="10" class={shapeClass('calves')} />
			<rect x="340" y="304" width="24" height="80" rx="10" class={shapeClass('calves')} />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('biceps')}
			aria-label={regionAriaLabel('biceps')}
			onclick={() => onToggle('biceps')}
			onkeydown={(event) => handleKeydown(event, 'biceps')}
		>
			<rect x="40" y="80" width="34" height="56" class="region-hit" transform="rotate(6 57 108)" />
			<rect x="146" y="80" width="34" height="56" class="region-hit" transform="rotate(-6 163 108)" />
			<rect x="46" y="86" width="22" height="46" rx="11" class={shapeClass('biceps')} transform="rotate(6 57 109)" />
			<rect x="152" y="86" width="22" height="46" rx="11" class={shapeClass('biceps')} transform="rotate(-6 163 109)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('triceps')}
			aria-label={regionAriaLabel('triceps')}
			onclick={() => onToggle('triceps')}
			onkeydown={(event) => handleKeydown(event, 'triceps')}
		>
			<rect x="260" y="80" width="34" height="56" class="region-hit" transform="rotate(6 277 108)" />
			<rect x="346" y="80" width="34" height="56" class="region-hit" transform="rotate(-6 363 108)" />
			<rect x="266" y="86" width="22" height="46" rx="11" class={shapeClass('triceps')} transform="rotate(6 277 109)" />
			<rect x="352" y="86" width="22" height="46" rx="11" class={shapeClass('triceps')} transform="rotate(-6 363 109)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('forearms')}
			aria-label={regionAriaLabel('forearms')}
			onclick={() => onToggle('forearms')}
			onkeydown={(event) => handleKeydown(event, 'forearms')}
		>
			<rect x="38" y="134" width="32" height="54" class="region-hit" transform="rotate(4 54 161)" />
			<rect x="150" y="134" width="32" height="54" class="region-hit" transform="rotate(-4 166 161)" />
			<rect x="258" y="134" width="32" height="54" class="region-hit" transform="rotate(4 274 161)" />
			<rect x="350" y="134" width="32" height="54" class="region-hit" transform="rotate(-4 366 161)" />
			<rect x="44" y="136" width="20" height="46" rx="10" class={shapeClass('forearms')} transform="rotate(4 54 159)" />
			<rect x="156" y="136" width="20" height="46" rx="10" class={shapeClass('forearms')} transform="rotate(-4 166 159)" />
			<rect x="264" y="136" width="20" height="46" rx="10" class={shapeClass('forearms')} transform="rotate(4 274 159)" />
			<rect x="356" y="136" width="20" height="46" rx="10" class={shapeClass('forearms')} transform="rotate(-4 366 159)" />
		</g>

		<g
			class="body-region"
			role="button"
			tabindex="0"
			aria-pressed={isSelected('shoulders')}
			aria-label={regionAriaLabel('shoulders')}
			onclick={() => onToggle('shoulders')}
			onkeydown={(event) => handleKeydown(event, 'shoulders')}
		>
			<ellipse cx="67" cy="84" rx="17" ry="13" class={shapeClass('shoulders')} />
			<ellipse cx="153" cy="84" rx="17" ry="13" class={shapeClass('shoulders')} />
			<ellipse cx="287" cy="84" rx="17" ry="13" class={shapeClass('shoulders')} />
			<ellipse cx="353" cy="84" rx="17" ry="13" class={shapeClass('shoulders')} />
		</g>

		{@render checkMarker(110, 105, 'chest')}
		{@render checkMarker(330, 113, 'back')}
		{@render checkMarker(153, 84, 'shoulders')}
		{@render checkMarker(57, 109, 'biceps')}
		{@render checkMarker(277, 109, 'triceps')}
		{@render checkMarker(54, 159, 'forearms')}
		{@render checkMarker(110, 166, 'core')}
		{@render checkMarker(330, 182, 'glutes')}
		{@render checkMarker(88, 263, 'quadriceps')}
		{@render checkMarker(308, 257, 'hamstrings')}
		{@render checkMarker(308, 344, 'calves')}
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
				<Button
					type="button"
					variant="ghost"
					aria-label={'Remove ' + regionLabel(region) + ' from selection'}
					disabled={!active}
					onclick={() => removeRegion(region)}
					class="min-h-11 min-w-11 shrink-0"
				>
					<X aria-hidden="true" class="size-5" />
				</Button>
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

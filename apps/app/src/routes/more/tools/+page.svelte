<script lang="ts">
	import {
		ArrowLeft,
		ChartColumn,
		Dumbbell,
		Flame,
		Gauge,
		HeartPulse,
		Layers,
		Percent,
		Repeat,
		Route,
		Ruler,
		Scale,
		Target,
		Weight
	} from '@lucide/svelte';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { CALCULATOR_CATALOG, type CalculatorId } from '$lib/calculators/index.ts';
	import type { Component } from 'svelte';

	const ICONS: Record<CalculatorId, Component> = {
		'one-rep-max': Dumbbell,
		'percentage-table': Percent,
		'plates-per-side': Layers,
		'session-volume': Repeat,
		bmi: Scale,
		'body-fat': Ruler,
		'maintenance-calories': Flame,
		'calorie-target': Target,
		'macro-split': ChartColumn,
		pace: Route,
		'heart-rate-zones': HeartPulse,
		'rpe-to-load': Gauge
	};
	const VolumeIcon = Weight;
</script>

<div class="w-full">
	<Button href="/more" variant="ghost" class="min-h-11 px-3 text-base">
		<ArrowLeft aria-hidden="true" /> Back to More
	</Button>
	<p class="mt-2 text-sm font-semibold uppercase tracking-widest text-primary-text">More · Tools</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Tools
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Twelve calculators for training loads, body measures, food and pacing. Each one shows its
		inputs with errors under the field, names its formula, and gives a result you can copy.
		Everything runs on this device; nothing is sent anywhere.
	</p>

	<div class="mt-6 grid gap-4 sm:grid-cols-2">
		{#each CALCULATOR_CATALOG as calculator (calculator.id)}
			{@const Icon = ICONS[calculator.id]}
			<Card.Root class="w-full">
				<Card.Header>
					<Card.Title class="flex items-center gap-3 font-heading text-2xl uppercase tracking-wide">
						<Icon aria-hidden="true" class="size-6 shrink-0 text-accent-text" />
						{calculator.title}
					</Card.Title>
					<Card.Description class="text-base">{calculator.blurb}</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button
						href={'/more/tools/' + calculator.id}
						variant="outline"
						class="min-h-11 w-full px-4 text-base"
						aria-label={'Open the ' + calculator.title + ' calculator'}
					>
						Open calculator
					</Button>
				</Card.Footer>
			</Card.Root>
		{/each}
	</div>

	<p class="mt-6 flex items-center gap-2 text-base text-muted-foreground">
		<span aria-hidden="true"><VolumeIcon class="size-5" /></span>
		Loads follow your units setting in More; values are always worked out in kilograms and
		centimetres and shown back in your units.
	</p>
</div>
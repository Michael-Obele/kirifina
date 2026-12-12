<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	type EmptyStateProps = {
		eyebrow: string;
		title: string;
		description: string;
		meta?: string;
		actionLabel: string;
		actionHref: string;
	};

	let { eyebrow, title, description, meta, actionLabel, actionHref }: EmptyStateProps = $props();
</script>

<Card.Root class="w-full">
	<Card.Header>
		<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">{eyebrow}</p>
		<h1 class="font-heading text-4xl font-semibold uppercase leading-none tracking-wide">
			{title}
		</h1>
		<Card.Description class="max-w-prose text-base leading-relaxed">
			{description}
		</Card.Description>
	</Card.Header>
	{#if meta}
		<Card.Content>
			<p class="max-w-prose text-base leading-relaxed text-muted-foreground">{meta}</p>
		</Card.Content>
	{/if}
	<Card.Footer>
		<Button href={actionHref} size="lg" class="min-h-11 w-full px-5 text-base sm:w-auto">
			{actionLabel}
		</Button>
	</Card.Footer>
</Card.Root>

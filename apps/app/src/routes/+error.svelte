<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';

	const notFound = $derived(page.status === 404);
	const message = $derived(
		page.error?.message && page.error.message.length > 0
			? page.error.message
			: notFound
				? 'This page does not exist.'
				: 'Something went wrong while opening this page.'
	);
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
		Error {page.status}
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		{notFound ? 'Page not found' : 'Something went wrong'}
	</h1>
	<Card.Root class="mt-6 w-full" role="alert">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">
				{notFound ? 'Nothing at this address' : 'This page could not be opened'}
			</Card.Title>
			<Card.Description class="text-base">
				{message}
				{#if notFound}
					Check the address, or go back to a screen that exists.
				{:else}
					Your saved records were not changed. Try again, or go back to a screen that works.
				{/if}
			</Card.Description>
		</Card.Header>
		<Card.Footer class="flex flex-col gap-3 sm:flex-row">
			<Button href="/" class="min-h-11 w-full px-4 text-base sm:w-auto">
				<ArrowLeft aria-hidden="true" /> Go to Today
			</Button>
			<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
				Go to Train
			</Button>
		</Card.Footer>
	</Card.Root>
</div>

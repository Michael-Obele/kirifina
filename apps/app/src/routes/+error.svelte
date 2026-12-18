<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { ArrowLeft, CloudOff } from '@lucide/svelte';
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

	// A static SPA loads each route's code on demand. Offline, a route
	// never opened on this device cannot be fetched, so say that in plain
	// words instead of leaving a bare 500 on screen.
	let offline = $state(false);
	onMount(() => {
		const update = () => (offline = !navigator.onLine);
		update();
		window.addEventListener('online', update);
		window.addEventListener('offline', update);
		return () => {
			window.removeEventListener('online', update);
			window.removeEventListener('offline', update);
		};
	});
	const routeUnavailable = $derived(
		!notFound &&
			(offline || /dynamically imported module|module script failed/i.test(page.error?.message ?? ''))
	);
	const retryHref = $derived(page.url.pathname + page.url.search);
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
		{routeUnavailable ? 'Offline' : 'Error ' + page.status}
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		{routeUnavailable
			? 'This page is not available offline yet'
			: notFound
				? 'Page not found'
				: 'Something went wrong'}
	</h1>
	<Card.Root class="mt-6 w-full" role="alert">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">
				{routeUnavailable
					? 'Nothing was lost'
					: notFound
						? 'Nothing at this address'
						: 'This page could not be opened'}
			</Card.Title>
			<Card.Description class="text-base">
				{#if routeUnavailable}
					<CloudOff aria-hidden="true" class="mb-2 size-5" />
					You are offline, and this screen has not been opened on this device before, so its
					code could not be loaded. Your saved records are untouched: Today, Train and
					everything already opened still work offline. Reconnect and try again, or go back
					to Today.
				{:else}
					{message}
					{#if notFound}
						Check the address, or go back to a screen that exists.
					{:else}
						Your saved records were not changed. Try again, or go back to a screen that
						works.
					{/if}
				{/if}
			</Card.Description>
		</Card.Header>
		<Card.Footer class="flex flex-col gap-3 sm:flex-row">
			<Button href="/" class="min-h-11 w-full px-4 text-base sm:w-auto">
				<ArrowLeft aria-hidden="true" /> Go to Today
			</Button>
			{#if routeUnavailable}
				<Button href={retryHref} variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Try this page again
				</Button>
			{:else}
				<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Go to Train
				</Button>
			{/if}
		</Card.Footer>
	</Card.Root>
</div>

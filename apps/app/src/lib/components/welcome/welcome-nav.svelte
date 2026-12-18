<script lang="ts">
	import { Menu, X } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import BrandMark from '$lib/components/brand-mark.svelte';
	import { Button } from '$lib/components/ui/button/index.js';

	const anchors = [
		{ href: '#features', label: 'Features' },
		{ href: '#screens', label: 'Screens' },
		{ href: '#how-it-works', label: 'How it works' },
		{ href: '#faq', label: 'FAQ' }
	];

	let menuOpen = $state(false);
	let scrolled = $state(false);
	let menuButton = $state<HTMLButtonElement | null>(null);

	function closeMenu(returnFocus = false): void {
		menuOpen = false;
		if (returnFocus) menuButton?.focus();
	}

	function onWindowKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && menuOpen) {
			closeMenu(true);
		}
	}
	function onScroll(): void {
		scrolled = window.scrollY > 8;
	}
</script>

<svelte:window onscroll={onScroll} onkeydown={onWindowKeydown} />

<header
	class="sticky top-0 z-40 border-b transition-colors duration-200 motion-reduce:transition-none {scrolled ||
	menuOpen
		? 'border-(--w-rule) bg-(--w-canvas)'
		: 'border-transparent bg-transparent'}"
>
	<div class="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-5 md:px-6 lg:h-20 lg:px-8">
		<a
			href="#top"
			class="flex min-h-11 items-center gap-2.5 rounded-md"
			aria-label="Kirifina, back to the top of this page"
			style="--brand-flame: var(--w-action)"
		>
			<BrandMark decorative class="size-7 shrink-0 text-(--w-text)" />
			<span
				class="hidden font-heading text-xl font-semibold uppercase leading-none tracking-[0.14em] text-(--w-text) sm:inline"
			>
				Kirifina
			</span>
		</a>

		<nav aria-label="Page sections" class="ml-4 hidden items-center gap-1 lg:flex">
			{#each anchors as anchor (anchor.href)}
				<a
					href={anchor.href}
					class="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-(--w-muted) transition-colors duration-200 hover:text-(--w-text) motion-reduce:transition-none"
				>
					{anchor.label}
				</a>
			{/each}
		</nav>

		<div class="ml-auto flex items-center gap-2">
			<Button href={resolve('/')} size="sm" class="min-h-11 px-4 text-sm font-semibold">Open app</Button>
			<button
				bind:this={menuButton}
				type="button"
				class="flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-(--w-text) lg:hidden"
				aria-expanded={menuOpen}
				aria-controls="welcome-menu"
				onclick={() => (menuOpen = !menuOpen)}
			>
				{#if menuOpen}
					<X aria-hidden="true" class="size-5" /> Close
				{:else}
					<Menu aria-hidden="true" class="size-5" /> Menu
				{/if}
			</button>
		</div>
	</div>

	{#if menuOpen}
		<div id="welcome-menu" class="border-t border-(--w-rule) lg:hidden">
			<nav aria-label="Page sections" class="mx-auto w-full max-w-7xl px-5 py-2 md:px-6">
				<ul class="flex list-none flex-col p-0">
					{#each anchors as anchor (anchor.href)}
						<li>
							<a
								href={anchor.href}
								onclick={() => closeMenu()}
								class="flex min-h-12 items-center border-b border-(--w-rule) text-base text-(--w-muted) transition-colors duration-200 last:border-b-0 hover:text-(--w-text) motion-reduce:transition-none"
							>
								{anchor.label}
							</a>
						</li>
					{/each}
				</ul>
			</nav>
		</div>
	{/if}
</header>

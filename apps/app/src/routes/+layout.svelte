<script lang="ts">
	import './layout.css';
	import { onMount, tick } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { ModeWatcher } from 'mode-watcher';
	import AppNav from '$lib/components/app-nav.svelte';
	import BottomNav from '$lib/components/bottom-nav.svelte';
	import BrandMark from '$lib/components/brand-mark.svelte';
	import ThemeToggle from '$lib/components/theme-toggle.svelte';
	import { checkDeviceStores } from '$lib/data/purge-store';
	import type { StoreHealth } from '$lib/data/store-health';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Startup store validation (M5-T2): pages mount only once both device
	// stores open at the expected schema version. An unreadable store gets
	// the full-screen recovery screen instead of error cards everywhere;
	// corrupt rows inside a valid store stay warnings on their screens.
	let storeHealth = $state<StoreHealth | null>(null);
	let mainEl = $state<HTMLElement | null>(null);

	function focusMain(event: MouseEvent): void {
		event.preventDefault();
		mainEl?.focus();
	}

	// Recovery screen and sync triggers load on demand (M8-T1): the
	// startup health check below is the only store gate before first
	// interaction, so the recovery UI (backup decoding, fflate) and the
	// sync engine stay out of the initial shell bundle. The recovery
	// chunk fetches only when a store actually fails its check; sync
	// triggers install a moment later and their first attempt was
	// scheduled 3s out anyway (wiring.ts). Measured in
	// docs/evidence/m8/performance.md.
	let StoreRecovery = $state.raw<
		(typeof import('$lib/components/store-recovery.svelte'))['default'] | null
	>(null);
	let recoveryLoadFailed = $state(false);

	onMount(() => {
		let cancelled = false;
		let stopSyncTriggers: (() => void) | undefined;
		void checkDeviceStores().then((health) => {
			if (cancelled) return;
			storeHealth = health;
			if (health.status === 'recovery') {
				void import('$lib/components/store-recovery.svelte')
					.then((mod) => {
						if (!cancelled) StoreRecovery = mod.default;
					})
					.catch(() => {
						if (!cancelled) recoveryLoadFailed = true;
					});
			}
		});
		// Sync triggers (M6-T2): focus / online / after a local mutation.
		// Silent and deduplicated; logging never waits on them.
		void import('$lib/sync/wiring')
			.then((mod) => {
				if (!cancelled) stopSyncTriggers = mod.initSyncTriggers();
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
			stopSyncTriggers?.();
		};
	});

	// Route changes move focus to the new page's h1, so screen-reader users
	// hear the page change. Skipped on the first load and on hash links.
	let firstNavigation = true;
	afterNavigate((navigation) => {
		if (firstNavigation) {
			firstNavigation = false;
			return;
		}
		const to = navigation.to?.url;
		const from = navigation.from?.url;
		if (to === undefined || to.hash.length > 0) return;
		if (from !== undefined && from.pathname === to.pathname) return;
		void tick().then(() => {
			const main = document.getElementById('main-content');
			const heading = main?.querySelector('h1');
			if (heading instanceof HTMLElement) {
				heading.tabIndex = -1;
				heading.focus();
			} else {
				main?.focus();
			}
		});
	});

	const pathname = $derived(page.url.pathname);
	// The landing page is a marketing route with its own nav, main and footer.
	// Match on the route id, not the pathname: the pathname carries the deploy
	// base path (GitHub Pages serves the app from /<repo>) and may keep a
	// trailing slash, and neither should let the app shell wrap the landing.
	const isWelcome = $derived(page.route.id === '/welcome');
	const sectionLabel = $derived.by(() => {
		if (pathname === '/') return 'Today';
		if (pathname.startsWith('/train/routines')) return 'Routines';
		if (pathname.startsWith('/train')) return 'Train';
		if (pathname.startsWith('/library')) return 'Library';
		if (pathname.startsWith('/progress/recap')) return 'Monthly recap';
		if (pathname.startsWith('/progress')) return 'Progress';
		if (pathname.startsWith('/more/tools/')) return 'Tools';
		if (pathname.startsWith('/more/tools')) return 'Tools';
		if (pathname.startsWith('/more/server')) return 'Server sync';
		if (pathname.startsWith('/more/data')) return 'Data';
		if (pathname.startsWith('/more/body')) return 'Body';
		if (pathname.startsWith('/more/journal')) return 'Journal';
		if (pathname.startsWith('/more/about/licences')) return 'Licences';
		if (pathname.startsWith('/more/about')) return 'About';
		if (pathname.startsWith('/more')) return 'More';
		if (pathname.startsWith('/history')) return 'History';
		return 'Kirifina';
	});
	const pageTitle = $derived.by(() => {
		if (isWelcome) return 'Kirifina · offline-first workout log and planner';
		if (pathname === '/') return 'Today · Kirifina';
		if (pathname.startsWith('/train/routines')) return 'Routines · Kirifina';
		if (pathname.startsWith('/train/session/')) return 'Train session · Kirifina';
		if (pathname.startsWith('/library/')) return 'Exercise · Kirifina';
		if (pathname.startsWith('/progress/recap')) return 'Monthly recap · Kirifina';
		if (pathname.startsWith('/storage-proof')) return 'Storage proof · Kirifina';
		return sectionLabel === 'Kirifina' ? 'Kirifina' : sectionLabel + ' · Kirifina';
	});
</script>

<svelte:head>
	<title>{pageTitle}</title>
</svelte:head>

<ModeWatcher />
{#snippet openingPanel(message: string)}
	<div
		class="flex min-h-dvh items-center justify-center bg-background px-4 text-foreground"
		role="status"
		aria-label="Opening Kirifina"
	>
		<div class="text-center">
			<p class="flex items-center justify-center gap-3">
				<BrandMark decorative class="size-8 shrink-0" />
				<span class="font-heading text-2xl font-semibold uppercase leading-none tracking-wide">
					Kirifina
				</span>
			</p>
			<p class="mt-4 text-base text-muted-foreground">
				{message}
			</p>
		</div>
	</div>
{/snippet}

{#if isWelcome}
	<!-- Marketing route: its own nav, main and footer, no app chrome and no
	     device-store gate, so the landing page renders before IndexedDB opens. -->
	{@render children()}
{:else if storeHealth === null}
	{@render openingPanel('Opening your device copy…')}
{:else if storeHealth.status === 'recovery' && StoreRecovery === null && !recoveryLoadFailed}
	{@render openingPanel('Opening recovery options…')}
{:else if storeHealth.status === 'recovery' && recoveryLoadFailed}
	<div class="flex min-h-dvh items-center justify-center bg-background px-4 text-foreground">
		<div class="max-w-md text-center">
			<h1 class="font-heading text-2xl font-semibold uppercase leading-none tracking-wide">
				Recovery options could not be loaded
			</h1>
			<p role="alert" class="mt-4 text-base leading-relaxed text-muted-foreground">
				Kirifina found a store it cannot open, but the recovery screen itself failed to
				load on this device. Reload to try again; this check did not change your records.
			</p>
			<button
				type="button"
				onclick={() => window.location.reload()}
				class="mt-6 min-h-11 rounded-lg bg-primary px-4 text-base font-medium text-primary-foreground"
			>
				Reload Kirifina
			</button>
		</div>
	</div>
{:else if storeHealth.status === 'recovery' && StoreRecovery !== null}
	{@const Recovery = StoreRecovery}
	<Recovery health={storeHealth} onRecovered={() => (storeHealth = { status: 'ok' })} />
{:else}
<a
	href="#main-content"
	onclick={focusMain}
	class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:text-primary-foreground"
>
	Skip to main content
</a>
<div class="flex min-h-dvh flex-col bg-background text-foreground md:flex-row">
	<AppNav {pathname} />
	<div class="flex min-w-0 flex-1 flex-col">
		<header
			class="flex min-h-16 items-center justify-between gap-4 border-b border-border px-4 sm:px-6 lg:px-8"
		>
			<p class="flex items-center gap-3 md:hidden">
				<BrandMark decorative class="size-7 shrink-0" />
				<span class="font-heading text-2xl font-semibold uppercase leading-none tracking-wide">
					Kirifina
				</span>
			</p>
			<p
				aria-hidden="true"
				class="hidden font-heading text-2xl font-semibold uppercase leading-none tracking-wide text-muted-foreground md:block"
			>
				{sectionLabel}
			</p>
			<ThemeToggle />
		</header>
		<main
			bind:this={mainEl}
			id="main-content"
			tabindex="-1"
			class="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-8 focus:outline-none sm:px-6 sm:pt-10 md:pb-10 lg:px-8"
		>
			{@render children()}
		</main>
	</div>
	<!-- After main on purpose: on phones this fixed bar is the last thing
	     on screen, so it must be last in focus order too (L4). -->
	<BottomNav {pathname} />
</div>
{/if}

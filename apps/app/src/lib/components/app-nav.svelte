<script lang="ts">
	import { ChartColumn, Dumbbell, Ellipsis, History, House, Library } from '@lucide/svelte';
	import BrandMark from '$lib/components/brand-mark.svelte';

	type NavItem = {
		href: string;
		label: string;
		icon: typeof House;
	};

	let { pathname }: { pathname: string } = $props();

	const items: NavItem[] = [
		{ href: '/', label: 'Today', icon: House },
		{ href: '/train', label: 'Train', icon: Dumbbell },
		{ href: '/history', label: 'History', icon: History },
		{ href: '/library', label: 'Library', icon: Library },
		{ href: '/progress', label: 'Progress', icon: ChartColumn },
		{ href: '/more', label: 'More', icon: Ellipsis }
	];

	// A live session owns the bottom of the phone screen: its sticky action
	// bar replaces this nav there, so only one fixed bar exists (design
	// decision D1). The desktop sidebar stays.
	const sessionFocused = $derived(pathname.startsWith('/train/session/'));

	function isCurrent(href: string): boolean {
		if (href === '/') return pathname === '/';
		return pathname === href || pathname.startsWith(`${href}/`);
	}
</script>

<nav
	aria-label="Primary"
	class="bg-card fixed inset-x-0 bottom-0 z-40 border-t border-border pb-[env(safe-area-inset-bottom)] {sessionFocused
		? 'hidden'
		: ''} md:bg-sidebar md:text-sidebar-foreground md:sticky md:top-0 md:inset-x-auto md:bottom-auto md:flex md:h-dvh md:w-72 md:shrink-0 md:flex-col md:self-start md:border-r md:border-t-0 lg:w-80"
>
	<div class="hidden items-center gap-3 px-6 pt-6 md:flex">
		<BrandMark decorative class="size-8 shrink-0" />
		<span class="font-heading text-3xl font-semibold uppercase leading-none tracking-wide">
			Kirifina
		</span>
	</div>
	<p class="hidden px-6 pt-2 text-sm leading-snug text-muted-foreground md:block">
		Log workouts on this device, online or off.
	</p>
	<ul class="flex items-stretch justify-between gap-2 px-2 py-2 md:flex-1 md:flex-col md:justify-start md:gap-2 md:px-4 md:py-8">
		{#each items as item (item.href)}
			{@const current = isCurrent(item.href)}
			<li class="flex-1 md:flex-none">
				<a
					href={item.href}
					aria-current={current ? 'page' : undefined}
					class="flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors duration-200 sm:text-sm md:flex-row md:justify-start md:gap-3 md:px-3 md:text-base {current
						? 'bg-primary font-semibold text-primary-foreground'
						: 'text-muted-foreground hover:bg-muted hover:text-foreground md:hover:bg-sidebar-accent md:hover:text-sidebar-accent-foreground'}"
				>
					<item.icon aria-hidden="true" class="size-6 shrink-0" />
					<span>{item.label}</span>
				</a>
			</li>
		{/each}
	</ul>
	<p class="hidden px-6 pb-6 text-sm leading-snug text-muted-foreground md:block">
		Your device copy is the source of truth offline.
	</p>
</nav>

<script lang="ts">
	import { PRIMARY_NAV_ITEMS, isCurrentNavItem } from '$lib/components/nav-items';

	let { pathname }: { pathname: string } = $props();

	// A live session owns the bottom of the phone screen: its sticky action
	// bar replaces this nav there, so only one fixed bar exists (design
	// decision D1). The desktop sidebar stays.
	const sessionFocused = $derived(pathname.startsWith('/train/session/'));
</script>

<!-- Phone bottom bar, rendered after main in +layout.svelte so Tab order
     matches the screen (L4). Five destinations at every width; labels
     shrink and truncate instead of clipping at 320 (L5). -->
<nav
	aria-label="Primary"
	class="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden {sessionFocused
		? 'hidden'
		: ''}"
>
	<ul class="flex items-stretch justify-between gap-1 px-1.5 py-2 sm:gap-2 sm:px-2">
		{#each PRIMARY_NAV_ITEMS as item (item.href)}
			{@const current = isCurrentNavItem(pathname, item.href)}
			<li class="min-w-0 flex-1">
				<a
					href={item.href}
					aria-current={current ? 'page' : undefined}
					class="flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium leading-tight transition-colors duration-200 motion-reduce:transition-none sm:gap-1 sm:px-2 sm:text-xs {current
						? 'bg-primary font-semibold text-primary-foreground'
						: 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
				>
					<item.icon aria-hidden="true" class="size-5 shrink-0 sm:size-6" />
					<span class="max-w-full truncate">{item.label}</span>
				</a>
			</li>
		{/each}
	</ul>
</nav>

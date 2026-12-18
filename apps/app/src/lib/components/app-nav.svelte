<script lang="ts">
	import BrandMark from '$lib/components/brand-mark.svelte';
	import { PRIMARY_NAV_ITEMS, isCurrentNavItem } from '$lib/components/nav-items';

	let { pathname }: { pathname: string } = $props();
</script>

<!-- Desktop sidebar. The phone bar is BottomNav, rendered after main so
     focus order follows visual order (L4). This one is display:none on
     phones, so it adds no tab stops there. -->
<nav
	aria-label="Primary"
	class="hidden bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:flex md:h-dvh md:w-72 md:shrink-0 md:flex-col md:self-start md:border-r lg:w-80"
>
	<div class="flex items-center gap-3 px-6 pt-6">
		<BrandMark decorative class="size-8 shrink-0" />
		<span class="font-heading text-3xl font-semibold uppercase leading-none tracking-wide">
			Kirifina
		</span>
	</div>
	<p class="px-6 pt-2 text-sm leading-snug text-muted-foreground">
		Log workouts on this device, online or off.
	</p>
	<ul class="flex flex-1 flex-col justify-start gap-2 px-4 py-8">
		{#each PRIMARY_NAV_ITEMS as item (item.href)}
			{@const current = isCurrentNavItem(pathname, item.href)}
			<li>
				<a
					href={item.href}
					aria-current={current ? 'page' : undefined}
					class="flex min-h-11 min-w-11 items-center gap-3 rounded-lg px-3 text-base font-medium transition-colors duration-200 motion-reduce:transition-none {current
						? 'bg-primary font-semibold text-primary-foreground'
						: 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'}"
				>
					<item.icon aria-hidden="true" class="size-6 shrink-0" />
					<span>{item.label}</span>
				</a>
			</li>
		{/each}
	</ul>
	<p class="px-6 pb-6 text-sm leading-snug text-muted-foreground">
		Your device copy is the source of truth offline.
	</p>
</nav>

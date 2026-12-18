import { ChartColumn, Dumbbell, Ellipsis, House, Library } from '@lucide/svelte';

export type NavItem = {
	href: string;
	label: string;
	icon: typeof House;
};

/** The five primary destinations (rubric max 5). History is reachable
 * from Train and Progress; /storage-proof is a diagnostic page and stays
 * out of the nav. */
export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
	{ href: '/', label: 'Today', icon: House },
	{ href: '/train', label: 'Train', icon: Dumbbell },
	{ href: '/library', label: 'Library', icon: Library },
	{ href: '/progress', label: 'Progress', icon: ChartColumn },
	{ href: '/more', label: 'More', icon: Ellipsis }
];

export function isCurrentNavItem(pathname: string, href: string): boolean {
	if (href === '/') return pathname === '/';
	return pathname === href || pathname.startsWith(href + '/');
}

<script lang="ts">
	import { Moon, Sun } from '@lucide/svelte';
	import { mode, toggleMode } from 'mode-watcher';
	import { Button } from '$lib/components/ui/button/index.js';

	const currentMode = $derived(mode.current);
	const themeLabel = $derived(
		currentMode === undefined
			? 'Toggle theme'
			: 'Theme is ' + currentMode + '. Switch to ' + (currentMode === 'dark' ? 'light' : 'dark') + ' theme'
	);
</script>

<Button
	variant="outline"
	size="icon"
	onclick={toggleMode}
	aria-label={themeLabel}
	title={themeLabel}
	class="relative size-11 min-h-11 min-w-11 shrink-0 overflow-hidden"
>
	<Sun
		aria-hidden="true"
		class="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rotate-0 scale-100 transition-all duration-200 dark:-rotate-90 dark:scale-0"
	/>
	<Moon
		aria-hidden="true"
		class="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rotate-90 scale-0 transition-all duration-200 dark:rotate-0 dark:scale-100"
	/>
</Button>

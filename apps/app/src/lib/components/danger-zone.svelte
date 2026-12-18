<script lang="ts">
	import { Trash } from '@lucide/svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { DELETE_CONFIRMATION_WORD, isDeleteConfirmed } from '$lib/data/purge';
	import { purgeEverythingOnDevice } from '$lib/data/purge-store';

	interface Props {
		recordCount: number;
		mediaCount: number;
		restTimerKeyCount: number;
		corruptCount?: number;
		disabled?: boolean;
		onPurged?: () => void | Promise<void>;
	}

	let {
		recordCount,
		mediaCount,
		restTimerKeyCount,
		corruptCount = 0,
		disabled = false,
		onPurged
	}: Props = $props();

	let open = $state(false);
	let typed = $state('');
	let purging = $state(false);
	let purgeError = $state<string | null>(null);
	let deletedMessage = $state('');

	const confirmed = $derived(isDeleteConfirmed(typed));
	const totalItems = $derived(recordCount + mediaCount);

	// A typed word must never survive the dialog: reopening starts empty
	// (cleared from the Root onOpenChange handler below).

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	async function confirmPurge(): Promise<void> {
		if (!confirmed || purging) return;
		open = false;
		purging = true;
		purgeError = null;
		deletedMessage = '';
		try {
			await purgeEverythingOnDevice();
			typed = '';
			deletedMessage =
				'Everything on this device was deleted. The empty store is open and shows the first-run screens.';
			await onPurged?.();
		} catch (cause) {
			purgeError =
				'Deleting everything did not finish. ' +
				describeCause(cause) +
				' Some records may already be deleted; deleting again is safe.';
		} finally {
			purging = false;
		}
	}

	function onConfirmKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && confirmed && !purging) {
			event.preventDefault();
			void confirmPurge();
		}
	}
</script>

<Card.Root class="mt-6 w-full border-destructive/50">
	<Card.Header>
		<Card.Title class="font-heading text-2xl uppercase tracking-wide text-destructive">
			Danger zone
		</Card.Title>
		<Card.Description class="text-base">
			Delete everything on this device: {recordCount}
			{recordCount === 1 ? 'record' : 'records'} (workouts, sets, routines, body records,
			journal entries and the rest), {mediaCount}
			{mediaCount === 1 ? 'photo or video' : 'photos and videos'} kept here, and your saved
			settings. Anything still waiting to sync is cleared too, including records you already
			deleted. The app itself stays and shows the first-run screens. Download a backup from
			the ZIP backup section above first if you might want any of this back. This cannot be
			undone.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if corruptCount > 0}
			<p class="text-base leading-relaxed text-muted-foreground">
				{corruptCount} saved {corruptCount === 1 ? 'record' : 'records'} failed its check on
				this device. Deleting everything removes those too.
			</p>
		{/if}
		<details class="mt-3 text-sm leading-snug text-muted-foreground">
			<summary class="cursor-pointer font-medium">Technical detail</summary>
			<p class="mt-2">
				Also erased: {restTimerKeyCount} saved rest-timer
				{restTimerKeyCount === 1 ? 'setting' : 'settings'}, storage-check markers, the sync
				outbox, any cached wger exercise media with its saved API key, and markers for
				records you already deleted that are still waiting to sync (tombstones).
				Tombstones are not counted in the totals above.
			</p>
		</details>
		<p class="mt-2 text-sm leading-snug text-muted-foreground">
			This erases this device only. If a server is connected, the server copy and your
			account stay as they are: use More > Server sync to export or delete the server
			account, which erases this device copy only after the server confirms.
		</p>
		{#if purgeError}
			<p
				role="alert"
				class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
			>
				{purgeError}
			</p>
		{/if}
		{#if deletedMessage}
			<p role="status" class="mt-3 text-base font-medium leading-relaxed text-accent-text">
				{deletedMessage}
			</p>
		{/if}
		{#if purging}
			<p class="mt-3 text-base text-muted-foreground" aria-busy="true">
				Deleting everything on this device…
			</p>
		{/if}
	</Card.Content>
	<Card.Footer>
		<Button
			type="button"
			variant="destructive"
			disabled={disabled || purging}
			onclick={() => {
				purgeError = null;
				deletedMessage = '';
				open = true;
			}}
			class="min-h-11 w-full px-4 text-base sm:w-auto"
		>
			<Trash aria-hidden="true" /> Delete everything on this device…
		</Button>
	</Card.Footer>
</Card.Root>

<AlertDialog.Root
	bind:open
	onOpenChange={(nextOpen) => {
		if (!nextOpen) typed = '';
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('delete-everything-cancel')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete everything on this device?</AlertDialog.Title>
			<AlertDialog.Description>
				This permanently deletes {totalItems}
				{totalItems === 1 ? 'saved item' : 'saved items'} listed in the danger zone, plus
				anything waiting to sync and your saved settings. This cannot be undone, so download
				a backup first if you might want these records back.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<div>
			<Label for="delete-everything-confirm" class="text-base font-medium">
				Type {DELETE_CONFIRMATION_WORD} to confirm
			</Label>
			<Input
				id="delete-everything-confirm"
				type="text"
				autocomplete="off"
				spellcheck={false}
				disabled={purging}
				bind:value={typed}
				onkeydown={onConfirmKeydown}
				aria-describedby="delete-everything-hint"
				class="mt-2 min-h-11 text-base md:text-base"
			/>
			<p id="delete-everything-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
				The delete button stays disabled until the word matches.
			</p>
		</div>
		<AlertDialog.Footer>
			<AlertDialog.Cancel
				id="delete-everything-cancel"
				variant="outline"
				class="min-h-11 px-5 text-base"
			>
				Keep my records
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={!confirmed || purging}
				onclick={() => void confirmPurge()}
				class="min-h-11 px-5 text-base"
			>
				Delete everything
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

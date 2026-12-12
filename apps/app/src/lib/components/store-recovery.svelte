<script lang="ts">
	import { tick } from 'svelte';
	import { FileUp, RotateCcw, Trash } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import BrandMark from '$lib/components/brand-mark.svelte';
	import ThemeToggle from '$lib/components/theme-toggle.svelte';
	import { BACKUP_ENTITIES } from '$lib/backup/entities';
	import {
		assertBackupZipSize,
		decodeBackupZip,
		describeReferenceIssue,
		type DecodedBackup,
		type RestoreReport
	} from '$lib/backup/backup';
	import { DELETE_CONFIRMATION_WORD, isDeleteConfirmed } from '$lib/data/purge';
	import {
		checkDeviceStores,
		restoreDecodedBackup,
		startFreshOnDevice
	} from '$lib/data/purge-store';
	import type { StoreHealth } from '$lib/data/store-health';

	type RecoveryHealth = Extract<StoreHealth, { status: 'recovery' }>;
	type BusyAction = 'restore-check' | 'restore-write' | 'fresh' | 'retry' | null;

	interface Props {
		health: RecoveryHealth;
		onRecovered: () => void;
	}

	let { health, onRecovered }: Props = $props();

	let continueEl = $state<HTMLButtonElement | null>(null);
	let busy = $state<BusyAction>(null);
	let decoded = $state.raw<DecodedBackup | null>(null);
	let restoreError = $state<string | null>(null);
	let restoreReport = $state.raw<RestoreReport | null>(null);
	let retryError = $state<string | null>(null);
	let freshTyped = $state('');
	let freshError = $state<string | null>(null);
	let recovered = $state(false);
	let recoveredMessage = $state('');
	let announcement = $state('');

	const freshConfirmed = $derived(isDeleteConfirmed(freshTyped));
	const backupCounts = $derived.by(() => {
		if (decoded === null) return [];
		const current = decoded;
		return BACKUP_ENTITIES.map((entity) => ({
			name: entity.name,
			label: entity.label,
			count: current.snapshot[entity.name].length
		})).filter((row) => row.count > 0);
	});
	const backupTotal = $derived(
		backupCounts.reduce((sum, row) => sum + row.count, 0) + (decoded?.media.length ?? 0)
	);
	const restoreFailures = $derived.by(() => {
		if (restoreReport === null) return [];
		const current = restoreReport;
		const lines: string[] = [];
		for (const entity of BACKUP_ENTITIES) {
			for (const failure of current.entities[entity.name].failed) {
				lines.push(entity.label + ' ' + failure.id + ': ' + failure.reason);
			}
		}
		for (const failure of current.media.failed) {
			lines.push('Media ' + failure.id + ': ' + failure.reason);
		}
		return lines;
	});

	// Move focus to the recovery heading on mount so keyboard and
	// screen-reader users land on the explanation, not the page top.
	function focusOnMount(node: HTMLElement): void {
		node.focus();
	}

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	async function yieldToUi(): Promise<void> {
		await tick();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}

	async function focusContinue(): Promise<void> {
		await tick();
		continueEl?.focus();
	}

	function exportedAtLabel(iso: string): string {
		const parsed = new Date(iso);
		if (Number.isNaN(parsed.getTime())) return iso;
		return parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	}

	async function retryOpen(): Promise<void> {
		if (busy !== null) return;
		busy = 'retry';
		retryError = null;
		try {
			const next = await checkDeviceStores();
			if (next.status === 'ok') {
				onRecovered();
				return;
			}
			retryError = 'The store still could not be opened. ' + next.detail;
		} catch (cause) {
			retryError = 'The store still could not be opened. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function onRestoreFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		input.value = '';
		if (file === null || busy !== null) return;
		busy = 'restore-check';
		restoreError = null;
		decoded = null;
		try {
			await yieldToUi();
			// Reject by declared file size before reading the whole
			// file into memory, then decodeBackupZip validates the
			// manifest version, every checksum and record schema before
			// returning anything writable. A rejected file changes
			// nothing on this device.
			assertBackupZipSize(file.size);
			decoded = await decodeBackupZip(new Uint8Array(await file.arrayBuffer()));
			announcement =
				'Backup checked. Review the counts below, then confirm to restore.' +
				(decoded.referenceIssues.length > 0
					? ' Warning: ' +
						String(decoded.referenceIssues.length) +
						' reference(s) in this backup point at records or media that are not in the backup and will be missing after a restore into a fresh store.'
					: '');
		} catch (cause) {
			restoreError = 'That backup was not restored. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function confirmRestore(): Promise<void> {
		const current = decoded;
		if (current === null || busy !== null) return;
		busy = 'restore-write';
		restoreError = null;
		try {
			await yieldToUi();
			const result = await restoreDecodedBackup(current);
			restoreReport = result.report;
			if (result.health.status !== 'ok') {
				restoreError =
					'The backup records were written, but the store still could not be opened. ' +
					result.health.detail +
					' Try opening the store again below.';
				return;
			}
			if (!result.recovered) {
				// Partial restore: the store was already reset, so this
				// must not present as recovered. Keep the checked backup
				// and its per-record report on screen for a retry.
				restoreError =
					'Restore finished with ' +
					String(result.report.totalFailed) +
					' failure(s): ' +
					String(result.report.totalWritten) +
					' record(s) were written into the fresh store and the failures are listed below. This is not a completed recovery. Check the backup file, then restore again.';
				announcement = restoreError;
				return;
			}
			recovered = true;
			recoveredMessage =
				'Backup restored into a fresh store: ' +
				String(result.report.totalWritten) +
				' records written. Records that were not in the backup were not recovered.';
			announcement = recoveredMessage;
			await focusContinue();
		} catch (cause) {
			restoreError =
				'Restore stopped before it finished. ' +
				describeCause(cause) +
				' Nothing else was changed; check the message above and try again.';
		} finally {
			busy = null;
		}
	}

	function onFreshKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && freshConfirmed && busy === null) {
			event.preventDefault();
			void startFresh();
		}
	}

	async function startFresh(): Promise<void> {
		if (!freshConfirmed || busy !== null) return;
		busy = 'fresh';
		freshError = null;
		try {
			await yieldToUi();
			const next = await startFreshOnDevice();
			if (next.status !== 'ok') {
				freshError =
					'A fresh store was created, but it still could not be opened. ' +
					next.detail +
					' Try opening the store again above.';
				return;
			}
			recovered = true;
			recoveredMessage =
				'Started fresh. The unreadable stores were deleted and replaced with empty ones that open. Restore a backup any time from More, then Data.';
			announcement = recoveredMessage;
			await focusContinue();
		} catch (cause) {
			freshError =
				'Starting fresh did not finish. ' +
				describeCause(cause) +
				' The unreadable store was not emptied by this attempt unless the message says so; try again.';
		} finally {
			busy = null;
		}
	}
</script>

<div class="flex min-h-dvh flex-col bg-background text-foreground">
	<header
		class="flex min-h-16 items-center justify-between gap-4 border-b border-border px-4 sm:px-6 lg:px-8"
	>
		<p class="flex items-center gap-3">
			<BrandMark decorative class="size-7 shrink-0" />
			<span class="font-heading text-2xl font-semibold uppercase leading-none tracking-wide">
				Kirifina
			</span>
		</p>
		<ThemeToggle />
	</header>

	<main id="main-content" class="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

		<h1
			{@attach focusOnMount}
			tabindex="-1"
			class="font-heading text-4xl font-semibold uppercase leading-none tracking-wide outline-none sm:text-5xl"
		>
			Your records store could not be opened
		</h1>
		<p
			class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
		>
			{health.detail}
		</p>
		<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
			Kirifina has not deleted anything. Until the store opens again, your records cannot be
			read or changed here. Restore from a backup file first: that is the path that can bring
			records back. Starting fresh is underneath, for when no backup exists.
		</p>

		{#if retryError}
			<p
				role="alert"
				class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
			>
				{retryError}
			</p>
		{/if}
		<div class="mt-4">
			<Button
				type="button"
				variant="outline"
				disabled={busy !== null || recovered}
				onclick={() => void retryOpen()}
				class="min-h-11 w-full px-4 text-base sm:w-auto"
			>
				<RotateCcw aria-hidden="true" /> Try opening the store again
			</Button>
			{#if busy === 'retry'}
				<p class="mt-2 text-base text-muted-foreground" aria-busy="true">
					Trying to open the store on this device…
				</p>
			{/if}
		</div>

		{#if recovered}
			<Card.Root class="mt-8 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						Store recovered
					</Card.Title>
					<Card.Description class="text-base">{recoveredMessage}</Card.Description>
				</Card.Header>
				{#if restoreFailures.length > 0}
					<Card.Content>
						<p class="text-base font-medium text-destructive">Not written:</p>
						<ul
							class="mt-1 list-disc space-y-1 pl-6 text-base leading-relaxed text-destructive"
						>
							{#each restoreFailures as line (line)}
								<li>{line}</li>
							{/each}
						</ul>
					</Card.Content>
				{/if}
				<Card.Footer>
					<Button
						type="button"
						bind:ref={continueEl}
						onclick={onRecovered}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						Continue to Kirifina
					</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			<Card.Root class="mt-8 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						1. Restore from a backup file
					</Card.Title>
					<Card.Description class="text-base">
						Kirifina checks the backup manifest version, every file checksum and every
						record before writing anything. Restoring then replaces the unreadable store
						with a fresh empty one and writes the backup records into it. Records that
						are not in the backup will not be recovered this way, so keep the backup
						file.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					<Label for="recovery-restore-file" class="text-base font-medium">
						Choose a Kirifina backup file
					</Label>
					<Input
						id="recovery-restore-file"
						type="file"
						accept=".zip,application/zip,application/x-zip-compressed"
						disabled={busy !== null}
						onchange={onRestoreFile}
						aria-invalid={restoreError !== null}
						aria-describedby={restoreError ? 'recovery-restore-error' : 'recovery-restore-hint'}
						class="mt-2 min-h-11 text-base md:text-base"
					/>
					{#if busy === 'restore-check'}
						<p class="mt-2 text-base text-muted-foreground" aria-busy="true">
							Checking the backup file on this device…
						</p>
					{:else}
						<p id="recovery-restore-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							Only the .zip file from Download backup in More, then Data, is accepted.
						</p>
					{/if}
					{#if restoreError}
						<p
							id="recovery-restore-error"
							role="alert"
							class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
						>
							{restoreError}
						</p>
					{/if}
					{#if busy === 'restore-write'}
						<p class="mt-3 text-base text-muted-foreground" aria-busy="true">
							Replacing the unreadable store and writing the backup on this device…
						</p>
					{/if}
					{#if restoreReport !== null && restoreReport.totalFailed > 0}
						<p class="mt-3 text-base font-medium text-destructive">Not written:</p>
						<ul class="mt-1 list-disc space-y-1 pl-6 text-base leading-relaxed text-destructive">
							{#each restoreFailures as line (line)}
								<li>{line}</li>
							{/each}
						</ul>
					{/if}
				</Card.Content>
				{#if decoded !== null}
					<Card.Content>
						<section aria-labelledby="recovery-preview-heading">
							<h2
								id="recovery-preview-heading"
								class="font-heading text-2xl font-semibold uppercase tracking-wide"
							>
								Backup checked
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								Exported {exportedAtLabel(decoded.manifest.exportedAt)}, schema version
								{decoded.manifest.schemaVersion}. {backupTotal}
								{backupTotal === 1 ? 'record' : 'records'} will be written into a fresh
								store. Media files in the backup:
								{decoded.media.length}.
							</p>
							{#if decoded.referenceIssues.length > 0}
								<div
									class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-3 py-2"
								>
									<p class="text-base font-medium text-destructive">
										{decoded.referenceIssues.length}
										{decoded.referenceIssues.length === 1 ? 'reference' : 'references'} in this
										backup point at records or media that are not in the backup. Restoring into
										a fresh store will leave those references dangling — for example, a backup
										exported without media keeps photo and journal records whose files are not
										in it.
									</p>
									<ul class="mt-1 list-disc space-y-1 pl-6 text-sm leading-relaxed text-destructive">
										{#each decoded.referenceIssues.slice(0, 20) as issue (issue.entity + issue.recordId + issue.field + issue.referencedId)}
											<li>{describeReferenceIssue(issue)}</li>
										{/each}
									</ul>
									{#if decoded.referenceIssues.length > 20}
										<p class="mt-1 text-sm text-destructive">
											…plus {decoded.referenceIssues.length - 20} more.
										</p>
									{/if}
								</div>
							{/if}
							{#if backupCounts.length > 0}
								<ul class="mt-3 list-none space-y-2 p-0" aria-label="Records in this backup">
									{#each backupCounts as row (row.name)}
										<li
											class="flex items-baseline justify-between gap-2 rounded-lg border border-border px-3 py-2"
										>
											<span class="text-base">{row.label}</span>
											<span class="text-base font-semibold tabular-nums">{row.count}</span>
										</li>
									{/each}
								</ul>
							{/if}
						</section>
					</Card.Content>
					<Card.Footer>
						<Button
							type="button"
							disabled={busy !== null}
							onclick={() => void confirmRestore()}
							class="min-h-11 w-full px-4 text-base sm:w-auto"
						>
							<FileUp aria-hidden="true" /> Replace the unreadable store and restore this backup
						</Button>
					</Card.Footer>
				{/if}
			</Card.Root>

			<Card.Root class="mt-6 w-full border-destructive/50">
				<Card.Header>
					<Card.Title
						class="font-heading text-2xl uppercase tracking-wide text-destructive"
					>
						2. Start fresh instead
					</Card.Title>
					<Card.Description class="text-base">
						This deletes the whole Kirifina records store and the photos and videos store
						on this device: every workout, set, routine and routine day, custom exercise,
						body record, photo record, journal entry, place, profile and AI draft, every
						tombstone waiting to sync, every proof marker, every photo and video kept on
						this device, saved rest-timer settings, and the sync outbox when present.
						Kirifina cannot count records inside a store it cannot open, so the stores are
						deleted whole. A backup file can still be restored afterwards. This cannot be
						undone.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					<Label for="recovery-fresh-confirm" class="text-base font-medium">
						Type {DELETE_CONFIRMATION_WORD} to confirm starting fresh
					</Label>
					<Input
						id="recovery-fresh-confirm"
						type="text"
						autocomplete="off"
						spellcheck={false}
						disabled={busy !== null}
						bind:value={freshTyped}
						onkeydown={onFreshKeydown}
						aria-describedby="recovery-fresh-hint"
						class="mt-2 min-h-11 text-base md:text-base"
					/>
					<p id="recovery-fresh-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
						The start fresh button stays disabled until the word matches.
					</p>
					{#if freshError}
						<p
							role="alert"
							class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
						>
							{freshError}
						</p>
					{/if}
					{#if busy === 'fresh'}
						<p class="mt-3 text-base text-muted-foreground" aria-busy="true">
							Deleting the unreadable stores and creating empty ones…
						</p>
					{/if}
				</Card.Content>
				<Card.Footer>
					<Button
						type="button"
						variant="destructive"
						disabled={!freshConfirmed || busy !== null}
						onclick={() => void startFresh()}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						<Trash aria-hidden="true" /> Start fresh and delete the unreadable stores
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}
	</main>
</div>

<script lang="ts">
	import { tick } from 'svelte';
	import { ArrowLeft, Download, FileUp, RotateCcw } from '@lucide/svelte';
	import type { ExerciseCatalogueEntry, Workout } from '@kirifina/shared';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { Progress } from '$lib/components/ui/progress/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { BACKUP_ENTITIES, backupEntityLabel, type BackupEntityName } from '$lib/backup/entities';
	import {
		applyRestore,
		assertBackupZipSize,
		BACKUP_MAX_MEDIA_TOTAL_BYTES,
		buildRestorePreview,
		createBackupZip,
		decodeBackupZip,
		describeReferenceIssue,
		formatByteSize,
		zipFiles,
		type BackupSnapshot,
		type DecodedBackup,
		type RestorePreview,
		type RestoreReport
	} from '$lib/backup/backup';
	import {
		createStoreRestoreWriter,
		existingIdsFor,
		loadBackupSnapshot,
		loadMediaForBackup
	} from '$lib/backup/backup-store';
	import { CSV_COLUMNS, CSV_UNITS_NOTE, createCsvZip, csvFileName, entityToCsv } from '$lib/backup/csv';
	import { encodeWorkoutFit, finishedWorkouts, workoutDurationSec } from '$lib/backup/fit';
	import {
		describeExportOutcome,
		exportFile,
		isNativeExportPlatform
	} from '$lib/backup/export-file';
	import DangerZone from '$lib/components/danger-zone.svelte';
	import { restTimerKeyCount } from '$lib/data/purge-store';
	import ImportPanel from '$lib/import/import-panel.svelte';

	type DataStatus = 'loading' | 'ready' | 'error';
	type BusyAction =
		| 'backup'
		| 'csv'
		| 'csv-all'
		| 'fit'
		| 'fit-all'
		| 'restore-check'
		| 'restore-write'
		| null;

	let status = $state<DataStatus>('loading');
	let snapshot = $state.raw<BackupSnapshot | null>(null);
	let corruptCount = $state(0);
	let mediaCount = $state(0);
	let mediaBytes = $state(0);
	let restKeyCount = $state(0);
	let catalogueEntries = $state.raw<ExerciseCatalogueEntry[]>([]);
	let errorMessage = $state<string | null>(null);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	let includeMedia = $state(false);
	let busy = $state<BusyAction>(null);
	let backupMessage = $state('');
	let backupError = $state<string | null>(null);
	let csvEntity = $state<BackupEntityName>('sets');
	let csvMessage = $state('');
	let csvError = $state<string | null>(null);
	let fitWorkoutId = $state('');
	let fitMessage = $state('');
	let fitError = $state<string | null>(null);
	let pendingBackup = $state.raw<DecodedBackup | null>(null);
	let preview = $state.raw<RestorePreview | null>(null);
	let report = $state.raw<RestoreReport | null>(null);
	let restoreError = $state<string | null>(null);
	let restoreMessage = $state('');
	let restoreProgress = $state<{ done: number; total: number } | null>(null);
	let showRestoreConfirm = $state(false);
	let announcement = $state('');

	const entityCounts = $derived.by(() => {
		if (snapshot === null) return [];
		const data = snapshot;
		return BACKUP_ENTITIES.map((entity) => ({
			name: entity.name,
			label: entity.label,
			count: data[entity.name].length
		}));
	});
	const totalRecords = $derived(entityCounts.reduce((sum, entity) => sum + entity.count, 0));
	const finished = $derived(snapshot === null ? [] : finishedWorkouts(snapshot.workouts));
	const selectedFitWorkout = $derived(
		finished.find((workout) => workout.id === fitWorkoutId) ?? finished[0] ?? null
	);
	const exerciseNames = $derived.by(() => {
		const names: Record<string, string> = {};
		for (const entry of catalogueEntries) names[entry.id] = entry.name;
		if (snapshot !== null) {
			for (const custom of snapshot.customExercises) {
				names[custom.id] = custom.name;
				if (custom.slug !== null) names[custom.slug] = custom.name;
			}
		}
		return names;
	});
	const csvHeaderText = $derived(CSV_COLUMNS[csvEntity].join(', '));
	const mediaOverLimit = $derived(mediaBytes > BACKUP_MAX_MEDIA_TOTAL_BYTES);
	const restorePercent = $derived.by(() => {
		if (restoreProgress === null || restoreProgress.total === 0) return 0;
		return Math.round((restoreProgress.done / restoreProgress.total) * 100);
	});

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	// Let the busy message paint before heavy ZIP/FIT work runs on this
	// thread. Export and restore live on this screen only; logging
	// paths are never waiting on them.
	async function yieldToUi(): Promise<void> {
		await tick();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}

	async function loadData(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		try {
			const loaded = await loadBackupSnapshot();
			if (!isCurrent()) return;
			snapshot = loaded.snapshot;
			corruptCount = loaded.corruptCount;
			mediaCount = loaded.mediaCount;
			mediaBytes = loaded.mediaBytes;
			restKeyCount = restTimerKeyCount();
			const firstFinished = finishedWorkouts(loaded.snapshot.workouts)[0];
			if (fitWorkoutId === '' && firstFinished !== undefined) fitWorkoutId = firstFinished.id;
			try {
				catalogueEntries = loadCatalogue();
			} catch {
				catalogueEntries = [];
			}
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = describeCause(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadData();
	});

	// Refresh counts after an import without flipping the page back to
	// its loading skeleton (the import panel keeps its own state).
	async function refreshSnapshot(): Promise<void> {
		try {
			const loaded = await loadBackupSnapshot();
			snapshot = loaded.snapshot;
			corruptCount = loaded.corruptCount;
			mediaCount = loaded.mediaCount;
			mediaBytes = loaded.mediaBytes;
			restKeyCount = restTimerKeyCount();
		} catch {
			// Counts refresh on the next visit; the import report stands.
		}
	}

	// After delete-everything the page must show the empty device copy:
	// counts refresh to zero and stale restore/FIT selections are dropped.
	async function afterPurge(): Promise<void> {
		pendingBackup = null;
		preview = null;
		report = null;
		restoreMessage = '';
		fitWorkoutId = '';
		await refreshSnapshot();
	}

	function todayStamp(): string {
		return new Date().toISOString().slice(0, 10);
	}

	function slugify(text: string): string {
		const slug = text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+/, '')
			.replace(/-+$/, '');
		return slug.length > 0 ? slug : 'workout';
	}

	// Native labels say Save: the Android WebView has no blob download, so
	// exportFile writes a real file and opens the share sheet there instead.
	const nativeExport = isNativeExportPlatform();

	function snapshotTotal(data: BackupSnapshot): number {
		return BACKUP_ENTITIES.reduce((sum, entity) => sum + data[entity.name].length, 0);
	}

	function setsFor(workoutId: string) {
		if (snapshot === null) return [];
		return snapshot.sets.filter((set) => set.workoutId === workoutId);
	}

	function fitFileName(workout: Workout): string {
		return slugify(workout.title) + '-' + workout.date + '.fit';
	}

	function workoutOptionLabel(workout: Workout): string {
		const title = workout.title.trim().length > 0 ? workout.title.trim() : 'Untitled workout';
		return title + ' - ' + workout.date;
	}

	async function exportBackup(): Promise<void> {
		if (busy !== null || snapshot === null) return;
		busy = 'backup';
		backupError = null;
		backupMessage = '';
		try {
			await yieldToUi();
			const fresh = await loadBackupSnapshot();
			snapshot = fresh.snapshot;
			corruptCount = fresh.corruptCount;
			mediaCount = fresh.mediaCount;
			mediaBytes = fresh.mediaBytes;
			const media = includeMedia ? await loadMediaForBackup() : [];
			const zip = await createBackupZip(fresh.snapshot, { media });
			const result = await exportFile({
				bytes: zip,
				filename: 'kirifina-backup-' + todayStamp() + '.zip',
				mime: 'application/zip',
				shareTitle: 'Kirifina backup'
			});
			backupMessage =
				describeExportOutcome(result) +
				': ' +
				String(snapshotTotal(fresh.snapshot)) +
				' records' +
				(includeMedia ? ' and ' + String(media.length) + ' media files' : '') +
				'. Keep the file somewhere safe. Restoring needs this exact file.';
			announcement = backupMessage;
		} catch (cause) {
			backupError = 'Backup could not be created on this device. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function exportCsv(): Promise<void> {
		if (busy !== null || snapshot === null) return;
		busy = 'csv';
		csvError = null;
		csvMessage = '';
		try {
			await yieldToUi();
			const text = entityToCsv(csvEntity, snapshot[csvEntity]);
			const result = await exportFile({
				bytes: new TextEncoder().encode(text),
				filename: csvFileName(csvEntity),
				mime: 'text/csv;charset=utf-8',
				shareTitle: backupEntityLabel(csvEntity) + ' CSV'
			});
			csvMessage =
				describeExportOutcome(result) +
				': ' +
				backupEntityLabel(csvEntity) +
				' CSV (' +
				String(snapshot[csvEntity].length) +
				' rows). Values are canonical metric.';
			announcement = csvMessage;
		} catch (cause) {
			csvError = 'That CSV could not be created. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function exportAllCsv(): Promise<void> {
		if (busy !== null || snapshot === null) return;
		busy = 'csv-all';
		csvError = null;
		csvMessage = '';
		try {
			await yieldToUi();
			const zip = createCsvZip(snapshot);
			const result = await exportFile({
				bytes: zip,
				filename: 'kirifina-csv-' + todayStamp() + '.zip',
				mime: 'application/zip',
				shareTitle: 'Kirifina CSV export'
			});
			csvMessage =
				describeExportOutcome(result) +
				': all CSVs as one ZIP (' +
				String(snapshotTotal(snapshot)) +
				' records) with the units README.';
			announcement = csvMessage;
		} catch (cause) {
			csvError = 'The CSV ZIP could not be created. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function exportFit(): Promise<void> {
		if (busy !== null || snapshot === null || selectedFitWorkout === null) return;
		const workout = selectedFitWorkout;
		busy = 'fit';
		fitError = null;
		fitMessage = '';
		try {
			await yieldToUi();
			const sets = setsFor(workout.id);
			const bytes = encodeWorkoutFit(workout, sets, exerciseNames);
			const result = await exportFile({
				bytes,
				filename: fitFileName(workout),
				mime: 'application/octet-stream',
				shareTitle: 'Kirifina FIT export'
			});
			const seconds = workoutDurationSec(workout, sets);
			fitMessage =
				describeExportOutcome(result) +
				': FIT file for ' +
				workoutOptionLabel(workout) +
				' (' +
				String(seconds) +
				' seconds, completed sets as workout steps).';
			announcement = fitMessage;
		} catch (cause) {
			fitError = 'That FIT file could not be created. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function exportAllFit(): Promise<void> {
		if (busy !== null || snapshot === null || finished.length === 0) return;
		busy = 'fit-all';
		fitError = null;
		fitMessage = '';
		try {
			await yieldToUi();
			const files: Record<string, Uint8Array> = {};
			finished.forEach((workout, index) => {
				const name = slugify(workout.title) + '-' + workout.date + '-' + String(index + 1) + '.fit';
				files[name] = encodeWorkoutFit(workout, setsFor(workout.id), exerciseNames);
			});
			const zip = zipFiles(files);
			const result = await exportFile({
				bytes: zip,
				filename: 'kirifina-fit-' + todayStamp() + '.zip',
				mime: 'application/zip',
				shareTitle: 'Kirifina FIT export'
			});
			fitMessage =
				describeExportOutcome(result) +
				': FIT files as one ZIP: ' +
				String(finished.length) +
				(finished.length === 1 ? ' finished workout.' : ' finished workouts.');
			announcement = fitMessage;
		} catch (cause) {
			fitError = 'The FIT ZIP could not be created. ' + describeCause(cause);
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
		restoreMessage = '';
		report = null;
		preview = null;
		pendingBackup = null;
		try {
			await yieldToUi();
			assertBackupZipSize(file.size);
			const bytes = new Uint8Array(await file.arrayBuffer());
			// decodeBackupZip validates the manifest schema version and
			// every checksum, and every record schema, before returning
			// anything writable. A rejected file writes nothing.
			const decoded = await decodeBackupZip(bytes);
			const existing = await existingIdsFor(decoded);
			pendingBackup = decoded;
			preview = buildRestorePreview(decoded, existing.ids, existing.mediaIds);
			announcement = 'Backup checked. Review the counts below, then confirm to restore.';
			await tick();
			document.getElementById('restore-preview-heading')?.focus();
		} catch (cause) {
			restoreError = 'That backup was not restored. ' + describeCause(cause);
		} finally {
			busy = null;
		}
	}

	async function confirmRestore(): Promise<void> {
		const decoded = pendingBackup;
		if (decoded === null || busy !== null) return;
		showRestoreConfirm = false;
		busy = 'restore-write';
		restoreError = null;
		restoreMessage = '';
		report = null;
		restoreProgress = { done: 0, total: preview?.totalRecords ?? 0 };
		try {
			await yieldToUi();
			const result = await applyRestore(decoded, createStoreRestoreWriter(), {
				onProgress: (done, total) => {
					restoreProgress = { done, total };
				}
			});
			report = result;
			pendingBackup = null;
			preview = null;
			restoreMessage =
				result.totalFailed === 0
					? 'Restore finished. ' +
						String(result.totalWritten) +
						' records written. Records that were not in the backup were kept.'
					: 'Restore finished with ' +
						String(result.totalFailed) +
						' failures. The report below lists exactly what was written and what was not.';
			announcement = restoreMessage;
			await tick();
			document.getElementById('restore-report-heading')?.focus();
			try {
				const fresh = await loadBackupSnapshot();
				snapshot = fresh.snapshot;
				corruptCount = fresh.corruptCount;
				mediaCount = fresh.mediaCount;
				mediaBytes = fresh.mediaBytes;
			} catch {
				// The report above still stands; counts refresh next visit.
			}
		} catch (cause) {
			restoreError =
				'Restore stopped early. ' +
				describeCause(cause) +
				' Check the report below for what was written before it stopped.';
		} finally {
			busy = null;
			restoreProgress = null;
		}
	}

	async function cancelRestorePreview(): Promise<void> {
		pendingBackup = null;
		preview = null;
		restoreError = null;
		announcement = 'Restore preview removed. Nothing was written.';
		await tick();
		document.getElementById('restore-file')?.focus();
	}

	function exportedAtLabel(iso: string): string {
		const parsed = new Date(iso);
		if (Number.isNaN(parsed.getTime())) return iso;
		return parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	}

	function reportRows(): Array<{ name: string; label: string; written: number; failed: number }> {
		if (report === null) return [];
		const current = report;
		return BACKUP_ENTITIES.map((entity) => ({
			name: entity.name,
			label: entity.label,
			written: current.entities[entity.name].written,
			failed: current.entities[entity.name].failed.length
		})).filter((row) => row.written > 0 || row.failed > 0);
	}

	function reportFailures(): string[] {
		if (report === null) return [];
		const lines: string[] = [];
		for (const entity of BACKUP_ENTITIES) {
			for (const failure of report.entities[entity.name].failed) {
				lines.push(entity.label + ' ' + failure.id + ': ' + failure.reason);
			}
		}
		for (const failure of report.media.failed) {
			lines.push('Media ' + failure.id + ': ' + failure.reason);
		}
		return lines;
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
		<a href="/more" class="inline-flex min-h-11 items-center gap-2 text-primary-text hover:underline">
			<ArrowLeft aria-hidden="true" class="size-5" /> Back to More
		</a>
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Backup, restore and export
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Your device copy is the source of truth, so a backup file is how its records leave this device
		when you choose. Nothing here uploads anything: every export is a file you save or download on this device yourself, and
		restore reads only the file you pick. Workout history can also be imported from another app below.
	</p>

	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading backup and export" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-48 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-32 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading the records saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Records could not be read</Card.Title>
				<Card.Description class="text-base">
					Your records could not be read from this device, so no backup or export can be made yet.
					{errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
					<RotateCcw aria-hidden="true" /> Try reading again
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		{#if corruptCount > 0}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Some records are not in any export</Card.Title>
					<Card.Description class="text-base">
						{corruptCount} saved {corruptCount === 1 ? 'record' : 'records'} failed its check on
						this device and {corruptCount === 1 ? 'is' : 'are'} left out of backups, CSV and FIT
						exports. Those records were left untouched, nothing was deleted.
					</Card.Description>
				</Card.Header>
			</Card.Root>
		{/if}

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">ZIP backup</Card.Title>
				<Card.Description class="text-base">
					One ZIP with a manifest (schema version, export time, counts and a checksum per file)
					and one JSON file per record type. Deleted records are not included. Photos and videos
					are included only when you tick the box below.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<ul class="grid list-none gap-2 p-0 sm:grid-cols-2" aria-label="Records a backup would include">
					{#each entityCounts as entity (entity.name)}
						<li class="flex items-baseline justify-between gap-3 rounded-lg border border-border px-3 py-2">
							<span class="text-base">{entity.label}</span>
							<span class="text-base font-semibold tabular-nums">{entity.count}</span>
						</li>
					{/each}
					<li class="flex items-baseline justify-between gap-3 rounded-lg border border-border px-3 py-2">
						<span class="text-base">Photos and videos on this device</span>
						<span class="text-base font-semibold tabular-nums">{mediaCount}</span>
					</li>
				</ul>
				<p class="mt-3 text-base leading-relaxed text-muted-foreground">
					{totalRecords} {totalRecords === 1 ? 'record' : 'records'} in total. An empty backup is still a
					valid backup.
				</p>
				<div class="mt-4 flex min-h-11 items-center gap-3">
					<Checkbox
						id="backup-include-media"
						aria-labelledby="backup-include-media-label"
						checked={includeMedia}
						disabled={busy !== null}
						onCheckedChange={(checked) => (includeMedia = checked === true)}
						class="size-6 shrink-0"
					/>
					<Label for="backup-include-media" class="flex min-h-11 cursor-pointer items-center text-base">
						<span id="backup-include-media-label">Include photos and videos kept on this device</span>
					</Label>
				</div>
				<p class="mt-1 text-sm leading-snug text-muted-foreground">
					Off by default: media never leaves the device unless you tick this and export the
					backup yourself.
					{#if mediaCount > 0}
						Photos and videos on this device total {formatByteSize(mediaBytes)}.
					{/if}
				</p>
				{#if mediaOverLimit}
					<p
						role="alert"
						class="mt-2 rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-base text-destructive"
					>
						Photos and videos total {formatByteSize(mediaBytes)}, over the
						{formatByteSize(BACKUP_MAX_MEDIA_TOTAL_BYTES)} limit for one backup with media. Export
						the backup without media instead; a backup with media this large would not fit safely
						in memory on this device.
					</p>
				{/if}
				{#if backupError}
					<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{backupError}
					</p>
				{/if}
				{#if backupMessage}
					<p class="mt-3 text-base font-medium leading-relaxed text-accent-text">{backupMessage}</p>
				{/if}
				{#if busy === 'backup'}
					<p class="mt-3 text-base text-muted-foreground" aria-busy="true">Preparing the backup on this device…</p>
				{/if}
			</Card.Content>
			<Card.Footer>
				<Button type="button" disabled={busy !== null} onclick={() => void exportBackup()} class="min-h-11 w-full px-4 text-base sm:w-auto">
					<Download aria-hidden="true" /> {nativeExport ? 'Save backup (.zip)' : 'Download backup (.zip)'}
				</Button>
			</Card.Footer>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Restore from a backup</Card.Title>
				<Card.Description class="text-base">
					Kirifina checks the manifest version and every file checksum before touching anything on
					this device. You then see the counts and any conflicts, and nothing is written until you
					confirm. Records with an id already on this device are replaced by the backup versions;
					records the backup does not mention are kept. Media is restored only when the backup
					contains it.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<Label for="restore-file" class="text-base font-medium">Choose a Kirifina backup file</Label>
				<Input
					id="restore-file"
					type="file"
					accept=".zip,application/zip,application/x-zip-compressed"
					disabled={busy !== null}
					onchange={onRestoreFile}
					aria-invalid={restoreError !== null}
					aria-describedby={restoreError ? 'restore-file-error' : 'restore-file-hint'}
					class="mt-2 min-h-11 text-base md:text-base"
				/>
				{#if busy === 'restore-check'}
					<p class="mt-2 text-base text-muted-foreground" aria-busy="true">Checking the backup file on this device…</p>
				{:else}
					<p id="restore-file-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
						Only the .zip file from {nativeExport ? 'Save backup' : 'Download backup'} above is accepted.
					</p>
				{/if}
				{#if restoreError}
					<p id="restore-file-error" role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{restoreError}
					</p>
				{/if}
				{#if restoreMessage}
					<p class="mt-3 text-base font-medium leading-relaxed text-accent-text">{restoreMessage}</p>
				{/if}
				{#if restoreProgress !== null}
					<div class="mt-4">
						<Progress
							class="[&>[data-slot=progress-indicator]]:bg-chart-1"
							value={restorePercent}
							aria-label={'Restoring: ' + String(restoreProgress.done) + ' of ' + String(restoreProgress.total) + ' records'}
						/>
						<p class="mt-2 text-base text-muted-foreground" aria-busy="true">
							Restoring on this device: {restoreProgress.done} of {restoreProgress.total}…
						</p>
					</div>
				{/if}
			</Card.Content>
			{#if preview !== null}
				<Card.Content>
					<section aria-labelledby="restore-preview-heading">
						<h2 id="restore-preview-heading" tabindex="-1" class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Backup preview
						</h2>
						<p class="mt-2 text-base leading-relaxed text-muted-foreground">
							Exported {exportedAtLabel(preview.exportedAt)}, schema version {preview.schemaVersion}.
							{#if preview.includesMedia}
								This backup includes photo and video files ({preview.mediaCount}).
							{:else}
								This backup has no photo or video files, so media on this device stays as it is.
							{/if}
						</p>
						<ul class="mt-3 list-none space-y-2 p-0" aria-label="Records in this backup, per type">
							{#each preview.entities as entity (entity.name)}
								<li class="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border px-3 py-2">
									<span class="text-base">{entity.label}: <strong>{entity.count}</strong></span>
									{#if entity.conflicts > 0}
										<span class="text-sm font-medium text-destructive">
											{entity.conflicts} already on this device — will be replaced
										</span>
									{:else}
										<span class="text-sm text-muted-foreground">No conflicts</span>
									{/if}
								</li>
							{/each}
							{#if preview.mediaCount > 0}
								<li class="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border px-3 py-2">
									<span class="text-base">Photos and videos: <strong>{preview.mediaCount}</strong></span>
									{#if preview.mediaConflicts > 0}
										<span class="text-sm font-medium text-destructive">
											{preview.mediaConflicts} already on this device — will be replaced
										</span>
									{:else}
										<span class="text-sm text-muted-foreground">No conflicts</span>
									{/if}
								</li>
							{/if}
						</ul>
						<p class="mt-3 text-base leading-relaxed">
							{preview.totalRecords} records in this backup.
							{#if preview.totalConflicts > 0}
								{preview.totalConflicts} {preview.totalConflicts === 1 ? 'id already exists here' : 'ids already exist here'} and will be replaced by the backup version.
							{:else}
								No ids conflict with what is on this device.
							{/if}
						</p>
						{#if preview.danglingReferenceCount > 0}
							<div
								class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-3 py-2"
								role="alert"
							>
								<p class="text-base font-medium text-destructive">
									{preview.danglingReferenceCount}
									{preview.danglingReferenceCount === 1 ? 'reference' : 'references'} in this backup
									point at records or media that are neither in the backup nor on this device.
									Those records will be restored, but what they refer to will be missing — for
									example, a backup exported without media keeps photo and journal records whose
									files are not in it.
								</p>
								<ul class="mt-1 list-disc space-y-1 pl-6 text-sm leading-relaxed text-destructive">
									{#each preview.danglingReferences.slice(0, 20) as issue (issue.entity + issue.recordId + issue.field + issue.referencedId)}
										<li>{describeReferenceIssue(issue)}</li>
									{/each}
								</ul>
								{#if preview.danglingReferenceCount > 20}
									<p class="mt-1 text-sm text-destructive">
										…plus {preview.danglingReferenceCount - 20} more.
									</p>
								{/if}
							</div>
						{/if}
						<div class="mt-4 flex flex-col gap-3 sm:flex-row">
							<Button
								id="restore-backup-trigger"
								type="button"
								variant="destructive"
								disabled={busy !== null}
								onclick={() => (showRestoreConfirm = true)}
								class="min-h-11 w-full px-4 text-base sm:w-auto"
							>
								<FileUp aria-hidden="true" /> Restore this backup…
							</Button>
							<Button
								type="button"
								variant="outline"
								disabled={busy !== null}
								onclick={() => void cancelRestorePreview()}
								class="min-h-11 w-full px-4 text-base sm:w-auto"
							>
								Remove from restore
							</Button>
						</div>
					</section>
				</Card.Content>
			{/if}
			{#if report !== null}
				<Card.Content>
					<section aria-labelledby="restore-report-heading">
						<h2 id="restore-report-heading" tabindex="-1" class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Restore report
						</h2>
						<ul class="mt-3 list-none space-y-2 p-0" aria-label="Restore results per record type">
							{#each reportRows() as row (row.name)}
								<li class="rounded-lg border border-border px-3 py-2 text-base">
									{row.label}: {row.written} written
									{#if row.failed > 0}
										<span class="font-medium text-destructive">, {row.failed} not written</span>
									{/if}
								</li>
							{/each}
							{#if report.media.written > 0 || report.media.failed.length > 0}
								<li class="rounded-lg border border-border px-3 py-2 text-base">
									Photos and videos: {report.media.written} written
									{#if report.media.failed.length > 0}
										<span class="font-medium text-destructive">, {report.media.failed.length} not written</span>
									{/if}
								</li>
							{/if}
						</ul>
						{#if reportFailures().length > 0}
							<p class="mt-3 text-base font-medium text-destructive">Not written:</p>
							<ul class="mt-1 list-disc space-y-1 pl-6 text-base leading-relaxed text-destructive">
								{#each reportFailures() as line (line)}
									<li>{line}</li>
								{/each}
							</ul>
						{/if}
					</section>
				</Card.Content>
			{/if}
		</Card.Root>

		<ImportPanel
			catalogueEntries={catalogueEntries}
			existingCustomExercises={snapshot?.customExercises ?? []}
			onImported={() => void refreshSnapshot()}
		/>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">CSV export</Card.Title>
				<Card.Description class="text-base">
					One UTF-8 CSV per record type, header row first. {CSV_UNITS_NOTE}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<Label for="csv-entity" class="text-base font-medium">Record type</Label>
				<NativeSelect.Root
					id="csv-entity"
					bind:value={csvEntity}
					disabled={busy !== null}
					class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
				>
					{#each BACKUP_ENTITIES as entity (entity.name)}
						<NativeSelect.Option value={entity.name}>{entity.label}</NativeSelect.Option>
					{/each}
				</NativeSelect.Root>
				<p class="mt-3 break-words text-sm leading-relaxed text-muted-foreground">
					Columns for {backupEntityLabel(csvEntity)}: {csvHeaderText}
				</p>
				{#if csvError}
					<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{csvError}
					</p>
				{/if}
				{#if csvMessage}
					<p class="mt-3 text-base font-medium leading-relaxed text-accent-text">{csvMessage}</p>
				{/if}
				{#if busy === 'csv' || busy === 'csv-all'}
					<p class="mt-3 text-base text-muted-foreground" aria-busy="true">Preparing the CSV on this device…</p>
				{/if}
			</Card.Content>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button type="button" disabled={busy !== null} onclick={() => void exportCsv()} class="min-h-11 w-full px-4 text-base sm:flex-1">
					<Download aria-hidden="true" /> {nativeExport ? 'Save CSV' : 'Download CSV'}
				</Button>
				<Button type="button" variant="outline" disabled={busy !== null} onclick={() => void exportAllCsv()} class="min-h-11 w-full px-4 text-base sm:flex-1">
					<Download aria-hidden="true" /> {nativeExport ? 'Save all CSVs (.zip)' : 'Download all CSVs (.zip)'}
				</Button>
			</Card.Footer>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Strava FIT export</Card.Title>
				<Card.Description class="text-base">
					One FIT file per finished workout for Strava and other FIT readers. Completed sets become
					workout steps with the exercise name, reps or duration, and load in kilograms; the session
					carries the total time.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if finished.length === 0}
					<p class="text-base leading-relaxed text-muted-foreground">
						No finished workouts yet. Finish a workout in Train first, then its FIT file can be
						saved here.
					</p>
				{:else}
					<Label for="fit-workout" class="text-base font-medium">Finished workout</Label>
					<NativeSelect.Root
						id="fit-workout"
						bind:value={fitWorkoutId}
						disabled={busy !== null}
						class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
					>
						{#each finished as workout (workout.id)}
							<NativeSelect.Option value={workout.id}>{workoutOptionLabel(workout)}</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
				{/if}
				{#if fitError}
					<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{fitError}
					</p>
				{/if}
				{#if fitMessage}
					<p class="mt-3 text-base font-medium leading-relaxed text-accent-text">{fitMessage}</p>
				{/if}
				{#if busy === 'fit' || busy === 'fit-all'}
					<p class="mt-3 text-base text-muted-foreground" aria-busy="true">Preparing the FIT file on this device…</p>
				{/if}
			</Card.Content>
			{#if finished.length > 0}
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button type="button" disabled={busy !== null} onclick={() => void exportFit()} class="min-h-11 w-full px-4 text-base sm:flex-1">
						<Download aria-hidden="true" /> {nativeExport ? 'Save FIT' : 'Download FIT'}
					</Button>
					<Button type="button" variant="outline" disabled={busy !== null} onclick={() => void exportAllFit()} class="min-h-11 w-full px-4 text-base sm:flex-1">
						<Download aria-hidden="true" /> {nativeExport ? 'Save all FIT (.zip)' : 'Download all FIT (.zip)'}
					</Button>
				</Card.Footer>
			{/if}
		</Card.Root>

		<DangerZone
			recordCount={totalRecords}
			mediaCount={mediaCount}
			restTimerKeyCount={restKeyCount}
			corruptCount={corruptCount}
			disabled={busy !== null}
			onPurged={() => void afterPurge()}
		/>
	{/if}
</div>

<AlertDialog.Root bind:open={showRestoreConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-device-restore')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const trigger = document.getElementById('restore-backup-trigger');
			if (trigger === null) return;
			event.preventDefault();
			trigger.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Restore this backup?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if preview !== null}
					{preview.totalRecords} records will be written on this device.
					{#if preview.totalConflicts > 0}
						{preview.totalConflicts} {preview.totalConflicts === 1 ? 'record already here will be replaced' : 'records already here will be replaced'} by the backup version.
					{/if}
					Records that are not in the backup are kept. This cannot be undone, so keep the backup file.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-device-restore" variant="outline" class="min-h-11 px-5 text-base">Keep this device as it is</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" class="min-h-11 px-5 text-base" onclick={() => void confirmRestore()}>
				Restore backup
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

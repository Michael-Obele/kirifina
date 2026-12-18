<script lang="ts">
	import { tick } from 'svelte';
	import { FileUp, Info, X } from '@lucide/svelte';
	import type { CustomExercise, ExerciseCatalogueEntry } from '@kirifina/shared';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { commitImport, previewImportConflicts } from './import-store';
	import { detectImportAdapter, getImportAdapter, IMPORT_ADAPTERS } from './registry';
	import type { ImportApplyReport } from './apply';
	import type {
		ImportContext,
		ParseResult,
		WeightUnitDefault
	} from './types';

	/**
	 * Import panel for /more/data (M5-T1). Flow per file: pick local
	 * files (several at once), source auto-detected with a manual
	 * override, dry-run preview (counts, first workouts, skipped rows,
	 * id conflicts), an explicit confirm dialog, then a per-file
	 * report. Nothing is written before the confirm, and no file ever
	 * leaves the device: there is no network path in this component.
	 * Adapters verified against a real export are labelled as such;
	 * the rest stay labelled unverified until one is checked.
	 */
	type ImportPanelProps = {
		catalogueEntries: ExerciseCatalogueEntry[];
		existingCustomExercises: CustomExercise[];
		onImported: () => void;
	};

	interface PendingImport {
		key: string;
		fileName: string;
		text: string;
		adapterId: string;
		detectedId: string | null;
		result: ParseResult | null;
		error: string | null;
		conflicts: number | null;
		applyReport: ImportApplyReport | null;
		done: boolean;
	}

	let { catalogueEntries, existingCustomExercises, onImported }: ImportPanelProps = $props();

	let pending = $state.raw<PendingImport[]>([]);
	let weightUnit = $state<WeightUnitDefault>('kg');
	let busyKey = $state<string | null>(null);
	let confirmOpen = $state(false);
	let confirmKey = $state<string | null>(null);
	let announcement = $state('');
	let sequence = 0;

	const confirmItem = $derived(pending.find((item) => item.key === confirmKey) ?? null);
	const SKIPPED_SHOWN = 20;

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	function makeContext(unit: WeightUnitDefault): ImportContext {
		const now = new Date();
		return {
			catalogue: catalogueEntries,
			existingCustomExercises,
			weightUnitDefault: unit,
			today: now.toISOString().slice(0, 10),
			nowIso: now.toISOString()
		};
	}

	function updateItem(key: string, patch: Partial<PendingImport>): void {
		pending = pending.map((item) => (item.key === key ? { ...item, ...patch } : item));
	}

	async function refreshItem(key: string, adapterId: string, unit: WeightUnitDefault): Promise<void> {
		const item = pending.find((candidate) => candidate.key === key);
		if (item === undefined || item.done || busyKey !== null) return;
		busyKey = key;
		try {
			const adapter =
				adapterId !== ''
					? getImportAdapter(adapterId)
					: detectImportAdapter({ name: item.fileName, text: item.text });
			if (adapter === null || adapter === undefined) {
				updateItem(key, {
					adapterId: '',
					result: null,
					error:
						'Kirifina could not tell which app exported this file. Choose the source below, or check that the file is a CSV export from one of the supported apps.',
					conflicts: null
				});
				return;
			}
			const result = adapter.parse({ name: item.fileName, text: item.text }, makeContext(unit));
			const conflicts = await previewImportConflicts(result.records);
			updateItem(key, {
				adapterId: adapter.id,
				detectedId: item.detectedId,
				result,
				error: null,
				conflicts
			});
			announcement =
				item.fileName + ' checked as ' + adapter.label + ': ' + String(result.report.workouts) +
				' workouts and ' + String(result.report.sets) + ' sets ready to review.';
		} catch (cause) {
			updateItem(key, {
				result: null,
				error: 'This file could not be read as the chosen source. ' + describeCause(cause),
				conflicts: null
			});
		} finally {
			busyKey = null;
		}
	}

	async function onFiles(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (files.length === 0 || busyKey !== null) return;
		const added: PendingImport[] = [];
		for (const file of files) {
			sequence += 1;
			const text = await file.text();
			const detected = detectImportAdapter({ name: file.name, text });
			added.push({
				key: 'import-' + String(sequence) + '-' + file.name,
				fileName: file.name,
				text,
				adapterId: detected?.id ?? '',
				detectedId: detected?.id ?? null,
				result: null,
				error: null,
				conflicts: null,
				applyReport: null,
				done: false
			});
		}
		pending = [...pending, ...added];
		for (const item of added) {
			await refreshItem(item.key, item.adapterId, weightUnit);
		}
	}

	async function changeAdapter(key: string, event: Event): Promise<void> {
		const select = event.currentTarget as HTMLSelectElement;
		const item = pending.find((candidate) => candidate.key === key);
		if (item === undefined || item.done) return;
		updateItem(key, { adapterId: select.value, result: null, error: null, conflicts: null });
		pending = pending.map((candidate) =>
			candidate.key === key ? { ...candidate, adapterId: select.value, result: null, error: null, conflicts: null } : candidate
		);
		await refreshItem(key, select.value, weightUnit);
	}

	async function changeWeightUnit(event: Event): Promise<void> {
		const select = event.currentTarget as HTMLSelectElement;
		const unit: WeightUnitDefault = select.value === 'lb' ? 'lb' : 'kg';
		weightUnit = unit;
		const ready = pending.filter((item) => !item.done);
		for (const item of ready) {
			await refreshItem(item.key, item.adapterId, unit);
		}
	}

	async function removeItem(key: string): Promise<void> {
		if (busyKey !== null) return;
		pending = pending.filter((item) => item.key !== key);
		await tick();
		document.getElementById('import-files')?.focus();
	}

	function askConfirm(key: string): void {
		confirmKey = key;
		confirmOpen = true;
	}

	async function commitConfirmed(): Promise<void> {
		const item = confirmItem;
		confirmOpen = false;
		if (item === null || item.result === null || item.done || busyKey !== null) return;
		const result = item.result;
		busyKey = item.key;
		try {
			const report = await commitImport(result.records);
			const failureCount = report.failures.length + report.skipped.length;
			if (failureCount > 0) {
				// Not done: keep this file importable so the user can
				// retry, and say plainly that the import finished with
				// failures instead of announcing a clean import.
				const message =
					item.fileName +
					' import finished with ' +
					String(report.failures.length) +
					' failed and ' +
					String(report.skipped.length) +
					' skipped record(s) out of ' +
					String(
						report.written.workouts + report.written.sets + report.written.customExercises
					) +
					' written. The report below lists them. Fix the cause and use Import again to retry this file.';
				updateItem(item.key, { applyReport: report, done: false, error: message });
				announcement = message;
			} else {
				updateItem(item.key, { applyReport: report, done: true, error: null });
				announcement =
					item.fileName + ' imported: ' + String(report.written.workouts) + ' workouts, ' +
					String(report.written.sets) + ' sets written.';
			}
			onImported();
		} catch (cause) {
			updateItem(item.key, {
				error: 'Import stopped early. ' + describeCause(cause)
			});
		} finally {
			busyKey = null;
		}
	}

	function adapterLabel(id: string): string {
		return getImportAdapter(id)?.label ?? id;
	}

	function detectedNote(item: PendingImport): string {
		if (item.detectedId === null) return 'Source not detected — choose it below.';
		if (item.adapterId === item.detectedId) return 'Detected as ' + adapterLabel(item.detectedId) + '.';
		return 'Detected as ' + adapterLabel(item.detectedId) + '; showing the source you chose.';
	}

	function skippedShown(item: PendingImport): ParseResult['report']['skipped'] {
		if (item.result === null) return [];
		return item.result.report.skipped.slice(0, SKIPPED_SHOWN);
	}
</script>

<Card.Root class="mt-6 w-full">
	<Card.Header>
		<Card.Title class="font-heading text-2xl uppercase tracking-wide">Import workout history</Card.Title>
		<Card.Description class="text-base">
			Bring workouts over from another app. The file is read on this device only — nothing is
			uploaded — and nothing is written until you confirm the preview. Imports always create new
			workouts; a record whose id already exists here is imported as a new record tied to its
			source, never overwritten. Sources verified against a real export say so; the rest are
			labelled unverified until a real file from that app has been checked (see the note on
			each file below).
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<p class="text-base leading-relaxed text-muted-foreground">
			Supported exports: Hevy, Strong, Lyfta, Liftosaur (history CSV), JEFIT, StrongLifts,
			FitNotes, and openGym through its CSV mapping below.
		</p>

		<div class="mt-4">
			<Label for="import-weight-unit" class="text-base font-medium">
				Weight unit for files that carry none
			</Label>
			<NativeSelect.Root
				id="import-weight-unit"
				value={weightUnit}
				disabled={busyKey !== null}
				onchange={(event) => void changeWeightUnit(event)}
				class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
			>
				<NativeSelect.Option value="kg">Kilograms (kg)</NativeSelect.Option>
				<NativeSelect.Option value="lb">Pounds (lb)</NativeSelect.Option>
			</NativeSelect.Root>
			<p class="mt-2 text-sm leading-snug text-muted-foreground">
				JEFIT, plain-Weight Strong and plain Lyfta files name no unit. Files that do name one
				(a kg/lb column or a unit column) always use their own unit instead.
			</p>
		</div>

		<Label for="import-files" class="mt-4 text-base font-medium">Choose export files</Label>
		<Input
			id="import-files"
			type="file"
			multiple
			accept=".csv,.json,text/csv,application/json"
			disabled={busyKey !== null}
			onchange={(event) => void onFiles(event)}
			class="mt-2 min-h-11 text-base md:text-base"
		/>
		<p class="mt-2 text-sm leading-snug text-muted-foreground">
			You can pick several files at once. Each file is previewed on its own before anything is
			written.
		</p>

		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

		{#if busyKey !== null}
			<p class="mt-3 text-base text-muted-foreground" aria-busy="true">
				Working on the chosen file on this device…
			</p>
		{/if}

		{#if pending.length === 0}
			<p class="mt-4 text-base leading-relaxed text-muted-foreground">
				No files chosen yet. Export your history as a CSV from the old app, then pick it here.
			</p>
		{/if}

		<div class="mt-4 space-y-4">
			{#each pending as item (item.key)}
				<section
					aria-label={'Import file ' + item.fileName}
					class="rounded-lg border border-border p-4"
				>
					<div class="flex items-start justify-between gap-3">
						<h2 class="min-w-0 break-words text-base font-semibold">{item.fileName}</h2>
						{#if !item.done}
							<Button
								type="button"
								variant="ghost"
								disabled={busyKey !== null}
								onclick={() => void removeItem(item.key)}
								aria-label={'Remove ' + item.fileName + ' from the list'}
								class="min-h-11 min-w-11 shrink-0 px-2"
							>
								<X aria-hidden="true" />
							</Button>
						{/if}
					</div>

					<Label for={'import-source-' + item.key} class="mt-2 text-base font-medium">Source app</Label>
					<NativeSelect.Root
						id={'import-source-' + item.key}
						value={item.adapterId}
						disabled={busyKey !== null || item.done}
						onchange={(event) => void changeAdapter(item.key, event)}
						class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
					>
						<NativeSelect.Option value="">Auto-detect</NativeSelect.Option>
						{#each IMPORT_ADAPTERS as adapter (adapter.id)}
							<NativeSelect.Option value={adapter.id}>
								{adapter.label}{adapter.verifiedAgainstRealExport ? '' : ' (unverified against a real export)'}
							</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
					<p class="mt-2 text-sm leading-snug text-muted-foreground">{detectedNote(item)}</p>

					{#if item.adapterId === 'opengym'}
						<p class="mt-3 rounded-lg border border-border bg-muted px-3 py-2 text-sm leading-relaxed">
							{getImportAdapter('opengym')?.instructions ?? ''}
						</p>
					{/if}

					{#if item.error}
						<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
							{item.error}
						</p>
					{/if}

					{#if item.result !== null}
						<p class="mt-3 flex flex-wrap items-center gap-2 text-base">
							{#if item.result.report.verifiedAgainstRealExport}
								<Badge variant="outline" class="h-auto px-2 py-1 text-sm">
									<Info aria-hidden="true" /> Verified against a real export
								</Badge>
								<span class="text-muted-foreground">
									{item.result.report.label} was checked against a real export file from that app.
								</span>
							{:else}
								<Badge variant="outline" class="h-auto px-2 py-1 text-sm">
									<Info aria-hidden="true" /> Unverified against a real export
								</Badge>
								<span class="text-muted-foreground">
									{item.result.report.label} is tested against a synthetic file built from its
									documented export shape only.
								</span>
							{/if}
						</p>

						<ul class="mt-3 list-none space-y-2 p-0" aria-label={'Preview counts for ' + item.fileName}>
							<li class="rounded-lg border border-border px-3 py-2 text-base">
								{item.result.report.workouts} {item.result.report.workouts === 1 ? 'workout' : 'workouts'},
								{item.result.report.sets} {item.result.report.sets === 1 ? 'set' : 'sets'},
								{item.result.report.customExercises} new custom {item.result.report.customExercises === 1 ? 'exercise' : 'exercises'}
							</li>
							<li class="rounded-lg border border-border px-3 py-2 text-base">
								{#if item.conflicts === null}
									Checking for records already on this device…
								{:else if item.conflicts > 0}
									{item.conflicts} {item.conflicts === 1 ? 'record id already exists' : 'record ids already exist'} here —
									those will be imported as new records tied to {item.result.report.label}, not overwritten.
								{:else}
									No ids conflict with what is on this device.
								{/if}
							</li>
							{#if item.result.report.skipped.length > 0}
								<li class="rounded-lg border border-border px-3 py-2 text-base">
									{item.result.report.skipped.length} {item.result.report.skipped.length === 1 ? 'row' : 'rows'} will be skipped (listed below).
								</li>
							{/if}
						</ul>

						{#if item.result.report.notes.length > 0}
							<ul class="mt-3 list-disc space-y-1 pl-6 text-base leading-relaxed text-muted-foreground" aria-label="Notes about this file">
								{#each item.result.report.notes as note (note)}
									<li>{note}</li>
								{/each}
							</ul>
						{/if}

						{#if item.result.specimens.length > 0}
							<h3 class="mt-4 text-base font-semibold">First workouts in this file</h3>
							<ul class="mt-2 list-none space-y-2 p-0" aria-label="Sample workouts from the preview">
								{#each item.result.specimens as specimen (specimen.date + specimen.title + specimen.setCount)}
									<li class="rounded-lg border border-border px-3 py-2 text-base">
										{specimen.date} — {specimen.title}: {specimen.exerciseCount}
										{specimen.exerciseCount === 1 ? 'exercise' : 'exercises'}, {specimen.setCount}
										{specimen.setCount === 1 ? 'set' : 'sets'}
									</li>
								{/each}
							</ul>
						{/if}

						{#if item.result.report.skipped.length > 0}
							<h3 class="mt-4 text-base font-semibold">
								Skipped rows (showing {skippedShown(item).length} of {item.result.report.skipped.length})
							</h3>
							<ul class="mt-2 list-disc space-y-1 pl-6 text-base leading-relaxed text-muted-foreground">
								{#each skippedShown(item) as skipped (String(skipped.row) + skipped.reason)}
									<li>Row {skipped.row}: {skipped.reason}</li>
								{/each}
							</ul>
						{/if}

						{#if !item.done}
							<Button
								type="button"
								disabled={busyKey !== null || item.result.report.imported === 0}
								aria-label={(item.applyReport !== null &&
								(item.applyReport.failures.length > 0 || item.applyReport.skipped.length > 0)
									? 'Retry importing '
									: 'Import ') +
									item.fileName +
									'…'}
								onclick={() => askConfirm(item.key)}
								class="mt-4 min-h-11 w-full px-4 text-base sm:w-auto"
							>
								<FileUp aria-hidden="true" />
							{item.applyReport !== null &&
							(item.applyReport.failures.length > 0 || item.applyReport.skipped.length > 0)
								? 'Retry importing this file…'
								: 'Import this file…'}
							</Button>
							{#if item.result.report.imported === 0}
								<p class="mt-2 text-sm leading-snug text-muted-foreground">
									Nothing in this file can be imported, so there is nothing to confirm.
								</p>
							{/if}
						{/if}
					{/if}

					{#if item.applyReport !== null}
						<section aria-labelledby={'import-report-' + item.key} class="mt-4">
							<h3 id={'import-report-' + item.key} class="text-base font-semibold">Import report</h3>
							<p class="mt-2 text-base leading-relaxed">
								Written: {item.applyReport.written.workouts}
								{item.applyReport.written.workouts === 1 ? 'workout' : 'workouts'},
								{item.applyReport.written.sets} {item.applyReport.written.sets === 1 ? 'set' : 'sets'},
								{item.applyReport.written.customExercises} custom
								{item.applyReport.written.customExercises === 1 ? 'exercise' : 'exercises'}.
								{#if item.applyReport.remappedIds > 0}
									{item.applyReport.remappedIds} colliding {item.applyReport.remappedIds === 1 ? 'record was' : 'records were'} written as new records instead of overwriting.
								{/if}
								{#if item.applyReport.reusedCustomExercises > 0}
									{item.applyReport.reusedCustomExercises} existing custom exercise reused.
								{/if}
							</p>
							{#if item.applyReport.failures.length > 0}
								<p class="mt-2 text-base font-medium text-destructive">Not written:</p>
								<ul class="mt-1 list-disc space-y-1 pl-6 text-base leading-relaxed text-destructive">
									{#each item.applyReport.failures as failure (failure.entity + failure.id)}
										<li>{failure.entity} {failure.id}: {failure.reason}</li>
									{/each}
								</ul>
							{/if}
							{#if item.applyReport.skipped.length > 0}
								<p class="mt-2 text-base font-medium text-destructive">Skipped while writing:</p>
								<ul class="mt-1 list-disc space-y-1 pl-6 text-base leading-relaxed text-destructive">
									{#each item.applyReport.skipped as skipped (String(skipped.row) + skipped.reason)}
										<li>Row {skipped.row}: {skipped.reason}</li>
									{/each}
								</ul>
							{/if}
						</section>
					{/if}
				</section>
			{/each}
		</div>
	</Card.Content>
</Card.Root>

<AlertDialog.Root bind:open={confirmOpen}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-import')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Import this file?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if confirmItem !== null && confirmItem.result !== null}
					{confirmItem.result.report.workouts}
					{confirmItem.result.report.workouts === 1 ? 'workout' : 'workouts'} and
					{confirmItem.result.report.sets} {confirmItem.result.report.sets === 1 ? 'set' : 'sets'}
					from {confirmItem.fileName} will be written on this device as new records.
					{#if (confirmItem.conflicts ?? 0) > 0}
						{confirmItem.conflicts} {confirmItem.conflicts === 1 ? 'record id already exists here and will become' : 'record ids already exist here and will become'} a new record tied to {confirmItem.result.report.label} instead of overwriting.
					{/if}
					Records the file does not mention are kept. Importing the same file again creates new copies with new ids.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-import" variant="outline" class="min-h-11 px-5 text-base">Not yet</AlertDialog.Cancel>
			<AlertDialog.Action class="min-h-11 px-5 text-base" onclick={() => void commitConfirmed()}>
				Import now
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
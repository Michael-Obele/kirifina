<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { ArrowLeft, NotebookPen, Pencil, Plus, RotateCcw, Trash } from '@lucide/svelte';
	import type { JournalEntry } from '@kirifina/shared';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { journalEntries as journalEntriesRepo } from '#lib/data/repository.ts';
	import {
		buildEditedJournalEntry,
		buildJournalEntry,
		freshMeta,
		groupJournalByDate,
		localDateString,
		validateJournalInput,
		type JournalFieldErrors
	} from '$lib/body/body';
	import { localMedia, type MediaBlobRecord } from '$lib/body/media-store';
	import {
		MAX_JOURNAL_VIDEO_BYTES,
		MAX_JOURNAL_VIDEO_DURATION_SEC,
		journalVideoDurationError,
		journalVideoFileError,
		makeMediaRecord,
		photoFileError,
		probeVideoFile,
		processProgressPhoto,
		type VideoMetadata
	} from '$lib/body/media';

	type JournalStatus = 'loading' | 'ready' | 'error';

	let status = $state<JournalStatus>('loading');
	let entries = $state.raw<JournalEntry[]>([]);
	let mediaById = $state.raw<Record<string, MediaBlobRecord>>({});
	let mediaUrls = $state.raw<Record<string, string>>({});
	let corruptRowCount = $state(0);
	let errorMessage = $state<string | null>(null);
	let reloadCount = $state(0);
	let loadGeneration = 0;
	// The file whose video probe is currently in flight (not reactive).
	// A probe may only apply its result while it still owns this identity:
	// a newer selection replaces it and a cancellation clears it, so a
	// slow first probe can never overwrite either.
	let pendingVideoProbeFile: File | null = null;

	let formDate = $state(localDateString());
	let formText = $state('');
	let newPhotoFile = $state<File | null>(null);
	let newVideoFile = $state<File | null>(null);
	let newVideoMeta = $state<VideoMetadata | null>(null);
	let removePhoto = $state(false);
	let removeVideo = $state(false);
	let fieldErrors = $state<JournalFieldErrors>({});
	let editingId = $state<string | null>(null);
	let saving = $state(false);
	let saveError = $state<string | null>(null);
	let announcement = $state('');

	let pendingDeleteEntry = $state<JournalEntry | null>(null);
	let showDeleteConfirm = $state(false);
	let deleteError = $state<string | null>(null);
	let deletingEntry = $state(false);
	// Set when a delete succeeds so the dialog's close moves focus to the
	// Entries heading instead of restoring it to the Delete button.
	let focusEntriesAfterDelete = false;

	const groups = $derived(groupJournalByDate(entries));
	const editing = $derived(editingId !== null);
	const editingEntry = $derived(entries.find((entry) => entry.id === editingId) ?? null);

	function revokeUrls(urls: Record<string, string>): void {
		for (const url of Object.values(urls)) URL.revokeObjectURL(url);
	}

	onDestroy(() => {
		// Invalidate an in-flight load so it cannot create object URLs
		// after this component is gone and leak them.
		loadGeneration += 1;
		revokeUrls(mediaUrls);
	});

	async function loadJournal(initial: boolean): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		if (initial) status = 'loading';
		errorMessage = null;
		try {
			const [journalResult, mediaResult] = await Promise.all([
				journalEntriesRepo.list(),
				localMedia.list()
			]);
			if (!isCurrent()) return;
			corruptRowCount = journalResult.corrupt.length + mediaResult.corruptCount;
			entries = journalResult.records;
			const journalMedia = mediaResult.records.filter(
				(record) => record.mediaKind === 'journal-photo' || record.mediaKind === 'journal-video'
			);
			revokeUrls(mediaUrls);
			const nextUrls: Record<string, string> = {};
			const nextById: Record<string, MediaBlobRecord> = {};
			for (const record of journalMedia) {
				nextById[record.id] = record;
				nextUrls[record.id] = URL.createObjectURL(record.blob);
			}
			mediaById = nextById;
			mediaUrls = nextUrls;
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadJournal(true);
	});

	function formattedDate(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	async function focusTextField(): Promise<void> {
		await tick();
		document.getElementById('journal-text')?.focus();
	}

	function resetFileInputs(): void {
		const photoInput = document.getElementById('journal-photo-input') as HTMLInputElement | null;
		const videoInput = document.getElementById('journal-video-input') as HTMLInputElement | null;
		if (photoInput !== null) photoInput.value = '';
		if (videoInput !== null) videoInput.value = '';
	}

	function cancelEdit(): void {
		editingId = null;
		formDate = localDateString();
		formText = '';
		newPhotoFile = null;
		newVideoFile = null;
		pendingVideoProbeFile = null;
		newVideoMeta = null;
		removePhoto = false;
		removeVideo = false;
		fieldErrors = {};
		saveError = null;
		resetFileInputs();
	}

	function startEdit(entry: JournalEntry): void {
		editingId = entry.id;
		formDate = entry.date;
		formText = entry.text;
		newPhotoFile = null;
		newVideoFile = null;
		pendingVideoProbeFile = null;
		newVideoMeta = null;
		removePhoto = false;
		removeVideo = false;
		fieldErrors = {};
		saveError = null;
		resetFileInputs();
		void focusTextField();
	}

	function onPhotoFile(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		const fileError = file === null ? null : photoFileError(file);
		if (fileError !== null) {
			newPhotoFile = null;
			input.value = '';
			fieldErrors = { ...fieldErrors, photo: fileError };
			return;
		}
		newPhotoFile = file;
		fieldErrors = { ...fieldErrors, photo: undefined };
	}

	async function onVideoFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		pendingVideoProbeFile = file;
		newVideoMeta = null;
		if (file === null) {
			newVideoFile = null;
			fieldErrors = { ...fieldErrors, video: undefined };
			return;
		}
		const fileError = journalVideoFileError(file);
		if (fileError !== null) {
			pendingVideoProbeFile = null;
			newVideoFile = null;
			input.value = '';
			fieldErrors = { ...fieldErrors, video: fileError };
			return;
		}
		try {
			const meta = await probeVideoFile(file);
			// Guard by selected-file identity: a newer selection (or a
			// cancellation in cancelEdit/startEdit) replaced this probe
			// while it was in flight, so its result must not overwrite
			// the newer selection, clear the file input, or set errors.
			if (pendingVideoProbeFile !== file) return;
			pendingVideoProbeFile = null;
			const durationError = journalVideoDurationError(meta.durationSec);
			if (durationError !== null) {
				newVideoFile = null;
				input.value = '';
				fieldErrors = { ...fieldErrors, video: durationError };
				return;
			}
			newVideoFile = file;
			newVideoMeta = meta;
			fieldErrors = { ...fieldErrors, video: undefined };
		} catch (cause) {
			if (pendingVideoProbeFile !== file) return;
			pendingVideoProbeFile = null;
			newVideoFile = null;
			input.value = '';
			fieldErrors = {
				...fieldErrors,
				video: 'That video could not be read. ' + (cause instanceof Error ? cause.message : String(cause))
			};
		}
	}

	async function onSubmit(event: Event): Promise<void> {
		event.preventDefault();
		if (saving) return;
		let probedVideoMeta: VideoMetadata | null = newVideoMeta;
		if (newVideoFile !== null) {
			const fileError = journalVideoFileError(newVideoFile);
			if (fileError !== null) {
				fieldErrors = { ...fieldErrors, video: fileError };
				return;
			}
			try {
				probedVideoMeta = await probeVideoFile(newVideoFile);
			} catch (cause) {
				fieldErrors = {
					...fieldErrors,
					video: 'That video could not be read. ' + (cause instanceof Error ? cause.message : String(cause))
				};
				return;
			}
			const durationError = journalVideoDurationError(probedVideoMeta.durationSec);
			if (durationError !== null) {
				fieldErrors = { ...fieldErrors, video: durationError };
				return;
			}
		}
		// Photo and video refs are local media ids until new files are stored.
		const keptPhotoId =
			editingEntry !== null && !removePhoto ? editingEntry.photoId : null;
		const keptVideoRef =
			editingEntry !== null && !removeVideo ? editingEntry.videoRef : null;
		const checked = validateJournalInput({
			date: formDate,
			text: formText,
			photoId: keptPhotoId,
			videoRef: keptVideoRef
		});
		if (!checked.success) {
			fieldErrors = checked.errors;
			saveError = null;
			return;
		}
		fieldErrors = {};
		saveError = null;
		saving = true;
		const createdMediaIds: string[] = [];
		try {
			const nowIso = new Date().toISOString();
			let photoId = checked.data.photoId;
			if (newPhotoFile !== null) {
				const processed = await processProgressPhoto(newPhotoFile);
				photoId = crypto.randomUUID();
				await localMedia.put(
					makeMediaRecord(photoId, 'journal-photo', processed.blob, nowIso, processed)
				);
				createdMediaIds.push(photoId);
			}
			let videoRef = checked.data.videoRef;
			if (newVideoFile !== null) {
				videoRef = crypto.randomUUID();
				// Stored as the original file: browsers cannot strip embedded
				// video metadata without re-encoding, so the form warns that
				// camera metadata (location, recording date) is retained.
				await localMedia.put(
					makeMediaRecord(videoRef, 'journal-video', newVideoFile, nowIso, {
						width: probedVideoMeta?.width ?? null,
						height: probedVideoMeta?.height ?? null
					})
				);
				createdMediaIds.push(videoRef);
			}
			let savedText = '';
			if (editingId !== null && editingEntry !== null) {
				const built = buildEditedJournalEntry(
					editingEntry,
					{ date: checked.data.date, text: checked.data.text, photoId, videoRef },
					nowIso
				);
				if (!built.success) {
					fieldErrors = built.errors;
					for (const id of createdMediaIds) await localMedia.delete(id).catch(() => undefined);
					return;
				}
				await journalEntriesRepo.put(built.data);
				savedText = 'Journal entry updated.';
				// The save landed: local blobs the entry no longer points at go away.
				const staleIds = [editingEntry.photoId, editingEntry.videoRef].filter(
					(id): id is string => id !== null && id !== photoId && id !== videoRef
				);
				for (const id of staleIds) await localMedia.delete(id).catch(() => undefined);
			} else {
				const built = buildJournalEntry(
					{ date: checked.data.date, text: checked.data.text, photoId, videoRef },
					freshMeta(crypto.randomUUID(), nowIso)
				);
				if (!built.success) {
					fieldErrors = built.errors;
					for (const id of createdMediaIds) await localMedia.delete(id).catch(() => undefined);
					return;
				}
				await journalEntriesRepo.put(built.data);
				savedText = 'Journal entry saved for ' + formattedDate(built.data.date) + '.';
			}
			announcement = savedText;
			cancelEdit();
			await loadJournal(false);
			void focusTextField();
		} catch (cause) {
			for (const id of createdMediaIds) await localMedia.delete(id).catch(() => undefined);
			saveError =
				'That entry could not be saved on this device. Your words are still in the form. ' +
				describeCause(cause);
		} finally {
			saving = false;
		}
	}

	function askDelete(entry: JournalEntry): void {
		pendingDeleteEntry = entry;
		deleteError = null;
		showDeleteConfirm = true;
	}

	async function confirmDelete(): Promise<void> {
		const entry = pendingDeleteEntry;
		if (entry === null || deletingEntry) return;
		deletingEntry = true;
		deleteError = null;
		try {
			await journalEntriesRepo.delete(entry.id);
			for (const id of [entry.photoId, entry.videoRef]) {
				if (id !== null) await localMedia.delete(id).catch(() => undefined);
			}
			if (editingId === entry.id) cancelEdit();
			announcement = 'Journal entry from ' + formattedDate(entry.date) + ' deleted.';
			pendingDeleteEntry = null;
			focusEntriesAfterDelete = true;
			showDeleteConfirm = false;
			await loadJournal(false);
		} catch (cause) {
			deleteError =
				'That entry could not be deleted on this device. ' + describeCause(cause);
		} finally {
			deletingEntry = false;
		}
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
		<a href="/more" class="inline-flex min-h-11 items-center gap-2 text-primary-text hover:underline">
			<ArrowLeft aria-hidden="true" class="size-5" /> Back to More
		</a>
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Journal
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		A few words about training and the day. Entries, photos and videos stay on this device only,
		online or off.
	</p>

	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading journal" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-48 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading journal entries saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Journal could not be read</Card.Title>
				<Card.Description class="text-base">
					Your journal entries could not be read from this device. {errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
					<RotateCcw aria-hidden="true" /> Try reading again
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		{#if corruptRowCount > 0}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Some saved entries could not be read</Card.Title>
					<Card.Description class="text-base">
						{corruptRowCount} saved {corruptRowCount === 1 ? 'record' : 'records'} failed its
						check and {corruptRowCount === 1 ? 'is' : 'are'} not shown here. Those records were
						left untouched on this device, nothing was deleted. Try reading again.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
						<RotateCcw aria-hidden="true" /> Try reading again
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					{editing ? 'Edit entry' : 'Write an entry'}
				</Card.Title>
				<Card.Description class="text-base">
					Date and words are required. A photo or a short video is optional and stays on this
					device.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<form onsubmit={onSubmit} novalidate>
					<div class="grid gap-4">
						<div class="date-field max-w-xs">
							<Label for="journal-date" class="text-base font-medium">Date</Label>
							<Input
								id="journal-date"
								type="date"
								bind:value={formDate}
								disabled={saving}
								aria-invalid={fieldErrors.date !== undefined}
								aria-describedby={fieldErrors.date ? 'journal-date-error' : undefined}
								class="mt-2 min-h-11 text-base tabular-nums md:text-base"
							/>
							{#if fieldErrors.date}
								<p id="journal-date-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.date}</p>
							{/if}
						</div>
						<div>
							<Label for="journal-text" class="text-base font-medium">Today's note</Label>
							<Textarea
								id="journal-text"
								bind:value={formText}
								disabled={saving}
								rows={4}
								placeholder="How did training feel today? Anything to remember for next time?"
								aria-invalid={fieldErrors.text !== undefined}
								aria-describedby={fieldErrors.text ? 'journal-text-error' : 'journal-text-hint'}
								class="mt-2 min-h-11 text-base md:text-base"
							/>
							{#if fieldErrors.text}
								<p id="journal-text-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.text}</p>
							{:else}
								<p id="journal-text-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
									Saved on this device straight away, no connection needed.
								</p>
							{/if}
						</div>

						{#if editingEntry !== null && editingEntry.photoId !== null && !removePhoto && newPhotoFile === null}
							<div>
								<p class="text-base font-medium">Photo on this entry</p>
								{#if mediaUrls[editingEntry.photoId]}
									<img
										src={mediaUrls[editingEntry.photoId]}
										alt={'Photo attached to the entry from ' + formattedDate(editingEntry.date)}
										class="mt-2 max-h-48 w-full max-w-xs rounded-lg border border-border object-cover"
									/>
								{/if}
								<Button
									type="button"
									variant="outline"
									disabled={saving}
									onclick={() => (removePhoto = true)}
									class="mt-3 min-h-11 px-4 text-base"
								>
									<Trash aria-hidden="true" /> Remove photo on save
								</Button>
							</div>
						{/if}
						{#if removePhoto}
							<p class="text-base text-muted-foreground">
								The photo on this entry will be removed when you save.
								<Button
									type="button"
									variant="link"
									disabled={saving}
									onclick={() => (removePhoto = false)}
									class="min-h-11 px-2 text-base text-primary-text underline underline-offset-4"
								>
									Keep it instead
								</Button>
							</p>
						{/if}

						<div class="max-w-md">
							<Label for="journal-photo-input" class="text-base font-medium">
								Photo (optional)
							</Label>
							<Input
								id="journal-photo-input"
								type="file"
								accept="image/*"
								disabled={saving}
								onchange={onPhotoFile}
								aria-invalid={fieldErrors.photo !== undefined}
								aria-describedby={fieldErrors.photo ? 'journal-photo-error' : 'journal-photo-hint'}
								class="mt-2 min-h-11 text-base md:text-base"
							/>
							{#if fieldErrors.photo}
								<p id="journal-photo-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.photo}</p>
							{:else}
								<p id="journal-photo-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
									{#if newPhotoFile !== null}
										Chosen: {newPhotoFile.name}. It is downsized and stripped of location data on save.
									{:else}
										Downsized on this device when you save. Never uploaded.
									{/if}
								</p>
							{/if}
						</div>

						{#if editingEntry !== null && editingEntry.videoRef !== null && !removeVideo && newVideoFile === null}
							<div>
								<p class="text-base font-medium">Video on this entry</p>
								{#if mediaUrls[editingEntry.videoRef]}
									<!-- svelte-ignore a11y_media_has_caption -->
									<video
										src={mediaUrls[editingEntry.videoRef]}
										controls
										preload="metadata"
										class="mt-2 max-h-56 w-full max-w-xs rounded-lg border border-border bg-card"
										aria-label={'Video attached to the entry from ' + formattedDate(editingEntry.date)}
									>
									Your browser cannot play this video.
									</video>
								{/if}
								<Button
									type="button"
									variant="outline"
									disabled={saving}
									onclick={() => (removeVideo = true)}
									class="mt-3 min-h-11 px-4 text-base"
								>
									<Trash aria-hidden="true" /> Remove video on save
								</Button>
							</div>
						{/if}
						{#if removeVideo}
							<p class="text-base text-muted-foreground">
								The video on this entry will be removed when you save.
								<Button
									type="button"
									variant="link"
									disabled={saving}
									onclick={() => (removeVideo = false)}
									class="min-h-11 px-2 text-base text-primary-text underline underline-offset-4"
								>
									Keep it instead
								</Button>
							</p>
						{/if}

						<div class="max-w-md">
							<Label for="journal-video-input" class="text-base font-medium">
								Video (optional)
							</Label>
							<Input
								id="journal-video-input"
								type="file"
								accept="video/*"
								disabled={saving}
								onchange={(event: Event) => void onVideoFile(event)}
								aria-invalid={fieldErrors.video !== undefined}
								aria-describedby={fieldErrors.video ? 'journal-video-error' : 'journal-video-hint'}
								class="mt-2 min-h-11 text-base md:text-base"
							/>
							{#if fieldErrors.video}
								<p id="journal-video-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.video}</p>
							{:else}
								<p id="journal-video-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
									{#if newVideoFile !== null}
										Chosen: {newVideoFile.name}. Kept as the original file on this device only — any metadata embedded by the camera (such as location or recording date) is retained in the file. Max {Math.round(MAX_JOURNAL_VIDEO_BYTES / (1024 * 1024))} MB and {MAX_JOURNAL_VIDEO_DURATION_SEC} seconds. Never uploaded.
									{:else}
										Stored as the original file on this device only when you save, with any embedded camera metadata retained. Max {Math.round(MAX_JOURNAL_VIDEO_BYTES / (1024 * 1024))} MB and {MAX_JOURNAL_VIDEO_DURATION_SEC} seconds. Never uploaded.
									{/if}
								</p>
							{/if}
						</div>
					</div>

					{#if fieldErrors.form}
						<p role="alert" class="mt-3 text-sm leading-snug text-destructive">{fieldErrors.form}</p>
					{/if}
					{#if saveError}
						<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">{saveError}</p>
					{/if}
					<div class="mt-5 flex flex-col gap-3 sm:flex-row">
						<Button type="submit" disabled={saving} class="min-h-11 w-full px-4 text-base sm:w-auto">
							<Plus aria-hidden="true" /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Save entry'}
						</Button>
						{#if editing}
							<Button type="button" variant="outline" disabled={saving} onclick={cancelEdit} class="min-h-11 w-full px-4 text-base sm:w-auto">
								Cancel editing
							</Button>
						{/if}
					</div>
				</form>
			</Card.Content>
		</Card.Root>

		<section aria-labelledby="journal-entries-heading" class="mt-10">
			<h2 id="journal-entries-heading" tabindex="-1" class="font-heading text-3xl font-semibold uppercase tracking-wide">Entries</h2>
			{#if groups.length === 0}
				<Card.Root class="mt-4 w-full">
					<Card.Header>
						<p class="font-heading text-2xl uppercase tracking-wide">No journal entries yet</p>
						<Card.Description class="text-base">
							Write your first entry above and it will appear here, grouped by date.
						</Card.Description>
					</Card.Header>
					<Card.Footer>
						<Button type="button" onclick={() => void focusTextField()} class="min-h-11 w-full px-4 text-base sm:w-auto">
							<NotebookPen aria-hidden="true" /> Write today's entry
						</Button>
					</Card.Footer>
				</Card.Root>
			{:else}
				{#each groups as group (group.date)}
					<h3 class="mt-6 font-heading text-2xl font-semibold uppercase tracking-wide">
						{formattedDate(group.date)}
					</h3>
					<ul class="mt-3 list-none space-y-3 p-0" aria-label={'Journal entries for ' + formattedDate(group.date)}>
						{#each group.entries as entry (entry.id)}
							<li class="rounded-lg border border-border bg-card p-4">
								<p class="whitespace-pre-line break-words text-base leading-relaxed">{entry.text}</p>
								{#if entry.photoId !== null}
									{#if mediaUrls[entry.photoId]}
										<img
											src={mediaUrls[entry.photoId]}
											alt={'Photo in the journal entry from ' + formattedDate(entry.date)}
											class="mt-3 max-h-80 w-full rounded-lg border border-border object-cover"
										/>
									{:else if entry.photoId in mediaById}
										<p class="mt-3 text-base text-muted-foreground">Photo could not be shown.</p>
									{:else}
										<p class="mt-3 text-base text-muted-foreground">
											This entry had a photo, but the photo file is no longer on this device.
										</p>
									{/if}
								{/if}
								{#if entry.videoRef !== null}
									{#if mediaUrls[entry.videoRef]}
										<!-- svelte-ignore a11y_media_has_caption -->
										<video
											src={mediaUrls[entry.videoRef]}
											controls
											preload="metadata"
											class="mt-3 max-h-80 w-full rounded-lg border border-border bg-card"
											aria-label={'Video in the journal entry from ' + formattedDate(entry.date)}
										>
											Your browser cannot play this video.
										</video>
									{:else if entry.videoRef in mediaById}
										<p class="mt-3 text-base text-muted-foreground">Video could not be shown.</p>
									{:else}
										<p class="mt-3 text-base text-muted-foreground">
											This entry had a video, but the video file is no longer on this device.
										</p>
									{/if}
								{/if}
								<div class="mt-4 flex flex-wrap gap-3">
									<Button
										type="button"
										variant="outline"
										onclick={() => startEdit(entry)}
										class="min-h-11 min-w-11 px-3 text-base"
										aria-label={'Edit journal entry from ' + formattedDate(entry.date)}
									>
										<Pencil aria-hidden="true" /> Edit
									</Button>
									<Button
										id={'delete-entry-' + entry.id}
										type="button"
										variant="destructive"
										onclick={() => askDelete(entry)}
										class="min-h-11 min-w-11 px-3 text-base"
										aria-label={'Delete journal entry from ' + formattedDate(entry.date)}
									>
										<Trash aria-hidden="true" /> Delete
									</Button>
								</div>
							</li>
						{/each}
					</ul>
				{/each}
			{/if}
		</section>
	{/if}
</div>

<AlertDialog.Root
	bind:open={showDeleteConfirm}
	onOpenChangeComplete={(open) => {
		if (open || !focusEntriesAfterDelete) return;
		focusEntriesAfterDelete = false;
		document.getElementById('journal-entries-heading')?.focus();
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-entry-delete')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const entry = pendingDeleteEntry;
			if (entry === null) return;
			event.preventDefault();
			pendingDeleteEntry = null;
			document.getElementById('delete-entry-' + entry.id)?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this entry?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if pendingDeleteEntry !== null}
					The journal entry from {formattedDate(pendingDeleteEntry.date)} will be removed,
					along with any photo or video stored with it on this device. This cannot be undone.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if deleteError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{deleteError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-entry-delete" variant="outline" disabled={deletingEntry} class="min-h-11 px-5 text-base">Keep entry</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={deletingEntry}
				class="min-h-11 px-5 text-base"
				onclick={() => void confirmDelete()}
			>
				{deletingEntry ? 'Deleting…' : 'Delete entry'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

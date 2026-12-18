<script lang="ts">
	import { tick } from 'svelte';
	import { ArrowLeft, CloudOff, Download, LogOut, RefreshCw, Server, TriangleAlert } from '@lucide/svelte';
	import { isDeleteConfirmed } from '$lib/data/purge';
	import { purgeEverythingOnDevice } from '$lib/data/purge-store';
	import type { SyncRecord } from '@kirifina/shared';
	import { syncRepositoryForStore } from '$lib/sync/store';
	import { listConflicts, loadSyncSettings, outboxCount, type SyncSettings } from '$lib/sync/store';
	import {
		diffSyncRecords,
		summarizeSyncRecord,
		syncRecordsEqual,
		type ConflictEntry
	} from '$lib/sync/merge';
	import { ServerClient, ServerClientError, validateServerUrl } from '$lib/sync/server-client';
	import {
		observeConnection,
		runSyncTransition,
		saveServerUrlScoped,
		signInScoped,
		signOutScoped,
		signUpScoped,
		syncNow,
		type ObservedConnection
	} from '$lib/sync/wiring';
	import { describeExportOutcome, exportFile } from '$lib/backup/export-file';
	import AiConsentCard from '$lib/ai/ai-consent-card.svelte';
	import DirectAiProviderCard from '$lib/ai/direct-ai-provider-card.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';

	type PageStatus = 'loading' | 'ready' | 'error';
	type AuthBusy = 'sign-in' | 'sign-up' | 'sign-out' | null;

	let status = $state<PageStatus>('loading');
	let settings = $state<SyncSettings | null>(null);
	let connection = $state<ObservedConnection | null>(null);
	let loadError = $state<string | null>(null);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	let serverUrlInput = $state('');
	let urlError = $state<string | null>(null);
	let savingUrl = $state(false);
	let checkingConnection = $state(false);
	let lastCheckedAt = $state<Date | null>(null);

	let email = $state('');
	let password = $state('');
	let passwordAutocomplete = $state<'current-password' | 'new-password'>('current-password');
	let authBusy = $state<AuthBusy>(null);
	let authError = $state<string | null>(null);

	let showSignUpConfirm = $state(false);
	let pendingCount = $state(0);
	let conflicts = $state.raw<ConflictEntry[]>([]);
	let syncBusy = $state(false);
	let syncMessage = $state('');
	let resolvingId = $state<string | null>(null);
	let resolveError = $state<string | null>(null);

	let exportBusy = $state(false);
	let exportMessage = $state('');
	let exportError = $state<string | null>(null);

	let deleteOpen = $state(false);
	let deleteTyped = $state('');
	let deleting = $state(false);
	let deleteError = $state<string | null>(null);
	let deletedMessage = $state('');

	let announcement = $state('');

	const signedInEmail = $derived(
		connection?.kind === 'connected' ? connection.email : null
	);
	const deleteConfirmed = $derived(isDeleteConfirmed(deleteTyped));
	const canSync = $derived(signedInEmail !== null && !syncBusy);

	function describeCause(cause: unknown): string {
		if (cause instanceof ServerClientError) return cause.message;
		return cause instanceof Error ? cause.message : String(cause);
	}

	function clientFor(url: string): ServerClient {
		return new ServerClient({ baseUrl: url });
	}

	async function refreshCounts(): Promise<void> {
		pendingCount = await outboxCount();
		conflicts = await listConflicts();
	}

	async function loadPage(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		loadError = null;
		connection = null;
		try {
			const loaded = await loadSyncSettings();
			if (!isCurrent()) return;
			settings = loaded;
			serverUrlInput = loaded.serverUrl ?? '';
			await refreshCounts();
			if (!isCurrent()) return;
			if (loaded.serverUrl === null) {
				connection = { kind: 'not-configured' };
				status = 'ready';
				return;
			}
			// Observe, never guess: the badge below is built only from
			// what the server actually answered during this check.
			try {
				const observed = await observeConnection(clientFor(loaded.serverUrl));
				if (!isCurrent()) return;
				connection = observed;
			} catch (cause) {
				if (!isCurrent()) return;
				connection =
					cause instanceof ServerClientError && !cause.unreachable
						? { kind: 'unverified' }
						: { kind: 'unreachable' };
				loadError = describeCause(cause);
			} finally {
				if (isCurrent()) lastCheckedAt = new Date();
			}
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			loadError = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadPage();
	});

	function connectionSummary(state: ObservedConnection | null): string {
		if (state === null) return 'checking connection';
		if (state.kind === 'connected') return 'connected as ' + state.email;
		if (state.kind === 'unreachable') return 'server unreachable';
		if (state.kind === 'unverified') return 'server answered but could not be verified';
		if (state.kind === 'reachable-signed-out') return 'server reachable, not signed in';
		return 'no server connected';
	}

	function formatCheckedAt(value: Date): string {
		return new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(value);
	}

	/** Re-check the saved address without blanking the page, and say the
	 * result out loud: the old button only re-ran the whole load, so an
	 * unchanged state looked like nothing happened. */
	async function checkConnection(): Promise<void> {
		if (checkingConnection || settings?.serverUrl == null) return;
		checkingConnection = true;
		loadError = null;
		try {
			const observed = await observeConnection(clientFor(settings.serverUrl));
			connection = observed;
			announcement = 'Connection checked: ' + connectionSummary(observed) + '.';
		} catch (cause) {
			connection =
				cause instanceof ServerClientError && !cause.unreachable
					? { kind: 'unverified' }
					: { kind: 'unreachable' };
			loadError = describeCause(cause);
			announcement = 'Connection checked: ' + connectionSummary(connection) + '.';
		} finally {
			lastCheckedAt = new Date();
			checkingConnection = false;
		}
	}

async function saveUrl(): Promise<void> {
		if (savingUrl) return;
		urlError = null;
		const validated = validateServerUrl(serverUrlInput);
		if (!validated.ok) {
			urlError = validated.message;
			return;
		}
		savingUrl = true;
		try {
			// URL reset + observe run as one serialized transition
			// through the wiring mutex, so no sync run for the old
			// server can still be committing writes under it.
			const observed = await saveServerUrlScoped(validated.url);
			settings = await loadSyncSettings();
			serverUrlInput = validated.url;
			connection = null;
			await refreshCounts();
			connection = observed;
			lastCheckedAt = new Date();
			announcement =
				connection.kind === 'connected'
					? 'Server saved and connected as ' + connection.email + '.'
					: connection.kind === 'unreachable'
						? 'Server address saved on this device. The server did not answer, so sync is paused until it is reachable; logging keeps working offline.'
						: connection.kind === 'unverified'
							? 'Server address saved on this device. The server answered but could not be verified, so sync is paused until it answers properly; logging keeps working offline.'
							: 'Server address saved on this device. Sign in to start syncing.';
		} catch (cause) {
			urlError = 'The server address could not be saved on this device. ' + describeCause(cause);
		} finally {
			savingUrl = false;
		}
	}

	async function runAuth(action: 'sign-in' | 'sign-up'): Promise<void> {
		if (authBusy !== null) return;
		authError = null;
		announcement = '';
		if (settings?.serverUrl === null || settings === null) {
			authError = 'Enter and save a server address first.';
			await tick();
			document.getElementById('server-url')?.focus();
			return;
		}
		// Never blame the email or password when the server itself could
		// not be verified: the address is the thing to check first.
		if (connection?.kind === 'unverified') {
			authError =
				'This server answered but could not be verified as a Kirifina server, so signing in was not tried. Check the server address above, then try again.';
			await tick();
			document.getElementById('server-url')?.focus();
			return;
		}
		if (email.trim() === '' || password === '') {
			authError = 'Enter your email and password.';
			await tick();
			document
				.getElementById(email.trim() === '' ? 'server-email' : 'server-password')
				?.focus();
			return;
		}
		authBusy = action;
		let failed = false;
		try {
			// Cookie change + account-scope switch + backfill run as
			// one serialized wiring transition, so a sync run for the
			// previous account cannot commit writes under this one.
			const client = clientFor(settings.serverUrl);
			const { user, queued } =
				action === 'sign-up'
					? await signUpScoped(
							client,
							email.trim(),
							password,
							email.trim().split('@')[0] ?? 'Kirifina user'
						)
					: await signInScoped(client, email.trim(), password);
			password = '';
			connection = { kind: 'connected', email: user.email };
			announcement =
				(action === 'sign-up' ? 'Account created and signed in as ' : 'Signed in as ') +
				user.email +
				(queued > 0 ? ' ' + queued + ' existing record(s) queued for the first sync.' : '');
			await refreshCounts();
			await runSyncFromPage();
		} catch (cause) {
			// Keep the typed password: clearing it turned a retry into a
			// misleading "Enter your email and password" instead of the
			// real server message.
			authError = describeCause(cause);
			failed = true;
		} finally {
			authBusy = null;
		}
		// Focus only once the field is enabled again: a disabled input
		// cannot take focus.
		if (failed) {
			await tick();
			document.getElementById('server-password')?.focus();
		}
	}

	function askSignUp(): void {
		if (authBusy !== null) return;
		if (settings?.serverUrl == null) {
			authError = 'Enter and save a server address first.';
			return;
		}
		if (email.trim() === '' || password === '') {
			authError = 'Enter your email and password.';
			void tick().then(() =>
				document
					.getElementById(email.trim() === '' ? 'server-email' : 'server-password')
					?.focus()
			);
			return;
		}
		authError = null;
		showSignUpConfirm = true;
	}

	async function signOut(): Promise<void> {
		if (authBusy !== null || settings?.serverUrl == null) return;
		authBusy = 'sign-out';
		authError = null;
		try {
			// Serialized through the wiring mutex like every other
			// account transition (see runAuth).
			const outcome = await signOutScoped(clientFor(settings.serverUrl));
			connection = { kind: 'reachable-signed-out' };
			announcement =
				outcome === 'already-signed-out'
					? 'Already signed out on the server.'
					: 'Signed out. Records on this device stay put; sync resumes after you sign in again.';
		} catch (cause) {
			authError = describeCause(cause);
		} finally {
			authBusy = null;
		}
	}

		async function runSyncFromPage(): Promise<void> {
		if (syncBusy) return;
		syncBusy = true;
		syncMessage = '';
		try {
			const result = await syncNow();
			if (result === null) {
				syncMessage = 'No server is configured on this device yet.';
			} else if (result.status === 'synced') {
				syncMessage =
					'Sync finished. Sent ' +
					result.accepted +
					' accepted, ' +
					result.pulled +
					' received, ' +
					result.applied +
					' applied' +
					(result.conflicts > 0
						? ', ' + result.conflicts + ' conflict(s) need your choice below'
						: '') +
					'.';
				if (result.conflicts > 0) {
					announcement = syncMessage;
				}
			} else if (result.status === 'auth-expired') {
				connection = { kind: 'reachable-signed-out' };
				syncMessage = result.message ?? 'Sign-in expired.';
			} else {
				syncMessage = result.message ?? 'Sync did not finish.';
			}
		} catch (cause) {
			syncMessage = 'Sync did not finish. ' + describeCause(cause);
		} finally {
			syncBusy = false;
			await refreshCounts().catch(() => undefined);
		}
	}

	function formatSyncValue(value: unknown): string {
		if (value === null || value === undefined) return 'Not set';
		if (typeof value === 'boolean') return value ? 'Yes' : 'No';
		if (typeof value === 'string') return value.length > 0 ? value : 'Empty';
		if (typeof value === 'number') return String(value);
		const text = JSON.stringify(value);
		return text.length > 90 ? text.slice(0, 90) + '…' : text;
	}

	function fieldLabel(field: string): string {
		return field
			.replace(/([a-z])([A-Z])/g, '$1 $2')
			.replace(/^./, (ch) => ch.toUpperCase());
	}

	function conflictChoiceLabel(
		chosen: SyncRecord,
		other: SyncRecord,
		side: 'local' | 'server'
	): string {
		if (chosen.deletedAt !== null) return 'Keep deleted';
		if (other.deletedAt !== null) return 'Restore this record';
		return side === 'local' ? 'Keep this device version' : 'Keep server version';
	}

async function resolveConflict(conflict: ConflictEntry, choice: 'local' | 'server'): Promise<void> {
		if (resolvingId !== null) return;
		resolvingId = conflict.recordId;
		resolveError = null;
		try {
			const repo = syncRepositoryForStore(conflict.storeName);
			if (repo === null) throw new Error('This record type cannot be written on this device.');
			// Read the freshest displayed snapshot so the choice is
			// based on the current version; the repository then
			// re-reads the conflict and the local record INSIDE the
			// write transaction, derives the resolution there, and
			// only writes when the record is still at this version.
			// An edit landing between this read and the transaction
			// fails that condition (and refreshes the list below)
			// instead of being silently overwritten.
			const freshList = await listConflicts();
			const fresh = freshList.find((item) => item.recordId === conflict.recordId) ?? conflict;
			const currentRaw = await repo.get(fresh.recordId);
			if (currentRaw === null) {
				throw new Error('This record is no longer on this device, so the conflict was kept for safety.');
			}
			const current = currentRaw as unknown as SyncRecord;
			if (!syncRecordsEqual(current, fresh.localRecord)) {
				const effective: ConflictEntry = { ...fresh, localRecord: current };
				conflicts = conflicts.map((item) => (item.recordId === effective.recordId ? effective : item));
			}
			await repo.resolveConflict(fresh.recordId, choice, current.version, new Date().toISOString());
			conflicts = conflicts.filter((item) => item.recordId !== conflict.recordId);
			announcement =
				choice === 'local'
					? 'Kept the version from this device. It is saved as a new version and will sync next.'
					: 'Kept the server version. It is saved as a new version and will sync next.';
			await refreshCounts();
			if (signedInEmail !== null) {
				await runSyncFromPage();
			}
			// The choice buttons unmount with the resolved conflict, so
			// move focus to a heading that survives: the conflicts
			// heading while any remain, otherwise the page heading.
			await tick();
			document
				.getElementById(conflicts.length > 0 ? 'conflicts-heading' : 'server-page-heading')
				?.focus();
		} catch (cause) {
			resolveError = 'The choice could not be saved. ' + describeCause(cause);
			await refreshCounts().catch(() => undefined);
		} finally {
			resolvingId = null;
		}
	}

	async function exportFromServer(): Promise<void> {
		if (exportBusy || settings?.serverUrl == null) return;
		exportBusy = true;
		exportError = null;
		exportMessage = '';
		try {
			const bytes = await clientFor(settings.serverUrl).exportBackup();
			const stamp = new Date().toISOString().slice(0, 10);
			const result = await exportFile({
				bytes,
				filename: 'kirifina-server-backup-' + stamp + '.zip',
				mime: 'application/zip',
				shareTitle: 'Kirifina server backup'
			});
			exportMessage = describeExportOutcome(result) + ' This ZIP holds the server copy, in the same shape as a device backup.';
		} catch (cause) {
			exportError = describeCause(cause);
		} finally {
			exportBusy = false;
		}
	}

async function confirmDeleteAccount(): Promise<void> {
		if (!deleteConfirmed || deleting || settings?.serverUrl == null) return;
		const serverUrl = settings.serverUrl;
		deleting = true;
		deleteError = null;
		let serverDeleted = false;
		try {
			// Server deletion + device purge run as one serialized
			// wiring transition, so no sync run can interleave with
			// the account disappearing.
			await runSyncTransition(async () => {
				await clientFor(serverUrl).deleteAccount();
				serverDeleted = true;
				await purgeEverythingOnDevice();
			});
		} catch (cause) {
			deleting = false;
			if (!serverDeleted) {
				deleteError =
					'The server did not confirm the deletion, so nothing was erased on this device. ' +
					describeCause(cause);
			} else {
				deleteError =
					'The account was deleted on the server, but erasing this device did not finish. ' +
					describeCause(cause) +
					' You can delete everything on this device from More > Data.';
				deleteOpen = false;
			}
			return;
		}
		deleting = false;
		deleteOpen = false;
		deleteTyped = '';
		settings = await loadSyncSettings().catch(() => null);
		connection = { kind: 'not-configured' };
		serverUrlInput = '';
		email = '';
		password = '';
		pendingCount = 0;
		conflicts = [];
		deletedMessage =
			'Account deleted on the server and this device copy erased. This device now starts empty, with no server connected.';
		announcement = deletedMessage;
	}

	function onDeleteKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && deleteConfirmed && !deleting) {
			event.preventDefault();
			void confirmDeleteAccount();
		}
	}
</script>

<div class="w-full">
	<Button href="/more" variant="ghost" class="min-h-11 px-3 text-base">
		<ArrowLeft aria-hidden="true" /> Back to More
	</Button>

	<p class="mt-2 text-sm font-semibold uppercase tracking-widest text-primary-text">More · Server sync</p>
	<h1 id="server-page-heading" tabindex="-1" class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Server connection
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Sync this device with your Kirifina server so workouts and settings agree across devices.
		Logging never waits for the server: everything is saved on this device first, and only the
		outbox queue talks to the server.
	</p>

	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Checking server connection" class="mt-6">
			<div class="h-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
			<p class="mt-4 text-base text-muted-foreground">Checking the connection saved on this device…</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Server settings could not be read</Card.Title>
				<Card.Description class="text-base">
					{loadError ?? 'Unknown error'} Nothing was changed.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
					<RefreshCw aria-hidden="true" /> Try again
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		<div class="mt-6 flex flex-wrap items-center gap-3" aria-label="Connection status">
			{#if connection === null}
				<Badge variant="outline" class="h-auto px-3 py-1 text-sm">Checking connection…</Badge>
			{:else if connection.kind === 'connected'}
				<Badge variant="default" class="h-auto px-3 py-1 text-sm">Connected · {connection.email}</Badge>
			{:else if connection.kind === 'unreachable'}
				<Badge variant="destructive" class="h-auto px-3 py-1 text-sm">
					<CloudOff aria-hidden="true" /> Server unreachable
				</Badge>
			{:else if connection.kind === 'unverified'}
				<Badge variant="secondary" class="h-auto px-3 py-1 text-sm">
					Server answered but could not be verified
				</Badge>
			{:else if connection.kind === 'reachable-signed-out'}
				<Badge variant="secondary" class="h-auto px-3 py-1 text-sm">Server reachable · not signed in</Badge>
			{:else}
				<Badge variant="secondary" class="h-auto px-3 py-1 text-sm">Not connected</Badge>
			{/if}
			<Badge variant="outline" class="h-auto px-3 py-1 text-sm">
				{pendingCount} waiting to sync
			</Badge>
			{#if conflicts.length > 0}
				<Badge variant="destructive" class="h-auto px-3 py-1 text-sm">
					<TriangleAlert aria-hidden="true" /> {conflicts.length} conflict{conflicts.length === 1 ? '' : 's'}
				</Badge>
			{/if}
		</div>
		{#if lastCheckedAt}
			<p class="mt-3 text-base text-muted-foreground">
				Last checked at {formatCheckedAt(lastCheckedAt)}.
			</p>
		{/if}
		{#if loadError}
			<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{loadError}
			</p>
		{/if}
		{#if deletedMessage}
			<p role="status" class="mt-3 rounded-lg bg-accent/15 px-4 py-3 text-base font-medium text-accent-text">
				{deletedMessage}
			</p>
		{/if}

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
					<Server aria-hidden="true" /> Your server
				</Card.Title>
				<Card.Description class="text-base">
					The address of your Kirifina server, saved on this device only. Changing it starts the
					pull counter from zero and clears stored conflicts and the queue for the old server;
					records on this device stay put and re-queue under the new server after sign-in.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<Label for="server-url" class="text-base font-medium">Server address</Label>
				<Input
					id="server-url"
					type="url"
					inputmode="url"
					autocomplete="url"
					placeholder="http://localhost:3000"
					bind:value={serverUrlInput}
					disabled={savingUrl}
					onkeydown={(event) => {
						if (event.key !== 'Enter') return;
						event.preventDefault();
						void saveUrl();
					}}
					aria-invalid={urlError !== null}
					aria-describedby={urlError !== null ? 'server-url-error' : 'server-url-hint'}
					class="mt-2 min-h-11 text-base"
				/>
				<p id="server-url-hint" class="mt-2 text-base text-muted-foreground">
					Enter only the origin, like http://localhost:3000. Plain http:// is accepted only for a loopback address on this device. The address is checked against the server before anything is called connected.
				</p>
				{#if urlError}
					<p id="server-url-error" role="alert" class="mt-2 text-base text-destructive">{urlError}</p>
				{/if}
			</Card.Content>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button type="button" disabled={savingUrl} onclick={() => void saveUrl()} class="min-h-11 w-full px-4 text-base sm:w-auto">
					{savingUrl ? 'Saving…' : 'Save server address'}
				</Button>
				<Button
					type="button"
					variant="outline"
					disabled={settings?.serverUrl == null || checkingConnection}
					onclick={() => void checkConnection()}
					class="min-h-11 w-full px-4 text-base sm:w-auto"
				>
					<RefreshCw aria-hidden="true" class={checkingConnection ? 'animate-spin motion-reduce:animate-none' : ''} />
					{checkingConnection ? 'Checking…' : 'Check connection again'}
				</Button>
			</Card.Footer>
		</Card.Root>

		{#if signedInEmail !== null}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Signed in</Card.Title>
					<Card.Description class="text-base">
						Signed in as {signedInEmail} on this device. {pendingCount} change(s) are queued in the
						outbox and will upload on the next sync. Logging keeps working without the server.
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button type="button" disabled={!canSync} onclick={() => void runSyncFromPage()} class="min-h-11 w-full px-4 text-base sm:flex-1">
						<RefreshCw aria-hidden="true" /> {syncBusy ? 'Syncing…' : 'Sync now'}
					</Button>
					<Button type="button" variant="outline" disabled={authBusy !== null} onclick={() => void signOut()} class="min-h-11 w-full px-4 text-base sm:flex-1">
						<LogOut aria-hidden="true" /> {authBusy === 'sign-out' ? 'Signing out…' : 'Sign out'}
					</Button>
				</Card.Footer>
				{#if syncMessage}
					<Card.Content>
						<p role="status" class="text-base leading-relaxed text-muted-foreground">{syncMessage}</p>
					</Card.Content>
				{/if}
			</Card.Root>
		{:else}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Sign in to sync</Card.Title>
					<Card.Description class="text-base">
						Use the account on your server. Without sign-in nothing leaves this device, and every
						feature keeps working offline.
					</Card.Description>
				</Card.Header>
				<form
					onsubmit={(event) => {
						event.preventDefault();
						void runAuth('sign-in');
					}}
				>
					<Card.Content>
						<div class="flex flex-col gap-4">
							<div>
								<Label for="server-email" class="text-base font-medium">Email</Label>
								<Input
									id="server-email"
									type="email"
									inputmode="email"
									autocomplete="email"
									bind:value={email}
									disabled={authBusy !== null}
									aria-describedby={authError !== null ? 'auth-form-error' : undefined}
									class="mt-2 min-h-11 text-base"
								/>
							</div>
							<div>
								<Label for="server-password" class="text-base font-medium">Password</Label>
								<Input
									id="server-password"
									type="password"
									autocomplete={passwordAutocomplete}
									bind:value={password}
									disabled={authBusy !== null}
									aria-describedby={authError !== null ? 'auth-form-error' : undefined}
									class="mt-2 min-h-11 text-base"
								/>
							</div>
							{#if authError}
								<p id="auth-form-error" role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
									{authError}
								</p>
							{/if}
							<p class="text-base text-muted-foreground">
								Password reset by email is not available on this server. If you are locked out,
								ask the server owner to reset your password.
							</p>
						</div>
					</Card.Content>
					<Card.Footer class="flex flex-col gap-3 sm:flex-row">
						<Button
							type="submit"
							disabled={authBusy !== null}
							onfocus={() => (passwordAutocomplete = 'current-password')}
							class="min-h-11 w-full px-4 text-base sm:flex-1"
						>
							{authBusy === 'sign-in' ? 'Signing in…' : 'Sign in'}
						</Button>
						<Button
							id="create-account-trigger"
							type="button"
							variant="outline"
							disabled={authBusy !== null}
							onfocus={() => (passwordAutocomplete = 'new-password')}
							onclick={askSignUp}
							class="min-h-11 w-full px-4 text-base sm:flex-1"
						>
							{authBusy === 'sign-up' ? 'Creating account…' : 'Create account on this server'}
						</Button>
					</Card.Footer>
				</form>
			</Card.Root>
		{/if}

		<AiConsentCard serverUrl={settings?.serverUrl ?? null} signedInEmail={signedInEmail} />

		<DirectAiProviderCard />

		{#if conflicts.length > 0}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<Card.Title id="conflicts-heading" tabindex={-1} class="font-heading text-2xl uppercase tracking-wide">Conflicts to resolve</Card.Title>
					<Card.Description class="text-base">
						The same record changed on this device and on the server. Nothing was overwritten:
						choose which version to keep. Your choice is saved as a new version and syncs like any
						other change.
					</Card.Description>
				</Card.Header>
				<Card.Content class="flex flex-col gap-4">
					{#if resolveError}
						<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
							{resolveError}
						</p>
					{/if}
					{#each conflicts as conflict (conflict.recordId)}
						<div class="rounded-lg border border-border px-4 py-4">
							<p class="text-base font-semibold">{summarizeSyncRecord(conflict.serverRecord)}</p>
							<p class="mt-1 text-base text-muted-foreground">
								This device version {conflict.localRecord.version} · Server version {conflict.serverRecord.version}
							</p>
							<div class="mt-3 overflow-x-auto">
								<table class="w-full min-w-80 text-left text-base">
									<thead>
										<tr>
											<th scope="col" class="px-2 py-2 font-semibold">Field</th>
											<th scope="col" class="px-2 py-2 font-semibold">This device</th>
											<th scope="col" class="px-2 py-2 font-semibold">Server</th>
										</tr>
									</thead>
									<tbody>
										{#each diffSyncRecords(conflict.localRecord, conflict.serverRecord) as diff (diff.field)}
											<tr class="border-t border-border">
												<th scope="row" class="px-2 py-2 font-medium">{fieldLabel(diff.field)}</th>
												<td class="px-2 py-2">{formatSyncValue(diff.local)}</td>
												<td class="px-2 py-2">{formatSyncValue(diff.server)}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
							<div class="mt-4 flex flex-col gap-3 sm:flex-row">
								<Button
									type="button"
									disabled={resolvingId !== null}
									onclick={() => void resolveConflict(conflict, 'local')}
									class="min-h-11 w-full px-4 text-base sm:flex-1"
									aria-label="{conflictChoiceLabel(conflict.localRecord, conflict.serverRecord, 'local')}: {summarizeSyncRecord(conflict.localRecord)}"
								>
									{conflictChoiceLabel(conflict.localRecord, conflict.serverRecord, 'local')}
								</Button>
								<Button
									type="button"
									variant="outline"
									disabled={resolvingId !== null}
									onclick={() => void resolveConflict(conflict, 'server')}
									class="min-h-11 w-full px-4 text-base sm:flex-1"
									aria-label="{conflictChoiceLabel(conflict.serverRecord, conflict.localRecord, 'server')}: {summarizeSyncRecord(conflict.serverRecord)}"
								>
									{conflictChoiceLabel(conflict.serverRecord, conflict.localRecord, 'server')}
								</Button>
							</div>
						</div>
					{/each}
				</Card.Content>
			</Card.Root>
		{/if}

		{#if signedInEmail !== null}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Server copy</Card.Title>
					<Card.Description class="text-base">
						Download a ZIP backup of everything the server holds for this account, in the same shape
						as a device backup.
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3">
					<Button type="button" variant="outline" disabled={exportBusy} onclick={() => void exportFromServer()} class="min-h-11 w-full px-4 text-base sm:w-auto">
						<Download aria-hidden="true" /> {exportBusy ? 'Preparing export…' : 'Export from server'}
					</Button>
					{#if exportMessage}
						<p role="status" class="text-base leading-relaxed text-muted-foreground">{exportMessage}</p>
					{/if}
					{#if exportError}
						<p role="alert" class="text-base text-destructive">{exportError}</p>
					{/if}
				</Card.Footer>
			</Card.Root>

			<Card.Root class="mt-6 w-full border-destructive/50">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide text-destructive">
						Delete account
					</Card.Title>
					<Card.Description class="text-base">
						Delete the {signedInEmail} account and every record the server holds for it. This device
						copy is erased only after the server confirms the deletion. Download a server export
						first if you might want any of it back. This cannot be undone.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					{#if deleteError}
						<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
							{deleteError}
						</p>
					{/if}
				</Card.Content>
				<Card.Footer>
					<Button
						type="button"
						variant="destructive"
						disabled={deleting}
						onclick={() => {
							deleteError = null;
							deleteOpen = true;
						}}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						Delete server account…
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}
	{/if}
</div>

<AlertDialog.Root bind:open={showSignUpConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('create-account-confirm')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const trigger = document.getElementById('create-account-trigger');
			if (trigger === null) return;
			event.preventDefault();
			trigger.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Create an account on this server?</AlertDialog.Title>
			<AlertDialog.Description>
				This creates a new account on {settings?.serverUrl ?? 'the saved server'} for
				{email.trim() || 'the email you typed'} with the password in the form. If you already
				have an account there, cancel and sign in instead. Nothing is sent until you confirm.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel variant="outline" disabled={authBusy !== null} class="min-h-11 px-5 text-base">
				Cancel
			</AlertDialog.Cancel>
			<AlertDialog.Action
				id="create-account-confirm"
				disabled={authBusy !== null}
				class="min-h-11 px-5 text-base"
				onclick={() => void runAuth('sign-up')}
			>
				{authBusy === 'sign-up' ? 'Creating account…' : 'Create account'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={deleteOpen}
	onOpenChange={(nextOpen) => {
		if (!nextOpen) deleteTyped = '';
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('delete-account-cancel')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete server account?</AlertDialog.Title>
			<AlertDialog.Description>
				This deletes the account and all its server records, then erases this device copy. Download
				a server export first if you might want any of it back. This cannot be undone.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<div>
			<Label for="delete-account-confirm" class="text-base font-medium">
				Type DELETE to confirm
			</Label>
			<Input
				id="delete-account-confirm"
				type="text"
				autocomplete="off"
				spellcheck={false}
				bind:value={deleteTyped}
				onkeydown={onDeleteKeydown}
				aria-describedby="delete-account-hint"
				class="mt-2 min-h-11 text-base"
			/>
			<p id="delete-account-hint" class="mt-2 text-base leading-snug text-muted-foreground">
				The delete button stays disabled until the word matches. {#if deleting}Deleting on the server…{/if}
			</p>
		</div>
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="delete-account-cancel" variant="outline" class="min-h-11 px-5 text-base">
				Keep my account
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={!deleteConfirmed || deleting}
				onclick={() => void confirmDeleteAccount()}
				class="min-h-11 px-5 text-base"
			>
				{deleting ? 'Deleting…' : 'Delete account'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
<script lang="ts">
	import { Eye, EyeOff, Image, KeyRound, Trash, Wifi } from '@lucide/svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import {
		DEFAULT_WGER_PROVIDER_CONFIG,
		deviceKeyStorageWarning,
		getWgerProviderStore,
		validateWgerInstanceUrl,
		type DirectAIPlatformKind
	} from '$lib/ai/secure-key-store.ts';
	import { WgerClient } from './client.ts';

	// "wger media" settings card. Optional and off by default: nothing is
	// fetched from wger until this card is saved. The API key is written
	// only to the device-local key store - never synced, backed up,
	// exported or logged - and no message here ever includes its value.

	let loading = $state(true);
	let loadError = $state('');
	let instanceUrl = $state(DEFAULT_WGER_PROVIDER_CONFIG.instanceUrl);
	let apiKey = $state('');
	let showKey = $state(false);
	let enabled = $state(false);
	let savedInstanceUrl = $state('');
	let hasStored = $state(false);
	let platformKind = $state<DirectAIPlatformKind>('web');

	let urlError = $state<string | null>(null);
	let fieldError = $state<string | null>(null);
	let saving = $state(false);
	let savedMessage = $state('');
	let removing = $state(false);
	let showRemoveConfirm = $state(false);
	let removeError = $state<string | null>(null);
	let testing = $state(false);
	let testResult = $state<{ ok: boolean; message: string } | null>(null);

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	async function load(): Promise<void> {
		loading = true;
		loadError = '';
		try {
			const store = getWgerProviderStore();
			platformKind = store.kind;
			const config = await store.get();
			instanceUrl = config.instanceUrl;
			apiKey = config.apiKey;
			enabled = config.enabled;
			savedInstanceUrl = config.instanceUrl;
			hasStored = config.enabled || config.apiKey.length > 0;
		} catch (cause) {
			loadError = 'wger settings could not be read on this device (' + describeCause(cause) + ').';
		} finally {
			loading = false;
		}
	}

	void load();

	const busy = $derived(saving || removing || testing);

	async function save(): Promise<void> {
		if (busy || loading) return;
		urlError = null;
		fieldError = null;
		savedMessage = '';
		testResult = null;
		const validated = validateWgerInstanceUrl(instanceUrl);
		if (!validated.ok) {
			urlError = validated.message;
			return;
		}
		saving = true;
		try {
			await getWgerProviderStore().set({
				instanceUrl: validated.url,
				apiKey: apiKey.trim(),
				enabled: true
			});
			instanceUrl = validated.url;
			savedInstanceUrl = validated.url;
			apiKey = apiKey.trim();
			enabled = true;
			hasStored = true;
			savedMessage =
				'wger media enabled on this device. The exercise screens now show matching wger media from ' +
				validated.url +
				', and cached pictures stay available offline.';
		} catch (cause) {
			fieldError =
				'wger settings could not be saved on this device (' +
				describeCause(cause) +
				'). Nothing was changed.';
		} finally {
			saving = false;
		}
	}

	async function testConnection(): Promise<void> {
		if (busy || loading) return;
		urlError = null;
		testResult = null;
		const validated = validateWgerInstanceUrl(instanceUrl);
		if (!validated.ok) {
			urlError = validated.message;
			return;
		}
		testing = true;
		try {
			const client = new WgerClient({
				instanceUrl: validated.url,
				apiKey: apiKey.trim()
			});
			const result = await client.testConnection();
			testResult = { ok: result.ok, message: result.message };
		} catch {
			testResult = {
				ok: false,
				message: 'The connection test could not finish. Check the instance URL and try again.'
			};
		} finally {
			testing = false;
		}
	}

	function askRemove(): void {
		if (busy || loading) return;
		removeError = null;
		showRemoveConfirm = true;
	}

	async function remove(): Promise<void> {
		if (busy || loading) return;
		removing = true;
		removeError = null;
		savedMessage = '';
		testResult = null;
		try {
			await getWgerProviderStore().remove();
			instanceUrl = DEFAULT_WGER_PROVIDER_CONFIG.instanceUrl;
			apiKey = '';
			showKey = false;
			enabled = false;
			savedInstanceUrl = '';
			hasStored = false;
			showRemoveConfirm = false;
			savedMessage =
				'wger settings and the API key were removed from this device. Cached wger pictures stay until you use Delete everything.';
		} catch (cause) {
			removeError =
				'wger settings could not be removed from this device (' +
				describeCause(cause) +
				'). Nothing was changed.';
		} finally {
			removing = false;
		}
	}
</script>

<Card.Root class="mt-6 w-full">
	<Card.Header>
		<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
			<KeyRound aria-hidden="true" class="size-6 shrink-0" /> wger media
		</Card.Title>
		<Card.Description class="text-base">
			Optional exercise images and names from <span class="font-medium">wger</span>, a free
			open exercise database. Off by default: nothing is fetched from wger until you save this
			card. Logging, routines and your records never use the network, with or without wger.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if loading}
			<div aria-busy="true" aria-label="Loading wger settings" class="w-full">
				<div class="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
				<p class="mt-3 text-base text-muted-foreground">Loading wger settings from this device…</p>
			</div>
		{:else if loadError}
			<p role="alert" class="text-base leading-relaxed text-destructive">{loadError}</p>
			<Button type="button" variant="outline" onclick={() => void load()} class="mt-3 min-h-11 px-4 text-base">
				Check again
			</Button>
		{:else}
			<form
				onsubmit={(event) => {
					event.preventDefault();
					void save();
				}}
			>
				<div class="flex flex-col gap-5">
					<div>
						<Label for="wger-instance-url" class="text-base font-medium">Instance URL</Label>
						<Input
							id="wger-instance-url"
							type="url"
							bind:value={instanceUrl}
							disabled={busy}
							autocomplete="off"
							inputmode="url"
							placeholder="https://wger.de"
							aria-invalid={urlError !== null}
							aria-describedby={urlError !== null ? 'wger-instance-url-error' : 'wger-instance-url-hint'}
							class="mt-2 min-h-11 text-base"
						/>
						{#if urlError}
							<p id="wger-instance-url-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
								{urlError}
							</p>
						{:else}
							<p id="wger-instance-url-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
								https://wger.de by default, or your own wger server. Plain http:// is only
								accepted for a loopback address on this device.
							</p>
						{/if}
					</div>

					<div>
						<Label for="wger-api-key" class="text-base font-medium">
							API key <span class="font-normal text-muted-foreground">(optional for public exercises)</span>
						</Label>
						<div class="mt-2 flex gap-2">
							<Input
								id="wger-api-key"
								type={showKey ? 'text' : 'password'}
								bind:value={apiKey}
								disabled={busy}
								autocomplete="off"
								aria-describedby="wger-api-key-hint"
								class="min-h-11 min-w-0 flex-1 text-base"
								placeholder="Token from your wger account settings"
							/>
							<Button
								type="button"
								variant="outline"
								disabled={busy}
								aria-pressed={showKey}
								aria-label={showKey ? 'Hide wger API key' : 'Show wger API key'}
								onclick={() => (showKey = !showKey)}
								class="min-h-11 shrink-0 px-3 text-base"
							>
								{#if showKey}
									<EyeOff aria-hidden="true" class="size-5" />
								{:else}
									<Eye aria-hidden="true" class="size-5" />
								{/if}
								<span class="sr-only">{showKey ? 'Hide' : 'Show'}</span>
							</Button>
						</div>
						<p id="wger-api-key-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							{deviceKeyStorageWarning(platformKind)}
							Public exercise reads work without a key; a key is only needed for endpoints
							that require an account.
						</p>
					</div>

					<p class="text-sm leading-snug text-muted-foreground">
						What is downloaded: exercise names, thumbnails and attribution (author and
						licence) from {savedInstanceUrl || instanceUrl}. Pictures are cached only in this
						device's local media store, never in your records, backups or exports. wger
						media is licensed per entry, usually CC BY-SA, and each picture shows its author
						and licence.
					</p>

					{#if fieldError}
						<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
							{fieldError}
						</p>
					{/if}

					{#if savedMessage}
						<p role="status" class="rounded-lg bg-accent/15 px-4 py-3 text-base text-accent-text">
							{savedMessage}
						</p>
					{/if}

					{#if testResult}
						<p
							role={testResult.ok ? 'status' : 'alert'}
							class={testResult.ok
								? 'rounded-lg bg-accent/15 px-4 py-3 text-base text-accent-text'
								: 'rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive'}
						>
							{testResult.message}
						</p>
					{/if}

					<div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
						<Button type="submit" disabled={busy} class="min-h-11 w-full px-5 text-base sm:w-auto">
							<Image aria-hidden="true" /> {saving ? 'Saving…' : enabled ? 'Save wger settings' : 'Turn on wger media'}
						</Button>
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							onclick={() => void testConnection()}
							class="min-h-11 w-full px-5 text-base sm:w-auto"
						>
							<Wifi aria-hidden="true" /> {testing ? 'Testing…' : 'Test connection'}
						</Button>
						<Button
							id="remove-wger-trigger"
							type="button"
							variant="outline"
							disabled={busy || !hasStored}
							onclick={askRemove}
							class="min-h-11 w-full px-5 text-base sm:w-auto"
						>
							<Trash aria-hidden="true" /> {removing ? 'Removing…' : 'Remove settings'}
						</Button>
					</div>
				</div>
			</form>
		{/if}
	</Card.Content>
</Card.Root>

<AlertDialog.Root bind:open={showRemoveConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('remove-wger-cancel')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Remove wger settings from this device?</AlertDialog.Title>
			<AlertDialog.Description>
				This deletes the saved instance URL and API key. The exercise screens stop showing new
				wger media; pictures already cached stay on this device until you use Delete
				everything. You can set wger up again at any time.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if removeError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{removeError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="remove-wger-cancel" variant="outline" class="min-h-11 px-5 text-base">
				Keep wger settings
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={removing}
				onclick={() => void remove()}
				class="min-h-11 px-5 text-base"
			>
				{removing ? 'Removing…' : 'Remove wger settings'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

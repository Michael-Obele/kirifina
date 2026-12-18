<script lang="ts">
	import { Eye, EyeOff, KeyRound, Trash, Wifi } from '@lucide/svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import {
		directAIStorageWarning,
		getDirectAIProviderStore,
		validateDirectAIBaseUrl,
		type AIDraftMode,
		type DirectAIPlatformKind
	} from './secure-key-store.ts';
	import { testDirectAIConnection } from './direct-draft.ts';

	// "Direct AI provider" settings card (More > Server connection).
	// Self-contained: loads the device-local direct config from the
	// secure key store, edits it, saves it back through the same
	// store, and can test the endpoint with the typed values. The
	// API key is only ever written to that store — never synced,
	// backed up, exported or logged — and this component never
	// renders a saved key back into a log or announcement.

	let loading = $state(true);
	let loadError = $state('');
	let mode = $state<AIDraftMode>('server');
	let baseURL = $state('');
	let model = $state('');
	let apiKey = $state('');
	let showKey = $state(false);
	let consentGranted = $state(false);
	let storedBaseURL = $state('');
	let hasStored = $state(false);
	let platformKind = $state<DirectAIPlatformKind>('web');

	let fieldError = $state<string | null>(null);
	let baseUrlError = $state<string | null>(null);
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
			const store = getDirectAIProviderStore();
			platformKind = store.kind;
			const config = await store.get();
			mode = config.mode;
			baseURL = config.baseURL;
			model = config.model;
			apiKey = config.apiKey;
			consentGranted = config.directConsentGranted;
			storedBaseURL = config.baseURL;
			hasStored =
				config.mode === 'direct' ||
				config.baseURL.length > 0 ||
				config.model.length > 0 ||
				config.apiKey.length > 0;
		} catch (cause) {
			loadError = 'Direct AI settings could not be read on this device (' + describeCause(cause) + ').';
		} finally {
			loading = false;
		}
	}

	void load();

	const busy = $derived(saving || removing || testing);

	async function save(): Promise<void> {
		if (busy || loading) return;
		fieldError = null;
		baseUrlError = null;
		savedMessage = '';
		testResult = null;
		let normalizedBase = baseURL.trim();
		let nextConsent = consentGranted;
		if (normalizedBase.length > 0 || mode === 'direct') {
			const validated = validateDirectAIBaseUrl(baseURL);
			if (!validated.ok) {
				baseUrlError = validated.message;
				return;
			}
			normalizedBase = validated.url;
		}
		if (mode === 'direct') {
			if (model.trim().length === 0) {
				fieldError = 'Enter the model name your endpoint expects.';
				return;
			}
			if (apiKey.trim().length === 0) {
				fieldError = 'Enter your API key for direct mode, or switch back to Server mode.';
				return;
			}
			if (normalizedBase !== storedBaseURL) nextConsent = false;
		}
		saving = true;
		try {
			const store = getDirectAIProviderStore();
			await store.set({
				mode,
				baseURL: normalizedBase,
				model: model.trim(),
				apiKey: apiKey.trim(),
				directConsentGranted: nextConsent
			});
			const endpointChanged = normalizedBase !== storedBaseURL;
			baseURL = normalizedBase;
			storedBaseURL = normalizedBase;
			consentGranted = nextConsent;
			hasStored = true;
			savedMessage =
				mode === 'direct'
					? 'Direct API mode saved on this device.' +
						(endpointChanged
							? ' Because the endpoint changed, direct consent was reset — review it on the Routines screen before the next direct draft.'
							: '')
					: 'Server mode saved. Drafts go through your Kirifina server again.';
		} catch (cause) {
			fieldError =
				'Direct AI settings could not be saved on this device (' +
				describeCause(cause) +
				'). Nothing was changed.';
		} finally {
			saving = false;
		}
	}

	async function testConnection(): Promise<void> {
		if (busy || loading) return;
		fieldError = null;
		baseUrlError = null;
		testResult = null;
		const validated = validateDirectAIBaseUrl(baseURL);
		if (!validated.ok) {
			baseUrlError = validated.message;
			return;
		}
		testing = true;
		try {
			const result = await testDirectAIConnection({
				baseURL: validated.url,
				model: model.trim(),
				apiKey: apiKey.trim()
			});
			testResult = result.ok
				? { ok: true, message: result.message }
				: { ok: false, message: result.message };
		} catch {
			testResult = {
				ok: false,
				message: 'The connection test could not finish. Check the base URL and try again.'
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
			await getDirectAIProviderStore().remove();
			mode = 'server';
			baseURL = '';
			model = '';
			apiKey = '';
			showKey = false;
			consentGranted = false;
			storedBaseURL = '';
			hasStored = false;
			showRemoveConfirm = false;
			savedMessage =
				'Direct AI provider settings removed from this device. Server mode is selected again; drafts go through your Kirifina server.';
		} catch (cause) {
			removeError =
				'Direct AI settings could not be removed from this device (' +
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
			<KeyRound aria-hidden="true" class="size-6 shrink-0" /> Direct AI provider
		</Card.Title>
		<Card.Description class="text-base">
			An alternative to server drafts: Kirifina on this device calls an OpenAI-compatible
			endpoint of your choosing directly, with your own API key. Server mode stays the default
			and keeps working exactly as before.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if loading}
			<div aria-busy="true" aria-label="Loading direct AI provider settings" class="w-full">
				<div class="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
				<p class="mt-3 text-base text-muted-foreground">Loading direct AI provider settings from this device…</p>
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
					<fieldset>
						<legend class="text-base font-medium">Draft mode</legend>
						<div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
							<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base">
								<input
									type="radio"
									name="direct-ai-mode"
									value="server"
									bind:group={mode}
									disabled={busy}
									class="size-5 shrink-0"
								/>
								<span>
									<span class="block font-medium">Server</span>
									<span class="block text-sm leading-snug text-muted-foreground">
										Through your Kirifina server (default)
									</span>
								</span>
							</label>
							<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base">
								<input
									type="radio"
									name="direct-ai-mode"
									value="direct"
									bind:group={mode}
									disabled={busy}
									class="size-5 shrink-0"
								/>
								<span>
									<span class="block font-medium">Direct API</span>
									<span class="block text-sm leading-snug text-muted-foreground">
										Straight to your endpoint, key on this device
									</span>
								</span>
							</label>
						</div>
						<p class="mt-2 text-sm leading-snug text-muted-foreground">
							The mode also applies on the Routines screen’s Build my week panel. Saving a
							new endpoint resets direct consent, which you review again there.
						</p>
					</fieldset>

					<div>
						<Label for="direct-ai-base-url" class="text-base font-medium">Base URL</Label>
						<Input
							id="direct-ai-base-url"
							type="url"
							bind:value={baseURL}
							disabled={busy}
							autocomplete="off"
							inputmode="url"
							aria-invalid={baseUrlError !== null}
							aria-describedby={baseUrlError !== null
								? 'direct-ai-base-url-error'
								: 'direct-ai-base-url-hint'}
							class="mt-2 min-h-11 text-base"
							placeholder="https://api.example.com/v1"
						/>
						{#if baseUrlError}
							<p id="direct-ai-base-url-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
								{baseUrlError}
							</p>
						{:else}
							<p id="direct-ai-base-url-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
								The base of your OpenAI-compatible endpoint, usually ending in /v1. Plain
								http:// is only accepted for a loopback address on this device.
							</p>
						{/if}
					</div>

					<div>
						<Label for="direct-ai-model" class="text-base font-medium">Model name</Label>
						<Input
							id="direct-ai-model"
							type="text"
							bind:value={model}
							disabled={busy}
							autocomplete="off"
							aria-describedby="direct-ai-model-hint"
							class="mt-2 min-h-11 text-base"
							placeholder="The exact model id your endpoint expects"
						/>
						<p id="direct-ai-model-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							Free text, exactly as your endpoint names the model. The model name is only
							used for the request from this device; it is never stored in synced data.
						</p>
					</div>

					<div>
						<Label for="direct-ai-key" class="text-base font-medium">API key</Label>
						<div class="mt-2 flex gap-2">
							<Input
								id="direct-ai-key"
								type={showKey ? 'text' : 'password'}
								bind:value={apiKey}
								disabled={busy}
								autocomplete="off"
								aria-describedby="direct-ai-key-hint"
								class="min-h-11 min-w-0 flex-1 text-base"
								placeholder="Your endpoint’s API key"
							/>
							<Button
								type="button"
								variant="outline"
								disabled={busy}
								aria-pressed={showKey}
								aria-label={showKey ? 'Hide API key' : 'Show API key'}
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
						<p id="direct-ai-key-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							{directAIStorageWarning(platformKind)}
						</p>
						{#if consentGranted}
							<p class="mt-2 text-sm leading-snug text-muted-foreground">
								Direct consent is currently granted on this device for the saved endpoint.
								Switching back to Server mode here does not send anything; consent is only
								asked again before a direct draft.
							</p>
						{/if}
					</div>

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
							{saving ? 'Saving…' : 'Save provider settings'}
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
							id="remove-settings-trigger"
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
			document.getElementById('keep-settings')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const trigger = document.getElementById('remove-settings-trigger');
			if (trigger === null) return;
			event.preventDefault();
			trigger.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Remove direct AI provider settings?</AlertDialog.Title>
			<AlertDialog.Description>
				The base URL, model name and API key saved for the direct provider will be deleted from
				this device, and Draft mode goes back to Server. This cannot be undone; you would have to
				enter the endpoint and key again.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if removeError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{removeError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-settings" variant="outline" disabled={removing} class="min-h-11 px-5 text-base">
				Keep settings
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={removing}
				class="min-h-11 px-5 text-base"
				onclick={() => void remove()}
			>
				{removing ? 'Removing…' : 'Remove settings'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

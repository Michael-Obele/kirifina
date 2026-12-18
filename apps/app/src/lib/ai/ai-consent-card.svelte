<script lang="ts">
	import { RotateCcw, ShieldCheck, Sparkles } from '@lucide/svelte';
	import type { AIDraftConsentState } from '@kirifina/shared';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { ServerClient } from '$lib/sync/server-client';
	import { describeAIDraftError } from './draft.ts';

	let {
		serverUrl,
		signedInEmail
	}: { serverUrl: string | null; signedInEmail: string | null } = $props();

	type ConsentLoad = 'idle' | 'loading' | 'ready' | 'error';

	let loadState = $state<ConsentLoad>('idle');
	let consent = $state<AIDraftConsentState | null>(null);
	let loadError = $state('');
	let revokeOpen = $state(false);
	let revoking = $state(false);
	let revokeError = $state('');
	let announcement = $state('');
	let loadGeneration = 0;

	function formattedTimestamp(value: string | null): string {
		if (value === null) return 'Not recorded';
		const parsed = new Date(value);
		if (Number.isNaN(parsed.getTime())) return value;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
	}

	async function loadConsent(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		consent = null;
		revokeError = '';
		if (serverUrl === null || signedInEmail === null) {
			loadState = 'idle';
			return;
		}
		loadState = 'loading';
		try {
			const client = new ServerClient({ baseUrl: serverUrl });
			const state = await client.getAIConsent();
			if (!isCurrent()) return;
			consent = state;
			loadState = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			loadError = describeAIDraftError(cause).message;
			loadState = 'error';
		}
	}

	$effect(() => {
		void serverUrl;
		void signedInEmail;
		void loadConsent();
	});

	async function revokeConsent(): Promise<void> {
		if (revoking || serverUrl === null) return;
		revoking = true;
		revokeError = '';
		try {
			const client = new ServerClient({ baseUrl: serverUrl });
			consent = await client.setAIConsent(false);
			revokeOpen = false;
			announcement =
				'AI consent revoked on your server. Build my week stays off until you allow it again on the Routines screen. The manual builder keeps working.';
		} catch (cause) {
			revokeError = describeAIDraftError(cause).message;
		} finally {
			revoking = false;
		}
	}
</script>

<Card.Root class="mt-6 w-full">
	<Card.Header>
		<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
			<ShieldCheck aria-hidden="true" class="size-6 shrink-0" /> AI drafting consent
		</Card.Title>
		<Card.Description class="text-base">
			AI drafts are off until you allow them. Consent is stored on your server account and
			checked there before any provider call; revoking it here stops future drafts.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
		{#if signedInEmail === null}
			<p class="text-base leading-relaxed text-muted-foreground">
				Sign in to your server above to see or revoke AI consent for this account. Without
				sign-in nothing leaves this device, and the Routines screen explains what would be
				sent before asking for consent.
			</p>
		{:else if loadState === 'loading' || loadState === 'idle'}
			<div aria-busy="true" aria-label="Checking AI consent" class="w-full">
				<div class="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
				<p class="mt-3 text-base text-muted-foreground">Checking AI consent for {signedInEmail}…</p>
			</div>
		{:else if loadState === 'error'}
			<p role="alert" class="text-base leading-relaxed text-destructive">
				AI consent could not be read from your server. {loadError}
			</p>
			<Button type="button" variant="outline" onclick={() => void loadConsent()} class="mt-3 min-h-11 px-4 text-base">
				<RotateCcw aria-hidden="true" /> Check consent again
			</Button>
		{:else if consent !== null && consent.consented}
			<div class="flex flex-wrap items-center gap-3">
				<Badge variant="default" class="h-auto px-3 py-1 text-sm">
					<Sparkles aria-hidden="true" /> AI drafts allowed
				</Badge>
				<p class="text-base text-muted-foreground">Allowed since {formattedTimestamp(consent.grantedAt)}</p>
			</div>
			<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
				Build my week on the Routines screen can send your goal, days, equipment, places,
				experience, constraints text, catalogue ids and the recent-training summary you
				inspect there — to your server first, then to an AI provider configured on it.
			</p>
			{#if revokeError}
				<p role="alert" class="mt-3 text-base text-destructive">{revokeError}</p>
			{/if}
			<Button
				id="revoke-consent-trigger"
				type="button"
				variant="outline"
				disabled={revoking}
				onclick={() => {
					revokeError = '';
					revokeOpen = true;
				}}
				class="mt-4 min-h-11 px-4 text-base"
			>
				<ShieldCheck aria-hidden="true" /> Revoke AI consent…
			</Button>
		{:else}
			<div class="flex flex-wrap items-center gap-3">
				<Badge variant="outline" class="h-auto px-3 py-1 text-sm">AI drafts off</Badge>
				{#if consent?.revokedAt}
					<p class="text-base text-muted-foreground">Revoked {formattedTimestamp(consent.revokedAt)}</p>
				{/if}
			</div>
			<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
				No AI draft can be requested for this account. You can allow it again from the
				consent screen on the Routines page, which lists exactly what would be sent first.
			</p>
		{/if}
	</Card.Content>
</Card.Root>

<AlertDialog.Root
	bind:open={revokeOpen}
	onOpenChange={(open) => {
		// Never close mid-revoke: the dialog stays until the async
		// revoke settles, so its error stays visible on failure.
		if (!open && revoking) revokeOpen = true;
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-consent')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const trigger = document.getElementById('revoke-consent-trigger');
			if (trigger === null) return;
			event.preventDefault();
			trigger.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Revoke AI consent?</AlertDialog.Title>
			<AlertDialog.Description>
				Your server will stop allowing AI draft requests for this account. Drafts you already
				saved stay as normal routines. You can allow AI drafts again later from the Routines
				screen.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if revokeError}
			<p role="alert" class="text-base text-destructive">{revokeError}</p>
		{/if}
		<AlertDialog.Footer>
			<Button
				id="keep-consent"
				type="button"
				variant="outline"
				disabled={revoking}
				onclick={() => (revokeOpen = false)}
				class="min-h-11 px-5 text-base"
			>
				Keep consent
			</Button>
			<Button
				type="button"
				disabled={revoking}
				onclick={() => void revokeConsent()}
				class="min-h-11 px-5 text-base"
			>
				{revoking ? 'Revoking…' : 'Revoke consent'}
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
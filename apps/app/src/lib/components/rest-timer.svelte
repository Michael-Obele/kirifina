<script lang="ts">
	import { onMount } from 'svelte';
	import { Pause, Play, RotateCcw, SkipForward, Timer, Volume2, VolumeX, Vibrate } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import {
		clampRestDurationSec,
		formatCountdownSec,
		getRestSnapshot,
		resumeRestEndsAt,
		nudgedRemainingSec
	} from '$lib/session/rest-timer';

	type RestTimerProps = {
		/** Rest length in seconds. Editable before or during a rest. */
		durationSec?: number;
		/** Wall-clock target end time (ms). Null when idle or paused. */
		endsAt?: number | null;
		/** Frozen remainder while paused. Null while running. */
		pausedRemainingSec?: number | null;
		/** Target end time already announced, so a reload does not beep again. */
		notifiedEndsAt?: number | null;
		soundEnabled?: boolean;
		vibrationEnabled?: boolean;
		/** Disable every control (e.g. while the workout is finishing). */
		disabled?: boolean;
		onFinish?: () => void;
	};

	let {
		durationSec = $bindable(90),
		endsAt = $bindable(null),
		pausedRemainingSec = $bindable(null),
		notifiedEndsAt = $bindable(null),
		soundEnabled = $bindable(true),
		vibrationEnabled = $bindable(false),
		disabled = false,
		onFinish
	}: RestTimerProps = $props();

	let nowMs = $state(Date.now());
	let reducedMotion = $state(false);
	// Phone keeps the timer compact: the big ring and the settings fold away,
	// leaving the countdown, status and the controls that act on the rest.
	let settingsOpen = $state(false);
	let durationError = $state<string | null>(null);
	let awayEndsAt = $state<number | null>(null);
	let finishedOvershootSec = $state<number | null>(null);

	const snapshot = $derived(
		getRestSnapshot({ endsAt, durationSec, nowMs, pausedRemainingSec })
	);
	const countdownText = $derived(formatCountdownSec(snapshot.remainingSec));
	const progressPercent = $derived(Math.round(snapshot.progress * 100));
	const isFinished = $derived(snapshot.status === 'finished');
	const finishedAway = $derived(isFinished && endsAt !== null && awayEndsAt === endsAt);
	const statusText = $derived.by(() => {
		if (snapshot.status === 'running') return 'Resting between sets';
		if (snapshot.status === 'paused') return 'Rest paused';
		if (snapshot.status === 'finished') {
			return finishedAway
				? 'Rest finished while away · finished ' +
					formatCountdownSec(finishedOvershootSec ?? snapshot.overshootSec) +
					' ago'
				: 'Rest finished';
		}
		return 'Rest timer ready';
	});

	const RING_RADIUS = 54;
	const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
	const ringOffset = $derived(RING_CIRCUMFERENCE * (1 - snapshot.progress));
	const steppedFilled = $derived(Math.round(snapshot.progress * 12));

	onMount(() => {
		const query = window.matchMedia('(prefers-reduced-motion: reduce)');
		reducedMotion = query.matches;
		const onChange = (event: MediaQueryListEvent) => {
			reducedMotion = event.matches;
		};
		query.addEventListener('change', onChange);
		const wide = window.matchMedia('(min-width: 640px)');
		settingsOpen = wide.matches;
		const onWideChange = (event: MediaQueryListEvent) => {
			settingsOpen = event.matches;
		};
		wide.addEventListener('change', onWideChange);
		return () => {
			query.removeEventListener('change', onChange);
			wide.removeEventListener('change', onWideChange);
		};
	});

	// Tick a quarter-second while a target exists. The display always derives
	// from endsAt and the wall clock, so sleep or backgrounding cannot drift it.
	$effect(() => {
		// Tick only while running. The interval clears itself at the target,
		// so a finished or paused timer never keeps announcing ticking copy.
		if (endsAt === null || pausedRemainingSec !== null) return;
		if (Date.now() >= endsAt) {
			nowMs = Date.now();
			return;
		}
		const target = endsAt;
		nowMs = Date.now();
		const onVisible = () => {
			nowMs = Date.now();
		};
		document.addEventListener('visibilitychange', onVisible);
		const interval = window.setInterval(() => {
			nowMs = Date.now();
			if (Date.now() >= target) window.clearInterval(interval);
		}, 250);
		return () => {
			window.clearInterval(interval);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	async function playFinishBeep(): Promise<void> {
		let context: AudioContext | null = null;
		try {
			const AudioCtor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!AudioCtor) return;
			context = new AudioCtor();
			// A context created without a user gesture starts suspended and
			// silently swallows scheduling, so resume first and only play
			// once it is actually running.
			if (context.state === 'suspended') await context.resume();
			if (context.state !== 'running') {
				await context.close().catch(() => undefined);
				return;
			}
			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.type = 'sine';
			oscillator.frequency.value = 880;
			gain.gain.setValueAtTime(0.12, context.currentTime);
			gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.45);
			oscillator.connect(gain);
			gain.connect(context.destination);
			oscillator.start();
			oscillator.stop(context.currentTime + 0.5);
			const activeContext = context;
			window.setTimeout(() => void activeContext.close(), 700);
		} catch {
			// Sound is a nicety; a blocked AudioContext never breaks logging.
			if (context) void context.close().catch(() => undefined);
		}
	}

	// Re-key the finished/away state whenever the parent replaces endsAt
	// (e.g. a new set completion), so a stale overshoot from the previous
	// rest is never shown for the new one. A plain variable tracks the last
	// target; the effect only reacts to endsAt itself.
	let previousEndsAt: number | null = endsAt;
	$effect(() => {
		const currentEndsAt = endsAt;
		if (currentEndsAt !== previousEndsAt) {
			previousEndsAt = currentEndsAt;
			finishedOvershootSec = null;
			awayEndsAt = null;
		}
	});

	// Freeze the finished overshoot the first time this target reads as
	// finished, so the live status text stops changing after the transition.
	$effect(() => {
		if (snapshot.status !== 'finished' || endsAt === null) return;
		if (finishedOvershootSec === null) finishedOvershootSec = snapshot.overshootSec;
	});

	// Fire sound/vibration exactly once when this target finishes. A rest
	// that expired while the app was away or killed (large overshoot on
	// reopen) is only marked notified: beeping about a rest that ended
	// long ago would be a startle, not a cue.
	$effect(() => {
		if (snapshot.status !== 'finished' || endsAt === null) return;
		if (notifiedEndsAt === endsAt) return;
		const finishedWhileAway = snapshot.overshootSec >= 3;
		if (finishedWhileAway) awayEndsAt = endsAt;
		notifiedEndsAt = endsAt;
		if (!finishedWhileAway) {
			if (soundEnabled) void playFinishBeep();
			if (vibrationEnabled && 'vibrate' in navigator) {
				try {
					navigator.vibrate(200);
				} catch {
					// Vibration support varies; ignore failures.
				}
			}
		}
		onFinish?.();
	});

	function startRest(): void {
		if (disabled) return;
		const now = Date.now();
		nowMs = now;
		endsAt = now + clampRestDurationSec(durationSec) * 1000;
		pausedRemainingSec = null;
		notifiedEndsAt = null;
		awayEndsAt = null;
		finishedOvershootSec = null;
	}

	function pauseRest(): void {
		if (disabled) return;
		pausedRemainingSec = snapshot.remainingSec;
		endsAt = null;
	}

	function resumeRest(): void {
		if (disabled) return;
		if (pausedRemainingSec === null) return;
		const now = Date.now();
		nowMs = now;
		endsAt = resumeRestEndsAt(pausedRemainingSec, now);
		pausedRemainingSec = null;
		finishedOvershootSec = null;
	}

	/** Nudge the remaining rest by deltaSec (the -15s/+15s pills). Running
	 * rests re-arm from the wall clock at the nudged remainder; paused
	 * rests just change the frozen remainder. Lengthening past the
	 * original duration raises durationSec too, so the snapshot cap
	 * never truncates the display. Nudging down to zero skips the rest. */
	function nudgeRest(deltaSec: number): void {
		if (disabled) return;
		if (pausedRemainingSec !== null) {
			const next = nudgedRemainingSec(pausedRemainingSec, deltaSec);
			pausedRemainingSec = next;
			if (next > 0) durationSec = Math.max(clampRestDurationSec(durationSec), next);
			return;
		}
		if (endsAt === null || snapshot.status !== 'running') return;
		const next = nudgedRemainingSec(snapshot.remainingSec, deltaSec);
		if (next === 0) {
			skipRest();
			return;
		}
		const now = Date.now();
		nowMs = now;
		durationSec = Math.max(clampRestDurationSec(durationSec), next);
		endsAt = now + next * 1000;
		notifiedEndsAt = null;
		awayEndsAt = null;
		finishedOvershootSec = null;
	}

	function resetRest(): void {
		if (disabled) return;
		endsAt = null;
		pausedRemainingSec = null;
		notifiedEndsAt = null;
		awayEndsAt = null;
		finishedOvershootSec = null;
	}

	function skipRest(): void {
		if (disabled) return;
		endsAt = null;
		pausedRemainingSec = null;
		finishedOvershootSec = null;
	}

	function onDurationChange(event: Event): void {
		if (disabled) return;
		const target = event.currentTarget as HTMLInputElement;
		const raw = target.value.trim();
		const value = Number(raw);
		if (raw.length === 0 || !Number.isInteger(value) || value < 1 || value > 3600) {
			durationError = 'Rest must be a whole number of seconds between 1 and 3600.';
			target.value = String(durationSec);
			return;
		}
		durationError = null;
		durationSec = value;
		if (pausedRemainingSec !== null) {
			pausedRemainingSec = value;
			return;
		}
		if (endsAt !== null && snapshot.status === 'running') {
			// Editing while a rest is running restarts the countdown at the
			// new length. After a rest has finished, editing the length only
			// changes the default for the next rest.
			const now = Date.now();
			nowMs = now;
			endsAt = now + value * 1000;
			notifiedEndsAt = null;
			awayEndsAt = null;
			finishedOvershootSec = null;
		}
	}
</script>

<section aria-labelledby="rest-timer-heading" class="rounded-lg border border-border bg-card p-4">
	<div class="flex items-center gap-2">
		<Timer aria-hidden="true" class="size-5 shrink-0 text-primary-text" />
		<h2 id="rest-timer-heading" class="font-heading text-2xl font-semibold uppercase tracking-wide">
			Rest timer
		</h2>
		<span class="ml-auto font-heading text-3xl font-semibold tabular-nums leading-none sm:hidden">
			{countdownText}
		</span>
	</div>

	<div class="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:gap-6">
		{#if reducedMotion}
			<div class="hidden w-full max-w-xs flex-1 sm:block">
				<p class="text-center font-heading text-6xl font-semibold tabular-nums leading-none" aria-hidden="true">
					{countdownText}
				</p>
				<div
					role="progressbar"
					aria-label="Rest progress"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={progressPercent}
					class="mt-4 grid grid-cols-12 gap-1"
				>
					{#each Array.from({ length: 12 }, (_, index) => index) as index (index)}
						<span
							aria-hidden="true"
							class="h-3 rounded-sm {index < steppedFilled ? 'bg-chart-1' : 'bg-muted'}"
						></span>
					{/each}
				</div>
				<p class="mt-2 text-center text-sm text-muted-foreground">{progressPercent}% of rest left</p>
			</div>
		{:else}
			<div class="relative hidden size-36 shrink-0 sm:block">
				<svg viewBox="0 0 120 120" class="size-36 -rotate-90" aria-hidden="true">
					<circle cx="60" cy="60" r={RING_RADIUS} fill="none" stroke-width="10" class="stroke-muted" />
					<circle
						cx="60"
						cy="60"
						r={RING_RADIUS}
						fill="none"
						stroke-width="10"
						stroke-linecap="round"
						class="stroke-chart-1 transition-[stroke-dashoffset] duration-200 ease-linear"
						stroke-dasharray={RING_CIRCUMFERENCE}
						stroke-dashoffset={ringOffset}
					/>
				</svg>
				<div class="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
					<span class="font-heading text-4xl font-semibold tabular-nums leading-none">{countdownText}</span>
				</div>
				<span class="sr-only" role="progressbar" aria-label="Rest progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}></span>
			</div>
		{/if}

		<div class="min-w-0 flex-1 text-center sm:text-left">
			<p class="text-base font-medium" role="status" aria-live="polite">{statusText}</p>
			{#if isFinished && !finishedAway}
				<p class="mt-1 text-base text-muted-foreground">Start the next set when you are ready.</p>
			{:else if snapshot.status === 'idle'}
				<p class="mt-1 text-base text-muted-foreground">
					Completing a set starts the rest automatically.
				</p>
			{/if}
			<div class="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
				{#if snapshot.status === 'paused'}
					<Button type="button" disabled={disabled} onclick={resumeRest} class="min-h-11 min-w-11 px-4 text-base">
						<Play aria-hidden="true" /> Resume
					</Button>
				{:else if snapshot.status === 'running'}
					<Button type="button" disabled={disabled} onclick={pauseRest} class="min-h-11 min-w-11 px-4 text-base">
						<Pause aria-hidden="true" /> Pause
					</Button>
				{:else}
					<Button type="button" disabled={disabled} onclick={startRest} class="min-h-11 min-w-11 px-4 text-base">
						<Play aria-hidden="true" /> Start rest
					</Button>
				{/if}
				{#if snapshot.status === 'running' || snapshot.status === 'paused'}
					<Button type="button" variant="outline" disabled={disabled} onclick={() => nudgeRest(-15)} aria-label="Rest 15 seconds less" class="min-h-11 min-w-11 px-3 text-base tabular-nums">
						-15s
					</Button>
					<Button type="button" variant="outline" disabled={disabled} onclick={() => nudgeRest(15)} aria-label="Rest 15 seconds more" class="min-h-11 min-w-11 px-3 text-base tabular-nums">
						+15s
					</Button>
				{/if}
				<Button type="button" variant="outline" disabled={disabled} onclick={resetRest} class="min-h-11 min-w-11 px-4 text-base">
					<RotateCcw aria-hidden="true" /> Reset
				</Button>
				{#if snapshot.status === 'running' || snapshot.status === 'paused'}
					<Button type="button" variant="outline" disabled={disabled} onclick={skipRest} class="min-h-11 min-w-11 px-4 text-base">
						<SkipForward aria-hidden="true" /> Skip rest
					</Button>
				{/if}
			</div>
		</div>
	</div>

	<div class="mt-3 flex items-center gap-2 sm:hidden">
		<div class="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
			<div
				class="h-full rounded-full bg-chart-1 transition-[width] duration-200 ease-linear motion-reduce:transition-none"
				style="width: {progressPercent}%"
			></div>
		</div>
		<span class="text-sm tabular-nums text-muted-foreground">{progressPercent}%</span>
	</div>

	<details bind:open={settingsOpen} class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center text-base font-medium sm:hidden">
			Timer settings
		</summary>
		<div class="mt-2 max-w-xs sm:mt-0">
			<label for="rest-duration" class="text-base font-medium">Rest seconds</label>
			<Input
				id="rest-duration"
				type="number"
				inputmode="numeric"
				min={1}
				max={3600}
				step={15}
				value={durationSec}
				disabled={disabled}
				onchange={onDurationChange}
				aria-invalid={durationError !== null}
				aria-describedby={durationError ? 'rest-duration-error' : 'rest-duration-hint'}
				class="mt-2 min-h-11 text-base tabular-nums md:text-base"
			/>
			{#if durationError}
				<p id="rest-duration-error" role="alert" class="mt-2 text-sm text-destructive">{durationError}</p>
			{:else}
				<p id="rest-duration-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
					Used for this workout and saved on this device. Changing it while resting restarts
					the countdown.
				</p>
			{/if}
		</div>

		<div class="mt-4 grid gap-2 sm:grid-cols-2">
			<div class="flex min-h-11 items-center gap-3">
				<Switch id="rest-sound" bind:checked={soundEnabled} disabled={disabled} class="shrink-0" />
				<Label for="rest-sound" class="flex min-h-11 cursor-pointer items-center gap-2 text-base">
					{#if soundEnabled}
						<Volume2 aria-hidden="true" class="size-5 shrink-0" />
					{:else}
						<VolumeX aria-hidden="true" class="size-5 shrink-0" />
					{/if}
					Sound when rest finishes
				</Label>
			</div>
			<div class="flex min-h-11 items-center gap-3">
				<Switch id="rest-vibrate" bind:checked={vibrationEnabled} disabled={disabled} class="shrink-0" />
				<Label for="rest-vibrate" class="flex min-h-11 cursor-pointer items-center gap-2 text-base">
					<Vibrate aria-hidden="true" class="size-5 shrink-0" />
					Vibrate once when rest finishes
				</Label>
			</div>
		</div>
	</details>
</section>
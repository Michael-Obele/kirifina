<script lang="ts">
	import {
		ArrowRight,
		ArrowUpRight,
		Check,
		ChevronDown,
		CircleCheck,
		FileDown,
		FileUp,
		HardDrive,
		MonitorSmartphone,
		Plane,
		RefreshCw,
		Server,
		UserX
	} from '@lucide/svelte';
	import { asset as assetPath, resolve } from '$app/paths';
	import BrandMark from '$lib/components/brand-mark.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import FlameRing from '$lib/components/welcome/flame-ring.svelte';
	import WelcomeNav from '$lib/components/welcome/welcome-nav.svelte';

	const repo = 'https://github.com/Michael-Obele/kirifina';
	const releases = repo + '/releases';

	const proof = [
		{
			icon: Plane,
			claim: 'Airplane mode, full function',
			detail: 'Offline is the default, not a fallback.'
		},
		{
			icon: UserX,
			claim: 'No account to log a set',
			detail: 'The app runs from your device copy. A server only exists if you connect one.'
		},
		{
			icon: FileDown,
			claim: 'Seven import formats',
			detail: 'Hevy, Strong, Lyfta, Liftosaur, JEFIT, StrongLifts and FitNotes.'
		},
		{
			icon: MonitorSmartphone,
			claim: 'One build, three platforms',
			detail: 'The same SvelteKit build on web, Android and desktop.'
		},
		{
			icon: Server,
			claim: 'Sync is optional',
			detail: 'Run the Bun server yourself, or never connect one.'
		}
	];

	const features = [
		{
			title: 'The tap is the save.',
			body: 'A set writes to your device the moment you tap it. No spinner between the last rep and the next one.',
			visual: 'save'
		},
		{
			title: 'Pick muscles, not menus.',
			body: 'Tap the body map and exercises match as a primary or secondary muscle. Then narrow by the equipment you actually have.',
			visual: 'muscles'
		},
		{
			title: 'Rest without watching the clock.',
			body: 'The timer counts down from your target even if you leave the app. It ends with one sound and one vibration, if you want them.',
			visual: 'timer'
		},
		{
			title: 'Plans that move forward, and back off.',
			body: 'Routines repeat week to week with progression built in. A deload week eases the load without retyping a single set.',
			visual: 'routine'
		},
		{
			title: 'Numbers with a paper trail.',
			body: 'Volume, records, estimated 1RM, streaks and a muscle heatmap all come from logged sets. Nothing is invented.',
			visual: 'chart'
		},
		{
			title: 'Your data has an exit.',
			body: 'Import from seven apps, export CSV, take a ZIP backup, or sync to your own server. Your history is never trapped here.',
			visual: 'data'
		}
	] as const;

	const steps = [
		{ title: 'Open it', body: 'Use the web app, sideload the Android APK, or run the desktop bundle.' },
		{
			title: 'Pick today',
			body: 'Start a routine, or tap the muscles you want and choose from the matches.'
		},
		{ title: 'Log the set', body: 'Weight, reps, RPE or RIR. The rest timer runs while you do.' },
		{
			title: 'Finish and keep it',
			body: 'History, progress and records update. Back up, export, or sync.'
		}
	];

	const faqs = [
		{
			q: 'Do I need an account?',
			a: 'No. The app runs from the copy on your device. An account only exists if you connect a sync server.'
		},
		{
			q: 'Does it really work offline?',
			a: 'Yes. Offline is the default. Only sync and the optional AI draft need a network.'
		},
		{
			q: 'Which devices does it run on?',
			a: 'Web, Android, Windows, macOS and Linux. There is no iPhone app.'
		},
		{
			q: 'Can I bring my old workout history?',
			a: 'Yes, from Hevy, Strong, Lyfta, Liftosaur, JEFIT, StrongLifts and FitNotes. You can also export CSV and take a ZIP backup.'
		},
		{
			q: 'Where is my data stored?',
			a: 'In your browser or app storage on your device. It leaves only when you export it or connect your own server.'
		},
		{
			q: 'How does sync work?',
			a: 'It is optional. You run the Bun server with Postgres, connect your devices, and the app syncs records with conflict handling. With no server, everything still works on one device.'
		},
		{
			q: 'Is there an iPhone app?',
			a: 'No. Android, desktop and web only.'
		},
		{
			q: 'Is Kirifina open source?',
			a: 'No. The source is public, but the code is all rights reserved. The NOTICE file has the terms.'
		},
		{
			q: 'Is there AI in it?',
			a: 'It is off by default. If you turn it on and give consent, the server can draft a routine from the catalogue. The manual builder works without it.'
		}
	];

	const screens = [
		{
			src: assetPath('welcome/screen-picker.webp'),
			width: 390,
			height: 844,
			wide: false,
			caption: 'Choose exercises: pick a muscle, then narrow by equipment.',
			alt: 'Choose exercises screen: chest selected, a search field and an exercise list with equipment filters.'
		},
		{
			src: assetPath('welcome/screen-session-light.webp'),
			width: 390,
			height: 844,
			wide: false,
			caption: 'Mid-session in the light theme: exercise art, the set list and rest options.',
			alt: 'Session screen in the light theme: bench press exercise art with frame controls above the set list and rest timer options.'
		},
		{
			src: assetPath('welcome/screen-progress.webp'),
			width: 390,
			height: 844,
			wide: false,
			caption: 'Progress: every number traces back to a logged set.',
			alt: 'Progress screen: workouts this week, the week goal and the current streak, followed by volume figures.'
		},
		{
			src: assetPath('welcome/screen-routines.webp'),
			width: 390,
			height: 844,
			wide: false,
			caption: 'Routines: weekly plans with rotation and deload weeks.',
			alt: 'Routines screen: a push pull legs routine with day templates, the last done date and the next day in the rotation.'
		},
		{
			src: assetPath('welcome/screen-complete.webp'),
			width: 1179,
			height: 875,
			wide: true,
			caption: 'Finished: duration, volume, sets and records, saved on this device.',
			alt: 'Workout complete summary on desktop: duration, volume, sets done and records, with a saved on this device note.'
		},
		{
			src: assetPath('welcome/screen-data.webp'),
			width: 1200,
			height: 900,
			wide: true,
			caption: 'Your history comes in and goes out: import, CSV export, ZIP backup.',
			alt: 'Data screen on desktop: backup, restore and export controls, with import and server rows.'
		}
	];

	const footerColumns = [
		{
			title: 'Product',
			links: [
				{ label: 'Web app', href: resolve('/') },
				{ label: 'Android APK', href: releases },
				{ label: 'Desktop releases', href: releases },
				{ label: 'Changelog', href: repo + '/blob/main/CHANGELOG.md' }
			]
		},
		{
			title: 'Project',
			links: [
				{ label: 'GitHub', href: repo },
				{ label: 'README', href: repo + '#readme' },
				{ label: 'Contributing', href: repo + '/blob/main/CONTRIBUTING.md' },
				{ label: 'NOTICE and licence', href: repo + '/blob/main/NOTICE' }
			]
		},
		{
			title: 'Data',
			links: [
				{ label: 'Import, backup and export', href: resolve('/more/data') },
				{ label: 'Sync server README', href: repo + '/blob/main/apps/server/README.md' }
			]
		}
	];
</script>

<svelte:head>
	<meta
		name="description"
		content="Kirifina is an offline-first workout log and planner for web, Android and desktop. Log sets without a signal or an account, and sync only if you want to."
	/>
	<meta property="og:title" content="Kirifina · No signal. No account. No wait." />
	<meta
		property="og:description"
		content="Offline-first workout log and planner. Your training log keeps working, wherever you train."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:image" content="https://michael-obele.github.io/kirifina/welcome/og.png" />
	<meta name="theme-color" content="#0F172A" />
	<link rel="preload" as="image" href={assetPath('welcome/hero-session.webp')} />
</svelte:head>

<div class="welcome min-h-dvh bg-(--w-canvas) text-(--w-text)">
	<a
		href="#main"
		class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-(--w-action) focus:px-4 focus:font-medium focus:text-(--w-ink)"
	>
		Skip to content
	</a>

	<WelcomeNav />

	<main id="main" tabindex="-1" class="focus:outline-none">
		<!-- 1. Hero -->
		<section
			id="top"
			aria-labelledby="hero-heading"
			class="scroll-mt-20 lg:scroll-mt-24 hero-rules relative overflow-hidden border-b border-(--w-rule) px-5 pb-16 pt-10 md:px-6 md:pb-24 md:pt-16 lg:px-8 lg:pb-28 lg:pt-20"
		>
			<div
				class="relative mx-auto grid w-full max-w-7xl items-center gap-12 lg:grid-cols-12 lg:gap-8"
			>
				<div class="lg:col-span-7">
					<p class="eyebrow">Offline-first workout log and planner</p>
					<h1
						id="hero-heading"
						class="hero-title mt-4 font-heading font-semibold text-(--w-text)"
					>
						<span class="block">No signal.</span>
						<span class="block">No account.</span>
						<span class="block">No wait.</span>
					</h1>
					<p class="mt-6 max-w-xl text-lg leading-relaxed text-(--w-muted)">
						Kirifina logs your sets on the device in your hand. Rest timer, routines and
						progress all work in airplane mode. Sync across your own devices only if you
						want it.
					</p>
					<div class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
						<Button href={resolve('/')} class="min-h-12 px-6 text-base font-semibold">
							Open the web app
							<ArrowRight aria-hidden="true" />
						</Button>
						<a
							href={releases}
							target="_blank"
							rel="noopener noreferrer"
							class="group inline-flex min-h-11 items-center gap-1.5 text-base font-medium text-(--w-text) underline decoration-(--w-subtle) underline-offset-4 transition-colors duration-200 hover:decoration-(--w-text) motion-reduce:transition-none"
						>
							Android and desktop builds
							<ArrowUpRight
								aria-hidden="true"
								class="size-4 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-hover:translate-y-0"
							/>
							<span class="sr-only">(opens in a new tab)</span>
						</a>
					</div>
					<p class="mt-3 text-sm text-(--w-subtle)">No signup. The web app opens into Today.</p>
					<p class="mt-10 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-(--w-muted)">
						<span>Web</span>
						<span aria-hidden="true" class="text-(--w-subtle)">·</span>
						<span>Android</span>
						<span aria-hidden="true" class="text-(--w-subtle)">·</span>
						<span>Windows</span>
						<span aria-hidden="true" class="text-(--w-subtle)">·</span>
						<span>macOS</span>
						<span aria-hidden="true" class="text-(--w-subtle)">·</span>
						<span>Linux</span>
						<span aria-hidden="true" class="text-(--w-subtle)">·</span>
						<span class="text-(--w-subtle)">No iPhone app</span>
					</p>
				</div>

				<div class="relative flex justify-center lg:col-span-5 lg:justify-end">
					<FlameRing
						class="pointer-events-none absolute left-1/2 top-1/2 w-[420px] -translate-x-1/2 -translate-y-1/2 text-(--w-rule) sm:w-[520px] lg:w-[620px]"
					/>
					<figure
						class="relative w-[248px] overflow-hidden rounded-xl border border-(--w-rule) bg-(--w-raised) sm:w-[288px] lg:mr-[-72px] lg:w-[300px]"
					>
						<img
							src={assetPath('welcome/hero-session.webp')}
							width="390"
							height="844"
							alt="Kirifina Train session in dark theme: a chest workout with sets done, volume and the set list."
							class="block h-auto w-full"
							fetchpriority="high"
							decoding="async"
						/>
					</figure>
				</div>
			</div>
		</section>

		<!-- 2. Proof -->
		<section
			id="proof"
			aria-labelledby="proof-heading"
			class="scroll-mt-20 lg:scroll-mt-24 border-b border-(--w-rule) px-5 py-16 md:px-6 md:py-24 lg:px-8 lg:py-36"
		>
			<div class="mx-auto w-full max-w-7xl">
				<p class="eyebrow">01 / Proof</p>
				<div class="mt-4 grid gap-6 lg:grid-cols-12 lg:items-end">
					<h2 id="proof-heading" class="h2 lg:col-span-6">Check it before you trust it.</h2>
					<p
						class="max-w-[62ch] text-lg leading-relaxed text-(--w-muted) lg:col-span-5 lg:col-start-8"
					>
						There are no star ratings to show you yet. Here is what you can verify
						yourself.
					</p>
				</div>

				<ul
					class="mt-12 grid list-none gap-8 p-0 sm:grid-cols-2 lg:mt-16 lg:grid-cols-5 lg:gap-0 lg:divide-x lg:divide-(--w-rule)"
				>
					{#each proof as item (item.claim)}
						{@const Icon = item.icon}
						<li class="lg:px-6 lg:first:pl-0 lg:last:pr-0">
							<Icon aria-hidden="true" class="size-5 text-(--w-subtle)" />
							<h3 class="mt-4 font-heading text-xl font-semibold uppercase tracking-wide">
								{item.claim}
							</h3>
							<p class="mt-1.5 text-sm leading-relaxed text-(--w-muted)">{item.detail}</p>
						</li>
					{/each}
				</ul>

				<p
					class="mt-12 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-(--w-rule) pt-6 text-base text-(--w-muted) lg:mt-16"
				>
					Open the web app, turn off your network, and log a set.
					<span class="font-medium text-(--w-text)">That is the demo.</span>
				</p>
			</div>
		</section>

		<!-- 3. Features -->
		<section
			id="features"
			aria-labelledby="features-heading"
			class="scroll-mt-20 lg:scroll-mt-24 border-b border-(--w-rule) px-5 py-16 md:px-6 md:py-24 lg:px-8 lg:py-36"
		>
			<div class="mx-auto w-full max-w-7xl">
				<p class="eyebrow">02 / Features</p>
				<h2 id="features-heading" class="h2 mt-4 max-w-3xl">
					The parts you use between sets.
				</h2>
				<p class="mt-4 max-w-[62ch] text-lg leading-relaxed text-(--w-muted)">
					No onboarding tour. These are the six things you will do most.
				</p>

				<ol class="mt-12 list-none p-0">
					{#each features as feature, index (feature.title)}
						<li
							class="grid gap-8 border-t border-(--w-rule) py-10 last:border-b lg:grid-cols-12 lg:gap-8 lg:py-14"
						>
							<div class="lg:col-span-5">
								<p
									class="font-heading text-sm font-semibold uppercase tracking-[0.2em] text-(--w-action)"
								>
									{String(index + 1).padStart(2, '0')}
								</p>
								<h3 class="h3 mt-3 max-w-md">{feature.title}</h3>
								<p class="mt-3 max-w-[52ch] text-base leading-relaxed text-(--w-muted)">
									{feature.body}
								</p>
							</div>

							<div class="lg:col-span-6 lg:col-start-7" aria-hidden="true">
								{#if feature.visual === 'save'}
									<div class="rounded-xl border border-(--w-rule) bg-(--w-raised) p-4 sm:p-5">
										<div class="flex items-start justify-between gap-4 border-b border-(--w-rule) pb-4">
											<div>
												<p class="text-sm font-medium">Bench press</p>
												<p class="mt-0.5 text-xs text-(--w-subtle)">Set 3 of 4 · Chest</p>
											</div>
											<p class="font-heading text-2xl font-semibold leading-none tabular-nums">
												80 <span class="text-sm font-medium text-(--w-muted)">kg × 8</span>
											</p>
										</div>
										<div class="flex flex-wrap items-center justify-between gap-3 pt-4">
											<p class="inline-flex items-center gap-2 text-sm font-medium text-(--w-success)">
												<CircleCheck class="size-4" /> Saved on this device
											</p>
											<span class="rounded-md border border-(--w-rule) px-2 py-1 text-xs text-(--w-muted)">
												RPE 8
											</span>
										</div>
									</div>
								{:else if feature.visual === 'muscles'}
									<div class="rounded-xl border border-(--w-rule) bg-(--w-raised) p-4 sm:p-5">
										<p class="text-xs font-semibold uppercase tracking-[0.16em] text-(--w-subtle)">
											Selected muscles
										</p>
										<div class="mt-3 flex flex-wrap gap-2">
											<span
												class="inline-flex items-center gap-1.5 rounded-full bg-(--w-action) px-3 py-1 text-sm font-medium text-(--w-ink)"
											>
												Shoulders <Check class="size-3.5" />
											</span>
											<span
												class="inline-flex items-center gap-1.5 rounded-full bg-(--w-action) px-3 py-1 text-sm font-medium text-(--w-ink)"
											>
												Triceps <Check class="size-3.5" />
											</span>
											<span class="rounded-full border border-(--w-rule) px-3 py-1 text-sm text-(--w-muted)">
												Chest
											</span>
										</div>
										<ul class="mt-5 list-none p-0">
											<li
												class="flex items-center justify-between gap-3 border-t border-(--w-rule) py-2.5 text-sm"
											>
												<span>Overhead press</span>
												<span class="text-xs text-(--w-subtle)">Barbell</span>
											</li>
											<li
												class="flex items-center justify-between gap-3 border-t border-(--w-rule) py-2.5 text-sm"
											>
												<span>Dip</span>
												<span class="text-xs text-(--w-subtle)">Bodyweight</span>
											</li>
										</ul>
									</div>
								{:else if feature.visual === 'timer'}
									<div class="flex justify-center sm:justify-start lg:pl-10">
										<div class="relative flex size-52 items-center justify-center sm:size-60">
											<FlameRing class="absolute inset-0 text-(--w-rule)" />
											<div class="relative text-center">
												<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
													1:30
												</p>
												<p class="mt-2 text-xs font-semibold uppercase tracking-[0.16em] text-(--w-subtle)">
													Rest
												</p>
											</div>
										</div>
									</div>
								{:else if feature.visual === 'routine'}
									<div class="rounded-xl border border-(--w-rule) bg-(--w-raised) p-4 sm:p-5">
										<div class="flex flex-wrap items-start justify-between gap-3">
											<div>
												<p class="text-sm font-medium">Push day</p>
												<p class="mt-0.5 text-xs text-(--w-subtle)">Week 3 of 6</p>
											</div>
											<span
												class="rounded-full border border-(--w-action) px-2.5 py-1 text-xs font-medium text-(--w-action)"
											>
												Deload next
											</span>
										</div>
										<div class="mt-4 h-1.5 overflow-hidden rounded-full bg-(--w-rule)">
											<div class="h-full w-1/2 rounded-full bg-(--w-action)"></div>
										</div>
										<p class="mt-2 text-xs text-(--w-subtle)">3 of 6 sessions done</p>
									</div>
								{:else if feature.visual === 'chart'}
									<div class="rounded-xl border border-(--w-rule) bg-(--w-raised) p-4 sm:p-5">
										<div class="flex items-baseline justify-between gap-3">
											<p class="text-xs font-semibold uppercase tracking-[0.16em] text-(--w-subtle)">
												Volume this week
											</p>
											<p class="font-heading text-2xl font-semibold leading-none tabular-nums">
												480 kg
											</p>
										</div>
										<div class="mt-4 flex h-24 items-end gap-2">
											{#each [38, 62, 50, 84, 70, 96, 60] as bar, barIndex (barIndex)}
												<div
													class="flex-1 rounded-t-sm bg-(--w-action) {barIndex === 5 ? '' : 'opacity-60'}"
													style="height: {bar}%"
												></div>
											{/each}
										</div>
										<p class="mt-3 text-xs text-(--w-subtle)">
											Every bar is completed sets you logged.
										</p>
									</div>
								{:else}
									<div
										class="divide-y divide-(--w-rule) rounded-xl border border-(--w-rule) bg-(--w-raised)"
									>
										<div class="flex items-center justify-between gap-3 px-4 py-3">
											<span class="inline-flex items-center gap-2.5 text-sm">
												<FileDown class="size-4 text-(--w-subtle)" /> Import
											</span>
											<span class="text-xs text-(--w-muted)">7 formats</span>
										</div>
										<div class="flex items-center justify-between gap-3 px-4 py-3">
											<span class="inline-flex items-center gap-2.5 text-sm">
												<FileUp class="size-4 text-(--w-subtle)" /> Export CSV
											</span>
											<span class="text-xs text-(--w-muted)">Ready</span>
										</div>
										<div class="flex items-center justify-between gap-3 px-4 py-3">
											<span class="inline-flex items-center gap-2.5 text-sm">
												<HardDrive class="size-4 text-(--w-subtle)" /> Backup ZIP
											</span>
											<span class="text-xs text-(--w-muted)">Ready</span>
										</div>
										<div class="flex items-center justify-between gap-3 px-4 py-3">
											<span class="inline-flex items-center gap-2.5 text-sm">
												<RefreshCw class="size-4 text-(--w-subtle)" /> Server sync
											</span>
											<span class="text-xs text-(--w-muted)">Not connected</span>
										</div>
									</div>
								{/if}
							</div>
						</li>
					{/each}
				</ol>
			</div>
		</section>

		<!-- 4. Screens -->
		<section
			id="screens"
			aria-labelledby="screens-heading"
			class="scroll-mt-20 lg:scroll-mt-24 on-light border-b border-(--w-rule-light) bg-(--w-light) px-5 py-16 text-(--w-ink) md:px-6 md:py-24 lg:px-8 lg:py-36"
		>
			<div class="mx-auto w-full max-w-7xl">
				<p class="eyebrow">03 / Screens</p>
				<h2 id="screens-heading" class="h2 mt-4">Real screens, not a render.</h2>
				<p class="mt-4 max-w-[62ch] text-lg leading-relaxed text-(--w-ink-muted)">
					Every image below is the shipped app.
				</p>

				<div
					role="group"
					aria-label="App screenshots"
					class="mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 md:mt-12 lg:grid lg:grid-cols-4 lg:gap-6 lg:overflow-visible lg:pb-0"
				>
					{#each screens as screen (screen.src)}
						<figure
							class="shrink-0 snap-start {screen.wide
								? 'w-[86%] lg:col-span-2'
								: 'w-[76%] sm:w-[52%] md:w-[42%] lg:w-auto'}"
						>
							<div
								class="overflow-hidden rounded-xl border border-(--w-rule-light) bg-(--w-light-raised)"
							>
								<img
									src={screen.src}
									width={screen.width}
									height={screen.height}
									alt={screen.alt}
									loading="lazy"
									decoding="async"
									class="block h-auto w-full"
								/>
							</div>
							<figcaption class="mt-3 max-w-[46ch] text-sm leading-relaxed text-(--w-ink-muted)">
								{screen.caption}
							</figcaption>
						</figure>
					{/each}
				</div>
			</div>
		</section>

		<!-- 5. How it works -->
		<section
			id="how-it-works"
			aria-labelledby="how-heading"
			class="scroll-mt-20 lg:scroll-mt-24 border-b border-(--w-rule) px-5 py-16 md:px-6 md:py-24 lg:px-8 lg:py-36"
		>
			<div class="mx-auto w-full max-w-7xl">
				<p class="eyebrow">04 / How it works</p>
				<h2 id="how-heading" class="h2 mt-4 max-w-3xl">
					First set in a minute. First backup in five.
				</h2>

				<ol class="mt-12 grid list-none gap-10 p-0 sm:grid-cols-2 lg:mt-16 lg:grid-cols-4 lg:gap-8">
					{#each steps as step, index (step.title)}
						<li class="border-t border-(--w-rule) pt-6">
							<p
								class="font-heading text-5xl font-semibold leading-none text-(--w-action) tabular-nums md:text-6xl"
							>
								{String(index + 1).padStart(2, '0')}
							</p>
							<h3 class="mt-4 font-heading text-2xl font-semibold uppercase tracking-wide">
								{step.title}
							</h3>
							<p class="mt-2 max-w-[36ch] text-base leading-relaxed text-(--w-muted)">
								{step.body}
							</p>
						</li>
					{/each}
				</ol>

				<p class="mt-12 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-base text-(--w-muted)">
					No account at any step.
					<span class="text-(--w-text)">
						Only sync and the optional AI draft need a server.
					</span>
				</p>
			</div>
		</section>

		<!-- 6. FAQ -->
		<section
			id="faq"
			aria-labelledby="faq-heading"
			class="scroll-mt-20 lg:scroll-mt-24 border-b border-(--w-rule) px-5 py-16 md:px-6 md:py-24 lg:px-8 lg:py-36"
		>
			<div class="mx-auto grid w-full max-w-7xl gap-10 lg:grid-cols-12 lg:gap-8">
				<div class="lg:col-span-4">
					<div class="lg:sticky lg:top-28">
						<p class="eyebrow">05 / FAQ</p>
						<h2 id="faq-heading" class="h2 mt-4">Questions before the first set.</h2>
					</div>
				</div>
				<div class="lg:col-span-7 lg:col-start-6">
					{#each faqs as faq, index (faq.q)}
						<details class="faq border-b border-(--w-rule) first:border-t" open={index === 0}>
							<summary
								class="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-4 text-left text-lg font-medium"
							>
								{faq.q}
								<span class="faq-chevron inline-flex shrink-0 text-(--w-subtle)">
									<ChevronDown aria-hidden="true" class="size-5" />
								</span>
							</summary>
							<p class="max-w-[70ch] pb-5 text-base leading-relaxed text-(--w-muted)">
								{faq.a}
							</p>
						</details>
					{/each}
				</div>
			</div>
		</section>

		<!-- 7. Final CTA -->
		<section
			aria-labelledby="cta-heading"
			class="cta-band relative overflow-hidden bg-(--w-action) px-5 py-16 text-(--w-ink) md:px-6 md:py-24 lg:px-8 lg:py-28"
		>
			<div
				aria-hidden="true"
				class="pointer-events-none absolute -right-10 -top-20 hidden w-[420px] text-(--w-ink) xl:block"
				style="--brand-flame: var(--w-ink)"
			>
				<BrandMark decorative class="w-full" />
			</div>
			<div class="relative mx-auto w-full max-w-7xl">
				<h2 id="cta-heading" class="h2 max-w-3xl">The gym has no signal. You still have your log.</h2>
				<p class="mt-4 max-w-[56ch] text-lg leading-relaxed">
					Open the web app, or take the Android and desktop builds with you.
				</p>
				<div class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
					<a
						href={resolve('/')}
						class="inline-flex min-h-12 items-center justify-center rounded-lg bg-(--w-ink) px-6 text-base font-semibold text-(--w-text) transition-transform duration-200 hover:-translate-y-px motion-reduce:transition-none motion-reduce:hover:translate-y-0"
					>
						Open the web app
						<ArrowRight aria-hidden="true" class="ml-2 size-4" />
					</a>
					<a
						href={releases}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-11 items-center gap-1.5 text-base font-medium underline underline-offset-4"
					>
						Android and desktop builds
						<ArrowUpRight aria-hidden="true" class="size-4" />
						<span class="sr-only">(opens in a new tab)</span>
					</a>
				</div>
			</div>
		</section>
	</main>

	<!-- 8. Footer -->
	<footer class="bg-(--w-raised) px-5 pb-10 pt-14 md:px-6 lg:px-8 lg:pt-16">
		<div class="mx-auto grid w-full max-w-7xl grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-12">
			<div class="col-span-2 lg:col-span-4">
				<a
					href="#top"
					class="inline-flex min-h-11 items-center gap-2.5"
					style="--brand-flame: var(--w-action)"
				>
					<BrandMark decorative class="size-7 shrink-0 text-(--w-text)" />
					<span
						class="font-heading text-xl font-semibold uppercase leading-none tracking-[0.14em]"
					>
						Kirifina
					</span>
				</a>
				<p class="mt-3 max-w-xs text-sm leading-relaxed text-(--w-muted)">
					Offline-first workout log and planner.
				</p>
			</div>

			{#each footerColumns as column (column.title)}
				<nav aria-label={column.title} class="lg:col-span-2">
					<p class="text-xs font-semibold uppercase tracking-[0.16em] text-(--w-subtle)">
						{column.title}
					</p>
					<ul class="mt-3 flex list-none flex-col gap-1 p-0">
						{#each column.links as link (link.label)}
							<li>
								<a
									href={link.href}
									class="inline-flex min-h-8 items-center text-sm text-(--w-muted) transition-colors duration-200 hover:text-(--w-text) motion-reduce:transition-none"
								>
									{link.label}
								</a>
							</li>
						{/each}
					</ul>
				</nav>
			{/each}

			<div class="col-span-2 lg:col-span-2">
				<p class="text-xs font-semibold uppercase tracking-[0.16em] text-(--w-subtle)">Credits</p>
				<p class="mt-3 text-sm leading-relaxed text-(--w-muted)">
					Exercise illustrations from Workout Guide and Everkinetic, CC BY-SA 4.0.
				</p>
				<p class="mt-2 text-sm leading-relaxed text-(--w-muted)">
					Type: Barlow and Barlow Condensed.
				</p>
			</div>
		</div>

		<div
			class="mx-auto mt-12 flex w-full max-w-7xl flex-col gap-3 border-t border-(--w-rule) pt-6 text-xs leading-relaxed text-(--w-subtle) md:flex-row md:items-center md:justify-between"
		>
			<p>© 2026 Michael-Obele. Kirifina is public source, not open source. All rights reserved.</p>
			<p>Built offline-first, like the app.</p>
		</div>
	</footer>
</div>

<style>
	.welcome {
		/* The marketing page owns its palette so it reads the same in either
		   app theme: the brief's dark canvas, one orange action, green only
		   for confirmed states, and a light mat for the screens section. */
		--w-canvas: #0f172a;
		--w-raised: #1f2937;
		--w-text: #f8fafc;
		--w-muted: #cbd5e1;
		--w-subtle: #94a3b8;
		--w-action: #f97316;
		--w-success: #22c55e;
		--w-light: #f8fafc;
		--w-light-raised: #eef2f7;
		--w-ink: #0f172a;
		--w-ink-muted: #475569;
		--w-rule: #1f2937;
		--w-rule-light: #e2e8f0;
		--w-focus-light: #c2410c;
		--w-fs-hero: 3.25rem;
		--w-fs-h2: 2.5rem;
		--w-fs-h3: 1.75rem;
		--w-lh-display: 0.95;
	}

	.welcome :global(:focus-visible) {
		outline: 2px solid var(--w-text);
		outline-offset: 2px;
	}

	.welcome :global(.on-light :focus-visible) {
		outline-color: var(--w-focus-light);
	}

	.welcome :global(.cta-band :focus-visible) {
		outline: 2px solid var(--w-ink);
		outline-offset: 4px;
		box-shadow: 0 0 0 2px var(--w-text);
	}

	@media (min-width: 768px) {
		.welcome {
			--w-fs-hero: 5.25rem;
			--w-fs-h2: 3.5rem;
			--w-fs-h3: 2rem;
		}
	}

	@media (min-width: 1280px) {
		.welcome {
			--w-fs-hero: 7.5rem;
			--w-fs-h2: 4.5rem;
			--w-fs-h3: 2.5rem;
		}
	}

	.hero-title {
		font-size: var(--w-fs-hero);
		line-height: var(--w-lh-display);
		letter-spacing: -0.01em;
		text-transform: uppercase;
		text-wrap: balance;
	}

	.h2 {
		font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif;
		font-size: var(--w-fs-h2);
		font-weight: 600;
		line-height: 0.98;
		letter-spacing: -0.005em;
		text-wrap: balance;
	}

	.h3 {
		font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif;
		font-size: var(--w-fs-h3);
		font-weight: 600;
		line-height: 1.05;
	}

	.eyebrow {
		font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif;
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--w-subtle);
	}

	.on-light .eyebrow {
		color: var(--w-focus-light);
	}

	.hero-rules::before {
		content: '';
		position: absolute;
		inset: 0;
		background-image: repeating-linear-gradient(
			to bottom,
			var(--w-rule) 0,
			var(--w-rule) 1px,
			transparent 1px,
			transparent 96px
		);
		opacity: 0.45;
		pointer-events: none;
	}

	.faq summary::-webkit-details-marker {
		display: none;
	}

	.faq-chevron {
		transition: transform 200ms ease;
	}

	.faq[open] .faq-chevron {
		transform: rotate(180deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.faq-chevron {
			transition: none;
		}
	}
</style>

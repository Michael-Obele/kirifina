<script lang="ts">
	import WorkoutHistory from '$lib/components/workout-history.svelte';
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">History</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Workout history
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Finished workouts stay here newest first. Open one to read it back, or resume a workout you
		left in progress.
	</p>
	<WorkoutHistory sectionHeadingLevel={2} />
</div>
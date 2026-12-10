<script lang="ts">
	import EmptyState from '$lib/components/empty-state.svelte';
</script>

<EmptyState
	eyebrow="Train"
	title="No workout to run yet"
	description="When you start a workout, it will run here with set logging and the rest timer. Find an exercise first, then plan the session around it."
	meta="Picking from the library keeps the session short: one exercise is enough to start."
	actionLabel="Find an exercise"
	actionHref="/library"
/>

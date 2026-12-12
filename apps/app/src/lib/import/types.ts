import type { CustomExercise, ExerciseCatalogueEntry, Workout, WorkoutSet } from '@kirifina/shared';

/**
 * Import framework types (M5-T1).
 *
 * One adapter per source app turns a local export file into Kirifina
 * records (workouts, their sets, and custom exercises for names the
 * catalogue does not know) plus the shared per-file report. Adapters
 * never touch storage: screens preview the ParseResult, then hand the
 * records to apply.ts / import-store.ts, which validates every record
 * with the shared Valibot schemas again before writing.
 *
 * Nothing here touches the network. A file is read on this device,
 * parsed on this device, and written to this device only after the
 * user confirms the preview.
 */

export interface ImportFileInput {
	name: string;
	text: string;
}

/** Unit assumed for exports that carry no weight unit anywhere in the
 * file (JEFIT, the plain-Weight Strong layout, plain Lyfta). Files that
 * name their unit (a _kg/_lbs column, a per-row unit column) ignore
 * this. The importer screen shows the choice next to the file picker
 * so the assumption is never silent. */
export type WeightUnitDefault = 'kg' | 'lb';

export interface ImportContext {
	catalogue: readonly ExerciseCatalogueEntry[];
	existingCustomExercises: readonly CustomExercise[];
	weightUnitDefault: WeightUnitDefault;
	/** yyyy-mm-dd stamp written into workout notes as the import date. */
	today: string;
	/** Full ISO timestamp for custom-exercise records created by an import. */
	nowIso: string;
}

export interface SkippedImportRow {
	/** 1-based line number in the source file (the header row is 1). */
	row: number;
	reason: string;
}

/**
 * The shared per-file report (plan/data-catalog.md, Import). `imported`
 * is the count of records accepted by the parse (workouts + sets +
 * custom exercises); the per-kind counts break it down. Rows that could
 * not be imported are listed with their reason and never partially
 * merged into an existing record.
 */
export interface ImportReport {
	adapterId: string;
	label: string;
	/** True only for adapters verified against a real export file
	 * from that app (see docs/evidence/m5/importers.md). Hevy,
	 * Strong and Lyfta were verified 2026-12-10; the rest remain
	 * labelled unverified. */
	verifiedAgainstRealExport: boolean;
	imported: number;
	workouts: number;
	sets: number;
	customExercises: number;
	skipped: SkippedImportRow[];
	/** Plain-language caveats for this file (unit assumptions, columns
	 * the source does not carry, …), shown in the preview. */
	notes: string[];
}

export interface ImportRecordSet {
	workouts: Workout[];
	sets: WorkoutSet[];
	customExercises: CustomExercise[];
}

export interface WorkoutSpecimen {
	date: string;
	title: string;
	exerciseCount: number;
	setCount: number;
}

export interface ParseResult {
	records: ImportRecordSet;
	report: ImportReport;
	/** First workouts in the file, for the dry-run preview. */
	specimens: WorkoutSpecimen[];
}

export interface ImportAdapter {
	id: string;
	label: string;
	verifiedAgainstRealExport: boolean;
	/** Shown in the importer when this adapter is selected. Only the
	 * openGym CSV mapping carries instructions (decisions Q7 default). */
	instructions?: string;
	detect(file: ImportFileInput): boolean;
	parse(file: ImportFileInput, ctx: ImportContext): ParseResult;
}

export type ImportSetType = 'working' | 'warmup' | 'drop' | 'failure' | 'rest-pause' | 'cluster';

/**
 * One set as an adapter read it, before grouping into workouts and
 * before record ids exist. Adapters fill this in; the shared builder
 * (builder.ts) resolves exercise names, groups rows, assigns
 * deterministic ids, and validates the finished records.
 */
export interface BuilderRow {
	row: number;
	/** Workout date, yyyy-mm-dd. */
	date: string;
	/** Workout start as an ISO timestamp, or null for date-only sources. */
	startIso: string | null;
	/** Workout end as an ISO timestamp, or null when the source has none. */
	endIso: string | null;
	workoutTitle: string;
	/** Extra grouping discriminator the adapter owns (for example a
	 * StrongLifts "Workout A" on a date that also has a "Workout B", or
	 * the exact start timestamp). Rows sharing date + group key form
	 * one workout. */
	workoutGroupKey: string;
	workoutNotes: string[];
	exerciseName: string;
	/** Source category (FitNotes) used only as a muscle hint when the
	 * exercise becomes a new custom exercise. */
	exerciseCategoryHint?: string;
	setType: ImportSetType;
	reps: number | null;
	/** Canonical kilograms, or null for bodyweight / timed sets. */
	loadKg: number | null;
	durationSec: number | null;
	rpe: number | null;
	restSec: number | null;
	exerciseNote: string;
	/** Whether the source row is a performed result. Adapters that only
	 * export performed sets leave this unset (the builder defaults to
	 * true); Liftosaur sets it from its Completed columns so target
	 * ("required") values never masquerade as results. */
	completed?: boolean;
	/** True when this row's numeric date read both ways (day and month
	 * both <= 12) and the adapter's date order decided it. The builder
	 * counts these and names them in the report notes. */
	dateAmbiguous?: boolean;
}
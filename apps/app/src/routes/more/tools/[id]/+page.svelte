<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft, Check, Copy, Plus, Trash } from '@lucide/svelte';
	import type { UnitsPreference } from '@kirifina/shared';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { profiles as profilesRepo } from '#lib/data/repository.ts';
	import { resolveProfile } from '$lib/body/body';
	import {
		convertCmToDisplay,
		convertDisplayToCm,
		convertDisplayToKg,
		convertKgToDisplay,
		displayLengthUnitLabel,
		displayWeightUnitLabel,
		formatDisplayInputValue,
		formatDisplayNumber,
		unitsPreferenceLabel
	} from '$lib/body/units';
	import {
		ACTIVITY_LABELS,
		calculateBmi,
		calculateBodyFat,
		calculateCalorieTarget,
		calculateHeartRateZones,
		calculateMacroSplit,
		HEART_RATE_ZONES_BOUNDARY_NOTE,
		calculateMaintenanceCalories,
		calculateOneRepMax,
		calculatePace,
		calculatePercentageTable,
		calculatePlatesPerSide,
		calculateRpeToLoad,
		calculateSessionVolume,
		calculatorById,
		isCalculatorId,
		type ActivityLevel,
		type CalculatorId
	} from '$lib/calculators/index.ts';

	interface FieldDef {
		key: string;
		label: string;
		help?: string;
		kind: 'number' | 'select' | 'text';
		options?: { value: string; label: string }[];
		step?: string;
		placeholder?: string;
		/** The canonical unit the calculator's error bounds are expressed in. */
		unit?: 'weight' | 'length';
	}

	interface Evaluation {
		lines: string[] | null;
		errors: Record<string, string>;
	}

	const currentId = $derived(page.params.id ?? '');
	const entry = $derived(calculatorById(currentId));

	let units = $state<UnitsPreference>('metric');
	let unitsLoaded = false;
	let ready = $state(false);
	let values = $state<Record<string, string>>({});
	let setRows = $state<{ load: string; reps: string }[]>([
		{ load: '60', reps: '10' },
		{ load: '80', reps: '8' }
	]);
	let copiedSource = $state('');
	let copyError = $state<string | null>(null);
	let initGeneration = 0;

	const weightUnit = $derived(displayWeightUnitLabel(units));
	const lengthUnit = $derived(displayLengthUnitLabel(units));

	function wVal(metric: string, imperial: string): string {
		return units === 'imperial' ? imperial : metric;
	}

	function lVal(metric: string, imperial: string): string {
		return units === 'imperial' ? imperial : metric;
	}

	function defaultsFor(id: CalculatorId, u: UnitsPreference): Record<string, string> {
		const imperial = u === 'imperial';
		const w = (metric: string, imp: string) => (imperial ? imp : metric);
		const l = (metric: string, imp: string) => (imperial ? imp : metric);
		switch (id) {
			case 'one-rep-max':
				return { loadKg: w('100', '220'), reps: '5' };
			case 'percentage-table':
				return { maxLoadKg: w('120', '265') };
			case 'plates-per-side':
				return {
					targetLoadKg: w('100', '225'),
					barLoadKg: w('20', '45'),
					platesKg: imperial ? '45, 35, 25, 10, 5, 2.5' : '25, 20, 15, 10, 5, 2.5, 1.25'
				};
			case 'session-volume':
				return {};
			case 'bmi':
				return { weightKg: w('75', '165'), heightCm: l('178', '70') };
			case 'body-fat':
				return {
					sex: 'male',
					heightCm: l('178', '70'),
					neckCm: l('38', '15'),
					waistCm: l('90', '35.5'),
					hipCm: l('98', '39')
				};
			case 'maintenance-calories':
				return {
					sex: 'male',
					weightKg: w('80', '176'),
					heightCm: l('180', '71'),
					ageYears: '30',
					activity: 'moderate'
				};
			case 'calorie-target':
				return { maintenanceKcal: '2500', goal: 'lose' };
			case 'macro-split':
				return {
					caloriesKcal: '2500',
					proteinPercent: '30',
					carbohydratePercent: '40',
					fatPercent: '30'
				};
			case 'pace':
				return {
					distanceKm: imperial ? '3.1' : '5',
					distanceUnit: imperial ? 'mi' : 'km',
					timeMinutes: '25',
					timeSeconds: '0'
				};
			case 'heart-rate-zones':
				return { maxHeartRateBpm: '190' };
			case 'rpe-to-load':
				return { oneRepMaxKg: w('120', '265'), rpe: '8' };
		}
	}

	function fieldsFor(id: CalculatorId, u: UnitsPreference): FieldDef[] {
		const wu = displayWeightUnitLabel(u);
		const lu = displayLengthUnitLabel(u);
		const sexOptions = [
			{ value: 'male', label: 'Male' },
			{ value: 'female', label: 'Female' }
		];
		switch (id) {
			case 'one-rep-max':
				return [
					{ key: 'loadKg', label: 'Load lifted (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' },
					{ key: 'reps', label: 'Reps completed', kind: 'number', step: '1', help: 'A whole number from a hard set taken close to failure.' }
				];
			case 'percentage-table':
				return [
					{ key: 'maxLoadKg', label: 'One-rep max load (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' }
				];
			case 'plates-per-side':
				return [
					{ key: 'targetLoadKg', label: 'Target load (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' },
					{ key: 'barLoadKg', label: 'Bar load (' + wu + ')', kind: 'number', step: 'any', unit: 'weight', help: 'The bar alone, for example 20 kg Olympic or 45 lb.' },
					{
						key: 'platesKg',
						label: 'Plates you have, per side (' + wu + ')',
						kind: 'text',
						unit: 'weight',
						placeholder: '25, 10, 5, 2.5',
						help: 'Plate sizes separated by commas, semicolons, or spaces, for example 25, 20, 2.5 or 25,20 10. A single size with a decimal comma also works on its own, for example 2,5.'
					}
				];
			case 'session-volume':
				return [];
			case 'bmi':
				return [
					{ key: 'weightKg', label: 'Weight (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' },
					{ key: 'heightCm', label: 'Height (' + lu + ')', kind: 'number', step: 'any', unit: 'length' }
				];
			case 'body-fat':
				return [
					{ key: 'sex', label: 'Sex', kind: 'select', options: sexOptions },
					{ key: 'heightCm', label: 'Height (' + lu + ')', kind: 'number', step: 'any', unit: 'length' },
					{ key: 'neckCm', label: 'Neck (' + lu + ')', kind: 'number', step: 'any', unit: 'length', help: 'Snug at the narrowest point, tape level.' },
					{ key: 'waistCm', label: 'Waist (' + lu + ')', kind: 'number', step: 'any', unit: 'length', help: 'Men: at the navel. Women: at the narrowest point.' },
					{ key: 'hipCm', label: 'Hip (' + lu + ')', kind: 'number', step: 'any', unit: 'length', help: 'Required for women; ignored for men. Widest point.' }
				];
			case 'maintenance-calories':
				return [
					{ key: 'sex', label: 'Sex', kind: 'select', options: sexOptions },
					{ key: 'weightKg', label: 'Weight (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' },
					{ key: 'heightCm', label: 'Height (' + lu + ')', kind: 'number', step: 'any', unit: 'length' },
					{ key: 'ageYears', label: 'Age (years)', kind: 'number', step: '1' },
					{
						key: 'activity',
						label: 'Activity level',
						kind: 'select',
						options: (Object.keys(ACTIVITY_LABELS) as ActivityLevel[]).map((a) => ({
							value: a,
							label: ACTIVITY_LABELS[a]
						}))
					}
				];
			case 'calorie-target':
				return [
					{ key: 'maintenanceKcal', label: 'Maintenance calories (kcal a day)', kind: 'number', step: '1', help: 'From the maintenance calculator, or your tracked average.' },
					{
						key: 'goal',
						label: 'Goal',
						kind: 'select',
						options: [
							{ value: 'lose', label: 'Lose weight (-500 kcal a day)' },
							{ value: 'maintain', label: 'Maintain weight' },
							{ value: 'gain', label: 'Gain weight (+300 kcal a day)' }
						]
					}
				];
			case 'macro-split':
				return [
					{ key: 'caloriesKcal', label: 'Calorie target (kcal a day)', kind: 'number', step: '1' },
					{ key: 'proteinPercent', label: 'Protein (%)', kind: 'number', step: 'any' },
					{ key: 'carbohydratePercent', label: 'Carbohydrate (%)', kind: 'number', step: 'any' },
					{ key: 'fatPercent', label: 'Fat (%)', kind: 'number', step: 'any', help: 'The three percents must add up to 100.' }
				];
			case 'pace':
				return [
					{ key: 'distanceKm', label: 'Distance', kind: 'number', step: 'any' },
					{
						key: 'distanceUnit',
						label: 'Distance unit',
						kind: 'select',
						options: [
							{ value: 'km', label: 'Kilometres (km)' },
							{ value: 'mi', label: 'Miles (mi)' }
						]
					},
					{ key: 'timeMinutes', label: 'Time (minutes)', kind: 'number', step: '1' },
					{ key: 'timeSeconds', label: 'Time (extra seconds)', kind: 'number', step: '1', help: 'Seconds beyond the whole minutes above.' }
				];
			case 'heart-rate-zones':
				return [
					{ key: 'maxHeartRateBpm', label: 'Maximum heart rate (bpm)', kind: 'number', step: '1', help: 'Your measured top heart rate, not an age estimate, if you know it.' }
				];
			case 'rpe-to-load':
				return [
					{ key: 'oneRepMaxKg', label: 'One-rep max load (' + wu + ')', kind: 'number', step: 'any', unit: 'weight' },
					{ key: 'rpe', label: 'Target RPE (1 to 10)', kind: 'number', step: '0.5', help: '10 is a maximum single; 8 leaves about two reps in reserve.' }
				];
		}
	}

	const fields = $derived(isCalculatorId(currentId) ? fieldsFor(currentId, units) : []);

	async function initFor(id: string): Promise<void> {
		const generation = ++initGeneration;
		ready = false;
		copiedSource = '';
		copyError = null;
		if (!unitsLoaded) {
			try {
				const profileResult = await profilesRepo.list();
				units = resolveProfile(profileResult.records)?.unitsPreference ?? 'metric';
			} catch {
				units = 'metric';
			}
			unitsLoaded = true;
		}
		if (generation !== initGeneration || !isCalculatorId(id)) return;
		values = defaultsFor(id, units);
		setRows =
			units === 'imperial'
				? [
						{ load: '135', reps: '10' },
						{ load: '180', reps: '8' }
					]
				: [
						{ load: '60', reps: '10' },
						{ load: '80', reps: '8' }
					];
		ready = true;
	}

	$effect(() => {
		void initFor(currentId);
	});

	function num(key: string): number {
		const raw = (values[key] ?? '').trim().replace(',', '.');
		return raw.length === 0 ? Number.NaN : Number(raw);
	}

	function kg(key: string): number {
		return convertDisplayToKg(num(key), units);
	}

	function cm(key: string): number {
		return convertDisplayToCm(num(key), units);
	}

	function fmt(value: number): string {
		return new Intl.NumberFormat(undefined, {
			minimumFractionDigits: 0,
			maximumFractionDigits: 2
		}).format(value);
	}

	function fmtWeight(kgValue: number): string {
		return formatDisplayNumber(convertKgToDisplay(kgValue, units)) + ' ' + weightUnit;
	}

	function fmtWeightPrecise(kgValue: number): string {
		return fmt(convertKgToDisplay(kgValue, units)) + ' ' + weightUnit;
	}

	function fmtLength(cmValue: number): string {
		return fmt(convertCmToDisplay(cmValue, units)) + ' ' + lengthUnit;
	}

	// Calculator errors carry canonical (kg/cm) bounds; show them in the
	// same display unit as the field label.
	function displayFieldError(def: FieldDef, message: string): string {
		if (def.unit === undefined) return message;
		const unitLabel = def.unit === 'weight' ? weightUnit : lengthUnit;
		return message.replace(/[0-9]+(?:[.][0-9]+)?/g, (raw) => {
			const canonical = Number(raw);
			const display =
				def.unit === 'weight'
					? convertKgToDisplay(canonical, units)
					: convertCmToDisplay(canonical, units);
			return formatDisplayInputValue(display) + ' ' + unitLabel;
		});
	}

	function paceText(secPerUnit: number): string {
		const rounded = Math.round(secPerUnit);
		const minutes = Math.floor(rounded / 60);
		const seconds = String(rounded % 60).padStart(2, '0');
		return minutes + ':' + seconds;
	}

	function durationText(totalSec: number): string {
		const rounded = Math.round(totalSec);
		const hours = Math.floor(rounded / 3600);
		const minutes = Math.floor((rounded % 3600) / 60);
		const seconds = String(rounded % 60).padStart(2, '0');
		return hours > 0
			? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds
			: minutes + ':' + seconds;
	}

	function evaluate(id: string): Evaluation {
		if (!isCalculatorId(id) || !ready) return { lines: null, errors: {} };
		switch (id) {
			case 'one-rep-max': {
				const r = calculateOneRepMax({ loadKg: kg('loadKg'), reps: num('reps') });
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				return {
					lines: [
						'Consensus: ' + fmtWeightPrecise(v.consensusKg),
						'Epley: ' + fmtWeightPrecise(v.epleyKg),
						v.brzyckiKg === null
							? 'Brzycki: not defined at this rep count'
							: 'Brzycki: ' + fmtWeightPrecise(v.brzyckiKg),
						'Lombardi: ' + fmtWeightPrecise(v.lombardiKg),
						'O\u2019Conner: ' + fmtWeightPrecise(v.oconnerKg),
						'Mayhew: ' + fmtWeightPrecise(v.mayhewKg),
						...(v.brzyckiNote ? [v.brzyckiNote] : [])
					],
					errors: {}
				};
			}
			case 'percentage-table': {
				const r = calculatePercentageTable({ maxLoadKg: kg('maxLoadKg') });
				if (!r.ok) return { lines: null, errors: r.errors };
				return {
					lines: r.value.rows.map((row) => row.percent + '%: ' + fmtWeightPrecise(row.loadKg)),
					errors: {}
				};
			}
			case 'plates-per-side': {
				const platesText = (values['platesKg'] ?? '').trim();
				// Split consistently on comma, semicolon and whitespace before
				// any decimal-comma handling: once a list separator is present
				// (several whitespace/semicolon groups, or several commas in
				// one bare list such as "25,20,10"), every comma is a list
				// separator too, so "25,20 10" is plates 25, 20 and 10 and
				// never a single 25.2 plate. Only a lone size with exactly
				// one comma keeps decimal-comma meaning ("2,5" is 2.5).
				let plateTokens: string[] = [];
				if (platesText.length > 0) {
					const groups = platesText.split(/[;\s]+/).filter((part) => part.length > 0);
					const commaCount = (platesText.match(/,/g) ?? []).length;
					plateTokens =
						groups.length > 1 || commaCount > 1
							? platesText.split(/[;,\s]+/).filter((part) => part.length > 0)
							: groups;
				}
				const platesKg = plateTokens.map((part) => {
					const n = Number(part.trim().replace(',', '.'));
					return Number.isFinite(n) ? convertDisplayToKg(n, units) : Number.NaN;
				});
				const r = calculatePlatesPerSide({
					targetLoadKg: kg('targetLoadKg'),
					barLoadKg: kg('barLoadKg'),
					platesKg
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				const perSide =
					v.perSidePlatesKg.length === 0
						? 'no plates (bare bar)'
						: v.perSidePlatesKg.map((p) => fmtWeightPrecise(p)).join(' + ') +
							' = ' +
							fmtWeightPrecise(v.perSideKg) +
							' per side';
				return {
					lines: [
						'Target: ' + fmtWeightPrecise(v.targetLoadKg),
						'Achieved: ' +
							fmtWeightPrecise(v.achievedLoadKg) +
							(v.exact
								? ' (exact)'
								: v.remainderKg < 0
									? ' - ' + fmtWeightPrecise(Math.abs(v.remainderKg)) + ' over target'
									: ' - ' + fmtWeightPrecise(v.remainderKg) + ' short'),
						'Bar: ' + fmtWeightPrecise(v.barLoadKg),
						'Per side: ' + perSide
					],
					errors: {}
				};
			}
			case 'session-volume': {
				const sets = setRows.map((row) => ({
					loadKg: convertDisplayToKg(
						row.load.trim().length === 0 ? Number.NaN : Number(row.load.trim().replace(',', '.')),
						units
					),
					reps: row.reps.trim().length === 0 ? Number.NaN : Number(row.reps.trim().replace(',', '.'))
				}));
				const r = calculateSessionVolume({ sets });
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				const volumeUnit = units === 'imperial' ? 'lb-reps' : 'kg-reps';
				const fmtVolume = (kgReps: number) =>
					fmt(convertKgToDisplay(kgReps, units)) + ' ' + volumeUnit;
				return {
					lines: [
						...v.sets.map(
							(s, i) =>
								'Set ' +
								(i + 1) +
								': ' +
								fmtWeightPrecise(s.loadKg) +
								' x ' +
								s.reps +
								' = ' +
								fmtVolume(s.volumeKg)
						),
						'Total volume: ' + fmtVolume(v.totalVolumeKg),
						'Total reps: ' + v.totalReps,
						'Sets: ' + v.setCount
					],
					errors: {}
				};
			}
			case 'bmi': {
				const r = calculateBmi({ weightKg: kg('weightKg'), heightCm: cm('heightCm') });
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				return {
					lines: [
						'BMI: ' + fmt(v.bmi),
						'Category: ' + v.categoryLabel,
						'Healthy weight at this height: ' +
							fmtWeightPrecise(v.healthyWeightKg.min) +
							' to ' +
							fmtWeightPrecise(v.healthyWeightKg.max)
					],
					errors: {}
				};
			}
			case 'body-fat': {
				const r = calculateBodyFat({
					sex: values['sex'] === 'female' ? 'female' : 'male',
					heightCm: cm('heightCm'),
					neckCm: cm('neckCm'),
					waistCm: cm('waistCm'),
					hipCm: cm('hipCm')
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				return {
					lines: [
						'Body fat: ' + fmt(r.value.bodyFatPercent) + '%',
						'Category: ' + r.value.categoryLabel,
						'Height used: ' + fmtLength(cm('heightCm'))
					],
					errors: {}
				};
			}
			case 'maintenance-calories': {
				const r = calculateMaintenanceCalories({
					sex: values['sex'] === 'female' ? 'female' : 'male',
					weightKg: kg('weightKg'),
					heightCm: cm('heightCm'),
					ageYears: num('ageYears'),
					activity: (values['activity'] ?? 'moderate') as ActivityLevel
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				return {
					lines: [
						'Burned at rest (BMR): ' + fmt(r.value.bmrKcal) + ' kcal a day',
						'Maintenance: ' + fmt(r.value.maintenanceKcal) + ' kcal a day',
						'Activity: ' + ACTIVITY_LABELS[r.value.activity] + ' (x' + r.value.multiplier + ')'
					],
					errors: {}
				};
			}
			case 'calorie-target': {
				const goal = values['goal'] ?? 'lose';
				const r = calculateCalorieTarget({
					maintenanceKcal: num('maintenanceKcal'),
					goal: goal === 'gain' || goal === 'maintain' ? goal : 'lose'
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				const goalLabel =
					r.value.goal === 'lose' ? 'Lose weight' : r.value.goal === 'gain' ? 'Gain weight' : 'Maintain weight';
				const adjustment =
					r.value.adjustmentKcal === 0
						? 'no change'
						: (r.value.adjustmentKcal > 0 ? '+' : '') + r.value.adjustmentKcal + ' kcal a day';
				return {
					lines: [
						'Goal: ' + goalLabel,
						'Adjustment: ' + adjustment,
						'Target: ' + fmt(r.value.targetKcal) + ' kcal a day',
						'Maintenance used: ' + fmt(r.value.maintenanceKcal) + ' kcal a day'
					],
					errors: {}
				};
			}
			case 'macro-split': {
				const r = calculateMacroSplit({
					caloriesKcal: num('caloriesKcal'),
					proteinPercent: num('proteinPercent'),
					carbohydratePercent: num('carbohydratePercent'),
					fatPercent: num('fatPercent')
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				const line = (name: string, m: { percent: number; kcal: number; grams: number }) =>
					name + ': ' + m.grams + ' g (' + m.kcal + ' kcal, ' + m.percent + '%)';
				return {
					lines: [
						line('Protein', v.protein),
						line('Carbohydrate', v.carbohydrate),
						line('Fat', v.fat),
						'Calorie target: ' + fmt(v.caloriesKcal) + ' kcal a day'
					],
					errors: {}
				};
			}
			case 'pace': {
				const unit = values['distanceUnit'] === 'mi' ? 'mi' : 'km';
				const rawDistance = num('distanceKm');
				const distanceKm = unit === 'mi' ? rawDistance * 1.609344 : rawDistance;
				const timeSec = num('timeMinutes') * 60 + num('timeSeconds');
				const r = calculatePace({ distanceKm, timeSec });
				if (!r.ok) {
					const errors = { ...r.errors };
					if (errors['timeSec']) {
						errors['timeMinutes'] = errors['timeSec'];
						delete errors['timeSec'];
					}
					return { lines: null, errors };
				}
				const v = r.value;
				const headline =
					unit === 'mi'
						? 'Pace: ' + paceText(v.paceSecPerMile) + ' /mile'
						: 'Pace: ' + paceText(v.paceSecPerKm) + ' /km';
				const alt =
					unit === 'mi'
						? 'Same pace: ' + paceText(v.paceSecPerKm) + ' /km'
						: 'Same pace: ' + paceText(v.paceSecPerMile) + ' /mile';
				const speed =
					unit === 'mi'
						? fmt(v.speedKmh / 1.609344) + ' mph'
						: fmt(v.speedKmh) + ' km/h';
				return {
					lines: [
						headline,
						alt,
						'Speed: ' + speed,
						'Distance: ' + fmt(rawDistance) + ' ' + unit,
						'Time: ' + durationText(v.timeSec)
					],
					errors: {}
				};
			}
			case 'heart-rate-zones': {
				const r = calculateHeartRateZones({ maxHeartRateBpm: num('maxHeartRateBpm') });
				if (!r.ok) return { lines: null, errors: r.errors };
				return {
					lines: [
						...r.value.zones.map(
							(z) => z.name + ': ' + z.bpmLabel + ' (' + z.percentLabel + ')'
						),
						'Boundary rule: ' + HEART_RATE_ZONES_BOUNDARY_NOTE
					],
					errors: {}
				};
			}
			case 'rpe-to-load': {
				const r = calculateRpeToLoad({
					oneRepMaxKg: kg('oneRepMaxKg'),
					rpe: num('rpe')
				});
				if (!r.ok) return { lines: null, errors: r.errors };
				const v = r.value;
				return {
					lines: [
						'RPE: ' + fmt(v.rpe) + ' (about ' + fmt(v.repsInReserve) + ' reps in reserve)',
						'Chart load: ' + fmt(v.percentOneRepMax) + '% of one-rep max',
						'Load: ' + fmtWeightPrecise(v.loadKg)
					],
					errors: {}
				};
			}
		}
	}

	const evaluation = $derived(evaluate(currentId));
	const resultLines = $derived(evaluation.lines);
	const fieldErrors = $derived(evaluation.errors);
const copyText = $derived(
		entry && resultLines
			? entry.title + '\n' + resultLines.join('\n') + '\nFormula: ' + entry.formulaName
			: ''
	);
	const copied = $derived(copiedSource.length > 0 && copiedSource === copyText);

	async function copyResult(): Promise<void> {
		if (!resultLines || copyText.length === 0) return;
		try {
			await navigator.clipboard.writeText(copyText);
			copiedSource = copyText;
			copyError = null;
		} catch {
			copyError = 'Copying failed on this device. Select the result text and copy it manually.';
		}
	}

	function addSetRow(): void {
		setRows = [...setRows, { load: '', reps: '' }];
	}

	function removeSetRow(index: number): void {
		setRows = setRows.filter((_, i) => i !== index);
	}
</script>

{#snippet field(def: FieldDef)}
	{@const errorText = fieldErrors[def.key]}
	{@const errorDisplay = errorText === undefined ? undefined : displayFieldError(def, errorText)}
	{@const describedBy =
		(def.help ? 'help-' + def.key : '') +
		(def.help && errorText ? ' ' : '') +
		(errorText ? 'error-' + def.key : '')}
	<div class="flex flex-col gap-2">
		<Label for={'field-' + def.key} class="text-base font-medium">{def.label}</Label>
		{#if def.kind === 'select'}
			<NativeSelect.Root
				id={'field-' + def.key}
				bind:value={values[def.key]}
				class="w-full [&>select]:min-h-11 [&>select]:text-base"
				aria-invalid={errorText ? 'true' : undefined}
				aria-describedby={describedBy || undefined}
			>
				{#each def.options ?? [] as option (option.value)}
					<NativeSelect.Option value={option.value}>{option.label}</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
		{:else}
			<Input
				id={'field-' + def.key}
				type="text"
				inputmode="decimal"
				step={def.step}
				placeholder={def.placeholder}
				bind:value={values[def.key]}
				class="min-h-11 text-base"
				aria-invalid={errorText ? 'true' : undefined}
				aria-describedby={describedBy || undefined}
			/>
		{/if}
		{#if def.help}
			<p id={'help-' + def.key} class="text-sm leading-relaxed text-muted-foreground">{def.help}</p>
		{/if}
		{#if errorText}
			<p id={'error-' + def.key} class="text-sm font-medium leading-relaxed text-destructive">
				{errorDisplay}
			</p>
		{/if}
	</div>
{/snippet}

<div class="w-full">
	<Button href="/more/tools" variant="ghost" class="min-h-11 px-3 text-base">
		<ArrowLeft aria-hidden="true" /> Back to Tools
	</Button>

	{#if entry === undefined}
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
			Calculator not found
		</h1>
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Nothing at this address</Card.Title>
				<Card.Description class="text-base">
					There is no tool at this address. Go back to the list and pick one of the twelve calculators.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/more" variant="outline" class="min-h-11 px-4 text-base">Back to More</Button>
			</Card.Footer>
		</Card.Root>
	{:else if !ready}
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
			{entry.title}
		</h1>
		<div aria-busy="true" aria-label="Loading calculator" class="mt-6">
			<div class="h-44 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
			<p class="mt-4 text-base text-muted-foreground">Preparing the calculator in your units.</p>
		</div>
	{:else}
		<p class="mt-4 text-sm font-semibold uppercase tracking-widest text-primary-text">More · Tools</p>
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
			{entry.title}
		</h1>
		<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">{entry.blurb}</p>
		<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
			Showing {unitsPreferenceLabel(units).toLowerCase()}. Worked out in kilograms and centimetres,
			then shown back in your units.
		</p>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Your numbers</Card.Title>
				<Card.Description class="text-base">
					Formula: {entry.formulaName}. Example values are filled in; change any number and the
					result updates.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if currentId === 'session-volume'}
					<div class="flex flex-col gap-4">
						{#each setRows as row, index (index)}
							<div class="grid grid-cols-2 gap-3">
								<div class="flex flex-col gap-2">
									<Label for={'volume-load-' + index} class="text-base font-medium">
										Set {index + 1} load ({weightUnit})
									</Label>
									<Input
										id={'volume-load-' + index}
										type="text"
										inputmode="decimal"
										bind:value={row.load}
										class="min-h-11 text-base"
										aria-invalid={fieldErrors['loadKg-' + index] ? 'true' : undefined}
										aria-describedby={fieldErrors['loadKg-' + index]
											? 'volume-load-error-' + index
											: undefined}
									/>
									{#if fieldErrors['loadKg-' + index]}
										<p id={'volume-load-error-' + index} class="text-sm font-medium leading-relaxed text-destructive">
											{fieldErrors['loadKg-' + index]}
										</p>
									{/if}
								</div>
								<div class="flex flex-col gap-2">
									<Label for={'volume-reps-' + index} class="text-base font-medium">
										Set {index + 1} reps
									</Label>
									<Input
										id={'volume-reps-' + index}
										type="text"
										inputmode="decimal"
										bind:value={row.reps}
										class="min-h-11 text-base"
										aria-invalid={fieldErrors['reps-' + index] ? 'true' : undefined}
										aria-describedby={fieldErrors['reps-' + index]
											? 'volume-reps-error-' + index
											: undefined}
									/>
									{#if fieldErrors['reps-' + index]}
										<p id={'volume-reps-error-' + index} class="text-sm font-medium leading-relaxed text-destructive">
											{fieldErrors['reps-' + index]}
										</p>
									{/if}
								</div>
							</div>
							<Button
								type="button"
								variant="outline"
								class="min-h-11 self-start px-4 text-base"
								aria-label={'Remove set ' + (index + 1)}
								onclick={() => removeSetRow(index)}
							>
								<Trash aria-hidden="true" /> Remove set {index + 1}
							</Button>
						{/each}
						{#if fieldErrors['sets']}
							<p role="alert" class="text-sm font-medium leading-relaxed text-destructive">
								{fieldErrors['sets']}
							</p>
						{/if}
						<Button
							type="button"
							variant="outline"
							class="min-h-11 self-start px-4 text-base"
							onclick={addSetRow}
						>
							<Plus aria-hidden="true" /> Add a set
						</Button>
					</div>
				{:else}
					<div class="grid gap-5 sm:grid-cols-2">
						{#each fields as def (def.key)}
							{@render field(def)}
						{/each}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Result</Card.Title>
				<Card.Description class="text-base">{entry.explanation}</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if resultLines}
					<ul class="flex flex-col gap-2" aria-label={'Result for ' + entry.title}>
						{#each resultLines as line (line)}
							<li class="rounded-lg bg-muted px-4 py-3 text-base leading-relaxed">
								<span class="tabular-nums">{line}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						Fix the highlighted fields above to see the result. Nothing is calculated from
						invalid numbers.
					</p>
				{/if}
			</Card.Content>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row sm:items-center">
				<Button
					type="button"
					class="min-h-11 px-4 text-base"
					disabled={!resultLines}
					onclick={() => void copyResult()}
				>
					{#if copied}
						<Check aria-hidden="true" /> Copied
					{:else}
						<Copy aria-hidden="true" /> Copy result as text
					{/if}
				</Button>
				<p class="text-sm text-muted-foreground" role="status" aria-live="polite">
					{#if copied}
						Result copied to the clipboard.
					{:else if copyError}
						{copyError}
					{:else if !resultLines}
						Copy unlocks once the numbers are valid.
					{:else}
						Copies the result lines with the formula name.
					{/if}
				</p>
			</Card.Footer>
		</Card.Root>
	{/if}
</div>
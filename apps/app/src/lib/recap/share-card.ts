import type { FormattedMonthlyRecap } from './recap.ts';

/**
 * Canvas share image for the monthly recap (spike S1, Branch A).
 *
 * The drawing spec below is the one measured on the Android emulator
 * (docs/evidence/m4/recap-spike.md): 1080x1080 canvas, PNG export.
 * Median measured render+encode was 65 ms and the PNG was 130,709
 * bytes for the fixture month, inside the 2 s / 1 MB criteria. The
 * only addition over the spike is shrink-to-fit on value text so a
 * long exercise name or a seven-figure volume cannot overflow the
 * card; the fixture month renders at the measured sizes.
 *
 * Browser-only: uses document/canvas. Every number drawn here comes
 * from FormattedMonthlyRecap, the same strings shown as real text on
 * the recap screen.
 */

export const RECAP_CARD_WIDTH = 1080;
export const RECAP_CARD_HEIGHT = 1080;

/**
 * Card palette, centralised so the hex values live in one place.
 * Values match the app theme tokens they were drawn from
 * (background gray-800, primary orange family, foreground slate-50,
 * muted labels slate-300/400, success green-500, divider gray-600);
 * keep them in step if those tokens change.
 */
export const RECAP_CARD_COLORS = {
	background: '#1F2937',
	accentBar: '#F97316',
	accentText: '#FB923C',
	text: '#F8FAFC',
	label: '#CBD5E1',
	success: '#22C55E',
	divider: '#4B5563',
	footer: '#94A3B8'
} as const;

export const RECAP_CARD_FONT_FAMILY = 'Arial, sans-serif';

const MIN_FONT_SIZE = 28;

function fitFont(
	ctx: CanvasRenderingContext2D,
	weight: string,
	size: number,
	family: string,
	text: string,
	maxWidth: number
): number {
	let nextSize = size;
	ctx.font = weight + ' ' + nextSize + 'px ' + family;
	while (ctx.measureText(text).width > maxWidth && nextSize > MIN_FONT_SIZE) {
		nextSize -= 4;
		ctx.font = weight + ' ' + nextSize + 'px ' + family;
	}
	return nextSize;
}

/**
 * Shrink-to-fit, then truncate with an ellipsis and re-measure, so a
 * value (the best-exercise name plus volume is the long one) can
 * never run past its column or off the card. Assumes ctx.font is set.
 */
function truncateToFit(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxWidth: number
): string {
	if (ctx.measureText(text).width <= maxWidth) return text;
	let shortened = text;
	while (shortened.length > 1 && ctx.measureText(shortened + '\u2026').width > maxWidth) {
		shortened = shortened.slice(0, -1);
	}
	return shortened + '\u2026';
}

function fittedText(
	ctx: CanvasRenderingContext2D,
	weight: string,
	size: number,
	family: string,
	text: string,
	maxWidth: number
): string {
	fitFont(ctx, weight, size, family, text, maxWidth);
	return truncateToFit(ctx, text, maxWidth);
}

/** Draw the recap card onto a fresh 1080x1080 canvas and return it.
 * Throws when no 2d context is available, rather than returning a
 * blank canvas that would encode as if it were the card. */
export function drawRecapCard(formatted: FormattedMonthlyRecap): HTMLCanvasElement {
	const width = RECAP_CARD_WIDTH;
	const height = RECAP_CARD_HEIGHT;
	const colors = RECAP_CARD_COLORS;
	const family = RECAP_CARD_FONT_FAMILY;
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	if (ctx === null) {
		// A blank canvas would still encode as a successful PNG, so fail
		// the draw instead: renderRecapCardPng turns this into null and
		// the recap screen surfaces its share error.
		throw new Error('The recap image could not be drawn on this device (canvas unavailable).');
	}

	ctx.fillStyle = colors.background;
	ctx.fillRect(0, 0, width, height);
	ctx.fillStyle = colors.accentBar;
	ctx.fillRect(0, 0, width, 26);

	ctx.textBaseline = 'top';
	ctx.textAlign = 'left';
	ctx.fillStyle = colors.accentText;
	ctx.font = '600 36px ' + family;
	ctx.fillText('KIRIFINA MONTHLY RECAP', 72, 72);

	ctx.fillStyle = colors.text;
	const monthLabel = fittedText(ctx, '700', 92, family, formatted.monthLabel, width - 144);
	ctx.fillText(monthLabel, 72, 124);

	ctx.fillStyle = colors.success;
	ctx.fillRect(72, 252, 180, 10);

	const columns = [
		{ x: 72, label: 'WORKOUTS', value: formatted.workoutCountText },
		{ x: 392, label: 'COMPLETED SETS', value: formatted.completedSetCountText },
		{ x: 712, label: 'VOLUME', value: formatted.volumeText }
	];
	for (const column of columns) {
		ctx.fillStyle = colors.label;
		// Labels shrink to their 320px column so desktop-bold metrics
		// cannot run one label into the next (measured in the browser).
		const labelText = fittedText(ctx, '600', 34, family, column.label, 296);
		ctx.fillText(labelText, column.x, 330);
		ctx.fillStyle = colors.text;
		const valueText = fittedText(ctx, '700', 96, family, column.value, 296);
		ctx.fillText(valueText, column.x, 384);
	}

	ctx.strokeStyle = colors.divider;
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(72, 540);
	ctx.lineTo(1008, 540);
	ctx.stroke();

	const rows: Array<[string, string]> = [
		['Training days', formatted.trainingDayCountText],
		['Longest streak', formatted.streakText],
		[
			'Best exercise',
			formatted.bestExerciseName === null
				? 'None'
				: formatted.bestExerciseName +
					(formatted.bestExerciseVolumeText === null
						? ''
						: ' - ' + formatted.bestExerciseVolumeText)
		],
		['Top set', formatted.topSetText ?? 'None'],
		[
			'Records broken',
			formatted.firstRecordedCountText === '0'
				? formatted.recordBreakCountText
				: formatted.recordBreakCountText +
						' (' +
						formatted.firstRecordedCountText +
						' first recorded)'
		]
	];
	let y = 588;
	for (const [label, value] of rows) {
		ctx.fillStyle = colors.label;
		ctx.font = '600 36px ' + family;
		ctx.fillText(label, 72, y);
		ctx.fillStyle = colors.text;
		ctx.textAlign = 'right';
		const displayValue = fittedText(ctx, '700', 44, family, value, 620);
		ctx.fillText(displayValue, 1008, y - 6);
		ctx.textAlign = 'left';
		y += 86;
	}

	ctx.fillStyle = colors.footer;
	const footerText = fittedText(
		ctx,
		'400',
		32,
		family,
		'Every number is also written out in the app.',
		width - 144
	);
	ctx.fillText(footerText, 72, 1012);

	return canvas;
}

/** Render the card and encode it as a PNG Blob; null when drawing or
 * encoding fails (including an unavailable 2d context), so callers show
 * their share error instead of sharing a blank image. */
export async function renderRecapCardPng(
	formatted: FormattedMonthlyRecap
): Promise<Blob | null> {
	let canvas: HTMLCanvasElement;
	try {
		canvas = drawRecapCard(formatted);
	} catch {
		return null;
	}
	return await new Promise<Blob | null>((resolve) => {
		canvas.toBlob((blob) => resolve(blob), 'image/png');
	});
}

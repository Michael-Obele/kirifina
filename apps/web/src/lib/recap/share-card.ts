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
	while (ctx.measureText(text).width > maxWidth && nextSize > 28) {
		nextSize -= 4;
		ctx.font = weight + ' ' + nextSize + 'px ' + family;
	}
	return nextSize;
}

/** Draw the recap card onto a fresh 1080x1080 canvas and return it. */
export function drawRecapCard(formatted: FormattedMonthlyRecap): HTMLCanvasElement {
	const width = RECAP_CARD_WIDTH;
	const height = RECAP_CARD_HEIGHT;
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	if (ctx === null) return canvas;

	ctx.fillStyle = '#1F2937';
	ctx.fillRect(0, 0, width, height);
	ctx.fillStyle = '#F97316';
	ctx.fillRect(0, 0, width, 26);

	ctx.textBaseline = 'top';
	ctx.textAlign = 'left';
	ctx.fillStyle = '#FB923C';
	ctx.font = '600 36px Arial, sans-serif';
	ctx.fillText('KIRIFINA MONTHLY RECAP', 72, 72);

	ctx.fillStyle = '#F8FAFC';
	fitFont(ctx, '700', 92, 'Arial, sans-serif', formatted.monthLabel, width - 144);
	ctx.fillText(formatted.monthLabel, 72, 124);

	ctx.fillStyle = '#22C55E';
	ctx.fillRect(72, 252, 180, 10);

	const columns = [
		{ x: 72, label: 'WORKOUTS', value: formatted.workoutCountText },
		{ x: 392, label: 'COMPLETED SETS', value: formatted.completedSetCountText },
		{ x: 712, label: 'VOLUME', value: formatted.volumeText }
	];
	for (const column of columns) {
		ctx.fillStyle = '#CBD5E1';
		// Labels shrink to their 320px column so desktop-bold metrics
		// cannot run one label into the next (measured in the browser).
		fitFont(ctx, '600', 34, 'Arial, sans-serif', column.label, 296);
		ctx.fillText(column.label, column.x, 330);
		ctx.fillStyle = '#F8FAFC';
		fitFont(ctx, '700', 96, 'Arial, sans-serif', column.value, 296);
		ctx.fillText(column.value, column.x, 384);
	}

	ctx.strokeStyle = '#4B5563';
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
		['Records broken', formatted.recordBreakCountText]
	];
	let y = 588;
	for (const [label, value] of rows) {
		ctx.fillStyle = '#CBD5E1';
		ctx.font = '600 36px Arial, sans-serif';
		ctx.fillText(label, 72, y);
		ctx.fillStyle = '#F8FAFC';
		ctx.textAlign = 'right';
		fitFont(ctx, '700', 44, 'Arial, sans-serif', value, 620);
		ctx.fillText(value, 1008, y - 6);
		ctx.textAlign = 'left';
		y += 86;
	}

	ctx.fillStyle = '#94A3B8';
	ctx.font = '400 32px Arial, sans-serif';
	ctx.fillText('Every number is also written out on the recap screen in the app.', 72, 1012);

	return canvas;
}

/** Render the card and encode it as a PNG Blob; null when encoding fails. */
export async function renderRecapCardPng(
	formatted: FormattedMonthlyRecap
): Promise<Blob | null> {
	const canvas = drawRecapCard(formatted);
	return await new Promise<Blob | null>((resolve) => {
		canvas.toBlob((blob) => resolve(blob), 'image/png');
	});
}

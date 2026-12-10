import { MAX_PHOTO_DIMENSION, scaledDimensions } from './body';
import type { MediaBlobRecord, MediaKind } from './media-store';

/**
 * Browser-side photo processing (M4-T2). A picked image is decoded,
 * drawn to a canvas capped at MAX_PHOTO_DIMENSION, and re-encoded as
 * JPEG. Canvas pixels carry no EXIF or GPS metadata, so the re-encoded
 * Blob is metadata-free by construction. Nothing here touches the
 * network: the result goes only to the local media store.
 */

export interface ProcessedPhoto {
	blob: Blob;
	width: number;
	height: number;
}

export async function processProgressPhoto(file: File): Promise<ProcessedPhoto> {
	if (!file.type.startsWith('image/')) {
		throw new Error('Choose an image file for a progress photo.');
	}
	let bitmap: ImageBitmap | null = null;
	let objectUrl: string | null = null;
	try {
		if (typeof createImageBitmap === 'function') {
			bitmap = await createImageBitmap(file);
		}
		let source: { width: number; height: number };
		if (bitmap !== null) {
			source = { width: bitmap.width, height: bitmap.height };
		} else {
			objectUrl = URL.createObjectURL(file);
			const image = await loadImage(objectUrl);
			source = { width: image.naturalWidth, height: image.naturalHeight };
			bitmap = null;
			return await encodeImage(image, source.width, source.height);
		}
		return await encodeBitmap(bitmap, source.width, source.height);
	} catch (cause) {
		throw new Error(
			'That image could not be read. Try a JPEG or PNG photo. ' +
				(cause instanceof Error ? cause.message : String(cause))
		);
	} finally {
		bitmap?.close();
		if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
	}
}

function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error('The image failed to load.'));
		image.src = src;
	});
}

async function encodeBitmap(
	bitmap: ImageBitmap,
	width: number,
	height: number
): Promise<ProcessedPhoto> {
	const target = scaledDimensions(width, height, MAX_PHOTO_DIMENSION);
	const canvas = document.createElement('canvas');
	canvas.width = target.width;
	canvas.height = target.height;
	const context = canvas.getContext('2d');
	if (context === null) throw new Error('Canvas is not available in this browser.');
	context.fillStyle = '#ffffff';
	context.fillRect(0, 0, target.width, target.height);
	context.drawImage(bitmap, 0, 0, target.width, target.height);
	const blob = await canvasToBlob(canvas);
	return { blob, width: target.width, height: target.height };
}

async function encodeImage(
	image: HTMLImageElement,
	width: number,
	height: number
): Promise<ProcessedPhoto> {
	const target = scaledDimensions(width, height, MAX_PHOTO_DIMENSION);
	const canvas = document.createElement('canvas');
	canvas.width = target.width;
	canvas.height = target.height;
	const context = canvas.getContext('2d');
	if (context === null) throw new Error('Canvas is not available in this browser.');
	context.fillStyle = '#ffffff';
	context.fillRect(0, 0, target.width, target.height);
	context.drawImage(image, 0, 0, target.width, target.height);
	const blob = await canvasToBlob(canvas);
	return { blob, width: target.width, height: target.height };
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => {
				if (blob === null) reject(new Error('The photo could not be encoded.'));
				else resolve(blob);
			},
			'image/jpeg',
			0.82
		);
	});
}

export function makeMediaRecord(
	id: string,
	kind: MediaKind,
	blob: Blob,
	capturedAt: string,
	size: { width: number | null; height: number | null }
): MediaBlobRecord {
	return { id, blob, mediaKind: kind, capturedAt, width: size.width, height: size.height };
}

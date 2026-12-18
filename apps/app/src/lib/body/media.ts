import { MAX_PHOTO_DIMENSION, scaledDimensions } from './body';
import type { MediaBlobRecord, MediaKind } from './media-store';

/**
 * Browser-side photo processing (M4-T2). A picked image is decoded,
 * drawn to a canvas capped at MAX_PHOTO_DIMENSION, and re-encoded as
 * JPEG. Canvas pixels carry no EXIF or GPS metadata, so the re-encoded
 * Blob is metadata-free by construction. Nothing here touches the
 * network: the result goes only to the local media store.
 *
 * Guards run before any decode: the file size is checked synchronously
 * and the pixel dimensions are read from the file header (PNG/JPEG/GIF/
 * WebP/BMP) without decoding a single pixel. Oversize files, oversize
 * dimensions, and formats whose header cannot be checked before loading
 * are rejected up front instead of handing a bomb to createImageBitmap.
 */

export interface ProcessedPhoto {
	blob: Blob;
	width: number;
	height: number;
}

/** Largest picked photo accepted, in bytes (20 MiB). Checked before decode. */
export const MAX_PHOTO_FILE_BYTES = 20 * 1024 * 1024;
/** Largest source side (px) accepted from a picked photo. */
export const MAX_PHOTO_SOURCE_DIMENSION = 8000;
/** Largest source pixel count accepted from a picked photo. */
export const MAX_PHOTO_SOURCE_PIXELS = 50_000_000;

/** Largest journal video accepted, in bytes (50 MiB). */
export const MAX_JOURNAL_VIDEO_BYTES = 50 * 1024 * 1024;
/** Longest journal video accepted, in seconds (2 minutes). */
export const MAX_JOURNAL_VIDEO_DURATION_SEC = 120;

function megabytes(bytes: number): string {
	return String(Math.round((bytes / (1024 * 1024)) * 10) / 10);
}

/** Synchronous pre-decode check for a picked photo: type and file size. */
export function photoFileError(file: { type: string; size: number }): string | null {
	if (!file.type.startsWith('image/')) {
		return 'Choose an image file for a progress photo.';
	}
	if (!Number.isFinite(file.size) || file.size < 0) {
		return 'That photo could not be read. Try a JPEG or PNG photo.';
	}
	if (file.size > MAX_PHOTO_FILE_BYTES) {
		return 'That photo is ' + megabytes(file.size) + ' MB, over the ' + megabytes(MAX_PHOTO_FILE_BYTES) + ' MB limit for photos on this device. Choose a smaller photo.';
	}
	return null;
}

/** Dimension check applied to header (and, defensively, decoded) sizes. */
export function imageDimensionsError(width: number, height: number): string | null {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
		return 'That image has unreadable dimensions. Try a JPEG or PNG photo.';
	}
	if (width > MAX_PHOTO_SOURCE_DIMENSION || height > MAX_PHOTO_SOURCE_DIMENSION) {
		return 'That photo is ' + width + 'x' + height + ', over the ' + MAX_PHOTO_SOURCE_DIMENSION + 'px limit for photos on this device. Choose a smaller photo.';
	}
	if (width * height > MAX_PHOTO_SOURCE_PIXELS) {
		return 'That photo has too many pixels (' + width + 'x' + height + '). Choose a smaller photo.';
	}
	return null;
}

/** Synchronous check for a picked journal video: type and file size. */
export function journalVideoFileError(file: { type: string; size: number }): string | null {
	if (!file.type.startsWith('video/')) {
		return 'Choose a video file, or leave this empty.';
	}
	if (!Number.isFinite(file.size) || file.size < 0) {
		return 'That video could not be read.';
	}
	if (file.size > MAX_JOURNAL_VIDEO_BYTES) {
		return 'That video is ' + megabytes(file.size) + ' MB, over the ' + megabytes(MAX_JOURNAL_VIDEO_BYTES) + ' MB limit for journal videos. Choose a shorter clip.';
	}
	return null;
}

/** Duration check for a journal video, from probed metadata. */
export function journalVideoDurationError(durationSec: number): string | null {
	if (!Number.isFinite(durationSec) || durationSec < 0) {
		return 'That video length could not be read. Choose a different clip.';
	}
	if (durationSec > MAX_JOURNAL_VIDEO_DURATION_SEC) {
		return 'That video is ' + Math.round(durationSec) + ' seconds long, over the ' + MAX_JOURNAL_VIDEO_DURATION_SEC + ' second limit for journal videos. Choose a shorter clip.';
	}
	return null;
}

export interface VideoMetadata {
	durationSec: number;
	width: number | null;
	height: number | null;
}

export interface ProbeVideoOptions {
	/** Test seam: builds the video element. Defaults to the real DOM one. */
	createVideo?: () => HTMLVideoElement;
}

/**
 * Read duration/dimensions from a video file without storing it.
 *
 * The metadata must be copied into locals BEFORE the element is torn
 * down: removing src and calling load() resets duration to NaN and the
 * dimensions to 0, so a callback that reads the element after teardown
 * rejects every valid video.
 */
export function probeVideoFile(
	file: Blob,
	options: ProbeVideoOptions = {}
): Promise<VideoMetadata> {
	const createVideo = options.createVideo ?? (() => document.createElement('video'));
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(file);
		const video = createVideo();
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (settle: () => void) => {
			if (settled) return;
			settled = true;
			if (timer !== undefined) clearTimeout(timer);
			URL.revokeObjectURL(url);
			video.removeAttribute('src');
			video.load();
			settle();
		};
		timer = setTimeout(() => {
			finish(() => reject(new Error('That video could not be read.')));
		}, 15000);
		video.preload = 'metadata';
		video.muted = true;
		video.onloadedmetadata = () => {
			const metadata: VideoMetadata = {
				durationSec: video.duration,
				width: video.videoWidth > 0 ? video.videoWidth : null,
				height: video.videoHeight > 0 ? video.videoHeight : null
			};
			finish(() => resolve(metadata));
		};
		video.onerror = () => finish(() => reject(new Error('That video could not be read.')));
		video.src = url;
	});
}

function bigEndian16(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] << 8) | bytes[offset + 1];
}

function bigEndian32(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function littleEndian16(bytes: Uint8Array, offset: number): number {
	return bytes[offset] | (bytes[offset + 1] << 8);
}

function littleEndian32(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function littleEndian24(bytes: Uint8Array, offset: number): number {
	return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function startsWith(bytes: Uint8Array, offset: number, text: string): boolean {
	for (let index = 0; index < text.length; index += 1) {
		if (bytes[offset + index] !== text.charCodeAt(index)) return false;
	}
	return true;
}

/**
 * Pixel dimensions from an image header alone, or null when the format is
 * not recognised (or the header is truncated). Pure function over the
 * first bytes of a file: no decode, so it is safe on oversize inputs and
 * unit-testable with synthetic headers.
 */
export function parseImageHeaderDimensions(
	bytes: Uint8Array
): { width: number; height: number } | null {
	// PNG: 8-byte signature, then the IHDR chunk (length, type, w, h).
	if (bytes.length >= 24 && bytes[0] === 0x89 && startsWith(bytes, 1, 'PNG') && startsWith(bytes, 12, 'IHDR')) {
		const width = bigEndian32(bytes, 16);
		const height = bigEndian32(bytes, 20);
		return width > 0 && height > 0 ? { width, height } : null;
	}
	// GIF: logical screen size at offset 6.
	if (bytes.length >= 10 && (startsWith(bytes, 0, 'GIF87a') || startsWith(bytes, 0, 'GIF89a'))) {
		const width = littleEndian16(bytes, 6);
		const height = littleEndian16(bytes, 8);
		return width > 0 && height > 0 ? { width, height } : null;
	}
	// BMP: DIB header width/height (height may be signed for top-down).
	if (bytes.length >= 26 && startsWith(bytes, 0, 'BM') && littleEndian32(bytes, 14) >= 40) {
		const width = littleEndian32(bytes, 18);
		const rawHeight = littleEndian32(bytes, 22);
		const height = rawHeight > 0x7fffffff ? 0x100000000 - rawHeight : rawHeight;
		return width > 0 && height > 0 ? { width, height } : null;
	}
	// WebP: RIFF container with VP8X / VP8 / VP8L chunks.
	if (bytes.length >= 21 && startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP')) {
		if (startsWith(bytes, 12, 'VP8X') && bytes.length >= 30) {
			return { width: littleEndian24(bytes, 24) + 1, height: littleEndian24(bytes, 27) + 1 };
		}
		if (startsWith(bytes, 12, 'VP8 ') && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
			const width = littleEndian16(bytes, 26) & 0x3fff;
			const height = littleEndian16(bytes, 28) & 0x3fff;
			return width > 0 && height > 0 ? { width, height } : null;
		}
		if (startsWith(bytes, 12, 'VP8L') && bytes.length >= 25 && bytes[20] === 0x2f) {
			const packed = littleEndian32(bytes, 21);
			return { width: (packed & 0x3fff) + 1, height: ((packed >> 14) & 0x3fff) + 1 };
		}
		return null;
	}
	// ISOBMFF still-image brands (HEIC/AVIF): dimensions live in the ispe
	// box inside meta (version/flags, then width and height as BE32).
	if (bytes.length >= 12 && startsWith(bytes, 4, 'ftyp')) {
		for (let offset = 0; offset + 16 <= bytes.length; offset += 1) {
			if (startsWith(bytes, offset, 'ispe')) {
				const width = bigEndian32(bytes, offset + 8);
				const height = bigEndian32(bytes, offset + 12);
				if (width > 0 && height > 0) return { width, height };
			}
		}
		return null;
	}
	// JPEG: walk segments to the first start-of-frame marker.
	if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
		let offset = 2;
		while (offset + 1 < bytes.length) {
			if (bytes[offset] !== 0xff) return null;
			let markerOffset = offset + 1;
			while (markerOffset < bytes.length && bytes[markerOffset] === 0xff) markerOffset += 1;
			if (markerOffset >= bytes.length) return null;
			const marker = bytes[markerOffset];
			offset = markerOffset + 1;
			const standalone = marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
			if (standalone) {
				if (marker === 0xd9) return null;
				continue;
			}
			if (offset + 1 >= bytes.length) return null;
			const segmentLength = bigEndian16(bytes, offset);
			if (segmentLength < 2) return null;
			const isStartOfFrame =
				marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
			if (isStartOfFrame) {
				if (offset + 6 >= bytes.length) return null;
				const height = bigEndian16(bytes, offset + 3);
				const width = bigEndian16(bytes, offset + 5);
				return width > 0 && height > 0 ? { width, height } : null;
			}
			if (marker === 0xda) return null;
			offset += segmentLength;
		}
	}
	return null;
}

export async function processProgressPhoto(file: File): Promise<ProcessedPhoto> {
	const fileError = photoFileError(file);
	if (fileError !== null) throw new Error(fileError);
	let headerDimensions: { width: number; height: number } | null = null;
	try {
		const head = await file.slice(0, 256 * 1024).arrayBuffer();
		headerDimensions = parseImageHeaderDimensions(new Uint8Array(head));
	} catch {
		headerDimensions = null;
	}
	if (headerDimensions === null) {
		throw new Error(
			'That image format could not be checked before loading. Try a JPEG or PNG photo.'
		);
	}
	const dimensionError = imageDimensionsError(headerDimensions.width, headerDimensions.height);
	if (dimensionError !== null) throw new Error(dimensionError);
	let bitmap: ImageBitmap | null = null;
	let objectUrl: string | null = null;
	try {
		if (typeof createImageBitmap === 'function') {
			bitmap = await createImageBitmap(file);
		}
		let source: { width: number; height: number };
		if (bitmap !== null) {
			const decodedError = imageDimensionsError(bitmap.width, bitmap.height);
			if (decodedError !== null) throw new Error(decodedError);
			source = { width: bitmap.width, height: bitmap.height };
		} else {
			objectUrl = URL.createObjectURL(file);
			const image = await loadImage(objectUrl);
			const decodedError = imageDimensionsError(image.naturalWidth, image.naturalHeight);
			if (decodedError !== null) throw new Error(decodedError);
			source = { width: image.naturalWidth, height: image.naturalHeight };
			bitmap = null;
			return await encodeImage(image, source.width, source.height);
		}
		return await encodeBitmap(bitmap, source.width, source.height);
	} catch (cause) {
		if (cause instanceof Error && imageDimensionsError(headerDimensions.width, headerDimensions.height) === cause.message) {
			throw cause;
		}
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

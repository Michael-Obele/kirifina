import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

// Saves an export where the user can get it: a Blob download on web, and a
// real file plus the share sheet on native. A saved result is only returned
// after the native write resolves; a rejected write throws instead.
//
// Where the native file lands matters for honesty (M5 review round 1):
// - Documents is the public Documents folder. Under scoped storage
//   (Android 11+, targetSdk 37) an app-owned direct write there fails.
// - External is the app-specific external files directory: persistent
//   app-owned storage that needs no permission and is not purgeable
//   cache, though other file-manager apps may not show it.
// - Cache is the last resort (it always works, and the share sheet can
//   hand the file out from there). A Cache save is temporary: Android
//   may delete it at any time, so the outcome text says so plainly
//   instead of claiming a plain "Saved".

export type ExportDirectoryLabel = 'Documents' | 'External' | 'Cache';

export interface ExportFileRequest {
	bytes: Uint8Array;
	filename: string;
	mime: string;
	shareTitle?: string;
}

export type ExportFileResult =
	| { outcome: 'downloaded'; filename: string; byteSize: number }
	| {
			outcome: 'saved';
			filename: string;
			byteSize: number;
			directory: ExportDirectoryLabel;
			uri: string;
			shared: boolean;
			sharedFrom: ExportDirectoryLabel | null;
	  };

export interface NativeExportPorts {
	writeFile(args: {
		path: string;
		data: string;
		directory: ExportDirectoryLabel;
	}): Promise<{ uri: string }>;
	share(args: { files: string[]; title: string; dialogTitle: string }): Promise<unknown>;
}

export interface ExportFilePorts {
	isNativePlatform: () => boolean;
	downloadFile: (file: ExportFileRequest) => void;
	native: () => NativeExportPorts;
}

export function isNativeExportPlatform(): boolean {
	return Capacitor.isNativePlatform();
}

function downloadBlobFile(file: ExportFileRequest): void {
	const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mime });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = file.filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DIRECTORY_MAP: Record<ExportDirectoryLabel, Directory> = {
	Documents: Directory.Documents,
	External: Directory.External,
	Cache: Directory.Cache
};

const defaultPorts: ExportFilePorts = {
	isNativePlatform: () => Capacitor.isNativePlatform(),
	downloadFile: downloadBlobFile,
	native: () => ({
		writeFile: ({ path, data, directory }) =>
			Filesystem.writeFile({
				path,
				data,
				directory: DIRECTORY_MAP[directory]
			}),
		share: ({ files, title, dialogTitle }) => Share.share({ files, title, dialogTitle })
	})
};

/** Chunked so large backups (media included) do not overflow the stack. */
export function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	const chunkSize = 0x8000;
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
	}
	return btoa(binary);
}

function safeFileName(filename: string): string {
	const base = filename.split(/[\\/]/).pop() ?? '';
	return base.replace(/[\u0000-\u001f]/g, '').trim();
}

function fileUriForShare(uri: string): string | null {
	if (uri.startsWith('file://')) return uri;
	if (uri.startsWith('/')) return 'file://' + uri;
	return null;
}

function errorText(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

function directoryLabel(directory: ExportDirectoryLabel): string {
	if (directory === 'External') return 'app external files';
	if (directory === 'Cache') return 'temporary Cache';
	return 'Documents';
}

export function describeExportOutcome(result: ExportFileResult): string {
	if (result.outcome === 'downloaded') return 'Downloaded ' + result.filename;
	if (result.directory === 'Cache') {
		const sharedText = result.shared
			? ' and the share sheet opened.'
			: ', but the share sheet could not be completed.';
		return (
			'Saved temporarily to Cache (' +
			result.filename +
			')' +
			sharedText +
			' Copy it somewhere safe now, because Android can delete cache files at any time.'
		);
	}
	if (!result.shared) {
		return (
			'Saved to ' +
			directoryLabel(result.directory) +
			' (' +
			result.filename +
			'), but the share sheet could not be completed'
		);
	}
	if (result.sharedFrom !== null && result.sharedFrom !== result.directory) {
		return (
			'Saved to ' +
			directoryLabel(result.directory) +
			' and the share sheet opened with a copy from ' +
			directoryLabel(result.sharedFrom) +
			' (' +
			result.filename +
			')'
		);
	}
	return (
		'Saved to ' +
		directoryLabel(result.directory) +
		' and the share sheet opened (' +
		result.filename +
		')'
	);
}

export async function exportFile(
	request: ExportFileRequest,
	ports: ExportFilePorts = defaultPorts
): Promise<ExportFileResult> {
	const filename = safeFileName(request.filename);
	if (filename === '' || filename === '.' || filename === '..') {
		throw new Error('The export file has no usable name, so nothing was saved.');
	}
	const file: ExportFileRequest = { ...request, filename };
	if (!ports.isNativePlatform()) {
		ports.downloadFile(file);
		return { outcome: 'downloaded', filename, byteSize: request.bytes.length };
	}

	const native = ports.native();
	const data = bytesToBase64(request.bytes);
	const shareArgs = (uri: string) => ({
		files: [uri],
		title: request.shareTitle ?? filename,
		dialogTitle: 'Share Kirifina export'
	});

	// Durable locations first (public Documents, then app external
	// files); Cache only when both fail.
	const attempts: ExportDirectoryLabel[] = ['Documents', 'External', 'Cache'];
	const failures: string[] = [];
	let saved: { directory: ExportDirectoryLabel; uri: string } | null = null;
	for (const directory of attempts) {
		try {
			const written = await native.writeFile({ path: filename, data, directory });
			saved = { directory, uri: written.uri };
			break;
		} catch (cause) {
			failures.push(directory + ': ' + errorText(cause));
		}
	}
	if (saved === null) {
		throw new Error(
			'The export file could not be saved on this device (' +
				failures.join('; ') +
				'). Nothing was downloaded.'
		);
	}

	const shareUri = fileUriForShare(saved.uri);
	if (shareUri !== null) {
		// One share sheet only: a cancel here must not pop a second sheet.
		let shared = true;
		try {
			await native.share(shareArgs(shareUri));
		} catch {
			shared = false;
		}
		return {
			outcome: 'saved',
			filename,
			byteSize: request.bytes.length,
			directory: saved.directory,
			uri: saved.uri,
			shared,
			sharedFrom: shared ? saved.directory : null
		};
	}

	if (saved.directory === 'Cache') {
		return {
			outcome: 'saved',
			filename,
			byteSize: request.bytes.length,
			directory: 'Cache',
			uri: saved.uri,
			shared: false,
			sharedFrom: null
		};
	}
	// The saved URI cannot be shared (for example a content:// URI);
	// share a cache copy instead, keeping the durable file as the save.
	try {
		const cached = await native.writeFile({ path: filename, data, directory: 'Cache' });
		const cacheShareUri = fileUriForShare(cached.uri);
		if (cacheShareUri !== null) {
			let shared = true;
			try {
				await native.share(shareArgs(cacheShareUri));
			} catch {
				shared = false;
			}
			return {
				outcome: 'saved',
				filename,
				byteSize: request.bytes.length,
				directory: saved.directory,
				uri: saved.uri,
				shared,
				sharedFrom: shared ? 'Cache' : null
			};
		}
	} catch {
		// The durable save above still stands; only sharing failed.
	}
	return {
		outcome: 'saved',
		filename,
		byteSize: request.bytes.length,
		directory: saved.directory,
		uri: saved.uri,
		shared: false,
		sharedFrom: null
	};
}

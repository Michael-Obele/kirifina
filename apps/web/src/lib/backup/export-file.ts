import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

// Saves an export where the user can get it: a Blob download on web, and a
// real file plus the share sheet on native. A saved result is only returned
// after the native write resolves; a rejected write throws instead.

export type ExportDirectoryLabel = 'Documents' | 'Cache';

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

const defaultPorts: ExportFilePorts = {
	isNativePlatform: () => Capacitor.isNativePlatform(),
	downloadFile: downloadBlobFile,
	native: () => ({
		writeFile: ({ path, data, directory }) =>
			Filesystem.writeFile({
				path,
				data,
				directory: directory === 'Documents' ? Directory.Documents : Directory.Cache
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

export function describeExportOutcome(result: ExportFileResult): string {
	if (result.outcome === 'downloaded') return 'Downloaded ' + result.filename;
	if (!result.shared) {
		return (
			'Saved to ' + result.directory + ' (' + result.filename +
			'), but the share sheet could not be completed'
		);
	}
	if (result.sharedFrom !== null && result.sharedFrom !== result.directory) {
		return (
			'Saved to ' + result.directory + ' and the share sheet opened with a copy from ' +
			result.sharedFrom + ' (' + result.filename + ')'
		);
	}
	return (
		'Saved to ' + result.directory + ' and the share sheet opened (' + result.filename + ')'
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

	let documentsUri: string | null = null;
	let documentsError: unknown = null;
	try {
		const written = await native.writeFile({ path: filename, data, directory: 'Documents' });
		documentsUri = written.uri;
	} catch (cause) {
		documentsError = cause;
	}

	if (documentsUri !== null) {
		const shareUri = fileUriForShare(documentsUri);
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
				directory: 'Documents',
				uri: documentsUri,
				shared,
				sharedFrom: shared ? 'Documents' : null
			};
		}
		// The Documents URI cannot be shared (for example a content:// URI);
		// share a cache copy instead, keeping the Documents file as the save.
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
					directory: 'Documents',
					uri: documentsUri,
					shared,
					sharedFrom: shared ? 'Cache' : null
				};
			}
		} catch {
			// The Documents save below still stands; only sharing failed.
		}
		return {
			outcome: 'saved',
			filename,
			byteSize: request.bytes.length,
			directory: 'Documents',
			uri: documentsUri,
			shared: false,
			sharedFrom: null
		};
	}

	let cacheUri: string;
	try {
		const cached = await native.writeFile({ path: filename, data, directory: 'Cache' });
		cacheUri = cached.uri;
	} catch (cacheError) {
		throw new Error(
			'The export file could not be saved on this device. Documents: ' +
				errorText(documentsError) +
			' Cache: ' +
				errorText(cacheError) +
			'. Nothing was downloaded.'
		);
	}
	const cacheShareUri = fileUriForShare(cacheUri);
	if (cacheShareUri === null) {
		return {
			outcome: 'saved',
			filename,
			byteSize: request.bytes.length,
			directory: 'Cache',
			uri: cacheUri,
			shared: false,
			sharedFrom: null
		};
	}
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
		directory: 'Cache',
		uri: cacheUri,
		shared,
		sharedFrom: shared ? 'Cache' : null
	};
}

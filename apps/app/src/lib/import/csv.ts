/**
 * Minimal CSV reader for import files (M5-T1). Handles the shapes the
 * documented exports use: quoted cells with embedded commas, doubled
 * quotes, CRLF or LF endings, a leading byte-order mark, and a
 * semicolon delimiter (some locales and one Strong layout). It is not
 * a general spreadsheet reader: rows are returned under their
 * normalised header names so adapters can ask for the columns their
 * source documents.
 */

export interface CsvRow {
	/** 1-based line number in the source file; the header row is 1. */
	row: number;
	/** Normalised header name -> cell text (trimmed). */
	fields: Record<string, string>;
}

export interface CsvTable {
	delimiter: string;
	/** Raw header cells as written (trimmed). */
	headers: string[];
	/** Normalised header names, unique, in file order. */
	normalizedHeaders: string[];
	rows: CsvRow[];
}

export function normalizeHeader(header: string): string {
	return header.trim().toLowerCase().replace(/\s+/g, ' ');
}

function detectDelimiter(text: string): string {
	let inQuotes = false;
	let commas = 0;
	let semicolons = 0;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') inQuotes = false;
			continue;
		}
		if (ch === '"') inQuotes = true;
		else if (ch === ',') commas += 1;
		else if (ch === ';') semicolons += 1;
		else if (ch === '\n' || ch === '\r') break;
	}
	return semicolons > commas ? ';' : ',';
}

function parseLines(text: string, delimiter: string): string[][] {
	const lines: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let inQuotes = false;
	let i = 0;
	const endCell = () => {
		row.push(cell);
		cell = '';
	};
	const endRow = () => {
		endCell();
		lines.push(row);
		row = [];
	};
	while (i < text.length) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i += 2;
					continue;
				}
				inQuotes = false;
				i += 1;
				continue;
			}
			cell += ch;
			i += 1;
			continue;
		}
		if (ch === '"') {
			inQuotes = true;
			i += 1;
			continue;
		}
		if (ch === delimiter) {
			endCell();
			i += 1;
			continue;
		}
		if (ch === '\r') {
			if (text[i + 1] === '\n') i += 1;
			endRow();
			i += 1;
			continue;
		}
		if (ch === '\n') {
			endRow();
			i += 1;
			continue;
		}
		cell += ch;
		i += 1;
	}
	if (cell.length > 0 || row.length > 0 || inQuotes) endRow();
	return lines;
}

/** Parse CSV text into header + rows. A leading BOM is dropped. Blank
 * lines (including the usual trailing newline) produce no row. If a
 * header name repeats, the first column wins under that name. */
export function parseCsv(text: string): CsvTable {
	const withoutBom = text.startsWith('\ufeff') ? text.slice(1) : text;
	const delimiter = detectDelimiter(withoutBom);
	const lines = parseLines(withoutBom, delimiter);
	const headerCells = lines.length > 0 ? lines[0] : [];
	const headers = headerCells.map((cell) => cell.trim());
	const normalizedHeaders: string[] = [];
	for (const header of headers) {
		const key = normalizeHeader(header);
		if (key.length > 0 && !normalizedHeaders.includes(key)) normalizedHeaders.push(key);
	}
	const rows: CsvRow[] = [];
	for (let index = 1; index < lines.length; index += 1) {
		const cells = lines[index];
		const fields: Record<string, string> = {};
		for (let column = 0; column < headers.length; column += 1) {
			const key = normalizeHeader(headers[column]);
			if (key.length === 0 || key in fields) continue;
			const value = cells[column];
			fields[key] = value === undefined ? '' : value.trim();
		}
		const isBlank = Object.values(fields).every((value) => value === '');
		if (isBlank) continue;
		rows.push({ row: index + 1, fields });
	}
	return { delimiter, headers, normalizedHeaders, rows };
}

export function hasHeader(table: CsvTable, ...names: string[]): boolean {
	return names.some((name) => table.normalizedHeaders.includes(normalizeHeader(name)));
}

export function hasAllHeaders(table: CsvTable, ...names: string[]): boolean {
	return names.every((name) => table.normalizedHeaders.includes(normalizeHeader(name)));
}

/** Value of the first named column present in the row, or '' when none
 * of the names is a column of this file. An empty cell in the first
 * present column wins (the column exists; the cell is just empty). */
export function field(row: CsvRow, ...names: string[]): string {
	for (const name of names) {
		const key = normalizeHeader(name);
		if (key in row.fields) return row.fields[key];
	}
	return '';
}

export function hasFieldColumn(table: CsvTable, ...names: string[]): boolean {
	return hasHeader(table, ...names);
}
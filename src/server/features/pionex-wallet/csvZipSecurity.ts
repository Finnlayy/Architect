import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PIONEX_IMPORT_LIMITS } from '../../../types/pionexWallet';

export interface ExtractedUploadFile {
  fileName: string;
  contentUtf8: string;
  byteLength: number;
  sha256: string;
}

export interface ParsedCsvTable {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
}

const NESTED_ARCHIVE_EXTS = new Set([
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.7z',
  '.rar',
  '.bz2',
  '.xz',
  '.jar',
]);

const ZIP_LOCAL_FILE_SIG = 0x04034b50;
const ZIP_CENTRAL_DIR_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const MAX_COMPRESSION_RATIO = 100;
const RATIO_CHECK_MIN_UNCOMPRESSED = 64 * 1024;

export function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sanitizeArchiveEntryPath(rawPath: string): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error('Ungültiger Dateiname im Archiv (Null-Byte oder leer).');
  }
  if (rawPath.includes('\\')) {
    throw new Error(`Unsicherer Archivpfad (Backslash nicht erlaubt): ${rawPath}`);
  }
  if (rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new Error(`Absoluter Archivpfad blockiert: ${rawPath}`);
  }
  const segments = rawPath.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error('Leerer Archivpfad.');
  }
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`Path-Traversal im Archiv blockiert: ${rawPath}`);
    }
  }
  const baseName = segments[segments.length - 1];
  const lower = baseName.toLowerCase();
  for (const ext of NESTED_ARCHIVE_EXTS) {
    if (lower.endsWith(ext)) {
      throw new Error(`Verschachteltes Archiv nicht erlaubt: ${baseName}`);
    }
  }
  return segments.join('/');
}

export function isZipBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07) &&
    (buf[3] === 0x04 || buf[3] === 0x06 || buf[3] === 0x08)
  );
}

/**
 * Unpacks a single CSV or ZIP upload safely with strict resource and path checks.
 */
export function extractUploadedFiles(
  fileName: string,
  rawBuffer: Buffer
): ExtractedUploadFile[] {
  if (!rawBuffer || rawBuffer.length === 0) {
    throw new Error('Hochgeladene Datei ist leer.');
  }
  if (rawBuffer.length > PIONEX_IMPORT_LIMITS.maxUploadBytes) {
    throw new Error(
      `Upload überschreitet das Limit von ${Math.round(PIONEX_IMPORT_LIMITS.maxUploadBytes / (1024 * 1024))} MiB.`
    );
  }

  const lowerName = fileName.trim().toLowerCase();
  if (lowerName.endsWith('.zip') || isZipBuffer(rawBuffer)) {
    return extractZipSecurely(rawBuffer);
  }

  const safeName = sanitizeArchiveEntryPath(fileName.trim());
  if (!safeName.toLowerCase().endsWith('.csv')) {
    throw new Error(`Nur .csv oder .zip Dateien erlaubt (erhalten: ${safeName}).`);
  }

  return [
    {
      fileName: safeName,
      contentUtf8: stripUtf8Bom(rawBuffer.toString('utf8')),
      byteLength: rawBuffer.length,
      sha256: sha256Hex(rawBuffer),
    },
  ];
}

function extractZipSecurely(buf: Buffer): ExtractedUploadFile[] {
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error('Ungültiges ZIP-Archiv (EOCD-Header nicht gefunden).');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > buf.length) {
    throw new Error('Beschädigtes ZIP-Archiv (Central Directory außerhalb der Dateigrenzen).');
  }

  const files: ExtractedUploadFile[] = [];
  let totalUncompressedBytes = 0;
  let cursor = centralDirOffset;
  const cdEnd = centralDirOffset + centralDirSize;

  for (let i = 0; i < totalEntries && cursor < cdEnd; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== ZIP_CENTRAL_DIR_SIG) {
      throw new Error('Beschädigter Central-Directory-Eintrag im ZIP-Archiv.');
    }

    const versionMadeBy = buf.readUInt16LE(cursor + 4);
    const generalPurposeFlag = buf.readUInt16LE(cursor + 8);
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttrs = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const rawName = buf.subarray(nameStart, nameStart + fileNameLen).toString('utf8');
    cursor = nameStart + fileNameLen + extraLen + commentLen;

    // Detect Unix symlinks via external file attributes (upper 16 bits = POSIX st_mode)
    const creatorOs = (versionMadeBy >>> 8) & 0xff;
    const posixMode = (externalAttrs >>> 16) & 0o170000;
    if ((creatorOs === 3 || posixMode !== 0) && posixMode === 0o120000) {
      throw new Error(`Symlink im ZIP-Archiv blockiert: ${rawName}`);
    }

    // Skip directory entries and macOS metadata
    if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) {
      continue;
    }

    if ((generalPurposeFlag & 0x01) !== 0) {
      throw new Error(`Passwortgeschützter ZIP-Eintrag nicht unterstützt: ${rawName}`);
    }

    const safeName = sanitizeArchiveEntryPath(rawName);
    if (!safeName.toLowerCase().endsWith('.csv')) {
      throw new Error(`Nicht erlaubter Dateityp im ZIP-Archiv: ${safeName}`);
    }

    if (files.length + 1 > PIONEX_IMPORT_LIMITS.maxFilesPerUpload) {
      throw new Error(
        `ZIP-Archiv enthält mehr als ${PIONEX_IMPORT_LIMITS.maxFilesPerUpload} Dateien.`
      );
    }

    if (
      uncompressedSize >= RATIO_CHECK_MIN_UNCOMPRESSED &&
      compressedSize > 0 &&
      uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO
    ) {
      throw new Error(`Verdächtiges Kompressionsverhältnis (ZIP-Bomb-Schutz): ${safeName}`);
    }

    if (totalUncompressedBytes + uncompressedSize > PIONEX_IMPORT_LIMITS.maxUnpackedBytes) {
      throw new Error(
        `Entpackte Gesamtgröße überschreitet ${Math.round(PIONEX_IMPORT_LIMITS.maxUnpackedBytes / (1024 * 1024))} MiB.`
      );
    }

    if (
      localHeaderOffset + 30 > buf.length ||
      buf.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_SIG
    ) {
      throw new Error(`Ungültiger Local-File-Header im ZIP-Archiv: ${safeName}`);
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`ZIP-Eintrag abgeschnitten: ${safeName}`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let unpacked: Buffer;
    if (compressionMethod === 0) {
      unpacked = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      const remainingBudget = PIONEX_IMPORT_LIMITS.maxUnpackedBytes - totalUncompressedBytes;
      unpacked = zlib.inflateRawSync(compressedSlice, {
        maxOutputLength: Math.max(1, remainingBudget),
      });
    } else {
      throw new Error(`Nicht unterstützte ZIP-Kompression (${compressionMethod}) in ${safeName}.`);
    }

    if (
      unpacked.length >= RATIO_CHECK_MIN_UNCOMPRESSED &&
      compressedSlice.length > 0 &&
      unpacked.length / compressedSlice.length > MAX_COMPRESSION_RATIO
    ) {
      throw new Error(`Verdächtige Entpackungsgröße (ZIP-Bomb-Schutz): ${safeName}`);
    }

    totalUncompressedBytes += unpacked.length;
    if (totalUncompressedBytes > PIONEX_IMPORT_LIMITS.maxUnpackedBytes) {
      throw new Error(
        `Entpackte Gesamtgröße überschreitet ${Math.round(PIONEX_IMPORT_LIMITS.maxUnpackedBytes / (1024 * 1024))} MiB.`
      );
    }

    files.push({
      fileName: safeName,
      contentUtf8: stripUtf8Bom(unpacked.toString('utf8')),
      byteLength: unpacked.length,
      sha256: sha256Hex(unpacked),
    });
  }

  return files;
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      return i;
    }
  }
  return -1;
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Neutralizes spreadsheet formula injection on text fields (never call on pure numbers).
 */
export function neutralizeCsvFormulaText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

/**
 * RFC-4180 compliant CSV parser with row budget enforcement.
 */
export function parseCsvTableStrict(
  csvText: string,
  maxRowsRemaining: number
): ParsedCsvTable {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
      field = '';
      if (records.length - 1 > maxRowsRemaining) {
        throw new Error(
          `CSV überschreitet das Zeilenlimit von ${PIONEX_IMPORT_LIMITS.maxTotalRows} Zeilen.`
        );
      }
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
      field = '';
      if (records.length - 1 > maxRowsRemaining) {
        throw new Error(
          `CSV überschreitet das Zeilenlimit von ${PIONEX_IMPORT_LIMITS.maxTotalRows} Zeilen.`
        );
      }
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      records.push(row);
    }
  }

  if (records.length === 0) {
    return { headers: [], rows: [], rowCount: 0 };
  }

  const headers = records[0].map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.every((cell) => cell.trim() === '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (rec[c] ?? '').trim();
    }
    rows.push(obj);
  }

  return { headers, rows, rowCount: rows.length };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PineLibraryFile, PineLibraryScanResponse } from '../../../types/terminal.ts';

export const MAX_PINE_FILE_BYTES = 256 * 1024; // 256 KB per .pine script
export const MAX_PINE_UPLOAD_BATCH = 50;
const MAX_SCAN_DEPTH = 3;

export function getPineStrategiesDir(): string {
  const configured = process.env.PINE_STRATEGIES_DIR?.trim();
  const baseDir = configured
    ? path.resolve(process.cwd(), configured)
    : path.resolve(process.cwd(), 'strategies', 'pine');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return baseDir;
}

export function sanitizePineUploadName(rawName: string): string {
  const base = path.basename(String(rawName || '').trim());
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .replace(/_+/g, '_');
  if (!cleaned || cleaned === '.pine') {
    throw new Error('Ungültiger Dateiname für das Pine-Skript.');
  }
  const withExt = cleaned.toLowerCase().endsWith('.pine')
    ? cleaned
    : `${cleaned.replace(/\.txt$/i, '')}.pine`;
  if (withExt.length > 120) {
    throw new Error(`Dateiname zu lang: ${withExt}`);
  }
  return withExt;
}

export function resolveSafePinePath(relativePath: string, baseDirOverride?: string): {
  baseDir: string;
  resolvedPath: string;
  normalizedRelative: string;
} {
  const baseDir = fs.realpathSync(baseDirOverride || getPineStrategiesDir());
  const raw = String(relativePath || '').trim();
  if (!raw || raw.includes('\0')) {
    throw new Error('Ungültiger Pine-Dateipfad.');
  }

  const normalizedRel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedRel.toLowerCase().endsWith('.pine')) {
    throw new Error('Es sind ausschließlich .pine-Dateien erlaubt.');
  }
  if (normalizedRel.split('/').some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
    throw new Error('Pfad enthält unzulässige Verzeichnisse.');
  }

  const resolvedPath = path.resolve(baseDir, normalizedRel);
  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    throw new Error('Dateipfad liegt außerhalb des erlaubten Pine-Ordners.');
  }

  // Verify realpath confinement against symlinks
  if (fs.existsSync(resolvedPath)) {
    const realTarget = fs.realpathSync(resolvedPath);
    if (!realTarget.startsWith(baseDir + path.sep)) {
      throw new Error('Symlink außerhalb des erlaubten Pine-Ordners abgelehnt.');
    }
  } else {
    const parentDir = path.dirname(resolvedPath);
    if (fs.existsSync(parentDir)) {
      const realParent = fs.realpathSync(parentDir);
      if (realParent !== baseDir && !realParent.startsWith(baseDir + path.sep)) {
        throw new Error('Zielverzeichnis liegt außerhalb des erlaubten Pine-Ordners.');
      }
    }
  }

  return {
    baseDir,
    resolvedPath,
    normalizedRelative: path.relative(baseDir, resolvedPath).split(path.sep).join('/'),
  };
}

export function inspectPineSource(
  source: string,
  fallbackTitle: string
): Pick<PineLibraryFile, 'title' | 'kind' | 'pineVersion' | 'hash' | 'inputCount'> {
  const normalized = String(source || '');
  const versionMatch = normalized.match(/^\s*\/\/\s*@version\s*=\s*(\d+)/m);
  const pineVersion = versionMatch ? Number(versionMatch[1]) : null;

  // Strip line comments except //@version to inspect declarations reliably
  const uncommented = normalized.replace(/\/\/[^\n]*/g, '');
  const declMatch = uncommented.match(
    /\b(strategy|indicator)\s*\(\s*(?:title\s*=\s*)?(?:"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)')?/
  );
  const kind: PineLibraryFile['kind'] =
    declMatch?.[1] === 'strategy'
      ? 'strategy'
      : declMatch?.[1] === 'indicator'
        ? 'indicator'
        : 'unknown';
  const rawTitle = (declMatch?.[2] || declMatch?.[3] || '').trim();
  const title = rawTitle || fallbackTitle.replace(/\.pine$/i, '');

  const inputMatches = uncommented.match(/\binput(?:\.[a-z_]+)?\s*\(/g);
  const inputCount = inputMatches ? inputMatches.length : 0;
  const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);

  return { title, kind, pineVersion, hash, inputCount };
}

export function validatePineUploadContent(fileName: string, content: string): void {
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(`"${fileName}" ist leer.`);
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_PINE_FILE_BYTES) {
    throw new Error(`"${fileName}" überschreitet das Limit von ${MAX_PINE_FILE_BYTES / 1024} KB.`);
  }
  if (content.includes('\0')) {
    throw new Error(`"${fileName}" enthält ungültige Binärdaten.`);
  }
  const meta = inspectPineSource(content, fileName);
  if (meta.kind === 'unknown') {
    throw new Error(`"${fileName}" enthält keine gültige strategy()- oder indicator()-Deklaration.`);
  }
}

function collectPineFiles(baseDir: string, currentDir: string, depth: number, out: PineLibraryFile[]): void {
  if (depth > MAX_SCAN_DEPTH) return;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(currentDir, entry.name);

    let realPath: string;
    try {
      realPath = fs.realpathSync(fullPath);
    } catch {
      continue;
    }
    if (!realPath.startsWith(baseDir + path.sep)) continue;

    if (entry.isDirectory()) {
      collectPineFiles(baseDir, realPath, depth + 1, out);
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.pine')) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(realPath);
    } catch {
      continue;
    }
    if (stat.size > MAX_PINE_FILE_BYTES) continue;

    let source: string;
    try {
      source = fs.readFileSync(realPath, 'utf8');
    } catch {
      continue;
    }
    if (source.includes('\0')) continue;

    const relativePath = path.relative(baseDir, realPath).split(path.sep).join('/');
    const meta = inspectPineSource(source, entry.name);
    out.push({
      fileName: entry.name,
      relativePath,
      title: meta.title,
      kind: meta.kind,
      pineVersion: meta.pineVersion,
      sizeBytes: stat.size,
      updatedAt: Math.round(stat.mtimeMs),
      hash: meta.hash,
      inputCount: meta.inputCount,
    });
  }
}

export function scanPineLibrary(baseDirOverride?: string): PineLibraryScanResponse {
  const baseDir = fs.realpathSync(baseDirOverride || getPineStrategiesDir());
  const files: PineLibraryFile[] = [];
  collectPineFiles(baseDir, baseDir, 0, files);
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return {
    directory: path.relative(process.cwd(), baseDir) || baseDir,
    scannedAt: Date.now(),
    files,
  };
}

export function readPineLibraryFile(
  relativePath: string,
  baseDirOverride?: string
): { file: PineLibraryFile; source: string } {
  const { resolvedPath, normalizedRelative } = resolveSafePinePath(relativePath, baseDirOverride);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Pine-Datei "${normalizedRelative}" nicht gefunden.`);
  }
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    throw new Error(`"${normalizedRelative}" ist keine reguläre Datei.`);
  }
  if (stat.size > MAX_PINE_FILE_BYTES) {
    throw new Error(`"${normalizedRelative}" überschreitet das Größenlimit von 256 KB.`);
  }
  const source = fs.readFileSync(resolvedPath, 'utf8');
  if (source.includes('\0')) {
    throw new Error(`"${normalizedRelative}" ist keine gültige UTF-8-Textdatei.`);
  }
  const fileName = path.basename(resolvedPath);
  const meta = inspectPineSource(source, fileName);
  return {
    file: {
      fileName,
      relativePath: normalizedRelative,
      title: meta.title,
      kind: meta.kind,
      pineVersion: meta.pineVersion,
      sizeBytes: stat.size,
      updatedAt: Math.round(stat.mtimeMs),
      hash: meta.hash,
      inputCount: meta.inputCount,
    },
    source,
  };
}

export function savePineLibraryFiles(
  uploads: Array<{ fileName: string; content: string }>,
  baseDirOverride?: string
): PineLibraryFile[] {
  if (!Array.isArray(uploads) || uploads.length === 0) {
    throw new Error('Keine .pine-Dateien zum Hochladen übergeben.');
  }
  if (uploads.length > MAX_PINE_UPLOAD_BATCH) {
    throw new Error(`Maximal ${MAX_PINE_UPLOAD_BATCH} .pine-Dateien pro Upload erlaubt.`);
  }

  const baseDir = fs.realpathSync(baseDirOverride || getPineStrategiesDir());
  const saved: PineLibraryFile[] = [];

  for (const item of uploads) {
    const safeName = sanitizePineUploadName(item?.fileName);
    validatePineUploadContent(safeName, item?.content);
    const { resolvedPath, normalizedRelative } = resolveSafePinePath(safeName, baseDir);
    fs.writeFileSync(resolvedPath, item.content, 'utf8');
    const stat = fs.statSync(resolvedPath);
    const meta = inspectPineSource(item.content, safeName);
    saved.push({
      fileName: safeName,
      relativePath: normalizedRelative,
      title: meta.title,
      kind: meta.kind,
      pineVersion: meta.pineVersion,
      sizeBytes: stat.size,
      updatedAt: Math.round(stat.mtimeMs),
      hash: meta.hash,
      inputCount: meta.inputCount,
    });
  }

  return saved;
}

export function deletePineLibraryFile(relativePath: string, baseDirOverride?: string): boolean {
  const { resolvedPath } = resolveSafePinePath(relativePath, baseDirOverride);
  if (!fs.existsSync(resolvedPath)) return false;
  fs.unlinkSync(resolvedPath);
  return true;
}

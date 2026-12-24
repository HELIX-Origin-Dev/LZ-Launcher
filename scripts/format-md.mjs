/**
 * Markdown hard-wrap fixer (org rule: prose is single lines, never
 * hard-wrapped). Joins wrapped paragraph lines and list-item
 * continuations into single lines while leaving untouched:
 *   - YAML front matter (leading --- block)
 *   - fenced code blocks (``` / ~~~)
 *   - headings, tables, blockquotes, HTML blocks, hrules
 *   - indented code blocks
 * Canonical implementation lives in helix-test-lab; this is the
 * locally callable per-repo copy (npm run format:md).
 *
 * Usage: node scripts/format-md.mjs [file|dir ...]
 * Defaults to every *.md in the repo (skips node_modules, .git,
 * dist, target, and generator staging dirs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'target', 'out']);

function isProse(line) {
  const t = line.trim();
  if (!t) return false;
  if (/^(#|>|```|~~~|\||<|<!--|---|\*\*\*|___|\d+[.)]\s)/.test(t)) return false;
  if (/^\s{4,}\S/.test(line) && !/^\s+[-*+]/.test(line)) return false;
  return true;
}

function isListStart(line) {
  return /^\s*[-*+]\s+/.test(line);
}

function unwrap(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const out = [];
  let inFence = false;
  let inFrontMatter = lines[0]?.trim() === '---';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (inFrontMatter) {
      out.push(line);
      i++;
      if (i > 1 && line.trim() === '---') inFrontMatter = false;
      continue;
    }
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      out.push(line);
      i++;
      continue;
    }
    if (inFence) {
      out.push(line);
      i++;
      continue;
    }
    if (isListStart(line)) {
      let joined = line.trimEnd();
      i++;
      while (i < lines.length && !isListStart(lines[i]) && /^\s+\S/.test(lines[i]) && isProse(lines[i])) {
        joined += ' ' + lines[i].trim();
        i++;
      }
      out.push(joined);
      continue;
    }
    if (isProse(line)) {
      let joined = line.trimEnd();
      i++;
      while (i < lines.length && isProse(lines[i]) && !isListStart(lines[i])) {
        joined += ' ' + lines[i].trim();
        i++;
      }
      out.push(joined);
      continue;
    }
    out.push(line);
    i++;
  }
  return out.join(eol);
}

function collect(target, out) {
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (target.toLowerCase().endsWith('.md')) out.push(target);
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collect(full, out);
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      out.push(full);
    }
  }
}

const targets = process.argv.slice(2).map((arg) => path.resolve(repoRoot, arg));
const files = [];
for (const target of targets.length ? targets : [repoRoot]) collect(target, files);

let changed = 0;
for (const file of files) {
  const before = fs.readFileSync(file, 'utf8');
  const after = unwrap(before);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed++;
    console.log(`unwrapped ${path.relative(repoRoot, file)}`);
  }
}
console.log(`format-md: ${changed}/${files.length} files updated`);

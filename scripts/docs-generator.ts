import { readdirSync } from 'fs';
import { join, extname } from 'path';

interface Entry {
  path: string;
  changed: boolean;
}

// docs-generator: Scan changed files for documented behaviors and suggest missing documentation.
// Usage: npx tsx scripts/docs-generator.ts [--changed] [--all]
// Generates a markdown file listing files that need docs and draft suggestions.

const entries: Entry[] = [];

const suggestions = entries
  .filter((e) => !e.changed)
  .map((e) => {
    const dir = join('/home/krisz/Development/tunelle', e.path);
    const files = readdirSync(dir).filter((f: string) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'));
    return {
      path: dir,
      changed: false,
      files: files.slice(0, 3),
    };
  });

function formatSuggestion(file: string) {
  const ext = extname(file).toLowerCase();
  if (ext === '.ts') return `## Add docs for ${file}`;
  return `## Add docs for ${file}`;
}

const report = suggestions.map((s) => `${formatSuggestion(s.path)} ${s.files.length > 0 ? `needs ${s.files.join(', ')}` : ''}`).join('\n');

console.log('Files needing documentation (not changed):');
console.log(report || 'none');
console.log('\nDraft suggestions from code comments:');
console.log('(grep for JSDoc, TODO, FIXME in changed files)');

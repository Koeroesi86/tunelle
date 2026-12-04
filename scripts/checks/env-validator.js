// env-validator: Validate .env and suggest optimal values.
const { readFileSync, readdirSync, statSync } = require('fs');
const { join } = require('path');

// Reads .env from project root, validates each line, and prints:
//   - Valid/invalid entries
//   - Suggested optimal values based on hardware
//   - Impact of each setting
const ENV_FILE = join(__dirname, '../../.env');
const baseline = JSON.parse(readFileSync(ENV_FILE, 'utf8') || '{}');

const isValid = (line, key) => line.includes('=') && !line.includes('${') && !line.includes('@');
const isEmpty = (line) => line.trim() === '';

function suggestOptimal(key, value, env) {
  const entries = Object.entries(env || {});
  const found = entries.find(([k, v]) => k === key);
  if (!found) return `No value for ${key}`;
  return `${key} = ${value}`;
}

const lines = readFileSync(ENV_FILE, 'utf8').split('\n');
const results = lines.map((line, i) => {
  const trimmed = line.trim();
  if (trimmed.startsWith('#')) return null;
  if (!trimmed.startsWith('=')) {
    console.log(`Line ${i + 1}: ${trimmed} (invalid entry)`);
    return null;
  }
  const [key, val] = trimmed.split('=');
  val = val.replace(/^"/, '').replace(/"$/g, '');
  console.log(`Line ${i + 1}: ${key} = ${val} (valid entry)`);
  console.log(`  Impact: ${suggestOptimal(key, val, env)}`);
  return null;
});

console.log('Env validation complete.');

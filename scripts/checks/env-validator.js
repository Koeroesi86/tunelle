const { readFileSync, readdirSync, statSync } = require('fs');
const { join } = require('path');

// env-validator: Validate .env configuration and suggest optimal settings.
// Usage: node scripts/checks/env-validator.js [--update]
// Reads .env from project root, validates each line, and prints:
//   - Valid/invalid entries
//   - Suggested optimal values based on hardware
//   - Impact of each setting
const ENV_FILE = join(__dirname, '../../.env');
const baseline = JSON.parse(readFileSync(ENV_FILE, 'utf8') || '{}');

const isValid = (line, key) => line.includes('=') && !line.includes('${') && !line.includes('@');
const isEmpty = (line) => line.trim() === '';

function validateEnv() {
  const lines = readFileSync(ENV_FILE, 'utf8').split('\n');
  const valid = lines.filter(l => isValid(l, ''));
  const invalid = lines.filter(l => !isValid(l, ''));
  return { valid, invalid };
}

function suggestOptimal(settings) {
  const suggestions = {};
  for (const [key, val] of Object.entries(settings)) {
    if (val === '' || val === '0' || val === 'false' || val === '') suggestions[key] = 'Set to non-empty';
    else suggestions[key] = val;
  }
  return suggestions;
}

function impactDescription(setting) {
  const impact = {
    'GPU_POWER_LIMIT': 'Limits GPU power draw; set based on workload',
    'GPU_CLOCK_LIMIT': 'Sets GPU clock limit for streaming',
    'LM_STUDIO_URL': 'Point to valid LM Studio endpoint',
    'LM_STUDIO_MODEL': 'Specify the LM Studio model to use',
    'GPU_POWER_LIMIT_MULTI': 'Multi-GPU power allocation',
    'GPU_CLOCK_LIMIT_MULTI': 'Multi-GPU clock limit',
    'LM_STUDIO_URL_PREFIX': 'Resolve URL to absolute path',
    'LM_STUDIO_MODEL_PREFIX': 'Resolve model path to absolute path',
    'GPU_POWER_LIMIT_DEVICE': 'Set per-device limit',
    'GPU_CLOCK_LIMIT_DEVICE': 'Set per-device clock limit',
    'LM_STUDIO_URL_DEVICE': 'Set per-device URL',
    'LM_STUDIO_MODEL_DEVICE': 'Set per-device model',
  };
  return impact[setting] || 'No impact documented';
}

const validate = () => {
  const { valid, invalid } = validateEnv();
  console.log(`Valid env entries: ${valid.length}`);
  console.log(`Invalid env entries: ${invalid.length}`);
  if (invalid.length > 0) {
    invalid.forEach(l => console.log(`  INVALID: ${l.trim()}`));
  }
  console.log('\n--- Suggested optimal values ---');
  const opts = suggestOptimal(baseline);
  for (const [k, v] of Object.entries(opts)) {
    console.log(`  ${k}: ${v}`);
  }
  console.log('\n--- Impact ---');
  Object.keys(baseline).forEach(k => console.log(`  ${k}: ${impactDescription(k)}`));
};

if (require.main === module) {
  validate();
}

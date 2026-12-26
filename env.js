const fs = require('fs');
const path = require('path');

/**
 * Minimal .env loader (no external dependency).
 * - Loads KEY=VALUE pairs from a .env file into process.env.
 * - Does not override variables that are already set.
 * - Supports quoted values and ignores comments/blank lines.
 */
function loadEnv(filePath = path.join(__dirname, '.env')) {
  if (!fs.existsSync(filePath)) return;

  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) continue;

    let value = line.slice(eqIndex + 1).trim();

    // Strip matching surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    // Support escaped newlines in quoted-ish values
    value = value.replace(/\\n/g, '\n');

    process.env[key] = value;
  }
}

module.exports = { loadEnv };

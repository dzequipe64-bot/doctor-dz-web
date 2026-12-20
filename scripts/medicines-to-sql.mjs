#!/usr/bin/env node
// Converts a medicines CSV into an idempotent SQL file for public.medicines.
//
// Usage: node scripts/medicines-to-sql.mjs <medicines.csv> [output.sql]
// Header row (any order, extra columns ignored): name, inn, form, strength, laboratory
// Only `name` is required. Existing rows (same name + strength + form) are left untouched.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input, output = 'medicines-import.sql'] = process.argv;
if (!input) {
  console.error('Usage: node scripts/medicines-to-sql.mjs <medicines.csv> [output.sql]');
  process.exit(1);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',' || char === ';') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

const limits = { name: 160, inn: 160, form: 80, strength: 80, laboratory: 120 };
const [header, ...data] = parseCsv(readFileSync(input, 'utf8'));
const index = Object.fromEntries(Object.keys(limits).map((key) => [key, header.findIndex((title) => title.trim().toLowerCase() === key)]));
if (index.name < 0) {
  console.error('The CSV needs a "name" column in its header row.');
  process.exit(1);
}

const sqlText = (value) => (value ? `'${value.replace(/'/g, "''")}'` : 'null');
const seen = new Set();
const tuples = [];
let skipped = 0;
for (const cells of data) {
  const read = (key) => (index[key] >= 0 ? (cells[index[key]] ?? '').trim().replace(/\s+/g, ' ') : '');
  const record = Object.fromEntries(Object.keys(limits).map((key) => [key, read(key)]));
  const identity = `${record.name}|${record.strength}|${record.form}`.toLowerCase();
  if (record.name.length < 2 || seen.has(identity) || Object.entries(limits).some(([key, max]) => record[key].length > max)) {
    skipped += 1;
    continue;
  }
  seen.add(identity);
  tuples.push(`(${sqlText(record.name)}, ${sqlText(record.inn)}, ${sqlText(record.form)}, ${sqlText(record.strength)}, ${sqlText(record.laboratory)})`);
}

const chunks = [];
for (let start = 0; start < tuples.length; start += 500) {
  chunks.push(
    'insert into public.medicines (name, inn, form, strength, laboratory) values\n'
    + tuples.slice(start, start + 500).join(',\n')
    + '\non conflict do nothing;',
  );
}
writeFileSync(output, `${chunks.join('\n\n')}\n`, 'utf8');
console.log(`${tuples.length} medicines written to ${output}; ${skipped} rows skipped (empty, duplicate or too long).`);

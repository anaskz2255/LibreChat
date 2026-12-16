const fs = require('fs');
const path = require('path');

const required = [
  'uae-cv-specialist',
  'ats-resume-auditor',
  'uae-job-matcher',
  'professional-document-designer',
];

function parseFrontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) {
    throw new Error(`${file}: missing YAML frontmatter`);
  }
  const values = {};
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (!entry) continue;
    const key = entry[1];
    let value = entry[2].replace(/^['"]|['"]$/g, '');
    if (value === 'true') value = true;
    if (value === 'false') value = false;
    values[key] = value;
  }
  return values;
}

const root = path.resolve(__dirname, '..', 'skill');
for (const name of required) {
  const file = path.join(root, name, 'SKILL.md');
  if (!fs.existsSync(file)) {
    throw new Error(`${file}: missing deployment skill`);
  }
  const meta = parseFrontmatter(file);
  if (meta.name !== name) {
    throw new Error(`${file}: frontmatter name must be ${name}`);
  }
  if (typeof meta.description !== 'string' || meta.description.length < 20) {
    throw new Error(`${file}: invalid description`);
  }
  if (meta['always-apply'] !== false) {
    throw new Error(`${file}: always-apply must be false`);
  }
  console.log(`${name}: valid`);
}

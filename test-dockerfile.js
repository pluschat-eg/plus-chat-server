// اختبار قبل النشر: كل require محلي في ملفات السيرفر المنسوخة لازم يكون
// موجودًا فعلًا داخل صورة Docker، وإلا السيرفر يقع أول ما يشتغل على Railway.
// بيفهم COPY العادية والـJSON والـglobs ونسخ المجلدات وWORKDIR و.dockerignore
// الأساسي، وبيتحقق من مكان الملف داخل الصورة مش مجرد وجود اسمه في Dockerfile.
//
// التشغيل العادي: node test-dockerfile.js
// اختبار ملف بديل (للتحقق السلبي): node test-dockerfile.js --dockerfile /tmp/Dockerfile
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : fallback;
}
const contextDir = argValue('--context', __dirname);
const dockerfilePath = argValue('--dockerfile', path.join(contextDir, 'Dockerfile'));

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('PASS', name);
  } else {
    fail++;
    console.log('FAIL', name, extra ? `- ${extra}` : '');
  }
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}
function cleanRel(p) {
  let out = toPosix(p).replace(/^\.\//, '').replace(/\/$/, '');
  if (out === '.') out = '';
  return out;
}
function imageJoin(base, rel) {
  if (rel.startsWith('/')) return path.posix.normalize(rel);
  return path.posix.normalize(path.posix.join(base || '/', rel));
}

// ---------- ملفات سياق البناء و.dockerignore ----------
function listContextFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listContextFiles(abs, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

function globRegex(pattern) {
  let re = '^';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        // **/ يطابق صفر مجلد أو أكثر، و** وحدها تطابق أي شيء.
        if (pattern[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i++;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`${re}$`);
}

function dockerignoreRules() {
  const file = path.join(contextDir, '.dockerignore');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
    .map(line => {
      const negated = line.startsWith('!');
      const pattern = cleanRel(negated ? line.slice(1) : line);
      return { negated, pattern, regex: globRegex(pattern) };
    });
}
const ignoreRules = dockerignoreRules();
function isIgnored(rel) {
  let ignored = false;
  for (const rule of ignoreRules) {
    const p = rule.pattern;
    const matches = rule.regex.test(rel)
      || (!p.includes('/') && rule.regex.test(path.posix.basename(rel)))
      || rel.startsWith(`${p}/`);
    if (matches) ignored = !rule.negated;
  }
  return ignored;
}

const contextFiles = listContextFiles(contextDir).filter(rel => !isIgnored(rel));
const contextSet = new Set(contextFiles);
const contextDirs = new Set(['']);
for (const rel of contextFiles) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) contextDirs.add(parts.slice(0, i).join('/'));
}

// ---------- تحليل Dockerfile ----------
function logicalLines(text) {
  const out = [];
  let current = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\r$/, '');
    if (!current && (!line.trim() || line.trim().startsWith('#'))) continue;
    if (/\\\s*$/.test(line)) {
      current += `${line.replace(/\\\s*$/, '')} `;
    } else {
      current += line;
      out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function shellWords(text) {
  const words = [];
  let word = '';
  let quote = null;
  let escaped = false;
  for (const c of text) {
    if (escaped) {
      word += c;
      escaped = false;
    } else if (c === '\\' && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (word) words.push(word);
      word = '';
    } else {
      word += c;
    }
  }
  if (word) words.push(word);
  return words;
}

function parseCopy(rest) {
  const flags = [];
  let body = rest.trim();
  while (body.startsWith('--')) {
    const m = body.match(/^--([a-z-]+)(?:=("[^"]*"|'[^']*'|\S+))?\s+/i);
    if (!m) break;
    flags.push({ name: m[1].toLowerCase(), value: (m[2] || '').replace(/^['"]|['"]$/g, '') });
    body = body.slice(m[0].length).trim();
  }
  let parts;
  if (body.startsWith('[')) {
    try { parts = JSON.parse(body); } catch { parts = []; }
  } else {
    parts = shellWords(body);
  }
  return { flags, sources: parts.slice(0, -1), dest: parts[parts.length - 1] || '' };
}

function expandSource(source, excludes) {
  const src = cleanRel(source);
  const excluded = rel => excludes.some(pattern => {
    const p = cleanRel(pattern);
    return globRegex(p).test(rel) || rel.startsWith(`${p}/`);
  });
  const keep = rel => !excluded(rel);

  if (contextSet.has(src)) return [{ rel: src, isDir: false }];
  if (contextDirs.has(src)) {
    const prefix = src ? `${src}/` : '';
    return contextFiles
      .filter(rel => rel.startsWith(prefix) && keep(rel))
      .map(rel => ({ rel, isDir: true, dir: src }));
  }

  const regex = globRegex(src);
  const matchedFiles = contextFiles.filter(rel => regex.test(rel) && keep(rel));
  const matchedDirs = [...contextDirs].filter(dir => dir && regex.test(dir));
  const out = matchedFiles.map(rel => ({ rel, isDir: false }));
  for (const dir of matchedDirs) {
    for (const rel of contextFiles.filter(f => f.startsWith(`${dir}/`) && keep(f))) {
      if (!out.some(item => item.rel === rel)) out.push({ rel, isDir: true, dir });
    }
  }
  return out;
}

const imageFiles = new Map(); // image path -> context-relative source
let workdir = '/';
let cmd = null;
const copyProblems = [];

if (!fs.existsSync(dockerfilePath)) {
  check('Dockerfile exists', false, dockerfilePath);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}

for (const line of logicalLines(fs.readFileSync(dockerfilePath, 'utf8'))) {
  const m = line.match(/^([A-Za-z]+)\s+(.*)$/);
  if (!m) continue;
  const instruction = m[1].toUpperCase();
  const rest = m[2].trim();

  if (instruction === 'WORKDIR') {
    workdir = imageJoin(workdir, shellWords(rest)[0] || '/');
    continue;
  }
  if (instruction === 'CMD') {
    if (rest.startsWith('[')) {
      try { cmd = JSON.parse(rest); } catch { cmd = shellWords(rest); }
    } else {
      cmd = shellWords(rest);
    }
    continue;
  }
  if (instruction !== 'COPY' && instruction !== 'ADD') continue;

  const { flags, sources, dest } = parseCopy(rest);
  // النسخ من مرحلة بناء أخرى مش من سياق server؛ ما ينفعش يثبت وجود ملف محلي.
  if (flags.some(flag => flag.name === 'from')) continue;
  const excludes = flags.filter(flag => flag.name === 'exclude').map(flag => flag.value);
  const destIsDirHint = dest.endsWith('/') || dest === '.' || dest === './';
  const destImage = imageJoin(workdir, dest);

  for (const source of sources) {
    if (/^https?:\/\//i.test(source)) continue;
    const expanded = expandSource(source, excludes);
    if (!expanded.length) {
      copyProblems.push(`COPY source not found in build context: ${source}`);
      continue;
    }
    for (const item of expanded) {
      let target;
      if (item.isDir) {
        const inside = item.dir ? item.rel.slice(item.dir.length + 1) : item.rel;
        target = imageJoin(destImage, inside);
      } else if (sources.length > 1 || destIsDirHint || destImage === workdir) {
        target = imageJoin(destImage, path.posix.basename(item.rel));
      } else {
        target = destImage;
      }
      imageFiles.set(target, item.rel);
    }
  }
}

for (const problem of copyProblems) check('Dockerfile COPY source exists', false, problem);

// ---------- استخراج require/import المحلي ----------
function stripComments(code) {
  let out = '';
  let quote = null;
  let escaped = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    const next = code[i + 1] || '';
    if (quote) {
      out += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
    } else if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

function localSpecifiers(code) {
  const clean = stripComments(code);
  const specs = new Set();
  const patterns = [
    /\brequire\s*\(\s*(['"`])(\.{1,2}\/[^'"`]+)\1\s*\)/g,
    /\bimport\s*\(\s*(['"`])(\.{1,2}\/[^'"`]+)\1\s*\)/g,
    /\b(?:import|export)\s+(?:[^'";]*?\s+from\s+)?(['"`])(\.{1,2}\/[^'"`]+)\1/g,
    /\brequire\s*\(\s*(['"`])(\/[^'"`]+)\1\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of clean.matchAll(pattern)) {
      if (!match[2].includes('${')) specs.add(match[2]);
    }
  }
  const dynamic = /\b(?:require|import)\s*\(\s*(?![\s'"`])/.test(clean)
    || /\b(?:require|import)\s*\(\s*`[^`]*\$\{/.test(clean);
  return { specs: [...specs].sort(), dynamic };
}

function resolutionCandidates(baseImagePath) {
  return [
    baseImagePath,
    `${baseImagePath}.js`,
    `${baseImagePath}.json`,
    `${baseImagePath}.node`,
    `${baseImagePath}/index.js`,
    `${baseImagePath}/index.json`,
    `${baseImagePath}/index.node`,
  ];
}

function contextCandidateExists(fromContextRel, spec) {
  const base = cleanRel(path.posix.normalize(path.posix.join(path.posix.dirname(fromContextRel), spec)));
  return [base, `${base}.js`, `${base}.json`, `${base}.node`,
    `${base}/index.js`, `${base}/index.json`, `${base}/index.node`]
    .find(candidate => contextSet.has(candidate));
}

// نقطة تشغيل CMD لازم تكون منسوخة، وكل JS منسوخ (بما فيه سكربت الترحيل)
// تتفحص متطلباته المحلية؛ ملفات الاختبار غير المنسوخة مش جزء من الصورة.
let entryImage = null;
if (Array.isArray(cmd)) {
  const nodeIndex = cmd.findIndex(part => path.posix.basename(String(part)) === 'node');
  const script = nodeIndex >= 0 ? cmd.slice(nodeIndex + 1).find(part => !String(part).startsWith('-')) : null;
  if (script) entryImage = imageJoin(workdir, String(script));
}
check('Dockerfile CMD entrypoint is copied', !!entryImage && imageFiles.has(entryImage),
  entryImage ? `${entryImage} is not in the image` : 'could not determine node entrypoint from CMD');

const copiedJs = [...imageFiles.entries()]
  .filter(([imagePath]) => /\.(?:js|cjs|mjs)$/.test(imagePath))
  .sort(([a], [b]) => a.localeCompare(b));
check('Dockerfile copies at least one server JS file', copiedJs.length > 0);

for (const [imagePath, contextRel] of copiedJs) {
  const code = fs.readFileSync(path.join(contextDir, contextRel), 'utf8');
  const { specs, dynamic } = localSpecifiers(code);
  check(`${contextRel}: no dynamic local require/import`, !dynamic,
    'dynamic specifier cannot be verified before publishing');

  for (const spec of specs) {
    const base = spec.startsWith('/')
      ? path.posix.normalize(spec)
      : path.posix.normalize(path.posix.join(path.posix.dirname(imagePath), spec));
    const found = resolutionCandidates(base).find(candidate => imageFiles.has(candidate));
    const local = spec.startsWith('/') ? null : contextCandidateExists(contextRel, spec);
    check(
      `${contextRel} -> ${spec} is copied in Dockerfile`,
      !!found,
      found ? '' : (local
        ? `${local} exists in server/ but is not copied to ${base} in the image; add it to a COPY instruction`
        : `cannot resolve ${spec} from ${contextRel} in server/ or the image`),
    );
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

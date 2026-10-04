/**
 * Dead-CSS audit for public/styles/markdown.css.
 *
 * A rule is reported dead only when EVERY selector in its selector list
 * references at least one class/id token that appears nowhere in the frontend
 * sources (index.html, script.js, AutoComplete.js, sw.js). Element-only
 * selectors are always considered alive. Keyframes and font-face are skipped.
 *
 * Usage:
 *   node scripts/audit-css.js           # report dead rules
 *   node scripts/audit-css.js --write   # write cleaned CSS to public/styles/markdown.css
 */
const fs = require('fs');
const path = require('path');

const cssPath = path.join(__dirname, '..', 'public', 'styles', 'markdown.css');
const css = fs.readFileSync(cssPath, 'utf8');

// Scan a comment-masked copy (same length, so offsets map 1:1 to the original).
// Braces inside comments would otherwise corrupt block-boundary detection.
const masked = css.replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));

// Build the alive token set from everything the frontend can put in the DOM
const sources = ['index.html', 'script.js', 'AutoComplete.js', 'sw.js']
    .map(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'))
    .join('\n');
const alive = new Set(sources.match(/[A-Za-z][A-Za-z0-9_-]*/g) || []);

// Parse rules, tracking @media nesting. Records [start, end) spans of dead rules.
const deadSpans = [];
const report = [];
let i = 0;
const n = css.length;
const atDepth = []; // stack of at-rule names we're inside

const findBlockEnd = (openIdx) => {
    let depth = 0;
    for (let j = openIdx; j < n; j++) {
        if (masked[j] === '{') depth++;
        else if (masked[j] === '}') {
            depth--;
            if (depth === 0) return j;
        }
    }
    return n - 1;
};

const selectorIsAlive = (sel) => {
    const tokens = sel.match(/[.#][A-Za-z][A-Za-z0-9_-]*/g) || [];
    if (!tokens.length) return true; // element/universal selectors: keep
    // Alive unless it references some class/id that exists nowhere in sources
    return tokens.every(t => alive.has(t.slice(1)));
};

while (i < n) {
    const open = masked.indexOf('{', i);
    if (open === -1) break;
    const close = masked.indexOf('}', i);
    // Handle closing of an at-rule block we are inside
    if (close !== -1 && close < open) {
        if (atDepth.length) atDepth.pop();
        i = close + 1;
        continue;
    }
    const header = masked.slice(i, open).trim();
    const headerStart = i + (masked.slice(i, open).length - masked.slice(i, open).trimStart().length);

    if (header.startsWith('@')) {
        if (/^@(media|supports)/.test(header)) {
            // Descend into the block
            atDepth.push(header.split(/\s/)[0]);
            i = open + 1;
            continue;
        }
        // @keyframes, @font-face, @charset etc: skip whole block
        const end = findBlockEnd(open);
        i = end + 1;
        continue;
    }

    const end = findBlockEnd(open);
    const selectors = header.split(',').map(s => s.trim()).filter(Boolean);
    const someAlive = selectors.some(selectorIsAlive);
    if (!someAlive) {
        deadSpans.push([headerStart, end + 1]);
        report.push(`${css.slice(0, headerStart).split('\n').length}: ${header.replace(/\s+/g, ' ').slice(0, 100)}`);
    }
    i = end + 1;
}

if (process.argv.includes('--write')) {
    let out = '';
    let last = 0;
    for (const [s, e] of deadSpans) {
        out += css.slice(last, s);
        last = e;
    }
    out += css.slice(last);
    // Drop @media/@supports blocks left empty, repeatedly (handles nesting)
    let prev;
    do {
        prev = out;
        out = out.replace(/@(media|supports)[^{}]*\{\s*\}/g, '');
    } while (out !== prev);
    // Collapse runs of 3+ blank lines
    out = out.replace(/\n{4,}/g, '\n\n\n');
    fs.writeFileSync(cssPath, out);
    console.log(`Removed ${deadSpans.length} dead rules; ${css.length} -> ${out.length} bytes`);
} else {
    console.log(report.join('\n'));
    console.log(`\n${deadSpans.length} dead rules found (of CSS ${css.length} bytes)`);
}

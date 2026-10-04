#!/usr/bin/env node
/**
 * Generate PWA raster icons from public/favicon.svg.
 *
 * The manifest and index.html reference PNG icons that browsers won't substitute an SVG
 * for (iOS apple-touch-icon in particular), so these have to exist as real files.
 * Rendering them from the one source SVG keeps them from drifting.
 *
 * Usage: node scripts/generate-icons.js
 * Requires: Google Chrome (headless) — same dependency as scripts/og-banner.html.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SVG_PATH = path.join(PUBLIC_DIR, 'favicon.svg');

// Matches the outer field of favicon.svg so maskable padding blends seamlessly.
const BRAND_BG = '#fbfaf6';

const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
].filter(Boolean);

/**
 * Icons to emit. `maskable` insets the artwork so it survives Android's circular mask.
 */
const TARGETS = [
    { file: 'icon-96x96.png', size: 96 },
    { file: 'icon-192x192.png', size: 192 },
    { file: 'icon-512x512.png', size: 512 },
    { file: 'icon-maskable-192.png', size: 192, maskable: true },
    { file: 'icon-maskable-512.png', size: 512, maskable: true },
    // iOS home screen: opaque background, no transparency, no rounding of its own.
    { file: 'apple-touch-icon.png', size: 180, opaque: true }
];

function findChrome() {
    const found = CHROME_CANDIDATES.find(p => {
        try {
            return fs.existsSync(p);
        } catch (_) {
            return false;
        }
    });
    if (!found) {
        throw new Error(
            'Chrome not found. Set CHROME_PATH to a Chrome/Chromium binary and re-run.'
        );
    }
    return found;
}

/**
 * Build a minimal HTML wrapper that paints the SVG at exactly size x size.
 * @param {string} svg - Raw SVG markup
 * @param {Object} target
 * @returns {string} HTML document
 */
function buildHtml(svg, target) {
    const { size, maskable, opaque } = target;
    // Android maskable safe zone is the central 80%; inset to ~78% for margin.
    const scale = maskable ? 0.78 : 1;
    const background = maskable || opaque ? BRAND_BG : 'transparent';

    return `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  html, body { margin: 0; padding: 0; background: ${background}; }
  body { width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  svg { width: ${Math.round(size * scale)}px; height: ${Math.round(size * scale)}px; display: block; }
</style></head>
<body>${svg}</body>
</html>`;
}

function render(chrome, svg, target) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-icons-'));
    const htmlPath = path.join(tmpDir, 'icon.html');
    const outPath = path.join(PUBLIC_DIR, target.file);

    fs.writeFileSync(htmlPath, buildHtml(svg, target));

    const args = [
        '--headless',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        `--screenshot=${outPath}`,
        `--window-size=${target.size},${target.size}`
    ];
    if (!target.maskable && !target.opaque) {
        args.push('--default-background-color=00000000');
    }
    args.push(`file://${htmlPath}`);

    execFileSync(chrome, args, { stdio: 'pipe' });
    fs.rmSync(tmpDir, { recursive: true, force: true });

    const { size: bytes } = fs.statSync(outPath);
    console.log(`  ${target.file.padEnd(26)} ${String(target.size).padStart(4)}px  ${(bytes / 1024).toFixed(1)} KB`);
}

function main() {
    const chrome = findChrome();
    const svg = fs.readFileSync(SVG_PATH, 'utf8');

    console.log(`Generating ${TARGETS.length} icons from public/favicon.svg`);
    TARGETS.forEach(target => render(chrome, svg, target));
    console.log('Done.');
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(`Icon generation failed: ${error.message}`);
        process.exit(1);
    }
}

module.exports = { TARGETS, buildHtml };

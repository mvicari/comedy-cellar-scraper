#!/usr/bin/env node
/**
 * Capture the PWA install-prompt screenshots referenced by public/manifest.json.
 *
 * Chrome only shows its richer install UI when the manifest's `screenshots` resolve, so
 * these need to be real files at the declared dimensions.
 *
 * Serves public/ statically and loads the page: with no /api/lineup available the app
 * falls back to public/lineup.json, so the captures show real lineup data. Uses CDP
 * device emulation rather than a bare --window-size, because without `mobile: true`
 * Chrome lays the page out as desktop-narrow and the capture comes out clipped.
 *
 * Usage: node scripts/generate-screenshots.js
 * Requires: Google Chrome (headless).
 */
const path = require('path');
const cdp = require('./lib/cdp');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.SCREENSHOT_PORT || 4173);
const DEBUG_PORT = Number(process.env.SCREENSHOT_CDP_PORT || 9222);

const TARGETS = [
    { file: 'screenshot-mobile.png', width: 390, height: 844, mobile: true },
    { file: 'screenshot-desktop.png', width: 1280, height: 720, mobile: false }
];

async function main() {
    const server = await cdp.serveStatic(PUBLIC_DIR, PORT);
    const chrome = await cdp.launch(DEBUG_PORT);
    console.log(`Serving public/ on :${PORT}`);

    try {
        for (const target of TARGETS) {
            const session = await cdp.connect(DEBUG_PORT);
            try {
                await cdp.loadPage(session, `http://127.0.0.1:${PORT}/?screenshot=1`, {
                    width: target.width,
                    height: target.height,
                    deviceScaleFactor: 1,
                    mobile: target.mobile
                });

                const outPath = path.join(PUBLIC_DIR, target.file);
                await cdp.screenshot(session, outPath);

                const { size } = require('fs').statSync(outPath);
                console.log(`  ${target.file.padEnd(24)} ${target.width}x${target.height}  ${(size / 1024).toFixed(1)} KB`);
            } finally {
                await session.close();
            }
        }
    } finally {
        chrome.close();
        server.close();
    }

    console.log('Done.');
}

if (require.main === module) {
    main().catch(error => {
        console.error(`Screenshot generation failed: ${error.message}`);
        process.exit(1);
    });
}

module.exports = { TARGETS };

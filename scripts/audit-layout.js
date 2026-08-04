#!/usr/bin/env node
/**
 * Audit the rendered page for horizontal overflow at common device widths.
 *
 * Horizontal overflow on a phone is the kind of bug that never shows up in desktop
 * development but makes the app feel broken on the device most people use it on.
 * This reports the offending elements by selector so they can be fixed, not guessed at.
 *
 * Usage: node scripts/audit-layout.js
 * Requires: Google Chrome (headless).
 */
const path = require('path');
const cdp = require('./lib/cdp');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.AUDIT_PORT || 4174);
const DEBUG_PORT = Number(process.env.AUDIT_CDP_PORT || 9223);

const WIDTHS = [
    { label: 'iPhone SE', width: 375, height: 667 },
    { label: 'iPhone 14', width: 390, height: 844 },
    { label: 'iPhone Pro Max', width: 430, height: 932 },
    { label: 'Tablet', width: 768, height: 1024 }
];

// Reports every element wider than the viewport, with a usable selector.
const OVERFLOW_PROBE = `(() => {
  const docWidth = document.documentElement.clientWidth;
  const offenders = [];
  document.querySelectorAll('body *').forEach(el => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    if (rect.right > docWidth + 1 || rect.left < -1) {
      const sel = el.tagName.toLowerCase()
        + (el.id ? '#' + el.id : '')
        + (el.className && typeof el.className === 'string'
            ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
            : '');
      offenders.push({
        selector: sel,
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width)
      });
    }
  });
  return {
    docWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    offenders: offenders.slice(0, 12)
  };
})()`;

async function main() {
    const server = await cdp.serveStatic(PUBLIC_DIR, PORT);
    const chrome = await cdp.launch(DEBUG_PORT);
    let failures = 0;

    try {
        for (const device of WIDTHS) {
            const session = await cdp.connect(DEBUG_PORT);
            try {
                await cdp.loadPage(session, `http://127.0.0.1:${PORT}/?screenshot=1`, {
                    width: device.width,
                    height: device.height,
                    deviceScaleFactor: 1,
                    mobile: device.width < 768
                });

                const report = await cdp.evaluate(session, OVERFLOW_PROBE);
                const overflow = report.scrollWidth - report.docWidth;

                if (overflow > 1) {
                    failures++;
                    console.log(`\n✗ ${device.label} (${device.width}px): scrollWidth ${report.scrollWidth} — overflows by ${overflow}px`);
                    report.offenders.forEach(o => {
                        console.log(`    ${o.selector.padEnd(46)} left=${o.left} right=${o.right} width=${o.width}`);
                    });
                } else {
                    console.log(`✓ ${device.label} (${device.width}px): no horizontal overflow`);
                }
            } finally {
                await session.close();
            }
        }
    } finally {
        chrome.close();
        server.close();
    }

    if (failures > 0) {
        console.log(`\n${failures} viewport(s) overflow horizontally.`);
        process.exitCode = 1;
    } else {
        console.log('\nNo horizontal overflow at any tested width.');
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error(`Layout audit failed: ${error.message}`);
        process.exit(1);
    });
}

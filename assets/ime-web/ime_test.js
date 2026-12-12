// Drives the GPUI web "input" example in headless Chromium and probes IME behaviour.
const { chromium } = require('playwright');
const fs = require('fs');

const OUT = process.argv[2] || '.';
const URL = process.argv[3] || 'http://127.0.0.1:8080/input';
const log = [];
const note = (k, v) => { log.push({ k, v }); console.log(k, JSON.stringify(v)); };

(async () => {
  const browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 1 });
  page.on('console', m => note('console.' + m.type(), m.text()));
  page.on('pageerror', e => note('pageerror', String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => document.getElementById('status')?.hidden === true, null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  note('renderer', await page.evaluate(() => ({ webgpu: !!navigator.gpu, isolated: crossOriginIsolated })));
  await page.screenshot({ path: `${OUT}/0-loaded.png` });

  const canvas = await page.$('canvas');
  const cb = await canvas.boundingBox();
  note('canvas', cb);

  const ta = () => page.evaluate(() => {
    const t = document.querySelector('textarea');
    const r = t.getBoundingClientRect();
    return { active: document.activeElement === t, rect: { x: r.x, y: r.y, w: r.width, h: r.height },
             style: { position: t.style.position, top: t.style.top, left: t.style.left, transform: t.style.transform },
             value: t.value, sel: [t.selectionStart, t.selectionEnd] };
  });

  // Type ASCII through the normal key path.
  await page.keyboard.type('abc ');
  await page.waitForTimeout(300);
  note('after-ascii', await ta());
  await page.screenshot({ path: `${OUT}/1-ascii.png` });

  // Real IME composition through CDP (same path a hardware IME uses in Chromium).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'にほんご', selectionStart: 4, selectionEnd: 4 });
  await page.waitForTimeout(300);
  note('composing', await ta());
  await page.screenshot({ path: `${OUT}/2-composing.png` });

  await cdp.send('Input.imeSetComposition', { text: '日本語', selectionStart: 0, selectionEnd: 3 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/3-converted.png` });

  await cdp.send('Input.insertText', { text: '日本語' }); // commit
  await page.waitForTimeout(300);
  note('committed', await ta());
  await page.screenshot({ path: `${OUT}/4-committed.png` });

  // Enter-probe: the example binds "enter" to insert "⏎". Synthesise the event
  // orders different browsers use when Enter confirms a conversion.
  const scenario = async (name, steps) => {
    await page.evaluate((steps) => {
      const t = document.querySelector('textarea');
      for (const s of steps) {
        let ev;
        if (s.type.startsWith('composition')) ev = new CompositionEvent(s.type, { data: s.data, bubbles: true, cancelable: true });
        else {
          ev = new KeyboardEvent(s.type, { key: s.key, code: s.code, isComposing: !!s.isComposing, bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'keyCode', { get: () => s.keyCode ?? 0 });
        }
        t.dispatchEvent(ev);
      }
    }, steps);
    await page.waitForTimeout(300);
    note(name, await ta());
    await page.screenshot({ path: `${OUT}/5-${name}.png` });
  };

  // Chromium/Firefox: the confirming Enter arrives as "Process"/229 while still composing.
  await scenario('enter-chrome-order', [
    { type: 'compositionstart', data: '' },
    { type: 'compositionupdate', data: 'か' },
    { type: 'keydown', key: 'Process', code: 'Enter', keyCode: 229, isComposing: true },
    { type: 'compositionend', data: 'か' },
    { type: 'keyup', key: 'Enter', code: 'Enter', keyCode: 13 },
  ]);
  // Same but the browser reports key "Enter" while composing (isComposing true).
  await scenario('enter-composing-flag', [
    { type: 'compositionstart', data: '' },
    { type: 'compositionupdate', data: 'さ' },
    { type: 'keydown', key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true },
    { type: 'compositionend', data: 'さ' },
  ]);
  // Safari: compositionend first, then keydown Enter with isComposing=false, keyCode 229.
  await scenario('enter-safari-order', [
    { type: 'compositionstart', data: '' },
    { type: 'compositionupdate', data: 'た' },
    { type: 'compositionend', data: 'た' },
    { type: 'keydown', key: 'Enter', code: 'Enter', keyCode: 229, isComposing: false },
    { type: 'keyup', key: 'Enter', code: 'Enter', keyCode: 13 },
  ]);

  fs.writeFileSync(`${OUT}/log.json`, JSON.stringify(log, null, 2));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

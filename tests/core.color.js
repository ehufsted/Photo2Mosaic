import { section, check, num } from './runner.js';
import { rgbToOKLab, oklabToRgb, deltaE, mixLinear, hexToLinear, linearToHex, normalizeHex, toLinear, toEncoded } from '../src/core/color.js';

export function run() {
  section('core.color', 'Mixing is linear light, comparing is OKLab ΔE × 100. Predictions: white is L = 1 with no chroma; OKLab round-trips; a 50/50 mix of black and white is linear 0.5 (encoded ~0.735, not 0.5).');

  const w = rgbToOKLab(1, 1, 1);
  check('white is OKLab (1, 0, 0)', Math.abs(w[0] - 1) < 1e-4 && Math.abs(w[1]) < 1e-4 && Math.abs(w[2]) < 1e-4, w.map((v) => num(v, 5)).join(', '));
  let worst = 0;
  for (const c of [[0.2, 0.5, 0.9], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0.01, 0.02, 0.03], [0.7, 0.7, 0.2]]) {
    const back = oklabToRgb(rgbToOKLab(...c));
    worst = Math.max(worst, ...back.map((v, i) => Math.abs(v - c[i])));
  }
  check('OKLab round trip within 1e-6', worst < 1e-6, num(worst, 9));
  check('ΔE of a color to itself is 0', deltaE(rgbToOKLab(0.3, 0.4, 0.5), rgbToOKLab(0.3, 0.4, 0.5)) === 0);
  const dBW = deltaE(rgbToOKLab(0, 0, 0), rgbToOKLab(1, 1, 1));
  check('black to white is ΔE 100', Math.abs(dBW - 100) < 0.01, num(dBW, 3));

  const m = mixLinear([0, 0, 0], [1, 1, 1], 0.5);
  check('a 50/50 mix of black tile and white grout is linear 0.5', m.every((v) => Math.abs(v - 0.5) < 1e-12));
  check('which encodes to about 0.735', Math.abs(toEncoded(0.5) - 0.7354) < 1e-3, num(toEncoded(0.5), 4));
  check('groutFrac 0 is the tile; 1 is the grout', mixLinear([0.1, 0.2, 0.3], [0.9, 0.9, 0.9], 0).join() === '0.1,0.2,0.3' &&
    mixLinear([0.1, 0.2, 0.3], [0.9, 0.9, 0.9], 1).every((v) => Math.abs(v - 0.9) < 1e-12));

  check('hex round trip', linearToHex(hexToLinear('#3a7fc2')) === '#3a7fc2', linearToHex(hexToLinear('#3a7fc2')));
  check('normalizeHex accepts short and bare forms, rejects junk',
    normalizeHex('ABC') === '#aabbcc' && normalizeHex(' #12AB9f ') === '#12ab9f' && normalizeHex('xyz') === null && normalizeHex('') === null);
  check('toLinear(1) = 1, toLinear(0) = 0', toLinear(1) === 1 && toLinear(0) === 0);
}

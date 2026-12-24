import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { qaTemplate } from '../src/render/qa.js';
import { buildWordTrack } from '../src/render/captions.js';

const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));

// The text that once stacked on top of itself in a planned Reel. Any length of text must lay out cleanly.
test('card-trap: very long text never overlaps or leaves the screen', async () => {
  const script = 'Zinc metal meets copper two plus ions. Which one is the oxidant? It is the copper ions. They gain two electrons. Join the free weekly newsletter at atomicacademics.com.au/study.';
  const data = {
    variant: 'dark', hook: 'Zinc meets copper ions. Which is the oxidant?', title: 'Zinc meets copper ions. Which is the oxidant?',
    cards: [
      { type: 'question', latex: 'Zn(s)+Cu^{2+}(aq)\\to Zn^{2+}(aq)+Cu(s):\\ \\text{which is the oxidant?}' },
      { type: 'wrong', latex: '\\text{Zinc, because it gets oxidised}', tag: 'Swapped roles' },
      { type: 'work', lines: ['Zn\\to Zn^{2+}+2e^-', 'Cu^{2+}+2e^-\\to Cu', '\\text{The oxidant gains electrons}'] },
      { type: 'right', latex: 'Cu^{2+}(aq)\\text{ is the oxidant}', tag: 'It is reduced' },
      { type: 'pill', text: 'Name the ion, with its charge.' }
    ],
    cta: { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' },
    words: buildWordTrack(script, { startSec: 0.4, durationSec: 13 })
  };
  const r = await qaTemplate({ template: 'card-trap', data, durationSec: 18, brand, cfg: { sampleCount: 40 } });
  assert.deepEqual(r.problems, []);
});

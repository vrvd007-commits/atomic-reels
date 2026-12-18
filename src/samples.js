// A verified sample item used by the proof chain and by tests. The maths was checked with SymPy:
//   d/dx [x^2 e^(3x)] = 2x e^(3x) + 3x^2 e^(3x) = x e^(3x) (2 + 3x)
export const sampleItem = {
  subject: 'methods',
  format: 'whiteboard-solve',
  hook_structure: 'mistake-callout',
  hasMaths: true,
  mathsVerified: true,
  hook: 'Spot the step students skip',
  problemLatex: 'y = x^{2}e^{3x}',
  subjectTag: 'VCE METHODS',
  script: 'Differentiate x squared times e to the three x. Use the product rule, and watch the chain rule on the exponential. Then factorise.',
  caption: [
    'Differentiating x² e³ˣ? Most marks are lost on one step.',
    'See the product rule and chain rule done cleanly in 15 seconds.',
    'Small classes of 10 mean every slip gets caught early.',
    'Book your first week free at atomicacademics.com.au',
    '#vce #vcemethods #atar #melbourne #mickleham'
  ].join('\n'),
  steps: [
    { latex: 'y = x^{2}e^{3x}', note: 'Product rule' },
    { latex: '\\dfrac{dy}{dx} = 2xe^{3x} + x^{2}\\cdot 3e^{3x}', note: 'Chain rule on the exponential' },
    { latex: '= xe^{3x}(2 + 3x)', note: 'Factorise' }
  ],
  cta: { headline: 'First week free', sub: 'Small classes. Max 10 students.' },
  params: { variant: 'navy' }
};

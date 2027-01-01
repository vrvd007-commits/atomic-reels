/**
 * Research agent output: a short, sourced brief of new content ideas that the Content agent reads.
 * Stored in its own research.json on the hub, newest wins. It used to sit inside performance_memory.json, where a runner
 * holding an older copy wrote it back over each new brief (a local copy beats the hub's when that file is merged).
 */
export function saveResearch(store, brief, now = new Date()) {
  const problems = [];
  const ideas = Array.isArray(brief?.ideas) ? brief.ideas : [];
  if (ideas.length < 3) problems.push('need at least 3 ideas');
  const clean = [];
  for (const [n, i] of ideas.entries()) {
    const why = [];
    if (!i.topic || String(i.topic).length < 5) why.push('topic missing');
    if (!i.angle || String(i.angle).length < 15) why.push('angle too thin');
    if (!i.evidence || !String(i.evidence).trim()) why.push('no evidence or source');
    if (!['methods', 'general', 'chemistry', 'y10maths', 'y10science'].includes(i.subject)) why.push('subject must be methods, general, chemistry, y10maths or y10science');
    if (why.length) problems.push(`idea ${n + 1}: ${why.join(', ')}`);
    else clean.push({ subject: i.subject, topic: String(i.topic).slice(0, 120), angle: String(i.angle).slice(0, 300), evidence: String(i.evidence).slice(0, 300), source: i.source ? String(i.source).slice(0, 200) : undefined });
  }
  if (problems.length) return { ok: false, problems };
  store.writeJson('research.json', { at: now.toISOString(), summary: String(brief.summary || '').slice(0, 400), ideas: clean.slice(0, 12) });
  return { ok: true, saved: clean.length };
}
/** The newest brief. The old place is still read, so nothing is lost before the first save to research.json. */
export function readResearch(store) {
  return [store.readJson('research.json', null), store.performance().research].filter(Boolean)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
}

// The review comment (plan 86 P2, CI-3). Every string an author wrote, or that quotes their files
// (finding `where` and `words`, names, fonts), goes inside a fenced block longer than any run of
// backticks in it, never into the markdown itself: no fake ✅, no @mention, no link, no image.
// Only this repository's own words and the shots' addresses (built here) are markdown.
export const MARKER = '<!-- adminium-skins-review -->';
const MAX = 60_000;

/** A fenced block that the text cannot close. */
export function fence(text) {
  const body = String(text).replace(/\r/g, '');
  const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const tick = '`'.repeat(Math.max(3, longest + 1));
  return `${tick}text\n${body}\n${tick}`;
}

const LEVEL = { 'must-fix': '✗ must fix', 'should-fix': '! should fix', note: '· note' };

/**
 * @param {{ sha: string, folder: { app: string, slug: string } | null, guard: string[], existing: boolean,
 *   confirmed: boolean, report: object | null, shots: { name: string, url: string }[], passed: boolean }} r
 */
export function commentBody(r) {
  const lines = [MARKER, `### Skin review for \`${r.sha.slice(0, 12)}\``, ''];
  lines.push(r.passed ? '**Passed.** A maintainer reviews it next, by the checklist in CONTRIBUTING.md.' : '**Not passed yet.** What to change is below.');
  lines.push('');
  if (r.guard.length > 0) {
    lines.push('**What stops it (one skin folder, plain files, every commit signed off):**', '', fence(r.guard.join('\n')), '');
  }
  if (r.existing) {
    lines.push(r.confirmed
      ? 'This changes a skin that is listed already; a maintainer has confirmed its author.'
      : `This changes a skin that is listed already. A maintainer confirms it is its author's (label \`author-confirmed\`) before it can pass.`, '');
  }
  if (r.report !== null) {
    const count = (level) => r.report.findings.filter((f) => f.level === level).length;
    lines.push(`Checked on engine ${r.report.engine} with ${r.report.app.key} ${r.report.app.version}: ${count('must-fix')} must fix, ${count('should-fix')} should fix, ${count('note')} notes.`, '');
    if (r.report.findings.length > 0) {
      lines.push(fence(r.report.findings.map((f) => `${LEVEL[f.level] ?? f.level}  ${f.code}  ${f.where}\n    ${f.words}`).join('\n')), '');
    }
    if (r.report.languages.length > 0 || r.report.incomplete.length > 0) {
      lines.push('Languages:', '', fence([`complete: ${r.report.languages.join(', ') || 'none'}`,
        ...r.report.incomplete.map((i) => `incomplete: ${i.language} (${i.missing} missing)`)].join('\n')), '');
    }
  }
  if (r.shots.length > 0) {
    lines.push('<details><summary>Shots (phone and desktop, light and dark; kept for a while, not indexed)</summary>', '');
    for (const s of r.shots) lines.push(`- [${s.name.replace(/[^a-z0-9.-]/g, '')}](${s.url})`);
    lines.push('', '</details>');
  }
  let body = lines.join('\n');
  if (body.length > MAX) body = `${body.slice(0, MAX)}\n\n(cut short)`;
  return body;
}

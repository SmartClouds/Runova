/**
 * Reads line coverage for the mail server's own source out of a cobertura report. The report has an
 * entry per class, so one file's lines can come several times; a line counts as covered when any of
 * them ran. Generated migrations and code outside the server are left out.
 */
const OURS = /\/src\/Runova\.Mail\/(?!obj\/|Data\/Migrations\/)(.+)$/;

export function lineCoverage(xml) {
  const hits = new Map();
  for (const [, filename, body] of xml.matchAll(
    /<class\b[^>]*?\bfilename="([^"]+)"[^>]*>([\s\S]*?)<\/class>/g,
  )) {
    const name = OURS.exec(filename.replaceAll('\\', '/'))?.[1];
    if (!name) continue;
    const lines = hits.get(name) ?? new Map();
    hits.set(name, lines);
    for (const [, number, count] of body.matchAll(/<line number="(\d+)" hits="(\d+)"/g)) {
      lines.set(Number(number), Math.max(lines.get(Number(number)) ?? 0, Number(count)));
    }
  }

  const files = [...hits]
    .map(([name, lines]) => {
      const missing = [...lines].filter(([, count]) => count === 0).map(([number]) => number);
      return {
        name,
        percent: lines.size === 0 ? 100 : ((lines.size - missing.length) / lines.size) * 100,
        missing: missing.sort((a, b) => a - b),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const total = [...hits.values()].reduce((sum, lines) => sum + lines.size, 0);
  if (total === 0) throw new Error('The coverage report has no mail server files in it.');
  const missed = files.reduce((sum, file) => sum + file.missing.length, 0);
  return { files, percent: ((total - missed) / total) * 100 };
}

const fs = require('node:fs/promises');
const path = require('node:path');
const { PDFParse } = require('pdf-parse');

const escape = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const tokens = text => text.toLowerCase().match(/[a-z0-9]+(?:[+#]+|\.[a-z0-9]+)*/g) || [];

function buildResumeHtml(rawText, description, jobTitle) {
  const keywords = new Set(tokens(description).filter(w => w.length > 2 && !/^(and|the|with|you|our|are|for|that|from|your|will|this|have|work)$/.test(w)));
  const score = line => [...new Set(tokens(line))].filter(w => keywords.has(w)).length;
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^--\s*\d+ of \d+\s*--$/.test(l));
  if (!lines.length) throw new Error('The source PDF has no readable text.');
  // Keep the full source text in order. Rank verbatim achievements for the first section.
  const bullet = /^[•●▪*-]\s+/;
  const achievement = /^(?:built|created|designed|developed|implemented|led|maintained|optimized|reduced|tested|wrote)\b/i;
  const highlights = lines.filter(l => (bullet.test(l) || achievement.test(l)) && score(l) && l.length >= 24)
    .sort((a,b) => score(b) - score(a)).slice(0, 3);
  const skillLines = lines.filter(l => /^(?:technical skills|skills|languages|frameworks|tools|technologies)\s*:/i.test(l));
  const matchedSkills = [...new Set(skillLines.flatMap(line => line.replace(/^[^:]*:/, '').split(/[,|;]/)).map(s => s.trim())
    .filter(s => s && tokens(s).length && tokens(s).every(w => keywords.has(w))))];
  const sections = lines.slice(1).map(l => '<p>' + escape(l) + '</p>');
  const focus = matchedSkills.length ? '<p><strong>Relevant skills</strong> · ' + matchedSkills.map(escape).join(', ') + '</p>' : '';
  return '<meta charset="utf-8"><style>body{font:10.5pt/1.35 Arial,sans-serif;color:#172534}h1{font-size:19pt}h2{font-size:12pt}p{margin:3pt 0}li{margin:3pt 0}</style>' +
    '<h1>' + escape(lines[0]) + '</h1>' + (jobTitle ? '<p>Application for ' + escape(jobTitle) + '</p>' : '') + focus +
    (highlights.length ? '<h2>Relevant experience and projects</h2><ul>' + highlights.map(l => '<li>' + escape(l.replace(bullet, '')) + '</li>').join('') + '</ul>' : '') +
    sections.join('');
}

async function createTailoredResume(page, resume, description, title, destination) {
  const parser = new PDFParse({ data: await fs.readFile(resume.filePath) });
  let raw;
  try { raw = (await parser.getText()).text; } finally { await parser.destroy(); }
  const context = await page.context().browser().newContext();
  try {
    const renderer = await context.newPage();
    await renderer.setContent(buildResumeHtml(raw, description, title));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await renderer.pdf({ path: destination, format: 'A4', margin: { top: '16mm', bottom: '16mm', left: '18mm', right: '18mm' } });
  } finally { await context.close(); }
  return { ...resume, filePath: destination, fileName: path.basename(destination) };
}
module.exports = { buildResumeHtml, createTailoredResume };

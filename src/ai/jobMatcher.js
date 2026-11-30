const { queryNormalizer } = require('./queryNormalizer');

function graduationYear(profile) {
  const configured = profile.preferences?.graduationYear;
  if (configured) return String(configured);
  // Old profiles can contain a fabricated fallback endDate. Require evidence in source text.
  const raw = profile.resume?.rawText || '';
  const years = (profile.resume?.education || []).flatMap(e => String(e.endDate || '').match(/\b20\d{2}\b/g) || [])
    .filter(y => raw.includes(y));
  const stated = raw.match(/\b(?:class of|expected graduation(?: year)?|graduation year)[:\s]+(20\d{2})\b/i);
  return stated?.[1] || ([...new Set(years)].length === 1 ? years[0] : '');
}

function regionMatches(location, target) {
  const normalize = s => String(s || '').toLowerCase().replace(/\bbangalore\b/g, 'bengaluru')
    .replace(/\bgurgaon\b/g, 'gurugram').replace(/[^\p{L}\d]+/gu, ' ').trim();
  if (!target?.trim()) return true;
  const loc = ' ' + normalize(location) + ' ';
  const indiaCity = /\b(pune|bengaluru|mumbai|delhi|hyderabad|chennai|noida|gurugram|kolkata)\b/.test(loc);
  return target.split(',').some(part => {
    const name = normalize(part);
    return name && (loc.includes(' ' + name + ' ') || (name === 'india' && indiaCity));
  });
}

function cohortEvidence(job, year) {
  if (!year) return '';
  const text = [job.title, job.description || job.snippet].join('. ');
  const term = '(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|spring|summer|autumn|fall|winter)(?:/(?:spring|summer|autumn|fall|winter))?\\s+)?';
  const yearToken = term + '20\\d{2}\\b';
  const years = yearToken + '(?:\\s*(?:[-–—/,]|and|or|to|through)\\s*' + yearToken + ')*';
  const marker = /(?:class(?:es)?\s+of|batch(?:es)?(?: of)?|cohort(?: of)?|graduat(?:e[s]?|ing|ion)(?:\s+(?:class|year|date|window|batch|between|in|of|from|during|by|expected))*|year of passing)/i.source;
  const before = new RegExp(marker + '[\\s:(-]*(' + years + ')', 'gi');
  const after = new RegExp('(' + years + ')[\\s)-]+(?:batch(?:es)?|cohort|graduates?|graduating class|passouts?)\\b', 'gi');
  for (const pattern of [before, after]) {
    for (const match of text.matchAll(pattern)) {
      const prefix = text.slice(Math.max(0, match.index - 22), match.index);
      if (/\b(?:except|excluding|exclude|not eligible|not open to|not)\s*$/i.test(prefix) ||
          /\b(?:ineligible|not eligible|excluded)\b/i.test(text.slice(match.index + match[0].length).split(/[.;\n]/)[0].slice(0, 30))) continue;
      const list = match[1].match(/20\d{2}/g).map(Number);
      if (list.includes(Number(year)) ||
          (list.length === 2 && /[-–—]|\b(?:to|through|between)\b/i.test(match[0]) && list[0] < year && year < list[1])) return match[0];
    }
  }
  return '';
}

function matchRolesFromPage(jobs, preferences = {}, skills = {}) {
  const { graduationYear: year, targetRegion, preferredRoles = [] } = preferences;
  const matches = [];
  for (const job of jobs) {
    if (!regionMatches(job.location, targetRegion)) continue;
    const evidence = cohortEvidence(job, year);
    if (year && !evidence) continue;
    if ((year || /fresher/i.test(preferences.experienceLevel)) && /\b(senior|sr|lead|manager|staff|principal|director)\b/i.test(job.title)) continue;
    const internship = /\bintern(?:ship)?\b/i;
    const roleMatch = preferredRoles.some(role => {
      if (internship.test(role) && !internship.test(job.title)) return false;
      const core = role.replace(internship, '').trim();
      return !core || queryNormalizer.isSemanticMatch(job.title, core);
    });
    if (!roleMatch) continue;
    const words = new Set((job.title + ' ' + (job.description || job.snippet || '')).toLowerCase().match(/[\w+#.]+/g));
    const matchedSkills = [...new Set(Object.values(skills).flat().filter(s => typeof s === 'string' && words.has(s.toLowerCase())))];
    const reasons = [job.location, evidence, matchedSkills.join(', ')].filter(Boolean);
    matches.push({ ...job, matchedSkills, matchScore: Math.min(98, 60 + (evidence ? 20 : 0) + matchedSkills.length * 3),
      isEligible: true, isFresherFriendly: Boolean(evidence || /intern|graduate|entry|junior|trainee/i.test(job.title)), reason: reasons.join(' · ') });
  }
  return matches.sort((a,b) => b.matchScore - a.matchScore);
}
module.exports = { jobMatcher: { matchRolesFromPage }, graduationYear, cohortEvidence, regionMatches };

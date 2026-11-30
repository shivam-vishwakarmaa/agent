const path = require('node:path');
const { graduationYear } = require('../ai/jobMatcher');
const { screenerQnA } = require('../ai/screenerQnA');

function norm(text) {
  return String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[_*-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function standardAnswer(field, profile) {
  const label = norm(field.type === 'radio' ? field.groupLabel || field.name : field.label || field.name || field.placeholder);
  if (/reference|emergency contact|guardian|parent|supervisor|referee|recruiter/i.test(field.sectionLabel || '')) return '';
  const p = profile.personal || {};
  const prefs = profile.preferences || {};
  const [first, ...last] = (p.fullName || '').trim().split(/\s+/);
  const education = profile.resume?.education || [];
  const entry = education.length === 1 ? education[0] : {};
  const raw = norm(profile.resume?.rawText);
  const sourced = v => typeof v === 'string' && raw.includes(norm(v)) ? v : '';
  const mappings = [
    [/^(?:university|college|institution|school)(?: name)?$/, sourced(entry.institution)],
    [/^(?:degree|degree obtained|qualification)$/, sourced(entry.degree)],
    [/^(?:major|field of study|specialization)$/, sourced(entry.fieldOfStudy)],
    [/^(?:cgpa|gpa)$/, sourced(entry.gradeOrCgpa)],
    [/^(?:nationality|citizenship)$/, label === 'citizenship' ? p.citizenship : p.nationality],
    [/^(?:phone|country|dialing) code$/, p.phoneCountryCode],
    [/^(?:pan|pan card|pan number)$/, p.panCard],
    [/^(?:expected salary|expected ctc)$/, prefs.expectedSalary],
    [/^(?:current salary|current ctc)$/, prefs.currentSalary],
    [/^(?:legal )?(first name|firstname|given name)$/, p.firstName || first],
    [/^(?:legal )?(last name|lastname|family name|surname)$/, p.lastName || last.join(' ')],
    [/^(?:full name|legal name|candidate name|name)$/, p.fullName],
    [/^(?:(?:your|personal|primary|confirm|contact) )?(?:e mail|email)(?: address)?$/, p.email],
    [/^(?:phone|mobile|contact|telephone)(?: number)?$/, p.phone],
    [/^(?:your )?linkedin(?: profile)?(?: url| link)?$/, p.linkedinUrl],
    [/^(?:your )?github(?: profile)?(?: url| link)?$/, p.githubUrl],
    [/^(?:personal website|portfolio|website)(?: url| link)?$/, p.portfolioUrl],
    [/^(?:current |home )?(?:city|location)$/, p.currentCity],
    [/^(?:postal code|pin code|zip code|zip|pincode)$/, p.postalCode],
    [/^(?:current |street |home )?address(?: line 1)?$/, p.addressLine],
    [/^(?:state|province|state\/province)$/, p.state],
    [/^(?:country|country of residence)$/, p.country],
    [/^(?:gender|sex)$/, p.gender],
    [/^(?:date of birth|dob)$/, p.dateOfBirth],
    [/^(?:expected )?(?:graduation year|year of (?:graduation|passing)|graduating class|batch year)$/, graduationYear(profile)],
    [/^(?:notice period(?: in days| \(days\))?)$/, prefs.noticePeriodDays == null ? '' : String(prefs.noticePeriodDays)],
    [/^(?:are you )?(?:willing|open) to relocate\??$/, typeof prefs.willingToRelocate === 'boolean' ? (prefs.willingToRelocate ? 'Yes' : 'No') : ''],
    [/^(?:do|will) you (?:now or in the future )?require (?:visa |employment )?sponsorship\??$/, typeof prefs.requiresSponsorship === 'boolean' ? (prefs.requiresSponsorship ? 'Yes' : 'No') : '']
  ];
  return mappings.find(([pattern]) => pattern.test(label))?.[1] ?? '';
}

async function fillSingleField(page, field, value) {
  const locator = page.locator(field.selector);
  if (await locator.count() !== 1) return false;
  const timeout = 1800;
  if (field.type === 'radio') {
    if (![field.optionLabel, field.optionValue].some(option => norm(option) === norm(value))) return false;
    await locator.check({ timeout });
    return locator.isChecked();
  }
  if (field.tag === 'select') {
    const option = field.options.find(o => norm(o.text) === norm(value)) || field.options.find(o => o.value === value);
    if (!option) return false;
    await locator.selectOption({ value: option.value }, { timeout });
    return (await locator.inputValue()) === option.value;
  }
  if (field.type === 'custom-select' || await locator.getAttribute('role') === 'combobox') {
    await locator.click({ timeout });
    if (await locator.evaluate(el => el.tagName === 'INPUT')) await locator.fill(value, { timeout });
    const options = page.getByRole('option', { name: value, exact: true });
    await options.first().waitFor({ state: 'visible', timeout });
    if (await options.count() !== 1) return false;
    await options.click({ timeout });
    return locator.evaluate((el, expected) => [el.value, el.innerText, el.getAttribute('aria-valuetext')].some(v => v?.trim().toLowerCase() === expected.toLowerCase()), value);
  }
  if (!['text','email','tel','url','date','number','textarea'].includes(field.type)) return false;
  await locator.fill(value, { timeout });
  await locator.blur({ timeout });
  return (await locator.inputValue({ timeout })) === value;
}

async function fillPageFields(page, form, profile, job) {
  const filled = [];
  const narrative = [];
  for (const field of form.fields) {
    if (field.currentValue || ['checkbox','password'].includes(field.type)) continue;
    if (field.type === 'radio' && field.name && form.fields.some(f => f.type === 'radio' && f.name === field.name && f.currentValue)) continue;
    const label = field.label || field.name;
    try {
      if (field.type === 'file') {
        if (!profile.resume?.filePath || !/\b(resume|résumé|cv|curriculum vitae)\b/i.test([label,field.name,field.id].join(' ').replace(/[_-]/g,' '))) continue;
        const control = page.locator(field.selector);
        await control.setInputFiles(profile.resume.filePath, { timeout: 2500 });
        const name = path.basename(profile.resume.filePath);
        if (await control.evaluate((el, n) => el.files[0]?.name === n, name)) filled.push({ label, type: 'file', value: name });
        continue;
      }
      const answer = standardAnswer(field, profile);
      if (answer && await fillSingleField(page, field, String(answer))) filled.push({ label, value: answer, type: field.type });
      else if (field.tag === 'textarea' && /describe|tell us about|relevant experience|relevant project/i.test(label)) narrative.push(field);
    } catch { /* A changed or unsupported control will be inspected again before advancing. */ }
  }
  if (narrative.length) {
    const answers = await screenerQnA.answerQuestions(narrative, job, profile);
    for (const field of narrative) {
      const answer = answers[field.index];
      if (answer && await fillSingleField(page, field, answer).catch(() => false))
        filled.push({ label: field.label, value: answer, type: field.type, isAiGenerated: true });
    }
  }
  return filled;
}
module.exports = { formFiller: { fillPageFields, getStandardFieldValue: standardAnswer } };

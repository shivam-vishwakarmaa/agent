const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { jobMatcher } = require('../src/ai/jobMatcher');
const { discoverOpenings } = require('../src/ai/jobFinder');

test('only requested role, regional location and eligible graduation cohort survive', () => {
  const job = { title: 'Software Engineering Intern', location: 'Bangalore', description: 'Graduating between 2027 and 2029' };
  const options = { preferredRoles: ['Software Engineer'], graduationYear: '2028', targetRegion: 'Bengaluru' };
  const jobs = [job, { ...job, title: 'Marketing Intern' }, { ...job, location: 'Delhi' },
    { ...job, description: '2028 summer internship. Class of 2027 only.' },
    { ...job, description: '2028 graduates are not eligible.' }, { ...job, description: '' }];
  assert.deepEqual(jobMatcher.matchRolesFromPage(jobs, options).map(j => j.description), [job.description]);
});

test('discovery keeps available boards and reports failed sources', async () => {
  const fetcher = async url => ({ ok: !url.includes('/down/'), json: async () => ({ jobs: [
    { absolute_url: 'https://example.org/jobs/1', title: 'Developer', content: '&lt;p&gt;Class of 2028&lt;/p&gt;' }
  ] }) });
  const result = await discoverOpenings(fetcher, ['open', 'down']);
  assert.deepEqual(result.failedSources, ['down']);
  assert.equal(result.postings[0].description, 'Class of 2028');
});

test('application verifies fields, pauses on an unknown, attaches a tailored PDF, advances through review and detects receipt', { timeout: 40000 }, async t => {
  const { chromium } = require('playwright');
  const { existsSync } = require('node:fs');
  const edge = path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexusapply-fixture-'));
  const context = await chromium.launchPersistentContext(path.join(temp,'profile'), { headless: true,
    executablePath: !existsSync(chromium.executablePath()) && existsSync(edge) ? edge : undefined });
  t.after(async () => { await context.close(); await fs.rm(temp, { recursive: true, force: true }); });
  const page = context.pages()[0];
  await page.setContent('<h1>Test Candidate</h1><p>Skills: Python, Java</p><p>• Built a Python parser for invoices.</p>');
  const original = path.join(temp, 'original.pdf');
  await page.pdf({ path: original });
  const sourceBytes = await fs.readFile(original);
  const html = '<form><label>First name<input required name="name"></label><label>Last name<input required name="name"></label>' +
    '<label>Email<input type="email" required></label><label>Cover letter<input type="file"></label><label>Resume<input required type="file"></label>' +
    '<button type="button" onclick="document.querySelector(\'form\').innerHTML=document.querySelector(\'#second\').innerHTML">Next</button></form>' +
    '<template id="second"><label>Graduation year<select required><option value="">Select</option><option>2028</option></select></label>' +
    '<fieldset><legend>Willing to relocate?</legend><label><input required type="radio" name="relocate" value="Yes">Yes</label><label><input type="radio" name="relocate" value="No">No</label></fieldset>' +
    '<label>Reference number<input required></label><button type="button" onclick="document.querySelector(\'form\').innerHTML=document.querySelector(\'#last\').innerHTML">Review</button></template>' +
    '<template id="last"><button type="button" onclick="document.body.innerHTML=\'Thank you for applying\'">Submit application</button></template>';
  await page.route('https://fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  const { DomMinifier } = require('../src/parsers/domMinifier');
  const store = { profile: { personal: {fullName:'Test Candidate',email:'demo@example.org'}, preferences:{graduationYear:'2028', willingToRelocate:false}, resume:{filePath:original} },
    getProfile(){return this.profile;}, createSession(details){return this.session={id:'job_1_demo',fieldsFilled:[],...details};},
    updateSession(update){Object.assign(this.session, update);}, getActiveSession(){return this.session;}, addSessionLog(){}, setCurrentAction(){}, setErrorDetails(){} };
  const controller = { page, normalizeUrl: url => url, navigateTo: async url => {await page.goto(url); return page;},
    checkForCaptcha: async () => false, extractMinifiedForm: () => page.evaluate(DomMinifier.getExtractionScript()),
    captureScreenshot: async () => null };
  function inject(file, exports) {
    const id = require.resolve(file);
    const previous = require.cache[id];
    require.cache[id] = { id, exports, loaded: true };
    t.after(() => { if (previous) require.cache[id]=previous; else delete require.cache[id]; });
  }
  inject('../src/state/sessionStore', {sessionStore:store});
  inject('../src/automation/browser', {browserController:controller});
  const {createTailoredResume} = require('../src/parsers/tailoredResume');
  inject('../src/parsers/tailoredResume', {createTailoredResume: (p,r,d,j) => createTailoredResume(p,r,d,j,path.join(temp,'tailored.pdf'))});
  const {applicationOrchestrator: runner} = require('../src/automation/applicationOrchestrator');
  const run = runner.runApplication('https://fixture.test/jobs/1', 'Example', 'Developer', 'review', 'Build systems in Python.');
  const untilPause = async final => {
    for (let i=0; i<120; i++) {
      if (runner.isPausedForReview && store.session.reviewData?.canAutoSubmit === final) return;
      await Promise.race([run.then(() => {throw Error('Run ended before review');}), new Promise(r => setTimeout(r,100))]);
    }
    throw Error('Expected review pause on step ' + store.session.currentStep);
  };
  await untilPause(false);
  assert.deepEqual(store.session.fieldsFilled.slice(0,3).map(f=>f.value), ['Test','Candidate','demo@example.org']);
  assert.equal(store.session.fieldsFilled.filter(f=>f.type==='file').length, 1);
  assert.equal(store.session.fieldsFilled.find(f=>f.type==='file').value, 'tailored.pdf');
  assert.equal(await page.getByLabel('Graduation year').inputValue(), '2028');
  assert.ok(await page.getByLabel('No', {exact:true}).isChecked());
  await page.getByLabel('Reference number').fill('manual');
  runner.approveSubmission();
  await untilPause(true);
  runner.approveSubmission();
  assert.equal((await run).status,'COMPLETED');
  assert.deepEqual(await fs.readFile(original), sourceBytes);
  const {PDFParse} = require('pdf-parse');
  const parser = new PDFParse({data:await fs.readFile(path.join(temp,'tailored.pdf'))});
  try { assert.match((await parser.getText()).text,/Relevant skills\s*·\s*Python/i); } finally { await parser.destroy(); }
});

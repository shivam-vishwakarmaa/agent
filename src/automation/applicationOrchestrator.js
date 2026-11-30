/**
 * Application Orchestrator & Dual-Mode Controller
 * Coordinates page navigation, career portal crawling, ATS detection,
 * Workday / ATS authentication gates, multi-step wizards, and user review verification.
 */

const { browserController } = require('./browser');
const { detectAts } = require('./atsDetector');
const { formFiller } = require('./formFiller');
const { sessionStore } = require('../state/sessionStore');
const path = require('node:path');
const { createTailoredResume } = require('../parsers/tailoredResume');
const { jobMatcher, graduationYear } = require('../ai/jobMatcher');
const { queryNormalizer } = require('../ai/queryNormalizer');

function stepSignature() {
  return location.href + '|' + [...document.querySelectorAll('input,textarea,select,button,label,legend,h1,h2,[role="alert"]')]
    .filter(el => el.getClientRects().length).map(el => [el.tagName,el.name,el.id,el.innerText].join(':')).join('|');
}

class ApplicationOrchestrator {
  constructor() {
    this.isPausedForReview = false;
    this.reviewPromiseResolve = null;
    this.isPausedForAuth = false;
    this.authPromiseResolve = null;
    this.isWaitingForCredentials = false;
    this.credentialsPromiseResolve = null;
    this.cachedPassword = null;
    this.isUserPaused = false;
    this.userPauseResolve = null;
    this.isCancelled = false;
  }

  /**
   * Start executing application for a target URL
   */
  async runApplication(jobUrl, companyName = '', jobTitle = '', mode = 'review', description = '') {
    if (this.running) throw new Error('Another application is running.');
    this.running = true;
    this.isPausedForReview = false;
    this.reviewPromiseResolve = null;
    this.isPausedForAuth = false;
    this.authPromiseResolve = null;
    this.isWaitingForCredentials = false;
    this.credentialsPromiseResolve = null;
    this.isUserPaused = false;
    this.userPauseResolve = null;
    this.isCancelled = false;
    this.hasSelectedJob = false;

    const cleanJobUrl = browserController.normalizeUrl(jobUrl);

    const session = sessionStore.createSession({
      companyName,
      jobTitle,
      jobUrl: cleanJobUrl,
      mode
    });

    sessionStore.addSessionLog(`Starting application process for ${companyName || 'Target Company'}...`, 'info', 'NAVIGATE');
    sessionStore.setCurrentAction('Navigating to Career Portal', `Connecting to ${cleanJobUrl}...`, 1);
    sessionStore.updateSession({ status: 'NAVIGATING' });

    try {
      // 1. Navigate to URL
      let page = await browserController.navigateTo(cleanJobUrl);
      let currentUrl = (page && typeof page.url === 'function') ? page.url() : cleanJobUrl;
      sessionStore.addSessionLog(`Successfully navigated to portal: ${currentUrl}`, 'success', 'NAVIGATE');
      sessionStore.setCurrentAction('Inspecting Page & Platform', `Page loaded: ${currentUrl.slice(0, 60)}...`, 1);

      // 2. Multi-Step Wizard & Application Flow Loop
      let step = 1;
      const maxSteps = 60;
      let transitions = 0;
      let profile = structuredClone(sessionStore.getProfile());
      let resumePrepared = false;
      let hasCompleted = false;

      while (step <= maxSteps && transitions++ < 120 && !hasCompleted) {
        await this.checkControlSignals(page);

        // Ensure we are attached to the actual application tab if a popup/redirect opened a new tab
        if (browserController.page && !browserController.page.isClosed()) page = browserController.page;
        currentUrl = (page && typeof page.url === 'function') ? page.url() : cleanJobUrl;
        const pageTitle = (page && typeof page.title === 'function') ? await page.title() : '';
        const ats = detectAts(currentUrl, pageTitle);
        sessionStore.updateSession({ atsType: ats.name, currentStep: step, status: 'ANALYZING' });

        // Wait for body to be attached before DOM inspection
        await page.waitForSelector('body', { timeout: 8000 }).catch(() => {});

        // Check for Azure AD B2C / Portal active session conflict
        let isStuckSession = false;
        try {
          isStuckSession = await page.evaluate(() => {
            if (!document.body) return false;
            const text = (document.body.innerText || '').toLowerCase();
            return text.includes('already have an active session') ||
                   text.includes('please log out of all sessions') ||
                   text.includes('already signed in with another');
          }).catch(() => false);
        } catch (e) {
          isStuckSession = false;
        }

        if (isStuckSession) {
          sessionStore.addSessionLog('⚠️ Detected stuck Azure B2C session ("You already have an active session"). Signing out cleanly...', 'warn', 'ALERT');
          sessionStore.setCurrentAction('Resetting Stale Auth Session', 'Signing out of stale session and clearing cookies...', 2);

          const signOutBtn = page.locator('a:has-text("Sign out"), button:has-text("Sign out"), a[href*="logout"], a[href*="signout"]').first();
          if (await signOutBtn.count() > 0 && await signOutBtn.isVisible().catch(() => false)) {
            await Promise.all([
              page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null),
              signOutBtn.click().catch(() => {})
            ]);
            await page.waitForTimeout(2500);
          }

          await browserController.clearSessionCookies();
          await page.waitForTimeout(1000);
          await page.goto(cleanJobUrl, { waitUntil: 'domcontentloaded', timeout: 40000 });
          await page.waitForTimeout(3000);
          continue;
        }

        // Check for CAPTCHA
        const isCaptcha = await browserController.checkForCaptcha();
        if (isCaptcha) {
          sessionStore.updateSession({ status: 'CAPTCHA_PAUSE' });
          sessionStore.setCurrentAction('CAPTCHA / Challenge Detected', 'Waiting for human verification in browser window...', 2);
          sessionStore.addSessionLog('⚠️ CAPTCHA / Cloudflare detected! Please solve it in the browser window. Waiting...', 'warn', 'ALERT');
          await this.waitForCaptchaResolution(page);
          sessionStore.addSessionLog('CAPTCHA resolved! Continuing auto-fill...', 'success', 'SUCCESS');
        }

        // Accept Cookies on ATS / Portal if present
        const cookieBtn = page.locator('[data-automation-id="legalNoticeAcceptButton"], button:has-text("Accept Cookies"), button:has-text("Accept All"), button:has-text("I Agree")').first();
        if (await cookieBtn.count() > 0 && await cookieBtn.isVisible().catch(() => false)) {
          sessionStore.addSessionLog('Accepted portal cookie policy.', 'info', 'INFO');
          await cookieBtn.click().catch(() => {});
          await page.waitForTimeout(1000);
        }

        // Wait for dynamic React / Workday hydration
        await page.locator('input:not([type="hidden"]), button, main, article, a[href]').first().waitFor({state:'attached', timeout:2500}).catch(() => {});

        // Extract minified form fields
        let minified = await browserController.extractMinifiedForm();

        // Genuine application form detection (Contact Email + Identity Name / Resume upload)
        const hasEmailField = minified.fields.some(f => f.type === 'email' || /\b(email|e-mail)\b/i.test(f.label || f.name || f.placeholder));
        const hasIdentityField = minified.fields.some(f =>
          f.type === 'file' ||
          /\b(first\s*name|last\s*name|full\s*name|legal\s*name|candidate\s*name|resume|cv|phone|mobile)\b/i.test(f.label || f.name || f.placeholder)
        );
        const hasRealApplicationForm = step > 1 || (hasEmailField || minified.fields.some(f => f.type === 'file')) && (hasIdentityField || hasEmailField);

        // ==================== SMART CHECK 1: Single Job Vacancy vs Search Directory ====================
        const isSingleJobUrl = (
          currentUrl.includes('jobdetails?id=') ||
          currentUrl.includes('/jobdetails/') ||
          /\/job\/[a-zA-Z0-9_-]+/i.test(currentUrl) ||
          /\/jobs\/[a-zA-Z0-9_-]+/i.test(currentUrl) ||
          /\/position\/[a-zA-Z0-9_-]+/i.test(currentUrl) ||
          /\/opening\/[a-zA-Z0-9_-]+/i.test(currentUrl) ||
          (currentUrl.includes('myworkdayjobs.com') && currentUrl.includes('/job/')) ||
          (currentUrl.includes('greenhouse.io') && currentUrl.includes('/jobs/')) ||
          (currentUrl.includes('lever.co/') && !currentUrl.endsWith('lever.co/')) ||
          (currentUrl.includes('smartrecruiters.com/') && !currentUrl.endsWith('smartrecruiters.com/'))
        );

        const applyBtn = page.locator(
          'a:has-text("Apply for this job"), a:has-text("Apply Now"), button:has-text("Apply Now"), ' +
          'a:has-text("Apply Online"), button:has-text("Apply Online"), a:has-text("Apply"), button:has-text("Apply"), ' +
          'a:has-text("Apply manually"), button:has-text("Apply manually"), [data-automation-id*="apply" i], a[href*="/apply" i]'
        ).first();
        const hasApplyButton = await applyBtn.count() > 0 && await applyBtn.isVisible().catch(() => false);

        // A single job vacancy page has a direct Apply button or a specific job ID in URL
        const directoryPath = /\/(?:search-jobs|jobsearch|jobs\/search|careers\/search|jobs|careers)\/?$/i.test(new URL(currentUrl).pathname);
        const isSingleJobPage = !directoryPath && (isSingleJobUrl || hasApplyButton);
        if (!description && isSingleJobPage) {
          description = await page.evaluate(() => {
            for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
              try {
                const data = JSON.parse(el.textContent);
                const posts = [data].flat().flatMap(node => node?.['@graph'] || node).filter(node => node?.['@type'] === 'JobPosting');
                if (posts.length === 1 && typeof posts[0].description === 'string') {
                  return new DOMParser().parseFromString(posts[0].description, 'text/html').body.textContent.trim();
                }
              } catch {}
            }
            return document.querySelector('[itemprop="description"], [data-automation-id="jobPostingDescription"], .job-description, #job-description, .job__description, .posting-page .section-wrapper, #content .content')?.innerText?.trim() || '';
          });
        }

        // An explicit search directory or portal landing
        const isDirectoryUrl = !isSingleJobPage && (
          currentUrl.includes('/search-jobs') ||
          currentUrl.includes('/jobsearch') ||
          currentUrl.includes('/careers/search') ||
          currentUrl.includes('/jobs/search') ||
          currentUrl.includes('/search?') ||
          currentUrl.includes('/jobs?') ||
          currentUrl.includes('search-results')
        );

        const isDirectory = !isSingleJobPage && !hasRealApplicationForm && !this.hasSelectedJob && (
          isDirectoryUrl ||
          (await page.locator('article, [class*="job-card"], [class*="job-listing"], .rad-card').count() >= 2)
        );

        const isCareerLanding = !isSingleJobPage && !hasRealApplicationForm && !isDirectory && !this.hasSelectedJob && (
          currentUrl.includes('/careers') ||
          currentUrl.includes('/jobs') ||
          (pageTitle.toLowerCase().includes('careers') || pageTitle.toLowerCase().includes('jobs'))
        );

        // Only crawl directory if we haven't already selected a job, and not on a single job page or real form
        if (!isSingleJobPage && !hasRealApplicationForm && !this.hasSelectedJob && step === 1) {
          // If on a general company career landing page, look for search jobs link
          const searchNav = page.locator('a[href*="jobsearch"], a[href*="/search-jobs"], a[href*="/careers/search"], a[href*="/jobs/search"], a:has-text("Search jobs"), a:has-text("Search Jobs"), a:has-text("Find jobs"), a:has-text("Explore jobs")').first();
          if (!isDirectory && await searchNav.count() > 0 && await searchNav.isVisible().catch(() => false)) {
            const searchHref = await searchNav.getAttribute('href');
            sessionStore.addSessionLog(`Detected company career portal root. Navigating to job search directory: "${searchHref || 'Search Jobs'}"...`, 'info', 'NAVIGATE');
            sessionStore.setCurrentAction('Navigating to Job Search', 'Opening career directory to locate job openings...', 1);
            if (searchHref && searchHref.startsWith('http')) {
              await page.goto(searchHref, { waitUntil: 'domcontentloaded', timeout: 35000 });
            } else {
              await searchNav.click();
            }
            await page.waitForTimeout(4000);
            continue;
          }

          // If on a directory or search page, crawl vacancies once
          if (isDirectory || isCareerLanding) {
            sessionStore.setCurrentAction('Crawling Career Portal Vacancies', 'Scanning job openings on directory for fresher roles...', 1);
            sessionStore.addSessionLog(`Detected career portal directory: "${currentUrl}". Crawling openings...`, 'info', 'SCAN');

            const profile = sessionStore.getProfile();
            const targetRole = jobTitle || profile.preferences?.preferredRoles?.[0] || 'Software Engineer';
            const scrapedJobs = await browserController.scanCareerPortal(currentUrl, targetRole);

            if (scrapedJobs.length > 0) {
              // Match against Shivam's profile preferences & resume skills
              const scored = jobMatcher.matchRolesFromPage(scrapedJobs, { ...profile.preferences, preferredRoles: [targetRole], graduationYear: graduationYear(profile) }, profile.resume?.skills || {});
              const selectedJob = scored[0];
              if (!selectedJob) throw new Error('No postings match your role, region and graduation year.');
              this.hasSelectedJob = true;
              session.jobTitle = selectedJob.title;
              sessionStore.updateSession({ jobTitle: selectedJob.title, jobUrl: selectedJob.url });
              description = selectedJob.description || '';

              sessionStore.addSessionLog(`Scraped ${scrapedJobs.length} openings. Filtered out senior/lead positions.`, 'info', 'SCAN');
              sessionStore.addSessionLog(`Selected Top Opening: "${selectedJob.title}" (${selectedJob.matchScore}% Match). Navigating...`, 'success', 'NAVIGATE');
              sessionStore.setCurrentAction('Opening Best Matched Vacancy', `Opening "${selectedJob.title}" (${selectedJob.matchScore}% Match)...`, 1);

              await page.goto(selectedJob.url, { waitUntil: 'domcontentloaded', timeout: 40000 });
              await page.waitForTimeout(4000);
              continue;
            }
            throw new Error('No matching openings found on the career portal.');
          }
        }

        // ==================== SMART CHECK 2: Job Overview Page "Apply" Launch ====================
        // Check for sub-options first (handles drawers, modal overlays, or multi-step apply menus)
        const subApplyOption = page.locator(
          'a:has-text("Start Application"), button:has-text("Start Application"), ' +
          'a:has-text("START APPLICATION"), button:has-text("START APPLICATION"), ' +
          'a:has-text("Apply Manually"), button:has-text("Apply Manually"), ' +
          'a:has-text("Autofill with Resume"), button:has-text("Autofill with Resume"), ' +
          'a:has-text("Apply with Resume"), button:has-text("Apply with Resume"), ' +
          '[data-automation-id="applyManually"], a[href*="mycareer.accenture.com"]'
        ).first();

        const isSubApplyVisible = await subApplyOption.count() > 0 && await subApplyOption.isVisible().catch(() => false);

        if (!hasRealApplicationForm && isSubApplyVisible) {
          const subText = (await subApplyOption.innerText().catch(() => '')) || 'Start Application';
          sessionStore.setCurrentAction('Launching Application Portal', `Opening "${subText.trim()}"...`, 2);
          sessionStore.addSessionLog(`Selected application option: "${subText.trim()}"...`, 'info', 'NAVIGATE');

          const subHref = await subApplyOption.getAttribute('href').catch(() => null);
          if (subHref && subHref.startsWith('http')) {
            sessionStore.addSessionLog(`Navigating directly to application portal: ${subHref.slice(0, 70)}...`, 'info', 'NAVIGATE');
            await page.goto(subHref, { waitUntil: 'domcontentloaded', timeout: 35000 });
          } else {
            const context = page.context();
            const [newPage] = await Promise.all([
              context.waitForEvent('page', { timeout: 5000 }).catch(() => null),
              subApplyOption.click()
            ]);
            if (newPage) {
              page = newPage;
              browserController.page = newPage;
              await page.waitForLoadState('domcontentloaded').catch(() => {});
              await page.bringToFront().catch(() => {});
            }
          }
          await page.waitForTimeout(3000);
          continue;
        }

        // Check for main "Apply for this job" / "Apply" button on job overview page
        if (!hasRealApplicationForm && hasApplyButton) {
          const btnText = (await applyBtn.innerText()).trim() || 'Apply';
          sessionStore.setCurrentAction('Launching Job Application Form', `Clicking "${btnText}" to enter ATS application...`, 2);
          sessionStore.addSessionLog(`Found "${btnText}" button on job overview page. Launching application form...`, 'info', 'NAVIGATE');

          const applyHref = await applyBtn.getAttribute('href').catch(() => null);
          const isDirectApplyLink = applyHref && applyHref.startsWith('http') && !applyHref.includes('#') && (applyHref.includes('mycareer') || applyHref.includes('workday') || applyHref.includes('apply'));

          if (isDirectApplyLink) {
            sessionStore.addSessionLog(`Navigating directly to application link: ${applyHref.slice(0, 70)}...`, 'info', 'NAVIGATE');
            await page.goto(applyHref, { waitUntil: 'domcontentloaded', timeout: 35000 });
          } else {
            const context = page.context();
            const [newPage] = await Promise.all([
              context.waitForEvent('page', { timeout: 3000 }).catch(() => null),
              applyBtn.click()
            ]);

            if (newPage) {
              page = newPage;
              browserController.page = newPage;
              await page.waitForLoadState('domcontentloaded').catch(() => {});
              await page.bringToFront().catch(() => {});
            }

            // Quick wait for drawer or redirect animation (2 seconds)
            await page.waitForTimeout(2000);

            // Check if sub-options drawer opened immediately
            const drawerOption = page.locator(
              'a:has-text("Start Application"), button:has-text("Start Application"), ' +
              'a:has-text("START APPLICATION"), button:has-text("START APPLICATION"), ' +
              'a:has-text("Apply Manually"), button:has-text("Apply Manually"), ' +
              '[data-automation-id="applyManually"], a[href*="mycareer.accenture.com"]'
            ).first();

            if (await drawerOption.count() > 0 && await drawerOption.isVisible().catch(() => false)) {
              const dText = (await drawerOption.innerText().catch(() => '')) || 'Start Application';
              sessionStore.addSessionLog(`Selected application option: "${dText.trim()}"...`, 'info', 'NAVIGATE');
              const dHref = await drawerOption.getAttribute('href').catch(() => null);
              if (dHref && dHref.startsWith('http')) {
                await page.goto(dHref, { waitUntil: 'domcontentloaded', timeout: 35000 });
              } else {
                const [popup] = await Promise.all([
                  context.waitForEvent('page', { timeout: 5000 }).catch(() => null),
                  drawerOption.click()
                ]);
                if (popup) {
                  page = popup;
                  browserController.page = popup;
                  await page.waitForLoadState('domcontentloaded').catch(() => {});
                  await page.bringToFront().catch(() => {});
                }
              }
              await page.waitForTimeout(3000);
            }
          }

          continue;
        }

        // ==================== SMART CHECK 3: ATS / Workday Account Creation & Sign-In Gateway ====================
        const isAuthGate = await this.detectAuthGate(page);
        if (isAuthGate) {
          const profile = sessionStore.getProfile();
          sessionStore.addSessionLog('ATS Account Gateway detected (Sign In / Create Account required).', 'warn', 'ALERT');
          sessionStore.setCurrentAction('Workday Account Gateway: Authenticating', 'Handling account registration / sign-in...', 2);

          const authRes = await this.handleAccountGate(page, profile);
          if (authRes.requiresUserAction) {
            sessionStore.updateSession({ status: 'WAITING_FOR_AUTH' });
            sessionStore.setCurrentAction('🛑 Sign-In / Verification Required', 'Please complete sign-in or verify code in browser window.', 2);
            sessionStore.addSessionLog('🛑 AUTHENTICATION REQUIRED: Workday requires verification code or sign-in. Please solve in browser, then click "Continue".', 'warn', 'ALERT');
            await this.waitForAuthResolution(page);
            sessionStore.addSessionLog('Authentication verified! Continuing to application form...', 'success', 'SUCCESS');
          }

          // Capture auth success snapshot
          const authShot = await browserController.captureScreenshot('auth_gateway_verified');
          if (authShot) {
            sessionStore.addSnapshot({
              filename: authShot.filename,
              step,
              title: 'ATS Account Authenticated',
              action: 'Workday / Employer account credentials verified',
              fieldsCount: 0,
              category: 'AUTH'
            });
            sessionStore.addSessionLog(`📸 Saved Auth proof snapshot: ${authShot.filename}`, 'info', 'SNAPSHOT');
          }

          await page.waitForTimeout(4000);
          continue;
        }

        // Re-extract minified form fields after navigation/auth
        await this.checkControlSignals(page);
        minified = await browserController.extractMinifiedForm();

        // If page has no fields, wait for SPA hydration / loading spinner to clear
        if (!minified.fields.length && !minified.buttons.length) {
          await page.locator('input:not([type="hidden"]), textarea, select, button:visible').first().waitFor({ timeout: 3500 }).catch(() => {});
          minified = await browserController.extractMinifiedForm();
        }

        // ==================== APPLICATION FORM FILLING ====================
        let stepFilledCount = 0;
        let filledSummary = '';
        const hasFileInputOnPage = step === 1 && await page.locator('input[type="file"]').count() > 0;
        if (minified.fields.length > 0 || hasFileInputOnPage) {
          sessionStore.updateSession({ status: 'FILLING' });
          sessionStore.setCurrentAction('Autofilling Application Form', `Populating candidate details & AI screener answers (Step ${step})...`, 3);
          if (!resumePrepared && profile.resume?.filePath) {
            resumePrepared = true;
            if (description.trim()) {
              const destination = path.join(__dirname, '../../data/resumes/tailored', session.id + '.pdf');
              profile.resume = await createTailoredResume(page, profile.resume, description, session.jobTitle, destination);
              sessionStore.updateSession({ tailoredResumeUrl: '/api/session/' + session.id + '/resume' });
              sessionStore.addSessionLog('Prepared a job-specific PDF from the active résumé.', 'info', 'ATTACH');
            } else sessionStore.addSessionLog('No job description available. Using the original résumé.', 'info', 'ATTACH');
          }
          const filled = await formFiller.fillPageFields(page, minified, profile, {
            companyName: session.companyName,
            jobTitle: session.jobTitle, description
          });

          stepFilledCount = filled.length;
          const currentFilledList = sessionStore.getActiveSession()?.fieldsFilled || [];
          sessionStore.updateSession({
            fieldsFilled: [...currentFilledList, ...filled]
          });
          sessionStore.addSessionLog(`Filled ${filled.length} fields on Step ${step}.`, 'success', 'AUTOFILL');

          // CAPTURE SNAPSHOT ONLY WHEN SOMETHING WAS ACTUALLY FILLED!
          if (filled.length > 0) {
            const fieldNames = filled.map(f => f.label || f.name).filter(Boolean).slice(0, 4);
            filledSummary = `Filled ${filled.length} fields (${fieldNames.join(', ')}${filled.length > 4 ? ` + ${filled.length - 4} more` : ''})`;

            sessionStore.setCurrentAction('Capturing Proof Screenshot', `Saving Step ${step} proof snapshot...`, 3);
            const screenshot = await browserController.captureScreenshot(`step_${step}`);
            if (screenshot) {
              sessionStore.addSnapshot({
                filename: screenshot.filename,
                step,
                title: `Step ${step}: Form Autofilled (${filled.length} fields)`,
                action: filledSummary,
                fieldsCount: filled.length,
                category: 'AUTOFILL'
              });
              sessionStore.addSessionLog(`📸 Saved Step ${step} proof snapshot: "${filledSummary}"`, 'info', 'SNAPSHOT');
            }
          }
        }

        // Re-read the live controls after writes, including conditional fields.
        const fresh = await browserController.extractMinifiedForm();
        const newlyVisible = fresh.fields.some(f => !minified.fields.some(old => old.selector === f.selector && old.label === f.label));
        if (newlyVisible) continue;
        const missing = fresh.fields.filter(f => f.invalid || (f.required && !f.currentValue &&
          !(f.type === 'radio' && fresh.fields.some(r => r.type === 'radio' && r.name === f.name && r.currentValue))));
        const next = fresh.buttons.find(b => b.actionType === 'next') || fresh.buttons.find(b => b.actionType === 'review');
        const submit = fresh.buttons.find(b => b.actionType === 'submit');
        const action = next || submit;
        if (missing.length || fresh.errors.length || !action || action.disabled) {
          const detail = [...new Set([...missing.map(f => f.groupLabel || f.label || f.name), ...fresh.errors])].join(', ');
          sessionStore.updateSession({ status: 'WAITING_FOR_REVIEW', reviewData: { canAutoSubmit: false } });
          sessionStore.setCurrentAction('Complete this step in the portal', (detail || 'Check the portal controls') + '. Then choose Recheck this step.', 3);
          await this.waitForUserApproval();
          await this.checkControlSignals(page);
          continue;
        }
        if (next) {
          // Wait for the next step or a validation response, including same-URL wizards.
          const signature = await page.evaluate(stepSignature);
          await page.locator(next.selector).click({ timeout: 5000 });
          await page.waitForFunction('(' + stepSignature.toString() + ')() !== ' + JSON.stringify(signature), null, {timeout: 6000}).catch(() => {});
          if (await page.evaluate(stepSignature) === signature) {
            sessionStore.updateSession({ status: 'WAITING_FOR_REVIEW', reviewData: { canAutoSubmit: false } });
            sessionStore.setCurrentAction('Portal stayed on this step', 'Check its validation message, then recheck this step.', 3);
            await this.waitForUserApproval();
          } else step++;
          continue;
        }
        if (mode === 'review') {
          const snapshot = await browserController.captureScreenshot('review');
          if (snapshot) sessionStore.addSnapshot({filename: snapshot.filename, step, title:'Final review', category:'REVIEW'});
          sessionStore.updateSession({ status: 'WAITING_FOR_REVIEW', reviewData: { canAutoSubmit: true } });
          sessionStore.setCurrentAction('Review before submission', 'Check the answers and attached résumé, then approve submission.', 4);
          await this.waitForUserApproval();
          await this.checkControlSignals(page);
          const reviewed = await browserController.extractMinifiedForm();
          if (page.url() !== fresh.url || reviewed.errors.length || reviewed.fields.some(f => f.invalid) ||
              !reviewed.buttons.some(b => b.selector === submit.selector && b.actionType === 'submit' && !b.disabled)) continue;
        }
        sessionStore.updateSession({status:'SUBMITTING'});
        const receipt = /(?:your application (?:has been|was) (?:received|submitted)|thank you for applying|application submitted successfully|we have received your application)/i;
        const alreadyPresent = await page.getByText(receipt).first().isVisible().catch(() => false);
        await page.locator(submit.selector).click({ timeout: 5000 });
        const confirmed = !alreadyPresent && await page.getByText(receipt).first().waitFor({ state:'visible', timeout:8000 }).then(() => true, () => false);
        const after = await browserController.extractMinifiedForm();
        if (!confirmed && (after.errors.length || after.fields.some(f => f.invalid))) continue;
        const shot = await browserController.captureScreenshot('submission_result');
        if (shot) sessionStore.addSnapshot({ filename: shot.filename, step, title: 'Submission response', category: 'SUBMISSION' });
        sessionStore.updateSession({ status: confirmed ? 'COMPLETED' : 'SUBMISSION_UNCONFIRMED',
          confirmationReceipt: confirmed ? {timestamp:new Date().toISOString(), screenshotUrl: shot ? '/screenshots/' + shot.filename : null} : null });
        sessionStore.setCurrentAction(confirmed ? 'Application received' : 'Submission unconfirmed', confirmed ? 'The portal displayed a receipt.' : 'Check the portal before retrying.', 5);
        hasCompleted = true;
      }
      if (!hasCompleted) throw new Error('The portal exceeded the navigation limit. Check the last recorded step.');
      return sessionStore.getActiveSession();
    } catch (err) {
      if (err.message === 'SESSION_CANCELLED_BY_USER' || this.isCancelled) {
        console.log('[Orchestrator] Active session was cancelled by user.');
        sessionStore.updateSession({ status: 'CANCELLED' });
        return sessionStore.getActiveSession();
      }
      console.error('[Orchestrator] Error during application:', err);
      const friendlyErr = this.generateFriendlyError(err, jobUrl);
      sessionStore.setErrorDetails(friendlyErr);
      sessionStore.setCurrentAction(`❌ Error: ${friendlyErr.title}`, friendlyErr.message, 5);
      sessionStore.addSessionLog(`❌ Error: ${friendlyErr.title} - ${friendlyErr.message}`, 'error', 'ERROR', friendlyErr.suggestion);
      throw err;
    } finally {
      this.running = false;
    }
  }

  /**
   * Detect if on an ATS Sign In / Create Account gate
   */
  async detectAuthGate(page) {
    if (!page) return false;
    try {
      const url = (typeof page.url === 'function' ? page.url() : '').toLowerCase();
      const isAuthUrl =
        url.includes('/login') ||
        url.includes('/signin') ||
        url.includes('/signup') ||
        url.includes('/auth') ||
        url.includes('/register') ||
        url.includes('/create-account') ||
        url.includes('b2clogin.com') ||
        url.includes('b2cprejoinerprod') ||
        url.includes('combinedsigninandsignup') ||
        url.includes('mycareer.accenture.com');

      await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {});
      return await page.evaluate((isAuthUrl) => {
        const hasSignInContent = document.querySelector('[data-automation-id="signInContent"]') !== null;
        const hasCreateAccountBtn = document.querySelector('[data-automation-id="createAccountSubmitButton"]') !== null;
        const hasPasswordInput = document.querySelector('input[type="password"]') !== null;
        const hasAzureAuth = document.querySelector('#signInName, #logonIdentifier, #emailVerificationControl, input[name="Sign in name"], #claimVerificationServerError') !== null;
        const hasAuthForm = document.querySelector('form#localAccountForm, form#attributeVerification, form#api, #api') !== null;
        const bodyText = (document.body ? document.body.innerText : '').toLowerCase();
        const hasAuthKeywords = (
          (bodyText.includes('sign in') || bodyText.includes('log in') || bodyText.includes('create account') || bodyText.includes('create an account') || bodyText.includes('start application') || bodyText.includes('verification code') || bodyText.includes('verify your email')) &&
          (bodyText.includes('password') || bodyText.includes('email') || hasPasswordInput || hasAzureAuth)
        );
        return hasSignInContent || hasCreateAccountBtn || hasAzureAuth || hasAuthForm || (hasPasswordInput && hasAuthKeywords) || (isAuthUrl && (hasAuthKeywords || hasPasswordInput || hasAzureAuth || hasAuthForm));
      }, isAuthUrl).catch(() => false);
    } catch (e) {
      return false;
    }
  }

  /**
   * Handle ATS / Workday / Portal Account Creation or Sign In
   */
  async handleAccountGate(page, profile) {
    // 0. Check if landed on Google OAuth warning ("This browser or app may not be secure")
    let isGoogleBlocked = false;
    try {
      isGoogleBlocked = await page.evaluate(() => {
        const text = (document.body ? document.body.innerText : '').toLowerCase();
        return text.includes('this browser or app may not be secure') ||
               (window.location.hostname.includes('google.com') && text.includes('couldn\'t sign you in'));
      }).catch(() => false);
    } catch (e) {
      isGoogleBlocked = false;
    }

    if (isGoogleBlocked) {
      sessionStore.addSessionLog('⚠️ Google OAuth blocked automated sign-in ("This browser or app may not be secure"). Google restricts automated web drivers.', 'warn', 'ALERT');
      sessionStore.addSessionLog('Navigating back to employer portal for direct email/password login...', 'info', 'NAVIGATE');
      try {
        await page.goBack({ timeout: 6000 });
        await page.waitForTimeout(3000);
      } catch (e) {}
    }

    // 1. Accept cookie consent notice if visible
    const legalNoticeBtn = page.locator('[data-automation-id="legalNoticeAcceptButton"], button:has-text("Accept All"), button:has-text("Accept Cookies")').first();
    if (await legalNoticeBtn.isVisible().catch(() => false)) {
      await legalNoticeBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
    }

    let email = profile.credentials?.accountEmail || profile.personal?.email || '';
    let password = this.cachedPassword || profile.credentials?.defaultPassword;

    // Check what elements are present on the auth page (universal across all ATS portals)
    const createBtn = page.locator('[data-automation-id="createAccountSubmitButton"], button:has-text("Create Account"), button:has-text("Create an account"), button:has-text("Register"), button:has-text("Sign Up")').first();
    const emailInput = page.locator('[data-automation-id="email"] input, input[data-automation-id="email"], input#email, input#signInName, input[type="email"], input[name*="email" i], input[id*="email" i], input[placeholder*="email" i]').first();
    const passInput = page.locator('[data-automation-id="password"] input, input[data-automation-id="password"], input#newPassword, input#password, input[type="password"]').first();
    const verifyInput = page.locator('[data-automation-id="verifyPassword"] input, input[data-automation-id="verifyPassword"], input#reenterPassword, input[name*="confirm" i], input[name*="verify" i]').first();
    const termsCheck = page.locator('[data-automation-id="createAccountCheckbox"] input, input[data-automation-id="createAccountCheckbox"], input[type="checkbox"]').first();
    const signInLink = page.locator('[data-automation-id="signInLink"], a:has-text("Sign In"), button:has-text("Sign In"), a:has-text("Log In"), button:has-text("Log In")').first();
    const createAccountLink = page.locator('[data-automation-id="createAccountLink"], a#createAccount, a:has-text("Create Account"), button:has-text("Create Account"), a:has-text("Register"), a:has-text("Sign up now")').first();

    const isCreateAccountFormVisible = await createBtn.isVisible().catch(() => false);

    // Check if on Sign In screen vs Create Account screen
    const isAzureSignIn = await page.locator('#signInName, #logonIdentifier, input[name="Sign in name"]').first().isVisible().catch(() => false);
    const hasWorkdaySignIn = await page.locator('[data-automation-id="signInContent"], [data-automation-id="signInSubmitButton"]').first().isVisible().catch(() => false);
    const hasSignInBtn = await page.locator('button#next, [data-automation-id="signInSubmitButton"], button:has-text("Sign In"), button:has-text("Sign in"), button:has-text("Log In"), button:has-text("Login")').first().isVisible().catch(() => false);

    let requestedAction = (isAzureSignIn || hasWorkdaySignIn || (hasSignInBtn && !isCreateAccountFormVisible)) ? 'SIGN_IN' : 'CREATE_ACCOUNT';

    // 2. If password is not configured, ASK THE USER dynamically in the Web Dashboard
    if (!password) {
      const session = sessionStore.getActiveSession() || {};
      const isSignIn = requestedAction === 'SIGN_IN';
      sessionStore.updateSession({
        status: 'WAITING_FOR_AUTH',
        authDetails: {
          action: requestedAction,
          companyName: session.companyName || 'Employer Portal',
          email: email,
          reason: 'NEED_PASSWORD',
          title: isSignIn ? `Sign In to ${session.companyName || 'Employer Portal'}` : `Create Account on ${session.companyName || 'Employer Portal'}`,
          message: isSignIn
            ? `Please enter your password for ${email} to sign into ${session.companyName || 'the portal'} and proceed with your application:`
            : `An account does not exist yet for ${email}. Please enter the password you want the agent to use to create your account:`
        }
      });
      sessionStore.setCurrentAction(
        isSignIn ? '🔐 Password Required to Sign In' : '🔐 Password Required to Create Account',
        `Please enter your account password in the dashboard to authenticate on ${session.companyName || 'portal'}.`,
        2
      );
      sessionStore.addSessionLog(`🔐 AUTHENTICATION: Please enter your password for ${email} in the dashboard below to proceed with application.`, 'warn', 'ALERT');

      const userAuth = await this.waitForUserCredentials();
      password = userAuth.password;
      if (userAuth.email) email = userAuth.email;
      if (userAuth.action) requestedAction = userAuth.action;
      this.cachedPassword = password;
      if (userAuth.rememberPassword) {
        sessionStore.saveCredentials({ accountEmail: email, defaultPassword: password, savePasswords: true });
      }
    }

    // 3. Execution: If user chose to Sign In directly
    if (requestedAction === 'SIGN_IN') {
      sessionStore.addSessionLog(`Signing into portal with ${email}...`, 'agent', 'AUTOFILL');
      if (isCreateAccountFormVisible && await signInLink.isVisible().catch(() => false)) {
        await signInLink.click();
        await page.waitForTimeout(1500);
      }
      const loginEmail = page.locator('input#signInName, input#logonIdentifier, input[name="Sign in name"], [data-automation-id="userName"] input, [data-automation-id="email"] input, input[type="email"], input[name*="user" i], input[name*="email" i], input[type="text"]:not([name="website"])').first();
      const loginPass = page.locator('input#password, input[type="password"]').first();
      const signInBtn = page.locator('button#next, [data-automation-id="signInSubmitButton"], button:has-text("Sign In"), button:has-text("Sign in"), button:has-text("Log In"), button:has-text("Login")').first();

      if (await loginEmail.isVisible().catch(() => false)) {
        sessionStore.addSessionLog(`Autofilling account sign-in for: ${email}`, 'info', 'AUTOFILL');
        await loginEmail.fill(email);
        await loginPass.fill(password);
        await page.waitForTimeout(500);
        sessionStore.addSessionLog('Submitting sign-in to employer portal...', 'agent', 'NAVIGATE');
        await signInBtn.click();
        // Wait up to 25s for Azure B2C to authenticate and redirect back to the applicant portal
        try {
          await page.waitForURL(u => !u.href.includes('b2clogin.com'), { timeout: 25000 });
        } catch (e) {
          await page.waitForLoadState('domcontentloaded').catch(() => {});
        }
        await page.waitForTimeout(4000);
      }
    } else {
      // 4. Execution: Create Account flow
      if (!isCreateAccountFormVisible && await createAccountLink.isVisible().catch(() => false)) {
        sessionStore.addSessionLog('Switching to Create Account tab...', 'info', 'NAVIGATE');
        await createAccountLink.click();
        await page.waitForTimeout(1500);
      }

      if (await emailInput.isVisible().catch(() => false)) {
        sessionStore.addSessionLog(`Autofilling account registration with email: ${email}`, 'info', 'AUTOFILL');
        await emailInput.fill(email);
        if (await passInput.isVisible().catch(() => false)) {
          await passInput.fill(password);
        }
        if (await verifyInput.isVisible().catch(() => false)) {
          await verifyInput.fill(password);
        }
        if (await termsCheck.isVisible().catch(() => false)) {
          await termsCheck.check().catch(() => termsCheck.click());
        }

        await page.waitForTimeout(1000);
        sessionStore.addSessionLog('Submitting account registration to employer portal...', 'agent', 'AUTOFILL');
        if (await createBtn.isVisible().catch(() => false)) {
          await createBtn.click();
        } else {
          await page.keyboard.press('Enter');
        }
        await page.waitForTimeout(5000);

        // Check if account already exists
        const bodyText = await page.innerText('body').catch(() => '');
        if (bodyText.includes('already exists') || bodyText.includes('already have an account')) {
          sessionStore.addSessionLog(`Notice: Account already registered for ${email}. Switching to Sign In...`, 'info', 'INFO');
          if (await signInLink.isVisible().catch(() => false)) {
            await signInLink.click();
            await page.waitForTimeout(2000);
          }
          const loginEmail = page.locator('input#signInName, input#logonIdentifier, [data-automation-id="userName"] input, [data-automation-id="email"] input, input[type="text"]:not([name="website"])').first();
          const loginPass = page.locator('input#password, input[type="password"]').first();
          const signInBtn = page.locator('button#next, [data-automation-id="signInSubmitButton"], button:has-text("Sign In"), button:has-text("Sign in")').first();
          if (await loginEmail.isVisible().catch(() => false)) {
            await loginEmail.fill(email);
            await loginPass.fill(password);
            await signInBtn.click();
            await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
            await page.waitForTimeout(4500);
          }
        }
      }
    }

    // 5. Check if email verification code (OTP) or 2FA challenge is present
    const hasOtp = await page.evaluate(() => {
      const text = (document.body ? document.body.innerText : '').toLowerCase();
      const hasOtpEl = document.querySelector('#verificationCode, #emailVerificationControl, input[name*="code" i]') !== null;
      return hasOtpEl || text.includes('verification code') || text.includes('security code') || text.includes('enter the code') || text.includes('one-time passcode');
    });

    if (hasOtp) {
      sessionStore.updateSession({
        status: 'WAITING_FOR_AUTH',
        authDetails: {
          action: 'VERIFY_OTP',
          email: email,
          reason: 'OTP_REQUIRED',
          title: 'Verification Code Required',
          message: `Portal sent a verification code to ${email}. Please check your inbox and enter the code in the browser window, then click Continue.`
        }
      });
      sessionStore.setCurrentAction('🛑 Verification Code Required', `Enter the verification code sent to ${email} in the browser window.`, 2);
      sessionStore.addSessionLog(`📧 Verification code required: Sent to ${email}. Please enter the code in the browser window, then click Continue.`, 'warn', 'ALERT');
      return { requiresUserAction: true, reason: 'OTP_REQUIRED' };
    }

    // 6. Check if successfully advanced past auth screen
    const isStillAuth = await this.detectAuthGate(page);
    if (isStillAuth) {
      return { requiresUserAction: true, reason: 'MANUAL_SIGNIN' };
    }

    sessionStore.addSessionLog('🎉 Account created and authenticated successfully!', 'success', 'SUCCESS');
    return { success: true };
  }

  /**
   * Pause execution and wait for user to provide credentials via UI modal
   */
  waitForUserCredentials() {
    this.isWaitingForCredentials = true;
    return new Promise(resolve => {
      this.credentialsPromiseResolve = resolve;
    });
  }

  provideAuthCredentials({ email, password, action = 'CREATE_ACCOUNT', rememberPassword = true }) {
    if (this.isWaitingForCredentials && this.credentialsPromiseResolve) {
      this.isWaitingForCredentials = false;
      this.credentialsPromiseResolve({ email, password, action, rememberPassword });
      this.credentialsPromiseResolve = null;
      return true;
    }
    return false;
  }

  /**
   * Pause execution and wait for user to sign in or verify OTP in browser
   */
  waitForAuthResolution(page) {
    this.isPausedForAuth = true;
    return new Promise(resolve => {
      this.authPromiseResolve = resolve;

      // Automatically resolve if page navigates past the auth screen
      const poll = setInterval(async () => {
        try {
          const isStillAuth = await this.detectAuthGate(page);
          if (!isStillAuth) {
            clearInterval(poll);
            this.resumeAuth();
          }
        } catch (e) {
          clearInterval(poll);
        }
      }, 2500);
    });
  }

  resumeAuth() {
    if (this.isPausedForAuth && this.authPromiseResolve) {
      this.isPausedForAuth = false;
      this.authPromiseResolve(true);
      this.authPromiseResolve = null;
      return true;
    }
    return false;
  }

  /**
   * Pause execution and wait for user to click "Approve & Submit" in UI
   */
  waitForUserApproval() {
    this.isPausedForReview = true;
    return new Promise(resolve => {
      this.reviewPromiseResolve = resolve;
    });
  }

  approveSubmission() {
    if (this.isPausedForReview && this.reviewPromiseResolve) {
      this.isPausedForReview = false;
      this.reviewPromiseResolve(true);
      this.reviewPromiseResolve = null;
      return true;
    }
    return false;
  }

  /**
   * User Pause & Resume Controls
   */
  pauseSession() {
    if (this.isUserPaused) return false;
    this.isUserPaused = true;
    sessionStore.updateSession({ status: 'PAUSED' });
    sessionStore.setCurrentAction('⏸️ Session Paused', 'Application paused by user. Click "Resume" to continue.', null);
    sessionStore.addSessionLog('⏸️ Application session paused by user.', 'warn', 'PAUSE');
    return true;
  }

  resumeSession() {
    if (!this.isUserPaused) return false;
    this.isUserPaused = false;
    if (this.userPauseResolve) {
      this.userPauseResolve();
      this.userPauseResolve = null;
    }
    sessionStore.updateSession({ status: 'FILLING' });
    sessionStore.setCurrentAction('Resuming Application', 'Continuing autonomous execution...', null);
    sessionStore.addSessionLog('▶️ Application session resumed by user.', 'success', 'RESUME');
    return true;
  }

  /**
   * User Cancel & Abort Session Control
   */
  async cancelSession() {
    this.isCancelled = true;
    this.isUserPaused = false;

    if (this.userPauseResolve) {
      this.userPauseResolve();
      this.userPauseResolve = null;
    }
    if (this.reviewPromiseResolve) {
      this.reviewPromiseResolve(false);
      this.reviewPromiseResolve = null;
    }
    if (this.authPromiseResolve) {
      this.authPromiseResolve();
      this.authPromiseResolve = null;
    }
    if (this.credentialsPromiseResolve) {
      this.credentialsPromiseResolve();
      this.credentialsPromiseResolve = null;
    }

    sessionStore.updateSession({ status: 'CANCELLED' });
    sessionStore.setCurrentAction('⏹️ Session Cancelled', 'Application aborted by user. You can start a new application anytime.', 1);
    sessionStore.addSessionLog('⏹️ Application session cancelled and stopped by user.', 'warn', 'CANCEL');

    try {
      await browserController.close();
    } catch (e) {}

    return true;
  }

  /**
   * Check pause or cancellation signals between steps
   */
  async checkControlSignals(page) {
    if (this.isCancelled) {
      throw new Error('SESSION_CANCELLED_BY_USER');
    }
    if (this.isUserPaused) {
      await new Promise(resolve => {
        this.userPauseResolve = resolve;
      });
      if (this.isCancelled) {
        throw new Error('SESSION_CANCELLED_BY_USER');
      }
    }
  }

  /**
   * Wait for user to solve CAPTCHA in browser window
   */
  async waitForCaptchaResolution(page) {
    let resolved = false;
    let attempts = 0;
    while (!resolved && attempts < 60) {
      await page.waitForTimeout(2000);
      const isCaptchaStillThere = await browserController.checkForCaptcha();
      if (!isCaptchaStillThere) {
        resolved = true;
        break;
      }
      attempts++;
      await this.checkControlSignals(page);
    }
    if (!resolved) throw new Error('The portal is still waiting for human verification.');
  }

  generateFriendlyError(err, jobUrl) {
    const rawMsg = err.message || String(err);
    let title = 'Application Process Interrupted';
    let message = rawMsg.split('\n')[0];
    let suggestion = 'Please verify the job URL or select an active hiring company from the radar.';
    let code = 'EXECUTION_ERROR';

    if (rawMsg.includes('ERR_NAME_NOT_RESOLVED')) {
      title = 'Career Portal URL Unreachable (DNS Error)';
      message = `Cannot resolve the domain for "${jobUrl}". The link may be broken, expired, or blocked in your region.`;
      suggestion = 'Check the URL for typos, or browse active hiring companies in the Autonomous Job Discovery Radar.';
      code = 'DNS_UNRESOLVED';
    } else if (rawMsg.includes('Timeout') && rawMsg.includes('click')) {
      title = 'Form Element Timeout';
      message = 'The automated browser timed out (15s) while attempting to click a page element. (Note: This is an internal browser navigation timeout on the website, NOT waiting for user review approval.)';
      suggestion = 'The website layout may have changed, or this may be a search directory rather than an active application link. Try providing a direct job vacancy link or check the live browser.';
      code = 'ELEMENT_TIMEOUT';
    } else if (rawMsg.includes('No Gemini API keys')) {
      title = 'Gemini API Key Required';
      message = 'No active API key in pool to answer screener questions with AI.';
      suggestion = 'Open the "API Key Failover Pool" tab and paste your Gemini API key.';
      code = 'MISSING_API_KEY';
    } else if (rawMsg.includes('CAPTCHA')) {
      title = 'CAPTCHA Challenge Timeout';
      message = 'Cloudflare or reCAPTCHA verification was presented on the website and needed to be solved.';
      suggestion = 'Keep the browser window in view and solve any bot tests when prompted.';
      code = 'CAPTCHA_BLOCKED';
    } else if (rawMsg.includes('net::ERR_CONNECTION_REFUSED') || rawMsg.includes('net::ERR_TIMED_OUT')) {
      title = 'Target Website Not Responding';
      message = 'The employer website took too long to respond or refused the connection.';
      suggestion = 'Open the link in your regular browser to verify if the company website is online.';
      code = 'CONNECTION_TIMEOUT';
    }

    return {
      title,
      message,
      suggestion,
      code,
      technicalDetails: rawMsg
    };
  }
}

const applicationOrchestrator = new ApplicationOrchestrator();
module.exports = { applicationOrchestrator, ApplicationOrchestrator };

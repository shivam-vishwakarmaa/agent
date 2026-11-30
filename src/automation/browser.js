/**
 * Stealth Playwright Browser Controller
 * Bypasses bot detection, manages persistent sessions, handles dynamic single-page apps,
 * and provides screenshot capture and CAPTCHA detection.
 */

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { DomMinifier } = require('../parsers/domMinifier');
const { queryNormalizer } = require('../ai/queryNormalizer');

class BrowserController {
  constructor() {
    this.browser = null;
    this.context = null;
    this.page = null;
    this.isHeadless = process.env.HEADLESS === 'true';
    this.screenshotsDir = path.join(__dirname, '../../screenshots');
    this.userDataDir = path.join(__dirname, '../../data/browser_profile');
    this.ensureDirs();
  }

  ensureDirs() {
    if (!fs.existsSync(this.screenshotsDir)) fs.mkdirSync(this.screenshotsDir, { recursive: true });
    if (!fs.existsSync(this.userDataDir)) fs.mkdirSync(this.userDataDir, { recursive: true });
  }

  setHeadless(val) {
    this.isHeadless = Boolean(val);
  }

  /**
   * Normalize and sanitize job/careers URLs universally for ANY company
   */
  normalizeUrl(rawUrl) {
    if (!rawUrl) return '';
    let trimmed = rawUrl.trim();
    // Extract first valid http/https URL if prompt text was pasted along with URL
    const urlMatch = trimmed.match(/(https?:\/\/[^\s"'<>]+)/i);
    let url = urlMatch ? urlMatch[1] : trimmed;
    if (!/^https?:\/\//i.test(url)) {
      url = 'https://' + url;
    }
    // Remove accidental trailing brackets, semicolons, quotes or punctuation
    url = url.replace(/[\s\)\],;>"']+$/, '');
    return url;
  }

  /**
   * Initialize or reuse browser instance
   */
  async init() {
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }

    console.log(`[Browser] Launching browser (headless: ${this.isHeadless})...`);
    const edge = process.platform === 'win32' && path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
    const executablePath = edge && !fs.existsSync(chromium.executablePath()) && fs.existsSync(edge) ? edge : undefined;
    const launchArgs = [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-infobars',
      '--disable-http2',
      '--disable-dev-shm-usage',
      '--disable-features=IsolateOrigins,site-per-process',
      '--window-size=1440,900'
    ];

    try {
      this.context = await chromium.launchPersistentContext(this.userDataDir, {
        headless: this.isHeadless, executablePath,
        viewport: { width: 1440, height: 900 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        args: launchArgs
      });
    } catch (err) {
      if (err.message.includes('ProcessSingleton') || err.message.includes('lock') || err.message.includes('Lock file')) {
        console.warn('[Browser] Profile directory locked by another process. Launching clean isolated session...');
        this.browser = await chromium.launch({
          headless: this.isHeadless, executablePath,
          args: launchArgs
        });
        this.context = await this.browser.newContext({
          viewport: { width: 1440, height: 900 },
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
        });
      } else {
        throw err;
      }
    }

    // Stealth script injection to hide automation signatures
    await this.context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
      window.chrome = { runtime: {} };
    });

    // Automatically track and attach to new tabs / popups
    this.context.on('page', async (newPage) => {
      console.log(`[Browser] New popup tab opened: ${newPage.url()}`);
      this.page = newPage;
      newPage.setDefaultTimeout(30000);
      newPage.setDefaultNavigationTimeout(45000);
      try {
        await newPage.waitForLoadState('domcontentloaded');
      } catch (e) {}
    });

    const pages = this.context.pages();
    this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
    
    // Set realistic timeouts
    this.page.setDefaultTimeout(30000);
    this.page.setDefaultNavigationTimeout(45000);

    return this.page;
  }

  /**
   * Navigate to target job URL
   */
  async navigateTo(rawUrl) {
    await this.init();
    const url = this.normalizeUrl(rawUrl);
    console.log(`[Browser] Navigating to: ${url}`);
    
    try {
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
      // Allow dynamic single page applications (React/Vue/Workday) to render
      await this.page.locator('body').waitFor({ state: 'attached' });
      return this.page;
    } catch (err) {
      console.error(`[Browser] Navigation error: ${err.message}`);
      if (err.message.includes('ERR_NAME_NOT_RESOLVED')) {
        throw new Error(`Domain not found (DNS error). The web address "${url}" could not be reached. Please check the URL or use "Crawl Open Jobs" from the Discovery Radar.`);
      }
      if (err.message.includes('ERR_CONNECTION_REFUSED')) {
        throw new Error(`Connection refused by server at "${url}". The career portal may be temporarily down.`);
      }
      throw err;
    }
  }

  /**
   * Clear persistent cookies and storage to reset stuck identity sessions
   */
  async clearSessionCookies() {
    try {
      if (this.context) {
        await this.context.clearCookies().catch(() => {});
      }
      if (this.page && !this.page.isClosed()) {
        await this.page.evaluate(() => {
          try {
            localStorage.clear();
            sessionStorage.clear();
          } catch (e) {}
        }).catch(() => {});
      }
      console.log('[Browser] Cleared cookies and web storage.');
      return true;
    } catch (err) {
      console.warn('[Browser] Error clearing session cookies:', err.message);
      return false;
    }
  }

  /**
   * Complete reset of the browser instance and context
   */
  async resetBrowser() {
    try {
      if (this.page && !this.page.isClosed()) {
        await this.page.close().catch(() => {});
      }
      if (this.context) {
        await this.context.clearCookies().catch(() => {});
        await this.context.close().catch(() => {});
      }
      if (this.browser) {
        await this.browser.close().catch(() => {});
      }
    } catch (e) {}
    this.page = null;
    this.context = null;
    this.browser = null;
    console.log('[Browser] Browser instance and context reset.');
  }

  /**
   * Detect if CAPTCHA or Cloudflare protection is active
   */
  async checkForCaptcha() {
    if (!this.page) return false;
    return await this.page.evaluate(() => {
      const hasCloudflare = document.title.includes('Just a moment...') || 
                            document.querySelector('#challenge-stage') !== null ||
                            Boolean(document.body && document.body.innerText.includes('Verify you are human'));
      const hasRecaptcha = document.querySelector('iframe[src*="recaptcha"], .g-recaptcha, iframe[src*="hcaptcha"]') !== null;
      return hasCloudflare || hasRecaptcha;
    });
  }

  /**
   * Deeply scans a career portal: searches keywords, scrolls, and extracts actual job listings & links from the DOM
   */
  async scanCareerPortal(rawCareersUrl, roleQuery = '') {
    await this.init();
    const careersUrl = this.normalizeUrl(rawCareersUrl);
    console.log(`[Browser] Scanning career portal: ${careersUrl} for "${roleQuery}"`);
    try {
      await this.page.goto(careersUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (err) {
      if (err.message.includes('ERR_NAME_NOT_RESOLVED')) {
        throw new Error(`Domain not found (DNS error). Could not reach "${careersUrl}".`);
      }
      throw err;
    }
    await this.page.waitForTimeout(3000);

    // Step 1: Look for search input and search for the role query if provided
    if (roleQuery && roleQuery.trim().length > 0) {
      // Auto-correct spelling/typos before typing into search bar (e.g. "softwaer enginer" -> "software engineer")
      const { corrected, hasCorrection } = queryNormalizer.normalizeQuery(roleQuery);
      const queryToSearch = corrected || roleQuery.trim();

      try {
        const searchInput = this.page.locator('input[type="search"], input[name*="search" i], input[name*="keyword" i], input[name*="query" i], input[placeholder*="search" i], input[placeholder*="job" i], input[placeholder*="role" i], input[placeholder*="title" i], [aria-label*="search" i]').first();
        if (await searchInput.count() > 0) {
          if (hasCorrection) {
            console.log(`[Browser] Corrected typo: "${roleQuery}" ➔ "${queryToSearch}" for portal search.`);
          }
          console.log(`[Browser] Found career search bar. Typing "${queryToSearch}"...`);
          await searchInput.click();
          await searchInput.fill('');
          await searchInput.fill(queryToSearch);
          await this.page.keyboard.press('Enter');
          await this.page.waitForTimeout(3500);
        }
      } catch (e) {
        console.log('[Browser] No active search bar found or search error, proceeding with page scan...');
      }
    }

    // Step 2: Scroll down to trigger lazy loading and dynamic list rendering
    try {
      for (let i = 0; i < 3; i++) {
        await this.page.evaluate(() => window.scrollBy(0, 800));
        await this.page.waitForTimeout(800);
      }
    } catch (e) {}

    // Step 3: Extract actual job cards, links, titles, and locations from DOM
    const extractedJobs = await this.page.evaluate(() => {
      const results = [];
      const seenUrls = new Set();

      // Priority 1: Elements with job link patterns
      const jobLinkPatterns = [
        '/job/', '/jobs/', '/position/', '/positions/', '/opening/', '/openings/',
        '/careers/jobdetails', 'jobdetails?id=', 'gh_jid=', 'lever.co/', 'greenhouse.io/',
        'myworkdayjobs.com/', 'ashbyhq.com/', 'smartrecruiters.com/'
      ];

      const blacklistTitles = [
        'careers home', 'privacy statement', 'privacy policy', 'cookie settings',
        'terms of use', 'site map', 'accessibility', 'contact us', 'learn more',
        'apply now', 'view details', 'search jobs', 'read more', 'click here',
        'about us', 'about accenture', 'life at accenture', 'join us', 'view job',
        'see more', 'back to search', 'job alerts', 'access application', 'access application form',
        'sign in', 'log in', 'login', 'create account', 'register', 'sign in to apply',
        'my applications', 'saved jobs', 'view profile', 'apply', 'view application status'
      ];

      const allLinks = Array.from(document.querySelectorAll('a[href]'));

      for (const a of allLinks) {
        const href = a.href;
        if (!href || href.startsWith('javascript:') || href.includes('#')) continue;
        if (seenUrls.has(href)) continue;

        const isJobUrl = jobLinkPatterns.some(pat => href.toLowerCase().includes(pat));
        const isJobAttr = (a.getAttribute('data-qa') || '').toLowerCase().includes('job') ||
                          (a.getAttribute('data-automation-id') || '').toLowerCase().includes('job') ||
                          (a.className || '').toLowerCase().includes('job-link');

        if (isJobUrl || isJobAttr) {
          const container = a.closest('article, li, tr, [class*="card"], [class*="item"], [class*="listing"], [class*="row"]') || a;

          // Find specific heading or title element inside container
          const headingEl = container.querySelector('h1, h2, h3, h4, [class*="title" i], [class*="role" i], [class*="jobName" i], [data-qa*="title" i]');
          let rawTitle = headingEl ? headingEl.innerText : a.innerText;
          if (!rawTitle || rawTitle.trim().length < 4) {
            rawTitle = a.getAttribute('aria-label') || '';
          }
          if (!rawTitle || rawTitle.trim().length < 4) {
            try {
              const parsedUrl = new URL(href);
              const urlTitle = parsedUrl.searchParams.get('title') || parsedUrl.searchParams.get('jobTitle');
              if (urlTitle) rawTitle = decodeURIComponent(urlTitle.replace(/\+/g, ' '));
            } catch(e) {}
          }
          const cleanTitle = (rawTitle || '').replace(/\s+/g, ' ').trim();

          if (!cleanTitle || cleanTitle.length < 4 || cleanTitle.length > 130) continue;
          if (blacklistTitles.some(bl => cleanTitle.toLowerCase() === bl || cleanTitle.toLowerCase().includes('cookie') || cleanTitle.toLowerCase().includes('privacy'))) continue;

          // Find location
          let location = '';
          const locEl = container.querySelector('[class*="location" i], [class*="city" i], [data-automation-id*="location" i]');
          if (locEl) location = locEl.innerText.trim();

          seenUrls.add(href);
          results.push({
            title: cleanTitle,
            url: href,
            location,
            snippet: container.innerText.substring(0, 350).replace(/\s+/g, ' ').trim()
          });
        }
      }

      // Priority 2: Structured job cards if links didn't match
      if (results.length === 0) {
        const jobCards = Array.from(document.querySelectorAll('[data-qa="job"], [data-automation-id*="job"], [class*="job-listing"], [class*="job-card"], [class*="career-item"], .rad-card, article'));
        for (const card of jobCards) {
          const titleEl = card.querySelector('h1, h2, h3, h4, [class*="title" i]') || card;
          const linkEl = card.querySelector('a[href]') || (card.tagName.toLowerCase() === 'a' ? card : null);
          const rawTitle = titleEl.innerText.trim().replace(/\s+/g, ' ');
          const href = linkEl ? linkEl.href : window.location.href;

          if (rawTitle && rawTitle.length >= 4 && !seenUrls.has(href)) {
            if (blacklistTitles.some(bl => rawTitle.toLowerCase().includes(bl))) continue;
            seenUrls.add(href);
            results.push({
              title: rawTitle,
              url: href,
              location: card.querySelector('[class*="location" i]')?.innerText.trim() || '',
              snippet: card.innerText.substring(0, 350).replace(/\s+/g, ' ').trim()
            });
          }
        }
      }

      return results.slice(0, 30);
    });

    console.log(`[Browser] Extracted ${extractedJobs.length} real job openings from DOM.`);
    return extractedJobs;
  }

  /**
   * Extract minified interactive form elements
   */
  async extractMinifiedForm() {
    if (!this.page) throw new Error('Browser is not open');
    const extractFn = DomMinifier.getExtractionScript();
    const result = await this.page.evaluate(extractFn);
    return result;
  }

  /**
   * Capture a full-page or viewport screenshot for verification report
   */
  async captureScreenshot(filenamePrefix = 'form_step') {
    if (!this.page) return null;
    const filename = `${filenamePrefix}_${Date.now()}.png`;
    const filepath = path.join(this.screenshotsDir, filename);
    await this.page.screenshot({ path: filepath, fullPage: false });
    const sizeBytes = fs.existsSync(filepath) ? fs.statSync(filepath).size : 0;
    return { filename, filepath, sizeBytes };
  }

  /**
   * Purge all captured screenshots from disk
   */
  purgeScreenshots() {
    try {
      if (!fs.existsSync(this.screenshotsDir)) return 0;
      const files = fs.readdirSync(this.screenshotsDir);
      let count = 0;
      for (const file of files) {
        if (file.endsWith('.png') || file.endsWith('.jpg') || file.endsWith('.jpeg')) {
          fs.unlinkSync(path.join(this.screenshotsDir, file));
          count++;
        }
      }
      return count;
    } catch (e) {
      console.error('[BrowserController] Error purging screenshots:', e);
      return 0;
    }
  }

  /**
   * Close browser
   */
  async close() {
    if (this.context) {
      await this.context.close();
      this.context = null;
      this.page = null;
      this.browser = null;
    }
  }
}

const browserController = new BrowserController();
module.exports = { browserController, BrowserController };

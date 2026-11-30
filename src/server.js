/**
 * AI Job Agent - Express API Server & Web Controller
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');

const { apiPool } = require('./config/apiPool');
const { sessionStore } = require('./state/sessionStore');
const { resumeParser } = require('./parsers/resumeParser');
const { applicationOrchestrator } = require('./automation/applicationOrchestrator');
const { jobMatcher, graduationYear } = require('./ai/jobMatcher');
const { discoverOpenings } = require('./ai/jobFinder');
const { queryNormalizer } = require('./ai/queryNormalizer');
const { browserController } = require('./automation/browser');

const app = express();
let scanningPortal = false;
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/screenshots', express.static(path.join(__dirname, '../screenshots')));

// Configure Multer for resume uploads
const uploadDir = path.join(__dirname, '../data/resumes');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, `resume_${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '')}`)
});
const upload = multer({ storage });

// ==================== Profile & Multi-Resume Endpoints ====================

app.get('/api/profile', (req, res) => {
  res.json(sessionStore.getProfile());
});

app.post('/api/profile', (req, res) => {
  const year = req.body.preferences?.graduationYear;
  if (year && !/^20\d{2}$/.test(String(year))) return res.status(400).json({ error: 'Enter a four-digit graduation year.' });
  const profile = sessionStore.getProfile();
  const updates = { ...req.body };
  for (const key of ['personal', 'preferences', 'credentials']) {
    if (updates[key]) updates[key] = { ...profile[key], ...updates[key] };
  }
  if (updates.personal?.fullName && updates.personal.fullName !== profile.personal?.fullName) {
    const [first, ...last] = updates.personal.fullName.trim().split(/\s+/);
    Object.assign(updates.personal, { firstName: first, lastName: last.join(' ') });
  }
  const updated = sessionStore.saveProfile(updates);
  res.json({ success: true, profile: updated });
});

app.get('/api/resumes', (req, res) => {
  const profile = sessionStore.getProfile();
  res.json({
    resumes: profile.resumes || [],
    activeResumeId: profile.activeResumeId
  });
});

app.post('/api/resumes/:id/activate', (req, res) => {
  const updated = sessionStore.setActiveResume(req.params.id);
  if (!updated) return res.status(404).json({ error: 'Resume not found' });
  res.json({ success: true, activeResume: updated, profile: sessionStore.getProfile() });
});

app.delete('/api/resumes/:id', (req, res) => {
  const success = sessionStore.deleteResume(req.params.id);
  res.json({ success, profile: sessionStore.getProfile() });
});

app.post('/api/resume/upload', upload.single('resume'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No resume PDF uploaded' });
  }

  try {
    const filePath = req.file.path;
    const parsed = await resumeParser.parsePdf(filePath);

    // Add resume to multi-resume store with duplicate check
    const addResult = sessionStore.addResume({
      originalName: req.file.originalname,
      fileName: req.file.filename,
      filePath,
      rawText: parsed.rawText,
      summary: parsed.summary,
      education: parsed.education,
      experience: parsed.experience,
      projects: parsed.projects,
      skills: parsed.skills,
      certifications: parsed.certifications
    });

    // Also update personal contact data in profile
    const currentProfile = sessionStore.getProfile();
    const updatedPersonal = {
      ...currentProfile.personal,
      fullName: parsed.personal?.fullName || currentProfile.personal.fullName,
      firstName: parsed.personal?.firstName || currentProfile.personal.firstName,
      lastName: parsed.personal?.lastName || currentProfile.personal.lastName,
      email: parsed.personal?.email || currentProfile.personal.email,
      phone: parsed.personal?.phone || currentProfile.personal.phone,
      linkedinUrl: parsed.personal?.linkedinUrl || currentProfile.personal.linkedinUrl,
      githubUrl: parsed.personal?.githubUrl || currentProfile.personal.githubUrl,
      portfolioUrl: parsed.personal?.portfolioUrl || currentProfile.personal.portfolioUrl,
      currentCity: parsed.personal?.currentCity || currentProfile.personal.currentCity
    };

    sessionStore.saveProfile({ personal: updatedPersonal });

    res.json({
      success: true,
      isDuplicate: addResult.isDuplicate,
      message: addResult.isDuplicate 
        ? `"${req.file.originalname}" was already uploaded. Set as current active resume.` 
        : `"${req.file.originalname}" uploaded and parsed successfully.`,
      profile: sessionStore.getProfile()
    });
  } catch (err) {
    console.error('[Server] Resume parse error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== API Key Pool Endpoints ====================

app.get('/api/keys', (req, res) => {
  res.json({
    keys: apiPool.getStatus(),
    activeCount: apiPool.keys.length
  });
});

app.post('/api/keys', (req, res) => {
  const { key, keys } = req.body;
  const input = keys || key;
  if (!input) return res.status(400).json({ error: 'At least one API key is required' });

  // Supports single key or batch pasting
  const added = apiPool.addBatchKeys(input);
  res.json({ success: true, countAdded: added.length, keys: apiPool.getStatus() });
});

app.delete('/api/keys/:id', (req, res) => {
  apiPool.removeKey(req.params.id);
  res.json({ success: true, keys: apiPool.getStatus() });
});

// ==================== Application Session Endpoints ====================

app.get('/api/session/active', (req, res) => {
  const session = sessionStore.getActiveSession();
  res.json(session || {
    status: 'IDLE',
    currentAction: 'Agent Ready',
    currentActionDetail: 'Enter a job or career portal URL and click "Launch Application Agent" to start.',
    pipelineStep: 1,
    logs: []
  });
});

app.post('/api/apply/start', async (req, res) => {
  const { jobUrl, companyName, jobTitle, mode, jobDescription } = req.body;
  if (!jobUrl) return res.status(400).json({ error: 'Job URL is required' });

  if (scanningPortal || applicationOrchestrator.running) return res.status(409).json({ error: 'An application is already running.' });
  if (mode && !['review','auto','autopilot'].includes(mode)) return res.status(400).json({ error: 'Unknown mode.' });
  // Start execution in background so client gets instant response
  applicationOrchestrator.runApplication(
    jobUrl,
    companyName || '',
    jobTitle || '',
    mode || 'review', String(jobDescription || '').slice(0, 60000)
  ).catch(err => {
    console.error('[Server] Background application failed:', err.message);
  });

  res.json({ success: true, message: 'Application process launched' });
});

app.get('/api/session/:id/resume', (req, res) => {
  const session = sessionStore.getActiveSession();
  if (req.params.id !== session?.id || !session?.tailoredResumeUrl || !/^job_\d+_[a-z0-9]+$/.test(req.params.id)) return res.sendStatus(404);
  res.sendFile(path.join(uploadDir, 'tailored', req.params.id + '.pdf'));
});

app.post('/api/session/approve', (req, res) => {
  const approved = applicationOrchestrator.approveSubmission();
  res.json({ success: approved, message: approved ? 'Approved for final submission' : 'No pending review found' });
});

app.post('/api/session/pause', (req, res) => {
  const paused = applicationOrchestrator.pauseSession();
  res.json({ success: paused, message: paused ? 'Application session paused' : 'Session not actively running' });
});

app.post('/api/session/resume', (req, res) => {
  const resumed = applicationOrchestrator.resumeSession();
  res.json({ success: resumed, message: resumed ? 'Application session resumed' : 'Session is not paused' });
});

app.post('/api/session/cancel', async (req, res) => {
  const cancelled = await applicationOrchestrator.cancelSession();
  res.json({ success: cancelled, message: 'Application session cancelled and stopped' });
});

app.post('/api/session/reset-browser', async (req, res) => {
  await browserController.clearSessionCookies();
  await browserController.resetBrowser();
  res.json({ success: true, message: 'Browser session cookies and storage reset successfully' });
});

app.post('/api/session/resume-auth', (req, res) => {
  const resumed = applicationOrchestrator.resumeAuth();
  res.json({ success: resumed, message: resumed ? 'Resumed application execution' : 'Not waiting for authentication' });
});

app.post('/api/session/provide-auth-credentials', (req, res) => {
  const { email, password, action, rememberPassword } = req.body;
  if (!password) {
    return res.status(400).json({ error: 'Password is required' });
  }

  const handled = applicationOrchestrator.provideAuthCredentials({
    email,
    password,
    action: action || 'CREATE_ACCOUNT',
    rememberPassword: rememberPassword !== false
  });

  res.json({
    success: handled,
    message: handled ? 'Credentials submitted to active session' : 'Session not currently waiting for credentials'
  });
});

app.get('/api/credentials', (req, res) => {
  res.json(sessionStore.getCredentials());
});

app.post('/api/credentials', (req, res) => {
  const { accountEmail, defaultPassword, savePasswords } = req.body;
  const updated = sessionStore.saveCredentials({ accountEmail, defaultPassword, savePasswords });
  res.json({ success: true, credentials: updated });
});

// ==================== Screenshot Proof & Storage Endpoints ====================

app.get('/api/screenshots', (req, res) => {
  const screenshotsDir = path.join(__dirname, '../screenshots');
  const session = sessionStore.getActiveSession();
  const sessionSnapshots = session?.snapshots || [];

  try {
    if (!fs.existsSync(screenshotsDir)) {
      return res.json({ screenshots: [], totalCount: 0 });
    }

    const files = fs.readdirSync(screenshotsDir)
      .filter(f => f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg'));

    // Map each file with rich metadata (matching session snapshot if available)
    const list = files.map(file => {
      const filePath = path.join(screenshotsDir, file);
      const stat = fs.statSync(filePath);
      const matched = sessionSnapshots.find(s => s.filename === file);

      let defaultTitle = 'Step Snapshot';
      if (file.startsWith('step_')) defaultTitle = `Step ${file.split('_')[1] || 1} Proof`;
      else if (file.includes('auth')) defaultTitle = 'Account Authentication';
      else if (file.includes('submission')) defaultTitle = 'Submission Confirmation';
      else if (file.includes('review')) defaultTitle = 'Application Review';

      return {
        filename: file,
        url: `/screenshots/${file}`,
        title: matched?.title || defaultTitle,
        action: matched?.action || 'Automated execution preview captured by agent',
        category: matched?.category || 'SNAPSHOT',
        step: matched?.step || null,
        fieldsCount: matched?.fieldsCount || 0,
        sizeBytes: stat.size,
        timestamp: matched?.timestamp || new Date(stat.mtimeMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        createdAt: stat.mtimeMs
      };
    });

    // Sort newest first
    list.sort((a, b) => b.createdAt - a.createdAt);
    res.json({ screenshots: list, totalCount: list.length });
  } catch (err) {
    console.error('[Server] Error reading screenshots:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/screenshots/purge', (req, res) => {
  try {
    const deletedCount = browserController.purgeScreenshots();
    sessionStore.purgeSessionSnapshots();
    res.json({
      success: true,
      deletedCount,
      message: `Cleared ${deletedCount} proof screenshot(s) from storage.`
    });
  } catch (err) {
    console.error('[Server] Error purging screenshots:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== Autonomous Role Discovery Endpoints ====================

/**
 * Autonomous Job Radar: Discovers top recruiting companies in India for candidate role
 */
app.post('/api/jobs/discover', async (req, res) => {
  const { targetRole, location } = req.body;
  const profile = sessionStore.getProfile();
  const rawRole = targetRole || profile.preferences?.preferredRoles?.[0] || 'Software Engineer';
  const roleMeta = queryNormalizer.normalizeQuery(rawRole);
  const prefs = { ...profile.preferences, targetRegion: location?.trim() || profile.preferences?.targetRegion || '',
    graduationYear: graduationYear(profile), preferredRoles: [roleMeta.corrected] };
  try {
    const { postings, sources, failedSources } = await discoverOpenings();
    const jobs = jobMatcher.matchRolesFromPage(postings, prefs, profile.resume?.skills);

    res.json({
      success: true,
      queryUsed: roleMeta.corrected,
      hasTypoCorrection: roleMeta.hasCorrection,
      originalQuery: roleMeta.original,
      expandedRoles: queryNormalizer.getExpandedRoles(roleMeta.corrected),
      jobs, sources, failedSources, graduationYear: prefs.graduationYear, region: prefs.targetRegion
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Deep scan of a specific company career portal URL
 */
app.post('/api/jobs/search-roles', async (req, res) => {
  const { careersUrl, rolePreference } = req.body;
  if (!careersUrl) return res.status(400).json({ error: 'Careers URL is required' });
  if (scanningPortal || applicationOrchestrator.running) return res.status(409).json({ error: 'The browser is busy with another application or scan.' });
  scanningPortal = true;

  try {
    const profile = sessionStore.getProfile();
    const rawQuery = rolePreference || profile.preferences?.preferredRoles?.[0] || 'Software Engineer';
    const queryMeta = queryNormalizer.normalizeQuery(rawQuery);

    // Real interactive browser crawl of the company career page using corrected query
    const scrapedJobs = await browserController.scanCareerPortal(careersUrl, queryMeta.corrected);

    // Real match scoring using candidate's actual resume skills & semantic role taxonomy
    const scoredJobs = jobMatcher.matchRolesFromPage(
      scrapedJobs,
      { ...(profile.preferences || {}), graduationYear: graduationYear(profile), targetRegion: req.body.location?.trim() || profile.preferences?.targetRegion, preferredRoles: [queryMeta.corrected] },
      profile.resume?.skills || {}
    );

    res.json({
      success: true,
      count: scoredJobs.length,
      queryUsed: queryMeta.corrected,
      hasTypoCorrection: queryMeta.hasCorrection,
      originalQuery: queryMeta.original,
      expandedRoles: queryNormalizer.getExpandedRoles(queryMeta.corrected),
      jobs: scoredJobs
    });
  } catch (err) {
    console.error('[Server] Job scan error:', err);
    res.status(500).json({ error: err.message });
  } finally { scanningPortal = false; }
});

// Start Server
app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 AI Job Search & Auto-Application Agent is running!`);
  console.log(`📍 Web Dashboard: http://localhost:${PORT}`);
  console.log(`🔑 Configured API Keys: ${apiPool.keys.length}`);
  console.log(`======================================================\n`);
});

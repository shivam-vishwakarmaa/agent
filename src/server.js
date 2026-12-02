/**
 * AI Job Agent - Express API Server & Web Controller
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');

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

// ==================== Local Auth & Session Endpoints ====================

const USERS_FILE = path.join(__dirname, '../data/users.json');
const AUTH_SESSIONS_FILE = path.join(__dirname, '../data/auth_sessions.json');

function readJsonFile(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (e) {}
  return fallback;
}

function writeJsonFile(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, key] = String(storedHash || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    targetRole: user.targetRole || '',
    graduationYear: user.graduationYear || '',
    createdAt: user.createdAt
  };
}

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

app.post('/api/auth/signup', (req, res) => {
  const { fullName, email, password, targetRole, graduationYear: gradYear } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(fullName || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Full name is required.' });
  if (!cleanEmail || !cleanEmail.includes('@')) return res.status(400).json({ error: 'Valid email is required.' });
  if (!password || String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const users = readJsonFile(USERS_FILE, []);
  if (users.some(u => u.email === cleanEmail)) {
    return res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
  }

  const user = {
    id: `usr_${Date.now()}`,
    fullName: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(password),
    targetRole: String(targetRole || '').trim(),
    graduationYear: String(gradYear || '').trim(),
    createdAt: new Date().toISOString()
  };
  users.push(user);
  writeJsonFile(USERS_FILE, users);

  // Sync useful defaults into profile if empty
  const profile = sessionStore.getProfile();
  const [first, ...last] = cleanName.split(/\s+/);
  const personalUpdates = {
    ...profile.personal,
    fullName: profile.personal?.fullName || cleanName,
    firstName: profile.personal?.firstName || first,
    lastName: profile.personal?.lastName || last.join(' '),
    email: profile.personal?.email || cleanEmail
  };
  const prefUpdates = { ...profile.preferences };
  if (user.targetRole && (!prefUpdates.preferredRoles || prefUpdates.preferredRoles.length === 0)) {
    prefUpdates.preferredRoles = [user.targetRole];
  }
  if (user.graduationYear && /^20\d{2}$/.test(user.graduationYear) && !prefUpdates.graduationYear) {
    prefUpdates.graduationYear = user.graduationYear;
  }
  sessionStore.saveProfile({ personal: personalUpdates, preferences: prefUpdates });

  const token = crypto.randomBytes(24).toString('hex');
  const sessions = readJsonFile(AUTH_SESSIONS_FILE, {});
  sessions[token] = { userId: user.id, createdAt: new Date().toISOString() };
  writeJsonFile(AUTH_SESSIONS_FILE, sessions);

  res.json({ success: true, token, user: sanitizeUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) return res.status(400).json({ error: 'Email and password are required.' });

  const users = readJsonFile(USERS_FILE, []);
  const user = users.find(u => u.email === cleanEmail);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  const sessions = readJsonFile(AUTH_SESSIONS_FILE, {});
  sessions[token] = { userId: user.id, createdAt: new Date().toISOString() };
  writeJsonFile(AUTH_SESSIONS_FILE, sessions);

  res.json({ success: true, token, user: sanitizeUser(user) });
});

app.get('/api/auth/me', (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.json({ authenticated: false, user: null });
  const sessions = readJsonFile(AUTH_SESSIONS_FILE, {});
  const sess = sessions[token];
  if (!sess) return res.json({ authenticated: false, user: null });
  const users = readJsonFile(USERS_FILE, []);
  const user = users.find(u => u.id === sess.userId);
  if (!user) return res.json({ authenticated: false, user: null });
  res.json({ authenticated: true, user: sanitizeUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getBearerToken(req);
  if (token) {
    const sessions = readJsonFile(AUTH_SESSIONS_FILE, {});
    delete sessions[token];
    writeJsonFile(AUTH_SESSIONS_FILE, sessions);
  }
  res.json({ success: true });
});

// ==================== Systematic Chatbot Copilot Endpoint ====================

function buildReadinessReport(profile, apiKeyList) {
  const p = profile.personal || {};
  const prefs = profile.preferences || {};
  const creds = profile.credentials || {};
  const resumes = profile.resumes || [];
  const skills = profile.resume?.skills || {};
  const allSkills = [
    ...(skills.languages || []),
    ...(skills.frameworks || []),
    ...(skills.databases || []),
    ...(skills.tools || [])
  ];

  return {
    checks: [
      { label: 'Active Resume PDF', ok: resumes.length > 0 || Boolean(profile.resume?.fileName), detail: resumes.find(r => r.isActive)?.originalName || profile.resume?.fileName || 'No resume uploaded yet', actionTab: 'tab-resume' },
      { label: 'Personal Identity', ok: Boolean(p.fullName && p.email && p.phone), detail: p.fullName ? `${p.fullName} · ${p.email || 'Missing email'}` : 'Complete name, email & phone', actionTab: 'tab-profile' },
      { label: 'Target Filters', ok: Boolean(prefs.graduationYear || prefs.targetRegion || (prefs.preferredRoles || []).length), detail: `${(prefs.preferredRoles || ['Software Engineer'])[0]} · ${prefs.targetRegion || 'Any region'}${prefs.graduationYear ? ' · Class of ' + prefs.graduationYear : ''}`, actionTab: 'tab-profile' },
      { label: 'Portal Credentials', ok: Boolean(creds.accountEmail && creds.defaultPassword), detail: creds.defaultPassword ? `Saved for ${creds.accountEmail}` : 'Optional default portal password not saved', actionTab: 'tab-profile' },
      { label: 'Gemini AI Failover Pool', ok: apiKeyList.some(k => k.status === 'active'), detail: apiKeyList.length ? `${apiKeyList.length} key(s) configured` : 'Add a free Gemini key for AI Q&A', actionTab: 'tab-apikeys' }
    ],
    skills: allSkills.slice(0, 14)
  };
}

function extractChatSearchParams(message, profile) {
  const lower = message.toLowerCase();
  const knownCities = ['bengaluru', 'bangalore', 'pune', 'hyderabad', 'mumbai', 'delhi', 'noida', 'gurugram', 'gurgaon', 'chennai', 'remote', 'india', 'us', 'usa', 'uk'];
  const foundLocation = knownCities.find(c => new RegExp(`\\b${c}\\b`, 'i').test(lower));

  // Strip filler verbs/locations to isolate role keywords
  let roleCandidate = message
    .replace(/\b(find|search|show|get|me|for|jobs|job|openings|opening|roles|role|positions|position|in|at|near|with|paid|fresher|freshers|today|please|pls)\b/gi, ' ')
    .replace(/\b(bengaluru|bangalore|pune|hyderabad|mumbai|delhi|noida|gurugram|gurgaon|chennai|remote|india)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/\bintern/i.test(lower) && !/intern/i.test(roleCandidate)) {
    roleCandidate = `${roleCandidate} Intern`.trim();
  }
  if (!roleCandidate || roleCandidate.length < 3) {
    roleCandidate = profile.preferences?.preferredRoles?.[0] || 'Software Engineer';
  }

  return {
    targetRole: roleCandidate,
    location: foundLocation ? (foundLocation === 'bangalore' ? 'Bengaluru' : foundLocation.charAt(0).toUpperCase() + foundLocation.slice(1)) : (profile.preferences?.targetRegion || '')
  };
}

app.post('/api/chat', async (req, res) => {
  const { message, history = [], mode = 'review' } = req.body || {};
  const text = String(message || '').trim();
  if (!text) return res.status(400).json({ error: 'Message is required' });

  const profile = sessionStore.getProfile();
  const apiKeysStatus = apiPool.getStatus();
  const lower = text.toLowerCase();

  // 1. Check if the user pasted a job/portal URL
  const urlMatch = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (urlMatch) {
    const detectedUrl = urlMatch[0];
    const wantsImmediateLaunch = /\b(apply|launch|start|submit|fill|run)\b/i.test(lower);
    if (wantsImmediateLaunch && !scanningPortal && !applicationOrchestrator.running) {
      applicationOrchestrator.runApplication(detectedUrl, '', '', mode === 'auto' ? 'auto' : 'review', '').catch(err => {
        console.error('[Chat Launch] Background application failed:', err.message);
      });
      return res.json({
        reply: `Launching the autonomous application agent in **${mode === 'auto' ? 'Full Auto-Pilot' : 'Verification Review'}** mode for that URL. You can monitor live steps right here.`,
        cardType: 'session_started',
        payload: { url: detectedUrl, mode }
      });
    }

    return res.json({
      reply: 'I detected a job or career portal URL. Choose how you want to proceed:',
      cardType: 'url_action',
      payload: {
        url: detectedUrl,
        mode,
        busy: scanningPortal || applicationOrchestrator.running
      }
    });
  }

  // 2. Profile / Resume / Readiness check
  if (/\b(resume|cv|readiness|ready|profile|skills|checklist|credentials|api key|status)\b/i.test(lower) && !/\b(find|search|jobs|openings|internships)\b/i.test(lower)) {
    const report = buildReadinessReport(profile, apiKeysStatus);
    const passedCount = report.checks.filter(c => c.ok).length;
    return res.json({
      reply: `Here is your current application readiness audit (**${passedCount}/${report.checks.length} checks complete**):`,
      cardType: 'readiness',
      payload: report
    });
  }

  // 3. Job search / discovery intent
  if (/\b(find|search|discover|match|matching|jobs|job|intern|internship|internships|openings|roles|hiring)\b/i.test(lower)) {
    try {
      const { targetRole, location } = extractChatSearchParams(text, profile);
      const roleMeta = queryNormalizer.normalizeQuery(targetRole);
      const prefs = {
        ...profile.preferences,
        targetRegion: location || profile.preferences?.targetRegion || '',
        graduationYear: graduationYear(profile),
        preferredRoles: [roleMeta.corrected]
      };
      const { postings, sources, failedSources } = await discoverOpenings();
      const jobs = jobMatcher.matchRolesFromPage(postings, prefs, profile.resume?.skills);
      const topJobs = jobs.slice(0, 6);

      return res.json({
        reply: topJobs.length > 0
          ? `Found **${jobs.length} matched opening${jobs.length === 1 ? '' : 's'}** for **${roleMeta.corrected}**${prefs.targetRegion ? ` in **${prefs.targetRegion}**` : ''}. Here are the top picks you can launch directly:`
          : `Checked ${sources.length} employer board(s) for **${roleMeta.corrected}**${prefs.targetRegion ? ` in **${prefs.targetRegion}**` : ''}, and no openings passed all filters right now. Try broadening your role or location, or inspect a custom career URL in **Job Radar**.`,
        cardType: 'jobs',
        payload: {
          queryUsed: roleMeta.corrected,
          region: prefs.targetRegion,
          graduationYear: prefs.graduationYear,
          totalFound: jobs.length,
          sources,
          failedSources,
          jobs: topJobs
        }
      });
    } catch (err) {
      return res.json({
        reply: `I ran into an issue while scanning job boards: ${err.message}. You can also scan a specific company URL inside **Job Radar**.`,
        cardType: 'text'
      });
    }
  }

  // 4. General conversational career/agent copilot (Gemini when configured, smart fallback otherwise)
  if (apiPool.keys.length > 0) {
    try {
      const p = profile.personal || {};
      const prefs = profile.preferences || {};
      const skills = profile.resume?.skills || {};
      const skillSummary = [
        ...(skills.languages || []),
        ...(skills.frameworks || []),
        ...(skills.tools || [])
      ].slice(0, 15).join(', ');

      const recentHistory = Array.isArray(history)
        ? history.slice(-6).map(h => `${h.role === 'user' ? 'Candidate' : 'AgentFlow'}: ${String(h.text || '').slice(0, 400)}`).join('\n')
        : '';

      const systemInstruction = [
        'You are AgentFlow Copilot, a systematic, concise, and helpful autonomous job-application assistant.',
        `Candidate: ${p.fullName || 'User'}, Experience: ${prefs.experienceLevel || 'Fresher'}, Graduation Year: ${prefs.graduationYear || 'N/A'}, Region: ${prefs.targetRegion || 'Flexible'}.`,
        `Preferred Roles: ${(prefs.preferredRoles || []).join(', ') || 'Software Engineer'}.`,
        `Key Skills: ${skillSummary || 'Not yet extracted'}.`,
        'Features available in AgentFlow: (1) Find matching jobs across employer boards, (2) Launch autonomous Playwright ATS form filler + tailored PDF resume generator for any pasted job URL, (3) Multi-resume vault, (4) Profile & Workday credentials store, (5) Gemini API failover pool.',
        'Keep responses crisp, well-structured, and actionable (under 160 words unless drafting an essay/screener answer).'
      ].join('\n');

      const prompt = recentHistory ? `${recentHistory}\nCandidate: ${text}\nAgentFlow:` : text;
      const aiRes = await apiPool.generateContent({ prompt, systemInstruction });
      return res.json({
        reply: aiRes.text || 'I am ready to help. Paste a job URL or ask me to find matching roles.',
        cardType: 'text'
      });
    } catch (err) {
      console.warn('[Chat] Gemini fallback:', err.message);
    }
  }

  // Smart deterministic fallback when no API key is configured
  const readiness = buildReadinessReport(profile, apiKeysStatus);
  return res.json({
    reply: `I'm your **AgentFlow Copilot**. Here's what I can do right away:\n• **Find Jobs**: Ask *"Find software engineer internships in Bengaluru"* to scan live employer boards.\n• **Auto-Apply**: Paste any job posting URL to tailor your résumé and launch the browser agent.\n• **Readiness Audit**: Ask *"Check my readiness"* to verify your resume, profile, and credentials.\n\n*(Tip: Add a free Gemini API key in **API Key Pool** to unlock open-ended Q&A and custom screener answer drafting.)*`,
    cardType: 'quick_tips',
    payload: { hasKeys: apiPool.keys.length > 0, checksPassed: readiness.checks.filter(c => c.ok).length, totalChecks: readiness.checks.length }
  });
});

// Start Server
app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 AI Job Search & Auto-Application Agent is running!`);
  console.log(`📍 Web Dashboard: http://localhost:${PORT}`);
  console.log(`🔑 Configured API Keys: ${apiPool.keys.length}`);
  console.log(`======================================================\n`);
});

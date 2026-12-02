/**
 * NexusApply AI - Frontend Application Controller
 * Handles live execution tracking, verification review modals, multi-resume management,
 * autonomous job discovery radar, and batch Gemini API key pool sync.
 */

document.addEventListener('DOMContentLoaded', () => {
  // Navigation Tabs
  const navItems = document.querySelectorAll('.nav-item');
  const tabPanels = document.querySelectorAll('.tab-panel');

  function switchWorkspaceTab(targetTab) {
    navItems.forEach(n => n.classList.toggle('active', n.getAttribute('data-tab') === targetTab));
    tabPanels.forEach(p => p.classList.toggle('active', p.id === targetTab));
    const sidebar = document.getElementById('wsSidebar');
    if (sidebar) sidebar.classList.remove('open');
  }
  window.switchWorkspaceTab = switchWorkspaceTab;

  navItems.forEach(item => {
    item.addEventListener('click', () => {
      switchWorkspaceTab(item.getAttribute('data-tab'));
    });
  });

  document.querySelectorAll('[data-open-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchWorkspaceTab(btn.getAttribute('data-open-tab'));
    });
  });

  // Mode Selection Cards (Review vs Auto) & Capsule/Chat Mode Selectors
  const modeCardReview = document.getElementById('modeCardReview');
  const modeCardAuto = document.getElementById('modeCardAuto');
  const capsuleModeSelect = document.getElementById('capsuleModeSelect');
  const chatModeSelect = document.getElementById('chatModeSelect');
  const currentModeBadge = document.getElementById('currentModeBadge');
  const btnCapsuleAddResume = document.getElementById('btnCapsuleAddResume');
  const btnCapsuleToggleDetails = document.getElementById('btnCapsuleToggleDetails');
  const capsuleDetailsRow = document.getElementById('capsuleDetailsRow');

  function updateModeSelection(mode) {
    if (capsuleModeSelect) capsuleModeSelect.value = mode;
    if (chatModeSelect) chatModeSelect.value = mode;
    if (mode === 'review') {
      if (modeCardReview) {
        modeCardReview.classList.add('selected');
        const inp = modeCardReview.querySelector('input');
        if (inp) inp.checked = true;
      }
      if (modeCardAuto) modeCardAuto.classList.remove('selected');
      if (currentModeBadge) currentModeBadge.textContent = 'Review mode';
    } else {
      if (modeCardAuto) {
        modeCardAuto.classList.add('selected');
        const inp = modeCardAuto.querySelector('input');
        if (inp) inp.checked = true;
      }
      if (modeCardReview) modeCardReview.classList.remove('selected');
      if (currentModeBadge) currentModeBadge.textContent = 'Auto-submit';
    }
  }

  if (capsuleModeSelect) {
    capsuleModeSelect.addEventListener('change', (e) => updateModeSelection(e.target.value));
  }
  if (chatModeSelect) {
    chatModeSelect.addEventListener('change', (e) => updateModeSelection(e.target.value));
  }
  if (modeCardReview) modeCardReview.addEventListener('click', () => updateModeSelection('review'));
  if (modeCardAuto) modeCardAuto.addEventListener('click', () => updateModeSelection('auto'));

  if (btnCapsuleAddResume) {
    btnCapsuleAddResume.addEventListener('click', () => {
      const fileInput = document.getElementById('resumeFileInput');
      if (fileInput) fileInput.click();
    });
  }

  if (btnCapsuleToggleDetails && capsuleDetailsRow) {
    btnCapsuleToggleDetails.addEventListener('click', () => {
      capsuleDetailsRow.classList.toggle('show');
    });
  }

  // ==================== 1. Target Application Console ====================
  const applyForm = document.getElementById('applyForm');
  const startApplyBtn = document.getElementById('startApplyBtn');
  const terminalLogs = document.getElementById('terminalLogs');
  const sessionStatusBadge = document.getElementById('sessionStatusBadge');
  const sessionProgressBar = document.getElementById('sessionProgressBar');
  const reviewContainer = document.getElementById('reviewContainer');
  const filledFieldsList = document.getElementById('filledFieldsList');
  const reviewScreenshotImg = document.getElementById('reviewScreenshotImg');
  const approveSubmitBtn = document.getElementById('approveSubmitBtn');

  // Live Agent Hero & Stepper Elements
  const heroActionChip = document.getElementById('heroActionChip');
  const heroPlatformChip = document.getElementById('heroPlatformChip');
  const heroStepChip = document.getElementById('heroStepChip');
  const heroActionTitle = document.getElementById('heroActionTitle');
  const heroActionDetail = document.getElementById('heroActionDetail');
  const heroRadarEmoji = document.getElementById('heroRadarEmoji');
  const radarPulseEffect = document.getElementById('radarPulseEffect');

  const errorDiagnosticCard = document.getElementById('errorDiagnosticCard');
  const errorDiagTitle = document.getElementById('errorDiagTitle');
  const errorDiagCode = document.getElementById('errorDiagCode');
  const errorDiagMessage = document.getElementById('errorDiagMessage');
  const errorDiagSuggestion = document.getElementById('errorDiagSuggestion');
  const btnRetryApplication = document.getElementById('btnRetryApplication');
  const btnDismissError = document.getElementById('btnDismissError');

  const authGateCard = document.getElementById('authGateCard');
  const authGateTitle = document.getElementById('authGateTitle');
  const authGateDesc = document.getElementById('authGateDesc');
  const authGateFormSection = document.getElementById('authGateFormSection');
  const authGateVerifySection = document.getElementById('authGateVerifySection');
  const authEmailInput = document.getElementById('authEmailInput');
  const authPasswordInput = document.getElementById('authPasswordInput');
  const btnToggleAuthPass = document.getElementById('btnToggleAuthPass');
  const authRememberPassword = document.getElementById('authRememberPassword');
  const btnSubmitAuthCredentials = document.getElementById('btnSubmitAuthCredentials');
  const btnSignInInstead = document.getElementById('btnSignInInstead');
  const btnResumeAuth = document.getElementById('btnResumeAuth');

  // Session Control Buttons (Pause, Resume, Cancel)
  const btnPauseSession = document.getElementById('btnPauseSession');
  const btnResumeSession = document.getElementById('btnResumeSession');
  const btnCancelSession = document.getElementById('btnCancelSession');

    if (btnToggleAuthPass && authPasswordInput) {
    btnToggleAuthPass.addEventListener('click', () => {
      const isPass = authPasswordInput.type === 'password';
      authPasswordInput.type = isPass ? 'text' : 'password';
      btnToggleAuthPass.textContent = isPass ? 'Hide' : 'Show';
    });
  }

  async function submitAuthCredentials(action = 'CREATE_ACCOUNT') {
    if (!authPasswordInput || !authPasswordInput.value.trim()) {
      alert('Please enter a password for your account.');
      authPasswordInput?.focus();
      return;
    }

    const email = authEmailInput ? authEmailInput.value.trim() : '';
    const password = authPasswordInput.value;
    const rememberPassword = authRememberPassword ? authRememberPassword.checked : true;

    const targetBtn = action === 'CREATE_ACCOUNT' ? btnSubmitAuthCredentials : btnSignInInstead;
    if (targetBtn) {
      targetBtn.disabled = true;
      targetBtn.textContent = 'Submitting...';
    }

    try {
      const res = await fetch('/api/session/provide-auth-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, action, rememberPassword })
      });
      const data = await res.json();
      if (data.success) {
        if (authGateFormSection) authGateFormSection.classList.add('hidden');
        if (authGateVerifySection) authGateVerifySection.classList.remove('hidden');
        if (authGateDesc) authGateDesc.textContent = 'Credentials submitted. Processing sign-in...';
      }
    } catch (err) {
      alert('Failed to submit credentials: ' + err.message);
    } finally {
      if (targetBtn) {
        targetBtn.disabled = false;
        targetBtn.textContent = action === 'CREATE_ACCOUNT' ? 'Create account & continue' : 'Sign in with password';
      }
    }
  }

  if (btnSubmitAuthCredentials) {
    btnSubmitAuthCredentials.addEventListener('click', () => submitAuthCredentials('CREATE_ACCOUNT'));
  }

  if (btnSignInInstead) {
    btnSignInInstead.addEventListener('click', () => submitAuthCredentials('SIGN_IN'));
  }

  if (btnResumeAuth) {
    btnResumeAuth.addEventListener('click', async () => {
      btnResumeAuth.disabled = true;
      btnResumeAuth.textContent = 'Resuming Application...';
      try {
        const res = await fetch('/api/session/resume-auth', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          if (authGateCard) authGateCard.classList.add('hidden');
        }
      } catch (e) {} finally {
        btnResumeAuth.disabled = false;
        btnResumeAuth.textContent = 'Continue application';
      }
    });
  }

  if (btnRetryApplication) {
    btnRetryApplication.addEventListener('click', () => {
      if (errorDiagnosticCard) errorDiagnosticCard.classList.add('hidden');
      if (authGateCard) authGateCard.classList.add('hidden');
      if (applyForm) {
        applyForm.dispatchEvent(new Event('submit'));
      }
    });
  }

  if (btnDismissError) {
    btnDismissError.addEventListener('click', () => {
      if (errorDiagnosticCard) errorDiagnosticCard.classList.add('hidden');
    });
  }

  // ==================== Live Session Controls (Pause, Resume, Cancel) ====================
  if (btnPauseSession) {
    btnPauseSession.addEventListener('click', async () => {
      btnPauseSession.disabled = true;
      try {
        const res = await fetch('/api/session/pause', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          btnPauseSession.classList.add('hidden');
          if (btnResumeSession) btnResumeSession.classList.remove('hidden');
        }
      } catch (err) {
        alert('Failed to pause session: ' + err.message);
      } finally {
        btnPauseSession.disabled = false;
      }
    });
  }

  if (btnResumeSession) {
    btnResumeSession.addEventListener('click', async () => {
      btnResumeSession.disabled = true;
      try {
        const res = await fetch('/api/session/resume', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          btnResumeSession.classList.add('hidden');
          if (btnPauseSession) btnPauseSession.classList.remove('hidden');
        }
      } catch (err) {
        alert('Failed to resume session: ' + err.message);
      } finally {
        btnResumeSession.disabled = false;
      }
    });
  }

  if (btnCancelSession) {
    btnCancelSession.addEventListener('click', async () => {
      const confirmCancel = confirm('Are you sure you want to stop and cancel the active application session?');
      if (!confirmCancel) return;

      btnCancelSession.disabled = true;
      btnCancelSession.textContent = 'Stopping...';
      try {
        const res = await fetch('/api/session/cancel', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          if (btnPauseSession) btnPauseSession.classList.add('hidden');
          if (btnResumeSession) btnResumeSession.classList.add('hidden');
          btnCancelSession.classList.add('hidden');
          startApplyBtn.disabled = false;
          startApplyBtn.innerHTML = '<span class="action-arrow">→</span>';
          appendLog({
            timestamp: new Date().toLocaleTimeString(),
            type: 'warn',
            actionTag: 'CANCEL',
            message: 'Application session stopped and cancelled by user.'
          });
        }
      } catch (err) {
        alert('Failed to cancel session: ' + err.message);
      } finally {
        btnCancelSession.disabled = false;
        btnCancelSession.textContent = 'Cancel';
      }
    });
  }

  applyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const jobUrl = document.getElementById('targetJobUrl').value.trim();
    const companyName = document.getElementById('targetCompanyName').value.trim();
    const jobTitle = document.getElementById('targetJobTitle').value.trim();
    const mode = document.querySelector('input[name="execMode"]:checked').value;

    if (!jobUrl) return alert('Please enter a job or career URL');

    startApplyBtn.disabled = true;
    startApplyBtn.innerHTML = '<span class="action-arrow">...</span>';
    reviewContainer.classList.add('hidden');
    if (errorDiagnosticCard) errorDiagnosticCard.classList.add('hidden');
    if (authGateCard) authGateCard.classList.add('hidden');

    // Reset live terminal
    terminalLogs.innerHTML = '';
    lastLogCount = 0;

    // Immediately reflect active status in Hero Card & Stepper
    if (heroActionTitle) heroActionTitle.textContent = `Connecting to ${companyName || 'Career Portal'}...`;
    if (heroActionDetail) heroActionDetail.textContent = `Launching browser and navigating to ${jobUrl.slice(0, 70)}...`;
    if (heroActionChip) {
      heroActionChip.textContent = 'STATUS: INITIALIZING';
      heroActionChip.className = 'hero-tag tag-active';
    }
    if (radarPulseEffect) radarPulseEffect.classList.add('active');
    updatePipelineStepper({ pipelineStep: 1, status: 'INITIALIZING' });

    try {
      const res = await fetch('/api/apply/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobUrl, companyName, jobTitle, mode, jobDescription: document.getElementById('jobDescription').value.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start agent');

      appendLog({
        timestamp: new Date().toLocaleTimeString(),
        type: 'agent',
        actionTag: 'NAVIGATE',
        message: `Application launched in ${mode.toUpperCase()} mode for ${companyName || 'Target Company'}.`
      });
    } catch (err) {
      alert(`Error starting agent: ${err.message}`);
      startApplyBtn.disabled = false;
      startApplyBtn.innerHTML = '<span class="btn-icon">⚡</span> Launch Application Agent';
    }
  });

  approveSubmitBtn.addEventListener('click', async () => {
    approveSubmitBtn.disabled = true;
    approveSubmitBtn.textContent = 'Submitting Application...';
    try {
      const res = await fetch('/api/session/approve', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        appendLog({
          timestamp: new Date().toLocaleTimeString(),
          type: 'success',
          actionTag: 'SUCCESS',
          message: 'Continuing from review.'
        });
        reviewContainer.classList.add('hidden');
      } else {
        alert(data.message || 'Approval failed');
        approveSubmitBtn.disabled = false;
      }
    } catch (err) {
      alert('Error approving submission: ' + err.message);
      approveSubmitBtn.disabled = false;
    }
  });

  // Polling loop for active session
  let lastLogCount = 0;
  let lastSnapshotCount = -1;
  function startSessionPolling() {
    setInterval(async () => {
      try {
        const res = await fetch('/api/session/active');
        const session = await res.json();
        if (!session || !session.status) return;

        updateSessionUI(session);
      } catch (err) {}
    }, 1200);
  }

  window.updateSessionUI = updateSessionUI;

  function updateSessionUI(session) {
    if (!session) return;

    sessionStatusBadge.textContent = session.status || 'IDLE';
    sessionStatusBadge.className = `badge ${getStatusBadgeClass(session.status)}`;

    const progressMap = {
      'IDLE': 0,
      'INITIALIZING': 15,
      'NAVIGATING': 35,
      'WAITING_FOR_AUTH': 45,
      'ANALYZING': 55,
      'FILLING': 75,
      'PAUSED': 75,
      'WAITING_FOR_REVIEW': 90,
      'SUBMITTING': 95,
      'COMPLETED': 100,
      'FAILED': 100,
      'CANCELLED': 100
    };
    sessionProgressBar.style.width = `${progressMap[session.status] || 0}%`;

    // Toggle Live Session Controls (Pause, Resume, Cancel)
    const isRunning = ['INITIALIZING', 'NAVIGATING', 'ANALYZING', 'FILLING', 'SUBMITTING'].includes(session.status);
    const isPaused = session.status === 'PAUSED';
    const isWaiting = ['WAITING_FOR_REVIEW', 'WAITING_FOR_AUTH', 'CAPTCHA_PAUSE'].includes(session.status);

    if (btnPauseSession && btnResumeSession && btnCancelSession) {
      if (isRunning) {
        btnPauseSession.classList.remove('hidden');
        btnResumeSession.classList.add('hidden');
        btnCancelSession.classList.remove('hidden');
      } else if (isPaused) {
        btnPauseSession.classList.add('hidden');
        btnResumeSession.classList.remove('hidden');
        btnCancelSession.classList.remove('hidden');
      } else if (isWaiting) {
        btnPauseSession.classList.add('hidden');
        btnResumeSession.classList.add('hidden');
        btnCancelSession.classList.remove('hidden');
      } else {
        // IDLE, COMPLETED, FAILED, CANCELLED
        btnPauseSession.classList.add('hidden');
        btnResumeSession.classList.add('hidden');
        btnCancelSession.classList.add('hidden');
      }
    }

    startApplyBtn.disabled = isRunning || isPaused || isWaiting;
    if (!startApplyBtn.disabled) {
      startApplyBtn.disabled = false;
      startApplyBtn.innerHTML = '<span class="action-arrow">→</span>';
      if (radarPulseEffect) radarPulseEffect.classList.remove('active');
    }

    // 1. Update Hero Status Card
    updateHeroStatusCard(session);

    // 2. Update 5-Step Pipeline
    updatePipelineStepper(session);

    // 3. Update Error Diagnostic Box
    updateErrorDiagnostic(session);

    // 4. Update Authentication Gateway Card
    if (session.status === 'WAITING_FOR_AUTH') {
      if (authGateCard) {
        authGateCard.classList.remove('hidden');
        const details = session.authDetails || {};
        if (details.title && authGateTitle) authGateTitle.textContent = details.title;
        if (details.message && authGateDesc) authGateDesc.textContent = details.message;
        if (details.email && authEmailInput) authEmailInput.value = details.email;

        if (details.reason === 'NEED_PASSWORD' || details.action === 'CREATE_ACCOUNT' || details.action === 'SIGN_IN') {
          if (authGateFormSection) authGateFormSection.classList.remove('hidden');
          if (authGateVerifySection) authGateVerifySection.classList.add('hidden');
          if (btnSubmitAuthCredentials) {
            btnSubmitAuthCredentials.innerHTML = details.action === 'SIGN_IN'
              ? '🔑 Sign In & Proceed Application'
              : '🚀 Create Account & Proceed Application';
          }
        } else {
          if (authGateFormSection) authGateFormSection.classList.add('hidden');
          if (authGateVerifySection) authGateVerifySection.classList.remove('hidden');
        }
      }
    } else {
      if (authGateCard) authGateCard.classList.add('hidden');
    }

    // 5. Update Header Live Pill
    updateHeaderLiveActivity(session);

    // 5. Append new logs
    if (session.logs && session.logs.length > lastLogCount) {
      for (let i = lastLogCount; i < session.logs.length; i++) {
        appendLog(session.logs[i]);
      }
      lastLogCount = session.logs.length;
    }
    if (terminalLogCount) {
      terminalLogCount.textContent = `${session.logs ? session.logs.length : 0} events`;
    }

    // 6. Handle Review Mode Pause
    if (session.status === 'WAITING_FOR_REVIEW') {
      reviewContainer.classList.remove('hidden');
      const resumeLink = document.getElementById('tailoredResumeLink');
      resumeLink.hidden = !session.tailoredResumeUrl;
      if (session.tailoredResumeUrl) resumeLink.href = session.tailoredResumeUrl;
      approveSubmitBtn.disabled = false;
      approveSubmitBtn.textContent = session.reviewData?.canAutoSubmit ? 'Approve & submit' : 'Recheck this step';
      renderReviewFields(session.fieldsFilled || []);

      const latestScreenshot = session.screenshots?.slice(-1)[0];
      if (latestScreenshot) {
        reviewScreenshotImg.src = `/screenshots/${latestScreenshot}`;
      }
    }

    // 7. Update Proof Snapshots Gallery if new snapshots arrived
    const currentSnapCount = (session.snapshots && session.snapshots.length) || (session.screenshots && session.screenshots.length) || 0;
    if (currentSnapCount !== lastSnapshotCount) {
      lastSnapshotCount = currentSnapCount;
      loadScreenshots();
    }

    // 8. Sync Chatbot Live Banner & Right Inspector
    if (typeof window.syncChatInspectorSession === 'function') {
      window.syncChatInspectorSession(session, progressMap[session.status] || 0);
    }
  }

  function updateHeroStatusCard(session) {
    const isRunning = ['INITIALIZING', 'NAVIGATING', 'ANALYZING', 'FILLING', 'SUBMITTING'].includes(session.status);
    const isPaused = session.status === 'WAITING_FOR_REVIEW' || session.status === 'CAPTCHA_PAUSE';
    const isFailed = session.status === 'FAILED';
    const isComplete = session.status === 'COMPLETED';

    // Pulse effect
    if (radarPulseEffect) {
      if (isRunning) {
        radarPulseEffect.classList.add('active');
      } else {
        radarPulseEffect.classList.remove('active');
      }
    }

    // Radar Emoji
    if (heroRadarEmoji) {
      if (isRunning) heroRadarEmoji.textContent = '⚡';
      else if (isPaused) heroRadarEmoji.textContent = '🛑';
      else if (isFailed) heroRadarEmoji.textContent = '❌';
      else if (isComplete) heroRadarEmoji.textContent = '🎉';
      else heroRadarEmoji.textContent = '🤖';
    }

    // Action Chip Tag
    if (heroActionChip) {
      heroActionChip.textContent = `STATUS: ${session.status || 'IDLE'}`;
      heroActionChip.className = `hero-tag ${
        isComplete ? 'tag-primary' :
        isFailed ? 'tag-error' :
        isPaused ? 'tag-warn' :
        isRunning ? 'tag-active' : 'tag-muted'
      }`;
    }

    // Platform Tag
    if (heroPlatformChip) {
      heroPlatformChip.textContent = `Platform: ${session.atsType || 'Auto-Detect'}`;
    }

    // Step Tag
    if (heroStepChip) {
      heroStepChip.textContent = `Step ${session.currentStep || 1} of ${session.totalStepsEstimated || 1}`;
    }

    // Hero Action Title & Detail
    if (heroActionTitle) {
      heroActionTitle.textContent = session.currentAction || (isComplete ? 'Application Completed' : 'Agent Ready');
    }
    if (heroActionDetail) {
      heroActionDetail.textContent = session.currentActionDetail || (
        isComplete ? 'Application has been successfully submitted.' :
        isFailed ? (session.errorDetails?.message || 'Application process was interrupted.') :
        'Ready to process application.'
      );
    }
  }

  function updatePipelineStepper(session) {
    const pipeStep = session.pipelineStep || 1;
    const isFailed = session.status === 'FAILED';
    const isComplete = session.status === 'COMPLETED';

    for (let i = 1; i <= 5; i++) {
      const stepEl = document.getElementById(`pipeStep${i}`);
      const lineEl = document.getElementById(`pipeLine${i}`);
      if (!stepEl) continue;

      stepEl.className = 'pipe-step';
      if (isComplete) {
        stepEl.classList.add('step-completed');
      } else if (isFailed && i === pipeStep) {
        stepEl.classList.add('step-failed');
      } else if (i < pipeStep) {
        stepEl.classList.add('step-completed');
      } else if (i === pipeStep) {
        stepEl.classList.add('step-active');
      } else {
        stepEl.classList.add('step-idle');
      }

      if (lineEl) {
        lineEl.className = 'pipe-line';
        if (isComplete || i < pipeStep) {
          lineEl.classList.add('completed');
        }
      }
    }
  }

  function updateErrorDiagnostic(session) {
    if (!errorDiagnosticCard) return;

    if (session.status === 'FAILED') {
      const err = session.errorDetails || {
        title: 'Application Process Interrupted',
        message: 'An unexpected error occurred during execution.',
        suggestion: 'Check the URL or try applying to a different portal.',
        code: 'EXECUTION_ERROR'
      };

      if (errorDiagTitle) errorDiagTitle.textContent = err.title;
      if (errorDiagCode) errorDiagCode.textContent = err.code || 'ERROR';
      if (errorDiagMessage) errorDiagMessage.textContent = err.message;
      if (errorDiagSuggestion) errorDiagSuggestion.textContent = err.suggestion;

      errorDiagnosticCard.classList.remove('hidden');
    } else {
      errorDiagnosticCard.classList.add('hidden');
    }
  }

  function updateHeaderLiveActivity(session) {
    if (!headerLiveActivity) return;
    const isRunning = ['INITIALIZING', 'NAVIGATING', 'ANALYZING', 'FILLING', 'SUBMITTING', 'WAITING_FOR_REVIEW'].includes(session.status);
    if (isRunning) {
      headerLiveActivity.classList.remove('hidden');
      if (headerLiveText) {
        headerLiveText.textContent = session.currentAction || 'Agent Working...';
      }
    } else {
      headerLiveActivity.classList.add('hidden');
    }
  }

  function getStatusBadgeClass(status) {
    if (status === 'COMPLETED') return 'badge-success';
    if (status === 'WAITING_FOR_REVIEW' || status === 'CAPTCHA_PAUSE') return 'badge-warning';
    if (status === 'FAILED') return 'badge-danger';
    return '';
  }

  function appendLog(logItem) {
    let text = '';
    let type = 'info';
    let actionTag = 'INFO';
    let timestamp = '';

    if (typeof logItem === 'string') {
      text = logItem;
      timestamp = new Date().toLocaleTimeString();
    } else {
      text = logItem.message || '';
      type = logItem.type || 'info';
      actionTag = logItem.actionTag || 'INFO';
      timestamp = logItem.timestamp || new Date().toLocaleTimeString();
    }

    const tagIconMap = {
      'NAVIGATE': '🌐',
      'SCAN': '🔍',
      'AI_THINK': '✨',
      'AUTOFILL': '📝',
      'ATTACH': '📎',
      'SNAPSHOT': '📸',
      'VERIFY': '🛡️',
      'SUBMIT': '⚡',
      'SUCCESS': '✅',
      'ERROR': '❌',
      'ALERT': '⚠️',
      'INFO': 'ℹ️'
    };

    const icon = tagIconMap[actionTag] || 'ℹ️';
    const chipClass = `chip-${actionTag.toLowerCase()}`;

    const entry = document.createElement('div');
    entry.className = `log-entry log-${type}`;
    entry.innerHTML = `
      <span class="log-chip ${chipClass}">${icon} ${actionTag}</span>
      <span class="log-time">${escapeHtml(timestamp)}</span>
      <span class="log-text">${escapeHtml(text)}</span>
    `;

    terminalLogs.appendChild(entry);
    terminalLogs.scrollTop = terminalLogs.scrollHeight;
  }

  function renderReviewFields(fields) {
    filledFieldsList.innerHTML = '';
    if (fields.length === 0) {
      filledFieldsList.innerHTML = '<div class="empty-state">No fields recorded.</div>';
      return;
    }

    fields.forEach(f => {
      const item = document.createElement('div');
      item.className = 'field-item';
      item.innerHTML = `
        <span class="field-label">${escapeHtml(f.label || 'Field')} ${f.isAiGenerated ? '✨ (AI Generated)' : ''}</span>
        <div class="field-val">${escapeHtml(f.value || '')}</div>
      `;
      filledFieldsList.appendChild(item);
    });
  }

  // ==================== 2. Autonomous Job Discovery Radar ====================
  const btnDiscoverIndiaCompanies = document.getElementById('btnDiscoverIndiaCompanies');
  const radarRoleQuery = document.getElementById('radarRoleQuery');
  const radarLocationQuery = document.getElementById('radarLocationQuery');
  const discoveredCompaniesGrid = document.getElementById('discoveredCompaniesGrid');
  const matcherForm = document.getElementById('matcherForm');
  const matcherCareersUrl = document.getElementById('matcherCareersUrl');
  const matcherRoleQuery = document.getElementById('matcherRoleQuery');
  const searchRolesBtn = document.getElementById('searchRolesBtn');
  const rolesResults = document.getElementById('rolesResults');

  btnDiscoverIndiaCompanies.addEventListener('click', () => {
    discoverCompanies();
  });

  async function discoverCompanies() {
    if (btnDiscoverIndiaCompanies) {
      btnDiscoverIndiaCompanies.disabled = true;
      btnDiscoverIndiaCompanies.innerHTML = '<span>⚡ Scanning Portals...</span>';
    }
    if (discoveredCompaniesGrid) {
      discoveredCompaniesGrid.innerHTML = '<div class="empty-state">Checking current employer postings...</div>';
    }

    rolesResults.replaceChildren();
    const targetRole = (radarRoleQuery && radarRoleQuery.value.trim()) || '';
    const location = (radarLocationQuery && radarLocationQuery.value.trim()) || '';

    try {
      const res = await fetch('/api/jobs/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetRole, location })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Job search failed');
      discoveredCompaniesGrid.textContent = `${data.jobs.length} matches for ${data.queryUsed}${data.region ? ' in ' + data.region : ''}${data.graduationYear ? ' · Class of ' + data.graduationYear : ''}. Boards checked: ${data.sources.join(', ')}.${data.failedSources.length ? ' Unavailable: ' + data.failedSources.join(', ') : ''}`;
      renderMatchedRoles(data.jobs, data);
    } catch (err) {
      if (discoveredCompaniesGrid) {
        discoveredCompaniesGrid.innerHTML = `<div class="empty-state" style="color:var(--rose)">Error: ${escapeHtml(err.message)}</div>`;
      }
    } finally {
      if (btnDiscoverIndiaCompanies) {
        btnDiscoverIndiaCompanies.disabled = false;
        btnDiscoverIndiaCompanies.innerHTML = '<span>⚡ Find matching jobs</span>';
      }
    }
  }

  // Specific portal DOM crawler
  matcherForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const careersUrl = matcherCareersUrl.value.trim();
    const rolePreference = matcherRoleQuery.value.trim();
    crawlPortal(careersUrl, rolePreference);
  });

  async function crawlPortal(careersUrl, rolePreference) {
    if (!careersUrl) return alert('Please enter or select a career portal URL');

    searchRolesBtn.disabled = true;
    searchRolesBtn.innerHTML = '<span>Crawling DOM...</span>';
    rolesResults.innerHTML = `<div class="empty-state">Agent browser is actively inspecting <strong>${escapeHtml(careersUrl)}</strong>...</div>`;

    try {
      const res = await fetch('/api/jobs/search-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ careersUrl, rolePreference, location: radarLocationQuery.value })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to scan roles');

      renderMatchedRoles(data.jobs || [], data);
    } catch (err) {
      rolesResults.innerHTML = `<div class="empty-state" style="color:var(--rose)">Error: ${escapeHtml(err.message)}</div>`;
    } finally {
      searchRolesBtn.disabled = false;
      searchRolesBtn.innerHTML = '<span>🔍 Crawl Portal DOM</span>';
    }
  }

  function renderMatchedRoles(jobs, meta = {}) {
    if (jobs.length === 0) {
      rolesResults.innerHTML = '<div class="empty-state">No postings with enough evidence to match these filters.</div>';
      return;
    }

    const container = document.createElement('div');
    container.className = 'roles-list';

    if (meta.hasTypoCorrection) {
      const banner = document.createElement('div');
      banner.style.cssText = 'padding: 0.8rem 1.2rem; margin-bottom: 1rem; background: rgba(139, 92, 246, 0.15); border: 1px solid var(--primary); border-radius: 8px; font-size: 0.85rem; color: #e2e8f0;';
      banner.innerHTML = `
        ✨ <strong>Spelling Auto-Corrected:</strong> "<em>${escapeHtml(meta.originalQuery)}</em>" ➔ <strong>"${escapeHtml(meta.queryUsed)}"</strong>
        <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:0.2rem;">
          Semantic role expansion active: Matching Frontend, Backend, Full Stack, SDE & Platform positions.
        </div>
      `;
      container.appendChild(banner);
    }

    jobs.forEach(job => {
      const card = document.createElement('div');
      card.className = 'role-card';

      const skillsHtml = (job.matchedSkills && job.matchedSkills.length > 0)
        ? `<div class="tags-container" style="margin-bottom:0.8rem;">
            ${job.matchedSkills.map(s => `<span class="skill-tag" style="font-size:0.75rem;">✓ ${escapeHtml(s)}</span>`).join('')}
           </div>`
        : '';

      const scoreColor = job.matchScore >= 70 ? '#6ee7b7' : (job.matchScore >= 50 ? '#fde68a' : '#fda4af');

      card.innerHTML = `
        <div>
          <div class="role-header">
            <h4 class="role-title">${escapeHtml(job.title)}${job.company ? ' · ' + escapeHtml(job.company) : ''}</h4>
            <span class="match-score" style="color:${scoreColor}; border-color:${scoreColor}40;">${job.matchScore}% Match</span>
          </div>
          <div class="role-location">📍 ${escapeHtml(job.location || 'Location Not Specified')} • ${job.isFresherFriendly ? '🌱 Fresher Friendly' : '⚡ Experience Required'}</div>
          ${skillsHtml}
          <div style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:1rem; line-height:1.4;">
            💡 <strong>Match Reason:</strong> ${escapeHtml(job.reason || 'General role match')}
          </div>
        </div>
        <button class="btn btn-primary btn-apply-direct" data-url="${escapeHtml(job.url || '')}" data-title="${escapeHtml(job.title)}">
          ⚡ Auto-Apply with Agent
        </button>
      `;

      card.querySelector('.btn-apply-direct').addEventListener('click', () => {
        document.getElementById('targetJobUrl').value = job.url || matcherCareersUrl.value.trim();
        document.getElementById('targetJobTitle').value = job.title;
        document.getElementById('targetCompanyName').value = job.company || '';
        document.getElementById('jobDescription').value = job.description || '';
        document.querySelector('[data-tab="tab-apply"]').click();
      });

      container.appendChild(card);
    });

    rolesResults.innerHTML = '';
    rolesResults.appendChild(container);
  }

  // ==================== 3. Multi-Resume Manager ====================
  const resumeDropzone = document.getElementById('resumeDropzone');
  const resumeFileInput = document.getElementById('resumeFileInput');
  const uploadStatusText = document.getElementById('uploadStatusText');
  const resumesListContainer = document.getElementById('resumesListContainer');
  const skillsContainer = document.getElementById('skillsContainer');
  const educationContainer = document.getElementById('educationContainer');
  const projectsContainer = document.getElementById('projectsContainer');

  resumeDropzone.addEventListener('click', (e) => {
    if (e.target !== resumeFileInput) {
      resumeFileInput.click();
    }
  });

  resumeDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    resumeDropzone.style.borderColor = 'var(--primary)';
    resumeDropzone.style.background = 'rgba(139, 92, 246, 0.12)';
  });

  resumeDropzone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    e.stopPropagation();
    resumeDropzone.style.borderColor = 'rgba(139, 92, 246, 0.3)';
    resumeDropzone.style.background = 'rgba(139, 92, 246, 0.04)';
  });

  resumeDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    resumeDropzone.style.borderColor = 'rgba(139, 92, 246, 0.3)';
    resumeDropzone.style.background = 'rgba(139, 92, 246, 0.04)';
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleResumeUpload(e.dataTransfer.files[0]);
    }
  });

  resumeFileInput.addEventListener('change', () => {
    if (resumeFileInput.files && resumeFileInput.files.length > 0) {
      handleResumeUpload(resumeFileInput.files[0]);
    }
  });

  async function handleResumeUpload(file) {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      return alert('Please upload a PDF format resume');
    }

    uploadStatusText.className = 'file-status status-loading';
    uploadStatusText.innerHTML = '⏳ <strong>Parsing resume...</strong> Extracting skills, education, and links.';
    const formData = new FormData();
    formData.append('resume', file);

    try {
      const res = await fetch('/api/resume/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');

      if (data.isDuplicate) {
        uploadStatusText.className = 'file-status status-loading';
        uploadStatusText.innerHTML = `ℹ️ <strong>Already Uploaded:</strong> "${file.name}" is already saved. Switched to active.`;
      } else {
        uploadStatusText.className = 'file-status status-success';
        uploadStatusText.innerHTML = `✅ <strong>Resume parsed & saved:</strong> "${file.name}"`;
      }

      loadResumes();
      loadProfile();
      const chatTab = document.getElementById('tab-chat');
      if (chatTab && chatTab.classList.contains('active') && typeof appendChatAgentResponse === 'function') {
        appendChatAgentResponse({
          reply: data.isDuplicate
            ? `**${file.name}** was already in your Resume Vault and is now set as your active résumé.`
            : `Uploaded and parsed **${file.name}**. Your skills and contact details are now active for job matching and tailoring.`,
          cardType: 'text'
        });
      }
    } catch (err) {
      uploadStatusText.className = 'file-status status-error';
      uploadStatusText.innerHTML = `❌ <strong>Upload error:</strong> ${escapeHtml(err.message)}`;
    }
  }

  async function loadResumes() {
    try {
      const res = await fetch('/api/resumes');
      const data = await res.json();
      renderResumesList(data.resumes || [], data.activeResumeId);
    } catch (e) {}
  }

  function renderResumesList(resumes, activeId) {
    if (!resumesListContainer) return;
    if (resumes.length === 0) {
      resumesListContainer.innerHTML = '<div class="empty-state" style="padding:1rem;">No resumes uploaded yet. Drop a PDF above.</div>';
      return;
    }

    resumesListContainer.innerHTML = resumes.map(r => {
      const isActive = r.id === activeId || r.isActive;
      return `
        <div class="resume-item-card ${isActive ? 'is-active' : ''}">
          <div>
            <div class="resume-item-name">
              <span>📄 ${escapeHtml(r.originalName || r.fileName)}</span>
              ${isActive ? '<span class="badge badge-success" style="font-size:0.7rem;">✓ Active Resume</span>' : ''}
            </div>
            <div class="resume-item-meta">
              Skills: ${(r.skills?.languages || []).slice(0, 4).join(', ') || 'Parsed'} • Uploaded: ${new Date(r.uploadedAt).toLocaleDateString()}
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:0.6rem;">
            ${!isActive ? `<button class="btn-secondary" onclick="activateResume('${r.id}')" style="padding:0.4rem 0.8rem; font-size:0.78rem;">Use This Resume</button>` : ''}
            <button class="btn-danger" onclick="deleteResume('${r.id}')" title="Delete Resume">🗑️</button>
          </div>
        </div>
      `;
    }).join('');
  }

  window.activateResume = async (id) => {
    try {
      const res = await fetch(`/api/resumes/${id}/activate`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        loadResumes();
        loadProfile();
      }
    } catch (e) {}
  };

  window.deleteResume = async (id) => {
    if (!confirm('Are you sure you want to delete this resume?')) return;
    try {
      await fetch(`/api/resumes/${id}`, { method: 'DELETE' });
      loadResumes();
      loadProfile();
    } catch (e) {}
  };

  function renderParsedProfile(profile) {
    const resume = profile.resume || {};

    // Skills
    const skills = resume.skills || {};
    const allSkills = [
      ...(skills.languages || []),
      ...(skills.frameworks || []),
      ...(skills.databases || []),
      ...(skills.tools || [])
    ];

    if (allSkills.length > 0) {
      skillsContainer.innerHTML = allSkills.map(s => `<span class="skill-tag">${escapeHtml(s)}</span>`).join('');
    }

    // Education
    if (resume.education && resume.education.length > 0) {
      educationContainer.innerHTML = resume.education.map(edu => `
        <div class="info-card">
          <strong>${escapeHtml(edu.degree || 'Degree')}</strong>
          <span>${escapeHtml(edu.institution || '')} • ${escapeHtml(edu.endDate || '')}</span>
        </div>
      `).join('');
    }

    // Projects
    if (resume.projects && resume.projects.length > 0) {
      projectsContainer.innerHTML = resume.projects.map(proj => `
        <div class="info-card">
          <strong>${escapeHtml(proj.title || 'Project')}</strong>
          <span>${escapeHtml(proj.description || '')}</span>
        </div>
      `).join('');
    }
  }

  // ==================== 4. Profile & Fallbacks ====================
  const profileForm = document.getElementById('profileForm');
  const quickName = document.getElementById('quickName');
  const quickRole = document.getElementById('quickRole');
  const avatarLetter = document.getElementById('avatarLetter');

  async function loadProfile() {
    try {
      const res = await fetch('/api/profile');
      const profile = await res.json();
      if (!profile) return;

      const p = profile.personal || {};
      const prefs = profile.preferences || {};

      const setPill = (id, val) => {
        const el = document.getElementById(id);
        if (el) {
          if (val && String(val).trim()) {
            el.textContent = val;
            el.style.color = '#a7f3d0';
          } else {
            el.textContent = '(Not detected in resume)';
            el.style.color = 'var(--text-muted)';
          }
        }
      };

      setPill('displayFullName', p.fullName);
      setPill('displayEmail', p.email);
      setPill('displayPhone', p.phone);
      setPill('displayLinkedin', p.linkedinUrl);
      setPill('displayGithub', p.githubUrl);
      setPill('displayPortfolio', p.portfolioUrl);

      if (document.getElementById('fullName')) document.getElementById('fullName').value = p.fullName || '';
      if (document.getElementById('email')) document.getElementById('email').value = p.email || '';
      if (document.getElementById('phone')) document.getElementById('phone').value = p.phone || '';
      if (document.getElementById('dateOfBirth')) document.getElementById('dateOfBirth').value = p.dateOfBirth || '';
      if (document.getElementById('gender')) document.getElementById('gender').value = p.gender || 'Prefer not to say';
      if (document.getElementById('panCard')) document.getElementById('panCard').value = p.panCard || '';
      if (document.getElementById('currentCity')) document.getElementById('currentCity').value = p.currentCity || '';
      if (document.getElementById('linkedinUrl')) document.getElementById('linkedinUrl').value = p.linkedinUrl || '';
      if (document.getElementById('githubUrl')) document.getElementById('githubUrl').value = p.githubUrl || '';
      if (document.getElementById('portfolioUrl')) document.getElementById('portfolioUrl').value = p.portfolioUrl || '';

      if (document.getElementById('experienceLevel')) document.getElementById('experienceLevel').value = prefs.experienceLevel || 'Fresher (0-1 YOE)';
      if (document.getElementById('noticePeriodDays')) document.getElementById('noticePeriodDays').value = String(prefs.noticePeriodDays ?? 0);
      if (document.getElementById('requiresSponsorship')) document.getElementById('requiresSponsorship').value = String(prefs.requiresSponsorship ?? false);
      if (document.getElementById('willingToRelocate')) document.getElementById('willingToRelocate').value = String(prefs.willingToRelocate ?? true);
      if (document.getElementById('remotePreference')) document.getElementById('remotePreference').value = prefs.remotePreference || 'Flexible';
      if (document.getElementById('preferredRoles')) document.getElementById('preferredRoles').value = (prefs.preferredRoles || []).join(', ');

      document.getElementById('graduationYear').value = prefs.graduationYear || '';
      document.getElementById('targetRegion').value = prefs.targetRegion || '';
      radarLocationQuery.value = prefs.targetRegion || '';
      radarRoleQuery.value = prefs.preferredRoles?.[0] || '';
      const creds = profile.credentials || {};
      if (document.getElementById('credAccountEmail')) {
        document.getElementById('credAccountEmail').value = creds.accountEmail || p.email || '';
      }
      if (document.getElementById('credDefaultPassword')) {
        document.getElementById('credDefaultPassword').value = creds.defaultPassword || '';
      }

      if (p.fullName) {
        quickName.textContent = p.fullName;
        avatarLetter.textContent = p.fullName.charAt(0).toUpperCase();
        const welcomeHeading = document.getElementById('chatWelcomeHeading');
        if (welcomeHeading) {
          welcomeHeading.textContent = `Welcome back, ${p.fullName.split(' ')[0]} — what should we tackle first?`;
        }
      }
      if (prefs.experienceLevel) {
        quickRole.textContent = prefs.experienceLevel;
      }

      // Sync Chat Topbar & Right Inspector Context
      const activeRes = (profile.resumes || []).find(r => r.isActive) || profile.resume;
      const resumeName = activeRes?.originalName || activeRes?.fileName || '';
      const chatResumeChip = document.getElementById('chatResumeChip');
      const chatCohortChip = document.getElementById('chatCohortChip');
      const capsuleResumeBadge = document.getElementById('capsuleResumeBadge');
      const inspectorResumeName = document.getElementById('inspectorResumeName');
      const inspectorTargetRole = document.getElementById('inspectorTargetRole');
      const inspectorRegion = document.getElementById('inspectorRegion');
      const inspectorGradYear = document.getElementById('inspectorGradYear');
      const inspectorSkillsWrap = document.getElementById('inspectorSkillsWrap');

      if (chatResumeChip) chatResumeChip.textContent = resumeName ? `📄 ${resumeName.slice(0, 22)}` : '📄 No resume';
      if (capsuleResumeBadge) capsuleResumeBadge.textContent = resumeName ? `Resume: ${resumeName.slice(0, 20)}` : 'Resume: Not set';
      if (chatCohortChip) chatCohortChip.textContent = prefs.graduationYear ? `🎓 Class ${prefs.graduationYear}` : '🎓 Cohort N/A';
      if (inspectorResumeName) inspectorResumeName.textContent = resumeName || 'None uploaded';
      if (inspectorTargetRole) inspectorTargetRole.textContent = (prefs.preferredRoles || [])[0] || 'Software Engineer';
      if (inspectorRegion) inspectorRegion.textContent = prefs.targetRegion || 'Flexible';
      if (inspectorGradYear) inspectorGradYear.textContent = prefs.graduationYear || 'Not set';
      if (inspectorSkillsWrap) {
        const sk = profile.resume?.skills || {};
        const topSkills = [...(sk.languages || []), ...(sk.frameworks || []), ...(sk.tools || [])].slice(0, 8);
        inspectorSkillsWrap.innerHTML = topSkills.map(s => `<span class="skill-tag">${escapeHtml(s)}</span>`).join('');
      }

      renderParsedProfile(profile);
    } catch (err) {}
  }

  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('saveProfileBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    const updated = {
      personal: {
        fullName: document.getElementById('fullName').value.trim(),
        email: document.getElementById('email').value.trim(),
        phone: document.getElementById('phone').value.trim(),
        dateOfBirth: document.getElementById('dateOfBirth').value.trim(),
        gender: document.getElementById('gender').value,
        panCard: document.getElementById('panCard') ? document.getElementById('panCard').value.trim().toUpperCase() : '',
        currentCity: document.getElementById('currentCity').value.trim(),
        linkedinUrl: document.getElementById('linkedinUrl').value.trim(),
        githubUrl: document.getElementById('githubUrl').value.trim(),
        portfolioUrl: document.getElementById('portfolioUrl').value.trim()
      },
      credentials: {
        accountEmail: (document.getElementById('credAccountEmail') ? document.getElementById('credAccountEmail').value.trim() : '') || '',
        defaultPassword: document.getElementById('credDefaultPassword') ? document.getElementById('credDefaultPassword').value : '',
        savePasswords: true
      },
      preferences: {
        graduationYear: document.getElementById('graduationYear').value,
        targetRegion: document.getElementById('targetRegion').value.trim(),
        experienceLevel: document.getElementById('experienceLevel').value,
        noticePeriodDays: parseInt(document.getElementById('noticePeriodDays').value, 10),
        requiresSponsorship: document.getElementById('requiresSponsorship').value === 'true',
        willingToRelocate: document.getElementById('willingToRelocate').value === 'true',
        remotePreference: document.getElementById('remotePreference').value,
        preferredRoles: document.getElementById('preferredRoles').value.split(',').map(s => s.trim()).filter(Boolean)
      }
    };

    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Profile update failed');
      if (data.success) {
        await loadProfile();
        await discoverCompanies();
        alert('Profile saved and job matches refreshed.');
      }
    } catch (err) {
      alert('Error saving profile: ' + err.message);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = '💾 Save Profile & Fallbacks';
    }
  });

  // ==================== 5. Multi-API Key Failover Pool (Batch Support) ====================
  const addApiKeyForm = document.getElementById('addApiKeyForm');
  const newApiKeyInput = document.getElementById('newApiKeyInput');
  const apiKeysList = document.getElementById('apiKeysList');
  const apiPoolStatus = document.getElementById('apiPoolStatus');
  const apiPoolPill = document.getElementById('apiPoolPill');

  async function loadApiKeys() {
    try {
      const res = await fetch('/api/keys');
      const data = await res.json();
      renderApiKeys(data.keys || []);
    } catch (err) {}
  }

  function renderApiKeys(keys) {
    apiPoolStatus.textContent = `API Pool: ${keys.length} Key${keys.length === 1 ? '' : 's'}`;
    const hasActive = keys.some(k => k.status === 'active');
    const dot = apiPoolPill.querySelector('.status-dot');
    dot.className = `status-dot ${hasActive ? 'dot-active' : 'dot-warn'}`;

    if (keys.length === 0) {
      apiKeysList.innerHTML = '<div class="empty-state">No Gemini API keys in pool. Paste 1 or more keys above to enable AI question answering.</div>';
      return;
    }

    apiKeysList.innerHTML = keys.map(k => {
      const isCooldown = k.status === 'cooldown';
      const statusBadge = isCooldown 
        ? `<span class="badge badge-warning">COOLDOWN (${k.remainingCooldownSec}s left)</span>`
        : (k.status === 'active' ? `<span class="badge badge-success">ACTIVE</span>` : `<span class="badge badge-danger">ERROR</span>`);

      return `
        <div class="api-key-item">
          <div class="key-left">
            <span class="status-dot ${isCooldown ? 'dot-warn' : 'dot-active'}"></span>
            <div>
              <span class="key-name">${escapeHtml(k.masked)}</span>
              <div class="key-stats">Success: ${k.successCount} | Failures: ${k.failCount} ${k.lastError ? `(${escapeHtml(k.lastError)})` : ''}</div>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:1rem;">
            ${statusBadge}
            <button class="btn-danger" onclick="removeApiKey('${k.id}')">Remove</button>
          </div>
        </div>
      `;
    }).join('');
  }

  window.removeApiKey = async (id) => {
    if (!confirm('Remove this API key from pool?')) return;
    try {
      await fetch(`/api/keys/${id}`, { method: 'DELETE' });
      loadApiKeys();
    } catch (err) {}
  };

  addApiKeyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawKeys = newApiKeyInput.value.trim();
    if (!rawKeys) return;

    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: rawKeys })
      });
      const data = await res.json();
      if (data.success) {
        newApiKeyInput.value = '';
        alert(`Successfully added ${data.countAdded || 1} API key(s) to the pool!`);
        renderApiKeys(data.keys);
      }
    } catch (err) {
      alert('Failed to add keys: ' + err.message);
    }
  });

  // ==================== Visual Proof Snapshots Gallery & Clean Storage ====================
  const proofSnapshotsGrid = document.getElementById('proofSnapshotsGrid');
  const proofSnapshotsEmpty = document.getElementById('proofSnapshotsEmpty');
  const snapshotCountBadge = document.getElementById('snapshotCountBadge');
  const btnPurgeScreenshots = document.getElementById('btnPurgeScreenshots');

  // Lightbox elements
  const snapshotLightboxModal = document.getElementById('snapshotLightboxModal');
  const lightboxOverlay = document.getElementById('lightboxOverlay');
  const lightboxCloseBtn = document.getElementById('lightboxCloseBtn');
  const lightboxDoneBtn = document.getElementById('lightboxDoneBtn');
  const lightboxImage = document.getElementById('lightboxImage');
  const lightboxTitle = document.getElementById('lightboxTitle');
  const lightboxAction = document.getElementById('lightboxAction');
  const lightboxBadge = document.getElementById('lightboxBadge');
  const lightboxTimestamp = document.getElementById('lightboxTimestamp');
  const lightboxDownloadBtn = document.getElementById('lightboxDownloadBtn');

  async function loadScreenshots() {
    try {
      const res = await fetch('/api/screenshots');
      const data = await res.json();
      const list = data.screenshots || [];

      if (snapshotCountBadge) {
        snapshotCountBadge.textContent = `${list.length} Snapshot${list.length === 1 ? '' : 's'}`;
      }

      const inspectorProofBox = document.getElementById('inspectorProofBox');
      if (inspectorProofBox) {
        if (list.length === 0) {
          inspectorProofBox.innerHTML = '<span class="inspector-proof-empty">No execution snapshots yet.</span>';
        } else {
          const latest = list[0];
          inspectorProofBox.innerHTML = `<img src="${latest.url}" alt="${escapeHtml(latest.title)}" onclick="openSnapshotLightbox('${latest.url}', '${encodeURIComponent(latest.title)}', '${encodeURIComponent(latest.action)}', '${latest.timestamp}', 'PROOF')" /><div style="font-size:0.72rem;color:var(--ink-muted);margin-top:0.35rem;">${escapeHtml(latest.title)} · ${escapeHtml(latest.timestamp)}</div>`;
        }
      }

      if (!proofSnapshotsGrid || !proofSnapshotsEmpty) return;

      if (list.length === 0) {
        proofSnapshotsGrid.innerHTML = '';
        proofSnapshotsEmpty.classList.remove('hidden');
        return;
      }

      proofSnapshotsEmpty.classList.add('hidden');
      proofSnapshotsGrid.innerHTML = list.map(snap => {
        const cat = (snap.category || 'SNAPSHOT').toLowerCase();
        let badgeClass = 'badge-autofill';
        let badgeText = snap.step ? `STEP ${snap.step}` : 'AUTOFILL';
        if (cat === 'auth') {
          badgeClass = 'badge-auth';
          badgeText = 'AUTH GATE';
        } else if (cat === 'review') {
          badgeClass = 'badge-review';
          badgeText = 'REVIEW';
        } else if (cat === 'submission') {
          badgeClass = 'badge-submission';
          badgeText = 'SUBMISSION';
        }

        const sizeKb = Math.round((snap.sizeBytes || 0) / 1024);

        return `
          <div class="snapshot-card" data-filename="${snap.filename}">
            <div class="snapshot-thumb-wrap" onclick="openSnapshotLightbox('${snap.url}', '${encodeURIComponent(snap.title)}', '${encodeURIComponent(snap.action)}', '${snap.timestamp}', '${badgeText}')">
              <img src="${snap.url}" alt="${escapeHtml(snap.title)}" class="snapshot-thumb" loading="lazy" />
              <span class="snapshot-overlay-badge ${badgeClass}">${badgeText}</span>
              <span class="snapshot-zoom-hint">🔍 Enlarge</span>
            </div>
            <div class="snapshot-info">
              <div class="snapshot-title-row">
                <span class="snapshot-card-title">${escapeHtml(snap.title)}</span>
              </div>
              <p class="snapshot-card-desc">${escapeHtml(snap.action)}</p>
              <div class="snapshot-card-footer">
                <span class="snapshot-time">🕒 ${snap.timestamp} ${sizeKb ? `• ${sizeKb} KB` : ''}</span>
                <button type="button" class="btn-inspect-snapshot" onclick="openSnapshotLightbox('${snap.url}', '${encodeURIComponent(snap.title)}', '${encodeURIComponent(snap.action)}', '${snap.timestamp}', '${badgeText}')">
                  Inspect
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      console.error('[Gallery] Failed to load screenshots:', err);
    }
  }

  window.openSnapshotLightbox = function(url, encodedTitle, encodedAction, timestamp, badgeText) {
    if (!snapshotLightboxModal) return;
    const title = decodeURIComponent(encodedTitle || '');
    const action = decodeURIComponent(encodedAction || '');

    if (lightboxImage) lightboxImage.src = url;
    if (lightboxTitle) lightboxTitle.textContent = title || 'Snapshot Proof';
    if (lightboxAction) lightboxAction.textContent = action || 'Automated action captured by agent';
    if (lightboxTimestamp) lightboxTimestamp.textContent = timestamp || '';
    if (lightboxBadge) lightboxBadge.textContent = badgeText || 'PROOF';
    if (lightboxDownloadBtn) {
      lightboxDownloadBtn.href = url;
      lightboxDownloadBtn.download = url.split('/').pop();
    }

    snapshotLightboxModal.classList.remove('hidden');
  };

  function closeSnapshotLightbox() {
    if (snapshotLightboxModal) snapshotLightboxModal.classList.add('hidden');
    if (lightboxImage) lightboxImage.src = '';
  }

  if (lightboxCloseBtn) lightboxCloseBtn.addEventListener('click', closeSnapshotLightbox);
  if (lightboxDoneBtn) lightboxDoneBtn.addEventListener('click', closeSnapshotLightbox);
  if (lightboxOverlay) lightboxOverlay.addEventListener('click', closeSnapshotLightbox);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && snapshotLightboxModal && !snapshotLightboxModal.classList.contains('hidden')) {
      closeSnapshotLightbox();
    }
  });

  if (btnPurgeScreenshots) {
    btnPurgeScreenshots.addEventListener('click', async () => {
      const confirmPurge = confirm('Are you sure you want to clean storage and permanently delete all old proof snapshots?');
      if (!confirmPurge) return;

      btnPurgeScreenshots.disabled = true;
      btnPurgeScreenshots.innerHTML = '<span>⏳ Cleaning...</span>';

      try {
        const res = await fetch('/api/screenshots/purge', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          appendLog({
            timestamp: new Date().toLocaleTimeString(),
            type: 'info',
            actionTag: 'STORAGE',
            message: `Storage cleaned: Purged ${data.deletedCount} old proof snapshot(s).`
          });
          lastSnapshotCount = 0;
          await loadScreenshots();
        } else {
          alert('Failed to clean storage: ' + (data.error || 'Unknown error'));
        }
      } catch (err) {
        alert('Error purging snapshots: ' + err.message);
      } finally {
        btnPurgeScreenshots.disabled = false;
        btnPurgeScreenshots.innerHTML = '<span>🗑️ Clean Storage</span>';
      }
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Reset Browser Cookies & Stale Identity Session
  async function handleResetBrowserSession() {
    if (!confirm('This will clear persistent cookies and cached sessions for employer portals (fixing "You already have an active session" errors). Proceed?')) {
      return;
    }
    try {
      const res = await fetch('/api/session/reset-browser', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('Browser cookies and session storage successfully reset! You can now launch your application fresh.');
        const diagCard = document.getElementById('errorDiagnosticCard');
        if (diagCard) diagCard.classList.add('hidden');
      } else {
        alert('Notice: ' + (data.message || 'Reset completed'));
      }
    } catch (err) {
      alert('Error resetting browser session: ' + err.message);
    }
  }

  const btnHeaderReset = document.getElementById('btnHeaderResetSession');
  if (btnHeaderReset) {
    btnHeaderReset.addEventListener('click', handleResetBrowserSession);
  }

  const btnDiagReset = document.getElementById('btnDiagResetSession');
  if (btnDiagReset) {
    btnDiagReset.addEventListener('click', handleResetBrowserSession);
  }

  const btnDismiss = document.getElementById('btnDismissError');
  if (btnDismiss) {
    btnDismiss.addEventListener('click', () => {
      const diagCard = document.getElementById('errorDiagnosticCard');
      if (diagCard) diagCard.classList.add('hidden');
    });
  }

  const btnRetry = document.getElementById('btnRetryApplication');
  if (btnRetry) {
    btnRetry.addEventListener('click', () => {
      const diagCard = document.getElementById('errorDiagnosticCard');
      if (diagCard) diagCard.classList.add('hidden');
      const startBtn = document.getElementById('startApplyBtn');
      if (startBtn) startBtn.click();
    });
  }

  // ==================== 6. 3-Stage Flow, Auth & Systematic Chatbot ====================
  const viewLanding = document.getElementById('viewLanding');
  const viewAuth = document.getElementById('viewAuth');
  const viewWorkspace = document.getElementById('viewWorkspace');

  function showStage(stageName, targetTab = null) {
    if (viewLanding) viewLanding.classList.toggle('hidden', stageName !== 'landing');
    if (viewAuth) viewAuth.classList.toggle('hidden', stageName !== 'auth');
    if (viewWorkspace) viewWorkspace.classList.toggle('hidden', stageName !== 'workspace');
    if (stageName === 'workspace' && targetTab) {
      switchWorkspaceTab(targetTab);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Landing -> Interactive Studio Scene Pills
  const studioScene = document.getElementById('studioScene');
  const sceneCaption = document.getElementById('sceneCaption');
  const scenePills = document.querySelectorAll('.scene-pill');
  const sceneCaptions = {
    scan: 'Your AI copilot monitors live company boards and surfaces roles matched to your graduation year & skills.',
    tailor: 'Generates a clean, role-specific PDF résumé highlighting your strongest projects without altering your source file.',
    apply: 'Navigates multi-step ATS portals, answers screeners truthfully, and pauses for your one-click verification.'
  };
  let sceneIndex = 0;
  const sceneOrder = ['scan', 'tailor', 'apply'];
  let sceneAutoPaused = false;

  function setStudioStep(step) {
    if (studioScene) studioScene.setAttribute('data-highlight', step);
    scenePills.forEach(p => p.classList.toggle('active', p.getAttribute('data-scene-step') === step));
    if (sceneCaption && sceneCaptions[step]) sceneCaption.textContent = sceneCaptions[step];
  }

  scenePills.forEach(pill => {
    pill.addEventListener('click', () => {
      sceneAutoPaused = true;
      setStudioStep(pill.getAttribute('data-scene-step'));
    });
  });

  setInterval(() => {
    if (sceneAutoPaused || !viewLanding || viewLanding.classList.contains('hidden')) return;
    sceneIndex = (sceneIndex + 1) % sceneOrder.length;
    setStudioStep(sceneOrder[sceneIndex]);
  }, 3600);

  // Stage 2 Showcase Prompt Subtle Cycler
  const showcasePromptText = document.getElementById('showcasePromptText');
  const showcasePrompts = [
    'software engineer internships, bengaluru',
    'remote full stack fresher roles, 2028',
    'backend developer openings, pune'
  ];
  let showcaseIdx = 0;
  setInterval(() => {
    if (!showcasePromptText || !viewAuth || viewAuth.classList.contains('hidden')) return;
    showcaseIdx = (showcaseIdx + 1) % showcasePrompts.length;
    showcasePromptText.textContent = showcasePrompts[showcaseIdx];
  }, 4000);

  // Auth Stage Controls
  const authChoicePane = document.getElementById('authChoicePane');
  const authFormPane = document.getElementById('authFormPane');
  const authFormTitle = document.getElementById('authFormTitle');
  const authFormSub = document.getElementById('authFormSub');
  const authSignupNameGroup = document.getElementById('authSignupNameGroup');
  const authSignupMetaGroup = document.getElementById('authSignupMetaGroup');
  const btnAuthSubmit = document.getElementById('btnAuthSubmit');
  const authSwitchPrompt = document.getElementById('authSwitchPrompt');
  const btnToggleAuthMode = document.getElementById('btnToggleAuthMode');
  const authErrorBanner = document.getElementById('authErrorBanner');
  const authSubmitForm = document.getElementById('authSubmitForm');
  let authMode = 'signup';

  function openAuthStage(mode = null) {
    showStage('auth');
    if (mode === 'signup' || mode === 'login') {
      openAuthForm(mode);
    } else {
      if (authChoicePane) authChoicePane.classList.remove('hidden');
      if (authFormPane) authFormPane.classList.add('hidden');
    }
  }

  function openAuthForm(mode) {
    authMode = mode;
    if (authChoicePane) authChoicePane.classList.add('hidden');
    if (authFormPane) authFormPane.classList.remove('hidden');
    if (authErrorBanner) authErrorBanner.classList.add('hidden');

    const isSignup = mode === 'signup';
    if (authSignupNameGroup) authSignupNameGroup.classList.toggle('hidden', !isSignup);
    if (authSignupMetaGroup) authSignupMetaGroup.classList.toggle('hidden', !isSignup);
    if (authFormTitle) authFormTitle.textContent = isSignup ? 'Create your account' : 'Welcome back';
    if (authFormSub) authFormSub.textContent = isSignup ? 'Personalize your chatbot copilot and ATS profile.' : 'Sign in to open your systematic career workspace.';
    if (btnAuthSubmit) btnAuthSubmit.textContent = isSignup ? 'Create Account & Open Chat →' : 'Log In & Open Chat →';
    if (authSwitchPrompt) authSwitchPrompt.textContent = isSignup ? 'Already have an account?' : 'New to AgentFlow?';
    if (btnToggleAuthMode) btnToggleAuthMode.textContent = isSignup ? 'Log in' : 'Join AgentFlow';
  }

  ['btnNavMeetAgent', 'btnHeroMeetAgent'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => openAuthStage());
  });
  document.querySelectorAll('[data-open-auth]').forEach(el => {
    el.addEventListener('click', () => openAuthStage(el.getAttribute('data-open-auth')));
  });
  document.querySelectorAll('[data-open-workspace]').forEach(el => {
    el.addEventListener('click', () => showStage('workspace', el.getAttribute('data-open-workspace')));
  });

  const btnHeroSkipWorkspace = document.getElementById('btnHeroSkipWorkspace');
  if (btnHeroSkipWorkspace) btnHeroSkipWorkspace.addEventListener('click', () => showStage('workspace', 'tab-chat'));

  const btnAuthBackLanding = document.getElementById('btnAuthBackLanding');
  if (btnAuthBackLanding) btnAuthBackLanding.addEventListener('click', () => showStage('landing'));

  const btnAuthSkipGuest = document.getElementById('btnAuthSkipGuest');
  if (btnAuthSkipGuest) btnAuthSkipGuest.addEventListener('click', () => showStage('workspace', 'tab-chat'));

  const btnContinueGuest = document.getElementById('btnContinueGuest');
  if (btnContinueGuest) btnContinueGuest.addEventListener('click', () => showStage('workspace', 'tab-chat'));

  const btnShowSignup = document.getElementById('btnShowSignup');
  if (btnShowSignup) btnShowSignup.addEventListener('click', () => openAuthForm('signup'));

  const btnShowLogin = document.getElementById('btnShowLogin');
  if (btnShowLogin) btnShowLogin.addEventListener('click', () => openAuthForm('login'));

  const btnAuthFormBack = document.getElementById('btnAuthFormBack');
  if (btnAuthFormBack) {
    btnAuthFormBack.addEventListener('click', () => {
      if (authChoicePane) authChoicePane.classList.remove('hidden');
      if (authFormPane) authFormPane.classList.add('hidden');
    });
  }

  if (btnToggleAuthMode) {
    btnToggleAuthMode.addEventListener('click', () => openAuthForm(authMode === 'signup' ? 'login' : 'signup'));
  }

  const btnWorkspaceToLanding = document.getElementById('btnWorkspaceToLanding');
  if (btnWorkspaceToLanding) btnWorkspaceToLanding.addEventListener('click', () => showStage('landing'));

  function applyLoggedInUser(user) {
    if (!user) return;
    if (user.fullName) {
      quickName.textContent = user.fullName;
      avatarLetter.textContent = user.fullName.charAt(0).toUpperCase();
      const welcomeHeading = document.getElementById('chatWelcomeHeading');
      if (welcomeHeading) {
        welcomeHeading.textContent = `Welcome, ${user.fullName.split(' ')[0]} — what should we tackle first?`;
      }
    }
    if (user.targetRole) quickRole.textContent = user.targetRole;
  }

  if (authSubmitForm) {
    authSubmitForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (authErrorBanner) authErrorBanner.classList.add('hidden');

      const email = document.getElementById('authUserEmail').value.trim();
      const password = document.getElementById('authUserPassword').value;
      const fullName = document.getElementById('authUserFullName').value.trim();
      const targetRole = document.getElementById('authUserRole').value.trim();
      const gradYear = document.getElementById('authUserGradYear').value.trim();

      const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body = authMode === 'signup'
        ? { fullName, email, password, targetRole, graduationYear: gradYear }
        : { email, password };

      btnAuthSubmit.disabled = true;
      const prevLabel = btnAuthSubmit.textContent;
      btnAuthSubmit.textContent = 'Opening workspace...';

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Authentication failed');

        localStorage.setItem('agentflow_auth_token', data.token);
        applyLoggedInUser(data.user);
        await loadProfile();
        showStage('workspace', 'tab-chat');
      } catch (err) {
        if (authErrorBanner) {
          authErrorBanner.textContent = err.message;
          authErrorBanner.classList.remove('hidden');
        }
      } finally {
        btnAuthSubmit.disabled = false;
        btnAuthSubmit.textContent = prevLabel;
      }
    });
  }

  const btnLogout = document.getElementById('btnLogout');
  if (btnLogout) {
    btnLogout.addEventListener('click', async () => {
      const token = localStorage.getItem('agentflow_auth_token');
      if (token) {
        fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
        localStorage.removeItem('agentflow_auth_token');
      }
      openAuthStage();
    });
  }

  async function restoreAuthSession() {
    const token = localStorage.getItem('agentflow_auth_token');
    if (!token) return;
    try {
      const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.authenticated && data.user) {
        applyLoggedInUser(data.user);
        showStage('workspace', 'tab-chat');
      }
    } catch (e) {}
  }

  // ==================== Systematic Chatbot Controller ====================
  const chatMessages = document.getElementById('chatMessages');
  const chatWelcomeBlock = document.getElementById('chatWelcomeBlock');
  const chatComposerForm = document.getElementById('chatComposerForm');
  const chatInput = document.getElementById('chatInput');
  const btnChatSend = document.getElementById('btnChatSend');
  const btnClearChat = document.getElementById('btnClearChat');
  const btnToggleInspector = document.getElementById('btnToggleInspector');
  const chatWorkspaceGrid = document.getElementById('chatWorkspaceGrid');
  const chatInspector = document.getElementById('chatInspector');
  const chatSystemStatusTag = document.getElementById('chatSystemStatusTag');
  const chatHistory = [];

  if (btnToggleInspector && chatWorkspaceGrid) {
    btnToggleInspector.addEventListener('click', () => {
      const collapsed = chatWorkspaceGrid.classList.toggle('inspector-collapsed');
      btnToggleInspector.classList.toggle('is-open', !collapsed);
    });
  }

  const btnToggleMobileSidebar = document.getElementById('btnToggleMobileSidebar');
  const wsSidebar = document.getElementById('wsSidebar');
  if (btnToggleMobileSidebar && wsSidebar) {
    btnToggleMobileSidebar.addEventListener('click', () => wsSidebar.classList.toggle('open'));
  }

  const btnMobileInspector = document.getElementById('btnMobileInspector');
  if (btnMobileInspector && chatInspector) {
    btnMobileInspector.addEventListener('click', () => {
      if (chatWorkspaceGrid) chatWorkspaceGrid.classList.remove('inspector-collapsed');
      chatInspector.classList.toggle('mobile-open');
    });
  }

  const btnComposerMenuToggle = document.getElementById('btnComposerMenuToggle');
  const composerQuickMenu = document.getElementById('composerQuickMenu');
  if (btnComposerMenuToggle && composerQuickMenu) {
    btnComposerMenuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      composerQuickMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!composerQuickMenu.contains(e.target) && e.target !== btnComposerMenuToggle) {
        composerQuickMenu.classList.add('hidden');
      }
    });
    composerQuickMenu.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => composerQuickMenu.classList.add('hidden'));
    });
  }

  const btnChatUploadResume = document.getElementById('btnChatUploadResume');
  if (btnChatUploadResume) {
    btnChatUploadResume.addEventListener('click', () => {
      if (resumeFileInput) resumeFileInput.click();
    });
  }

  if (chatInput) {
    chatInput.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = `${Math.min(chatInput.scrollHeight, 130)}px`;
    });
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (chatComposerForm) chatComposerForm.dispatchEvent(new Event('submit'));
      }
    });
  }

  function formatInlineMarkdown(text) {
    return escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
  }

  function appendChatUserMessage(text) {
    if (!chatMessages) return;
    if (chatWelcomeBlock) chatWelcomeBlock.classList.add('hidden');
    const row = document.createElement('div');
    row.className = 'chat-row user';
    row.innerHTML = `<div class="chat-bubble-user">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    chatMessages.appendChild(row);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function appendChatTyping() {
    if (!chatMessages) return null;
    const row = document.createElement('div');
    row.className = 'chat-row agent';
    row.innerHTML = `
      <div class="chat-avatar-sm">AF</div>
      <div class="chat-bubble-agent">
        <div class="chat-typing-dots"><span></span><span></span><span></span></div>
      </div>
    `;
    chatMessages.appendChild(row);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return row;
  }

  function launchJobFromChat(jobUrl, companyName = '', jobTitle = '', jobDescription = '', modeOverride = null) {
    const mode = modeOverride || (chatModeSelect ? chatModeSelect.value : 'review');
    updateModeSelection(mode);
    const urlInput = document.getElementById('targetJobUrl');
    const compInput = document.getElementById('targetCompanyName');
    const titleInput = document.getElementById('targetJobTitle');
    const descInput = document.getElementById('jobDescription');
    if (urlInput) urlInput.value = jobUrl || '';
    if (compInput) compInput.value = companyName || '';
    if (titleInput) titleInput.value = jobTitle || '';
    if (descInput) descInput.value = jobDescription || '';

    fetch('/api/apply/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobUrl,
        companyName,
        jobTitle,
        mode,
        jobDescription: String(jobDescription || '').slice(0, 60000)
      })
    })
      .then(r => r.json().then(d => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!ok) throw new Error(d.error || 'Could not start agent');
        appendChatAgentResponse({
          reply: `Started application agent in **${mode === 'auto' ? 'Auto-Pilot' : 'Verification Review'}** mode for **${jobTitle || companyName || jobUrl}**. Live progress is shown in the banner below and the right inspector.`,
          cardType: 'text'
        });
      })
      .catch(err => {
        appendChatAgentResponse({ reply: `Could not launch application: ${err.message}`, cardType: 'text' });
      });
  }

  function appendChatAgentResponse(data) {
    if (!chatMessages) return;
    const row = document.createElement('div');
    row.className = 'chat-row agent';

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble-agent';
    bubble.innerHTML = `<div class="chat-reply-text">${formatInlineMarkdown(data.reply || '')}</div>`;

    // Render structured job cards inside chat
    if (data.cardType === 'jobs' && data.payload?.jobs?.length) {
      const grid = document.createElement('div');
      grid.className = 'chat-jobs-grid';
      data.payload.jobs.forEach(job => {
        const card = document.createElement('div');
        card.className = 'chat-job-card';
        card.innerHTML = `
          <div>
            <div class="cjc-top">
              <div class="cjc-title">${escapeHtml(job.title)}${job.company ? ' · ' + escapeHtml(job.company) : ''}</div>
              <span class="cjc-score">${job.matchScore || 0}%</span>
            </div>
            <div class="cjc-meta">📍 ${escapeHtml(job.location || 'Flexible')}</div>
            <p class="cjc-reason">${escapeHtml(job.reason || '')}</p>
          </div>
          <div class="cjc-actions">
            <button type="button" class="btn-cjc-apply">Auto-Apply →</button>
          </div>
        `;
        card.querySelector('.btn-cjc-apply').addEventListener('click', () => {
          launchJobFromChat(job.url, job.company || '', job.title || '', job.description || '');
        });
        grid.appendChild(card);
      });
      bubble.appendChild(grid);
    }

    // Render systematic readiness checklist inside chat
    if (data.cardType === 'readiness' && data.payload?.checks) {
      const list = document.createElement('div');
      list.className = 'chat-readiness-list';
      data.payload.checks.forEach(chk => {
        const item = document.createElement('div');
        item.className = 'crl-item';
        item.innerHTML = `
          <div class="crl-left">
            <span class="crl-badge ${chk.ok ? 'ok' : 'warn'}">${chk.ok ? '✓' : '!'}</span>
            <div>
              <div class="crl-label">${escapeHtml(chk.label)}</div>
              <div class="crl-detail">${escapeHtml(chk.detail)}</div>
            </div>
          </div>
          <button type="button" class="crl-btn">${chk.ok ? 'View' : 'Fix'}</button>
        `;
        item.querySelector('.crl-btn').addEventListener('click', () => switchWorkspaceTab(chk.actionTab));
        list.appendChild(item);
      });
      bubble.appendChild(list);

      if (data.payload.skills?.length) {
        const skillsDiv = document.createElement('div');
        skillsDiv.className = 'tags-container';
        skillsDiv.style.marginTop = '0.7rem';
        skillsDiv.innerHTML = data.payload.skills.map(s => `<span class="skill-tag">${escapeHtml(s)}</span>`).join('');
        bubble.appendChild(skillsDiv);
      }
    }

    // Render URL action buttons inside chat
    if (data.cardType === 'url_action' && data.payload?.url) {
      const actions = document.createElement('div');
      actions.className = 'chat-url-actions';
      const targetUrl = data.payload.url;
      actions.innerHTML = `
        <button type="button" class="btn-url-launch" data-launch="review">🛡️ Launch in Review Mode</button>
        <button type="button" class="btn-url-launch ember" data-launch="auto">⚡ Launch Auto-Pilot</button>
        <button type="button" class="btn-url-launch secondary" data-launch="console">Open in Target Apply →</button>
      `;
      actions.querySelector('[data-launch="review"]').addEventListener('click', () => launchJobFromChat(targetUrl, '', '', '', 'review'));
      actions.querySelector('[data-launch="auto"]').addEventListener('click', () => launchJobFromChat(targetUrl, '', '', '', 'auto'));
      actions.querySelector('[data-launch="console"]').addEventListener('click', () => {
        document.getElementById('targetJobUrl').value = targetUrl;
        switchWorkspaceTab('tab-apply');
      });
      bubble.appendChild(actions);
    }

    row.innerHTML = `<div class="chat-avatar-sm">AF</div>`;
    row.appendChild(bubble);
    chatMessages.appendChild(row);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  async function sendChatMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;

    appendChatUserMessage(text);
    chatHistory.push({ role: 'user', text });
    if (chatInput) {
      chatInput.value = '';
      chatInput.style.height = 'auto';
    }
    if (btnChatSend) btnChatSend.disabled = true;
    if (chatSystemStatusTag) chatSystemStatusTag.textContent = 'Thinking...';

    const typingNode = appendChatTyping();
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: chatHistory.slice(-8),
          mode: chatModeSelect ? chatModeSelect.value : 'review'
        })
      });
      const data = await res.json();
      if (typingNode) typingNode.remove();
      if (!res.ok) throw new Error(data.error || 'Chat request failed');

      chatHistory.push({ role: 'agent', text: data.reply || '' });
      appendChatAgentResponse(data);
    } catch (err) {
      if (typingNode) typingNode.remove();
      appendChatAgentResponse({ reply: `Error: ${err.message}`, cardType: 'text' });
    } finally {
      if (btnChatSend) btnChatSend.disabled = false;
      if (chatSystemStatusTag) chatSystemStatusTag.textContent = 'Ready';
    }
  }

  if (chatComposerForm) {
    chatComposerForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendChatMessage(chatInput ? chatInput.value : '');
    });
  }

  document.querySelectorAll('[data-chat-prompt]').forEach(btn => {
    btn.addEventListener('click', () => sendChatMessage(btn.getAttribute('data-chat-prompt')));
  });

  document.querySelectorAll('[data-focus-composer]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (chatInput) {
        chatInput.value = 'Apply to ';
        chatInput.focus();
      }
    });
  });

  if (btnClearChat) {
    btnClearChat.addEventListener('click', () => {
      chatHistory.length = 0;
      if (chatMessages) {
        chatMessages.querySelectorAll('.chat-row').forEach(r => r.remove());
      }
      if (chatWelcomeBlock) chatWelcomeBlock.classList.remove('hidden');
    });
  }

  // Sync live application status into Chat Banner & Right Inspector
  window.syncChatInspectorSession = function(session, pct) {
    const status = session.status || 'IDLE';
    const isRunning = ['INITIALIZING', 'NAVIGATING', 'ANALYZING', 'FILLING', 'SUBMITTING'].includes(status);
    const isReview = status === 'WAITING_FOR_REVIEW';
    const isAuth = status === 'WAITING_FOR_AUTH';

    const inspectorStatusBadge = document.getElementById('inspectorStatusBadge');
    const inspectorActionTitle = document.getElementById('inspectorActionTitle');
    const inspectorActionDetail = document.getElementById('inspectorActionDetail');
    const inspectorProgressBar = document.getElementById('inspectorProgressBar');
    const stepPills = document.querySelectorAll('#inspectorStepPills .isp');

    if (inspectorStatusBadge) {
      inspectorStatusBadge.textContent = status;
      inspectorStatusBadge.className = `badge ${getStatusBadgeClass(status)}`;
    }
    if (inspectorActionTitle) inspectorActionTitle.textContent = session.currentAction || 'Agent Ready';
    if (inspectorActionDetail) inspectorActionDetail.textContent = session.currentActionDetail || 'Ready to process application.';
    if (inspectorProgressBar) inspectorProgressBar.style.width = `${pct}%`;

    const pipeStep = session.pipelineStep || 1;
    stepPills.forEach(pill => {
      const stepNum = parseInt(pill.getAttribute('data-step'), 10);
      pill.classList.remove('active', 'done');
      if (status === 'COMPLETED' || stepNum < pipeStep) pill.classList.add('done');
      else if (stepNum === pipeStep && status !== 'IDLE') pill.classList.add('active');
    });

    const chatLiveBanner = document.getElementById('chatLiveBanner');
    const clbTitle = document.getElementById('clbTitle');
    const clbDetail = document.getElementById('clbDetail');
    const clbReviewBtn = document.getElementById('clbReviewBtn');
    const clbAuthBtn = document.getElementById('clbAuthBtn');

    if (chatLiveBanner) {
      const showBanner = isRunning || isReview || isAuth || status === 'PAUSED' || status === 'COMPLETED' || status === 'FAILED';
      chatLiveBanner.classList.toggle('hidden', !showBanner || status === 'IDLE');
      if (clbTitle) clbTitle.textContent = `${status}: ${session.currentAction || 'Application Session'}`;
      if (clbDetail) clbDetail.textContent = session.currentActionDetail || '';
      if (clbReviewBtn) clbReviewBtn.classList.toggle('hidden', !isReview);
      if (clbAuthBtn) clbAuthBtn.classList.toggle('hidden', !isAuth);
    }
  };

  ['clbReviewBtn', 'clbAuthBtn', 'clbOpenConsoleBtn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => switchWorkspaceTab('tab-apply'));
  });

  // ==================== Initialize Application on Load ====================
  restoreAuthSession();
  loadProfile().then(discoverCompanies);
  loadResumes();
  loadApiKeys();
  loadScreenshots();
  startSessionPolling();
  document.getElementById('targetJobUrl').addEventListener('input', () => { document.getElementById('jobDescription').value = ''; });
});

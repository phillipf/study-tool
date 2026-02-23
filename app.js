"use strict";

const STORAGE_KEY = "revision-priority-studio.v1";
const DAY_MS = 24 * 60 * 60 * 1000;
const MIGRATION_MARKER_PREFIX = "revision-priority-studio.migrated";
const SUPABASE_TABLES = {
  exams: "exams",
  topics: "topics",
  sessions: "study_sessions"
};

const initialLocalState = loadState();
const startupLocalExams = deepCloneExams(initialLocalState.exams);

const state = {
  exams: initialLocalState.exams,
  selectedExamId: initialLocalState.selectedExamId,
  supabaseClient: null,
  supabaseConfigured: false,
  ownerUserId: null,
  currentUser: null,
  isBusy: false
};

const elements = {
  examForm: document.getElementById("exam-form"),
  examName: document.getElementById("exam-name"),
  examDate: document.getElementById("exam-date"),
  examList: document.getElementById("exam-list"),
  examDetail: document.getElementById("exam-detail"),
  examDetailEmpty: document.getElementById("exam-detail-empty"),
  selectedExamTitle: document.getElementById("selected-exam-title"),
  selectedExamDate: document.getElementById("selected-exam-date"),
  selectedExamCountdown: document.getElementById("selected-exam-countdown"),
  selectedExamProgressText: document.getElementById("selected-exam-progress-text"),
  selectedExamProgressFill: document.getElementById("selected-exam-progress-fill"),
  topicForm: document.getElementById("topic-form"),
  topicName: document.getElementById("topic-name"),
  sessionForm: document.getElementById("session-form"),
  sessionTopic: document.getElementById("session-topic"),
  sessionDate: document.getElementById("session-date"),
  sessionResult: document.getElementById("session-result"),
  sessionConfidence: document.getElementById("session-confidence"),
  topicList: document.getElementById("topic-list"),
  authForm: document.getElementById("auth-form"),
  authEmail: document.getElementById("auth-email"),
  authSubmit: document.getElementById("auth-submit"),
  authStatus: document.getElementById("auth-status"),
  refreshCloud: document.getElementById("refresh-cloud"),
  migrateLocal: document.getElementById("migrate-local"),
  signOut: document.getElementById("sign-out"),
  syncMode: document.getElementById("sync-mode"),
  syncConfigWarning: document.getElementById("sync-config-warning")
};

void init();

async function init() {
  elements.sessionDate.value = todayInputValue();
  bindEvents();
  ensureSelectedExam();
  render();

  await initializeSupabase();
  updateSyncUi();
  render();
}

function bindEvents() {
  elements.examForm.addEventListener("submit", onExamSubmit);
  elements.topicForm.addEventListener("submit", onTopicSubmit);
  elements.sessionForm.addEventListener("submit", onSessionSubmit);
  elements.examList.addEventListener("click", onExamListClick);
  elements.topicList.addEventListener("click", onTopicListClick);

  elements.authForm.addEventListener("submit", onAuthSubmit);
  elements.signOut.addEventListener("click", onSignOutClick);
  elements.refreshCloud.addEventListener("click", onRefreshCloudClick);
  elements.migrateLocal.addEventListener("click", onMigrateLocalClick);
}

async function initializeSupabase() {
  const config = getSupabaseConfig();
  const sdk = window.supabase;

  if (!config || !sdk || typeof sdk.createClient !== "function") {
    state.supabaseConfigured = false;
    setSyncStatus("Cloud sync unavailable. App is running in local mode.", "warn");
    return;
  }

  state.ownerUserId = config.ownerUserId;
  state.supabaseConfigured = true;
  state.supabaseClient = sdk.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  state.supabaseClient.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      void handleAuthStateChange(event, session);
    }, 0);
  });

  const { data, error } = await state.supabaseClient.auth.getSession();
  if (error) {
    console.error("Failed to read Supabase session", error);
    setSyncStatus("Could not read Supabase auth session. Running local mode.", "warn");
    return;
  }

  await applySession(data.session || null, "initial");
}

async function handleAuthStateChange(event, session) {
  if (event === "TOKEN_REFRESHED") {
    return;
  }

  await applySession(session || null, event);
}

async function applySession(session, source) {
  state.currentUser = session && session.user ? session.user : null;

  if (!state.currentUser) {
    setSyncStatus("Signed out. Using local cache.", "warn");
    restoreLocalCacheState();
    updateSyncUi();
    render();
    return;
  }

  if (state.ownerUserId && state.currentUser.id !== state.ownerUserId) {
    const disallowedEmail = state.currentUser.email || "unknown user";
    state.currentUser = null;
    restoreLocalCacheState();
    updateSyncUi();
    render();

    setSyncStatus(
      `Access denied for ${disallowedEmail}. This app is locked to a single owner account.`,
      "danger"
    );

    if (state.supabaseClient) {
      const { error } = await state.supabaseClient.auth.signOut();
      if (error) {
        console.error("Failed to sign out unauthorized user", error);
      }
    }
    return;
  }

  setSyncStatus(`Signed in as ${state.currentUser.email}. Loading cloud data...`, "ok");
  updateSyncUi();

  try {
    const remoteExams = await fetchCloudState();
    state.exams = remoteExams;
    ensureSelectedExam();
    saveState();

    if ((source === "SIGNED_IN" || source === "initial") && shouldPromptMigration(remoteExams)) {
      const shouldUpload = window.confirm(
        "Cloud account has no study data yet. Upload your existing local data to Supabase now?"
      );
      markMigrationPrompted();
      if (shouldUpload) {
        await uploadExamGraph(startupLocalExams);
        state.exams = await fetchCloudState();
        ensureSelectedExam();
        saveState();
      }
    }

    setSyncStatus(`Cloud sync active (${state.currentUser.email}).`, "ok");
  } catch (error) {
    console.error("Failed to load cloud data", error);
    setSyncStatus(`Cloud sync error: ${humanizeError(error)}`, "danger");
  }

  updateSyncUi();
  render();
}

async function onAuthSubmit(event) {
  event.preventDefault();

  if (!state.supabaseConfigured || !state.supabaseClient) {
    setSyncStatus("Supabase is not configured. Update config.js first.", "warn");
    return;
  }

  const email = elements.authEmail.value.trim();
  if (!email) {
    setSyncStatus("Enter an email address first.", "warn");
    return;
  }

  await withBusy(async () => {
    const { error } = await state.supabaseClient.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: window.location.origin,
        shouldCreateUser: false
      }
    });

    if (error) {
      throw error;
    }

    setSyncStatus("Magic link sent. Open it on this device to sign in.", "ok");
  });
}

async function onSignOutClick() {
  if (!state.supabaseClient) {
    return;
  }

  await withBusy(async () => {
    const { error } = await state.supabaseClient.auth.signOut();
    if (error) {
      throw error;
    }
    setSyncStatus("Signed out. Using local cache.", "warn");
  });
}

async function onRefreshCloudClick() {
  if (!isCloudMode()) {
    setSyncStatus("Sign in first to refresh cloud data.", "warn");
    return;
  }

  await withBusy(async () => {
    state.exams = await fetchCloudState();
    ensureSelectedExam();
    saveState();
    render();
    setSyncStatus("Cloud data refreshed.", "ok");
  });
}

async function onMigrateLocalClick() {
  if (!isCloudMode()) {
    setSyncStatus("Sign in first to upload local data.", "warn");
    return;
  }

  if (!startupLocalExams.length) {
    setSyncStatus("No startup local data found to upload.", "warn");
    return;
  }

  const confirmed = window.confirm(
    "Upload startup local data to cloud? This appends exams/topics/sessions and may create duplicates."
  );
  if (!confirmed) {
    return;
  }

  await withBusy(async () => {
    await uploadExamGraph(startupLocalExams);
    state.exams = await fetchCloudState();
    ensureSelectedExam();
    saveState();
    markMigrationPrompted();
    render();
    setSyncStatus("Local data uploaded to cloud.", "ok");
  });
}

async function onExamSubmit(event) {
  event.preventDefault();

  const name = elements.examName.value.trim();
  const examDate = elements.examDate.value;
  if (!name || !parseDateInput(examDate)) {
    return;
  }

  if (isCloudMode()) {
    await withBusy(async () => {
      const examId = await createExamRemote(name, examDate);
      state.selectedExamId = examId;
      state.exams = await fetchCloudState();
      ensureSelectedExam();
      saveState();
      elements.examForm.reset();
      render();
    });
    return;
  }

  const exam = {
    id: uid(),
    name,
    date: examDate,
    topics: [],
    createdAt: new Date().toISOString()
  };

  state.exams.push(exam);
  state.selectedExamId = exam.id;
  saveState();

  elements.examForm.reset();
  render();
}

async function onTopicSubmit(event) {
  event.preventDefault();

  const selectedExam = getSelectedExam();
  if (!selectedExam) {
    return;
  }

  const topicName = elements.topicName.value.trim();
  if (!topicName) {
    return;
  }

  if (isCloudMode()) {
    await withBusy(async () => {
      await createTopicRemote(selectedExam.id, topicName);
      state.exams = await fetchCloudState();
      ensureSelectedExam();
      saveState();
      elements.topicForm.reset();
      render();
    });
    return;
  }

  selectedExam.topics.push({
    id: uid(),
    name: topicName,
    sessions: [],
    createdAt: new Date().toISOString()
  });

  saveState();
  elements.topicForm.reset();
  render();
}

async function onSessionSubmit(event) {
  event.preventDefault();

  const selectedExam = getSelectedExam();
  if (!selectedExam) {
    return;
  }

  const topicId = elements.sessionTopic.value;
  const topic = selectedExam.topics.find((entry) => entry.id === topicId);
  if (!topic) {
    return;
  }

  const sessionDate = elements.sessionDate.value;
  const result = Number(elements.sessionResult.value);
  const confidence = Number(elements.sessionConfidence.value);

  if (!parseDateInput(sessionDate)) {
    return;
  }

  if (!Number.isFinite(result) || result < 0 || result > 100) {
    return;
  }

  if (!Number.isInteger(confidence) || confidence < 1 || confidence > 5) {
    return;
  }

  if (isCloudMode()) {
    await withBusy(async () => {
      await createSessionRemote(topicId, sessionDate, Math.round(result), confidence);
      state.exams = await fetchCloudState();
      ensureSelectedExam();
      saveState();

      const keepTopicId = topicId;
      elements.sessionResult.value = "";
      elements.sessionConfidence.value = "3";
      elements.sessionDate.value = todayInputValue();
      render();

      if (Array.from(elements.sessionTopic.options).some((option) => option.value === keepTopicId)) {
        elements.sessionTopic.value = keepTopicId;
      }
    });
    return;
  }

  topic.sessions.push({
    id: uid(),
    date: sessionDate,
    result: Math.round(result),
    confidence,
    createdAt: new Date().toISOString()
  });

  saveState();
  const keepTopicId = topicId;
  elements.sessionResult.value = "";
  elements.sessionConfidence.value = "3";
  elements.sessionDate.value = todayInputValue();

  render();

  if (Array.from(elements.sessionTopic.options).some((option) => option.value === keepTopicId)) {
    elements.sessionTopic.value = keepTopicId;
  }
}

async function onExamListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const action = button.dataset.action;
  const examId = button.dataset.examId;
  if (!examId) {
    return;
  }

  if (action === "select-exam") {
    state.selectedExamId = examId;
    saveState();
    render();
    return;
  }

  if (action === "delete-exam") {
    const exam = state.exams.find((entry) => entry.id === examId);
    if (!exam) {
      return;
    }

    const confirmed = window.confirm(`Delete exam "${exam.name}" and all its topic data?`);
    if (!confirmed) {
      return;
    }

    if (isCloudMode()) {
      await withBusy(async () => {
        await deleteExamRemote(examId);
        state.exams = await fetchCloudState();
        if (state.selectedExamId === examId) {
          state.selectedExamId = null;
        }
        ensureSelectedExam();
        saveState();
        render();
      });
      return;
    }

    state.exams = state.exams.filter((entry) => entry.id !== examId);
    if (state.selectedExamId === examId) {
      state.selectedExamId = state.exams[0] ? state.exams[0].id : null;
    }
    saveState();
    render();
  }
}

async function onTopicListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const action = button.dataset.action;
  const topicId = button.dataset.topicId;
  if (!topicId) {
    return;
  }

  const selectedExam = getSelectedExam();
  if (!selectedExam) {
    return;
  }

  if (action === "log-topic") {
    if (Array.from(elements.sessionTopic.options).some((option) => option.value === topicId)) {
      elements.sessionTopic.value = topicId;
      elements.sessionResult.focus();
    }
    return;
  }

  if (action === "delete-topic") {
    const topic = selectedExam.topics.find((entry) => entry.id === topicId);
    if (!topic) {
      return;
    }

    const confirmed = window.confirm(`Delete topic "${topic.name}" and all its sessions?`);
    if (!confirmed) {
      return;
    }

    if (isCloudMode()) {
      await withBusy(async () => {
        await deleteTopicRemote(topicId);
        state.exams = await fetchCloudState();
        ensureSelectedExam();
        saveState();
        render();
      });
      return;
    }

    selectedExam.topics = selectedExam.topics.filter((entry) => entry.id !== topicId);
    saveState();
    render();
  }
}

function render() {
  renderExamList();
  renderExamDetail();
  updateSyncUi();
}

function renderExamList() {
  if (state.exams.length === 0) {
    elements.examList.innerHTML = '<div class="soft-empty">No exams yet.</div>';
    return;
  }

  const examsByDate = [...state.exams].sort((left, right) => {
    const leftDate = parseDateInput(left.date);
    const rightDate = parseDateInput(right.date);
    return leftDate - rightDate;
  });

  elements.examList.innerHTML = examsByDate.map((exam) => {
    const readiness = computeExamReadiness(exam);
    const days = formatCountdown(exam.date);
    const selected = exam.id === state.selectedExamId;
    return `
      <article class="exam-card ${selected ? "selected" : ""}">
        <div class="exam-card-top">
          <div>
            <h4>${escapeHtml(exam.name)}</h4>
            <small>${formatDate(exam.date)} • ${exam.topics.length} topic${exam.topics.length === 1 ? "" : "s"}</small>
          </div>
          <span class="pill">${days}</span>
        </div>
        <div style="margin-top: 0.65rem; display: flex; align-items: center; gap: 0.55rem;">
          <div class="mini-progress">
            <div class="mini-progress-fill" style="width:${readiness}%"></div>
          </div>
          <small>${readiness}%</small>
        </div>
        <div class="exam-card-actions">
          <button
            class="${selected ? "ghost-button" : ""}"
            data-action="select-exam"
            data-exam-id="${exam.id}"
            ${selected ? "disabled" : ""}
          >
            ${selected ? "Viewing" : "Open"}
          </button>
          <button class="ghost-button danger-button" data-action="delete-exam" data-exam-id="${exam.id}">
            Delete
          </button>
        </div>
      </article>
    `;
  }).join("");
}

function renderExamDetail() {
  let selectedExam = getSelectedExam();

  if (!selectedExam && state.exams.length > 0) {
    state.selectedExamId = state.exams[0].id;
    selectedExam = state.exams[0];
    saveState();
  }

  if (!selectedExam) {
    elements.examDetail.classList.add("hidden");
    elements.examDetailEmpty.classList.remove("hidden");
    return;
  }

  elements.examDetail.classList.remove("hidden");
  elements.examDetailEmpty.classList.add("hidden");

  const readiness = computeExamReadiness(selectedExam);
  const countdown = formatCountdown(selectedExam.date);
  elements.selectedExamTitle.textContent = selectedExam.name;
  elements.selectedExamDate.textContent = `Exam date: ${formatDate(selectedExam.date)}`;
  elements.selectedExamCountdown.textContent = countdown;
  elements.selectedExamProgressText.textContent = `${readiness}%`;
  elements.selectedExamProgressFill.style.width = `${readiness}%`;

  renderSessionTopicOptions(selectedExam);
  renderTopicList(selectedExam);
}

function renderSessionTopicOptions(exam) {
  if (exam.topics.length === 0) {
    elements.sessionTopic.innerHTML = '<option value="">Add a topic first</option>';
    setSessionFormDisabled(true);
    return;
  }

  const previousTopicId = elements.sessionTopic.value;
  const rankedTopics = rankTopics(exam.topics);
  elements.sessionTopic.innerHTML = rankedTopics.map(({ topic }) => (
    `<option value="${topic.id}">${escapeHtml(topic.name)}</option>`
  )).join("");

  setSessionFormDisabled(false);
  elements.sessionDate.value = elements.sessionDate.value || todayInputValue();

  if (Array.from(elements.sessionTopic.options).some((option) => option.value === previousTopicId)) {
    elements.sessionTopic.value = previousTopicId;
  }
}

function setSessionFormDisabled(disabled) {
  elements.sessionTopic.disabled = disabled;
  elements.sessionDate.disabled = disabled;
  elements.sessionResult.disabled = disabled;
  elements.sessionConfidence.disabled = disabled;
  elements.sessionForm.querySelector('button[type="submit"]').disabled = disabled;
}

function renderTopicList(exam) {
  if (exam.topics.length === 0) {
    elements.topicList.innerHTML = '<div class="soft-empty">No topics yet. Add your first topic to start tracking sessions.</div>';
    return;
  }

  const rankedTopics = rankTopics(exam.topics);
  elements.topicList.innerHTML = rankedTopics.map(({ topic, metrics }) => {
    const priority = priorityClass(metrics.priority);
    return `
      <article class="topic-card">
        <div class="topic-heading">
          <h4 class="topic-name">${escapeHtml(topic.name)}</h4>
          <span class="chip ${priority.className}">${priority.label} ${metrics.priority}</span>
        </div>
        <p class="topic-subline">Last session: ${metrics.lastSessionLabel}</p>
        <div class="badge-row">
          <span class="chip">Confidence ${metrics.latestConfidenceLabel}</span>
          <span class="chip">Avg confidence ${metrics.avgConfidence}/5</span>
          <span class="chip">Avg result ${metrics.avgResult}%</span>
          <span class="chip">Readiness ${metrics.readiness}%</span>
        </div>
        <p class="topic-facts">
          Sessions ${metrics.sessionCount} • Suggested interval ${metrics.targetIntervalDays} day${metrics.targetIntervalDays === 1 ? "" : "s"} • ${metrics.daysSinceLastLabel}
        </p>
        <div class="topic-actions">
          <button class="ghost-button" data-action="log-topic" data-topic-id="${topic.id}">Log session</button>
          <button class="ghost-button danger-button" data-action="delete-topic" data-topic-id="${topic.id}">Delete</button>
        </div>
      </article>
    `;
  }).join("");
}

function rankTopics(topics) {
  return topics.map((topic) => ({
    topic,
    metrics: computeTopicMetrics(topic)
  })).sort((left, right) => {
    if (right.metrics.priority !== left.metrics.priority) {
      return right.metrics.priority - left.metrics.priority;
    }
    return left.topic.name.localeCompare(right.topic.name);
  });
}

function computeExamReadiness(exam) {
  if (!exam.topics.length) {
    return 0;
  }

  const total = exam.topics.reduce((sum, topic) => sum + computeTopicMetrics(topic).readiness, 0);
  return Math.round(total / exam.topics.length);
}

function computeTopicMetrics(topic) {
  const sessions = [...topic.sessions]
    .filter((session) => parseDateInput(session.date))
    .sort((left, right) => parseDateInput(left.date) - parseDateInput(right.date));

  if (sessions.length === 0) {
    return {
      priority: 100,
      readiness: 0,
      avgResult: 0,
      avgConfidence: 0,
      latestConfidenceLabel: "-",
      lastSessionLabel: "Not studied yet",
      sessionCount: 0,
      targetIntervalDays: 1,
      daysSinceLastLabel: "No sessions logged"
    };
  }

  const latestSession = sessions[sessions.length - 1];
  const latestDate = parseDateInput(latestSession.date);
  const today = startOfDay(new Date());

  const averageResult = sessions.reduce((sum, session) => sum + session.result, 0) / sessions.length;
  const averageConfidence = sessions.reduce((sum, session) => sum + session.confidence, 0) / sessions.length;

  const daysSinceLast = Math.max(0, dayDifference(latestDate, today));
  const targetIntervalDays = Math.max(1, Math.pow(2, latestSession.confidence - 1));

  const confidencePressure = clamp((5 - latestSession.confidence) / 4, 0, 1);
  const recencyPressure = clamp(daysSinceLast / targetIntervalDays, 0, 2) / 2;
  const resultPressure = clamp((100 - latestSession.result) / 100, 0, 1);

  const priorityScore = Math.round(
    (confidencePressure * 0.5 + recencyPressure * 0.3 + resultPressure * 0.2) * 100
  );

  const readinessFromConfidence = ((latestSession.confidence - 1) / 4) * 100;
  const practiceVolume = Math.min(sessions.length / 6, 1) * 100;
  const readiness = Math.round(
    readinessFromConfidence * 0.45 + averageResult * 0.45 + practiceVolume * 0.1
  );

  return {
    priority: clamp(Math.round(priorityScore), 0, 100),
    readiness: clamp(Math.round(readiness), 0, 100),
    avgResult: Math.round(averageResult),
    avgConfidence: Number(averageConfidence.toFixed(1)),
    latestConfidenceLabel: `${latestSession.confidence}/5`,
    lastSessionLabel: formatDate(latestSession.date),
    sessionCount: sessions.length,
    targetIntervalDays,
    daysSinceLastLabel: daysSinceLast === 0 ? "Studied today" : `${daysSinceLast} day${daysSinceLast === 1 ? "" : "s"} since last session`
  };
}

function priorityClass(priorityScore) {
  if (priorityScore >= 80) {
    return { label: "Critical", className: "priority-critical" };
  }
  if (priorityScore >= 60) {
    return { label: "High", className: "priority-high" };
  }
  if (priorityScore >= 40) {
    return { label: "Medium", className: "priority-medium" };
  }
  return { label: "Low", className: "priority-low" };
}

function getSelectedExam() {
  return state.exams.find((exam) => exam.id === state.selectedExamId) || null;
}

function ensureSelectedExam() {
  if (!state.selectedExamId && state.exams.length > 0) {
    state.selectedExamId = state.exams[0].id;
    return;
  }

  if (!state.exams.some((exam) => exam.id === state.selectedExamId)) {
    state.selectedExamId = state.exams.length > 0 ? state.exams[0].id : null;
  }
}

function formatCountdown(dateInput) {
  const examDate = parseDateInput(dateInput);
  if (!examDate) {
    return "Invalid date";
  }

  const today = startOfDay(new Date());
  const daysLeft = dayDifference(today, examDate);
  if (daysLeft > 1) {
    return `${daysLeft} days left`;
  }
  if (daysLeft === 1) {
    return "1 day left";
  }
  if (daysLeft === 0) {
    return "Exam day";
  }
  if (daysLeft === -1) {
    return "1 day ago";
  }
  return `${Math.abs(daysLeft)} days ago`;
}

function formatDate(dateInput) {
  const date = parseDateInput(dateInput);
  if (!date) {
    return "Invalid date";
  }
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
}

function loadState() {
  const defaultState = { exams: [], selectedExamId: null };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return defaultState;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.exams)) {
      return defaultState;
    }

    const exams = parsed.exams.map(normalizeExam).filter(Boolean);
    const selectedExamId = exams.some((exam) => exam.id === parsed.selectedExamId) ? parsed.selectedExamId : null;
    return { exams, selectedExamId };
  } catch (error) {
    return defaultState;
  }
}

function normalizeExam(exam) {
  if (!exam || typeof exam !== "object") {
    return null;
  }

  const name = typeof exam.name === "string" ? exam.name.trim() : "";
  const date = typeof exam.date === "string" && parseDateInput(exam.date) ? exam.date : null;
  if (!name || !date) {
    return null;
  }

  const topics = Array.isArray(exam.topics) ? exam.topics.map(normalizeTopic).filter(Boolean) : [];

  return {
    id: typeof exam.id === "string" ? exam.id : uid(),
    name,
    date,
    topics,
    createdAt: typeof exam.createdAt === "string" ? exam.createdAt : new Date().toISOString()
  };
}

function normalizeTopic(topic) {
  if (!topic || typeof topic !== "object") {
    return null;
  }

  const name = typeof topic.name === "string" ? topic.name.trim() : "";
  if (!name) {
    return null;
  }

  const sessions = Array.isArray(topic.sessions) ? topic.sessions.map(normalizeSession).filter(Boolean) : [];

  return {
    id: typeof topic.id === "string" ? topic.id : uid(),
    name,
    sessions,
    createdAt: typeof topic.createdAt === "string" ? topic.createdAt : new Date().toISOString()
  };
}

function normalizeSession(session) {
  if (!session || typeof session !== "object") {
    return null;
  }

  const date = typeof session.date === "string" && parseDateInput(session.date) ? session.date : null;
  const result = Number(session.result);
  const confidence = Number(session.confidence);

  if (!date) {
    return null;
  }

  if (!Number.isFinite(result) || result < 0 || result > 100) {
    return null;
  }

  if (!Number.isInteger(confidence) || confidence < 1 || confidence > 5) {
    return null;
  }

  return {
    id: typeof session.id === "string" ? session.id : uid(),
    date,
    result: Math.round(result),
    confidence,
    createdAt: typeof session.createdAt === "string" ? session.createdAt : new Date().toISOString()
  };
}

function saveState() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    exams: state.exams,
    selectedExamId: state.selectedExamId
  }));
}

function todayInputValue() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateInput(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayDifference(fromDate, toDate) {
  const from = startOfDay(fromDate);
  const to = startOfDay(toDate);
  return Math.round((to - from) / DAY_MS);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getSupabaseConfig() {
  const config = window.APP_CONFIG;
  if (!config || typeof config !== "object") {
    return null;
  }

  const supabaseUrl = typeof config.supabaseUrl === "string" ? config.supabaseUrl.trim() : "";
  const supabaseAnonKey = typeof config.supabaseAnonKey === "string" ? config.supabaseAnonKey.trim() : "";
  const ownerUserIdRaw = typeof config.ownerUserId === "string" ? config.ownerUserId.trim() : "";
  const ownerUserId = ownerUserIdRaw ? ownerUserIdRaw.toLowerCase() : null;

  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  if (ownerUserId && !isUuid(ownerUserId)) {
    setSyncStatus("Cloud sync disabled: APP_CONFIG.ownerUserId is not a valid UUID.", "danger");
    return null;
  }

  return { supabaseUrl, supabaseAnonKey, ownerUserId };
}

function isCloudMode() {
  return Boolean(state.supabaseConfigured && state.supabaseClient && state.currentUser);
}

async function fetchCloudState() {
  if (!isCloudMode()) {
    return [];
  }

  const userId = state.currentUser.id;
  const client = state.supabaseClient;

  const [examsResult, topicsResult, sessionsResult] = await Promise.all([
    client
      .from(SUPABASE_TABLES.exams)
      .select("id, name, exam_date, created_at")
      .eq("user_id", userId)
      .order("exam_date", { ascending: true })
      .order("created_at", { ascending: true }),
    client
      .from(SUPABASE_TABLES.topics)
      .select("id, exam_id, name, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
    client
      .from(SUPABASE_TABLES.sessions)
      .select("id, topic_id, session_date, result, confidence, created_at")
      .eq("user_id", userId)
      .order("session_date", { ascending: true })
      .order("created_at", { ascending: true })
  ]);

  if (examsResult.error) {
    throw examsResult.error;
  }
  if (topicsResult.error) {
    throw topicsResult.error;
  }
  if (sessionsResult.error) {
    throw sessionsResult.error;
  }

  const topicsByExamId = new Map();
  for (const topicRow of topicsResult.data || []) {
    const topic = {
      id: topicRow.id,
      name: topicRow.name,
      sessions: [],
      createdAt: topicRow.created_at || new Date().toISOString()
    };

    if (!topicsByExamId.has(topicRow.exam_id)) {
      topicsByExamId.set(topicRow.exam_id, []);
    }
    topicsByExamId.get(topicRow.exam_id).push(topic);
  }

  const topicIndex = new Map();
  for (const topicEntries of topicsByExamId.values()) {
    for (const topic of topicEntries) {
      topicIndex.set(topic.id, topic);
    }
  }

  for (const sessionRow of sessionsResult.data || []) {
    const topic = topicIndex.get(sessionRow.topic_id);
    if (!topic) {
      continue;
    }

    topic.sessions.push({
      id: sessionRow.id,
      date: sessionRow.session_date,
      result: sessionRow.result,
      confidence: sessionRow.confidence,
      createdAt: sessionRow.created_at || new Date().toISOString()
    });
  }

  const assembled = (examsResult.data || []).map((examRow) => {
    const exam = {
      id: examRow.id,
      name: examRow.name,
      date: examRow.exam_date,
      topics: topicsByExamId.get(examRow.id) || [],
      createdAt: examRow.created_at || new Date().toISOString()
    };
    return normalizeExam(exam);
  }).filter(Boolean);

  return assembled;
}

async function createExamRemote(name, examDate) {
  const userId = state.currentUser.id;
  const { data, error } = await state.supabaseClient
    .from(SUPABASE_TABLES.exams)
    .insert({
      user_id: userId,
      name,
      exam_date: examDate
    })
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  return data.id;
}

async function createTopicRemote(examId, topicName) {
  const userId = state.currentUser.id;
  const { error } = await state.supabaseClient
    .from(SUPABASE_TABLES.topics)
    .insert({
      user_id: userId,
      exam_id: examId,
      name: topicName
    });

  if (error) {
    throw error;
  }
}

async function createSessionRemote(topicId, sessionDate, result, confidence) {
  const userId = state.currentUser.id;
  const { error } = await state.supabaseClient
    .from(SUPABASE_TABLES.sessions)
    .insert({
      user_id: userId,
      topic_id: topicId,
      session_date: sessionDate,
      result,
      confidence
    });

  if (error) {
    throw error;
  }
}

async function deleteExamRemote(examId) {
  const userId = state.currentUser.id;
  const { error } = await state.supabaseClient
    .from(SUPABASE_TABLES.exams)
    .delete()
    .eq("id", examId)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}

async function deleteTopicRemote(topicId) {
  const userId = state.currentUser.id;
  const { error } = await state.supabaseClient
    .from(SUPABASE_TABLES.topics)
    .delete()
    .eq("id", topicId)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}

async function uploadExamGraph(localExams) {
  if (!isCloudMode()) {
    return;
  }

  const userId = state.currentUser.id;
  const validExams = localExams.map(normalizeExam).filter(Boolean);

  for (const exam of validExams) {
    const { data: examData, error: examError } = await state.supabaseClient
      .from(SUPABASE_TABLES.exams)
      .insert({
        user_id: userId,
        name: exam.name,
        exam_date: exam.date,
        created_at: exam.createdAt
      })
      .select("id")
      .single();

    if (examError) {
      throw examError;
    }

    for (const topic of exam.topics) {
      const { data: topicData, error: topicError } = await state.supabaseClient
        .from(SUPABASE_TABLES.topics)
        .insert({
          user_id: userId,
          exam_id: examData.id,
          name: topic.name,
          created_at: topic.createdAt
        })
        .select("id")
        .single();

      if (topicError) {
        throw topicError;
      }

      const sessions = topic.sessions.map(normalizeSession).filter(Boolean).map((session) => ({
        user_id: userId,
        topic_id: topicData.id,
        session_date: session.date,
        result: session.result,
        confidence: session.confidence,
        created_at: session.createdAt
      }));

      if (!sessions.length) {
        continue;
      }

      const { error: sessionsError } = await state.supabaseClient
        .from(SUPABASE_TABLES.sessions)
        .insert(sessions);

      if (sessionsError) {
        throw sessionsError;
      }
    }
  }
}

function shouldPromptMigration(remoteExams) {
  if (!state.currentUser) {
    return false;
  }

  if (!startupLocalExams.length) {
    return false;
  }

  if (remoteExams.length > 0) {
    return false;
  }

  const markerKey = `${MIGRATION_MARKER_PREFIX}.${state.currentUser.id}`;
  return window.localStorage.getItem(markerKey) !== "1";
}

function markMigrationPrompted() {
  if (!state.currentUser) {
    return;
  }

  const markerKey = `${MIGRATION_MARKER_PREFIX}.${state.currentUser.id}`;
  window.localStorage.setItem(markerKey, "1");
}

async function withBusy(task) {
  if (state.isBusy) {
    return;
  }

  state.isBusy = true;
  updateSyncUi();
  try {
    await task();
  } catch (error) {
    console.error(error);
    setSyncStatus(humanizeError(error), "danger");
  } finally {
    state.isBusy = false;
    updateSyncUi();
  }
}

function updateSyncUi() {
  const cloudMode = isCloudMode();

  if (!state.supabaseConfigured) {
    elements.syncConfigWarning.classList.remove("hidden");
    elements.authSubmit.disabled = true;
    elements.authEmail.disabled = true;
    elements.signOut.disabled = true;
    elements.refreshCloud.disabled = true;
    elements.migrateLocal.disabled = true;
    elements.syncMode.textContent = "Mode: local only";
    return;
  }

  elements.syncConfigWarning.classList.add("hidden");

  const signedIn = Boolean(state.currentUser);
  elements.authEmail.disabled = state.isBusy || signedIn;
  elements.authSubmit.disabled = state.isBusy || signedIn;
  elements.signOut.disabled = state.isBusy || !signedIn;
  elements.refreshCloud.disabled = state.isBusy || !signedIn;
  elements.migrateLocal.disabled = state.isBusy || !signedIn;
  elements.syncMode.textContent = cloudMode
    ? `Mode: cloud sync (${state.currentUser.email})`
    : state.ownerUserId
      ? "Mode: local cache (owner lock enabled, sign in to sync)"
      : "Mode: local cache (sign in to sync)";
}

function setSyncStatus(message, tone) {
  elements.authStatus.textContent = message;
  elements.authStatus.classList.remove("status-ok", "status-warn", "status-danger");

  if (tone === "ok") {
    elements.authStatus.classList.add("status-ok");
  } else if (tone === "danger") {
    elements.authStatus.classList.add("status-danger");
  } else {
    elements.authStatus.classList.add("status-warn");
  }
}

function humanizeError(error) {
  if (!error) {
    return "Unknown error";
  }

  if (typeof error === "string") {
    return error;
  }

  if (typeof error.message === "string" && error.message.trim()) {
    return error.message;
  }

  return "Request failed";
}

function deepCloneExams(exams) {
  try {
    return JSON.parse(JSON.stringify(exams));
  } catch (error) {
    return [];
  }
}

function restoreLocalCacheState() {
  const cached = loadState();
  state.exams = cached.exams;
  state.selectedExamId = cached.selectedExamId;
  ensureSelectedExam();
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

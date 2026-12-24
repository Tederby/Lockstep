import './styles/theme.css';
import { MockSessionAdapter } from './adapters/mockSessionAdapter';
import type { ClientSessionAdapter, ConnectionStatus } from './adapters/sessionAdapter';
import { WebSocketSessionAdapter } from './adapters/wsSessionAdapter';
import { boardSfx } from './audio/sfx';
import { MapStageGestures } from './board/gestures';
import { buildClientMapIndex, findClientShortestPath, type ClientMapIndex } from './board/graph';
import { InteractiveMapRenderer } from './board/mapRenderer';
import type {
  FloorId,
  RoomGimmickDef,
  ServerToClientMessage,
  WebChatMessage,
  WebClueLogEntry,
  WebLastSeenTrail,
  WebPlaybackTimeline,
  WebSessionSnapshot,
  WebStepFinalizedPayload
} from './types/protocol';

const SUSPECT_MARKS: ReadonlyArray<[string, string]> = [
  ['', 'Belum tahu'],
  ['sus', 'Curiga'],
  ['safe', 'Aman']
];

type LogCategory = 'all' | 'clue' | 'action' | 'danger' | 'route';

const LOG_CATEGORY_META: ReadonlyArray<{ id: LogCategory; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'clue', label: 'Clue' },
  { id: 'action', label: 'Aksi' },
  { id: 'danger', label: 'Bahaya' },
  { id: 'route', label: 'Rute' }
];

function classifyLogCategory(log: WebClueLogEntry): Exclude<LogCategory, 'all'> {
  const id = log.id;
  const tag = log.tag.toUpperCase();
  if (
    id.startsWith('witness_') ||
    id.startsWith('scream_') ||
    id.startsWith('kill_') ||
    id.startsWith('spec_kill_') ||
    tag.includes('SAKSI') ||
    tag.includes('TERIAKAN') ||
    tag.includes('ELIMINASI')
  ) {
    return 'danger';
  }
  if (
    id.startsWith('gimmick_') ||
    id.startsWith('task_') ||
    id.startsWith('tkp_') ||
    tag.includes('GIMMICK') ||
    tag.includes('TUGAS') ||
    tag.includes('TASK') ||
    tag.includes('FORENSIK')
  ) {
    return 'action';
  }
  if (
    id.startsWith('route_') ||
    id.startsWith('init_') ||
    id.startsWith('spec_step_') ||
    tag.includes('RUTE') ||
    tag.includes('KEMBALI') ||
    tag.includes('PREVIEW') ||
    tag.includes('LOCKSTEP')
  ) {
    return 'route';
  }
  return 'clue';
}

interface AppUiState {
  snapshot: WebSessionSnapshot | null;
  activeFloor: FloorId;
  selectedRoomId: string | null;
  hoveredRoomId: string | null;
  previewPath: string[];
  lastPlayerPath: string[];
  lastSeenTrails: WebLastSeenTrail[];
  lastTrailStep: number;
  selectedReviewStep: number | 'all';
  showTrails: boolean;
  isPlayingBack: boolean;
  pendingFinalized: WebStepFinalizedPayload | null;
  logs: WebClueLogEntry[];
  logFilter: LogCategory;
  unreadLogs: boolean;
  chatMessages: WebChatMessage[];
  unreadChat: boolean;
  explicitSeenByActor: Record<string, { nodeId: string; cycle: number; step: number }>;
  suspectMarks: Record<string, number>;
  draftKillTargetId?: string;
  draftStalkTargetId?: string;
  draftIgnoreCorpse: boolean;
  draftBlackoutRoomId?: string;
  draftGimmickPlayerId?: string;
  lastCycleObserved: number;
  lastModalKey: string;
}

function createSessionAdapter(): ClientSessionAdapter {
  const params = new URLSearchParams(window.location.search);
  const forceMock = params.get('mock') === '1';
  const token = params.get('t')?.trim() ?? '';
  const apiUrl = params.get('api')?.trim() || undefined;
  if (forceMock || !token) {
    return new MockSessionAdapter();
  }
  return new WebSocketSessionAdapter(token, apiUrl);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function isMeetingPhase(phase: WebSessionSnapshot['phase']): boolean {
  return phase === 'DAY_REPORT' || phase === 'DISCUSSION_VOTE' || phase === 'VOTE_RESULT';
}

async function bootstrap(): Promise<void> {
  const adapter = createSessionAdapter();

  const connPillEl = byId<HTMLElement>('connPill');
  const phaseLabelEl = byId<HTMLElement>('phaseLabel');
  const feedbackToastEl = byId<HTMLElement>('feedbackToast');
  let toastTimer: number | null = null;

  function showToast(message: string, durationMs = 2300): void {
    feedbackToastEl.textContent = message;
    feedbackToastEl.classList.add('show');
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      feedbackToastEl.classList.remove('show');
      toastTimer = null;
    }, durationMs);
  }

  let catalog;
  try {
    catalog = await adapter.loadMapCatalog();
  } catch (err) {
    const apiHint = adapter.getApiBaseUrl?.() ?? window.location.origin;
    const reason = err instanceof Error ? err.message : 'Gagal terhubung ke server.';
    connPillEl.className = 'conn-pill error';
    connPillEl.textContent = 'Gagal';
    phaseLabelEl.textContent = 'GAGAL TERHUBUNG';
    showToast(`Tidak bisa menghubungi ${apiHint} — ${reason}`, 6000);
    throw err;
  }

  const mapIndex: ClientMapIndex = buildClientMapIndex(catalog.map);
  const gimmickByRoom = new Map<string, RoomGimmickDef>(
    catalog.gimmicks.map((g) => [g.roomId, g])
  );

  // DOM refs
  const phaseDotEl = byId<HTMLElement>('phaseDot');
  const timerLabelEl = byId<HTMLElement>('timerLabel');
  const timerFillEl = byId<HTMLElement>('timerFill');
  const objectiveStripTextEl = byId<HTMLElement>('objectiveStripText');
  const objectiveStripCountEl = byId<HTMLElement>('objectiveStripCount');
  const meetingStepBarEl = byId<HTMLElement>('meetingStepBar');
  const roleBadgeBtn = byId<HTMLButtonElement>('roleBadgeBtn');
  const roleIconEl = byId<HTMLElement>('roleIcon');
  const roleTextEl = byId<HTMLElement>('roleText');
  const sfxToggleBtn = byId<HTMLButtonElement>('sfxToggleBtn');
  const sfxIconEl = byId<HTMLElement>('sfxIcon');
  const resetBtn = byId<HTMLButtonElement>('resetBtn');
  const resetLabelEl = byId<HTMLElement>('resetLabel');
  const trailToggleBtn = byId<HTMLButtonElement>('trailToggleBtn');
  const zoomInBtn = byId<HTMLButtonElement>('zoomInBtn');
  const zoomOutBtn = byId<HTMLButtonElement>('zoomOutBtn');
  const zoomResetBtn = byId<HTMLButtonElement>('zoomResetBtn');
  const mapStageEl = byId<HTMLElement>('mapStage');
  const mapTransformEl = byId<HTMLElement>('mapTransform');
  const floorImgEl = byId<HTMLImageElement>('floorImg');
  const mapSvgEl = document.getElementById('mapSvg') as unknown as SVGSVGElement;
  const playbackBannerEl = byId<HTMLElement>('playbackBanner');
  const playbackTextEl = byId<HTMLElement>('playbackText');
  const dramaOverlayEl = byId<HTMLElement>('dramaOverlay');
  const roomInfoPopupEl = byId<HTMLElement>('roomInfoPopup');
  const roomPopupTitleEl = byId<HTMLElement>('roomPopupTitle');
  const roomPopupFloorEl = byId<HTMLElement>('roomPopupFloor');
  const roomPopupBadgesEl = byId<HTMLElement>('roomPopupBadges');
  const roomPopupBodyEl = byId<HTMLElement>('roomPopupBody');
  const roomPopupCloseBtn = byId<HTMLButtonElement>('roomPopupClose');
  const selRoomNameEl = byId<HTMLElement>('selRoomName');
  const selRoomHintEl = byId<HTMLElement>('selRoomHint');
  const selMetaEl = byId<HTMLElement>('selMeta');
  const roomInfoBtn = byId<HTMLButtonElement>('roomInfoBtn');
  const gimmickTargetBarEl = byId<HTMLElement>('gimmickTargetBar');
  const devilQuickBarEl = byId<HTMLElement>('devilQuickBar');
  const quickVoteBarEl = byId<HTMLElement>('quickVoteBar');
  const stayBtn = byId<HTMLButtonElement>('stayBtn');
  const confirmBtn = byId<HTMLButtonElement>('confirmBtn');
  const openDossierBtn = byId<HTMLButtonElement>('openDossierBtn');
  const closeDossierBtn = byId<HTMLButtonElement>('closeDossierBtn');
  const unreadDotEl = byId<HTMLElement>('unreadDot');
  const dossierPanelEl = byId<HTMLElement>('dossierPanel');
  const dossierBodyEl = byId<HTMLElement>('dossierBody');
  const logFilterBarEl = byId<HTMLElement>('logFilterBar');
  const clueFeedEl = byId<HTMLElement>('clueFeed');
  const suspectListEl = byId<HTMLElement>('suspectList');
  const chatTabBtn = byId<HTMLButtonElement>('chatTabBtn');
  const chatUnreadDotEl = byId<HTMLElement>('chatUnreadDot');
  const chatFeedEl = byId<HTMLElement>('chatFeed');
  const chatFormEl = byId<HTMLFormElement>('chatForm');
  const chatInputEl = byId<HTMLInputElement>('chatInput');
  const voteCardEl = byId<HTMLElement>('voteCard');
  const voteOptionsEl = byId<HTMLElement>('voteOptions');
  const objectiveHeadingEl = byId<HTMLElement>('objectiveHeading');
  const objectiveTextEl = byId<HTMLElement>('objectiveText');
  const devilInfoCardEl = byId<HTMLElement>('devilInfoCard');
  const devilInfoContentEl = byId<HTMLElement>('devilInfoContent');
  const phaseSummaryCardEl = byId<HTMLElement>('phaseSummaryCard');
  const phaseSummaryHeadingEl = byId<HTMLElement>('phaseSummaryHeading');
  const phaseSummaryBodyEl = byId<HTMLElement>('phaseSummaryBody');
  const advisorCardEl = byId<HTMLElement>('advisorCard');
  const advisorListEl = byId<HTMLElement>('advisorList');
  const phaseModalEl = byId<HTMLElement>('phaseModal');
  const phaseModalTitleEl = byId<HTMLElement>('phaseModalTitle');
  const phaseModalBodyEl = byId<HTMLElement>('phaseModalBody');
  const phaseModalCloseBtn = byId<HTMLButtonElement>('phaseModalClose');
  const stoppedModalEl = byId<HTMLElement>('stoppedModal');
  const stoppedModalTitleEl = byId<HTMLElement>('stoppedModalTitle');
  const stoppedModalTextEl = byId<HTMLElement>('stoppedModalText');
  const stoppedPreviewBtn = byId<HTMLButtonElement>('stoppedPreviewBtn');
  const stoppedCloseBtn = byId<HTMLButtonElement>('stoppedCloseBtn');

  if (adapter.mode === 'mock') {
    resetBtn.style.display = 'inline-flex';
  }

  const state: AppUiState = {
    snapshot: null,
    activeFloor: '1F',
    selectedRoomId: null,
    hoveredRoomId: null,
    previewPath: [],
    lastPlayerPath: [],
    lastSeenTrails: [],
    lastTrailStep: 0,
    selectedReviewStep: 'all',
    showTrails: true,
    isPlayingBack: false,
    pendingFinalized: null,
    logs: [
      {
        id: 'init_welcome',
        kind: 'implicit-door',
        tag: adapter.mode === 'mock' ? 'PREVIEW LOKAL • ?mock=1' : 'LOCKSTEP WEB COMPANION',
        text:
          adapter.mode === 'mock'
            ? 'Mode preview offline aktif. Tap ruangan tujuan di denah lalu tekan Konfirmasi Langkah untuk mencoba animasi 60fps, jejak langkah, dan review Sidang.'
            : 'Terhubung ke sesi Lockstep Discord. Pilih langkah dari denah atau Discord #papan-kontrol secara bersamaan.',
        cycle: 1,
        step: 1
      }
    ],
    logFilter: 'all',
    unreadLogs: false,
    chatMessages: [],
    unreadChat: false,
    explicitSeenByActor: {},
    suspectMarks: {},
    draftIgnoreCorpse: false,
    lastCycleObserved: 1,
    lastModalKey: ''
  };

  let bannerHideTimer: number | null = null;
  let resetConfirmTimer: number | null = null;

  const gestures = new MapStageGestures(mapStageEl, mapTransformEl);

  const renderer = new InteractiveMapRenderer(
    mapIndex,
    catalog.gimmicks,
    floorImgEl,
    mapSvgEl,
    (roomId) => selectRoom(roomId),
    adapter.assetBaseUrl,
    (roomId) => {
      if (state.hoveredRoomId === roomId) return;
      state.hoveredRoomId = roomId;
      if (!state.isPlayingBack && state.snapshot?.phase === 'ROAMING_STEP' && !state.selectedRoomId) {
        updateSelectionSummaryText();
      }
    }
  );

  function showBanner(msg: string, autoHideMs?: number): void {
    playbackTextEl.textContent = msg;
    playbackBannerEl.classList.add('visible');
    if (bannerHideTimer !== null) {
      window.clearTimeout(bannerHideTimer);
      bannerHideTimer = null;
    }
    if (autoHideMs) {
      bannerHideTimer = window.setTimeout(() => {
        playbackBannerEl.classList.remove('visible');
      }, autoHideMs);
    }
  }

  function hideBanner(): void {
    playbackBannerEl.classList.remove('visible');
  }

  function setDrama(mode: '' | 'blackout' | 'scream'): void {
    dramaOverlayEl.className = mode ? `drama-overlay ${mode}` : 'drama-overlay';
  }

  function focusPlayer(): void {
    if (!state.snapshot) return;
    const node = mapIndex.nodeMap.get(state.snapshot.self.currentRoomId);
    if (node) gestures.focusOnX(node.x);
  }

  function hideRoomInfoPopup(): void {
    roomInfoPopupEl.style.display = 'none';
  }

  function hasSpecialRoomInfo(snap: WebSessionSnapshot, roomId: string): boolean {
    if (gimmickByRoom.has(roomId)) return true;
    if (snap.self.currentTask && snap.self.currentTask.roomId === roomId) return true;
    if (snap.activeBlackoutNodeIds.includes(roomId)) return true;
    if (snap.discoveredCorpses.some((c) => c.roomId === roomId)) return true;
    if (snap.self.devilIntel?.highRiskTaskRoomIds.includes(roomId)) return true;
    if (snap.self.devilIntel?.previousStepSoloRooms.includes(roomId)) return true;
    if (snap.spectatorIntel?.highRiskTaskRoomIds.includes(roomId)) return true;
    if (snap.spectatorIntel?.allCorpses.some((c) => c.roomId === roomId)) return true;
    return false;
  }

  function showRoomInfoPopup(roomId: string): void {
    const snap = state.snapshot;
    if (!snap) return;
    const node = mapIndex.nodeMap.get(roomId);
    if (!node) return;

    const gimmick = gimmickByRoom.get(roomId);
    const ownTask = snap.self.currentTask?.roomId === roomId ? snap.self.currentTask : null;
    const isBlackout = snap.activeBlackoutNodeIds.includes(roomId);
    const corpse = snap.discoveredCorpses.find((c) => c.roomId === roomId);
    const specCorpse = snap.spectatorIntel?.allCorpses.find((c) => c.roomId === roomId);
    const isHighRiskRadar =
      snap.self.devilIntel?.highRiskTaskRoomIds.includes(roomId) ||
      snap.spectatorIntel?.highRiskTaskRoomIds.includes(roomId);
    const isSoloScent = snap.self.devilIntel?.previousStepSoloRooms.includes(roomId);

    roomPopupTitleEl.textContent = node.name || node.shortLabel;
    roomPopupFloorEl.textContent = node.isOutdoor ? `${node.floor} • Luar` : node.floor;
    roomPopupBadgesEl.innerHTML = '';
    roomPopupBodyEl.innerHTML = '';

    const addBadge = (text: string, variant = '') => {
      const b = document.createElement('span');
      b.className = `room-popup-badge${variant ? ` ${variant}` : ''}`;
      b.textContent = text;
      roomPopupBadgesEl.appendChild(b);
    };

    const addSection = (title: string, text: string, variant = '') => {
      const sec = document.createElement('div');
      sec.className = `room-popup-section${variant ? ` ${variant}` : ''}`;
      const strong = document.createElement('strong');
      strong.textContent = title;
      const body = document.createElement('div');
      body.textContent = text;
      sec.append(strong, body);
      roomPopupBodyEl.appendChild(sec);
    };

    if (roomId === snap.self.currentRoomId && !snap.canViewOmniscient) {
      addBadge('Posisimu', 'task');
    }
    if (gimmick) addBadge(`Gimmick: ${gimmick.name}`);
    if (ownTask) {
      addBadge(
        ownTask.completed
          ? 'Tugas Selesai'
          : ownTask.risk === 'high'
            ? 'Tugas Risiko Tinggi'
            : 'Tugas Aktif',
        ownTask.risk === 'high' ? 'danger' : 'task'
      );
    } else if (isHighRiskRadar) {
      addBadge('Radar Tugas Tinggi', 'danger');
    }
    if (isSoloScent) addBadge('Solo Langkah Lalu', 'danger');
    if (isBlackout) addBadge('Blackout Aktif', 'dark');
    if (corpse || specCorpse) addBadge('TKP', 'danger');

    if (ownTask) {
      const statusText = ownTask.completed
        ? 'Status: Sudah selesai.'
        : 'Akhiri langkah di ruangan ini untuk menyelesaikan tugas dan memperoleh petunjuk.';
      addSection(
        `🔧 ${ownTask.taskTitle}`,
        `${ownTask.taskDescription} ${statusText}`,
        ownTask.risk === 'high' ? 'danger' : 'task'
      );
    }

    if (gimmick) {
      const extraTargetHint = gimmick.needsPlayerTarget
        ? ' Pilih target pemain di dropdown bawah sebelum konfirmasi.'
        : gimmick.needsRoomTarget && snap.self.role === 'devil'
          ? ' Pilih ruangan target Blackout di dropdown bawah sebelum konfirmasi.'
          : '';
      addSection(`✦ ${gimmick.name}`, `${gimmick.shortDesc}${extraTargetHint}`);
    }

    if (corpse) {
      addSection(
        `🩸 TKP — ${corpse.victimName}`,
        corpse.tkpRevisitActive
          ? 'Forensik lanjutan tersedia: akhiri langkah di sini untuk memeriksa jejak tambahan.'
          : 'Korban ditemukan di ruangan ini.'
      , 'danger');
    } else if (specCorpse) {
      addSection(
        `💀 Korban — ${specCorpse.victimName}`,
        specCorpse.discovered ? 'Sudah dilaporkan ke Sidang.' : 'Belum ditemukan pemain lain.',
        'danger'
      );
    }

    if (isBlackout) {
      addSection(
        '⚡ Blackout Aktif',
        'Penglihatan langsung di ruangan ini terputus — pemain hanya menerima sinyal samar/suara.'
      , 'danger');
    }

    if (roomPopupBodyEl.childElementCount === 0) {
      addSection(
        'Ruangan Reguler',
        'Tidak ada gimmick khusus atau tugas aktif di ruangan ini. Gunakan untuk rute taktis atau membangun alibi.'
      );
    }

    roomInfoPopupEl.style.display = 'block';
  }

  function showStepOutcomePopup(payload: WebStepFinalizedPayload): void {
    const urgentLogs = payload.clueLogs.filter((l) => classifyLogCategory(l) === 'danger');
    if (!payload.taskSummary && !payload.gimmickSummary && !payload.tkpSummary && urgentLogs.length === 0) {
      return;
    }

    const endNode = mapIndex.nodeMap.get(payload.viewerEndRoomId);
    roomPopupTitleEl.textContent = `Hasil Langkah ${payload.step}`;
    roomPopupFloorEl.textContent = endNode ? `${endNode.shortLabel} (${endNode.floor})` : payload.viewerEndRoomId;
    roomPopupBadgesEl.innerHTML = '';
    roomPopupBodyEl.innerHTML = '';

    const addSection = (title: string, text: string, variant = '') => {
      const sec = document.createElement('div');
      sec.className = `room-popup-section${variant ? ` ${variant}` : ''}`;
      const strong = document.createElement('strong');
      strong.textContent = title;
      const body = document.createElement('div');
      body.textContent = text;
      sec.append(strong, body);
      roomPopupBodyEl.appendChild(sec);
    };

    if (payload.taskSummary) {
      addSection('🔧 Tugas Selesai', payload.taskSummary, 'task');
    }
    if (payload.gimmickSummary) {
      addSection('✦ Hasil Gimmick Ruangan', payload.gimmickSummary);
    }
    if (payload.tkpSummary) {
      addSection('🔍 Forensik TKP', payload.tkpSummary, 'danger');
    }
    for (const ul of urgentLogs.slice(0, 2)) {
      addSection(`⚠️ ${ul.tag}`, ul.text, 'danger');
    }

    roomInfoPopupEl.style.display = 'block';
  }

  function selectRoom(roomId: string): void {
    const snap = state.snapshot;
    if (!snap || state.isPlayingBack) return;
    const node = mapIndex.nodeMap.get(roomId);
    if (!node || node.selectable === false) return;

    if (snap.phase !== 'ROAMING_STEP' || !snap.self.alive || snap.self.spectator) {
      boardSfx.tap();
      showRoomInfoPopup(roomId);
      return;
    }

    boardSfx.tap();
    try {
      navigator.vibrate?.(12);
    } catch {
      // ignore unsupported vibrate
    }
    state.selectedRoomId = roomId;
    state.draftStalkTargetId = undefined;
    state.previewPath = findClientShortestPath(mapIndex, snap.self.currentRoomId, roomId);
    hideBanner();
    renderAll();

    if (hasSpecialRoomInfo(snap, roomId)) {
      showRoomInfoPopup(roomId);
    } else {
      hideRoomInfoPopup();
    }
  }

  function updateConnectionStatus(status: ConnectionStatus, detail?: string): void {
    connPillEl.className = `conn-pill ${status === 'live' ? 'live' : status === 'mock' ? 'mock' : status === 'error' ? 'error' : ''}`;
    connPillEl.textContent =
      detail ??
      (status === 'live'
        ? 'Live'
        : status === 'mock'
          ? 'Preview'
          : status === 'reconnecting'
            ? 'Reconnect...'
            : status === 'error'
              ? 'Terputus'
              : 'Menghubungkan');
  }

  function updateTimerUI(): void {
    const snap = state.snapshot;
    if (!snap) {
      timerLabelEl.textContent = '';
      timerFillEl.style.width = '100%';
      return;
    }
    roomInfoBtn.style.display =
      state.isPlayingBack || snap.phase === 'LOBBY' ? 'none' : 'inline-grid';

    if (state.isPlayingBack) {
      timerLabelEl.textContent = '• Bergerak...';
      timerLabelEl.classList.remove('urgent');
      return;
    }
    if (snap.isManualDevTest || !snap.phaseEndsAtUnix) {
      timerLabelEl.textContent = snap.isManualDevTest ? '• Manual' : '';
      timerLabelEl.classList.remove('urgent');
      timerFillEl.style.width = '100%';
      timerFillEl.classList.remove('urgent');
      return;
    }
    const remSec = Math.max(0, snap.phaseEndsAtUnix - Math.floor(Date.now() / 1000));
    timerLabelEl.textContent = `• ${remSec}d`;
    const urgent = remSec <= 6 && snap.phase === 'ROAMING_STEP';
    timerLabelEl.classList.toggle('urgent', urgent);
    timerFillEl.classList.toggle('urgent', urgent);
    const maxRef = snap.phase === 'ROAMING_STEP' ? 25 : 180;
    timerFillEl.style.width = `${Math.min(100, (remSec / maxRef) * 100)}%`;
  }

  window.setInterval(updateTimerUI, 500);

  function applySnapshot(snapshot: WebSessionSnapshot, resetSelection = false): void {
    if (snapshot.cycle !== state.lastCycleObserved || snapshot.phase === 'LOBBY') {
      state.lastCycleObserved = snapshot.cycle;
      state.lastSeenTrails = [];
      state.lastTrailStep = 0;
      state.lastPlayerPath = [];
      state.selectedReviewStep = 'all';
      state.draftKillTargetId = undefined;
      state.draftStalkTargetId = undefined;
      state.draftBlackoutRoomId = undefined;
      state.draftGimmickPlayerId = undefined;
    }

    if (snapshot.phase === 'ROAMING_STEP') {
      state.selectedReviewStep = 'all';
    }

    state.snapshot = snapshot;

    for (const mate of snapshot.self.visibleRoommates) {
      state.explicitSeenByActor[mate.id] = {
        nodeId: snapshot.self.currentRoomId,
        cycle: snapshot.cycle,
        step: snapshot.step
      };
    }

    if (resetSelection || snapshot.phase !== 'ROAMING_STEP') {
      state.selectedRoomId = null;
      state.previewPath = [];
    } else if (snapshot.self.submittedDestinationRoomId && !state.selectedRoomId) {
      const dest =
        snapshot.self.submittedDestinationRoomId === 'STAY'
          ? snapshot.self.currentRoomId
          : snapshot.self.submittedDestinationRoomId;
      state.selectedRoomId = dest;
      state.previewPath = findClientShortestPath(mapIndex, snapshot.self.currentRoomId, dest);
    }

    const curNode = mapIndex.nodeMap.get(snapshot.self.currentRoomId);
    if (curNode && !state.isPlayingBack && resetSelection && !snapshot.canViewOmniscient) {
      state.activeFloor = curNode.floor;
    }

    renderAll();
    if (resetSelection && !snapshot.canViewOmniscient) focusPlayer();
  }

  function applyFinalizedStep(payload: WebStepFinalizedPayload): void {
    state.isPlayingBack = false;
    state.pendingFinalized = null;
    state.lastPlayerPath = [...payload.viewerPath];
    state.lastSeenTrails = [...payload.lastSeenTrails];
    state.lastTrailStep = payload.step;
    state.logs = [...payload.clueLogs.slice().reverse(), ...state.logs].slice(0, 60);
    state.unreadLogs = true;

    for (const t of payload.lastSeenTrails) {
      if (t.type === 'explicit' && t.actorId) {
        state.explicitSeenByActor[t.actorId] = {
          nodeId: t.nodeId,
          cycle: payload.cycle,
          step: payload.step
        };
      }
    }

    setDrama('');
    applySnapshot(payload.snapshot, true);

    const expCount = payload.lastSeenTrails.filter((t) => t.type === 'explicit').length;
    const impCount = payload.lastSeenTrails.filter((t) => t.type !== 'explicit').length;
    const msg =
      payload.lastSeenTrails.length > 0
        ? `Jejak Langkah ${payload.step}: ${expCount} papasan, ${impCount} implisit.`
        : `Langkah ${payload.step} selesai.`;
    showBanner(msg, 3200);
    showStepOutcomePopup(payload);
  }

  function startPlayback(timeline: WebPlaybackTimeline): void {
    if (!state.snapshot) return;
    hideRoomInfoPopup();
    state.isPlayingBack = true;
    if (!state.snapshot.canViewOmniscient) {
      state.activeFloor = timeline.viewerInitialFloor;
    }
    showBanner(`Langkah ${timeline.step} — Semua bidak bergerak serentak...`);
    renderHUD();

    renderer.runPlayback(
      timeline,
      {
        snapshot: state.snapshot,
        activeFloor: state.activeFloor,
        selectedRoomId: state.selectedRoomId,
        previewPath: timeline.viewerPath,
        lastPlayerPath: state.lastPlayerPath,
        lastSeenTrails: state.lastSeenTrails,
        showTrails: state.showTrails,
        isPlayingBack: true
      },
      {
        onFloorAutoSwitch: (floor) => {
          state.activeFloor = floor;
          renderFloorTabs();
        },
        onPlayerMoved: (x, inBlackout) => {
          if (!gestures.isDragging()) gestures.focusOnX(x);
          setDrama(inBlackout ? 'blackout' : '');
        },
        onComplete: () => {
          if (state.pendingFinalized) {
            applyFinalizedStep(state.pendingFinalized);
          } else {
            state.isPlayingBack = false;
            setDrama('');
            hideBanner();
            renderAll();
          }
        }
      }
    );
  }

  function handleSessionStopped(
    reason: 'reset' | 'stopped' | 'web_disabled',
    message: string
  ): void {
    renderer.stopPlayback();
    state.isPlayingBack = false;
    state.pendingFinalized = null;
    setDrama('');
    hideBanner();
    phaseModalEl.style.display = 'none';
    stoppedModalTitleEl.textContent =
      reason === 'web_disabled'
        ? 'Mode PWA Dinonaktifkan'
        : reason === 'stopped'
          ? 'Permainan Dihentikan'
          : 'Lobby Di-reset';
    stoppedModalTextEl.textContent = message;
    stoppedModalEl.style.display = 'grid';
    boardSfx.alert();
  }

  function handleServerMessage(msg: ServerToClientMessage): void {
    if (msg.type === 'SESSION_SNAPSHOT') {
      applySnapshot(msg.payload, state.snapshot === null);
      return;
    }

    if (msg.type === 'PHASE_CHANGED') {
      if (state.isPlayingBack) {
        if (state.pendingFinalized) {
          state.pendingFinalized = { ...state.pendingFinalized, snapshot: msg.payload.snapshot };
        } else {
          renderer.stopPlayback();
          state.isPlayingBack = false;
          applySnapshot(msg.payload.snapshot, true);
        }
      } else {
        applySnapshot(msg.payload.snapshot, true);
      }

      if (msg.payload.phase === 'DAY_REPORT' || msg.payload.phase === 'DISCUSSION_VOTE') {
        boardSfx.alert();
        setDrama('scream');
        window.setTimeout(() => setDrama(''), 650);
        showBanner('Kembali ke Ruang Sidang — Snapshot langkah siap ditinjau', 4000);
      }
      return;
    }

    if (msg.type === 'STEP_PLAYBACK_TIMELINE') {
      startPlayback(msg.payload);
      return;
    }

    if (msg.type === 'STEP_FINALIZED') {
      if (state.isPlayingBack) {
        state.pendingFinalized = msg.payload;
      } else {
        applyFinalizedStep(msg.payload);
      }
      return;
    }

    if (msg.type === 'CHAT_HISTORY') {
      state.chatMessages = [...msg.payload];
      renderChat();
      return;
    }

    if (msg.type === 'CHAT_MESSAGE') {
      state.chatMessages.push(msg.payload);
      if (state.chatMessages.length > 80) {
        state.chatMessages.splice(0, state.chatMessages.length - 80);
      }
      if (dossierBodyEl.dataset['show'] !== 'chat') {
        state.unreadChat = true;
      }
      renderChat();
      return;
    }

    if (msg.type === 'SESSION_STOPPED') {
      handleSessionStopped(msg.reason, msg.message);
      return;
    }

    if (msg.type === 'ERROR') {
      boardSfx.alert();
      showToast(`⚠️ ${msg.message}`, 4000);
      showBanner(`⚠️ ${msg.message}`, 4500);
    }
  }

  function renderObjectiveStrip(snap: WebSessionSnapshot): void {
    const alivePlayers = snap.players.filter((p) => p.alive && !p.spectator);
    let countText = '';
    if (snap.phase === 'BRIEFING_MEETING') {
      const ready = alivePlayers.filter((p) => p.readyToRoam).length;
      countText = `${ready}/${alivePlayers.length} siap`;
    } else if (snap.phase === 'ROAMING_STEP') {
      const submitted = alivePlayers.filter((p) => p.hasSubmittedStep).length;
      countText = `${submitted}/${alivePlayers.length} pilih`;
    } else if (snap.phase === 'DISCUSSION_VOTE') {
      const voted = alivePlayers.filter((p) => p.hasVoted).length;
      countText = `${voted}/${alivePlayers.length} vote`;
    }
    objectiveStripCountEl.textContent = countText;
    objectiveStripCountEl.style.display = countText ? 'inline-block' : 'none';

    if (snap.canViewOmniscient && snap.spectatorIntel) {
      objectiveStripTextEl.textContent = '👁️ Mode Pengamat (Omniscient) — Semua posisi & rute Devil terlihat';
      return;
    }
    if (snap.self.role === 'devil' && snap.self.devilIntel) {
      const radar = snap.self.devilIntel.highRiskTaskRoomIds
        .map((rid) => mapIndex.nodeMap.get(rid)?.shortLabel ?? rid)
        .join(', ');
      const killBadge = snap.self.devilIntel.cycleKillUsed ? 'Kill habis' : 'Kill siap';
      objectiveStripTextEl.textContent = radar
        ? `🩸 Devil (${killBadge}) • Radar Tugas Tinggi: ${radar}`
        : `🩸 Devil (${killBadge}) • Tidak ada tugas tinggi tersisa`;
      return;
    }
    if (snap.self.currentTask && !snap.self.currentTask.completed) {
      const tNode = mapIndex.nodeMap.get(snap.self.currentTask.roomId);
      const tLabel = tNode ? `${tNode.shortLabel} (${tNode.floor})` : snap.self.currentTask.roomId;
      const risk = snap.self.currentTask.risk === 'high' ? ' • RISIKO TINGGI' : '';
      objectiveStripTextEl.textContent = `🔧 Tugas: ${snap.self.currentTask.taskTitle} → ${tLabel}${risk}`;
      return;
    }
    objectiveStripTextEl.textContent = snap.self.alive
      ? '🛡️ Amati pergerakan, gunakan gimmick ruangan & catat jejak untuk Sidang.'
      : '👻 Gugur — pantau jalannya permainan & ngobrol di tab Arwah.';
  }

  function renderMeetingStepBar(snap: WebSessionSnapshot): void {
    const steps = snap.cycleStepSnapshots ?? [];
    if (!isMeetingPhase(snap.phase) || steps.length === 0 || state.isPlayingBack) {
      meetingStepBarEl.style.display = 'none';
      meetingStepBarEl.innerHTML = '';
      return;
    }

    meetingStepBarEl.style.display = 'flex';
    meetingStepBarEl.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `step-chip${state.selectedReviewStep === 'all' ? ' active' : ''}`;
    allBtn.textContent = `Semua (${steps.length}L)`;
    allBtn.addEventListener('click', () => {
      boardSfx.tap();
      state.selectedReviewStep = 'all';
      renderAll();
    });
    meetingStepBarEl.appendChild(allBtn);

    for (const s of steps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `step-chip${state.selectedReviewStep === s.step ? ' active' : ''}`;
      btn.textContent = s.isForcedReturn ? `L${s.step} (Kembali)` : `L${s.step}`;
      btn.addEventListener('click', () => {
        boardSfx.tap();
        state.selectedReviewStep = s.step;
        const endNode = mapIndex.nodeMap.get(s.viewerEndRoomId);
        if (endNode && !snap.canViewOmniscient) {
          state.activeFloor = endNode.floor;
        }
        renderAll();
      });
      meetingStepBarEl.appendChild(btn);
    }
  }

  function renderFloorTabs(): void {
    const snap = state.snapshot;
    const currNode = snap ? mapIndex.nodeMap.get(snap.self.currentRoomId) : undefined;
    const selNode = state.selectedRoomId ? mapIndex.nodeMap.get(state.selectedRoomId) : undefined;

    for (const f of ['1F', '2F', 'B1F'] as const) {
      const tab = byId<HTMLButtonElement>(`tab-${f}`);
      const isActive = state.activeFloor === f;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', String(isActive));

      const badge = byId<HTMLElement>(`badge-${f}`);
      const trailCount = state.lastSeenTrails.filter((t) => t.floor === f).length;
      if (selNode && selNode.floor === f && selNode.id !== snap?.self.currentRoomId) {
        badge.style.display = 'inline-block';
        badge.className = 'tab-badge target';
        badge.textContent = 'Tujuan';
      } else if (currNode && currNode.floor === f && !snap?.canViewOmniscient) {
        badge.style.display = 'inline-block';
        badge.className = 'tab-badge';
        badge.textContent = trailCount > 0 ? `${trailCount}↗` : 'Posisi';
      } else if (trailCount > 0) {
        badge.style.display = 'inline-block';
        badge.className = 'tab-badge target';
        badge.textContent = `${trailCount}↗`;
      } else {
        badge.style.display = 'none';
      }
    }
  }

  function renderGimmickTargetBar(snap: WebSessionSnapshot): void {
    if (
      state.isPlayingBack ||
      snap.phase !== 'ROAMING_STEP' ||
      !snap.self.alive ||
      snap.self.spectator
    ) {
      gimmickTargetBarEl.style.display = 'none';
      gimmickTargetBarEl.innerHTML = '';
      return;
    }

    const effectiveRoomId = state.selectedRoomId ?? snap.self.currentRoomId;
    gimmickTargetBarEl.innerHTML = '';

    if (snap.self.faction === 'GOOD' && effectiveRoomId === 'f1_courtroom') {
      const others = snap.players.filter((p) => p.alive && !p.spectator && p.id !== snap.self.id);
      if (others.length > 0) {
        const select = document.createElement('select');
        select.className = 'parchment-select';
        select.setAttribute('aria-label', 'Target Kotak Suara');
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '⚖ Kotak Suara: pilih pemain (opsional)';
        select.appendChild(emptyOpt);
        for (const p of others) {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `Cek vote rapat lalu: ${p.displayName}`;
          opt.selected = state.draftGimmickPlayerId === p.id;
          select.appendChild(opt);
        }
        select.addEventListener('change', () => {
          boardSfx.tap();
          state.draftGimmickPlayerId = select.value || undefined;
        });
        gimmickTargetBarEl.appendChild(select);
        gimmickTargetBarEl.style.display = 'flex';
        return;
      }
    }

    if (
      snap.self.role === 'devil' &&
      (effectiveRoomId === 'ext_warehouse' || effectiveRoomId === 'ext_sunroom')
    ) {
      const select = document.createElement('select');
      select.className = 'parchment-select';
      select.setAttribute('aria-label', 'Target Saklar Blackout');
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '⚡ Saklar Blackout: pilih ruangan target';
      select.appendChild(emptyOpt);
      for (const roomId of mapIndex.selectableIds) {
        const node = mapIndex.nodeMap.get(roomId);
        const opt = document.createElement('option');
        opt.value = roomId;
        opt.textContent = `Blackout: ${node ? `${node.shortLabel} (${node.floor})` : roomId}`;
        opt.selected = state.draftBlackoutRoomId === roomId;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        boardSfx.tap();
        state.draftBlackoutRoomId = select.value || undefined;
      });
      gimmickTargetBarEl.appendChild(select);
      gimmickTargetBarEl.style.display = 'flex';
      return;
    }

    gimmickTargetBarEl.style.display = 'none';
  }

  function renderDevilQuickBar(snap: WebSessionSnapshot): void {
    const devil = snap.self.devilIntel;
    const isPreReturnWindow =
      snap.phase === 'ROAMING_PAUSE' && Boolean(devil && devil.killableTargets.length > 0);
    if (
      snap.self.role !== 'devil' ||
      !devil ||
      !snap.self.alive ||
      (snap.phase !== 'ROAMING_STEP' && !isPreReturnWindow)
    ) {
      devilQuickBarEl.style.display = 'none';
      devilQuickBarEl.innerHTML = '';
      return;
    }

    devilQuickBarEl.style.display = 'flex';
    devilQuickBarEl.innerHTML = '';

    for (const target of devil.killableTargets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const activeKillId = isPreReturnWindow
        ? snap.self.armedKillTargetId
        : state.draftKillTargetId;
      const selected = activeKillId === target.id;
      btn.className = `mini-action${selected ? ' selected' : ''}`;
      btn.textContent = selected
        ? `🗡️ Batal Kill ${target.displayName}`
        : `🗡️ Kill ${target.displayName}`;
      btn.addEventListener('click', () => {
        boardSfx.tap();
        if (isPreReturnWindow) {
          const nextTarget = selected ? '' : target.id;
          adapter.submitStepIntent({ destinationRoomId: 'STAY', killTargetId: nextTarget });
          showToast(
            nextTarget
              ? `🗡️ Kill Pra-Kembali dikunci: ${target.displayName}`
              : '↩️ Kill Pra-Kembali dibatalkan.'
          );
        } else {
          state.draftKillTargetId = selected ? undefined : target.id;
          showToast(
            state.draftKillTargetId
              ? `🗡️ Target kill dipilih: ${target.displayName}`
              : '↩️ Target kill dibatalkan.'
          );
          renderHUD();
        }
      });
      devilQuickBarEl.appendChild(btn);
    }

    if (snap.phase === 'ROAMING_STEP') {
      const ignoreBtn = document.createElement('button');
      ignoreBtn.type = 'button';
      ignoreBtn.className = `mini-action${state.draftIgnoreCorpse ? ' selected' : ''}`;
      ignoreBtn.textContent = state.draftIgnoreCorpse ? '✅ Abaikan Mayat' : '🙈 Abaikan Mayat';
      ignoreBtn.addEventListener('click', () => {
        boardSfx.tap();
        state.draftIgnoreCorpse = !state.draftIgnoreCorpse;
        renderHUD();
      });
      devilQuickBarEl.appendChild(ignoreBtn);

      if (!devil.stalkBlockedNextStep) {
        const stalkTargets = snap.players.filter(
          (p) => p.alive && !p.spectator && p.id !== snap.self.id
        );
        if (stalkTargets.length > 0) {
          const stalkSelect = document.createElement('select');
          stalkSelect.className = 'parchment-select';
          stalkSelect.setAttribute('aria-label', 'Buntuti Target 1 Langkah');
          const emptyOpt = document.createElement('option');
          emptyOpt.value = '';
          emptyOpt.textContent = '👣 Buntuti 1 langkah';
          stalkSelect.appendChild(emptyOpt);
          for (const target of stalkTargets) {
            const opt = document.createElement('option');
            opt.value = target.id;
            opt.textContent = `Buntuti: ${target.displayName}`;
            opt.selected = state.draftStalkTargetId === target.id;
            stalkSelect.appendChild(opt);
          }
          stalkSelect.addEventListener('change', () => {
            boardSfx.tap();
            state.draftStalkTargetId = stalkSelect.value || undefined;
            if (state.draftStalkTargetId && !state.selectedRoomId) {
              state.selectedRoomId = snap.self.currentRoomId;
              state.previewPath = [snap.self.currentRoomId];
            }
            renderAll();
          });
          devilQuickBarEl.appendChild(stalkSelect);
        }
      }
    }
  }

  function renderQuickVoteBar(snap: WebSessionSnapshot): void {
    if (snap.phase !== 'DISCUSSION_VOTE' || !snap.self.alive || snap.self.spectator) {
      quickVoteBarEl.style.display = 'none';
      quickVoteBarEl.innerHTML = '';
      return;
    }

    quickVoteBarEl.style.display = 'flex';
    quickVoteBarEl.innerHTML = '';
    const choices: Array<{ id: string; label: string }> = [
      { id: 'SKIP', label: '⏭️ Skip' },
      ...snap.players
        .filter((p) => p.alive && !p.spectator)
        .map((p) => ({ id: p.id, label: `🗳️ ${p.displayName}` }))
    ];
    for (const c of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-action';
      btn.textContent = c.label;
      btn.addEventListener('click', () => {
        boardSfx.confirm();
        adapter.castVote(c.id);
        showToast(`Suara anonim tercatat (${c.label})`);
      });
      quickVoteBarEl.appendChild(btn);
    }
  }

  function renderAdvisorCard(snap: WebSessionSnapshot): void {
    const recs = snap.self.stepRecommendations ?? [];
    if (recs.length === 0) {
      advisorCardEl.style.display = 'none';
      advisorListEl.innerHTML = '';
      return;
    }
    advisorCardEl.style.display = 'block';
    advisorListEl.innerHTML = '';
    for (const rec of recs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `advisor-item cat-${rec.category}`;
      const badgeEl = document.createElement('span');
      badgeEl.className = 'advisor-badge';
      badgeEl.textContent = rec.badge;
      const hintEl = document.createElement('span');
      hintEl.className = 'advisor-hint';
      hintEl.textContent = rec.actionHint;
      const reasonEl = document.createElement('span');
      reasonEl.className = 'advisor-reason';
      reasonEl.textContent = rec.reason;
      btn.append(badgeEl, hintEl, reasonEl);
      if (rec.roomId) {
        const targetRoomId = rec.roomId;
        btn.addEventListener('click', () => {
          const node = mapIndex.nodeMap.get(targetRoomId);
          if (node) state.activeFloor = node.floor;
          selectRoom(targetRoomId);
          dossierPanelEl.classList.remove('open');
          if (node) gestures.focusOnX(node.x);
        });
      }
      advisorListEl.appendChild(btn);
    }
  }

  function buildPhaseRecapFragment(snap: WebSessionSnapshot): {
    heading: string;
    fragment: DocumentFragment;
  } | null {
    const frag = document.createDocumentFragment();
    const appendLine = (text: string, strong = false) => {
      const p = document.createElement('p');
      p.style.margin = '0';
      if (strong) p.style.fontWeight = '700';
      p.textContent = text;
      frag.appendChild(p);
    };

    if ((snap.phase === 'DAY_REPORT' || snap.phase === 'DISCUSSION_VOTE') && snap.dayReportSummary) {
      const rep = snap.dayReportSummary;
      if (rep.corpseDiscoveries.length === 0 && rep.missingNotices.length === 0) {
        appendLine('Tidak ada korban jiwa yang dilaporkan pada siklus ini.', true);
      }
      for (const d of rep.corpseDiscoveries) {
        const rName = mapIndex.nodeMap.get(d.roomId)?.shortLabel ?? d.roomId;
        const temp = d.temperature === 'warm' ? 'hangat' : 'dingin';
        appendLine(`🩸 ${d.victimName} ditemukan di ${rName} oleh ${d.finderName} (kondisi: ${temp}).`, true);
      }
      for (const m of rep.missingNotices) {
        appendLine(`❓ ${m.victimName} tidak kembali — jejak terakhir terputus di lantai ${m.lastFloor}.`);
      }
      appendLine(`📊 Tugas selesai siklus ini: ${rep.tasksCompletedThisCycle}`);
      return { heading: `Laporan Sidang • Siklus ${snap.cycle}`, fragment: frag };
    }

    if (snap.phase === 'VOTE_RESULT' && snap.lastVoteResolution) {
      const res = snap.lastVoteResolution;
      if (res.executedDisplayName) {
        appendLine(`⚖️ Sidang memutuskan: ${res.executedDisplayName} dieksekusi.`, true);
      } else if (res.reason === 'tie_no_execution') {
        appendLine('⚖️ Hasil suara seri — tidak ada yang dieksekusi.', true);
      } else {
        appendLine('⚖️ Sidang sepakat melewati voting (Skip).', true);
      }
      const entries = Object.entries(res.tally).sort((a, b) => b[1] - a[1]);
      for (const [targetId, count] of entries) {
        const row = document.createElement('div');
        row.className = 'verdict-tally-row';
        const nameSpan = document.createElement('span');
        nameSpan.textContent =
          targetId === 'SKIP'
            ? 'Lewati (Skip)'
            : (snap.players.find((p) => p.id === targetId)?.displayName ?? targetId);
        const countSpan = document.createElement('strong');
        countSpan.textContent = `${count} suara`;
        row.append(nameSpan, countSpan);
        frag.appendChild(row);
      }
      return { heading: `Putusan Sidang • Siklus ${snap.cycle}`, fragment: frag };
    }

    if (snap.phase === 'GAME_OVER' && snap.gameOver) {
      const go = snap.gameOver;
      appendLine(
        go.winnerFaction === 'GOOD'
          ? `🏁 Kubu Tahanan Menang! (${go.cyclesPlayed} siklus)`
          : `🏁 Kubu Devil Menang! (${go.cyclesPlayed} siklus)`,
        true
      );
      for (const p of go.players) {
        const row = document.createElement('div');
        row.className = `gameover-roster-row ${p.faction === 'EVIL' ? 'evil' : 'good'}`;
        const left = document.createElement('span');
        left.textContent = `${p.alive ? '🟢' : '💀'} ${p.displayName}`;
        const right = document.createElement('strong');
        const roleLabel = p.role === 'devil' ? 'Devil' : 'Tahanan';
        right.textContent = p.alive ? roleLabel : `${roleLabel} (S${p.deathCycle ?? '?'})`;
        row.append(left, right);
        frag.appendChild(row);
      }
      return { heading: 'Permainan Selesai — Rekap Peran', fragment: frag };
    }

    return null;
  }

  function renderPhaseRecap(snap: WebSessionSnapshot): void {
    const recap = buildPhaseRecapFragment(snap);
    if (!recap) {
      phaseSummaryCardEl.style.display = 'none';
      phaseSummaryBodyEl.innerHTML = '';
      if (snap.phase === 'LOBBY' || snap.phase === 'ROAMING_STEP') {
        phaseModalEl.style.display = 'none';
      }
      return;
    }

    phaseSummaryCardEl.style.display = 'block';
    phaseSummaryHeadingEl.textContent = recap.heading;
    phaseSummaryBodyEl.innerHTML = '';
    phaseSummaryBodyEl.appendChild(recap.fragment.cloneNode(true));

    const shouldAutoModal =
      snap.phase === 'DAY_REPORT' || snap.phase === 'VOTE_RESULT' || snap.phase === 'GAME_OVER';
    const modalKey = `${snap.phase}:${snap.cycle}`;
    if (shouldAutoModal && state.lastModalKey !== modalKey) {
      state.lastModalKey = modalKey;
      phaseModalTitleEl.textContent = recap.heading;
      phaseModalBodyEl.innerHTML = '';
      phaseModalBodyEl.appendChild(recap.fragment);
      phaseModalEl.style.display = 'grid';
    }
  }

  function renderChat(): void {
    const snap = state.snapshot;
    const canUseChat = Boolean(snap && (!snap.self.alive || snap.self.spectator) && snap.phase !== 'LOBBY');
    chatTabBtn.style.display = canUseChat ? 'inline-block' : 'none';
    chatUnreadDotEl.style.display = canUseChat && state.unreadChat ? 'inline-block' : 'none';

    if (!canUseChat) {
      if (dossierBodyEl.dataset['show'] === 'chat') {
        dossierBodyEl.dataset['show'] = 'log';
        document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((t) => {
          t.classList.toggle('on', t.dataset['go'] === 'log');
        });
      }
      return;
    }

    chatFeedEl.innerHTML = '';
    for (const msg of state.chatMessages) {
      const bubble = document.createElement('div');
      bubble.className = `chat-bubble${msg.source === 'discord' ? ' from-discord' : ''}`;
      const meta = document.createElement('div');
      meta.className = 'chat-bubble-meta';
      const sender = document.createElement('span');
      sender.textContent = `${msg.source === 'discord' ? 'Discord' : 'PWA'} • ${msg.senderName}`;
      const time = document.createElement('span');
      const d = new Date(msg.timestampMs);
      time.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      meta.append(sender, time);

      const body = document.createElement('div');
      body.textContent = msg.text;
      bubble.append(meta, body);
      chatFeedEl.appendChild(bubble);
    }
    chatFeedEl.scrollTop = chatFeedEl.scrollHeight;
  }

  function renderSuspects(snap: WebSessionSnapshot): void {
    suspectListEl.innerHTML = '';
    const others = snap.players.filter((p) => p.id !== snap.self.id && !p.spectator);
    for (const p of others) {
      const seen = state.explicitSeenByActor[p.id];
      const markIdx = state.suspectMarks[p.id] ?? 0;
      const [cls, label] = SUSPECT_MARKS[markIdx]!;
      const row = document.createElement('div');
      row.className = 'suspect-row';

      const avatarDiv = document.createElement('div');
      avatarDiv.className = 'suspect-avatar';
      avatarDiv.style.background = p.color;
      if (p.avatarUrl) {
        const img = document.createElement('img');
        img.src = p.avatarUrl;
        img.alt = '';
        img.addEventListener('error', () => {
          img.remove();
          avatarDiv.textContent = p.initials;
        });
        avatarDiv.appendChild(img);
      } else {
        avatarDiv.textContent = p.initials;
      }

      const info = document.createElement('span');
      info.className = 'suspect-info';
      const nameB = document.createElement('b');
      const statusIcon = !p.alive
        ? ' 💀'
        : p.hasSubmittedStep
          ? ' ✅'
          : p.hasVoted
            ? ' 🗳️'
            : p.readyToRoam
              ? ' ✅'
              : '';
      nameB.textContent = `${p.displayName}${statusIcon}`;
      const small = document.createElement('small');
      const seenNode = seen ? mapIndex.nodeMap.get(seen.nodeId) : undefined;
      const statusSuffix = p.alive ? '' : ` · Gugur S${p.deathCycle ?? '?'}`;
      small.textContent =
        seen && seenNode
          ? `${seenNode.shortLabel} · S${seen.cycle} L${seen.step}${statusSuffix}`
          : `Belum terlihat jelas${statusSuffix}`;
      info.append(nameB, small);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mark-btn ${cls}`;
      btn.setAttribute('aria-label', `Tandai ${p.displayName}`);
      btn.textContent = label;
      btn.addEventListener('click', () => {
        boardSfx.tap();
        state.suspectMarks[p.id] = (markIdx + 1) % SUSPECT_MARKS.length;
        renderSuspects(snap);
      });

      row.append(avatarDiv, info, btn);
      suspectListEl.appendChild(row);
    }
  }

  function renderVoteCard(snap: WebSessionSnapshot): void {
    if (snap.phase !== 'DISCUSSION_VOTE' || !snap.self.alive || snap.self.spectator) {
      voteCardEl.style.display = 'none';
      return;
    }
    voteCardEl.style.display = 'block';
    voteOptionsEl.innerHTML = '';

    const targets: Array<{ id: string; label: string }> = [
      { id: 'SKIP', label: '⏭️ Lewati Voting (Skip)' },
      ...snap.players
        .filter((p) => p.alive && !p.spectator)
        .map((p) => ({ id: p.id, label: `🗳️ Vote ${p.displayName}` }))
    ];

    for (const t of targets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-action';
      btn.textContent = t.label;
      btn.addEventListener('click', () => {
        boardSfx.confirm();
        adapter.castVote(t.id);
        showToast(`Suara anonim tercatat (${t.label})`);
      });
      voteOptionsEl.appendChild(btn);
    }
  }

  function updateSelectionSummaryText(): void {
    const snap = state.snapshot;
    if (!snap) return;
    const currNode = mapIndex.nodeMap.get(snap.self.currentRoomId);
    const previewNodeId = state.selectedRoomId ?? state.hoveredRoomId;
    const selNode = previewNodeId ? mapIndex.nodeMap.get(previewNodeId) : undefined;

    if (selNode) {
      const isStay = selNode.id === snap.self.currentRoomId;
      const gimmick = gimmickByRoom.get(selNode.id);
      selRoomNameEl.textContent = isStay
        ? `Diam di ${selNode.shortLabel}`
        : `→ ${selNode.shortLabel} (${selNode.floor})`;
      selRoomHintEl.textContent = gimmick
        ? `${gimmick.name}: ${gimmick.shortDesc}`
        : `Ruangan reguler • Dari ${currNode?.shortLabel ?? snap.self.currentRoomId}`;
      const ticks = state.selectedRoomId ? Math.max(0, state.previewPath.length - 1) : 0;
      selMetaEl.textContent = state.selectedRoomId
        ? isStay
          ? 'Tidak pindah'
          : `${ticks} ruas`
        : 'Preview';
    } else {
      selRoomNameEl.textContent = 'Tap ruangan tujuan di denah';
      selRoomHintEl.textContent = `Posisimu: ${currNode?.shortLabel ?? snap.self.currentRoomId} (${currNode?.floor ?? '1F'})`;
      selMetaEl.textContent = snap.self.submittedDestinationRoomId ? 'Terkunci' : 'Pilih tujuan';
    }
    const targetInfoId = state.selectedRoomId ?? snap.self.currentRoomId;
    roomInfoBtn.style.display = targetInfoId ? 'inline-grid' : 'none';
  }

  function renderLogs(): void {
    const counts: Record<LogCategory, number> = {
      all: state.logs.length,
      clue: 0,
      action: 0,
      danger: 0,
      route: 0
    };
    for (const log of state.logs) {
      counts[classifyLogCategory(log)] += 1;
    }

    logFilterBarEl.innerHTML = '';
    for (const meta of LOG_CATEGORY_META) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = `log-filter-chip${state.logFilter === meta.id ? ' active' : ''}`;
      btn.setAttribute('aria-selected', String(state.logFilter === meta.id));
      const lbl = document.createElement('span');
      lbl.textContent = meta.label;
      const cnt = document.createElement('span');
      cnt.className = 'log-filter-count';
      cnt.textContent = `(${counts[meta.id]})`;
      btn.append(lbl, cnt);
      btn.addEventListener('click', () => {
        boardSfx.tap();
        state.logFilter = meta.id;
        renderLogs();
      });
      logFilterBarEl.appendChild(btn);
    }

    const filtered =
      state.logFilter === 'all'
        ? state.logs
        : state.logs.filter((l) => classifyLogCategory(l) === state.logFilter);

    clueFeedEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'log-empty-note';
      empty.textContent = 'Belum ada catatan pada kategori ini.';
      clueFeedEl.appendChild(empty);
      return;
    }

    // Group entries by (cycle, step), keeping newest group first
    const groups = new Map<string, { title: string; items: WebClueLogEntry[] }>();
    for (const log of filtered) {
      const isWelcome = log.id === 'init_welcome';
      const key = isWelcome ? 'session_info' : `c${log.cycle}_s${log.step}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          title: isWelcome ? 'INFO SESI' : `SIKLUS ${log.cycle} • LANGKAH ${log.step}`,
          items: []
        };
        groups.set(key, group);
      }
      group.items.push(log);
    }

    const catLabelMap: Record<Exclude<LogCategory, 'all'>, string> = {
      clue: 'Clue',
      action: 'Aksi',
      danger: 'Bahaya',
      route: 'Rute'
    };

    for (const group of groups.values()) {
      const sec = document.createElement('section');
      sec.className = 'log-group';

      const hdr = document.createElement('div');
      hdr.className = 'log-group-header';
      const titleEl = document.createElement('span');
      titleEl.textContent = group.title;
      const countEl = document.createElement('span');
      countEl.className = 'log-group-count';
      countEl.textContent = `${group.items.length} catatan`;
      hdr.append(titleEl, countEl);
      sec.appendChild(hdr);

      for (const log of group.items) {
        const cat = classifyLogCategory(log);
        const div = document.createElement('div');
        div.className = `clue-item ${log.kind} cat-${cat}`;

        const headRow = document.createElement('div');
        headRow.className = 'clue-header-row';
        const tag = document.createElement('div');
        tag.className = 'clue-tag';
        tag.textContent = log.tag;
        const pill = document.createElement('span');
        pill.className = 'clue-cat-pill';
        pill.textContent = catLabelMap[cat];
        headRow.append(tag, pill);

        const body = document.createElement('div');
        body.textContent = log.text;
        div.append(headRow, body);
        sec.appendChild(div);
      }

      clueFeedEl.appendChild(sec);
    }
  }

  function renderHUD(): void {
    const snap = state.snapshot;
    if (!snap) return;

    const currNode = mapIndex.nodeMap.get(snap.self.currentRoomId);
    const isDevil = snap.self.role === 'devil';

    phaseDotEl.className = `phase-dot${state.isPlayingBack ? ' resolving' : ''}`;
    const phaseTextMap: Record<WebSessionSnapshot['phase'], string> = {
      LOBBY: 'LOBBY MENUNGGU',
      BRIEFING_MEETING: `S${snap.cycle} • RAPAT AWAL`,
      ROAMING_STEP: `S${snap.cycle} • LANGKAH ${snap.step}/${snap.maxSteps}`,
      ROAMING_PAUSE: `S${snap.cycle} • JEDA L${snap.step}`,
      DAY_REPORT: `S${snap.cycle} • LAPORAN`,
      DISCUSSION_VOTE: `S${snap.cycle} • VOTING`,
      VOTE_RESULT: `S${snap.cycle} • PUTUSAN`,
      GAME_OVER: 'SELESAI'
    };
    phaseLabelEl.textContent = phaseTextMap[snap.phase];
    updateTimerUI();

    roleBadgeBtn.className = `ink-btn ${isDevil ? 'active-devil' : 'active-good'}`;
    roleIconEl.textContent = snap.canViewOmniscient
      ? '👁️'
      : snap.self.spectator
        ? '👀'
        : isDevil
          ? '🩸'
          : '🛡️';
    roleTextEl.textContent = snap.canViewOmniscient
      ? 'Pengamat'
      : snap.self.spectator
        ? 'Penonton'
        : isDevil
          ? 'Devil'
          : snap.self.role === 'civilian'
            ? 'Tahanan'
            : 'Menunggu';

    renderObjectiveStrip(snap);
    renderMeetingStepBar(snap);
    renderFloorTabs();
    renderGimmickTargetBar(snap);
    renderDevilQuickBar(snap);
    renderQuickVoteBar(snap);

    if (state.isPlayingBack) {
      selRoomNameEl.textContent = 'Semua bidak bergerak serentak...';
      selRoomHintEl.textContent = 'Perhatikan proximity pandang, siluet pintu & riak balik tembok';
      selMetaEl.textContent = 'Live';
      stayBtn.disabled = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'BERGERAK...';
    } else if (snap.phase === 'LOBBY') {
      selRoomNameEl.textContent = `Lobby (${snap.players.filter((p) => !p.spectator).length} pemain)`;
      selRoomHintEl.textContent = 'Menunggu Host memulai permainan di Discord #papan-kontrol';
      selMetaEl.textContent = 'Lobby';
      stayBtn.disabled = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'MENUNGGU MULAI...';
    } else if (snap.phase === 'BRIEFING_MEETING') {
      selRoomNameEl.textContent = 'Rapat Awal di Ruang Sidang';
      selRoomHintEl.textContent = 'Diskusikan rencana awal di Discord VC lalu tekan Siap Roaming';
      selMetaEl.textContent = 'VC Terbuka';
      stayBtn.disabled = true;
      confirmBtn.disabled = !snap.self.alive || snap.self.spectator;
      confirmBtn.textContent = 'SIAP MULAI ROAMING';
    } else if (snap.phase === 'DISCUSSION_VOTE') {
      selRoomNameEl.textContent = 'Rapat & Voting Anonim';
      selRoomHintEl.textContent =
        adapter.mode === 'mock'
          ? 'Tinjau snapshot L1–L3 di atas peta, lalu klik lanjut siklus'
          : 'Tinjau snapshot L1–L3 di atas peta & vote dari baris cepat di bawah';
      selMetaEl.textContent = 'VC Terbuka';
      stayBtn.disabled = true;
      confirmBtn.disabled = false;
      confirmBtn.textContent =
        adapter.mode === 'mock' ? 'LANJUT SIKLUS →' : 'PANEL VOTING';
    } else if (snap.phase === 'ROAMING_STEP' && snap.self.alive && !snap.self.spectator) {
      updateSelectionSummaryText();
      stayBtn.disabled = false;
      if (state.selectedRoomId) {
        const isStay = state.selectedRoomId === snap.self.currentRoomId;
        const selNode = mapIndex.nodeMap.get(state.selectedRoomId);
        confirmBtn.disabled = false;
        confirmBtn.textContent = isStay
          ? 'KONFIRMASI DIAM'
          : `JALAN KE ${(selNode?.shortLabel ?? state.selectedRoomId).toUpperCase()}`;
      } else {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'KONFIRMASI LANGKAH';
      }
    } else {
      selRoomNameEl.textContent = snap.canViewOmniscient
        ? 'Mode Pengamat Aktif'
        : snap.self.alive
          ? 'Menunggu fase berikutnya...'
          : 'Kamu telah gugur';
      selRoomHintEl.textContent = snap.canViewOmniscient
        ? 'Seluruh posisi pemain hidup & rute Devil terlihat di peta'
        : `Posisi terakhir: ${currNode?.shortLabel ?? snap.self.currentRoomId}`;
      selMetaEl.textContent = snap.phase;
      stayBtn.disabled = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'MENUNGGU...';
    }

    if (isDevil && snap.self.devilIntel) {
      objectiveHeadingEl.textContent = 'Objektif Devil';
      const radarNames = snap.self.devilIntel.highRiskTaskRoomIds
        .map((rid) => mapIndex.nodeMap.get(rid)?.shortLabel ?? rid)
        .join(', ');
      const soloNames = snap.self.devilIntel.previousStepSoloRooms
        .map((rid) => mapIndex.nodeMap.get(rid)?.shortLabel ?? rid)
        .join(', ');
      objectiveTextEl.textContent = radarNames
        ? `Pantau Radar Task Berisiko: ${radarNames}. Gunakan Saklar Sektor untuk Blackout atau eksekusi target sendirian.`
        : 'Tidak ada Task Risiko Tinggi tersisa. Ciptakan alibi kuat sebelum Rapat Sidang.';

      devilInfoCardEl.style.display = 'block';
      const mates = snap.self.devilIntel.teammates
        .map((m) => `${m.displayName} (${mapIndex.nodeMap.get(m.currentRoomId)?.shortLabel ?? m.currentRoomId})`)
        .join(', ');
      const witnessTxt =
        snap.self.devilIntel.witnessAlerts.length > 0
          ? snap.self.devilIntel.witnessAlerts
              .map((w) => `${w.witnessDisplayName} (${w.clueTier === 'explicit' ? 'eksplisit' : 'implisit'})`)
              .join(', ')
          : '0 saksi';
      devilInfoContentEl.textContent =
        `Kuota Kill: ${snap.self.devilIntel.cycleKillUsed ? 'Terpakai' : 'Tersedia'} • Saksi: ${witnessTxt}` +
        (soloNames ? ` • Solo Lalu: ${soloNames}` : '') +
        (mates ? ` • Rekan: ${mates}` : '');
    } else {
      devilInfoCardEl.style.display = 'none';
      objectiveHeadingEl.textContent = 'Objektif Tahanan';
      if (snap.self.currentTask) {
        const tRoom =
          mapIndex.nodeMap.get(snap.self.currentTask.roomId)?.shortLabel ?? snap.self.currentTask.roomId;
        objectiveTextEl.textContent = snap.self.currentTask.completed
          ? `Tugas "${snap.self.currentTask.taskTitle}" selesai! Kumpulkan alibi dan amati pergerakan di sekitarmu.`
          : `Selesaikan "${snap.self.currentTask.taskTitle}" di ${tRoom} (${snap.self.currentTask.risk === 'high' ? 'Risiko Tinggi' : 'Normal'}).`;
      } else {
        objectiveTextEl.textContent =
          'Kumpulkan jejak langkah, manfaatkan gimmick ruangan, dan temukan Devil di Rapat Sidang.';
      }
    }

    renderPhaseRecap(snap);
    renderAdvisorCard(snap);
    renderVoteCard(snap);
    renderSuspects(snap);
    renderChat();

    renderLogs();

    unreadDotEl.classList.toggle('show', state.unreadLogs || state.unreadChat);
    trailToggleBtn.classList.toggle('active', state.showTrails);
  }

  function renderAll(): void {
    if (!state.snapshot) return;
    if (!state.isPlayingBack) {
      renderer.renderStatic({
        snapshot: state.snapshot,
        activeFloor: state.activeFloor,
        selectedRoomId: state.selectedRoomId,
        previewPath: state.previewPath,
        lastPlayerPath: state.lastPlayerPath,
        lastSeenTrails: state.lastSeenTrails,
        showTrails: state.showTrails,
        isPlayingBack: false,
        meetingReviewSteps: state.snapshot.cycleStepSnapshots,
        selectedReviewStep: state.selectedReviewStep
      });
    }
    renderHUD();
  }

  // Controls
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.floor-tab')) {
    tab.addEventListener('click', () => {
      if (state.isPlayingBack) return;
      boardSfx.tap();
      const floor = tab.dataset['floor'] as FloorId | undefined;
      if (!floor) return;
      state.activeFloor = floor;
      renderAll();
      if (
        state.snapshot &&
        !state.snapshot.canViewOmniscient &&
        mapIndex.nodeMap.get(state.snapshot.self.currentRoomId)?.floor === floor
      ) {
        focusPlayer();
      }
    });
  }

  roomPopupCloseBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    boardSfx.tap();
    hideRoomInfoPopup();
  });

  roomInfoBtn.addEventListener('click', () => {
    if (!state.snapshot) return;
    boardSfx.tap();
    const targetId = state.selectedRoomId ?? state.snapshot.self.currentRoomId;
    if (targetId) showRoomInfoPopup(targetId);
  });

  mapStageEl.addEventListener('click', (ev) => {
    if (ev.target === mapStageEl || ev.target === mapSvgEl) {
      hideRoomInfoPopup();
    }
  });

  zoomInBtn.addEventListener('click', () => gestures.zoomIn());
  zoomOutBtn.addEventListener('click', () => gestures.zoomOut());
  zoomResetBtn.addEventListener('click', () => gestures.reset());

  trailToggleBtn.addEventListener('click', () => {
    boardSfx.tap();
    state.showTrails = !state.showTrails;
    renderAll();
  });

  stayBtn.addEventListener('click', () => {
    if (!state.snapshot || state.snapshot.phase !== 'ROAMING_STEP') return;
    selectRoom(state.snapshot.self.currentRoomId);
  });

  confirmBtn.addEventListener('click', () => {
    const snap = state.snapshot;
    if (!snap || state.isPlayingBack) return;

    if (snap.phase === 'BRIEFING_MEETING') {
      boardSfx.confirm();
      adapter.toggleBriefingReady();
      showToast('Status Siap Roaming diperbarui');
      return;
    }

    if (snap.phase === 'DISCUSSION_VOTE') {
      boardSfx.tap();
      if (adapter.mode === 'mock' && adapter.advanceMockCycle) {
        adapter.advanceMockCycle();
        showToast('Memulai siklus berikutnya');
      } else {
        dossierPanelEl.classList.add('open');
        dossierBodyEl.dataset['show'] = 'info';
        document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((t) => {
          t.classList.toggle('on', t.dataset['go'] === 'info');
        });
      }
      return;
    }

    if (snap.phase === 'ROAMING_STEP') {
      const destId = state.selectedRoomId ?? snap.self.currentRoomId;
      const isStay = destId === snap.self.currentRoomId;
      const destName = mapIndex.nodeMap.get(destId)?.shortLabel ?? destId;
      boardSfx.confirm();
      adapter.submitStepIntent({
        destinationRoomId: isStay ? 'STAY' : destId,
        killTargetId: state.draftKillTargetId,
        stalkTargetId: state.draftStalkTargetId,
        ignoreCorpse: state.draftIgnoreCorpse,
        gimmickTargetPlayerId: state.draftGimmickPlayerId,
        gimmickTargetRoomId: state.draftBlackoutRoomId
      });
      showToast(isStay ? '🔒 Diam di tempat terkunci' : `🔒 Tujuan terkunci: ${destName}`);
      showBanner('Langkah dikunci — menunggu pemain lain...', 3000);
    }
  });

  chatFormEl.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = chatInputEl.value.trim();
    if (!text) return;
    chatInputEl.value = '';
    adapter.sendGraveyardChat(text);
    boardSfx.tap();
  });

  roleBadgeBtn.addEventListener('click', () => {
    if (adapter.mode === 'mock' && adapter.toggleMockRole) {
      boardSfx.tap();
      adapter.toggleMockRole();
      showToast('Sudut pandang preview diganti');
    }
  });

  sfxToggleBtn.addEventListener('click', () => {
    boardSfx.enabled = !boardSfx.enabled;
    sfxIconEl.textContent = boardSfx.enabled ? '🔊' : '🔇';
    showToast(boardSfx.enabled ? '🔊 SFX Papan aktif' : '🔇 SFX Papan mati', 1500);
    if (boardSfx.enabled) boardSfx.tap();
  });

  resetBtn.addEventListener('click', () => {
    if (adapter.mode !== 'mock' || !adapter.resetMockMatch) return;
    boardSfx.tap();
    if (resetConfirmTimer !== null) {
      window.clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    if (resetLabelEl.textContent === '↺') {
      resetLabelEl.textContent = 'Yakin?';
      resetBtn.classList.add('active-devil');
      resetConfirmTimer = window.setTimeout(() => {
        resetLabelEl.textContent = '↺';
        resetBtn.classList.remove('active-devil');
      }, 2500);
      return;
    }
    resetLabelEl.textContent = '↺';
    resetBtn.classList.remove('active-devil');
    renderer.stopPlayback();
    state.isPlayingBack = false;
    state.lastSeenTrails = [];
    state.lastTrailStep = 0;
    state.lastPlayerPath = [];
    state.selectedReviewStep = 'all';
    state.lastModalKey = '';
    state.explicitSeenByActor = {};
    state.suspectMarks = {};
    state.chatMessages = [];
    adapter.resetMockMatch();
    showToast('Preview di-reset');
  });

  openDossierBtn.addEventListener('click', () => {
    boardSfx.tap();
    state.unreadLogs = false;
    if (dossierBodyEl.dataset['show'] === 'chat') state.unreadChat = false;
    dossierPanelEl.classList.add('open');
    renderHUD();
  });

  closeDossierBtn.addEventListener('click', () => {
    boardSfx.tap();
    dossierPanelEl.classList.remove('open');
  });

  phaseModalCloseBtn.addEventListener('click', () => {
    boardSfx.tap();
    phaseModalEl.style.display = 'none';
  });

  phaseModalEl.addEventListener('click', (ev) => {
    if (ev.target === phaseModalEl) {
      boardSfx.tap();
      phaseModalEl.style.display = 'none';
    }
  });

  stoppedPreviewBtn.addEventListener('click', () => {
    window.location.href = `${window.location.pathname}?mock=1`;
  });

  stoppedCloseBtn.addEventListener('click', () => {
    stoppedModalEl.style.display = 'none';
  });

  for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-go]')) {
    tab.addEventListener('click', () => {
      boardSfx.tap();
      const target = tab.dataset['go'] ?? 'log';
      dossierBodyEl.dataset['show'] = target;
      if (target === 'chat') state.unreadChat = false;
      if (target === 'log') state.unreadLogs = false;
      document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((t) => {
        t.classList.toggle('on', t === tab);
      });
      renderChat();
      unreadDotEl.classList.toggle('show', state.unreadLogs || state.unreadChat);
    });
  }

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  }

  await adapter.connect({
    onStatus: updateConnectionStatus,
    onMessage: handleServerMessage
  });
}

bootstrap().catch((err) => {
  console.error('[lockstep-web] Failed to start:', err);
  const label = document.getElementById('phaseLabel');
  if (label) label.textContent = 'GAGAL TERHUBUNG';
  const pill = document.getElementById('connPill');
  if (pill) {
    pill.className = 'conn-pill error';
    pill.textContent = 'Gagal';
  }
});

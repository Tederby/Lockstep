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

interface AppUiState {
  snapshot: WebSessionSnapshot | null;
  activeFloor: FloorId;
  selectedRoomId: string | null;
  previewPath: string[];
  lastPlayerPath: string[];
  lastSeenTrails: WebLastSeenTrail[];
  lastTrailStep: number;
  showTrails: boolean;
  isPlayingBack: boolean;
  pendingFinalized: WebStepFinalizedPayload | null;
  logs: WebClueLogEntry[];
  unreadLogs: boolean;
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

async function bootstrap(): Promise<void> {
  const adapter = createSessionAdapter();
  const catalog = await adapter.loadMapCatalog();
  const mapIndex: ClientMapIndex = buildClientMapIndex(catalog.map);
  const gimmickByRoom = new Map<string, RoomGimmickDef>(
    catalog.gimmicks.map((g) => [g.roomId, g])
  );

  // DOM refs
  const phaseDotEl = byId<HTMLElement>('phaseDot');
  const phaseLabelEl = byId<HTMLElement>('phaseLabel');
  const timerLabelEl = byId<HTMLElement>('timerLabel');
  const timerFillEl = byId<HTMLElement>('timerFill');
  const connPillEl = byId<HTMLElement>('connPill');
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
  const selRoomNameEl = byId<HTMLElement>('selRoomName');
  const selRoomHintEl = byId<HTMLElement>('selRoomHint');
  const selMetaEl = byId<HTMLElement>('selMeta');
  const gimmickTargetBarEl = byId<HTMLElement>('gimmickTargetBar');
  const devilQuickBarEl = byId<HTMLElement>('devilQuickBar');
  const stayBtn = byId<HTMLButtonElement>('stayBtn');
  const confirmBtn = byId<HTMLButtonElement>('confirmBtn');
  const openDossierBtn = byId<HTMLButtonElement>('openDossierBtn');
  const closeDossierBtn = byId<HTMLButtonElement>('closeDossierBtn');
  const unreadDotEl = byId<HTMLElement>('unreadDot');
  const dossierPanelEl = byId<HTMLElement>('dossierPanel');
  const dossierBodyEl = byId<HTMLElement>('dossierBody');
  const clueFeedEl = byId<HTMLElement>('clueFeed');
  const suspectListEl = byId<HTMLElement>('suspectList');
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

  if (adapter.mode === 'mock') {
    resetBtn.style.display = 'inline-flex';
  }

  const state: AppUiState = {
    snapshot: null,
    activeFloor: '1F',
    selectedRoomId: null,
    previewPath: [],
    lastPlayerPath: [],
    lastSeenTrails: [],
    lastTrailStep: 0,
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
            ? 'Mode preview offline aktif. Tap ruangan tujuan di denah lalu tekan Konfirmasi Langkah untuk melihat animasi simultan 60fps & jejak langkah.'
            : 'Terhubung ke sesi Lockstep Discord. Pilih langkah dari denah atau Discord #papan-kontrol secara bersamaan.',
        cycle: 1,
        step: 1
      }
    ],
    unreadLogs: false,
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
    adapter.assetBaseUrl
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

  function selectRoom(roomId: string): void {
    const snap = state.snapshot;
    if (!snap || state.isPlayingBack || snap.phase !== 'ROAMING_STEP' || !snap.self.alive || snap.self.spectator) {
      return;
    }
    const node = mapIndex.nodeMap.get(roomId);
    if (!node || node.selectable === false) return;
    boardSfx.tap();
    try {
      navigator.vibrate?.(14);
    } catch {
      // ignore unsupported vibrate
    }
    state.selectedRoomId = roomId;
    state.draftStalkTargetId = undefined;
    state.previewPath = findClientShortestPath(mapIndex, snap.self.currentRoomId, roomId);
    hideBanner();
    renderAll();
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
      state.draftKillTargetId = undefined;
      state.draftStalkTargetId = undefined;
      state.draftBlackoutRoomId = undefined;
      state.draftGimmickPlayerId = undefined;
    }

    state.snapshot = snapshot;

    // Record currently visible roommates into Papan Tersangka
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
    if (curNode && !state.isPlayingBack && resetSelection) {
      state.activeFloor = curNode.floor;
    }

    renderAll();
    if (resetSelection) focusPlayer();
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
    showBanner(msg, 3500);
  }

  function startPlayback(timeline: WebPlaybackTimeline): void {
    if (!state.snapshot) return;
    state.isPlayingBack = true;
    state.activeFloor = timeline.viewerInitialFloor;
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

  function handleServerMessage(msg: ServerToClientMessage): void {
    if (msg.type === 'SESSION_SNAPSHOT') {
      applySnapshot(msg.payload, state.snapshot === null);
      return;
    }

    if (msg.type === 'PHASE_CHANGED') {
      if (state.isPlayingBack) {
        // Let playback conclude smoothly; attach snapshot to pendingFinalized if queued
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
        window.setTimeout(() => setDrama(''), 700);
        showBanner('Kembali ke Ruang Sidang — Diskusi & Voting di VC', 4000);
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

    if (msg.type === 'ERROR') {
      boardSfx.alert();
      showBanner(`⚠️ ${msg.message}`, 4500);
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
      } else if (currNode && currNode.floor === f) {
        badge.style.display = 'inline-block';
        badge.className = 'tab-badge';
        badge.textContent = trailCount > 0 ? `Posisi • ${trailCount}↗` : 'Posisi';
      } else if (trailCount > 0) {
        badge.style.display = 'inline-block';
        badge.className = 'tab-badge target';
        badge.textContent = `${trailCount} Jejak`;
      } else {
        badge.style.display = 'none';
      }
    }
  }

  function renderGimmickTargetBar(snap: WebSessionSnapshot): void {
    if (state.isPlayingBack || snap.phase !== 'ROAMING_STEP' || !snap.self.alive || snap.self.spectator) {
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
          adapter.submitStepIntent({
            destinationRoomId: 'STAY',
            killTargetId: nextTarget
          });
          showBanner(
            nextTarget
              ? `🗡️ Kill Pra-Kembali dikunci: ${target.displayName}`
              : '↩️ Kill Pra-Kembali dibatalkan.',
            2800
          );
        } else {
          state.draftKillTargetId = selected ? undefined : target.id;
          renderHUD();
        }
      });
      devilQuickBarEl.appendChild(btn);
    }

    if (snap.phase === 'ROAMING_STEP') {
      const ignoreBtn = document.createElement('button');
      ignoreBtn.type = 'button';
      ignoreBtn.className = `mini-action${state.draftIgnoreCorpse ? ' selected' : ''}`;
      ignoreBtn.textContent = state.draftIgnoreCorpse ? '✅ Abaikan Mayat: ON' : '🙈 Abaikan Mayat';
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
          emptyOpt.textContent = '👣 Buntuti 1 langkah (opsional)';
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
          if (node) {
            state.activeFloor = node.floor;
          }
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

  function renderSuspects(snap: WebSessionSnapshot): void {
    suspectListEl.innerHTML = '';
    const others = snap.players.filter((p) => p.id !== snap.self.id && !p.spectator);
    for (const p of others) {
      const seen = state.explicitSeenByActor[p.id];
      const markIdx = state.suspectMarks[p.id] ?? 0;
      const [cls, label] = SUSPECT_MARKS[markIdx]!;
      const row = document.createElement('div');
      row.className = 'suspect-row';
      const seenNode = seen ? mapIndex.nodeMap.get(seen.nodeId) : undefined;
      const statusSuffix = p.alive ? '' : ` · 💀 Gugur S${p.deathCycle ?? '?'}`;
      const where = seen && seenNode
        ? `${seenNode.shortLabel} · S${seen.cycle} L${seen.step}${statusSuffix}`
        : `Belum terlihat jelas${statusSuffix}`;

      row.innerHTML = `<span class="dot-swatch" style="background:${p.color}"></span>
        <span class="suspect-info"><b>${p.displayName}</b><small>${where}</small></span>
        <button type="button" class="mark-btn ${cls}" aria-label="Tandai ${p.displayName}">${label}</button>`;
      const btn = row.querySelector('button')!;
      btn.addEventListener('click', () => {
        boardSfx.tap();
        state.suspectMarks[p.id] = (markIdx + 1) % SUSPECT_MARKS.length;
        renderSuspects(snap);
      });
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
        showBanner(`Suara anonim tercatat (${t.id === 'SKIP' ? 'Skip' : t.label.replace('🗳️ Vote ', '')})`, 3000);
      });
      voteOptionsEl.appendChild(btn);
    }
  }

  function renderHUD(): void {
    const snap = state.snapshot;
    if (!snap) return;

    const currNode = mapIndex.nodeMap.get(snap.self.currentRoomId);
    const selNode = state.selectedRoomId ? mapIndex.nodeMap.get(state.selectedRoomId) : undefined;
    const isDevil = snap.self.role === 'devil';

    phaseDotEl.className = `phase-dot${state.isPlayingBack ? ' resolving' : ''}`;
    const phaseTextMap: Record<WebSessionSnapshot['phase'], string> = {
      LOBBY: 'LOBBY MENUNGGU',
      BRIEFING_MEETING: `SIKLUS ${snap.cycle} • RAPAT AWAL`,
      ROAMING_STEP: `SIKLUS ${snap.cycle} • LANGKAH ${snap.step}/${snap.maxSteps}`,
      ROAMING_PAUSE: `SIKLUS ${snap.cycle} • JEDA L${snap.step}`,
      DAY_REPORT: `SIKLUS ${snap.cycle} • LAPORAN SIDANG`,
      DISCUSSION_VOTE: `SIKLUS ${snap.cycle} • VOTING ANONIM`,
      VOTE_RESULT: `SIKLUS ${snap.cycle} • PUTUSAN SIDANG`,
      GAME_OVER: 'PERMAINAN SELESAI'
    };
    phaseLabelEl.textContent = phaseTextMap[snap.phase];
    updateTimerUI();

    roleBadgeBtn.className = `ink-btn ${isDevil ? 'active-devil' : 'active-good'}`;
    roleIconEl.textContent = snap.self.spectator ? '👀' : isDevil ? '🩸' : '🛡️';
    roleTextEl.textContent = snap.self.spectator
      ? 'Penonton'
      : isDevil
        ? 'Devil'
        : snap.self.role === 'civilian'
          ? 'Tahanan'
          : 'Menunggu';

    renderFloorTabs();
    renderGimmickTargetBar(snap);
    renderDevilQuickBar(snap);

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
          ? 'Klik tombol kanan untuk lanjut ke siklus berikutnya atau buka tab Info untuk vote'
          : 'Buka tab Info di Dossier untuk memilih target voting anonim';
      selMetaEl.textContent = 'VC Terbuka';
      stayBtn.disabled = true;
      confirmBtn.disabled = false;
      confirmBtn.textContent =
        adapter.mode === 'mock' ? 'LANJUT SIKLUS BERIKUTNYA →' : 'BUKA PANEL VOTING';
    } else if (snap.phase === 'ROAMING_STEP' && snap.self.alive && !snap.self.spectator) {
      if (selNode) {
        const isStay = selNode.id === snap.self.currentRoomId;
        const gimmick = gimmickByRoom.get(selNode.id);
        selRoomNameEl.textContent = isStay
          ? `Diam di ${selNode.shortLabel}`
          : `→ ${selNode.shortLabel} (${selNode.floor})`;
        selRoomHintEl.textContent = gimmick
          ? `${gimmick.name}: ${gimmick.shortDesc}`
          : `Ruangan reguler • Dari ${currNode?.shortLabel ?? snap.self.currentRoomId}`;
        const ticks = Math.max(0, state.previewPath.length - 1);
        selMetaEl.textContent = isStay ? 'Tidak pindah' : `${ticks} ruas jalur`;
        stayBtn.disabled = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = isStay
          ? 'KONFIRMASI DIAM'
          : `JALAN KE ${selNode.shortLabel.toUpperCase()}`;
      } else {
        selRoomNameEl.textContent = 'Tap ruangan tujuan di denah';
        selRoomHintEl.textContent = `Posisimu: ${currNode?.shortLabel ?? snap.self.currentRoomId} (${currNode?.floor ?? '1F'})`;
        selMetaEl.textContent = snap.self.submittedDestinationRoomId ? 'Terkunci' : 'Pilih tujuan';
        stayBtn.disabled = false;
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'KONFIRMASI LANGKAH';
      }
    } else {
      selRoomNameEl.textContent = snap.self.alive ? 'Menunggu fase berikutnya...' : 'Kamu telah gugur';
      selRoomHintEl.textContent = `Posisi terakhir: ${currNode?.shortLabel ?? snap.self.currentRoomId}`;
      selMetaEl.textContent = snap.phase;
      stayBtn.disabled = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'MENUNGGU...';
    }

    // Objective & Devil Info cards
    if (isDevil && snap.self.devilIntel) {
      objectiveHeadingEl.textContent = 'Objektif Devil';
      const radarNames = snap.self.devilIntel.highRiskTaskRoomIds
        .map((rid) => mapIndex.nodeMap.get(rid)?.shortLabel ?? rid)
        .join(', ');
      objectiveTextEl.textContent = radarNames
        ? `Pantau Radar Task Berisiko: ${radarNames}. Gunakan Saklar Sektor untuk Blackout atau eksekusi target yang sendirian.`
        : 'Tidak ada Task Risiko Tinggi tersisa. Ciptakan alibi kuat sebelum Rapat Sidang.';

      devilInfoCardEl.style.display = 'block';
      const mates = snap.self.devilIntel.teammates
        .map((m) => `${m.displayName} (${mapIndex.nodeMap.get(m.currentRoomId)?.shortLabel ?? m.currentRoomId})`)
        .join(', ');
      devilInfoContentEl.textContent =
        `Kuota Kill Siklus: ${snap.self.devilIntel.cycleKillUsed ? 'Terpakai' : 'Tersedia'}` +
        (mates ? ` • Rekan Devil: ${mates}` : '');
    } else {
      devilInfoCardEl.style.display = 'none';
      objectiveHeadingEl.textContent = 'Objektif Tahanan';
      if (snap.self.currentTask) {
        const tRoom = mapIndex.nodeMap.get(snap.self.currentTask.roomId)?.shortLabel ?? snap.self.currentTask.roomId;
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

    clueFeedEl.innerHTML = '';
    for (const log of state.logs) {
      const div = document.createElement('div');
      div.className = `clue-item ${log.kind}`;
      div.innerHTML = `<div class="clue-tag">${log.tag}</div><div>${log.text}</div>`;
      clueFeedEl.appendChild(div);
    }

    unreadDotEl.classList.toggle('show', state.unreadLogs);
    trailToggleBtn.classList.toggle('active', state.showTrails);
    trailToggleBtn.innerHTML =
      state.lastTrailStep > 0
        ? `<span>↗</span><span>Jejak L${state.lastTrailStep} (${state.lastSeenTrails.length})</span>`
        : `<span>↗</span><span>Jejak</span>`;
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
        isPlayingBack: false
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
      if (state.snapshot && mapIndex.nodeMap.get(state.snapshot.self.currentRoomId)?.floor === floor) {
        focusPlayer();
      }
    });
  }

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
      return;
    }

    if (snap.phase === 'DISCUSSION_VOTE') {
      boardSfx.tap();
      if (adapter.mode === 'mock' && adapter.advanceMockCycle) {
        adapter.advanceMockCycle();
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
      boardSfx.confirm();
      adapter.submitStepIntent({
        destinationRoomId: isStay ? 'STAY' : destId,
        killTargetId: state.draftKillTargetId,
        stalkTargetId: state.draftStalkTargetId,
        ignoreCorpse: state.draftIgnoreCorpse,
        gimmickTargetPlayerId: state.draftGimmickPlayerId,
        gimmickTargetRoomId: state.draftBlackoutRoomId
      });
      showBanner('Langkah dikunci — menunggu pemain lain...', 3000);
    }
  });

  roleBadgeBtn.addEventListener('click', () => {
    if (adapter.mode === 'mock' && adapter.toggleMockRole) {
      boardSfx.tap();
      adapter.toggleMockRole();
    }
  });

  sfxToggleBtn.addEventListener('click', () => {
    boardSfx.enabled = !boardSfx.enabled;
    sfxIconEl.textContent = boardSfx.enabled ? '🔊' : '🔇';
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
    state.explicitSeenByActor = {};
    state.suspectMarks = {};
    adapter.resetMockMatch();
  });

  openDossierBtn.addEventListener('click', () => {
    boardSfx.tap();
    state.unreadLogs = false;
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

  for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-go]')) {
    tab.addEventListener('click', () => {
      boardSfx.tap();
      const target = tab.dataset['go'] ?? 'log';
      dossierBodyEl.dataset['show'] = target;
      document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((t) => {
        t.classList.toggle('on', t === tab);
      });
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
  if (label) label.textContent = 'GAGAL MEMUAT PAPAN';
});

import rawMapJson from '../../../src/config/map.json';
import {
  buildActorPolylineTimeline,
  buildClientMapIndex,
  findClientShortestPath,
  sampleActorPoseAt,
  type ClientMapIndex
} from '../board/graph';
import type {
  GamePhase,
  MapCatalogResponse,
  MapDefinition,
  RoleId,
  RoomGimmickDef,
  SubmitStepIntentInput,
  WebClueLogEntry,
  WebCycleStepSnapshot,
  WebDetectedActorSpan,
  WebLastSeenTrail,
  WebSessionSnapshot,
  WebVisibilityTier,
  WebVisibleKeyframe
} from '../types/protocol';
import type { ClientSessionAdapter, SessionAdapterEvents } from './sessionAdapter';

const MOCK_GIMMICKS: RoomGimmickDef[] = [
  {
    roomId: 'f1_courtroom',
    id: 'vote_box',
    name: 'Kotak Suara Sidang',
    shortDesc: 'Cek siapa yang di-vote oleh 1 pemain pada rapat terakhir.',
    dropdownHint: 'Kotak Suara: cek vote rapat lalu',
    needsPlayerTarget: true
  },
  {
    roomId: 'f2_library',
    id: 'traffic_archive',
    name: 'Arsip Sensor Manor',
    shortDesc: 'Menampilkan 1 ruangan dengan lalu-lintas tertinggi langkah lalu.',
    dropdownHint: 'Arsip Sensor: cek ruang paling ramai'
  },
  {
    roomId: 'f1_infirmary',
    id: 'clinic_ward',
    name: 'Ruang Medis & Forensik',
    shortDesc: 'Kebal eliminasi Devil 1 langkah selama berakhir di Klinik + cek forensik.',
    dropdownHint: 'Kebal kill 1 langkah + forensik'
  },
  {
    roomId: 'b1f_incinerator',
    id: 'incinerator_furnace',
    name: 'Tungku Insinerator',
    shortDesc: 'Devil mendinginkan mayat; Tahanan mengecek apakah tungku baru dipakai.',
    dropdownHint: 'Cek abu / dinginkan mayat'
  },
  {
    roomId: 'f2_atelier',
    id: 'sensor_b1f',
    name: 'Pemantau Lantai B1F',
    shortDesc: 'Menampilkan jumlah total pemain hidup di lantai B1F pada akhir langkah.',
    dropdownHint: 'Sensor B1F: hitung orang di B1F',
    monitoredFloor: 'B1F'
  },
  {
    roomId: 'f2_recreation',
    id: 'sensor_1f',
    name: 'Pemantau Lantai 1F',
    shortDesc: 'Menampilkan jumlah total pemain hidup di lantai 1F pada akhir langkah.',
    dropdownHint: 'Sensor 1F: hitung orang di 1F',
    monitoredFloor: '1F'
  },
  {
    roomId: 'ext_warehouse',
    id: 'sector_breaker_west',
    name: 'Saklar Sektor Barat',
    shortDesc: 'Tahanan memulihkan Blackout; Devil memicu Blackout di 1 ruangan.',
    dropdownHint: 'Saklar Barat: pulihkan / Blackout',
    needsRoomTarget: true
  },
  {
    roomId: 'ext_sunroom',
    id: 'sector_breaker_north',
    name: 'Saklar Sektor Utara',
    shortDesc: 'Tahanan memulihkan Blackout; Devil memicu Blackout di 1 ruangan.',
    dropdownHint: 'Saklar Utara: pulihkan / Blackout',
    needsRoomTarget: true
  }
];

interface MockBot {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  roomId: string;
}

const INITIAL_BOTS: MockBot[] = [
  { id: 'bot_nita', displayName: 'Nita', initials: 'NI', color: '#3b665d', roomId: 'f1_courtroom' },
  { id: 'bot_dapit', displayName: 'Dapit', initials: 'DP', color: '#7a4f30', roomId: 'f1_courtroom' },
  { id: 'bot_raka', displayName: 'Raka', initials: 'RK', color: '#4d4766', roomId: 'f1_courtroom' },
  { id: 'bot_sora', displayName: 'Sora', initials: 'SR', color: '#6b3b4c', roomId: 'f1_courtroom' },
  { id: 'bot_bima', displayName: 'Bima', initials: 'BM', color: '#5c5938', roomId: 'f1_courtroom' }
];

function tierRank(t: WebVisibilityTier): number {
  return t === 'explicit' ? 3 : t === 'door' ? 2 : 1;
}

/**
 * Standalone Dev Preview adapter (`?mock=1` or when no `?t=` token is supplied).
 * Drives the exact same board UI and 60fps playback pipeline without requiring a live Discord bot.
 */
export class MockSessionAdapter implements ClientSessionAdapter {
  public readonly mode = 'mock' as const;
  public readonly assetBaseUrl = '.';
  private events: SessionAdapterEvents | null = null;
  private mapIndex: ClientMapIndex;
  private cycle = 1;
  private step = 1;
  private readonly maxSteps = 3;
  private phase: GamePhase = 'ROAMING_STEP';
  private role: RoleId = 'civilian';
  private playerRoomId = 'f1_courtroom';
  private bots: MockBot[] = INITIAL_BOTS.map((b) => ({ ...b }));
  private blackoutRooms = new Set<string>();
  private completedTasks = new Set<string>();
  private cycleStepSnapshots: WebCycleStepSnapshot[] = [];
  private readonly highRiskTasks = ['f2_library', 'b1f_incinerator'];
  private phaseEndsAtUnix = Math.floor(Date.now() / 1000) + 25;

  constructor() {
    this.mapIndex = buildClientMapIndex(rawMapJson as unknown as MapDefinition);
  }

  public async loadMapCatalog(): Promise<MapCatalogResponse> {
    try {
      const res = await fetch('./api/map', { cache: 'no-store' });
      if (res.ok) {
        const catalog = (await res.json()) as MapCatalogResponse;
        this.mapIndex = buildClientMapIndex(catalog.map);
        return catalog;
      }
    } catch {
      // fallback to bundled repo map.json
    }
    return {
      map: this.mapIndex.map,
      gimmicks: MOCK_GIMMICKS
    };
  }

  public async connect(events: SessionAdapterEvents): Promise<void> {
    this.events = events;
    events.onStatus('mock', 'Preview Lokal');
    this.emitSnapshot();
  }

  public disconnect(): void {
    this.events = null;
  }

  public toggleMockRole(): void {
    this.role = this.role === 'civilian' ? 'devil' : 'civilian';
    this.emitSnapshot();
  }

  public resetMockMatch(): void {
    this.cycle = 1;
    this.step = 1;
    this.phase = 'ROAMING_STEP';
    this.playerRoomId = this.mapIndex.map.hubNodeId;
    this.bots = INITIAL_BOTS.map((b) => ({ ...b, roomId: this.mapIndex.map.hubNodeId }));
    this.blackoutRooms.clear();
    this.completedTasks.clear();
    this.cycleStepSnapshots = [];
    this.phaseEndsAtUnix = Math.floor(Date.now() / 1000) + 25;
    this.emitSnapshot();
  }

  public advanceMockCycle(): void {
    this.cycle += 1;
    this.step = 1;
    this.phase = 'ROAMING_STEP';
    this.playerRoomId = this.mapIndex.map.hubNodeId;
    this.cycleStepSnapshots = [];
    for (const b of this.bots) b.roomId = this.mapIndex.map.hubNodeId;
    this.phaseEndsAtUnix = Math.floor(Date.now() / 1000) + 25;
    this.events?.onMessage({
      type: 'PHASE_CHANGED',
      payload: {
        phase: this.phase,
        cycle: this.cycle,
        step: this.step,
        maxSteps: this.maxSteps,
        phaseEndsAtUnix: this.phaseEndsAtUnix,
        snapshot: this.buildSnapshot()
      }
    });
  }

  public toggleBriefingReady(): void {
    this.phase = 'ROAMING_STEP';
    this.emitSnapshot();
  }

  public castVote(_targetId: string): void {
    this.advanceMockCycle();
  }

  public sendGraveyardChat(text: string): void {
    const clean = text.trim().slice(0, 300);
    if (!clean) return;
    this.events?.onMessage({
      type: 'CHAT_MESSAGE',
      payload: {
        id: `mock_chat_${Date.now()}`,
        channel: 'graveyard',
        senderId: 'self_preview',
        senderName: 'Kamu',
        source: 'pwa',
        text: clean,
        timestampMs: Date.now()
      }
    });
  }

  public submitStepIntent(input: SubmitStepIntentInput): void {
    if (this.phase !== 'ROAMING_STEP') return;
    const finishedStep = this.step;

    // Toggle blackout demo if devil passes gimmickTargetRoomId
    if (this.role === 'devil' && input.gimmickTargetRoomId) {
      this.blackoutRooms.add(input.gimmickTargetRoomId);
    }

    const botRuns = this.bots.map((bot) => {
      const candidates = this.mapIndex.selectableIds.filter((id) => id !== bot.roomId);
      const target = candidates[Math.floor(Math.random() * candidates.length)] ?? bot.roomId;
      const path = findClientShortestPath(this.mapIndex, bot.roomId, target);
      return { bot, path, timeline: buildActorPolylineTimeline(this.mapIndex, path) };
    });

    let targetRoomId =
      input.destinationRoomId === 'STAY' ? this.playerRoomId : input.destinationRoomId;
    if (this.role === 'devil' && input.stalkTargetId) {
      const targetRun = botRuns.find((r) => r.bot.id === input.stalkTargetId);
      if (targetRun) {
        targetRoomId = targetRun.path[targetRun.path.length - 1] ?? targetRoomId;
      }
    }

    const viewerPath = findClientShortestPath(this.mapIndex, this.playerRoomId, targetRoomId);
    const viewerTimeline = buildActorPolylineTimeline(this.mapIndex, viewerPath);
    const maxTicks = Math.max(
      viewerTimeline.segments.length,
      ...botRuns.map((r) => r.timeline.segments.length),
      2
    );

    const sampleStep = 0.2;
    const totalSamples = Math.round(maxTicks / sampleStep);
    const detectedActors: WebDetectedActorSpan[] = [];
    const lastSeenTrails: WebLastSeenTrail[] = [];
    const clueLogs: WebClueLogEntry[] = [];
    let spanCounter = 0;

    const endNode = this.mapIndex.nodeMap.get(targetRoomId)!;
    clueLogs.push({
      id: `mock_route_${this.cycle}_${finishedStep}`,
      kind: 'implicit-door',
      tag: `LANGKAH ${finishedStep} • RUTE`,
      text:
        viewerPath.length <= 1
          ? `Bertahan diam di ${endNode.shortLabel} (${endNode.floor}).`
          : `Berjalan ke ${endNode.shortLabel} (${endNode.floor}) melewati ${viewerPath.length - 1} ruas.`,
      cycle: this.cycle,
      step: finishedStep
    });

    for (const run of botRuns) {
      let currentKeyframes: WebVisibleKeyframe[] = [];
      let currentMaxTier: WebVisibilityTier | null = null;
      let bestTier: WebVisibilityTier | null = null;
      let bestPose: ReturnType<typeof sampleActorPoseAt> | null = null;

      const flushSpan = () => {
        if (currentKeyframes.length === 0 || !currentMaxTier) return;
        spanCounter += 1;
        const isExplicit = currentMaxTier === 'explicit';
        detectedActors.push({
          spanId: isExplicit ? `exp_${run.bot.id}_${spanCounter}` : `anon_${spanCounter}`,
          maxTier: currentMaxTier,
          ...(isExplicit
            ? {
                actorId: run.bot.id,
                displayName: run.bot.displayName,
                initials: run.bot.initials,
                color: run.bot.color
              }
            : {}),
          keyframes: currentKeyframes
        });
        currentKeyframes = [];
        currentMaxTier = null;
      };

      for (let i = 0; i <= totalSamples; i++) {
        const u = i === totalSamples ? maxTicks : Number((i * sampleStep).toFixed(3));
        const vPose = sampleActorPoseAt(this.mapIndex, viewerTimeline, u);
        const bPose = sampleActorPoseAt(this.mapIndex, run.timeline, u);
        const vis = this.computeVisibility(vPose, bPose, finishedStep === 1 && u < 0.2);

        if (vis === 'hidden') {
          flushSpan();
          continue;
        }
        const nextLabel = bPose.nextNodeId
          ? this.mapIndex.nodeMap.get(bPose.nextNodeId)?.shortLabel
          : undefined;
        currentKeyframes.push({
          u,
          x: Number(bPose.x.toFixed(1)),
          y: Number(bPose.y.toFixed(1)),
          floor: bPose.floor,
          tier: vis,
          nodeId: bPose.nodeId,
          dirX: Number(bPose.dirX.toFixed(3)),
          dirY: Number(bPose.dirY.toFixed(3)),
          moving: bPose.moving,
          ...(nextLabel ? { nextRoomLabel: nextLabel } : {})
        });
        if (!currentMaxTier || tierRank(vis) > tierRank(currentMaxTier)) {
          currentMaxTier = vis;
        }
        if (!bestTier || tierRank(vis) >= tierRank(bestTier)) {
          bestTier = vis;
          bestPose = bPose;
        }
      }
      flushSpan();

      const endedTogether =
        run.path[run.path.length - 1] === targetRoomId && !this.blackoutRooms.has(targetRoomId);
      if (bestTier && bestPose) {
        const bNode = this.mapIndex.nodeMap.get(bestPose.nodeId);
        const loc = bNode ? `${bNode.shortLabel} (${bNode.floor})` : bestPose.nodeId;
        if (bestTier === 'explicit') {
          clueLogs.push({
            id: `mock_exp_${run.bot.id}_${finishedStep}`,
            kind: 'explicit',
            tag: endedTogether ? 'SERUANGAN AKHIR' : 'TERLIHAT LANGSUNG',
            text: `${run.bot.displayName} terlihat jelas di sekitar ${loc}.`,
            cycle: this.cycle,
            step: finishedStep
          });
        } else if (bestTier === 'door') {
          clueLogs.push({
            id: `mock_door_${run.bot.id}_${finishedStep}`,
            kind: 'implicit-door',
            tag: 'SILUET PINTU (DOOR-SIGHT)',
            text: `Siluet bergerak terlintas lewat celah pintu di ${loc}.`,
            cycle: this.cycle,
            step: finishedStep
          });
        } else {
          clueLogs.push({
            id: `mock_wall_${run.bot.id}_${finishedStep}`,
            kind: 'implicit-wall',
            tag: 'SUARA BALIK TEMBOK / GELAP',
            text: `Riak langkah samar terdengar dari arah ${loc}.`,
            cycle: this.cycle,
            step: finishedStep
          });
        }

        if (!endedTogether) {
          const isExplicit = bestTier === 'explicit';
          const nextLabel = bestPose.nextNodeId
            ? this.mapIndex.nodeMap.get(bestPose.nextNodeId)?.shortLabel
            : undefined;
          lastSeenTrails.push({
            trailId: isExplicit ? `trail_${run.bot.id}` : `trail_anon_${lastSeenTrails.length + 1}`,
            type: bestTier,
            floor: bestPose.floor,
            nodeId: bestPose.nodeId,
            x: Number(bestPose.x.toFixed(1)),
            y: Number(bestPose.y.toFixed(1)),
            dirX: Number(bestPose.dirX.toFixed(3)),
            dirY: Number(bestPose.dirY.toFixed(3)),
            moving: bestPose.moving,
            ...(nextLabel ? { nextRoomLabel: nextLabel } : {}),
            ...(isExplicit
              ? {
                  actorId: run.bot.id,
                  displayName: run.bot.displayName,
                  initials: run.bot.initials,
                  color: run.bot.color
                }
              : {})
          });
        }
      }

      run.bot.roomId = run.path[run.path.length - 1] ?? run.bot.roomId;
    }

    this.playerRoomId = targetRoomId;

    // Room gimmick & task preview
    const gimmick = MOCK_GIMMICKS.find((g) => g.roomId === targetRoomId);
    let gimmickSummary: string | undefined;
    if (gimmick) {
      if (targetRoomId === 'f2_recreation') {
        const count =
          this.bots.filter((b) => this.mapIndex.nodeMap.get(b.roomId)?.floor === '1F').length +
          (endNode.floor === '1F' ? 1 : 0);
        gimmickSummary = `${gimmick.name}: Terdeteksi ${count} pemain hidup di lantai 1F.`;
      } else if (targetRoomId === 'f2_atelier') {
        const count = this.bots.filter((b) => this.mapIndex.nodeMap.get(b.roomId)?.floor === 'B1F').length;
        gimmickSummary = `${gimmick.name}: Terdeteksi ${count} pemain hidup di lantai B1F.`;
      } else if (targetRoomId === 'ext_warehouse' || targetRoomId === 'ext_sunroom') {
        if (this.role === 'devil') {
          this.blackoutRooms.add('f1_entrance_hall');
          gimmickSummary = `${gimmick.name}: Lobi Utama (1F) masuk Blackout!`;
        } else {
          this.blackoutRooms.clear();
          gimmickSummary = `${gimmick.name}: Semua sektor Blackout dipulihkan.`;
        }
      } else {
        gimmickSummary = `${gimmick.name} aktif — ${gimmick.shortDesc}`;
      }
      clueLogs.push({
        id: `mock_gim_${finishedStep}`,
        kind: 'alert',
        tag: 'GIMMICK RUANGAN',
        text: gimmickSummary,
        cycle: this.cycle,
        step: finishedStep
      });
    }

    if (
      this.role === 'civilian' &&
      this.highRiskTasks.includes(targetRoomId) &&
      !this.completedTasks.has(targetRoomId)
    ) {
      this.completedTasks.add(targetRoomId);
      clueLogs.push({
        id: `mock_task_${finishedStep}`,
        kind: 'explicit',
        tag: 'TASK BERISIKO SELESAI',
        text: `Task di ${endNode.shortLabel} selesai! Buntuti Devil diblokir 1 langkah.`,
        cycle: this.cycle,
        step: finishedStep
      });
    }

    this.cycleStepSnapshots.push({
      step: finishedStep,
      isForcedReturn: false,
      viewerPath: [...viewerPath],
      viewerEndRoomId: targetRoomId,
      lastSeenTrails: [...lastSeenTrails],
      clueLogs: [...clueLogs],
      ...(gimmickSummary ? { gimmickSummary } : {})
    });

    if (this.step >= this.maxSteps) {
      this.phase = 'DISCUSSION_VOTE';
    } else {
      this.step += 1;
      this.phase = 'ROAMING_STEP';
      this.phaseEndsAtUnix = Math.floor(Date.now() / 1000) + 25;
    }

    const startNode = this.mapIndex.nodeMap.get(viewerPath[0]!)!;
    this.events?.onMessage({
      type: 'STEP_PLAYBACK_TIMELINE',
      payload: {
        cycle: this.cycle,
        step: finishedStep,
        isForcedReturn: false,
        maxTicks,
        msPerTick: 720,
        viewerPath,
        viewerInitialFloor: startNode.floor,
        blackoutNodeIds: [...this.blackoutRooms],
        detectedActors
      }
    });
    this.events?.onMessage({
      type: 'STEP_FINALIZED',
      payload: {
        cycle: this.cycle,
        step: finishedStep,
        isForcedReturn: false,
        viewerEndRoomId: targetRoomId,
        viewerPath,
        lastSeenTrails,
        clueLogs,
        ...(gimmickSummary ? { gimmickSummary } : {}),
        snapshot: this.buildSnapshot()
      }
    });
  }

  private computeVisibility(
    vPose: ReturnType<typeof sampleActorPoseAt>,
    bPose: ReturnType<typeof sampleActorPoseAt>,
    suppressHubStart: boolean
  ): WebVisibilityTier | 'hidden' {
    if (vPose.floor !== bPose.floor) return 'hidden';
    if (suppressHubStart && vPose.nodeId === 'f1_courtroom' && bPose.nodeId === 'f1_courtroom') {
      return 'hidden';
    }
    const vNode = this.mapIndex.nodeMap.get(vPose.nodeId);
    const bNode = this.mapIndex.nodeMap.get(bPose.nodeId);
    if (!vNode || !bNode) return 'hidden';
    const dist = Math.hypot(vPose.x - bPose.x, vPose.y - bPose.y);
    const inBlackout = this.blackoutRooms.has(vPose.nodeId) || this.blackoutRooms.has(bPose.nodeId);

    const sameNode = vPose.nodeId === bPose.nodeId;
    const adj = (this.mapIndex.adjacency.get(vPose.nodeId) ?? []).includes(bPose.nodeId);
    const sharedCorridor = adj && (vNode.selectable === false || bNode.selectable === false) && dist < 175;
    if (sameNode || sharedCorridor || (vNode.isOutdoor && bNode.isOutdoor && dist < 190)) {
      return inBlackout ? 'wall' : 'explicit';
    }
    const door =
      (vNode.doorSightRoomIds?.includes(bPose.nodeId) ?? false) ||
      (bNode.doorSightRoomIds?.includes(vPose.nodeId) ?? false);
    if (door && dist < 210) {
      return inBlackout ? 'wall' : 'door';
    }
    const wall =
      !vNode.isOutdoor &&
      !bNode.isOutdoor &&
      ((vNode.wallAdjacentRoomIds?.includes(bPose.nodeId) ?? false) ||
        (bNode.wallAdjacentRoomIds?.includes(vPose.nodeId) ?? false));
    if (wall && dist < 240) return 'wall';
    return 'hidden';
  }

  private buildSnapshot(): WebSessionSnapshot {
    const suppressRoommates = this.step === 1 && this.playerRoomId === this.mapIndex.map.hubNodeId;
    const visibleRoommates =
      suppressRoommates || this.blackoutRooms.has(this.playerRoomId)
        ? []
        : this.bots
            .filter((b) => b.roomId === this.playerRoomId)
            .map((b) => ({
              id: b.id,
              displayName: b.displayName,
              initials: b.initials,
              color: b.color
            }));

    const nextPendingTaskRoom = this.highRiskTasks.find((id) => !this.completedTasks.has(id));

    return {
      guildId: 'mock_guild',
      phase: this.phase,
      cycle: this.cycle,
      step: this.step,
      maxSteps: this.maxSteps,
      phaseEndsAtUnix: this.phaseEndsAtUnix,
      isManualDevTest: false,
      activeBlackoutNodeIds: [...this.blackoutRooms],
      discoveredCorpses: [],
      canViewOmniscient: false,
      ...(this.phase === 'DISCUSSION_VOTE' && this.cycleStepSnapshots.length > 0
        ? { cycleStepSnapshots: [...this.cycleStepSnapshots] }
        : {}),
      players: [
        {
          id: 'self_preview',
          displayName: 'Kamu',
          initials: 'LU',
          color: this.role === 'devil' ? '#8b2323' : '#2a5c52',
          alive: true,
          spectator: false,
          deathCycle: null
        },
        ...this.bots.map((b) => ({
          id: b.id,
          displayName: b.displayName,
          initials: b.initials,
          color: b.color,
          alive: true,
          spectator: false,
          isBotAi: true,
          deathCycle: null
        }))
      ],
      self: {
        id: 'self_preview',
        displayName: 'Kamu',
        initials: 'LU',
        color: this.role === 'devil' ? '#8b2323' : '#2a5c52',
        alive: true,
        spectator: false,
        role: this.role,
        faction: this.role === 'devil' ? 'EVIL' : 'GOOD',
        currentRoomId: this.playerRoomId,
        ...(this.role === 'civilian' && nextPendingTaskRoom
          ? {
              currentTask: {
                roomId: nextPendingTaskRoom,
                risk: 'high',
                taskTitle: 'Kalibrasi Arsip Darurat',
                taskDescription: 'Selesaikan di ruangan bertanda cincin kuning untuk memblokir Buntuti Devil.',
                completed: false
              }
            }
          : {}),
        visibleRoommates,
        ...(this.role === 'devil'
          ? {
              devilIntel: {
                cycleKillUsed: false,
                stalkBlockedNextStep: false,
                highRiskTaskRoomIds: this.highRiskTasks.filter((id) => !this.completedTasks.has(id)),
                previousStepSoloRooms: ['f2_library'],
                safeAlibiRoomIds: ['f1_parlor', 'f1_dining_hall'],
                witnessAlerts: [],
                teammates: [],
                killableTargets: visibleRoommates.map((r) => ({ id: r.id, displayName: r.displayName }))
              }
            }
          : {})
      }
    };
  }

  private emitSnapshot(): void {
    this.events?.onMessage({
      type: 'SESSION_SNAPSHOT',
      payload: this.buildSnapshot()
    });
  }
}

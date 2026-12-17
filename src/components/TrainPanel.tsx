import { useEffect, useMemo, useRef } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight, Compass, Crosshair, Info, Moon, Radio, TrainFront, X } from 'lucide-react-native';
import { CATEGORIES } from '../core/categories';
import type { LiveRoute, LiveTrain, RadarEngine, Snapshot, TrainRuntime } from '../core/engine';
import {
  describeAbsMin,
  formatAbsMinClock,
  formatDelayMinutes,
  formatDuration,
  formatEta,
  formatMinutesAgo,
  prettyStation,
  type AbsMinDateLabel,
} from '../core/format';
import { NTES_TO_RADAR_STATION } from '../core/live';
import type { DeviceLocationFix, DeviceLocationStatus, NtesRunStop } from '../core/types';
import { useTrainRun } from '../hooks';
import { C, F, glassShadow } from '../theme';

interface TrainPanelProps {
  engine: RadarEngine;
  train: TrainRuntime;
  snapshot: Snapshot;
  simulated: boolean;
  desktop: boolean;
  follow: boolean;
  deviceLocation: { status: DeviceLocationStatus; fix: DeviceLocationFix | null; error: string | null };
  gpsActive: boolean;
  onToggleGps: () => void;
  onToggleFollow: () => void;
  onClose: () => void;
  onSelectStation: (stationIdx: number) => void;
}

interface TimelineRow {
  key: string;
  stationIdx: number;
  code: string;
  name: string;
  distKm: number;
  arrAbs: number;
  depAbs: number;
  delayMin: number;
  platform: string;
  hasHit: boolean;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });
const fmtInt = (n: number) => Math.round(n).toLocaleString('en-IN');

function etaShort(minutes: number): string {
  return formatEta(minutes).replace('in ', '');
}

function dayChip(info: AbsMinDateLabel): string {
  if (info.dayOffset === 0) return 'Today';
  if (info.dayOffset === 1) return 'Tomorrow';
  if (info.dayOffset === -1) return 'Yesterday';
  return info.shortDate;
}

function pickRunStop(list: NtesRunStop[], schedArr: number, schedDep: number): NtesRunStop {
  if (list.length === 1) return list[0];
  let best = list[0];
  let bestDiff = Infinity;
  for (const s of list) {
    const ca = s.etaAbs ?? s.staAbs ?? s.etdAbs ?? s.stdAbs ?? 0;
    const cd = s.etdAbs ?? s.stdAbs ?? s.etaAbs ?? s.staAbs ?? ca;
    const diff = Math.abs(ca - schedArr) + Math.abs(cd - schedDep);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return best;
}

function Stat({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label.toUpperCase()}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3, marginTop: 5 }}>
        <Text style={styles.statValue}>{value}</Text>
        {unit ? <Text style={styles.statUnit}>{unit}</Text> : null}
      </View>
      {sub ? (
        <Text style={styles.statSub} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

export function TrainPanel({
  engine,
  train,
  snapshot,
  simulated,
  desktop,
  follow,
  deviceLocation,
  gpsActive,
  onToggleGps,
  onToggleFollow,
  onClose,
  onSelectStation,
}: TrainPanelProps) {
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<TimelineRow> | null>(null);
  const listHeightRef = useRef(0);
  const headerHeightRef = useRef(0);
  const autoScrollRef = useRef(true);
  const live: LiveTrain | null = snapshot.byId.get(train.id) ?? null;
  const isLiveSnapshot = snapshot.mode === 'live';
  const isNtesLive = Boolean(live?.live);
  const route: LiveRoute | null = live?.route ?? null;
  const isGps = Boolean(live?.live?.gps);
  const gpsInfo = live?.live?.gps;
  const nextRun = live ? null : engine.nextRun(train, snapshot.nowMs);
  const meta = CATEGORIES[train.cat] ?? CATEGORIES[3];
  const origin = engine.stations[train.sourceStation];
  const dest = engine.stations[train.destStation];
  const refDay = snapshot.dayIndex;

  const { data: runData, loading: runLoading, error: runError } = useTrainRun(
    train.id,
    live?.live?.startDate,
    isLiveSnapshot && live != null,
    30_000,
  );
  const run = runData?.ok && runData.run ? runData.run : null;
  const nextPlatform = run
    ? (run.stops.find((s) => s.code === run.nextStoppageCode && s.platform)?.platform ?? '')
    : '';

  const headerName = route ? route.name : train.name;
  const headerSrcCode = route ? route.srcCode : origin[0];
  const headerSrcName = route ? route.srcName : origin[1];
  const headerDstCode = route ? route.dstCode : dest[0];
  const headerDstName = route ? route.dstName : dest[1];
  const headerSrcIdx = route ? engine.stationIndexForCode(route.srcCode) : train.sourceStation;
  const headerDstIdx = route ? engine.stationIndexForCode(route.dstCode) : train.destStation;

  const passedCount = live
    ? route
      ? live.phase === 'moving'
        ? live.segIndex + 1
        : live.segIndex
      : live.phase === 'moving'
        ? live.nextIdx
        : live.segIndex
    : 0;
  const haltedIdx = live && live.phase === 'halted' ? live.segIndex : null;
  const nextIdx = live ? live.nextIdx : -1;
  const focusIdx = live ? (live.phase === 'halted' ? live.segIndex : live.nextIdx) : 0;

  const nextStopLabel = live
    ? route
      ? {
          name: prettyStation(route.stops[live.nextIdx]?.name ?? ''),
          code: route.stops[live.nextIdx]?.code ?? '',
        }
      : (() => {
          const st = engine.stations[train.stationIds[live.nextIdx]];
          return st ? { name: prettyStation(st[1]), code: st[0] } : null;
        })()
    : null;
  const haltStopLabel = live
    ? route
      ? live.phase === 'halted' && route.stops[live.segIndex]
        ? { name: prettyStation(route.stops[live.segIndex].name), code: route.stops[live.segIndex].code }
        : null
      : live.phase === 'halted'
        ? (() => {
            const st = engine.stations[train.stationIds[live.segIndex]];
            return st ? { name: prettyStation(st[1]), code: st[0] } : null;
          })()
        : null
    : null;

  const afterDeparture =
    live && live.dayOffset < 0
      ? `Departed ${-live.dayOffset === 1 ? 'yesterday' : `${-live.dayOffset}d ago`} · ${formatAbsMinClock(live.originDepAbsMin)} IST`
      : `Departed ${formatAbsMinClock(live?.originDepAbsMin ?? 0)} IST`;

  // Prefer NTES run-detail delay (LDEL) over the fleet report text.
  const delayMin: number | null = live?.live ? (run?.delayMin ?? live.live.delayMin ?? null) : null;
  const currentDelayMin = delayMin ?? 0;

  const findRunStop = (code: string | undefined): NtesRunStop | null => {
    if (!run || !code) return null;
    for (const s of run.stops) {
      if (s.code === code || (NTES_TO_RADAR_STATION[s.code] ?? s.code) === code) return s;
    }
    return null;
  };
  const routeNextStop = live && route ? route.stops[live.nextIdx] : null;
  const runNextStop = findRunStop(routeNextStop?.code);
  let nextArrDisplayAbsMin = live ? live.nextArrAbsMin : 0;
  if (runNextStop) {
    const fromRun =
      runNextStop.etaAbs ?? (runNextStop.staAbs != null ? runNextStop.staAbs + (runNextStop.delayArrMin ?? 0) : null);
    if (fromRun != null) nextArrDisplayAbsMin = fromRun;
  }
  const etaDisplayMin = live ? Math.max(0, nextArrDisplayAbsMin - snapshot.nowMin) : 0;
  let haltDepDisplayAbsMin = live ? live.haltDepAbsMin : null;
  if (live && route && live.phase === 'halted') {
    const runHalt = findRunStop(route.stops[live.segIndex]?.code);
    const fromRun =
      runHalt?.etdAbs ?? (runHalt?.stdAbs != null ? runHalt.stdAbs + (runHalt.delayDepMin ?? 0) : null);
    if (fromRun != null) haltDepDisplayAbsMin = fromRun;
  }
  const nextArrClock = live ? formatAbsMinClock(nextArrDisplayAbsMin) : '';
  const haltDepClock = live && haltDepDisplayAbsMin != null ? formatAbsMinClock(haltDepDisplayAbsMin) : '';
  const haltRemain = live && haltDepDisplayAbsMin != null ? haltDepDisplayAbsMin - snapshot.nowMin : 0;

  const reportStationName = live?.live
    ? live.live.eventStationName ||
      (route ? (route.stops[live.live.eventStopIdx]?.name ?? '') : '') ||
      (live ? (engine.stations[train.stationIds[live.segIndex]]?.[1] ?? '') : '')
    : '';

  const progressTotalKm = live ? live.totalKm : train.totalKm;
  const progressPercent = live ? live.progress * 100 : 0;
  const scheduledAvg = train.totalKm / (train.durationMin / 60);
  const depAbsForRun = live ? live.originDepAbsMin : nextRun ? nextRun.depAbsMin : refDay * 1440 + train.originTodMin;
  const nextRunInfo = nextRun ? describeAbsMin(nextRun.depAbsMin, refDay) : null;

  // ---------- timeline rows ----------
  const timelineRows = useMemo<TimelineRow[]>(() => {
    if (live && route) {
      const stops = route.stops;
      const runByCode = new Map<string, NtesRunStop[]>();
      if (run?.stops) {
        for (const s of run.stops) {
          const alias = NTES_TO_RADAR_STATION[s.code];
          for (const code of alias ? [s.code, alias] : [s.code]) {
            const list = runByCode.get(code);
            if (list) list.push(s);
            else runByCode.set(code, [s]);
          }
        }
      }
      const n = stops.length;
      const hits: (NtesRunStop | null)[] = new Array(n).fill(null);
      const hitDelay: number[] = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        const stop = stops[i];
        const candidates = runByCode.get(stop.code);
        if (!candidates || candidates.length === 0) continue;
        const hit = pickRunStop(
          candidates,
          live.originDepAbsMin + stop.arrOff,
          live.originDepAbsMin + stop.depOff,
        );
        hits[i] = hit;
        hitDelay[i] =
          i === 0
            ? (hit.delayDepMin ?? hit.delayArrMin ?? 0)
            : i === n - 1
              ? (hit.delayArrMin ?? hit.delayDepMin ?? 0)
              : Math.max(hit.delayArrMin ?? 0, hit.delayDepMin ?? 0);
      }
      const prevHit = new Int32Array(n).fill(-1);
      let lastHit = -1;
      for (let i = 0; i < n; i++) {
        if (hits[i]) lastHit = i;
        prevHit[i] = lastHit;
      }
      const nextHit = new Int32Array(n).fill(-1);
      let nextH = -1;
      for (let i = n - 1; i >= 0; i--) {
        if (hits[i]) nextH = i;
        nextHit[i] = nextH;
      }
      return stops.map((stop, i) => {
        const schedArr = live.originDepAbsMin + stop.arrOff;
        const schedDep = live.originDepAbsMin + stop.depOff;
        let shift = currentDelayMin;
        const p = prevHit[i];
        const q = nextHit[i];
        if (p >= 0 && q >= 0) {
          const frac = q > p ? (i - p) / (q - p) : 0;
          shift = hitDelay[p] + (hitDelay[q] - hitDelay[p]) * frac;
        } else if (p >= 0) shift = hitDelay[p];
        else if (q >= 0) shift = hitDelay[q];

        let arrAbs = schedArr + shift;
        let depAbs = schedDep + shift;
        let delay = 0;
        let platform = '';
        let hasHit = false;
        const hit = hits[i];
        if (hit) {
          hasHit = true;
          platform = hit.platform || '';
          if (i === 0) {
            const t0 = hit.etdAbs ?? hit.stdAbs ?? hit.etaAbs ?? hit.staAbs;
            const dep = t0 ?? schedDep + (hit.delayDepMin ?? hit.delayArrMin ?? shift);
            arrAbs = dep;
            depAbs = dep;
            delay = hit.delayDepMin ?? hit.delayArrMin ?? 0;
          } else if (i === n - 1) {
            const tl = hit.etaAbs ?? hit.staAbs ?? hit.etdAbs ?? hit.stdAbs;
            const arr = tl ?? schedArr + (hit.delayArrMin ?? hit.delayDepMin ?? shift);
            arrAbs = arr;
            depAbs = arr;
            delay = hit.delayArrMin ?? hit.delayDepMin ?? 0;
          } else {
            const ta = hit.etaAbs ?? hit.staAbs;
            const td = hit.etdAbs ?? hit.stdAbs;
            const da = hit.delayArrMin ?? hit.delayDepMin ?? shift;
            const dd = hit.delayDepMin ?? hit.delayArrMin ?? shift;
            arrAbs = ta ?? schedArr + da;
            depAbs = td ?? schedDep + dd;
            delay = Math.max(hit.delayArrMin ?? 0, hit.delayDepMin ?? 0);
          }
        }
        return {
          key: `${stop.code}-${i}`,
          stationIdx: stop.stationIdx,
          code: stop.code,
          name: stop.name,
          distKm: stop.distKm,
          arrAbs,
          depAbs,
          delayMin: delay,
          platform,
          hasHit,
        };
      });
    }

    // Timetable rows (offline / simulation / active timetable fallback)
    const rows: TimelineRow[] = [];
    for (let i = 0; i < train.stopCount; i++) {
      const stationIdx = train.stationIds[i];
      const st = engine.stations[stationIdx];
      if (!st) continue;
      rows.push({
        key: `${st[0]}-${i}`,
        stationIdx,
        code: st[0],
        name: st[1],
        distKm: train.cumKm[i],
        arrAbs: depAbsForRun + train.arr[i],
        depAbs: depAbsForRun + train.dep[i],
        delayMin: 0,
        platform: '',
        hasHit: false,
      });
    }
    return rows;
  }, [live, route, run?.stops, currentDelayMin, train, engine, depAbsForRun]);

  const extraKey = `${passedCount}|${nextIdx}|${haltedIdx}|${refDay}`;

  const scrollToFocus = () => {
    if (!timelineRows.length) return;
    const target = Math.min(Math.max(focusIdx, 0), timelineRows.length - 1);
    const y = Math.max(0, headerHeightRef.current + target * 54 - listHeightRef.current * 0.25);
    try {
      listRef.current?.scrollToOffset({ offset: y, animated: false });
    } catch {
      /* ignore scroll failures while list mounts */
    }
  };

  // Auto-scroll timeline to the live position / next stop when it changes.
  useEffect(() => {
    if (!timelineRows.length) return;
    const timer = setTimeout(scrollToFocus, 240);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [train.id, focusIdx, timelineRows.length]);

  useEffect(() => {
    autoScrollRef.current = true;
  }, [train.id]);

  const renderEndpoint = (idx: number, code: string, name: string, align: 'left' | 'right') => {
    const inner = (
      <>
        <Text style={[styles.endpointCode, align === 'right' && { textAlign: 'right' }]}>{code}</Text>
        <Text style={[styles.endpointName, align === 'right' && { textAlign: 'right' }]} numberOfLines={1}>
          {prettyStation(name)}
        </Text>
      </>
    );
    return idx >= 0 ? (
      <Pressable
        onPress={() => onSelectStation(idx)}
        style={({ pressed }) => [{ flex: 1, minWidth: 0 }, pressed && { opacity: 0.75 }]}
      >
        {inner}
      </Pressable>
    ) : (
      <View style={{ flex: 1, minWidth: 0 }}>{inner}</View>
    );
  };

  const renderRow = ({ item, index }: { item: TimelineRow; index: number }) => {
    const arrInfo = describeAbsMin(item.arrAbs, refDay);
    const depInfo = describeAbsMin(item.depAbs, refDay);
    const isHere = haltedIdx !== null && haltedIdx === index;
    const isNext = nextIdx === index && !isHere;
    const isPassed = index < passedCount;
    const isLast = index === timelineRows.length - 1;
    const prevDayOffset = index === 0 ? null : Math.floor(timelineRows[index - 1].arrAbs / 1440) - refDay;
    const showArrChip = index === 0 || arrInfo.dayOffset !== prevDayOffset;
    const showDepChip = depInfo.dayOffset !== arrInfo.dayOffset;
    const timeColor = isHere || isNext ? '#fff' : isPassed ? C.textFaint : C.textSoft;
    const topPassed = index > 0 && index <= passedCount;
    const bottomPassed = !isLast && index < passedCount;

    const inner = (
      <>
        <View style={styles.rail}>
          {index > 0 && <View style={[styles.railLineTop, { backgroundColor: topPassed ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.1)' }]} />}
          {!isLast && <View style={[styles.railLineBottom, { backgroundColor: bottomPassed ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.1)' }]} />}
          {isHere ? (
            <View style={[styles.railDotHere, { backgroundColor: meta.color, shadowColor: meta.color }]} />
          ) : isNext ? (
            <View style={[styles.railDotNext, { borderColor: meta.color }]} />
          ) : isPassed ? (
            <View style={styles.railDotPassed} />
          ) : (
            <View style={styles.railDot} />
          )}
        </View>

        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text
              style={[
                styles.stopName,
                isHere || isNext ? { color: '#fff', fontFamily: F.bodySemi } : isPassed ? { color: C.textDim } : null,
              ]}
              numberOfLines={1}
            >
              {prettyStation(item.name)}
            </Text>
            {isHere && <View style={styles.nowBadge}><Text style={styles.nowBadgeText}>NOW</Text></View>}
            {isNext && (
              <View style={[styles.nextBadge, { backgroundColor: `${meta.color}22` }]}>
                <Text style={[styles.nextBadgeText, { color: meta.color }]}>NEXT</Text>
              </View>
            )}
          </View>
          <View style={styles.stopMetaRow}>
            <Text style={styles.stopMeta}>{item.code}</Text>
            <Text style={styles.stopMetaFaint}>·</Text>
            <Text style={styles.stopMeta}>{fmtInt(item.distKm)} km</Text>
            {item.platform ? (
              <>
                <Text style={styles.stopMetaFaint}>·</Text>
                <View style={styles.pfChip}><Text style={styles.pfChipText}>PF {item.platform}</Text></View>
              </>
            ) : null}
          </View>
        </View>

        <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={[styles.stopTime, { color: timeColor }]}>{arrInfo.clock}</Text>
            {depInfo.clock !== arrInfo.clock && (
              <>
                <ArrowRight size={9} color={isPassed && !isHere ? 'rgba(255,255,255,0.15)' : C.textFaint} />
                <Text style={[styles.stopTime, { color: timeColor }]}>{depInfo.clock}</Text>
              </>
            )}
          </View>
          {(showArrChip || showDepChip || (item.hasHit && item.delayMin > 1)) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
              {item.hasHit && item.delayMin > 1 && (
                <View style={styles.delayChip}>
                  <Text style={styles.delayChipText}>{formatDelayMinutes(item.delayMin)}</Text>
                </View>
              )}
              {showArrChip && (
                <View style={styles.dayChip}>
                  <Text style={styles.dayChipText}>{dayChip(arrInfo)}</Text>
                </View>
              )}
              {showDepChip && (
                <View style={styles.dayChip}>
                  <Text style={styles.dayChipText}>{dayChip(depInfo)}</Text>
                </View>
              )}
            </View>
          )}
        </View>
      </>
    );

    if (item.stationIdx < 0) {
      return <View style={styles.timelineRow}>{inner}</View>;
    }
    return (
      <Pressable
        onPress={() => onSelectStation(item.stationIdx)}
        style={({ pressed }) => [styles.timelineRow, isHere && { backgroundColor: 'rgba(255,255,255,0.045)' }, pressed && { backgroundColor: 'rgba(255,255,255,0.06)' }]}
      >
        {inner}
      </Pressable>
    );
  };

  const detailCardJsx =
    isNtesLive && (run || runLoading || runError) ? (
      <View
        style={{ paddingHorizontal: 16, paddingTop: 10 }}
        onLayout={(e) => {
          headerHeightRef.current = e.nativeEvent.layout.height;
          if (autoScrollRef.current) requestAnimationFrame(scrollToFocus);
        }}
      >
        <View style={styles.detailCard}>

                {run ? (
                  <View style={{ gap: 4 }}>
                    {run.lastUpdateText ? (
                      <Text style={styles.detailUpdate} numberOfLines={2}>
                        <Text style={styles.detailUpdateLabel}>NTES </Text>
                        {run.lastUpdateText}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 }}>
                      {nextPlatform ? (
                        <Text style={styles.detailMeta}>
                          Next platform <Text style={styles.detailMetaStrong}>PF {nextPlatform}</Text>
                        </Text>
                      ) : null}
                      {run.isPtt && <Text style={{ fontFamily: F.body, fontSize: 9.5, color: 'rgba(253,230,138,0.78)' }}>Partial timetable run</Text>}
                      {run.delayMin != null && run.delayMin > 0 ? (
                        <Text style={styles.detailMeta}>
                          NTES delay <Text style={{ fontFamily: F.monoSemi, color: 'rgba(253,230,138,0.92)' }}>{formatDelayMinutes(run.delayMin)}</Text>
                        </Text>
                      ) : null}
                      {run.lastUpdateAbsMin != null ? (
                        <Text style={styles.detailMeta}>Run data {formatMinutesAgo(Math.max(0, snapshot.nowMin - run.lastUpdateAbsMin))}</Text>
                      ) : null}
                    </View>
                    {run.coachPosition ? (
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <Text style={styles.detailMeta}>Coach order</Text>
                        <Text style={styles.coachText} numberOfLines={1}>
                          {run.coachPosition}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : runLoading ? (
                  <Text style={styles.detailMeta}>Fetching NTES run details (ETAs, platforms, coach order)…</Text>
                ) : (
                  <Text style={{ fontFamily: F.body, fontSize: 10, color: 'rgba(253,230,138,0.68)' }}>
                    NTES run details unavailable{runError ? ` (${runError})` : ''}.
                  </Text>
                )}
        </View>
      </View>
    ) : null;

  const headerJsx = (
    <View>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <View style={[styles.catBadge, { borderColor: `${meta.color}55`, backgroundColor: `${meta.color}18` }]}>
            <View style={[styles.dot6, { backgroundColor: meta.color }]} />
            <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label.toUpperCase()}</Text>
          </View>
          {train.type ? (
            <View style={styles.typeBadge}>
              <Text style={styles.typeBadgeText}>{train.type.toUpperCase()}</Text>
            </View>
          ) : null}
          <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {live && (
              <Pressable
                onPress={onToggleFollow}
                accessibilityState={{ selected: follow }}
                style={({ pressed }) => [styles.followBtn, follow && styles.followBtnOn, pressed && { opacity: 0.8 }]}
              >
                <Compass size={13} color={follow ? '#f5d0fe' : C.textMid} />
                <Text style={[styles.followText, follow && { color: '#f5d0fe' }]}>{follow ? 'Following' : 'Follow'}</Text>
              </Pressable>
            )}
            <Pressable onPress={onClose} accessibilityLabel="Close train details" style={styles.closeBtn}>
              <X size={16} color={C.textMid} />
            </Pressable>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7, marginTop: 8 }}>
          <Text style={styles.trainId}>{train.id}</Text>
          <Text style={styles.trainName} numberOfLines={2}>
            {headerName}
          </Text>
        </View>

        <View style={styles.routeBox}>
          {renderEndpoint(headerSrcIdx, headerSrcCode, headerSrcName, 'left')}
          <View style={styles.routeMid}>
            <View style={styles.routeLine} />
            <TrainFront size={14} color={meta.color} />
            <View style={styles.routeLine} />
          </View>
          {renderEndpoint(headerDstIdx, headerDstCode, headerDstName, 'right')}
        </View>
      </View>

      {/* Live / not-running card */}
      <View style={{ paddingHorizontal: 16, gap: 10 }}>
        {live ? (
          <View style={[styles.liveCard, { borderColor: isNtesLive ? 'rgba(52,211,153,0.22)' : 'rgba(251,191,36,0.18)', backgroundColor: isNtesLive ? 'rgba(52,211,153,0.065)' : 'rgba(251,191,36,0.045)' }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <View style={[styles.dot7, { backgroundColor: isNtesLive ? C.emerald : C.amber }]} />
              <Text style={[styles.liveLabel, { color: isNtesLive ? '#6ee7b7' : 'rgba(253,230,138,0.88)' }]}>
                {isNtesLive
                  ? live.phase === 'moving'
                    ? 'RUNNING · EN ROUTE'
                    : 'RUNNING · HALTED'
                  : live.phase === 'moving'
                    ? simulated
                      ? 'TIMETABLE SIMULATION · EN ROUTE'
                      : 'TIMETABLE ESTIMATE · EN ROUTE'
                    : simulated
                      ? 'TIMETABLE SIMULATION · HALTED'
                      : 'TIMETABLE ESTIMATE · HALTED'}
              </Text>
              {isNtesLive && (
                <View style={styles.ntesBadge}>
                  <Radio size={9} color="#a7f3d0" />
                  <Text style={[styles.badgeText, { color: '#a7f3d0' }]}>NTES LIVE</Text>
                </View>
              )}
              {isGps && (
                <View style={styles.gpsBadge}>
                  <Crosshair size={9} color="#bae6fd" />
                  <Text style={[styles.badgeText, { color: '#bae6fd' }]}>GPS · YOUR DEVICE</Text>
                </View>
              )}
              {isNtesLive && delayMin != null && (
                <View style={[styles.delayBadge, delayMin > 5 ? styles.delayBadgeLate : styles.delayBadgeOn]}>
                  <Text style={[styles.badgeText, { color: delayMin > 5 ? '#fde68a' : '#a7f3d0' }]}>
                    {delayMin > 0 ? `${formatDelayMinutes(delayMin)} LATE` : 'ON TIME'}
                  </Text>
                </View>
              )}
              <Text style={styles.departedText}>{afterDeparture}</Text>
            </View>

            <Text style={styles.nextStopLine}>
              {live.phase === 'moving' && nextStopLabel ? (
                <>
                  Next stop <Text style={styles.boldWhite}>{nextStopLabel.name}</Text>{' '}
                  <Text style={styles.monoDim}>{nextStopLabel.code}</Text> · arrives{' '}
                  <Text style={styles.monoWhite}>{nextArrClock} IST</Text>{' '}
                  <Text style={{ color: isNtesLive ? '#6ee7b7' : 'rgba(253,230,138,0.85)', fontFamily: F.bodyMedium }}>
                    ({formatEta(etaDisplayMin)})
                  </Text>
                </>
              ) : haltStopLabel ? (
                <>
                  Standing at <Text style={styles.boldWhite}>{haltStopLabel.name}</Text>{' '}
                  <Text style={styles.monoDim}>{haltStopLabel.code}</Text> · {isNtesLive ? 'expected departure' : 'departs'}{' '}
                  <Text style={styles.monoWhite}>{haltDepClock} IST</Text>{' '}
                  <Text style={{ color: isNtesLive ? '#6ee7b7' : 'rgba(253,230,138,0.85)', fontFamily: F.bodyMedium }}>
                    {haltRemain > 0.5 ? `(${formatEta(haltRemain)})` : '(any moment)'}
                  </Text>
                </>
              ) : null}
            </Text>

            {live.live && (
              <View style={styles.lastReportRow}>
                <Radio size={11} color="rgba(110,231,183,0.75)" style={{ marginTop: 2 }} />
                <Text style={styles.lastReportText}>
                  NTES last report: {live.live.event === 'DR' ? 'departed' : 'arrived at'}{' '}
                  <Text style={{ color: C.textSoft, fontFamily: F.bodyMedium }}>{prettyStation(reportStationName)}</Text>{' '}
                  <Text style={{ fontFamily: F.mono, color: C.textDim }}>{live.live.eventCode}</Text> at{' '}
                  <Text style={{ fontFamily: F.mono, color: C.textSoft }}>
                    {formatAbsMinClock(live.live.eventAbsMin)} IST
                  </Text>{' '}
                  · {formatMinutesAgo(live.live.reportAgeMin)}
                </Text>
              </View>
            )}
            {live.live?.excp ? (
              <View style={styles.excpBox}>
                <Text style={styles.excpText}>NTES note: {live.live.excp}</Text>
              </View>
            ) : null}
          </View>
        ) : nextRun && nextRunInfo ? (
          <View style={styles.notRunningCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Moon size={14} color="rgba(253,230,138,0.85)" />
              <Text style={[styles.liveLabel, { color: 'rgba(253,230,138,0.88)' }]}>NOT RUNNING RIGHT NOW</Text>
            </View>
            {isLiveSnapshot && (
              <Text style={styles.notRunningNote}>
                NTES does not report this train as running. The next departure below is from the published timetable
                dataset.
              </Text>
            )}
            <Text style={styles.nextStopLine}>
              Next scheduled departure <Text style={styles.boldWhite}>{nextRunInfo.dayLabel.toLowerCase()}</Text> at{' '}
              <Text style={styles.monoWhite}>{nextRunInfo.clock} IST</Text> from{' '}
              <Text style={styles.boldWhite}>{prettyStation(origin[1])}</Text>{' '}
              <Text style={{ color: 'rgba(253,230,138,0.9)', fontFamily: F.bodyMedium }}>
                ({formatEta(nextRun.minutesUntil)})
              </Text>
            </Text>
          </View>
        ) : isLiveSnapshot ? (
          <View style={styles.notRunningCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Moon size={14} color="rgba(253,230,138,0.85)" />
              <Text style={[styles.liveLabel, { color: 'rgba(253,230,138,0.88)' }]}>NOT RUNNING RIGHT NOW</Text>
            </View>
            <Text style={styles.notRunningNote}>
              NTES does not report this train as running, and no future timetable departure was found.
            </Text>
          </View>
        ) : null}

        {/* Device GPS row */}
        {live && (
          <View style={[styles.gpsRow, isGps && { borderColor: 'rgba(56,189,248,0.28)', backgroundColor: 'rgba(56,189,248,0.06)' }]}>
            <Crosshair size={16} color={isGps ? C.sky : C.textDim} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.gpsRowTitle, isGps && { color: '#bae6fd' }]}>
                {isGps
                  ? 'DEVICE GPS ACTIVE'
                  : gpsActive && deviceLocation.status === 'requesting'
                    ? 'WAITING FOR DEVICE GPS…'
                    : 'USE DEVICE GPS FOR THIS TRAIN'}
              </Text>
              <Text
                style={[
                  styles.gpsRowText,
                  gpsActive && deviceLocation.error && !isGps && { color: 'rgba(253,230,138,0.75)' },
                ]}
              >
                {isGps && gpsInfo
                  ? `±${Math.round(gpsInfo.accuracyM)} m · ${
                      gpsInfo.offRouteKm < 1
                        ? `${Math.round(gpsInfo.offRouteKm * 1000)} m`
                        : `${gpsInfo.offRouteKm.toFixed(1)} km`
                    } from route · only visible on this device`
                  : gpsActive && deviceLocation.status === 'requesting'
                    ? 'Allow location access in your browser/device to use this device as the train’s live position.'
                    : gpsActive && deviceLocation.error
                      ? deviceLocation.error
                      : 'Only while travelling on this train. Your location never leaves this device.'}
              </Text>
            </View>
            <Pressable
              onPress={onToggleGps}
              style={({ pressed }) => [
                styles.gpsToggleBtn,
                gpsActive && { borderColor: 'rgba(56,189,248,0.38)', backgroundColor: 'rgba(56,189,248,0.15)' },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.gpsToggleText, gpsActive && { color: '#e0f2fe' }]}>
                {gpsActive ? 'Stop' : 'Use GPS'}
              </Text>
            </Pressable>
          </View>
        )}

        {/* Stats + detail + progress */}
        {live ? (
          <>
            <View style={styles.statsRow}>
              <Stat
                label="Speed"
                value={Math.round(live.speedKmh).toString()}
                unit="km/h"
                sub={live.phase === 'halted' ? 'at platform' : isGps ? 'device GPS' : isNtesLive ? 'avg leg speed' : 'sched. avg'}
              />
              <View style={styles.statDivider} />
              <Stat
                label="Next stop in"
                value={etaShort(etaDisplayMin)}
                sub={
                  live.phase === 'moving' && nextStopLabel
                    ? `${nextStopLabel.code} · ${nextArrClock}`
                    : haltStopLabel
                      ? `dep ${haltDepClock}`
                      : '—'
                }
              />
              <View style={styles.statDivider} />
              <Stat label="Covered" value={fmtInt(live.coveredKm)} unit="km" sub={`of ${fmtInt(progressTotalKm)} km`} />
            </View>

            <View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 }}>
                <Text style={styles.progressLabel}>Journey progress</Text>
                <Text style={styles.progressValue}>{Math.round(progressPercent)}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(1.5, progressPercent)}%`,
                      backgroundColor: meta.color,
                      shadowColor: meta.color,
                    },
                  ]}
                />
              </View>
            </View>
          </>
        ) : (
          <View style={styles.statsRow}>
            <Stat label="Duration" value={formatDuration(train.durationMin)} sub="scheduled journey" />
            <View style={styles.statDivider} />
            <Stat label="Distance" value={fmtInt(train.totalKm)} unit="km" sub={`${train.stopCount} stops`} />
            <View style={styles.statDivider} />
            <Stat label="Avg speed" value={Math.round(scheduledAvg).toString()} unit="km/h" sub="incl. halts" />
          </View>
        )}
      </View>

      <View style={styles.timelineHeader}>
        {isLiveSnapshot ? (
          <>
            <Radio size={11} color="rgba(110,231,183,0.85)" />
            <Text style={styles.timelineHeaderText} numberOfLines={1}>
              {route?.source === 'radar'
                ? `LIVE · ${route.stops.length} ROUTE STOPS · TIMETABLE FALLBACK`
                : `NTES LIVE · ${route ? route.stops.length : train.stopCount} STOPS${
                    run ? ` · ${run.stops.length} HALTS` : runLoading ? ' · LOADING…' : ''
                  }`}
            </Text>
          </>
        ) : (
          <Text style={styles.timelineHeaderText} numberOfLines={1}>
            TIMETABLE · {train.stopCount} STOPS
          </Text>
        )}
        <Text style={styles.timelineIst}>{isLiveSnapshot ? 'EXPECTED · IST' : 'ARR → DEP · IST'}</Text>
      </View>
    </View>
  );

  const footerJsx = (
    <View
      style={[
        styles.footNote,
        isLiveSnapshot
          ? { borderColor: 'rgba(52,211,153,0.16)', backgroundColor: 'rgba(52,211,153,0.04)' }
          : { borderColor: 'rgba(251,191,36,0.16)', backgroundColor: 'rgba(251,191,36,0.05)' },
      ]}
    >
      <Info size={12} color={isLiveSnapshot ? 'rgba(110,231,183,0.75)' : 'rgba(253,230,138,0.7)'} style={{ marginTop: 2 }} />
      <Text style={[styles.footNoteText, { color: isLiveSnapshot ? 'rgba(209,250,229,0.62)' : 'rgba(254,243,199,0.58)' }]}>
        {isLiveSnapshot
          ? `${
              isGps && gpsInfo ? `Marker position is using this device's GPS fix (±${Math.round(gpsInfo.accuracyM)} m, visible only to you). ` : ''
            }Verified live status from Indian Railways NTES (CRIS). Positions & speeds are interpolated from the last reported NTES station event along the train's current NTES timetable leg — NTES does not publish GPS. ${
              run
                ? 'NTES halts show NTES actuals/estimates; other route points show the NTES schedule shifted by the current delay.'
                : runLoading
                  ? 'Loading NTES stop-level times…'
                  : 'Stop-level NTES times are unavailable right now; showing the current NTES schedule shifted by any reported delay.'
            }${route?.source === 'radar' ? ' NTES schedule unavailable for this train; using route-verified timetable fallback.' : ''}${
              runError ? ` Detail refresh failed (${runError}).` : ''
            }`
          : simulated
            ? 'Time-travel simulation: positions, speeds and ETAs are replayed from the published open timetable dataset — not live running status.'
            : 'Timetable estimate: live NTES data is not available right now. Positions, speeds and ETAs are interpolated from the open timetable dataset — real running may differ.'}
      </Text>
    </View>
  );

  return (
    <View
      style={[
        styles.panel,
        desktop ? styles.desktop : [styles.mobile, { paddingBottom: insets.bottom, height: '80%' }],
      ]}
    >
      {!desktop && (
        <View style={styles.handleWrap}>
          <View style={styles.handle} />
        </View>
      )}
      <View style={{ flexShrink: 0 }}>{headerJsx}</View>
      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        data={timelineRows}
        keyExtractor={(r) => r.key}
        renderItem={renderRow}
        extraData={extraKey}
        ListHeaderComponent={detailCardJsx ?? undefined}
        ListFooterComponent={footerJsx}
        initialNumToRender={28}
        maxToRenderPerBatch={32}
        windowSize={9}
        keyboardShouldPersistTaps="handled"
        onLayout={(e) => {
          listHeightRef.current = e.nativeEvent.layout.height;
        }}
        onScrollBeginDrag={() => {
          autoScrollRef.current = false;
        }}
        onMomentumScrollBegin={() => {
          autoScrollRef.current = false;
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    zIndex: 40,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
    overflow: 'hidden',
    ...glassShadow,
  },
  desktop: { right: 16, top: 86, bottom: 12, width: 406 },
  mobile: {
    left: 0,
    right: 0,
    bottom: 0,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  handleWrap: { alignItems: 'center', paddingTop: 8, paddingBottom: 2 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)' },
  header: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  catBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  dot6: { width: 6, height: 6, borderRadius: 3 },
  dot7: { width: 7, height: 7, borderRadius: 4 },
  badgeText: { fontFamily: F.bodyBold, fontSize: 8.5, letterSpacing: 1, textTransform: 'uppercase' },
  typeBadge: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  typeBadgeText: { fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 0.9, color: C.textMid },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    ...hoverPointer,
  },
  followBtnOn: {
    borderColor: 'rgba(232,121,249,0.45)',
    backgroundColor: 'rgba(232,121,249,0.16)',
  },
  followText: { fontFamily: F.bodySemi, fontSize: 10.5, color: C.textMid },
  closeBtn: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  trainId: { fontFamily: F.monoSemi, fontSize: 13, color: 'rgba(245,208,254,0.9)' },
  trainName: { flex: 1, fontFamily: F.displaySemi, fontSize: 20, color: '#fff', lineHeight: 24 },
  routeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 9,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.card,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  endpointCode: { fontFamily: F.monoSemi, fontSize: 12, color: 'rgba(255,255,255,0.86)' },
  endpointName: { fontFamily: F.body, fontSize: 10.5, color: C.textMid, marginTop: 3 },
  routeMid: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  routeLine: { width: 16, height: 1, backgroundColor: C.borderStrong },
  liveCard: { borderRadius: 14, borderWidth: 1, padding: 11 },
  liveLabel: { fontFamily: F.bodyBold, fontSize: 9, letterSpacing: 1.25 },
  ntesBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.28)',
    backgroundColor: 'rgba(52,211,153,0.1)',
    borderRadius: 5,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  gpsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.32)',
    backgroundColor: 'rgba(56,189,248,0.1)',
    borderRadius: 5,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  delayBadge: { borderWidth: 1, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2 },
  delayBadgeLate: { borderColor: 'rgba(251,191,36,0.32)', backgroundColor: 'rgba(251,191,36,0.1)' },
  delayBadgeOn: { borderColor: 'rgba(52,211,153,0.28)', backgroundColor: 'rgba(52,211,153,0.1)' },
  departedText: { marginLeft: 'auto', fontFamily: F.mono, fontSize: 9, color: C.textDim },
  nextStopLine: { fontFamily: F.body, fontSize: 12.5, lineHeight: 19, color: C.textSoft, marginTop: 8 },
  boldWhite: { fontFamily: F.bodySemi, color: '#fff' },
  monoWhite: { fontFamily: F.monoSemi, fontSize: 11.5, color: 'rgba(255,255,255,0.88)' },
  monoDim: { fontFamily: F.mono, fontSize: 10.5, color: C.textMid },
  lastReportRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 9,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(52,211,153,0.12)',
  },
  lastReportText: { flex: 1, fontFamily: F.body, fontSize: 10, lineHeight: 15, color: C.textMid },
  excpBox: {
    marginTop: 7,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.22)',
    backgroundColor: 'rgba(251,191,36,0.06)',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  excpText: { fontFamily: F.body, fontSize: 9.5, lineHeight: 13.5, color: 'rgba(254,243,199,0.78)' },
  notRunningCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    padding: 11,
  },
  notRunningNote: { fontFamily: F.body, fontSize: 10.5, lineHeight: 15.5, color: C.textMid, marginTop: 6 },
  gpsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.card,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  gpsRowTitle: { fontFamily: F.bodyBold, fontSize: 9, letterSpacing: 1.1, color: C.textMid },
  gpsRowText: { fontFamily: F.body, fontSize: 9.5, lineHeight: 14, color: C.textMid, marginTop: 2 },
  gpsToggleBtn: {
    height: 29,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsToggleText: { fontFamily: F.bodySemi, fontSize: 10, color: C.textMid },
  statsRow: {
    flexDirection: 'row',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.card,
    paddingVertical: 9,
  },
  stat: { flex: 1, paddingHorizontal: 11, minWidth: 0 },
  statDivider: { width: 1, backgroundColor: C.borderSoft },
  statLabel: { fontFamily: F.bodySemi, fontSize: 7.5, letterSpacing: 1.2, color: C.textDim },
  statValue: { fontFamily: F.monoSemi, fontSize: 15, color: '#fff' },
  statUnit: { fontFamily: F.body, fontSize: 8.5, color: C.textDim },
  statSub: { fontFamily: F.body, fontSize: 8.5, color: C.textDim, marginTop: 3 },
  detailCard: { borderRadius: 13, borderWidth: 1, borderColor: C.borderSoft, backgroundColor: C.card, paddingHorizontal: 11, paddingVertical: 8 },
  detailUpdate: { fontFamily: F.body, fontSize: 9.5, lineHeight: 14.5, color: C.textSoft },
  detailUpdateLabel: { fontFamily: F.bodyBold, fontSize: 8.5, letterSpacing: 1, color: C.textDim },
  detailMeta: { fontFamily: F.body, fontSize: 9.5, color: C.textDim },
  detailMetaStrong: { fontFamily: F.monoSemi, fontSize: 10.5, color: 'rgba(255,255,255,0.88)' },
  coachText: { flex: 1, fontFamily: F.mono, fontSize: 8.5, color: C.textMid },
  progressLabel: { fontFamily: F.body, fontSize: 10, color: C.textDim },
  progressValue: { fontFamily: F.monoSemi, fontSize: 10.5, color: 'rgba(255,255,255,0.82)' },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  timelineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: 'rgba(11,16,29,0.85)',
  },
  timelineHeaderText: { flex: 1, fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 1.35, color: C.textDim },
  timelineIst: { fontFamily: F.bodyMedium, fontSize: 8.5, letterSpacing: 1, color: C.textFaint },
  timelineRow: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    ...hoverPointer,
  },
  rail: { width: 14, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  railLineTop: { position: 'absolute', top: 0, height: '48%', width: 1 },
  railLineBottom: { position: 'absolute', bottom: 0, height: '48%', width: 1 },
  railDotHere: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#0a0f1c' },
  railDotNext: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, backgroundColor: '#0a0f1c' },
  railDotPassed: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.4)' },
  railDot: { width: 6, height: 6, borderRadius: 3, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', backgroundColor: '#0a0f1c' },
  stopName: { fontFamily: F.bodyMedium, fontSize: 12.5, color: 'rgba(255,255,255,0.82)', flexShrink: 1 },
  nowBadge: { backgroundColor: 'rgba(52,211,153,0.16)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  nowBadgeText: { fontFamily: F.bodyBold, fontSize: 7.5, letterSpacing: 0.8, color: '#6ee7b7' },
  nextBadge: { borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  nextBadgeText: { fontFamily: F.bodyBold, fontSize: 7.5, letterSpacing: 0.8 },
  stopMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  stopMeta: { fontFamily: F.mono, fontSize: 9.5, color: C.textDim },
  stopMetaFaint: { fontFamily: F.body, fontSize: 9.5, color: C.textFaint },
  pfChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  pfChipText: { fontFamily: F.monoSemi, fontSize: 8, color: C.textMid },
  stopTime: { fontFamily: F.monoSemi, fontSize: 11.5 },
  delayChip: { borderWidth: 1, borderColor: 'rgba(251,191,36,0.28)', backgroundColor: 'rgba(251,191,36,0.1)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  delayChipText: { fontFamily: F.monoSemi, fontSize: 8, color: 'rgba(253,230,138,0.92)' },
  dayChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  dayChipText: { fontFamily: F.bodySemi, fontSize: 7.5, letterSpacing: 0.6, color: C.textMid, textTransform: 'uppercase' },
  footNote: {
    flexDirection: 'row',
    gap: 7,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 16,
    borderRadius: 12,
    borderWidth: 1,
    padding: 9,
  },
  footNoteText: { flex: 1, fontFamily: F.body, fontSize: 9.5, lineHeight: 15 },
});

import { useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarClock, Info, MapPin, Radio, X } from 'lucide-react-native';
import { CATEGORIES } from '../core/categories';
import type { RadarEngine, Snapshot } from '../core/engine';
import {
  DAY_MS,
  describeAbsMin,
  formatDelayMinutes,
  formatEta,
  formatMinutesAgo,
  prettyStation,
} from '../core/format';
import type { StationBoardLiveEntry } from '../core/types';
import { useStationBoard } from '../hooks';
import { C, F, glassShadow } from '../theme';

interface StationPanelProps {
  engine: RadarEngine;
  stationIdx: number;
  snapshot: Snapshot;
  simulated: boolean;
  desktop: boolean;
  onClose: () => void;
  onSelectTrain: (trainId: string) => void;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });

function StatusPill({ state }: { state: 'at' | 'arriving' | 'upcoming' | 'due' | 'cancelled' }) {
  const map = {
    at: { label: 'AT PLATFORM', color: '#f5d0fe', border: 'rgba(232,121,249,0.3)', bg: 'rgba(232,121,249,0.12)', dot: C.fuchsia },
    arriving: { label: 'ARRIVING', color: '#6ee7b7', border: 'rgba(52,211,153,0.25)', bg: 'rgba(52,211,153,0.1)', dot: C.emerald },
    upcoming: { label: 'UPCOMING', color: C.textMid, border: C.border, bg: C.panelSoft, dot: null },
    due: { label: 'DUE', color: C.textMid, border: C.border, bg: C.panelSoft, dot: null },
    cancelled: { label: 'CANCELLED', color: '#fecdd3', border: 'rgba(251,113,133,0.3)', bg: 'rgba(251,113,133,0.1)', dot: C.rose },
  }[state];
  return (
    <View style={[styles.pill, { borderColor: map.border, backgroundColor: map.bg }]}>
      {map.dot && <View style={[styles.pillDot, { backgroundColor: map.dot }]} />}
      <Text style={[styles.pillText, { color: map.color }]}>{map.label}</Text>
    </View>
  );
}

export function StationPanel({
  engine,
  stationIdx,
  snapshot,
  simulated,
  desktop,
  onClose,
  onSelectTrain,
}: StationPanelProps) {
  const insets = useSafeAreaInsets();
  const station = engine.stations[stationIdx];
  const refDay = snapshot.dayIndex;
  const isLiveMode = snapshot.mode === 'live';

  const { data: liveBoard, loading: liveLoading, error: liveError } = useStationBoard(
    station ? station[0] : null,
    station ? station[1] : undefined,
    4,
    isLiveMode,
    45_000,
  );

  const todayBoard = useMemo(
    () => engine.stationBoard(stationIdx, snapshot.nowMs, 30),
    [engine, stationIdx, snapshot.nowMs],
  );
  const tomorrowBoard = useMemo(
    () => (todayBoard.length === 0 ? engine.stationBoard(stationIdx, snapshot.nowMs + DAY_MS, 8) : []),
    [engine, stationIdx, snapshot.nowMs, todayBoard.length],
  );

  if (!station) return null;

  const tomorrowMode = todayBoard.length === 0 && tomorrowBoard.length > 0;
  const timetableEntries = todayBoard.length ? todayBoard : tomorrowBoard;
  const liveOk = isLiveMode && liveBoard?.ok === true && Array.isArray(liveBoard.entries);
  const livePending = isLiveMode && !liveOk && (liveLoading || (liveBoard === null && !liveError));
  const nowMin = snapshot.nowMin;

  let liveEntries: StationBoardLiveEntry[] = [];
  const liveTotal = liveOk && liveBoard?.entries ? liveBoard.entries.length : 0;
  if (liveOk && liveBoard?.entries) {
    liveEntries = liveBoard.entries.filter((e) => {
      if (e.departed) return false;
      if (e.cancelled) return (e.etaAbs ?? e.etdAbs ?? 0) >= nowMin - 30;
      if (e.isDest && e.arrived) return false;
      if (e.isDest && e.etaAbs != null && nowMin - e.etaAbs > 20) return false;
      const etd = e.etdAbs ?? e.etaAbs ?? 0;
      if (etd < nowMin - 10 && !(e.arrived && !e.departed)) return false;
      return true;
    });
    liveEntries = liveEntries.slice(0, 80);
  }

  const boardHours = liveBoard?.hours ?? 4;
  const liveUpdatedAgo =
    liveBoard?.fetchedAt != null ? formatMinutesAgo(Math.max(0, (snapshot.nowMs - liveBoard.fetchedAt) / 60_000)) : null;
  const boardError = liveError || (liveBoard && !liveBoard.ok ? liveBoard.error : null) || null;

  return (
    <View
      style={[
        styles.panel,
        desktop ? styles.desktop : [styles.mobile, { paddingBottom: insets.bottom }],
      ]}
    >
      {!desktop && (
        <View style={styles.handleWrap}>
          <View style={styles.handle} />
        </View>
      )}

      <View style={styles.header}>
        <View style={styles.chipRow}>
          <View style={[styles.chip, { borderColor: 'rgba(232,121,249,0.3)', backgroundColor: 'rgba(232,121,249,0.1)' }]}>
            <MapPin size={11} color="#f5d0fe" />
            <Text style={[styles.chipText, { color: '#f5d0fe' }]}>STATION BOARD</Text>
          </View>
          {isLiveMode ? (
            liveOk ? (
              <View style={[styles.chip, { borderColor: 'rgba(52,211,153,0.28)', backgroundColor: 'rgba(52,211,153,0.1)' }]}>
                <Radio size={10} color="#6ee7b7" />
                <Text style={[styles.chipText, { color: '#6ee7b7' }]}>NTES LIVE</Text>
              </View>
            ) : livePending ? (
              <View style={[styles.chip, { borderColor: 'rgba(56,189,248,0.28)', backgroundColor: 'rgba(56,189,248,0.1)' }]}>
                <Text style={[styles.chipText, { color: '#bae6fd' }]}>SYNCING NTES</Text>
              </View>
            ) : (
              <View style={[styles.chip, { borderColor: 'rgba(251,191,36,0.25)', backgroundColor: 'rgba(251,191,36,0.1)' }]}>
                <Text style={[styles.chipText, { color: '#fde68a' }]}>TIMETABLE FALLBACK</Text>
              </View>
            )
          ) : (
            <View style={[styles.chip, { borderColor: 'rgba(251,191,36,0.25)', backgroundColor: 'rgba(251,191,36,0.1)' }]}>
              <Text style={[styles.chipText, { color: '#fde68a' }]}>
                {simulated ? 'TIMETABLE SIM' : 'TIMETABLE ESTIMATE'}
              </Text>
            </View>
          )}
          <Pressable onPress={onClose} accessibilityLabel="Close station board" style={styles.closeBtn}>
            <X size={16} color={C.textMid} />
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 10 }}>
          <View style={styles.codeChip}>
            <Text style={styles.codeChipText}>{station[0]}</Text>
          </View>
          <Text style={styles.stationName} numberOfLines={1}>
            {prettyStation(station[1])}
          </Text>
        </View>

        <View style={styles.metaRow}>
          {station[4] ? <Text style={styles.metaText}>{station[4]}</Text> : null}
          {station[5] ? (
            <View style={styles.zoneChip}>
              <Text style={styles.zoneText}>{station[5]}</Text>
            </View>
          ) : null}
          <Text style={styles.metaText}>Indian Railways</Text>
          <Text style={styles.metaCount}>
            {liveOk
              ? `${liveEntries.length}${liveTotal > liveEntries.length ? ` of ${liveTotal}` : ''} shown`
              : `${timetableEntries.length} listed`}
          </Text>
        </View>
      </View>

      <View style={styles.listHeader}>
        {liveOk ? (
          <>
            <Radio size={11} color="rgba(110,231,183,0.85)" />
            <Text style={styles.listHeaderText} numberOfLines={1}>
              NTES LIVE BOARD · NEXT {boardHours}H
            </Text>
          </>
        ) : livePending ? (
          <>
            <Radio size={11} color="rgba(125,211,252,0.85)" />
            <Text style={styles.listHeaderText} numberOfLines={1}>
              FETCHING LIVE NTES BOARD…
            </Text>
          </>
        ) : (
          <>
            <CalendarClock size={11} color="rgba(232,121,249,0.75)" />
            <Text style={styles.listHeaderText} numberOfLines={1}>
              {isLiveMode
                ? 'TIMETABLE FALLBACK'
                : tomorrowMode
                  ? 'NOTHING MORE TODAY · FIRST TRAINS TOMORROW'
                  : 'UPCOMING ARRIVALS & DEPARTURES'}
            </Text>
          </>
        )}
        <Text style={styles.istLabel}>IST</Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingVertical: 6 }}>
        {livePending ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Fetching live NTES board…</Text>
            <Text style={styles.emptySub}>
              Asking Indian Railways for trains at {prettyStation(station[1])} in the next {boardHours} hours.
            </Text>
          </View>
        ) : liveOk ? (
          liveEntries.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No upcoming trains reported</Text>
              <Text style={styles.emptySub}>
                NTES lists no further arrivals or departures at this station in the next {boardHours} hours.
              </Text>
            </View>
          ) : (
            liveEntries.map((e) => {
              const radarTrain = engine.byId.get(e.trainNo) ?? null;
              const meta = radarTrain ? CATEGORIES[radarTrain.cat] ?? CATEGORIES[3] : null;
              const color = meta?.color ?? '#94a3b8';
              const mainAbs = e.etaAbs ?? e.etdAbs ?? 0;
              const mainInfo = describeAbsMin(mainAbs, refDay);
              const depInfo =
                e.etdAbs != null && e.etaAbs != null && Math.round(e.etdAbs) !== Math.round(e.etaAbs)
                  ? describeAbsMin(e.etdAbs, refDay)
                  : null;
              const etaToArr = mainAbs - nowMin;
              const delayMin = e.isSource
                ? e.delayDepMin
                : e.isDest
                  ? e.delayArrMin
                  : Math.max(e.delayArrMin ?? 0, e.delayDepMin ?? 0);
              const delay = delayMin ?? 0;
              const atStation =
                !e.cancelled &&
                !e.departed &&
                (e.arrived ||
                  (e.etaAbs != null &&
                    e.etdAbs != null &&
                    nowMin >= e.etaAbs &&
                    nowMin < e.etdAbs &&
                    !e.isSource));
              const arriving = !e.cancelled && !atStation && etaToArr > 0 && etaToArr <= 15;
              const due = !e.cancelled && !atStation && etaToArr <= 0;
              const routeLabel = meta?.label ?? (e.typeDesc || e.trainType || 'Train');
              const state = e.cancelled ? 'cancelled' : atStation ? 'at' : arriving ? 'arriving' : due ? 'due' : 'upcoming';

              const content = (
                <>
                  <View style={{ width: 50, alignItems: 'flex-end' }}>
                    <Text style={[styles.rowTime, e.cancelled && { color: C.textDim, textDecorationLine: 'line-through' }]}>
                      {mainInfo.clock}
                    </Text>
                    {mainInfo.dayOffset !== 0 ? (
                      <View style={styles.dayChip}>
                        <Text style={styles.dayChipText}>
                          {mainInfo.dayOffset === 1 ? 'Tomorrow' : mainInfo.dayOffset === -1 ? 'Yesterday' : `+${mainInfo.dayOffset}d`}
                        </Text>
                      </View>
                    ) : atStation && depInfo ? (
                      <Text style={styles.rowSub}>dep {depInfo.clock}</Text>
                    ) : (
                      <Text style={[styles.rowSub, arriving && { color: 'rgba(110,231,183,0.85)' }]}>
                        {e.cancelled ? '—' : formatEta(etaToArr)}
                      </Text>
                    )}
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View style={[styles.rowDot, { backgroundColor: color }]} />
                      <Text style={styles.rowId}>{e.trainNo}</Text>
                      <Text
                        style={[styles.rowName, e.cancelled && { color: C.textDim, textDecorationLine: 'line-through' }]}
                        numberOfLines={1}
                      >
                        {e.trainName}
                      </Text>
                    </View>
                    <View style={styles.rowMeta}>
                      <Text style={styles.rowMetaMono}>{e.source}</Text>
                      <Text style={styles.rowMetaFaint}>→</Text>
                      <Text style={styles.rowMetaMono}>{e.dest}</Text>
                      <Text style={styles.rowMetaFaint}>·</Text>
                      <Text style={styles.rowMetaText} numberOfLines={1}>
                        {routeLabel}
                        {!radarTrain ? ' · NTES only' : ''}
                      </Text>
                    </View>
                  </View>

                  <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                    <StatusPill state={state} />
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 5 }}>
                      {e.platform ? (
                        <View style={styles.smallChip}>
                          <Text style={styles.smallChipText}>PF {e.platform}</Text>
                        </View>
                      ) : null}
                      {delay > 0 && !e.cancelled ? (
                        <View style={[styles.smallChip, { borderColor: 'rgba(251,191,36,0.28)', backgroundColor: 'rgba(251,191,36,0.1)' }]}>
                          <Text style={[styles.smallChipText, { color: 'rgba(253,230,138,0.95)' }]}>
                            {formatDelayMinutes(delay)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </>
              );

              return (
                <Pressable
                  key={`${e.trainNo}-${e.startDate}-${e.etaAbs ?? e.etdAbs}`}
                  disabled={!radarTrain}
                  onPress={() => radarTrain && onSelectTrain(e.trainNo)}
                  style={({ pressed }) => [styles.row, pressed && radarTrain && { backgroundColor: 'rgba(255,255,255,0.05)' }]}
                >
                  {content}
                </Pressable>
              );
            })
          )
        ) : timetableEntries.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No trains scheduled here</Text>
            <Text style={styles.emptySub}>There is no timetable service at this station in the loaded data.</Text>
          </View>
        ) : (
          timetableEntries.map((e) => {
            const arrInfo = describeAbsMin(e.arrivalAbsMin, refDay);
            const depInfo = describeAbsMin(e.departureAbsMin, refDay);
            const etaToArr = e.arrivalAbsMin - snapshot.nowMin;
            const depRemain = e.departureAbsMin - snapshot.nowMin;
            const meta = CATEGORIES[e.train.cat] ?? CATEGORIES[3];
            const srcCode = engine.stations[e.train.sourceStation][0];
            const dstCode = engine.stations[e.train.destStation][0];
            return (
              <Pressable
                key={`${e.train.id}-${e.stopIdx}-${e.arrivalAbsMin}`}
                onPress={() => onSelectTrain(e.train.id)}
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: 'rgba(255,255,255,0.05)' }]}
              >
                <View style={{ width: 44, alignItems: 'flex-end' }}>
                  <Text style={styles.rowTime}>{arrInfo.clock}</Text>
                  {arrInfo.dayOffset !== 0 ? (
                    <View style={styles.dayChip}>
                      <Text style={styles.dayChipText}>
                        {arrInfo.dayOffset === 1 ? 'Tomorrow' : `+${arrInfo.dayOffset}d`}
                      </Text>
                    </View>
                  ) : e.state === 'at-station' ? (
                    <Text style={styles.rowSub}>dep {depInfo.clock}</Text>
                  ) : (
                    <Text style={styles.rowSub}>{formatEta(etaToArr)}</Text>
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={[styles.rowDot, { backgroundColor: meta.color }]} />
                    <Text style={styles.rowId}>{e.train.id}</Text>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {e.train.name}
                    </Text>
                  </View>
                  <View style={styles.rowMeta}>
                    <Text style={styles.rowMetaMono}>{srcCode}</Text>
                    <Text style={styles.rowMetaFaint}>→</Text>
                    <Text style={styles.rowMetaMono}>{dstCode}</Text>
                    <Text style={styles.rowMetaFaint}>·</Text>
                    <Text style={styles.rowMetaText} numberOfLines={1}>
                      {meta.label}
                    </Text>
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <StatusPill state={e.state === 'arriving' ? 'arriving' : e.state === 'at-station' ? 'at' : 'upcoming'} />
                  {e.state === 'at-station' && depRemain > 0.5 ? (
                    <Text style={styles.rowSub}>departs {formatEta(depRemain)}</Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })
        )}

        {liveOk ? (
          <View style={[styles.note, { borderColor: 'rgba(52,211,153,0.16)', backgroundColor: 'rgba(52,211,153,0.04)' }]}>
            <Radio size={12} color="rgba(110,231,183,0.75)" style={{ marginTop: 2 }} />
            <Text style={[styles.noteText, { color: 'rgba(209,250,229,0.62)' }]}>
              Live board from Indian Railways NTES (CRIS) for the next {boardHours} hours. Expected times are computed
              from NTES delays; platforms and coach order are NTES values where available.
              {liveUpdatedAgo ? ` Updated ${liveUpdatedAgo}.` : ''} Trains marked “NTES only” are not in the timetable
              dataset and are shown read-only.
            </Text>
          </View>
        ) : (
          <View style={[styles.note, { borderColor: 'rgba(251,191,36,0.16)', backgroundColor: 'rgba(251,191,36,0.05)' }]}>
            <Info size={12} color="rgba(253,230,138,0.7)" style={{ marginTop: 2 }} />
            <Text style={[styles.noteText, { color: 'rgba(254,243,199,0.58)' }]}>
              {isLiveMode
                ? `Live NTES board unavailable${boardError ? ` (${boardError})` : ''}. Showing a timetable estimate for today (IST) — schedules may be stale.`
                : tomorrowMode
                  ? 'No further scheduled services today (IST). Showing the first trains due tomorrow, estimated from the timetable.'
                  : `Next ${Math.min(30, timetableEntries.length)} scheduled movements for the rest of today (IST), estimated from the timetable.${
                      simulated ? ' Time travel is active, so this is a schedule replay.' : ''
                    }`}
            </Text>
          </View>
        )}
      </ScrollView>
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
    maxHeight: '72%',
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  handleWrap: { alignItems: 'center', paddingTop: 8 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)' },
  header: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  chipText: { fontFamily: F.bodyBold, fontSize: 8.5, letterSpacing: 1.1 },
  closeBtn: { marginLeft: 'auto', width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  codeChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  codeChipText: { fontFamily: F.monoSemi, fontSize: 13, color: 'rgba(245,208,254,0.9)' },
  stationName: { fontFamily: F.displaySemi, fontSize: 21, color: '#fff', flex: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginTop: 8 },
  metaText: { fontFamily: F.body, fontSize: 10.5, color: C.textDim },
  zoneChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  zoneText: { fontFamily: F.mono, fontSize: 9, color: C.textMid },
  metaCount: { marginLeft: 'auto', fontFamily: F.mono, fontSize: 10, color: C.textDim },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: 'rgba(11,16,29,0.85)',
  },
  listHeaderText: { flex: 1, fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 1.4, color: C.textDim },
  istLabel: { fontFamily: F.bodyMedium, fontSize: 8.5, letterSpacing: 1, color: C.textFaint },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 9,
    ...hoverPointer,
  },
  rowTime: { fontFamily: F.monoSemi, fontSize: 12.5, color: 'rgba(255,255,255,0.9)' },
  rowSub: { fontFamily: F.mono, fontSize: 9, color: C.textDim, marginTop: 3 },
  dayChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1, marginTop: 3 },
  dayChipText: { fontFamily: F.monoSemi, fontSize: 8, color: C.textMid, textTransform: 'uppercase' },
  rowDot: { width: 6, height: 6, borderRadius: 3 },
  rowId: { fontFamily: F.monoSemi, fontSize: 11, color: 'rgba(245,208,254,0.9)' },
  rowName: { flex: 1, fontFamily: F.bodyMedium, fontSize: 12.5, color: 'rgba(255,255,255,0.92)' },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, paddingLeft: 12 },
  rowMetaMono: { fontFamily: F.mono, fontSize: 9.5, color: C.textMid },
  rowMetaFaint: { fontFamily: F.body, fontSize: 9.5, color: C.textFaint },
  rowMetaText: { flex: 1, fontFamily: F.body, fontSize: 9.5, color: C.textDim },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  pillDot: { width: 4, height: 4, borderRadius: 2 },
  pillText: { fontFamily: F.bodyBold, fontSize: 8.5, letterSpacing: 0.9 },
  smallChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2 },
  smallChipText: { fontFamily: F.monoSemi, fontSize: 8.5, color: C.textMid },
  emptyBox: { paddingVertical: 34, paddingHorizontal: 24, alignItems: 'center' },
  emptyTitle: { fontFamily: F.bodyMedium, fontSize: 13, color: 'rgba(255,255,255,0.78)' },
  emptySub: { fontFamily: F.body, fontSize: 11, lineHeight: 16, color: C.textDim, marginTop: 6, textAlign: 'center' },
  note: {
    flexDirection: 'row',
    gap: 7,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 14,
    borderRadius: 12,
    borderWidth: 1,
    padding: 9,
  },
  noteText: { flex: 1, fontFamily: F.body, fontSize: 9.5, lineHeight: 15 },
});

import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, Clock3, Gauge, Search } from 'lucide-react-native';
import type { Snapshot } from '../core/engine';
import { istHeaderClock } from '../core/format';
import type { TrackerStatus } from '../core/live';
import { C, F, glassShadow } from '../theme';
import { BrandMark } from './BrandMark';

interface TopBarProps {
  snapshot: Snapshot;
  clockMs: number;
  simTime: number | null;
  tracker: TrackerStatus;
  onOpenSearch: () => void;
  onOpenClock: () => void;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });

export function TopBar({ snapshot, clockMs, simTime, tracker, onOpenSearch, onOpenClock }: TopBarProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const nowMs = simTime ?? clockMs;
  const head = istHeaderClock(nowMs);
  const simulated = simTime !== null;
  const inlineSearch = width >= 768;
  const showSubtitle = width >= 1180;
  const showAvg = width >= 1100;
  const compact = width < 520;

  const syncAgeSec =
    tracker.mode === 'live' && tracker.lastSyncAt != null
      ? Math.max(0, Math.round((clockMs - tracker.lastSyncAt) / 1000))
      : null;
  const syncAgeLabel =
    syncAgeSec == null ? null : syncAgeSec < 60 ? `${syncAgeSec}s ago` : `${Math.floor(syncAgeSec / 60)}m ago`;

  const liveStale = tracker.mode === 'live' && tracker.stale;
  const dotColor =
    tracker.mode === 'live' && !liveStale
      ? C.emerald
      : tracker.mode === 'syncing'
        ? C.sky
        : C.amber;
  const statusLabel =
    tracker.mode === 'live'
      ? liveStale
        ? 'NTES · STALE'
        : 'LIVE · NTES'
      : tracker.mode === 'sim'
        ? 'SIM · TIMETABLE'
        : tracker.mode === 'syncing'
          ? 'SYNCING NTES'
          : 'ESTIMATE';
  const statusTone =
    tracker.mode === 'live' && !liveStale
      ? '#6ee7b7'
      : tracker.mode === 'syncing'
        ? '#bae6fd'
        : '#fde68a';
  const countLabel =
    tracker.mode === 'live' ? 'running' : tracker.mode === 'sim' ? 'simulated' : 'est. running';
  const subtitle =
    tracker.mode === 'sim'
      ? 'TIMETABLE SIMULATION · INDIA'
      : tracker.mode === 'live'
        ? 'LIVE RAIL RADAR · NTES INDIA'
        : 'RAIL RADAR · TIMETABLE ESTIMATE';

  const statusTitle =
    tracker.mode === 'live'
      ? `Verified running status from Indian Railways NTES (CRIS). Last fleet sweep ${syncAgeLabel ?? 'recently'}${
          tracker.errors ? ` · ${tracker.errors} request errors` : ''
        }${liveStale ? ` · ${tracker.error || 'feed is stale'}` : ''}.`
      : tracker.mode === 'sim'
        ? 'Time travel active: positions are replayed from the published open timetable, not live NTES data.'
        : tracker.mode === 'syncing'
          ? 'Syncing live NTES data and current schedules. Showing a timetable estimate until ready.'
          : `Live NTES feed unavailable${tracker.error ? ` (${tracker.error})` : ''}. Showing a timetable estimate.`;

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { paddingTop: insets.top + 8 }]}>
      <View style={styles.row}>
        {/* Brand */}
        <View
          style={[
            styles.glass,
            styles.brand,
            !inlineSearch && { flex: 1, minWidth: 0 },
            compact && { paddingLeft: 6, paddingRight: 9, gap: 7 },
          ]}
        >
          <BrandMark size={compact ? 29 : 34} />
          <View style={{ minWidth: 0, flexShrink: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[styles.brandTitle, compact && { fontSize: 13.5 }]} numberOfLines={1}>
                TrainRadar
              </Text>
              {!compact && (
                <View style={styles.indiaChip}>
                  <Text style={styles.indiaChipText}>INDIA</Text>
                </View>
              )}
            </View>
            {showSubtitle && <Text style={styles.brandSub}>{subtitle}</Text>}
          </View>
        </View>

        {inlineSearch && (
          <Pressable
            onPress={onOpenSearch}
            style={({ pressed }) => [styles.glass, styles.searchBtn, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
            accessibilityLabel="Search trains, numbers or stations"
          >
            <Search size={16} color={C.textDim} />
            <Text style={styles.searchPlaceholder} numberOfLines={1}>
              Search trains, numbers or stations…
            </Text>
            <View style={styles.kbd}>
              <Text style={styles.kbdText}>⌘K</Text>
            </View>
          </Pressable>
        )}

        {/* Stats + clock */}
        <View style={[styles.glass, styles.stats]}>
          <View style={styles.statusBlock} accessibilityLabel={statusTitle}>
            <View style={styles.statusLine}>
              <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
              <Text style={[styles.statusLabel, { color: statusTone }]} numberOfLines={1}>
                {statusLabel}
              </Text>
              {liveStale ? null : syncAgeLabel && !compact ? (
                <Text style={styles.syncAge}>· {syncAgeLabel}</Text>
              ) : null}
            </View>
            <View style={styles.countLine}>
              <Text style={styles.countValue}>{snapshot.total.toLocaleString('en-IN')}</Text>
              {!compact && <Text style={styles.countLabel}>{countLabel}</Text>}
            </View>
          </View>

          {showAvg && (
            <>
              <View style={styles.vDivider} />
              <View style={styles.avgBlock}>
                <Gauge size={14} color="rgba(125, 211, 252, 0.75)" />
                <View>
                  <Text style={styles.statLabel}>AVG SPEED</Text>
                  <Text style={styles.avgValue}>
                    {Math.round(snapshot.avgSpeedKmh)}
                    <Text style={styles.avgUnit}> km/h</Text>
                  </Text>
                </View>
              </View>
            </>
          )}

          <View style={styles.vDivider} />
          <Pressable
            onPress={onOpenClock}
            style={({ pressed }) => [styles.clockBtn, pressed && { backgroundColor: 'rgba(255,255,255,0.07)' }]}
            accessibilityRole="button"
            accessibilityLabel={simulated ? 'Simulated time — open time travel' : 'IST clock — open time travel'}
          >
            {!compact && <Clock3 size={14} color={simulated ? C.amber : 'rgba(232,121,249,0.85)'} />}
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text style={[styles.clockTime, simulated && { color: '#fde68a' }]}>{head.time}</Text>
                <Text style={styles.ist}>IST</Text>
                {simulated && !compact && (
                  <View style={styles.simChip}>
                    <Text style={styles.simChipText}>SIM</Text>
                  </View>
                )}
              </View>
              {width >= 1024 && (
                <Text style={[styles.clockDate, simulated && { color: 'rgba(253,230,138,0.6)' }]}>{head.date}</Text>
              )}
            </View>
            <ChevronDown size={14} color={C.textDim} />
          </Pressable>
        </View>
      </View>

      {/* Mobile search row */}
      {!inlineSearch && (
        <Pressable
          onPress={onOpenSearch}
          style={({ pressed }) => [styles.glass, styles.searchBtnMobile, pressed && { opacity: 0.9 }]}
          accessibilityRole="button"
          accessibilityLabel="Search trains, numbers or stations"
        >
          <Search size={17} color={C.textDim} />
          <Text style={styles.searchPlaceholder} numberOfLines={1}>
            Search trains, numbers or stations…
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 50, paddingHorizontal: 10, paddingBottom: 8, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  glass: {
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    ...glassShadow,
  },
  brand: { height: 46, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 7, paddingRight: 12 },
  brandTitle: { fontFamily: F.display, fontSize: 15, color: '#fff', letterSpacing: -0.3 },
  brandSub: { fontFamily: F.bodyMedium, fontSize: 8.5, letterSpacing: 1.7, color: C.textFaint, marginTop: 3 },
  indiaChip: {
    borderWidth: 1,
    borderColor: 'rgba(232,121,249,0.32)',
    backgroundColor: 'rgba(232,121,249,0.1)',
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  indiaChipText: { fontFamily: F.bodyBold, fontSize: 7, letterSpacing: 1.3, color: '#f5d0fe' },
  searchBtn: {
    height: 46,
    flex: 1,
    maxWidth: 460,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 14,
    ...hoverPointer,
  },
  searchBtnMobile: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 14 },
  searchPlaceholder: { flex: 1, fontFamily: F.body, fontSize: 13, color: C.textDim },
  kbd: {
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  kbdText: { fontFamily: F.mono, fontSize: 9.5, color: C.textFaint },
  stats: { marginLeft: 'auto', height: 46, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  statusBlock: { paddingHorizontal: 10, justifyContent: 'center' },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusLabel: { fontFamily: F.bodyBold, fontSize: 8, letterSpacing: 1.1 },
  syncAge: { fontFamily: F.bodyMedium, fontSize: 8, color: C.textFaint },
  countLine: { flexDirection: 'row', alignItems: 'baseline', gap: 5, marginTop: 3 },
  countValue: { fontFamily: F.monoSemi, fontSize: 13, color: '#fff' },
  countLabel: { fontFamily: F.bodyMedium, fontSize: 8, letterSpacing: 0.8, color: C.textFaint, textTransform: 'uppercase' },
  vDivider: { width: 1, height: 22, backgroundColor: C.border },
  avgBlock: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  statLabel: { fontFamily: F.bodySemi, fontSize: 7.5, letterSpacing: 1.3, color: C.textFaint },
  avgValue: { fontFamily: F.monoSemi, fontSize: 12.5, color: '#fff', marginTop: 2 },
  avgUnit: { fontFamily: F.body, fontSize: 8.5, color: C.textFaint },
  clockBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, height: 38, borderRadius: 12 },
  clockTime: { fontFamily: F.monoSemi, fontSize: 12.5, color: '#fff' },
  ist: { fontFamily: F.bodyMedium, fontSize: 8, letterSpacing: 1, color: C.textDim },
  simChip: { backgroundColor: 'rgba(251,191,36,0.16)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  simChipText: { fontFamily: F.bodyBold, fontSize: 7, letterSpacing: 0.8, color: '#fde68a' },
  clockDate: { fontFamily: F.mono, fontSize: 9, color: C.textDim, marginTop: 3 },
});

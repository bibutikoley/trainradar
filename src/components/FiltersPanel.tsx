import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Info, Radio, SlidersHorizontal } from 'lucide-react-native';
import { CATEGORIES } from '../core/categories';
import type { TrackerStatus } from '../core/live';
import { C, F, glassShadow } from '../theme';

interface FiltersPanelProps {
  visible: Set<number>;
  counts: number[];
  total: number;
  movingCount: number;
  haltedCount: number;
  tracker: TrackerStatus;
  clockMs: number;
  onToggle: (catIdx: number) => void;
  onShowAll: () => void;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });

export function FiltersPanel({
  visible,
  counts,
  total,
  movingCount,
  haltedCount,
  tracker,
  clockMs,
  onToggle,
  onShowAll,
}: FiltersPanelProps) {
  const allOn = visible.size === CATEGORIES.length;
  const syncAgeSec =
    tracker.lastSyncAt != null ? Math.max(0, Math.round((clockMs - tracker.lastSyncAt) / 1000)) : null;
  const syncAgeLabel =
    syncAgeSec == null
      ? null
      : syncAgeSec < 60
        ? `${syncAgeSec}s ago`
        : `${Math.floor(syncAgeSec / 60)}m ${syncAgeSec % 60}s ago`;

  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <SlidersHorizontal size={12} color="rgba(232,121,249,0.75)" />
            <Text style={styles.eyebrow}>FLEET LAYERS</Text>
          </View>
          <Text style={styles.title}>Running categories</Text>
        </View>
        <Pressable
          onPress={onShowAll}
          disabled={allOn}
          style={({ pressed }) => [
            styles.allBtn,
            allOn && styles.allBtnDisabled,
            pressed && !allOn && { backgroundColor: 'rgba(232,121,249,0.2)' },
          ]}
        >
          <Text style={[styles.allBtnText, allOn && { color: C.textFaint }]}>{allOn ? 'ALL ON' : 'SHOW ALL'}</Text>
        </Pressable>
      </View>

      <View style={{ padding: 6, gap: 3 }}>
        {CATEGORIES.map((cat, i) => {
          const on = visible.has(i);
          const count = counts[i] ?? 0;
          return (
            <Pressable
              key={cat.key}
              onPress={() => onToggle(i)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [
                styles.catRow,
                on ? styles.catRowOn : styles.catRowOff,
                pressed && { backgroundColor: 'rgba(255,255,255,0.08)' },
              ]}
            >
              <View
                style={[
                  styles.catSwatch,
                  on
                    ? { backgroundColor: cat.color, shadowColor: cat.color, shadowOpacity: 0.6, shadowRadius: 5 }
                    : { borderWidth: 1.5, borderColor: cat.color, backgroundColor: 'transparent' },
                ]}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.catLabel}>{cat.label}</Text>
                <Text style={styles.catDesc} numberOfLines={1}>
                  {cat.description}
                </Text>
              </View>
              <Text style={[styles.catCount, { color: on ? cat.color : C.textFaint }]}>{count}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.footer}>
        <View style={styles.footerRow}>
          <Text style={styles.footerLabel}>{tracker.live ? 'Confirmed running' : 'Total running'}</Text>
          <Text style={styles.footerValue}>{total.toLocaleString('en-IN')}</Text>
        </View>
        <View style={styles.footerRow}>
          <Text style={styles.footerLabel}>Moving · halted</Text>
          <Text style={styles.footerSmallValue}>
            {movingCount.toLocaleString('en-IN')} · {haltedCount.toLocaleString('en-IN')}
          </Text>
        </View>

        {tracker.live ? (
          <>
            <View style={styles.liveNote}>
              <Radio size={12} color="rgba(110,231,183,0.85)" style={{ marginTop: 2 }} />
              <Text style={styles.liveNoteText}>
                NTES-verified fleet: only trains Indian Railways reports running now. Positions are anchored to the
                last reported station event and interpolated along the train's current NTES timetable leg to the
                next halt — not GPS.
              </Text>
            </View>
            <View style={styles.syncLine}>
              <Text style={[styles.syncText, tracker.stale && { color: 'rgba(253,230,138,0.85)' }]}>
                {tracker.stale ? 'Reconnecting · last sync' : 'Synced'} {syncAgeLabel ?? '—'}
              </Text>
              <Text style={styles.syncText}>
                {tracker.activeSent.toLocaleString('en-IN')} reported
                {tracker.activeSent > total ? ` · ${tracker.activeSent - total} off-route` : ''}
                {tracker.errors > 0 ? ` · ${tracker.errors} err` : ''}
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.warnNote}>
            <Info size={12} color="rgba(253,230,138,0.8)" style={{ marginTop: 2 }} />
            <Text style={styles.warnNoteText}>
              {tracker.mode === 'sim'
                ? 'Timetable simulation: positions, speeds and ETAs are replayed from the published schedule — not live running status.'
                : tracker.mode === 'syncing'
                  ? `Syncing the live NTES fleet and current schedules (${tracker.totalQueried.toLocaleString('en-IN')} trains queried). Showing a timetable estimate meanwhile.`
                  : `Live NTES feed unavailable${tracker.error ? ` (${tracker.error})` : ''}. Showing a timetable estimate — schedules may be stale.`}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function CategoryStrip({
  visible,
  counts,
  onToggle,
}: {
  visible: Set<number>;
  counts: number[];
  onToggle: (catIdx: number) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.stripWrap, { top: insets.top + 116 }]} pointerEvents="box-none">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 10 }}
      >
        {CATEGORIES.map((cat, i) => {
          const on = visible.has(i);
          return (
            <Pressable
              key={cat.key}
              onPress={() => onToggle(i)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [styles.chip, !on && { opacity: 0.65 }, pressed && { opacity: 0.8 }]}
            >
              <View
                style={[
                  styles.chipDot,
                  on
                    ? { backgroundColor: cat.color, shadowColor: cat.color, shadowOpacity: 0.6, shadowRadius: 4 }
                    : { borderWidth: 1.5, borderColor: cat.color },
                ]}
              />
              <Text style={[styles.chipLabel, !on && { color: C.textDim }]}>{cat.label}</Text>
              <Text style={styles.chipCount}>{counts[i] ?? 0}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 16,
    top: 86,
    width: 266,
    zIndex: 30,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
    overflow: 'hidden',
    ...glassShadow,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 13,
    paddingBottom: 11,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSoft,
  },
  eyebrow: { fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 1.7, color: C.textDim },
  title: { fontFamily: F.displaySemi, fontSize: 15, color: '#fff', marginTop: 4 },
  allBtn: {
    borderWidth: 1,
    borderColor: 'rgba(232,121,249,0.28)',
    backgroundColor: 'rgba(232,121,249,0.1)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    ...hoverPointer,
  },
  allBtnDisabled: { borderColor: C.border, backgroundColor: 'transparent' },
  allBtnText: { fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 0.8, color: '#f5d0fe' },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 8,
    borderWidth: 1,
    ...hoverPointer,
  },
  catRowOn: { borderColor: C.border, backgroundColor: 'rgba(255,255,255,0.04)' },
  catRowOff: { borderColor: 'transparent', backgroundColor: 'transparent', opacity: 0.45 },
  catSwatch: { width: 10, height: 10, borderRadius: 4 },
  catLabel: { fontFamily: F.bodySemi, fontSize: 12.5, color: 'rgba(255,255,255,0.92)' },
  catDesc: { fontFamily: F.body, fontSize: 9.5, color: C.textDim, marginTop: 2 },
  catCount: { fontFamily: F.monoSemi, fontSize: 12 },
  footer: { borderTopWidth: 1, borderTopColor: C.borderSoft, paddingHorizontal: 14, paddingVertical: 11 },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  footerLabel: { fontFamily: F.body, fontSize: 10.5, color: C.textMid },
  footerValue: { fontFamily: F.monoSemi, fontSize: 11.5, color: '#fff' },
  footerSmallValue: { fontFamily: F.mono, fontSize: 10.5, color: C.textSoft },
  liveNote: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.18)',
    backgroundColor: 'rgba(52,211,153,0.05)',
    padding: 8,
  },
  liveNoteText: { flex: 1, fontFamily: F.body, fontSize: 9.5, lineHeight: 14, color: 'rgba(209,250,229,0.68)' },
  warnNote: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.18)',
    backgroundColor: 'rgba(251,191,36,0.05)',
    padding: 8,
  },
  warnNoteText: { flex: 1, fontFamily: F.body, fontSize: 9.5, lineHeight: 14, color: 'rgba(254,243,199,0.62)' },
  syncLine: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, gap: 8 },
  syncText: { fontFamily: F.bodyMedium, fontSize: 8.5, letterSpacing: 0.8, color: C.textFaint, textTransform: 'uppercase' },
  stripWrap: { position: 'absolute', left: 0, right: 0, zIndex: 30 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
  },
  chipDot: { width: 7, height: 7, borderRadius: 4 },
  chipLabel: { fontFamily: F.bodyMedium, fontSize: 10.5, color: 'rgba(255,255,255,0.92)' },
  chipCount: { fontFamily: F.mono, fontSize: 10, color: C.textMid },
});

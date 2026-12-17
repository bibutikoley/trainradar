import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputKeyPressEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MapPin, Search, TrainFront, X } from 'lucide-react-native';
import type { RadarEngine, Snapshot, TrainRuntime } from '../core/engine';
import { prettyStation } from '../core/format';
import { searchAll } from '../core/search';
import type { StationTuple } from '../core/types';
import { C, F } from '../theme';

interface SearchOverlayProps {
  visible: boolean;
  engine: RadarEngine | null;
  snapshot: Snapshot | null;
  onClose: () => void;
  onSelectTrain: (id: string) => void;
  onSelectStation: (idx: number) => void;
}

type Item =
  | { kind: 'train'; train: TrainRuntime }
  | { kind: 'station'; idx: number; station: StationTuple };

const QUICK_STATIONS = ['NDLS', 'CSMT', 'HWH', 'SBC', 'MAS', 'ADI'];

export function SearchOverlay({ visible, engine, snapshot, onClose, onSelectTrain, onSelectStation }: SearchOverlayProps) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (visible) {
      setQuery('');
      setActive(0);
      const t = setTimeout(() => inputRef.current?.focus(), 120);
      return () => clearTimeout(t);
    }
  }, [visible]);

  const results = useMemo(() => {
    if (!engine || !query.trim()) return { trains: [], stations: [], query: '' };
    return searchAll(
      engine,
      query,
      8,
      5,
      (id) => snapshot?.byId.has(id) ?? false,
      (id) => snapshot?.byId.get(id)?.route?.name,
    );
  }, [engine, query, snapshot]);

  const items: Item[] = useMemo(
    () => [
      ...results.trains.map((h) => ({ kind: 'train' as const, train: h.train })),
      ...results.stations.map((h) => ({ kind: 'station' as const, idx: h.idx, station: h.station })),
    ],
    [results],
  );

  useEffect(() => {
    setActive(0);
  }, [query]);

  const quickStations = useMemo(() => {
    if (!engine) return [];
    return QUICK_STATIONS.map((code) => engine.stations.findIndex((s) => s[0] === code))
      .filter((idx) => idx >= 0)
      .map((idx) => ({ idx, station: engine.stations[idx] }));
  }, [engine]);

  const highlights = useMemo(() => (snapshot ? snapshot.live.filter((l) => l.train.cat === 0).slice(0, 4) : []), [snapshot]);

  const choose = (item: Item) => {
    onClose();
    if (item.kind === 'train') onSelectTrain(item.train.id);
    else onSelectStation(item.idx);
  };

  const onKeyDown = (e: TextInputKeyPressEvent) => {
    const key = e.nativeEvent.key;
    if (key === 'Escape') {
      onClose();
      return;
    }
    if (key === 'ArrowDown') {
      if (items.length) setActive((i) => (i + 1) % items.length);
    } else if (key === 'ArrowUp') {
      if (items.length) setActive((i) => (i - 1 + items.length) % items.length);
    } else if (key === 'Enter') {
      if (items[active]) choose(items[active]);
    }
  };

  const trimmed = query.trim();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { paddingTop: insets.top + 20 }]} onPress={onClose}>
        <Pressable style={styles.panel} onPress={() => {}}>
          <View style={styles.inputRow}>
            <Search size={17} color={C.textDim} />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onKeyPress={onKeyDown}
              placeholder="Search trains, numbers or stations…"
              placeholderTextColor={C.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              style={styles.input}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} style={styles.iconBtn} accessibilityLabel="Clear search">
                <X size={15} color={C.textMid} />
              </Pressable>
            ) : (
              <View style={styles.kbd}>
                <Text style={styles.kbdText}>⌘K</Text>
              </View>
            )}
          </View>

          <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 6 }}>
            {!trimmed ? (
              <View>
                {highlights.length > 0 && (
                  <>
                    <Text style={styles.sectionLabel}>PREMIUM TRAINS RUNNING NOW</Text>
                    {highlights.map((l) => (
                      <Pressable
                        key={l.train.id}
                        onPress={() => {
                          onClose();
                          onSelectTrain(l.train.id);
                        }}
                        style={({ pressed }) => [styles.highlightRow, pressed && { backgroundColor: C.panelHover }]}
                      >
                        <View style={[styles.dot, { backgroundColor: l.train.catColor }]} />
                        <Text style={styles.monoId}>{l.train.id}</Text>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {l.route?.name ?? l.train.name}
                        </Text>
                        <Text style={styles.speed}>{Math.round(l.speedKmh)} km/h</Text>
                      </Pressable>
                    ))}
                  </>
                )}
                <Text style={[styles.sectionLabel, highlights.length > 0 && { marginTop: 10 }]}>JUMP TO A STATION</Text>
                <View style={styles.chipWrap}>
                  {quickStations.map(({ idx, station }) => (
                    <Pressable
                      key={station[0]}
                      onPress={() => {
                        onClose();
                        onSelectStation(idx);
                      }}
                      style={({ pressed }) => [styles.quickChip, pressed && { borderColor: 'rgba(232,121,249,0.45)' }]}
                    >
                      <MapPin size={12} color="rgba(232,121,249,0.8)" />
                      <Text style={styles.quickChipText}>{prettyStation(station[1])}</Text>
                      <Text style={styles.quickChipCode}>{station[0]}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.searchHint}>
                  <TrainFront size={13} color={C.textDim} />
                  <Text style={styles.searchHintText}>Search by train number, train name, station or code</Text>
                </View>
              </View>
            ) : items.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No matches for “{trimmed}”</Text>
                <Text style={styles.emptySub}>Try a 5-digit train number like 12951, or a station code like NDLS.</Text>
              </View>
            ) : (
              <View>
                {results.trains.length > 0 && (
                  <>
                    <Text style={styles.sectionLabel}>TRAINS</Text>
                    {results.trains.map((hit, i) => {
                      const train = hit.train;
                      const live = snapshot?.byId.get(train.id);
                      const isLive = Boolean(live);
                      const selected = active === i;
                      return (
                        <Pressable
                          key={train.id}
                          onPress={() => choose({ kind: 'train', train })}
                          onHoverIn={() => setActive(i)}
                          style={({ pressed }) => [
                            styles.resultRow,
                            (selected || pressed) && { backgroundColor: C.panelHover },
                          ]}
                        >
                          <View style={[styles.dot, { backgroundColor: train.catColor }]} />
                          <Text style={styles.monoId}>{train.id}</Text>
                          <Text style={styles.rowTitle} numberOfLines={1}>
                            {live?.route?.name ?? train.name}
                          </Text>
                          <Text
                            style={[
                              styles.statusTag,
                              { color: isLive ? 'rgba(110,231,183,0.9)' : C.textFaint },
                            ]}
                          >
                            {isLive ? '● running' : snapshot?.mode === 'live' ? 'not running' : 'idle'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </>
                )}
                {results.stations.length > 0 && (
                  <>
                    <Text style={[styles.sectionLabel, { marginTop: 4 }]}>STATIONS</Text>
                    {results.stations.map((hit, j) => {
                      const i = results.trains.length + j;
                      const selected = active === i;
                      return (
                        <Pressable
                          key={`${hit.station[0]}-${hit.idx}`}
                          onPress={() => choose({ kind: 'station', idx: hit.idx, station: hit.station })}
                          onHoverIn={() => setActive(i)}
                          style={({ pressed }) => [
                            styles.resultRow,
                            (selected || pressed) && { backgroundColor: C.panelHover },
                          ]}
                        >
                          <MapPin size={13} color="rgba(232,121,249,0.8)" />
                          <Text style={[styles.rowTitle, { flex: 1 }]} numberOfLines={1}>
                            {prettyStation(hit.station[1])}
                          </Text>
                          <View style={styles.codeChip}>
                            <Text style={styles.codeChipText}>{hit.station[0]}</Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </>
                )}
                {Platform.OS === 'web' && (
                  <View style={styles.footerHints}>
                    <Text style={styles.footerHintText}>↑↓ navigate</Text>
                    <Text style={styles.footerHintText}>↵ select</Text>
                    <Text style={styles.footerHintText}>esc close</Text>
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,4,10,0.72)',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  panel: {
    width: '100%',
    maxWidth: 520,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: '#0b101d',
    overflow: 'hidden',
  },
  inputRow: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSoft,
  },
  input: { flex: 1, height: '100%', fontFamily: F.body, fontSize: 15, color: '#fff' },
  iconBtn: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  kbd: {
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  kbdText: { fontFamily: F.mono, fontSize: 10, color: C.textDim },
  sectionLabel: {
    fontFamily: F.bodySemi,
    fontSize: 9.5,
    letterSpacing: 1.6,
    color: C.textDim,
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 5,
  },
  highlightRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 10 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  monoId: { fontFamily: F.monoSemi, fontSize: 11.5, color: 'rgba(245,208,254,0.9)', width: 44 },
  rowTitle: { flex: 1, fontFamily: F.bodyMedium, fontSize: 12.5, color: 'rgba(255,255,255,0.92)' },
  speed: { fontFamily: F.mono, fontSize: 10, color: 'rgba(110,231,183,0.85)' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 6 },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
  },
  quickChipText: { fontFamily: F.body, fontSize: 11.5, color: C.textSoft },
  quickChipCode: { fontFamily: F.mono, fontSize: 9.5, color: C.textFaint },
  searchHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 12,
    paddingHorizontal: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: C.borderSoft,
  },
  searchHintText: { fontFamily: F.body, fontSize: 10.5, color: C.textDim },
  empty: { paddingVertical: 28, alignItems: 'center', paddingHorizontal: 20 },
  emptyTitle: { fontFamily: F.bodyMedium, fontSize: 13, color: 'rgba(255,255,255,0.8)' },
  emptySub: { fontFamily: F.body, fontSize: 11, color: C.textDim, marginTop: 5, textAlign: 'center' },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 8, paddingVertical: 9, borderRadius: 10 },
  statusTag: { fontFamily: F.mono, fontSize: 9.5, letterSpacing: 0.5 },
  codeChip: { borderWidth: 1, borderColor: C.border, backgroundColor: C.panelSoft, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  codeChipText: { fontFamily: F.mono, fontSize: 10, color: C.textMid },
  footerHints: {
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 10,
    paddingVertical: 10,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: C.borderSoft,
  },
  footerHintText: { fontFamily: F.body, fontSize: 10, color: C.textFaint },
});

import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { History, RotateCcw, X } from 'lucide-react-native';
import { DAY_MS, IST_OFFSET_MS, describeAbsMin, formatEta } from '../core/format';
import { C, F } from '../theme';

interface TimeTravelModalProps {
  visible: boolean;
  clockMs: number;
  simTime: number | null;
  onApply: (ms: number | null) => void;
  onClose: () => void;
}

function toParts(ms: number): { date: string; time: string } {
  const iso = new Date(ms + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function parseParts(date: string, time: string): number | null {
  const d = date.trim();
  const t = time.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  const utc = Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);
  if (!Number.isFinite(utc)) return null;
  return utc - IST_OFFSET_MS;
}

export function TimeTravelModal({ visible, clockMs, simTime, onApply, onClose }: TimeTravelModalProps) {
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');

  useEffect(() => {
    if (!visible) return;
    const p = toParts(simTime ?? Date.now());
    setDate(p.date);
    setTime(p.time);
  }, [visible, simTime]);

  const parsed = parseParts(date, time);
  const preview = parsed !== null ? describeAbsMin(parsed / 60000, Math.floor((parsed + IST_OFFSET_MS) / DAY_MS)) : null;
  const offsetMin = simTime !== null ? Math.round((simTime - clockMs) / 60000) : 0;
  const offsetLabel =
    offsetMin === 0
      ? 'live time'
      : `${offsetMin > 0 ? '+' : '−'}${formatEta(Math.abs(offsetMin)).replace('in ', '')} from live`;

  const apply = () => {
    if (parsed === null) return;
    onApply(parsed);
    onClose();
  };
  const backToLive = () => {
    onApply(null);
    onClose();
  };
  const shift = (mins: number) => {
    const base = parsed ?? simTime ?? clockMs;
    const p = toParts(base + mins * 60000);
    setDate(p.date);
    setTime(p.time);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.panel} onPress={() => {}}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <History size={16} color={C.fuchsia} />
              <Text style={styles.title}>Time travel</Text>
            </View>
            <Pressable onPress={onClose} accessibilityLabel="Close time travel" style={styles.closeBtn}>
              <X size={16} color={C.textMid} />
            </Pressable>
          </View>
          <Text style={styles.desc}>
            Jump to any IST date &amp; time. Positions, speeds and ETAs are replayed from the published open
            timetable for that instant. Live NTES running data is shown only at the live instant.
          </Text>

          <Text style={styles.label}>IST DATE</Text>
          <TextInput
            value={date}
            onChangeText={setDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={C.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <Text style={[styles.label, { marginTop: 10 }]}>IST TIME</Text>
          <TextInput
            value={time}
            onChangeText={setTime}
            placeholder="HH:MM"
            placeholderTextColor={C.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          {preview && (
            <Text style={styles.preview}>
              {preview.clock} · {preview.dayLabel} · IST
            </Text>
          )}

          <View style={styles.quickRow}>
            {[
              { label: '−6h', mins: -360 },
              { label: '−1h', mins: -60 },
              { label: '+1h', mins: 60 },
              { label: '+6h', mins: 360 },
            ].map((q) => (
              <Pressable
                key={q.label}
                onPress={() => shift(q.mins)}
                style={({ pressed }) => [styles.quickBtn, pressed && { backgroundColor: 'rgba(232,121,249,0.16)' }]}
              >
                <Text style={styles.quickText}>{q.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.actionRow}>
            <Pressable
              onPress={apply}
              disabled={parsed === null}
              style={({ pressed }) => [styles.applyBtn, parsed === null && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.applyText}>View this moment</Text>
            </Pressable>
            {simTime !== null && (
              <Pressable onPress={backToLive} style={({ pressed }) => [styles.liveBtn, pressed && { opacity: 0.85 }]}>
                <RotateCcw size={14} color={C.textSoft} />
                <Text style={styles.liveText}>Live</Text>
              </Pressable>
            )}
          </View>

          {simTime !== null && (
            <View style={styles.simNote}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
              <Text style={styles.simNoteText}>Simulating {offsetLabel}. Timetable replay — not live NTES status.</Text>
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2,4,10,0.72)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  panel: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: '#0b101d',
    padding: 18,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: F.displaySemi, fontSize: 16, color: '#fff' },
  closeBtn: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  desc: { fontFamily: F.body, fontSize: 11.5, lineHeight: 17, color: C.textMid, marginTop: 8 },
  label: { fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 1.6, color: C.textDim, marginTop: 14 },
  input: {
    height: 42,
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    paddingHorizontal: 11,
    fontFamily: F.mono,
    fontSize: 13,
    color: '#fff',
  },
  preview: { fontFamily: F.mono, fontSize: 10, color: C.textDim, marginTop: 8 },
  quickRow: { flexDirection: 'row', gap: 6, marginTop: 12 },
  quickBtn: {
    flex: 1,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickText: { fontFamily: F.mono, fontSize: 10.5, color: C.textMid },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  applyBtn: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: C.fuchsiaDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: { fontFamily: F.bodySemi, fontSize: 12.5, color: '#fff' },
  liveBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveText: { fontFamily: F.bodyMedium, fontSize: 12.5, color: C.textSoft },
  simNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.22)',
    backgroundColor: 'rgba(251,191,36,0.07)',
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  simNoteText: { flex: 1, fontFamily: F.body, fontSize: 10, lineHeight: 14, color: 'rgba(254,243,199,0.75)' },
});

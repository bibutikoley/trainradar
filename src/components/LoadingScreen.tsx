import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { RefreshCw } from 'lucide-react-native';
import { C, F } from '../theme';
import { BrandMark } from './BrandMark';

interface LoadingScreenProps {
  stage: string;
  error: string | null;
  onRetry: () => void;
}

export function LoadingScreen({ stage, error, onRetry }: LoadingScreenProps) {
  return (
    <View style={styles.root}>
      <View style={styles.glow} />
      {error ? (
        <View style={styles.errorCard}>
          <BrandMark size={52} />
          <Text style={styles.errorTitle}>Radar failed to start</Text>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.85 }]}
          >
            <RefreshCw size={14} color="#fff" />
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.center}>
          <View style={styles.scope}>
            <View style={[styles.ring, { width: 190, height: 190, borderRadius: 95 }]} />
            <View style={[styles.ring, { width: 130, height: 130, borderRadius: 65 }]} />
            <View style={[styles.ring, { width: 70, height: 70, borderRadius: 35 }]} />
            <BrandMark size={64} />
          </View>
          <Text style={styles.title}>
            TRAINRADAR <Text style={{ color: C.fuchsia }}>INDIA</Text>
          </Text>
          <Text style={styles.subtitle}>Every train running across the Indian Railways network</Text>
          <ActivityIndicator color={C.fuchsia} style={{ marginTop: 26 }} />
          <Text style={styles.stage}>{stage}</Text>
          <Text style={styles.footer}>
            Timetable data: Indian Railway Data / DataMeet (MIT) · Map © OpenStreetMap contributors{'\n'}
            Not affiliated with Indian Railways · Data may be inaccurate · Use at your own risk
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  glow: {
    position: 'absolute',
    width: 420,
    height: 420,
    borderRadius: 210,
    backgroundColor: 'rgba(192, 38, 211, 0.09)',
  },
  center: { alignItems: 'center', maxWidth: 380 },
  scope: {
    width: 248,
    height: 248,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 124,
    backgroundColor: 'rgba(168, 85, 247, 0.05)',
    marginBottom: 18,
  },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  title: { fontFamily: F.display, fontSize: 16, letterSpacing: 4, color: '#fff' },
  subtitle: { fontFamily: F.body, fontSize: 12, color: C.textDim, marginTop: 8, textAlign: 'center' },
  stage: { fontFamily: F.mono, fontSize: 11, color: C.textMid, marginTop: 12, textAlign: 'center' },
  footer: {
    fontFamily: F.body,
    fontSize: 9.5,
    lineHeight: 15,
    color: 'rgba(255,255,255,0.25)',
    textAlign: 'center',
    marginTop: 36,
  },
  errorCard: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    padding: 24,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
  },
  errorTitle: { fontFamily: F.displaySemi, fontSize: 18, color: '#fff', marginTop: 16 },
  errorText: { fontFamily: F.body, fontSize: 12, lineHeight: 18, color: C.textMid, marginTop: 8, textAlign: 'center' },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 18,
    paddingHorizontal: 16,
    height: 38,
    borderRadius: 12,
    backgroundColor: C.fuchsiaDeep,
  },
  retryText: { fontFamily: F.bodySemi, fontSize: 12.5, color: '#fff' },
});

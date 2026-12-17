import { useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Crosshair, MapPin, Navigation, TrainFront, X } from 'lucide-react-native';
import { CATEGORIES } from '../core/categories';
import type { RadarEngine, Snapshot } from '../core/engine';
import { formatDelayMinutes, prettyStation } from '../core/format';
import { haversineKm } from '../core/geo';
import type { DeviceLocationFix, DeviceLocationStatus } from '../core/types';
import { C, F, glassShadow } from '../theme';

interface NearbyPanelProps {
  engine: RadarEngine;
  snapshot: Snapshot;
  status: DeviceLocationStatus;
  fix: DeviceLocationFix | null;
  error: string | null;
  supported: boolean;
  gpsTrainId: string | null;
  desktop: boolean;
  onRetry: () => void;
  onStop: () => void;
  onCenter: () => void;
  onClose: () => void;
  onSelectTrain: (id: string) => void;
  onSelectStation: (idx: number) => void;
  onStopGps: () => void;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });

function fmtDist(km: number): string {
  if (!Number.isFinite(km)) return '—';
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1)} km`;
}

export function NearbyPanel({
  engine,
  snapshot,
  status,
  fix,
  error,
  supported,
  gpsTrainId,
  desktop,
  onRetry,
  onStop,
  onCenter,
  onClose,
  onSelectTrain,
  onSelectStation,
  onStopGps,
}: NearbyPanelProps) {
  const insets = useSafeAreaInsets();
  const fixLat = fix?.lat;
  const fixLon = fix?.lon;

  const nearestStations = useMemo(() => {
    if (fixLat == null || fixLon == null) return [];
    const out: { idx: number; code: string; name: string; km: number }[] = [];
    for (let i = 0; i < engine.stations.length; i++) {
      const st = engine.stations[i];
      out.push({ idx: i, code: st[0], name: st[1], km: haversineKm(fixLat, fixLon, st[2], st[3]) });
    }
    out.sort((a, b) => a.km - b.km);
    return out.slice(0, 4);
  }, [engine, fixLat, fixLon]);

  const nearestTrains = useMemo(() => {
    if (fixLat == null || fixLon == null) return [];
    return snapshot.live
      .map((live) => ({ live, km: haversineKm(fixLat, fixLon, live.lat, live.lon) }))
      .sort((a, b) => a.km - b.km)
      .slice(0, 5);
  }, [snapshot, fixLat, fixLon]);

  const gpsLive = gpsTrainId ? snapshot.byId.get(gpsTrainId) : null;
  const gpsLabel = gpsTrainId
    ? `${gpsTrainId}${gpsLive ? ` · ${gpsLive.route?.name ?? gpsLive.train.name}` : ''}`
    : '';

  return (
    <View
      style={[
        styles.panel,
        desktop
          ? { left: 286, bottom: 88, width: 310, maxHeight: '58%' }
          : { left: 10, right: 10, bottom: insets.bottom + 78, maxHeight: '52%' },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerIcon}>
          <Crosshair size={16} color={C.sky} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.eyebrow}>DEVICE LOCATION</Text>
          <Text style={styles.title}>Near you</Text>
        </View>
        <Pressable onPress={onClose} accessibilityLabel="Close nearby panel" style={styles.closeBtn}>
          <X size={15} color={C.textMid} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }}>
        {!fix ? (
          <View style={styles.box}>
            {status === 'requesting' ? (
              <>
                <Text style={styles.boxTitle}>Waiting for your device location…</Text>
                <Text style={styles.boxText}>
                  Allow location access in your device/browser prompt. Your coordinates stay on this device and are
                  never uploaded.
                </Text>
                <Pressable onPress={onStop} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Cancel</Text>
                </Pressable>
              </>
            ) : !supported ? (
              <>
                <Text style={styles.boxTitle}>Device location unavailable</Text>
                <Text style={styles.boxText}>
                  Device location requires HTTPS (or localhost) on web and a browser/device with location support.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.boxTitle}>
                  {status === 'denied' ? 'Location permission denied' : 'Location sharing is off'}
                </Text>
                <Text style={styles.boxText}>
                  {error ||
                    'Share this device’s location to see your blue dot on the map, nearby running trains and stations, and optionally use it as the live position of the train you are on.'}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                  <Pressable onPress={onRetry} style={[styles.smallBtn, styles.tryBtn]}>
                    <Text style={[styles.smallBtnText, { color: '#e0f2fe' }]}>Try again</Text>
                  </Pressable>
                  <Pressable onPress={onClose} style={styles.smallBtn}>
                    <Text style={styles.smallBtnText}>Close</Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        ) : (
          <>
            <View style={styles.locationBox}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <View style={styles.liveDot} />
                  <Text style={styles.locationTitle}>Device location active</Text>
                </View>
                <Text style={styles.accuracy}>±{Math.round(fix.accuracyM)} m</Text>
              </View>
              <Text style={styles.coords}>
                {fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                <Pressable onPress={onCenter} style={[styles.smallBtn, styles.centerBtn]}>
                  <Navigation size={12} color="#e0f2fe" />
                  <Text style={[styles.smallBtnText, { color: '#e0f2fe' }]}>Center map</Text>
                </Pressable>
                <Pressable onPress={onStop} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Stop</Text>
                </Pressable>
              </View>
              <Text style={styles.locNote}>Stays on this device; nothing is uploaded or shared.</Text>
            </View>

            {gpsTrainId && (
              <View style={styles.gpsBox}>
                <Crosshair size={14} color={C.sky} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.gpsTitle} numberOfLines={1}>
                    Onboard GPS → {gpsLabel}
                  </Text>
                  <Text style={styles.gpsSub}>Only visible on this device</Text>
                </View>
                <Pressable onPress={onStopGps} style={styles.stopGpsBtn}>
                  <Text style={styles.smallBtnText}>Stop</Text>
                </Pressable>
              </View>
            )}

            <View>
              <View style={styles.sectionHead}>
                <TrainFront size={12} color="rgba(232,121,249,0.75)" />
                <Text style={styles.sectionTitle}>NEAREST RUNNING TRAINS</Text>
              </View>
              {nearestTrains.length === 0 ? (
                <Text style={styles.emptyText}>No running trains right now.</Text>
              ) : (
                nearestTrains.map(({ live, km }) => {
                  const meta = CATEGORIES[live.train.cat] ?? CATEGORIES[3];
                  const delay = live.live?.delayMin;
                  return (
                    <Pressable
                      key={live.train.id}
                      onPress={() => {
                        onSelectTrain(live.train.id);
                        onClose();
                      }}
                      style={({ pressed }) => [styles.trainRow, pressed && { backgroundColor: C.panelHover }]}
                    >
                      <View style={[styles.rowDot, { backgroundColor: meta.color }]} />
                      <Text style={styles.rowId}>{live.train.id}</Text>
                      <Text style={styles.rowName} numberOfLines={1}>
                        {live.route?.name ?? live.train.name}
                      </Text>
                      {live.live?.gps ? (
                        <View style={styles.gpsPill}>
                          <Text style={styles.gpsPillText}>GPS</Text>
                        </View>
                      ) : delay != null && delay > 5 ? (
                        <View style={styles.delayPill}>
                          <Text style={styles.delayPillText}>{formatDelayMinutes(delay)}</Text>
                        </View>
                      ) : null}
                      <Text style={styles.kmText}>{live.live?.gps ? 'your GPS' : fmtDist(km)}</Text>
                    </Pressable>
                  );
                })
              )}
            </View>

            <View>
              <View style={styles.sectionHead}>
                <MapPin size={12} color="rgba(232,121,249,0.75)" />
                <Text style={styles.sectionTitle}>NEAREST STATIONS</Text>
              </View>
              {nearestStations.map(({ idx, code, name, km }) => (
                <Pressable
                  key={`${code}-${idx}`}
                  onPress={() => {
                    onSelectStation(idx);
                    onClose();
                  }}
                  style={({ pressed }) => [styles.stationRow, pressed && { backgroundColor: C.panelHover }]}
                >
                  <Text style={styles.stationCode}>{code}</Text>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {prettyStation(name)}
                  </Text>
                  <Text style={styles.kmText}>{fmtDist(km)}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.footnote}>
              Distances are straight-line from your device. Onboard GPS replaces a train’s estimated position only
              while you are actually travelling on it.
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    zIndex: 35,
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
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSoft,
  },
  headerIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.28)',
    backgroundColor: 'rgba(56,189,248,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: { fontFamily: F.bodySemi, fontSize: 8, letterSpacing: 1.5, color: C.textDim },
  title: { fontFamily: F.displaySemi, fontSize: 14.5, color: '#fff', marginTop: 1 },
  closeBtn: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  box: { borderRadius: 13, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, padding: 12 },
  boxTitle: { fontFamily: F.bodyMedium, fontSize: 12, color: 'rgba(255,255,255,0.82)' },
  boxText: { fontFamily: F.body, fontSize: 10.5, lineHeight: 16, color: C.textMid, marginTop: 6 },
  smallBtn: {
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
    marginTop: 8,
    ...hoverPointer,
  },
  tryBtn: { borderColor: 'rgba(56,189,248,0.32)', backgroundColor: 'rgba(56,189,248,0.12)' },
  smallBtnText: { fontFamily: F.bodyMedium, fontSize: 10.5, color: C.textMid },
  locationBox: {
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.22)',
    backgroundColor: 'rgba(56,189,248,0.055)',
    padding: 10,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.sky },
  locationTitle: { fontFamily: F.bodySemi, fontSize: 10.5, color: '#bae6fd' },
  accuracy: { fontFamily: F.mono, fontSize: 9.5, color: C.textMid },
  coords: { fontFamily: F.mono, fontSize: 9.5, color: C.textDim, marginTop: 5 },
  centerBtn: { flex: 1, borderColor: 'rgba(56,189,248,0.28)', backgroundColor: 'rgba(56,189,248,0.1)', marginTop: 0 },
  locNote: { fontFamily: F.body, fontSize: 9, color: C.textFaint, marginTop: 7 },
  gpsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.28)',
    backgroundColor: 'rgba(56,189,248,0.06)',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  gpsTitle: { fontFamily: F.bodyMedium, fontSize: 10.5, color: '#e0f2fe' },
  gpsSub: { fontFamily: F.body, fontSize: 9, color: C.textDim, marginTop: 1 },
  stopGpsBtn: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panelSoft,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, paddingBottom: 4 },
  sectionTitle: { fontFamily: F.bodySemi, fontSize: 8.5, letterSpacing: 1.5, color: C.textDim },
  emptyText: { fontFamily: F.body, fontSize: 10.5, color: C.textDim, paddingHorizontal: 4, paddingVertical: 5 },
  trainRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 5, paddingVertical: 6, borderRadius: 9, ...hoverPointer },
  stationRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 5, paddingVertical: 6, borderRadius: 9, ...hoverPointer },
  rowDot: { width: 6, height: 6, borderRadius: 3 },
  rowId: { width: 36, fontFamily: F.monoSemi, fontSize: 10.5, color: 'rgba(245,208,254,0.88)' },
  rowName: { flex: 1, fontFamily: F.bodyMedium, fontSize: 11.5, color: 'rgba(255,255,255,0.88)' },
  stationCode: { width: 42, fontFamily: F.monoSemi, fontSize: 10, color: C.textMid },
  kmText: { fontFamily: F.mono, fontSize: 9.5, color: C.textMid, minWidth: 46, textAlign: 'right' },
  gpsPill: { borderWidth: 1, borderColor: 'rgba(56,189,248,0.3)', backgroundColor: 'rgba(56,189,248,0.1)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  gpsPillText: { fontFamily: F.bodyBold, fontSize: 7.5, letterSpacing: 0.7, color: '#bae6fd' },
  delayPill: { borderWidth: 1, borderColor: 'rgba(251,191,36,0.28)', backgroundColor: 'rgba(251,191,36,0.1)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  delayPillText: { fontFamily: F.monoSemi, fontSize: 8, color: 'rgba(253,230,138,0.92)' },
  footnote: { fontFamily: F.body, fontSize: 9, lineHeight: 14, color: C.textFaint, paddingHorizontal: 4 },
});

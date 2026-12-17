import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Crosshair, LocateFixed, Minus, Moon, Plus, Sun } from 'lucide-react-native';
import type { BasemapKey, DeviceLocationStatus } from '../core/types';
import { C, F, glassShadow } from '../theme';

interface MapControlsProps {
  basemap: BasemapKey;
  locationStatus: DeviceLocationStatus;
  locationActive: boolean;
  desktop: boolean;
  onLocate: () => void;
  onToggleBasemap: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

const hoverPointer = Platform.select({ web: { cursor: 'pointer' } as object, default: {} });

function CtrlButton({
  label,
  onPress,
  active = false,
  children,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.ctrlBtn,
        active && { backgroundColor: 'rgba(56,189,248,0.2)' },
        pressed && { backgroundColor: 'rgba(255,255,255,0.12)' },
      ]}
    >
      {children}
    </Pressable>
  );
}

export function MapControls({
  basemap,
  locationStatus,
  locationActive,
  desktop,
  onLocate,
  onToggleBasemap,
  onZoomIn,
  onZoomOut,
  onReset,
}: MapControlsProps) {
  const insets = useSafeAreaInsets();
  const day = basemap === 'light';
  return (
    <>
      <View
        style={[
          styles.controls,
          { left: desktop ? 16 : 10, bottom: insets.bottom + 26 },
          desktop && { bottom: 34 },
        ]}
      >
        <CtrlButton label="Zoom in" onPress={onZoomIn}>
          <Plus size={16} color={C.textSoft} />
        </CtrlButton>
        <CtrlButton label="Zoom out" onPress={onZoomOut}>
          <Minus size={16} color={C.textSoft} />
        </CtrlButton>
        <View style={styles.divider} />
        <CtrlButton label="Reset to India view" onPress={onReset}>
          <LocateFixed size={16} color={C.textSoft} />
        </CtrlButton>
        <View style={styles.divider} />
        <CtrlButton
          label={locationActive ? 'My location & nearby trains' : 'Show my location & nearby trains'}
          onPress={onLocate}
          active={locationActive || locationStatus === 'requesting'}
        >
          <Crosshair size={16} color={locationActive || locationStatus === 'requesting' ? C.sky : C.textSoft} />
        </CtrlButton>
        <View style={styles.divider} />
        <Pressable
          onPress={onToggleBasemap}
          accessibilityRole="button"
          accessibilityLabel={day ? 'Switch to night map' : 'Switch to day map'}
          style={({ pressed }) => [styles.themeBtn, pressed && { backgroundColor: 'rgba(255,255,255,0.1)' }]}
        >
          {day ? <Moon size={14} color="rgba(125,211,252,0.85)" /> : <Sun size={14} color="rgba(253,224,71,0.9)" />}
          {desktop && <Text style={styles.themeText}>{day ? 'Night map' : 'Day map'}</Text>}
        </Pressable>
      </View>

      <View pointerEvents="none" style={[styles.attribution, { bottom: insets.bottom + 6 }]}>
        <Text style={styles.attributionText} numberOfLines={desktop ? 1 : 2}>
          Use at your own risk · Not affiliated with Indian Railways · Basemap © Esri, HERE, Garmin, © OpenStreetMap
          contributors · Timetable: Indian Railway Data / DataMeet
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  controls: {
    position: 'absolute',
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
    padding: 4,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
    ...glassShadow,
  },
  ctrlBtn: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', ...hoverPointer },
  divider: { width: 1, height: 20, backgroundColor: C.border, marginHorizontal: 2 },
  themeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 8,
    ...hoverPointer,
  },
  themeText: { fontFamily: F.bodyMedium, fontSize: 11, color: C.textSoft },
  attribution: { position: 'absolute', left: 12, right: 12, zIndex: 20 },
  attributionText: { fontFamily: F.body, fontSize: 8.5, lineHeight: 12, color: 'rgba(255,255,255,0.38)' },
});

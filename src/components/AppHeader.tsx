import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COMING_SOON, notify } from '@/lib/notify';
import { usePrivacy } from '@/lib/privacy';
import { spacing, toggleTheme, useColors, useIsDark, useThemed, type Colors } from '@/theme';

/** The FLOman logo (the web's floman-logo.png, 2400 x 474): `height` sets its size. */
export function Logo({ height = 26 }: { height?: number }) {
  return <Image source={require('../../assets/floman-logo.png')} style={{ height, width: height * (2400 / 474) }} resizeMode="contain" accessibilityRole="image" accessibilityLabel="FLOman" />;
}

type IconButtonProps = { icon: React.ComponentProps<typeof Ionicons>['name']; color: string; label: string; onPress: () => void };

/** An icon-only button: a 44 pt hit area, a press state, and a label for the screen reader. */
function IconButton({ icon, color, label, onPress }: IconButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [iconStyles.button, pressed && { opacity: 0.5 }]}
    >
      <Ionicons name={icon} size={26} color={color} />
    </Pressable>
  );
}

/** The top bar: the logo, then search, privacy (eye), the light/dark sun, and the bell (notifications come later). */
export function AppHeader() {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const dark = useIsDark();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { hidden, toggle } = usePrivacy();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 6 }]}>
      <Logo />
      <View style={styles.icons}>
        <IconButton icon="search-outline" color={colors.ink} label="Search" onPress={() => router.push('/search')} />
        <IconButton
          icon={hidden ? 'eye-off-outline' : 'eye-outline'}
          color={hidden ? colors.brandText : colors.ink}
          label={hidden ? 'Show amounts and names' : 'Hide amounts and names'}
          onPress={toggle}
        />
        <IconButton
          icon={dark ? 'sunny' : 'moon'}
          color={dark ? '#FBBF24' : colors.ink}
          label={dark ? 'Switch to light' : 'Switch to dark'}
          onPress={toggleTheme}
        />
        <IconButton icon="notifications-outline" color={colors.ink} label="Notifications" onPress={() => notify(COMING_SOON)} />
      </View>
    </View>
  );
}

const iconStyles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md,
      paddingBottom: 6, backgroundColor: c.background, borderBottomWidth: 1, borderBottomColor: c.divider,
    },
    // Four 44 pt buttons with a little space between them (accessibility.md: spacing matters as much as size).
    icons: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  });

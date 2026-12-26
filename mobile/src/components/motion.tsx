import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";

/** Rises and fades in once. `index` staggers neighbours. */
export function Appear({ index = 0, style, children }: { index?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(progress, { toValue: 1, duration: 380, delay: Math.min(index, 8) * 55, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [progress, index]);
  return (
    <Animated.View style={[style, { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/** Springs in from slightly small and turned; for charts and maps. */
export function Bloom({ replay, children }: { replay?: unknown; children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    progress.setValue(0);
    Animated.spring(progress, { toValue: 1, friction: 7, tension: 45, useNativeDriver: true }).start();
  }, [progress, replay]);
  return (
    <Animated.View style={{ opacity: progress, transform: [
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) },
      { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ["-24deg", "0deg"] }) },
    ] }}>
      {children}
    </Animated.View>
  );
}

/** Style for anything tappable: it gives under the finger. */
export const pressed = (style: StyleProp<ViewStyle>) => ({ pressed: down }: { pressed: boolean }): StyleProp<ViewStyle> =>
  [style, down && { transform: [{ scale: 0.97 }], opacity: 0.85 }];

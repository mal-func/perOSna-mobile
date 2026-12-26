import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, LayoutAnimation, type StyleProp, type TextStyle, Text, type ViewStyle } from "react-native";

/**
 * All movement in one place. It follows the phone's "remove animations"
 * setting: with that on, things simply appear and nothing loops.
 */
let reduced = false;
void AccessibilityInfo.isReduceMotionEnabled().then((value) => { reduced = value; });
AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => { reduced = value; });

const out = Easing.bezier(0.16, 1, 0.3, 1);

/** A value that runs 0 to 1 once on mount, and again when `replay` changes. */
function useEntrance(duration: number, delay = 0, replay?: unknown) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    const run = Animated.timing(progress, { toValue: 1, duration, delay, easing: out, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [progress, duration, delay, replay]);
  return progress;
}

/** Rises, fades and settles. `index` staggers neighbours. */
export function Appear({ index = 0, style, children }: { index?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useEntrance(520, Math.min(index, 9) * 55);
  return (
    <Animated.View style={[style, { opacity: progress, transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
    ] }]}>
      {children}
    </Animated.View>
  );
}

/** Grows up into place; for bars and timeline blocks. */
export function Grow({ index = 0, children }: { index?: number; children: ReactNode }) {
  const progress = useEntrance(600, 120 + Math.min(index, 12) * 45);
  return (
    <Animated.View style={{ opacity: progress, transform: [{ scaleY: progress.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }) }] }}>
      {children}
    </Animated.View>
  );
}

/** Springs in from slightly small and turned; for charts and maps. */
export function Bloom({ replay, children }: { replay?: unknown; children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    Animated.spring(progress, { toValue: 1, friction: 7, tension: 40, useNativeDriver: true }).start();
  }, [progress, replay]);
  return (
    <Animated.View style={{ opacity: progress, transform: [
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) },
      { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ["-28deg", "0deg"] }) },
    ] }}>
      {children}
    </Animated.View>
  );
}

/** A picture drifting gently closer as its page opens. */
export function Settle({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useEntrance(1100);
  return <Animated.View style={[style, { transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1.14, 1] }) }] }]}>{children}</Animated.View>;
}

/** Springs into view after the page has arrived; for the floating button. */
export function PopIn({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    Animated.spring(progress, { toValue: 1, delay: 280, friction: 5, tension: 70, useNativeDriver: true }).start();
  }, [progress]);
  return <Animated.View style={[style, { opacity: progress, transform: [{ scale: progress }] }]}>{children}</Animated.View>;
}

/** Breathes while something is running. */
export function Pulse({ colour, size = 10 }: { colour: string; size?: number }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.timing(progress, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [progress]);
  return (
    <Animated.View style={{ width: size, height: size }}>
      <Animated.View style={{ position: "absolute", width: size, height: size, borderRadius: size / 2, backgroundColor: colour,
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }), transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 2.8] }) }] }} />
      <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colour }} />
    </Animated.View>
  );
}

/** A sheet that springs up from the bottom edge. */
export function Rise({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.spring(progress, { toValue: 1, friction: 9, tension: 60, useNativeDriver: true }).start();
  }, [progress]);
  return <Animated.View style={[style, { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }) }] }]}>{children}</Animated.View>;
}

/** Hops when it becomes the chosen one; for tab icons. */
export function Hop({ active, children }: { active: boolean; children: ReactNode }) {
  const progress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced || !active) { progress.setValue(1); return; }
    progress.setValue(0.6);
    Animated.spring(progress, { toValue: 1, friction: 3, tension: 120, useNativeDriver: true }).start();
  }, [progress, active]);
  return <Animated.View style={{ transform: [{ scale: progress }] }}>{children}</Animated.View>;
}

/** A number (0 to 1) that travels to its target; for drawing charts in. */
export function useSweep(replay: unknown, duration = 850): number {
  const [value, setValue] = useState(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) { setValue(1); return; }
    let frame = 0;
    let first = 0;
    const step = (time: number) => {
      first ||= time;
      const part = Math.min(1, (time - first) / duration);
      setValue(1 - (1 - part) ** 3);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    setValue(0);
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [replay, duration]);
  return value;
}

/** Text that counts up to its value. */
export function CountUp({ value, format, style, numberOfLines }: { value: number; format: (value: number) => string; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  const sweep = useSweep(value, 700);
  return <Text numberOfLines={numberOfLines} adjustsFontSizeToFit={numberOfLines === 1} style={style}>{format(sweep === 1 ? value : Math.round(value * sweep))}</Text>;
}

/** Call just before a change that adds, removes or reorders things on screen. */
export function glide(): void {
  if (!reduced) LayoutAnimation.configureNext(LayoutAnimation.create(280, "easeInEaseOut", "opacity"));
}

/** Style for anything tappable: it gives under the finger. */
export const pressed = (style: StyleProp<ViewStyle>) => ({ pressed: down }: { pressed: boolean }): StyleProp<ViewStyle> =>
  [style, down && { transform: [{ scale: 0.96 }], opacity: 0.85 }];

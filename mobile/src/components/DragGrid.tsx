import { useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, View, type LayoutRectangle } from "react-native";

import { moveTo, nearestSlot } from "../timeline/reorder";
import { glide } from "./motion";

/**
 * A two-column wall whose tiles can be rearranged: hold one, drag it to a new
 * place and let go. `render` gives each tile its long-press handlers.
 */
export function DragGrid<T extends { id: string }>({ items, render, onReorder, onDragging }: {
  items: T[];
  render: (item: T, index: number, hold: { onLongPress: () => void; onPressOut: () => void }) => ReactNode;
  onReorder: (ids: string[]) => void;
  /** True while a tile is held, so the page can stay still. */
  onDragging: (dragging: boolean) => void;
}) {
  const [held, setHeld] = useState<string | null>(null);
  const armed = useRef<string | null>(null);
  const dragging = useRef(false);
  const offset = useRef(new Animated.ValueXY()).current;
  const slots = useRef(new Map<string, LayoutRectangle>());
  const latest = useRef({ items, onReorder, onDragging });
  latest.current = { items, onReorder, onDragging };

  const release = () => {
    armed.current = null;
    dragging.current = false;
    offset.setValue({ x: 0, y: 0 });
    setHeld(null);
    latest.current.onDragging(false);
  };
  const drop = (dx: number, dy: number) => {
    const ids = latest.current.items.map((item) => item.id);
    const from = armed.current ? ids.indexOf(armed.current) : -1;
    const start = armed.current ? slots.current.get(armed.current) : undefined;
    if (from >= 0 && start) {
      const to = nearestSlot(ids.map((id) => slots.current.get(id)), start.x + start.width / 2 + dx, start.y + start.height / 2 + dy);
      if (to !== from) { glide(); latest.current.onReorder(moveTo(ids, from, to)); }
    }
    release();
  };
  const [responder] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: () => armed.current !== null,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { dragging.current = true; },
    onPanResponderMove: (_, state) => offset.setValue({ x: state.dx, y: state.dy }),
    onPanResponderRelease: (_, state) => drop(state.dx, state.dy),
    onPanResponderTerminate: release,
  }));

  return (
    <View {...responder.panHandlers} style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 14 }}>
      {items.map((item, index) => <Animated.View key={item.id} onLayout={(event) => { slots.current.set(item.id, event.nativeEvent.layout); }}
        style={[{ width: "48%" }, held === item.id ? { zIndex: 2, elevation: 8, opacity: 0.92, transform: [...offset.getTranslateTransform(), { scale: 1.04 }] } : null]}>
        {render(item, index, {
          onLongPress: () => { armed.current = item.id; setHeld(item.id); latest.current.onDragging(true); },
          // Held and let go without moving: put it back down.
          onPressOut: () => setTimeout(() => { if (armed.current === item.id && !dragging.current) release(); }, 50),
        })}
      </Animated.View>)}
    </View>
  );
}

import { Pressable, Text, View } from "react-native";

import { summarise, type Transaction } from "../db/ledger";
import { currentBudget, summariseBudget, usedByDay, type Budget } from "../db/money";
import { formatAmount, type ResourceType } from "../db/resources";
import { dayFromKey } from "../timeline/month";
import { pressed } from "./motion";
import { Chip, color, ui } from "./ui";

const shortDay = (key: string) => dayFromKey(key).toLocaleDateString([], { day: "numeric", month: "short" });

/** A counted resource: what is left, how the budget is going, and the last week day by day. */
export function ResourceCard({ type, rows, budgets, since, due, onOpen, onSetOpening }: {
  type: ResourceType; rows: Transaction[]; budgets: Budget[]; since: string | null; due: number; onOpen: () => void; onSetOpening: () => void;
}) {
  const amount = (value: number) => formatAmount(type, type.id, value);
  const sum = summarise(rows, since);
  const funded = rows.some((row) => row.kind === "opening" || (row.kind === "addition" && !row.reversed));
  const budget = currentBudget(budgets);
  const used = budget ? summariseBudget(budget, rows, []).consumed : 0;
  const over = budget ? used > budget.amount : false;
  const week = usedByDay(rows);
  const peak = Math.max(...week.map((item) => item.used));
  const money = type.id === "resource-money";

  return (
    <Pressable accessibilityRole="button" onPress={onOpen} style={pressed([ui.card, { gap: 8 }])}>
      <Text style={ui.label}>{type.name.toLocaleUpperCase()}{funded ? " BALANCE" : ""}</Text>
      {funded ? <Text style={ui.heading}>{amount(sum.balance)}</Text>
        : <View style={{ alignSelf: "flex-start" }}><Chip label="Set an opening balance" onPress={onSetOpening} /></View>}
      {budget ? <View style={{ gap: 4 }}>
        <Text style={[ui.text, { color: over ? color.danger : color.text }]}>{amount(used)} of {amount(budget.amount)} budget used</Text>
        <View style={{ height: 10, borderRadius: 5, overflow: "hidden", backgroundColor: color.raised }}>
          <View style={{ height: 10, width: `${budget.amount ? Math.min(100, (used / budget.amount) * 100) : used ? 100 : 0}%`, backgroundColor: over ? color.danger : color.accent }} />
        </View>
        <Text style={ui.muted}>{shortDay(budget.start_date)} to {shortDay(budget.end_date)}{over ? ` · over by ${amount(used - budget.amount)}` : ""}</Text>
      </View> : <Text style={ui.muted}>No budget allocated for this period.</Text>}
      <View style={ui.row}>
        <Text style={ui.muted}>{money ? "Money spent" : "Used"}</Text><Text style={ui.text}>{amount(sum.consumed)}</Text>
        {sum.added ? <><Text style={ui.muted}>· added</Text><Text style={ui.text}>{amount(sum.added)}</Text></> : null}
      </View>
      <Text style={ui.muted}>Last 7 days</Text>
      {peak ? <View accessible accessibilityLabel={week.map((item) => `${shortDay(item.day)} ${amount(item.used)}`).join(", ")} style={{ flexDirection: "row", gap: 6, alignItems: "flex-end" }}>
        {week.map((item) => <View key={item.day} style={{ flex: 1, alignItems: "center", gap: 3 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[ui.muted, { fontSize: 10 }]}>{item.used ? Math.round(item.used).toLocaleString() : ""}</Text>
          <View style={{ width: "100%", height: item.used ? Math.max(4, (item.used / peak) * 64) : 2, borderRadius: 3, backgroundColor: item.used ? color.accent : color.line }} />
          <Text style={[ui.muted, { fontSize: 10 }]}>{dayFromKey(item.day).toLocaleDateString([], { weekday: "narrow" })}</Text>
        </View>)}
      </View> : <Text style={ui.muted}>Nothing used in the last 7 days.</Text>}
      {due ? <Text style={ui.link}>{due} repeating entr{due === 1 ? "y" : "ies"} to confirm</Text> : null}
      <Text style={ui.muted}>Budget, repeating money and history ›</Text>
    </Pressable>
  );
}

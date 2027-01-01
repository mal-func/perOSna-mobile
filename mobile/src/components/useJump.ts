import { useState } from "react";
import type { SQLiteDatabase } from "expo-sqlite";

import { activityPicture } from "../covers/keys";
import { listCovers } from "../db/covers";
import { returnCandidates, type Candidate } from "../db/insights";
import { JUMP_LABEL, type JumpSort } from "../db/jump";
import { childrenOf, loadTree, pathOf, subtree } from "../db/views";
import { readOpened } from "../opened";
import type { JumpChoice, Picture } from "./ReturnFeed";
import { useData } from "./ui";

/** Candidates for the chosen view. With `nodeId` it stays inside that item. */
export function useJump(db: SQLiteDatabase, nodeId: string | null) {
  const [choice, setChoice] = useState("recent");
  const { data } = useData(async () => {
    const tree = await loadTree(db);
    const areaChoice = choice.startsWith("area:") ? choice.slice(5) : null;
    const scopeId = nodeId ?? areaChoice;
    const candidates: Candidate[] = await returnCandidates(db, tree, Date.now(), 8, {
      scope: scopeId ? subtree(tree, scopeId) : undefined,
      sort: areaChoice ? "recent" : choice as JumpSort, opened: await readOpened(),
    });
    const covers = await listCovers(db);
    const sorts = (["recent", "most", "least", ...(nodeId ? ["opened"] : [])] as JumpSort[]).map((key) => ({ key, label: JUMP_LABEL[key] }));
    const areas: JumpChoice[] = nodeId ? [] : childrenOf(tree, null, "life_area").map((area) => ({ key: `area:${area.id}`, label: area.title }));
    return {
      candidates,
      choices: [...sorts.slice(0, 1), ...areas, ...sorts.slice(1)] as JumpChoice[],
      picture: (id: string): Picture => {
        const chain = [...pathOf(tree, id), tree.get(id)!];
        const found = chain.find((node) => node.type === "life_area");
        const area = found && { id: found.id, title: found.title, photo: covers.get(found.id) };
        const activity = chain.find((node) => node.type === "activity");
        if (activity) return { id: activity.id, title: activity.title, photo: activityPicture({ id: activity.id, title: activity.title, photo: covers.get(activity.id) }, area) };
        return area ?? { id, title: tree.get(id)!.title, photo: covers.get(id) };
      },
    };
  }, [db, nodeId, choice]);
  return { data, choice, setChoice };
}

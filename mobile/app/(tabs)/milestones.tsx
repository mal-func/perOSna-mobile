import { NodeWorkspace } from "../../src/components/NodeWorkspace";

export default function MilestonesScreen() {
  return <NodeWorkspace
    eyebrow="LIFE EVENTS & PROGRESS"
    title="Milestones"
    description="Collect meaningful events and moments across your life. Link them to people, projects, activities and life areas from the Graph or item detail views."
    nodeTypes={["event", "moment"]}
    createType="event"
  />;
}

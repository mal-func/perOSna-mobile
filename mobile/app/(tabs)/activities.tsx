import { NodeWorkspace } from "../../src/components/NodeWorkspace";

export default function ActivitiesScreen() {
  return <NodeWorkspace
    eyebrow="WHAT YOU ARE DOING"
    title="Activities"
    description="Activities, projects and pursuits. Open one to set its state, see where you left off and start focusing."
    nodeTypes={["activity", "project", "pursuit"]}
    createType="project"
  />;
}

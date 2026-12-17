import { NodeWorkspace } from "../../src/components/NodeWorkspace";

export default function ResourcesScreen() {
  return <NodeWorkspace
    eyebrow="KNOWLEDGE & REFERENCE"
    title="Resources"
    description="Organize resources, artifacts, topics and chapters as reusable knowledge. Connect them to the pursuits, activities and projects where they matter."
    nodeTypes={["resource", "artifact", "topic", "chapter"]}
    createType="resource"
  />;
}

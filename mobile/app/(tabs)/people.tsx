import { NodeWorkspace } from "../../src/components/NodeWorkspace";

export default function PeopleScreen() {
  return <NodeWorkspace
    eyebrow="PEOPLE & SOCIAL CONTEXT"
    title="People"
    description="Keep people, relationships and social context connected to the rest of your life graph. Open any person to edit details and inspect their connections."
    nodeTypes={["person"]}
    createType="person"
  />;
}

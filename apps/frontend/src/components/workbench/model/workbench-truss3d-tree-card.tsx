"use client";

import { NodeValue, WorkbenchHierarchy } from "./workbench-hierarchy";

type Truss3dTreeNodeRow = {
  index: number;
  id: string;
  x: number;
  y: number;
  z: number;
  draft: boolean;
};

type Truss3dTreeElementRow = {
  index: number;
  id: string;
  nodeI: string | number;
  nodeJ: string | number;
  property: string;
};

type WorkbenchTruss3dTreeCardProps = {
  title: string;
  nodeLabel: string;
  memberLabel: string;
  hint: string;
  nodeILabel: string;
  nodeJLabel: string;
  propertyLabel: string;
  propertySymbol: string;
  nodes: Truss3dTreeNodeRow[];
  elements: Truss3dTreeElementRow[];
  onSelectNode: (index: number) => void;
  onSelectElement: (index: number) => void;
};

export function WorkbenchTruss3dTreeCard({
  title,
  nodeLabel,
  memberLabel,
  hint,
  nodeILabel,
  nodeJLabel,
  propertyLabel,
  propertySymbol,
  nodes,
  elements,
  onSelectNode,
  onSelectElement,
}: WorkbenchTruss3dTreeCardProps) {
  return <WorkbenchHierarchy title={title} hint={hint}
    nodes={{
      label: nodeLabel,
      rows: nodes,
      layout: "model-tree-node-values",
      onPick: onSelectNode,
      columns: <><span>ID</span><span>X</span><span>Y</span><span>Z</span></>,
      rowClass: node => node.draft ? "table-like__row--draft" : "",
      render: node => <>
        <strong title={node.id}>{node.id}</strong>
        <NodeValue axis="X" value={node.x} />
        <NodeValue axis="Y" value={node.y} />
        <NodeValue axis="Z" value={node.z} />
      </>,
    }}
    members={{
      label: memberLabel,
      rows: elements,
      onPick: onSelectElement,
      layout: "model-tree-spacer",
      columns: <>
        <span>ID</span>
        <span title={nodeILabel} aria-label={nodeILabel}>i</span>
        <span title={nodeJLabel} aria-label={nodeJLabel}>j</span>
        <span title={propertyLabel} aria-label={propertyLabel}>{propertySymbol}</span>
      </>,
      render: element => <>
        <strong>{element.id}</strong><span>{element.nodeI}</span><span>{element.nodeJ}</span>
        <span title={element.property}>{element.property}</span>
      </>,
    }}
  />;
}

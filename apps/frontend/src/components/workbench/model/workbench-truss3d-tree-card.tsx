"use client";

import { WorkbenchHierarchy } from "./workbench-hierarchy";

type Truss3dTreeNodeRow = {
  index: number;
  id: string;
  x: string;
  y: string;
  z: string;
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
      onPick: onSelectNode,
      columns: <><span>ID</span><span>X</span><span>Y</span><span>Z</span></>,
      rowClass: node => node.draft ? "table-like__row--draft" : "",
      render: node => <><strong>{node.id}</strong><span>{node.x}</span><span>{node.y}</span><span>{node.z}</span></>,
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

import type { Node, Edge } from 'reactflow';

export type DeviceKind = 'tank' | 'ingredientTank' | 'pump' | 'valve' | 'mixer' | 'heating' | 'cooling' | 'sensor';
export type PLCValueType = 'BOOL' | 'REAL' | 'INT' | 'DINT' | 'TIME';
export type DeviceTag = { key: string; label: string; address: string; type: PLCValueType; direction: 'read' | 'write' };
export type DeviceData = {
  label: string; kind: DeviceKind; tagPrefix: string; description: string;
  parameters: Record<string, string | number | boolean>;
  tags: DeviceTag[];
  plcValues?: Record<string, string | number | boolean>;
};
export type DeviceNode = Node<DeviceData>;
export type PipeData = { label: string; diameter: number; length: number; material: string; flowDirection: 'forward' | 'reverse'; medium: string };
export type PipeEdge = Edge<PipeData>;

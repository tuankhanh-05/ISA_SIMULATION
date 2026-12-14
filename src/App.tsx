import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import ReactFlow, {
  addEdge,
  Background,
  Controls,
  MiniMap,
  Panel,
  useEdgesState,
  useNodesState,
  useReactFlow,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type Node,
  type OnConnect,
} from "reactflow";
import {
  Activity,
  Box,
  Cable,
  Copy,
  FolderOpen,
  Gauge,
  Layers3,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
  X,
  PanelLeft,
  Workflow,
  Zap,
  RotateCcw,
  CloudUpload,
} from "lucide-react";
import DeviceNode from "./DeviceNode";
import PLCPanel from "./components/PLCPanel";
import { catalog, createDevice } from "./catalog";
import type { DeviceKind, DeviceData, PipeData, DeviceTag } from "./types";

const nodeTypes = { device: DeviceNode };
const initialNodes: Node<DeviceData>[] = [
  {
    id: "tank-001",
    type: "device",
    position: { x: 100, y: 140 },
    data: createDevice("tank", "tank-001"),
  },
  {
    id: "pump-001",
    type: "device",
    position: { x: 390, y: 190 },
    data: createDevice("pump", "pump-001"),
  },
  {
    id: "tank-002",
    type: "device",
    position: { x: 700, y: 140 },
    data: createDevice("tank", "tank-002"),
  },
];
const defaultPipe: PipeData = {
  label: "Pipe",
  diameter: 50,
  length: 3,
  material: "Stainless steel 304",
  flowDirection: "forward",
  medium: "Liquid",
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
function applyPlcCommands(
  kind: DeviceData["kind"],
  parameters: DeviceData["parameters"],
  values: Record<string, unknown>,
) {
  const p = { ...parameters };
  const bit = (key: string) => {
    const v = values[key];
    return (
      v === true ||
      v === 1 ||
      v === "1" ||
      (typeof v === "string" && v.trim().toLowerCase() === "true")
    );
  };
  if (kind === "pump" || kind === "mixer") {
    // STOP priority; preserve the last CV so liquid keeps flowing during rotor coast-down.
    if (kind === "pump" && bit("stop")) {
      if (p.running) p.coastdownCv = clamp(Number(p.pumpCv ?? 0), 0, 100);
      p.running = false;
    } else if (bit("start")) {
      p.running = true;
      if (kind === "pump") p.coastdownCv = 0;
    }
    if (kind === "pump" && typeof values.pumpCv === "number")
      p.pumpCv = clamp(values.pumpCv, 0, 100);
    if (kind === "mixer" && bit("stop")) p.running = false;
    if (kind === "mixer" && typeof values.rpmSetpoint === "number")
      p.rpm = clamp(values.rpmSetpoint, 0, Math.max(1, Number(p.ratedSpeed ?? 1500)));
    if (kind === "mixer" && typeof values.mixingTimeCommand === "number")
      p.mixingTimeCommand = Math.max(0, values.mixingTimeCommand);
  } else if (kind === "valve") {
    // Separate PLC commands; CLOSE has priority. Movement and feedback are simulated over time.
    if (bit("close")) p.targetOpen = false;
    else if (bit("open")) p.targetOpen = true;
  } else if (kind === "tank") {
    if (typeof values.levelSetpoint === "number")
      p.levelSetpoint = Math.max(0, values.levelSetpoint);
    if (typeof values.targetVolume === "number")
      p.targetVolume = Math.max(0, values.targetVolume);
  } else if (kind === "heating") {
    // STOP has priority over both normal heating and preheating commands.
    p.enabled = bit("heatingStop")
      ? false
      : bit("heatingCommand") || bit("preheatingCommand");
    if (typeof values.temperatureCommand === "number")
      p.temperatureCommand = clamp(values.temperatureCommand, 0, 100);
  } else if (kind === "cooling") {
    // STOP has priority over both normal cooling and precooling commands.
    p.enabled = bit("coolingStop")
      ? false
      : bit("coolingCommand") || bit("precoolingCommand");
    if (typeof values.temperatureCommand === "number")
      p.temperatureCommand = clamp(values.temperatureCommand, 0, 100);
  }
  return p;
}
function feedbackForDevice(
  kind: DeviceData["kind"],
  p: DeviceData["parameters"],
) {
  if (kind === "pump")
    return {
      running: !!p.running,
      fault: !!p.fault,
      flowRate: Number(p.flowRate ?? 0),
      actualRpm: Number(p.actualRpm ?? 0),
    };
  if (kind === "mixer")
    return {
      running: !!p.running,
      rpm: Number(p.actualRpm ?? 0),
      volume: Number(p.volume ?? 0),
      level: Number(p.level ?? 0),
      emptyTank: Number(p.volume ?? 0) <= 0.001,
    };
  if (kind === "valve")
    return {
      valveOpenFeedback: Number(p.opening ?? 0) >= 99,
      valveCloseFeedback: Number(p.opening ?? 0) <= 1,
    };
  if (kind === "heating" || kind === "cooling")
    return { outletTemp: Number(p.outletTemp ?? 0), fault: !!p.fault };
  if (kind === "tank")
    return {
      level: Number(p.level ?? 0),
      temperature: Number(p.temperature ?? 25),
      volume: Number(p.volume ?? 0),
      emptyTank: Number(p.volume ?? 0) <= 0.001,
    };
  if (kind === "sensor")
    return { value: Number(p.value ?? 0), fault: !!p.fault };
  return {};
}
function normalizeDeviceTags(kind: DeviceData["kind"], tags: DeviceTag[]) {
  if (kind === "ingredientTank") return [];
  const aliases: Record<string, string> =
    kind === "pump"
      ? { speedSetpoint: "pumpCv" }
      : kind === "valve"
        ? { opened: "valveOpenFeedback" }
        : kind === "tank"
          ? {}
          : kind === "heating"
            ? { start: "heatingCommand", setpoint: "temperatureCommand" }
            : kind === "cooling"
              ? { start: "coolingCommand", setpoint: "temperatureCommand" }
              : {};
  const existing = new Map<string, DeviceTag>();
  (tags || []).forEach((tag) => existing.set(aliases[tag.key] || tag.key, tag));
  const templates = createDevice(kind, "normalize").tags;
  const feedbackKeys: Record<DeviceData["kind"], string[]> = {
    pump: ["running", "fault", "flowRate", "actualRpm"],
    tank: ["level", "temperature", "volume", "emptyTank"],
    ingredientTank: [],
    valve: ["valveOpenFeedback", "valveCloseFeedback"],
    mixer: ["running", "rpm", "volume", "level", "emptyTank"],
    heating: ["outletTemp", "fault"],
    cooling: ["outletTemp", "fault"],
    sensor: ["value", "fault"],
  };
  return templates.map((template) => {
    const old = existing.get(template.key);
    return {
      ...template,
      address: old?.address || "",
      type: template.key === "mixingTimeCommand" ? "TIME" : old?.type || template.type,
      direction: feedbackKeys[kind].includes(template.key)
        ? ("write" as const)
        : ("read" as const),
    };
  });
}

function Editor() {
  const [nodes, setNodes, onNodesChange] =
    useNodesState<DeviceData>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<PipeData>([]);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("My Process");
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState("Workspace sẵn sàng");
  // Runtime is always available for PLC polling; equipment itself only operates from PLC command tags.
  const isRunning = true;
  const [simSpeed, setSimSpeed] = useState(1);
  const [simTime, setSimTime] = useState(0);
  const [showLibrary, setShowLibrary] = useState(true);
  const [showProperties, setShowProperties] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const flow = useReactFlow();
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deployBusy, setDeployBusy] = useState(false);
  const [deploySummary, setDeploySummary] = useState(
    "Chưa Deploy tag cho Gateway.",
  );
  const [deviceMessage, setDeviceMessage] = useState(
    "Tag chưa được đọc từ PLC.",
  );
  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  useEffect(() => {
    // Only a running pump activates pipe flow. Mark every pipe in its connected
    // network, including segments beyond an open valve; mixers/heaters/coolers
    // never animate pipes by themselves.
    const activeEdgeIds = new Set<string>();
    const adjacency = new Map<string, { edgeId: string; otherId: string }[]>();
    for (const edge of edges) {
      adjacency.set(edge.source, [
        ...(adjacency.get(edge.source) || []),
        { edgeId: edge.id, otherId: edge.target },
      ]);
      adjacency.set(edge.target, [
        ...(adjacency.get(edge.target) || []),
        { edgeId: edge.id, otherId: edge.source },
      ]);
    }
    for (const pump of nodes.filter(
      (n) =>
        n.data.kind === "pump" &&
        (!!n.data.parameters.running ||
          Number(n.data.parameters.flowRate ?? 0) > 0.01),
    )) {
      const queue = [pump.id];
      const visited = new Set<string>([pump.id]);
      while (queue.length) {
        const id = queue.shift()!;
        const currentNode = nodes.find((n) => n.id === id);
        if (
          currentNode?.data.kind === "tank" ||
          currentNode?.data.kind === "mixer" ||
          currentNode?.data.kind === "ingredientTank"
        )
          continue;
        if (
          currentNode?.data.kind === "valve" &&
          Number(currentNode.data.parameters.opening ?? 0) < 99
        )
          continue;
        if (
          currentNode?.data.kind === "pump" &&
          id !== pump.id &&
          !currentNode.data.parameters.running &&
          Number(currentNode.data.parameters.flowRate ?? 0) <= 0.01
        )
          continue;
        for (const link of adjacency.get(id) || []) {
          activeEdgeIds.add(link.edgeId);
          if (!visited.has(link.otherId)) {
            visited.add(link.otherId);
            queue.push(link.otherId);
          }
        }
      }
    }
    setEdges((current) => {
      let changed = false;
      const updated = current.map((edge) => {
        const active = activeEdgeIds.has(edge.id);
        const stroke = active ? "#32d6e6" : "#38bdf8";
        if (
          edge.animated !== active ||
          edge.style?.stroke !== stroke ||
          edge.style?.strokeWidth !== 5
        )
          changed = true;
        return {
          ...edge,
          animated: active,
          style: { ...(edge.style || {}), stroke, strokeWidth: 5 },
        };
      });
      return changed ? updated : current;
    });
  }, [nodes, edges, setEdges]);

  const resetSimulation = () => {
    // Reset simulated runtime values only. Keep equipment, layout, pipes,
    // configuration and PLC Tag Mapping untouched. PLC remains the command master.
    setSimTime(0);
    setNodes((ns) =>
      ns.map((n) => {
        const p = { ...n.data.parameters };
        switch (n.data.kind) {
          case "tank":
            p.volume = 0;
            p.level = 0;
            p.liquidHeight = 0;
            p.fillRemainingSeconds = 0;
            p.temperature = 25;
            p.pressureSurface = 1.01325;
            p.bottomPressure = 1.01325;
            p.bottomPressureGauge = 0;
            p.bottomPressureAbsolute = 1.01325;
            break;
          case "ingredientTank":
            // Ingredient tanks are designed to remain always full.
            p.volume = Number(p.capacity ?? 999999);
            p.level = 100;
            p.temperature = 25;
            break;
          case "pump":
            p.running = false;
            p.actualRpm = 0;
            p.flowRate = 0;
            p.power = 0;
            p.coastdownCv = 0;
            p.suctionPressure = 1.01325;
            p.dischargePressure = 1.01325;
            p.differentialPressure = 0;
            break;
          case "valve":
            p.open = false;
            p.targetOpen = false;
            p.opening = 0;
            p.moving = false;
            break;
          case "mixer":
            p.running = false;
            p.actualRpm = 0;
            p.accelerationRpmPerSec = 0;
            p.mixingTime = 0;
            p.volume = 0;
            p.level = 0;
            p.liquidHeight = 0;
            p.fillRemainingSeconds = 0;
            p.temperature = 25;
            p.pressureSurface = 1.01325;
            p.bottomPressure = 1.01325;
            p.bottomPressureGauge = 0;
            p.bottomPressureAbsolute = 1.01325;
            break;
          case "heating":
          case "cooling":
            p.enabled = false;
            p.inletTemp = 25;
            p.outletTemp = 25;
            p.power = 0;
            p.wasEnabled = false;
            break;
          case "sensor":
            p.value = 0;
            p.fault = false;
            break;
        }
        return { ...n, data: { ...n.data, parameters: p } };
      }),
    );
    setToast("Runtime values reset · layout, configuration and PLC tags preserved");
  };
  useEffect(() => {
    const timer = window.setInterval(() => {
      const dtSeconds = 0.5 * simSpeed;
      const current = nodesRef.current;
      if (
        current.some(
          (n) =>
            !!(
              n.data.parameters.running ||
              n.data.parameters.enabled ||
              n.data.parameters.opening
            ) ||
            (n.data.kind === "pump" &&
              Number(n.data.parameters.actualRpm ?? 0) > 1),
        )
      )
        setSimTime((t) => t + dtSeconds);
      const next = current.map((n) => ({
        ...n,
        data: { ...n.data, parameters: { ...n.data.parameters } },
      }));
      const byId = new Map<string, (typeof next)[number]>();
      next.forEach((n) => byId.set(n.id, n));

      // Any liquid-holding tank can be a source or destination. Ingredient tanks
      // remain effectively inexhaustible; Buffer/Mixing tanks are limited by volume.
      for (const pump of next.filter((n) => n.data.kind === "pump")) {
        const p = pump.data.parameters;
        const cv = clamp(Number(p.pumpCv ?? 0), 0, 100);
        // During coast-down, retain the last operating CV even if PLC resets its CV on STOP.
        if (p.running) p.coastdownCv = cv;
        const effectiveCv = p.running
          ? cv
          : clamp(Number(p.coastdownCv ?? cv), 0, 100);
        const maxFlow = Math.max(0, Number(p.maxFlowRate ?? 12));
        const ratedFlow = Math.max(0, Number(p.ratedFlow ?? maxFlow));
        const ratedHead = Math.max(0.1, Number(p.ratedHead ?? 25));
        const shutoffHead = Math.max(ratedHead, Number(p.shutoffHead ?? 30));
        // Rotor dynamics: J*dω/dt = Tmotor - Tload - Tfriction.
        // Pump CV remains a flow-capacity command from PLC; it is NOT an RPM setpoint.
        const ratedRpm = Math.max(1, Number(p.ratedSpeed ?? 2900));
        const inertia = Math.max(0.001, Number(p.rotorInertia ?? 0.08));
        const motorTorque = Math.max(0, Number(p.motorTorqueRated ?? 10.2));
        const ratedLoadTorque = Math.max(0, Number(p.ratedLoadTorque ?? 10));
        const frictionTorque = Math.max(0, Number(p.frictionTorque ?? 0.2));
        const previousRpm = clamp(Number(p.actualRpm ?? 0), 0, ratedRpm * 1.05);
        const omega = (previousRpm * 2 * Math.PI) / 60;
        const speedRatio = clamp(previousRpm / ratedRpm, 0, 1);
        const motorTorqueNow = p.running ? motorTorque : 0;
        const loadTorque = ratedLoadTorque * speedRatio * speedRatio;
        // Apply additional dynamic braking only after PLC STOP. This shortens the low-RPM tail
        // without changing the PLC start/stop command path or the running-speed model.
        const shutdownBrakeTorque = p.running ? 0 : 1.0;
        const netTorque =
          motorTorqueNow - loadTorque - frictionTorque - shutdownBrakeTorque;
        const nextOmega = clamp(
          omega + (netTorque / inertia) * dtSeconds,
          0,
          (ratedRpm * 2 * Math.PI) / 60,
        );
        p.actualRpm = (nextOmega * 60) / (2 * Math.PI);
        p.speedPercent = clamp((Number(p.actualRpm) / ratedRpm) * 100, 0, 100);
        const actualSpeedRatio = clamp(Number(p.actualRpm) / ratedRpm, 0, 1);
        const systemResistance = 0.00008;
        const speedRatedFlow = ratedFlow * actualSpeedRatio;
        const speedRatedHead = ratedHead * actualSpeedRatio * actualSpeedRatio;
        const speedShutoffHead =
          shutoffHead * actualSpeedRatio * actualSpeedRatio;
        const curveFlowLimit = speedRatedFlow * (effectiveCv / 100);
        const curveCoefficient =
          Math.max(0, speedShutoffHead - speedRatedHead) /
          Math.max(1, speedRatedFlow * speedRatedFlow);
        const findConnectedTanks = (direction: "upstream" | "downstream") => {
          const queue = [pump.id];
          const visited = new Set<string>([pump.id]);
          const found: (typeof next)[number][] = [];
          while (queue.length) {
            const currentId = queue.shift()!;
            const connectedEdges = edges.filter((e) =>
              direction === "upstream"
                ? e.target === currentId
                : e.source === currentId,
            );
            for (const edge of connectedEdges) {
              const nextId =
                direction === "upstream" ? edge.source : edge.target;
              if (visited.has(nextId)) continue;
              visited.add(nextId);
              const candidate = byId.get(nextId);
              if (!candidate) continue;
              if (
                candidate.data.kind === "ingredientTank" ||
                candidate.data.kind === "tank" ||
                candidate.data.kind === "mixer"
              ) {
                // Tanks are endpoints: collect them as possible source/destination.
                found.push(candidate);
              } else if (candidate.data.kind === "valve") {
                // A valve is pass-through only when it is fully open.
                if (Number(candidate.data.parameters.opening ?? 0) >= 99)
                  queue.push(nextId);
              } else if (
                candidate.data.kind === "heating" ||
                candidate.data.kind === "cooling"
              ) {
                // Heating/Cooling are inline process units, not flow blockers.
                // Liquid must pass through them even when their thermal command is OFF.
                queue.push(nextId);
              }
            }
          }
          return found;
        };
        const source = findConnectedTanks("upstream").find(
          (t) =>
            t.data.kind === "ingredientTank" ||
            Number(t.data.parameters.volume ?? 0) > 0.001,
        );
        const destination = findConnectedTanks("downstream").find(
          (t) => t.data.kind === "tank" || t.data.kind === "mixer",
        );
        // Hydraulic reference elevations are explicit physical properties (metres),
        // never inferred from the visual canvas coordinates.
        const rho = 998,
          gravity = 9.80665,
          barPerPa = 1 / 100000;
        const pumpElevation = Number(p.pumpElevation ?? 0);
        const tankSurface = (tank: (typeof next)[number]) => {
          const tp = tank.data.parameters;
          const radius = Math.max(
            0.001,
            Number(
              tp.radius ?? (tank.data.kind === "mixer" ? 0.430127 : 0.287941),
            ),
          );
          const volume = Number(tp.volume ?? 0);
          const geometricHeight = Math.max(
            0.01,
            Number(
              tp.height ?? (tank.data.kind === "mixer" ? 1.720508 : 1.151765),
            ),
          );
          const rawHeight =
            tank.data.kind === "ingredientTank"
              ? Number(tp.liquidHeight ?? geometricHeight)
              : volume / 1000 / (Math.PI * radius * radius);
          const height = clamp(rawHeight, 0, geometricHeight);
          const bottomElevation = Number(tp.tankElevation ?? 0);
          return {
            pressure: Number(tp.pressureSurface ?? 1.01325),
            elevation: bottomElevation + height,
            liquidHeight: height,
          };
        };
        // Estimate Darcy-Weisbach loss along a connected pipe path. Pipe diameter is mm,
        // length is m. A modest aggregate minor-loss coefficient represents fittings.
        const pathLoss = (startId: string, endId: string, flowLpm: number) => {
          const queue: [string, Edge<PipeData>[], string[]][] = [
            [startId, [], [startId]],
          ];
          const visited = new Set<string>([startId]);
          while (queue.length) {
            const [id, path, seen] = queue.shift()!;
            if (id === endId) {
              const q = flowLpm / 60000;
              let loss = 0;
              for (const edge of path) {
                const d = Math.max(
                  0.005,
                  Number(edge.data?.diameter ?? 50) / 1000,
                );
                const length = Math.max(0, Number(edge.data?.length ?? 3));
                const velocity = q / ((Math.PI * d * d) / 4);
                loss +=
                  0.025 *
                  (length / d) *
                  ((velocity * velocity) / (2 * gravity));
                loss += 1.5 * ((velocity * velocity) / (2 * gravity));
              }
              return loss;
            }
            for (const edge of edges) {
              const nextId =
                edge.source === id
                  ? edge.target
                  : edge.target === id
                    ? edge.source
                    : null;
              if (!nextId || seen.includes(nextId)) continue;
              const candidate = byId.get(nextId);
              if (
                nextId !== endId &&
                candidate &&
                ["tank", "mixer", "ingredientTank", "pump"].includes(
                  candidate.data.kind,
                )
              )
                continue;
              if (
                candidate?.data.kind === "valve" &&
                Number(candidate.data.parameters.opening ?? 0) < 99
              )
                continue;
              queue.push([nextId, [...path, edge], [...seen, nextId]]);
            }
          }
          return 0;
        };
        const sourceSurface = source ? tankSurface(source) : null;
        const destinationSurface = destination
          ? tankSurface(destination)
          : null;
        const estimateFlow = Math.max(0, curveFlowLimit);
        const suctionLoss = source
          ? pathLoss(source.id, pump.id, estimateFlow)
          : 0;
        const dischargeLoss = destination
          ? pathLoss(pump.id, destination.id, estimateFlow)
          : 0;
        const sourcePressure = sourceSurface?.pressure ?? 1.01325;
        const destinationPressure = destinationSurface?.pressure ?? 1.01325;
        const sourceElevation = sourceSurface?.elevation ?? pumpElevation;
        const destinationElevation =
          destinationSurface?.elevation ?? sourceElevation;
        const pressureHead =
          ((destinationPressure - sourcePressure) * 100000) / (rho * gravity);
        const staticHead =
          pressureHead +
          (destinationElevation - sourceElevation) +
          suctionLoss +
          dischargeLoss;
        const commandedFlow =
          actualSpeedRatio > 0.005 && effectiveCv > 0 && source && destination
            ? Math.min(
                curveFlowLimit,
                Math.sqrt(
                  Math.max(
                    0,
                    (speedShutoffHead - staticHead) /
                      Math.max(0.000001, curveCoefficient + systemResistance),
                  ),
                ),
              )
            : 0;
        const actualSuctionLoss = source
          ? pathLoss(source.id, pump.id, commandedFlow)
          : 0;
        const suctionPressure = sourceSurface
          ? sourcePressure +
            rho *
              gravity *
              (sourceElevation - pumpElevation - actualSuctionLoss) *
              barPerPa
          : 1.01325;
        p.suctionPressure = Math.max(0.01, suctionPressure);
        p.pumpHead =
          commandedFlow > 0
            ? speedShutoffHead -
              (speedShutoffHead - speedRatedHead) *
                Math.pow(commandedFlow / Math.max(0.001, speedRatedFlow), 2)
            : 0;
        p.dischargePressure =
          p.suctionPressure +
          rho * gravity * Number(p.pumpHead ?? 0) * barPerPa;
        p.differentialPressure = p.dischargePressure - p.suctionPressure;
        p.power =
          commandedFlow > 0
            ? (rho *
                gravity *
                (commandedFlow / 60000) *
                Number(p.pumpHead ?? 0)) /
              Math.max(0.1, Number(p.efficiency ?? 0.6)) /
              1000
            : 0;
        let actualFlow = 0;
        if (source && destination && commandedFlow > 0) {
          const dp = destination.data.parameters;
          const sp = source.data.parameters;
          const capacity = Math.max(0.001, Number(dp.capacity ?? 1000));
          const currentVolume = clamp(Number(dp.volume ?? 0), 0, capacity);
          const requested = (commandedFlow * dtSeconds) / 60;
          const available =
            source.data.kind === "ingredientTank"
              ? requested
              : Math.min(requested, Math.max(0, Number(sp.volume ?? 0)));
          const transferred = Math.min(
            available,
            Math.max(0, capacity - currentVolume),
          );
          if (transferred > 0) {
            dp.volume = currentVolume + transferred;
            if (source.data.kind === "tank" || source.data.kind === "mixer") {
              const sourceCapacity = Math.max(
                0.001,
                Number(sp.capacity ?? 1000),
              );
              sp.volume = Math.max(0, Number(sp.volume ?? 0) - transferred);
              sp.level = clamp(
                (Number(sp.volume) / sourceCapacity) * 100,
                0,
                100,
              );
            }
            dp.level = clamp((Number(dp.volume) / capacity) * 100, 0, 100);
            actualFlow = (transferred * 60) / dtSeconds;
          }
        }
        p.flowRate = Math.round(actualFlow * 100) / 100;
        p.actualHead = Number(p.pumpHead ?? 0);
      }

      for (const n of next) {
        const p = n.data.parameters;
        if (n.data.kind === "tank" || n.data.kind === "mixer") {
          const capacity = Math.max(0.001, Number(p.capacity ?? 1000));
          p.volume = clamp(Number(p.volume ?? 0), 0, capacity);
          p.level = clamp((Number(p.volume) / capacity) * 100, 0, 100);
          const radius = Math.max(
            0.001,
            Number(p.radius ?? (n.data.kind === "tank" ? 0.287941 : 0.430127)),
          );
          const geometricHeight = Math.max(
            0.01,
            Number(p.height ?? (n.data.kind === "tank" ? 1.151765 : 1.720508)),
          );
          const liquidHeight = clamp(
            Number(p.volume ?? 0) / 1000 / (Math.PI * radius * radius),
            0,
            geometricHeight,
          );
          p.liquidHeight = liquidHeight;
          p.pressureSurface = Number(p.pressureSurface ?? 1.01325);
          // Hydrostatic pressure at the tank bottom: gauge = rho*g*h; absolute = surface pressure + gauge.
          p.bottomPressureGauge = (998 * 9.80665 * liquidHeight) / 100000;
          p.bottomPressureAbsolute = p.pressureSurface + p.bottomPressureGauge;
          p.bottomPressure = p.bottomPressureAbsolute; // Backward-compatible field for existing projects/UI.
          // PLC target volume is an indication only; it never issues a Stop command.
          const target = clamp(Number(p.targetVolume ?? 0), 0, capacity);
          p.targetVolume = target;
          const remaining = Math.max(0, target - Number(p.volume ?? 0));
          const upstreamIds = new Set<string>([n.id]);
          const upstreamQueue = [n.id];
          while (upstreamQueue.length) {
            const id = upstreamQueue.shift()!;
            for (const edge of edges.filter((e) => e.target === id)) {
              if (!upstreamIds.has(edge.source)) {
                upstreamIds.add(edge.source);
                upstreamQueue.push(edge.source);
              }
            }
          }
          const incoming = next
            .filter((x) => x.data.kind === "pump" && upstreamIds.has(x.id))
            .reduce(
              (sum, x) => sum + Number(x.data.parameters.flowRate ?? 0),
              0,
            );
          p.fillRemainingSeconds =
            remaining > 0 && incoming > 0 ? (remaining / incoming) * 60 : 0;
          p.fillStatus =
            target > 0 && remaining <= 0.01
              ? "COMPLETED"
              : target > 0
                ? "FILLING"
                : "NO TARGET";
        }
        if (n.data.kind === "ingredientTank") {
          p.volume = Number(p.capacity ?? 999999);
          p.level = 100;
        }
        if (n.data.kind === "valve") {
          const target = p.targetOpen ? 100 : 0;
          const travel = Math.max(0.1, Number(p.travelTime ?? 1.5));
          const step = (100 * dtSeconds) / travel;
          const opening = Number(p.opening ?? 0);
          p.opening =
            opening < target
              ? Math.min(target, opening + step)
              : Math.max(target, opening - step);
          p.open = p.opening >= 99;
        }
        if (n.data.kind === "pump" && Number(p.actualRpm ?? 0) < 1)
          p.flowRate = 0;
        if (n.data.kind === "mixer") {
          // Agitator rotor dynamics: J*dω/dt = Tmotor - Tload - Tfriction.
          // PLC rpm command is a speed setpoint; actualRpm is calculated feedback.
          const ratedRpm = Math.max(1, Number(p.ratedSpeed ?? 1500));
          const inertia = Math.max(0.001, Number(p.rotorInertia ?? 0.12));
          const motorTorqueRated = Math.max(0, Number(p.motorTorqueRated ?? 8));
          const ratedLoadTorque = Math.max(0, Number(p.ratedLoadTorque ?? 5));
          const frictionTorque = Math.max(0, Number(p.frictionTorque ?? 0.15));
          const targetRpm = p.running
            ? clamp(Number(p.rpm ?? 300), 0, ratedRpm)
            : 0;
          const previousRpm = clamp(Number(p.actualRpm ?? 0), 0, ratedRpm * 1.05);
          const omega = (previousRpm * 2 * Math.PI) / 60;
          const speedRatio = clamp(previousRpm / ratedRpm, 0, 1);
          const loadTorque = ratedLoadTorque * speedRatio * speedRatio;
          const targetError = targetRpm - previousRpm;
          // Proportional motor torque: positive below setpoint, reduced/negative
          // above setpoint, so the rotor settles instead of remaining overspeed.
          const motorTorqueNow =
            p.running && targetRpm > 0
              ? clamp(
                  loadTorque + frictionTorque + motorTorqueRated * (targetError / ratedRpm) * 1.5,
                  0,
                  motorTorqueRated,
                )
              : 0;
          const netTorque = motorTorqueNow - loadTorque - (previousRpm > 0.1 ? frictionTorque : 0);
          const nextOmega = clamp(
            omega + (netTorque / inertia) * dtSeconds,
            0,
            (ratedRpm * 2 * Math.PI) / 60,
          );
          const nextRpm = (nextOmega * 60) / (2 * Math.PI);
          p.actualRpm = nextRpm;
          p.accelerationRpmPerSec = dtSeconds > 0 ? (nextRpm - previousRpm) / dtSeconds : 0;

          const capacity = Math.max(0.001, Number(p.capacity ?? 1000));
          const sourceNodes = next.filter(
            (src) =>
              (src.data.kind === "ingredientTank" ||
                src.data.kind === "tank") &&
              edges.some(
                (e) =>
                  e.source === src.id &&
                  edges.some((k) => k.target === n.id && k.source === e.target),
              ),
          );
          const inferredTarget = Math.min(
            capacity,
            sourceNodes.reduce(
              (sum, src) =>
                sum +
                (src.data.kind === "ingredientTank"
                  ? Number(src.data.parameters.capacity ?? capacity)
                  : Number(src.data.parameters.volume ?? 0)),
              0,
            ),
          );
          p.fillTargetVolume = inferredTarget;
          const missing = Math.max(0, inferredTarget - Number(p.volume ?? 0));
          const upstreamIds = new Set<string>([n.id]);
          const queue = [n.id];
          while (queue.length) {
            const id = queue.shift()!;
            for (const edge of edges.filter((e) => e.target === id)) {
              if (!upstreamIds.has(edge.source)) {
                upstreamIds.add(edge.source);
                queue.push(edge.source);
              }
            }
          }
          const inflow = next
            .filter((x) => x.data.kind === "pump" && upstreamIds.has(x.id))
            .reduce(
              (sum, x) => sum + Number(x.data.parameters.flowRate ?? 0),
              0,
            );
          p.fillRemainingSeconds =
            missing > 0 && inflow > 0 ? (missing / inflow) * 60 : 0;
          p.fillStatus =
            inferredTarget > 0 && missing <= 0.01
              ? "COMPLETED"
              : inferredTarget > 0
                ? "FILLING"
                : "WAITING FOR FEED";
          // Mixing continues during rotor coast-down until the agitator nearly stops.
          if (Number(p.actualRpm ?? 0) > 1)
            p.mixingTime = Number(p.mixingTime ?? 0) + dtSeconds;
        }
        if (n.data.kind === "heating" || n.data.kind === "cooling") {
          const ambient = Number(p.ambientTemp ?? 25);
          let currentTemp = Number(p.outletTemp ?? ambient);

          const pid = clamp(Number(p.temperatureCommand ?? 0), 0, 100) / 100;
          const dtMinutes = dtSeconds / 60;

          // Tìm bộ Heating nằm phía trước Cooling theo hướng đường ống.
          let upstreamHeatingTemp: number | null = null;
          let upstreamFlowRate = 0;

          if (n.data.kind === "cooling") {
            const queue = [n.id];
            const visited = new Set<string>([n.id]);

            while (queue.length > 0) {
              const currentId = queue.shift()!;

              for (const edge of edges) {
                if (edge.target !== currentId) continue;

                const sourceId = edge.source;
                if (visited.has(sourceId)) continue;

                const sourceNode = byId.get(sourceId);
                if (!sourceNode) continue;

                const sourceKind = sourceNode.data.kind;
                const sourceParameters = sourceNode.data.parameters;

                // Không truyền nhiệt qua van chưa mở hoàn toàn.
                if (
                  sourceKind === "valve" &&
                  Number(sourceParameters.opening ?? 0) < 99
                ) {
                  continue;
                }

                visited.add(sourceId);

                // Lấy nhiệt độ đầu ra của Heating phía trước.
                if (sourceKind === "heating") {
                  upstreamHeatingTemp = Math.max(
                    upstreamHeatingTemp ?? ambient,
                    Number(sourceParameters.outletTemp ?? ambient),
                  );
                }

                // Kiểm tra lưu lượng bơm thực tế phía trước.
                if (sourceKind === "pump") {
                  upstreamFlowRate += Number(sourceParameters.flowRate ?? 0);
                }

                // Không tìm ngược xuyên qua bồn chứa.
                if (
                  sourceKind === "tank" ||
                  sourceKind === "mixer" ||
                  sourceKind === "ingredientTank"
                ) {
                  continue;
                }

                queue.push(sourceId);
              }
            }
          }

          // Nhiệt từ nước nóng truyền sang thiết bị Cooling.
          let incomingHeatTemp = currentTemp;

          if (
            n.data.kind === "cooling" &&
            upstreamHeatingTemp !== null &&
            upstreamFlowRate > 0.01
          ) {
            const flowFactor = clamp(upstreamFlowRate / 30, 0, 1);

            const heatTransfer = 1 - Math.exp(-0.0005 * flowFactor * dtSeconds);

            incomingHeatTemp =
              currentTemp + (upstreamHeatingTemp - currentTemp) * heatTransfer;
          }

          if (n.data.kind === "heating" && p.enabled) {
            p.outletTemp = Math.min(
              180,
              currentTemp +
                Math.max(0, Number(p.maxHeatRate ?? 60)) * pid * dtMinutes,
            );
          } else if (n.data.kind === "cooling" && p.enabled) {
            const maxCoolRate = Math.max(0, Number(p.maxCoolRate ?? 80));

            // Giới hạn nhiệt độ thấp nhất khi Cooling đang hoạt động.
            const minCoolingTemp = Number(p.minCoolingTemp ?? 0);

            p.outletTemp = Math.max(
              minCoolingTemp,
              currentTemp - maxCoolRate * pid * dtMinutes,
            );
          } else if (
            n.data.kind === "cooling" &&
            upstreamHeatingTemp !== null &&
            upstreamFlowRate > 0.01
          ) {
            // Cooling OFF nhưng nước nóng vẫn đi qua:
            // nhiệt độ thiết bị tăng dần theo nhiệt độ dòng nước.
            p.outletTemp = incomingHeatTemp;
          } else {
            // Không có dòng nước nóng: trở về nhiệt độ môi trường.
            const rate = Math.max(0, Number(p.ambientReturnRate ?? 0.025));

            p.outletTemp =
              currentTemp +
              (ambient - currentTemp) * (1 - Math.exp(-rate * dtSeconds));
          }

          p.power = p.enabled ? pid * 100 : 0;
          p.wasEnabled = Boolean(p.enabled);
        }
      }
      setNodes(next);
    }, 500);
    return () => window.clearInterval(timer);
  }, [simSpeed, edges, setNodes]);

  const activeNode = nodes.find((n) => n.id === selectedNode);
  const activeEdge = edges.find((e) => e.id === selectedEdge);
  const propertiesVisible = showProperties && activeNode?.data.kind !== "ingredientTank";
  const filteredCatalog = catalog.filter((x) =>
    (x.title + x.subtitle).toLowerCase().includes(search.toLowerCase()),
  );

  const onConnect: OnConnect = useCallback(
    (connection: Connection) => {
      setEdges((es) =>
        addEdge(
          {
            ...connection,
            id: `pipe-${Date.now()}`,
            type: "smoothstep",
            animated: false,
            data: { ...defaultPipe },
            style: { stroke: "#38bdf8", strokeWidth: 5 },
          },
          es,
        ),
      );
      setToast("Đã tạo kết nối đường ống");
    },
    [setEdges],
  );

  const onDragStart = (event: DragEvent, kind: DeviceKind) => {
    event.dataTransfer.setData("application/industrial-device", kind);
    event.dataTransfer.effectAllowed = "move";
  };
  const onDragOver = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);
  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData(
        "application/industrial-device",
      ) as DeviceKind;
      if (!kind) return;
      const position = flow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const id = `${kind}-${String(Date.now()).slice(-6)}`;
      setNodes((ns) => [
        ...ns,
        { id, type: "device", position, data: createDevice(kind, id) },
      ]);
      setSelectedNode(id);
      setSelectedEdge(null);
      setToast(`Đã thêm ${kind}`);
    },
    [flow, setNodes],
  );

  const updateNode = (patch: Partial<DeviceData>) => {
    if (!activeNode) return;
    setNodes((ns) =>
      ns.map((n) =>
        n.id === activeNode.id ? { ...n, data: { ...n.data, ...patch } } : n,
      ),
    );
  };
  const updateParameter = (key: string, value: string | number | boolean) => {
    if (!activeNode) return;
    setNodes((ns) =>
      ns.map((n) => {
        if (n.id !== activeNode.id) return n;
        const parameters = { ...n.data.parameters, [key]: value };
        // Editable cylindrical geometry applies only to Buffer and Mixing tanks.
        // Capacity is derived from geometry; existing PLC Tag Mapping is untouched.
        if (
          (n.data.kind === "tank" || n.data.kind === "mixer") &&
          (key === "radius" || key === "height")
        ) {
          const radius = Math.max(0.01, Number(parameters.radius ?? 0.287941));
          const height = Math.max(0.01, Number(parameters.height ?? 1.151765));
          const capacity = Math.PI * radius * radius * height * 1000;
          const volume = clamp(Number(parameters.volume ?? 0), 0, capacity);
          parameters.radius = radius;
          parameters.height = height;
          parameters.diameter = radius * 2;
          parameters.capacity = capacity;
          parameters.volume = volume;
          parameters.level = clamp((volume / capacity) * 100, 0, 100);
          parameters.liquidHeight = clamp(
            volume / 1000 / (Math.PI * radius * radius),
            0,
            height,
          );
          const pressureSurface = Number(parameters.pressureSurface ?? 1.01325);
          parameters.bottomPressureGauge =
            (998 * 9.80665 * Number(parameters.liquidHeight)) / 100000;
          parameters.bottomPressureAbsolute =
            pressureSurface + Number(parameters.bottomPressureGauge);
          parameters.bottomPressure = parameters.bottomPressureAbsolute;
        }
        return { ...n, data: { ...n.data, parameters } };
      }),
    );
  };
  const updateTag = (key: string, patch: Partial<DeviceTag>) => {
    if (!activeNode) return;
    setNodes((ns) =>
      ns.map((n) =>
        n.id === activeNode.id
          ? {
              ...n,
              data: {
                ...n.data,
                tags: (n.data.tags || []).map((t) =>
                  t.key === key ? { ...t, ...patch } : t,
                ),
              },
            }
          : n,
      ),
    );
  };
  const deviceApi = async (path: string, body: unknown) => {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  };
  const deployProjectTags = async () => {
    const devices = nodesRef.current.map((n) => ({
      id: n.id,
      tags: n.data.tags || [],
    }));
    const configuredCount = devices.reduce(
      (sum, d) => sum + d.tags.filter((t) => t.address.trim()).length,
      0,
    );
    if (!configuredCount) {
      setToast("Chưa có địa chỉ PLC nào để Deploy");
      setDeploySummary("Chưa có tag có địa chỉ.");
      return;
    }
    setDeployBusy(true);
    try {
      const result = await deviceApi("/api/plc/deploy", { devices });
      setDeploySummary(
        `Đã Deploy ${result.deployedCount} tag; bỏ qua ${result.skippedEmptyAddress} ô trống.`,
      );
      setToast(`PLC Tags deployed: ${result.deployedCount}`);
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "Deploy PLC Tags thất bại";
      setDeploySummary(message);
      setToast(message);
    } finally {
      setDeployBusy(false);
    }
  };
  const readDeviceTags = async () => {
    if (!activeNode) return;
    setDeviceBusy(true);
    try {
      const r = await deviceApi("/api/plc/device/read", {
        deviceId: activeNode.id,
        tags: activeNode.data.tags || [],
      });
      const values = r.values as Record<string, string | number | boolean>;
      setNodes((ns) =>
        ns.map((n) =>
          n.id === activeNode.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  plcValues: { ...(n.data.plcValues || {}), ...values },
                  parameters: applyPlcCommands(
                    n.data.kind,
                    n.data.parameters,
                    values,
                  ),
                },
              }
            : n,
        ),
      );
      setDeviceMessage(
        `Đọc ${Object.keys(values).length} tag lúc ${new Date(r.readAt).toLocaleTimeString()}.`,
      );
    } catch (e) {
      setDeviceMessage(e instanceof Error ? e.message : "Đọc tag thất bại");
    } finally {
      setDeviceBusy(false);
    }
  };
  useEffect(() => {
    let alive = true;
    let polling = false;
    const poll = async () => {
      if (polling || !alive) return;
      polling = true;
      try {
        const statusResponse = await fetch("/api/plc/status");
        const gatewayStatus = await statusResponse.json();
        if (!statusResponse.ok || !gatewayStatus.connected) return;

        const currentNodes = nodesRef.current;
        const devices = currentNodes
          .filter((node) => (node.data.tags || []).some(
            (tag) => tag.address.trim() && tag.direction !== "write",
          ))
          .map((node) => ({ id: node.id, tags: node.data.tags || [] }));

        // Read PLC commands for all devices in one grouped request (up to
        // 150 tags per S7 batch inside the Gateway).
        let deviceValues: Record<string, Record<string, string | number | boolean>> = {};
        let readSucceeded = true;
        if (devices.length) {
          const response = await fetch("/api/plc/batch/read", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ devices }),
          });
          const result = await response.json();
          if (response.ok) {
            deviceValues = (result.deviceValues || {}) as Record<string, Record<string, string | number | boolean>>;
            setDeviceMessage(result.qualityWarning
              ? `Đã đọc nhóm ${result.readCount ?? 0} tag nhưng có tag quality BAD; các tag đọc tốt vẫn được xử lý.`
              : `PLC đọc nhóm thành công: ${result.readCount ?? 0} tag.`);
          } else {
            readSucceeded = false;
            setDeviceMessage(`Không đọc được nhóm PLC: ${result.error || `HTTP ${response.status}`}`);
          }
        }
        if (!alive) return;

        const updatedParameters = new Map<string, DeviceData["parameters"]>();
        const writeItems: Array<{deviceId:string;tag:DeviceTag;value:unknown}> = [];
        for (const node of currentNodes) {
          const tags = node.data.tags || [];
          const values = deviceValues[node.id] || {};
          const hasRead = tags.some((tag) => tag.address.trim() && tag.direction !== "write");
          const commandApplied = readSucceeded && hasRead
            ? applyPlcCommands(node.data.kind, node.data.parameters, values)
            : node.data.parameters;

          if (readSucceeded && hasRead) {
            updatedParameters.set(node.id, commandApplied);
          }
          const feedback = feedbackForDevice(node.data.kind, commandApplied);
          for (const tag of tags) {
            if (
              tag.direction === "read" ||
              !tag.address.trim() ||
              !(tag.key in feedback)
            ) continue;
            writeItems.push({
              deviceId: node.id,
              tag,
              value: feedback[tag.key as keyof typeof feedback],
            });
          }
        }

        if (updatedParameters.size) {
          setNodes((current) => current.map((node) => {
            const parameters = updatedParameters.get(node.id);
            if (!parameters) return node;
            return {
              ...node,
              data: {
                ...node.data,
                plcValues: { ...(node.data.plcValues || {}), ...(deviceValues[node.id] || {}) },
                parameters,
              },
            };
          }));
        }

        // Write all Web -> PLC feedback in grouped batches instead of one
        // HTTP request per feedback tag.
        if (writeItems.length) {
          const response = await fetch("/api/plc/batch/write", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: writeItems }),
          });
          const result = await response.json();
          if (!response.ok) {
            setDeviceMessage(`Ghi nhóm feedback thất bại: ${result.error || `HTTP ${response.status}`}`);
          }
        }
      } catch (error) {
        setDeviceMessage(`PLC polling lỗi: ${error instanceof Error ? error.message : "network error"}`);
      } finally {
        polling = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 500);
    void poll();
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [setNodes]);

  const updatePipe = (patch: Partial<PipeData>) => {
    if (!activeEdge) return;
    setEdges((es) =>
      es.map((e) =>
        e.id === activeEdge.id
          ? { ...e, data: { ...defaultPipe, ...e.data, ...patch } }
          : e,
      ),
    );
  };
  const saveProject = () => {
    const payload = {
      format: "industrial-simulator-project",
      version: 2,
      projectName,
      nodes,
      edges,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${projectName.replace(/[^a-z0-9-_]/gi, "_")}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast("Đã xuất project JSON");
  };
  const loadProject = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const p = JSON.parse(String(reader.result));
        if (!Array.isArray(p.nodes) || !Array.isArray(p.edges))
          throw new Error();
        setNodes(
          p.nodes.map((n: Node<DeviceData>) => {
            const parameters = { ...n.data.parameters };
            if (
              n.data.kind === "heating" &&
              (parameters.maxHeatRate === undefined ||
                Number(parameters.maxHeatRate) === 8)
            )
              parameters.maxHeatRate = 60;
            if (
              n.data.kind === "cooling" &&
              (parameters.maxCoolRate === undefined ||
                Number(parameters.maxCoolRate) === 10)
            )
              parameters.maxCoolRate = 80;
            if (n.data.kind === "tank" && parameters.capacity === undefined) {
              parameters.capacity = Number(parameters.volume ?? 1000);
              parameters.volume =
                (Number(parameters.capacity) * Number(parameters.level ?? 0)) /
                100;
            }
            if (n.data.kind === "valve" && parameters.targetOpen === undefined)
              parameters.targetOpen = Boolean(parameters.open);
            if (n.data.kind === "pump") {
              if (parameters.pumpCv === undefined) parameters.pumpCv = 0;
              if (parameters.pumpElevation === undefined)
                parameters.pumpElevation = 0;
              if (parameters.differentialPressure === undefined)
                parameters.differentialPressure = 0;
            }
            if (
              (n.data.kind === "tank" || n.data.kind === "mixer") &&
              parameters.tankElevation === undefined
            )
              parameters.tankElevation = 0;
            return {
              ...n,
              data: {
                ...n.data,
                parameters,
                tags: normalizeDeviceTags(
                  n.data.kind,
                  n.data.tags || createDevice(n.data.kind, n.id).tags,
                ),
                plcValues: n.data.plcValues || {},
              },
            };
          }),
        );
        setEdges(p.edges);
        setProjectName(p.projectName || "Imported Project");
        setSelectedNode(null);
        setSelectedEdge(null);
        setDeploySummary(
          "Đã mở project. Hãy Deploy PLC Tags để cập nhật Gateway.",
        );
        setToast("Đã mở project · cần Deploy PLC Tags");
      } catch {
        setToast("File project không hợp lệ");
      }
    };
    reader.readAsText(file);
  };
  const deleteSelected = () => {
    if (selectedNode) {
      setNodes((ns) => ns.filter((n) => n.id !== selectedNode));
      setEdges((es) =>
        es.filter(
          (e) => e.source !== selectedNode && e.target !== selectedNode,
        ),
      );
      setSelectedNode(null);
    }
    if (selectedEdge) {
      setEdges((es) => es.filter((e) => e.id !== selectedEdge));
      setSelectedEdge(null);
    }
    setToast("Đã xóa đối tượng");
  };
  const duplicateSelected = () => {
    if (!activeNode) return;
    const id = `${activeNode.data.kind}-${Date.now().toString().slice(-6)}`;
    const copy = {
      ...activeNode,
      id,
      position: {
        x: activeNode.position.x + 55,
        y: activeNode.position.y + 55,
      },
      selected: false,
      data: {
        ...activeNode.data,
        parameters: { ...activeNode.data.parameters },
        tags: (activeNode.data.tags || []).map((t) => ({ ...t })),
        plcValues: {},
        label: `${activeNode.data.label} Copy`,
      },
    };
    setNodes((ns) => [...ns, copy]);
    setSelectedNode(id);
    setToast("Đã nhân bản thiết bị");
  };
  const onSelectionChange = ({
    nodes: ns,
    edges: es,
  }: {
    nodes: Node[];
    edges: Edge[];
  }) => {
    setSelectedNode(ns[0]?.id ?? null);
    setSelectedEdge(es[0]?.id ?? null);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Workflow size={21} />
          </div>
          <div>
            <strong>
              INDUSTRIAL<span>SIM</span>
            </strong>
            <small>PROCESS ENGINEERING STUDIO</small>
          </div>
        </div>
        <div className="project-title">
          <span>PROJECT</span>
          <input
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            aria-label="Project name"
          />
        </div>
        <div className="top-actions">
          <button
            className="toolbar-btn"
            onClick={() => fileRef.current?.click()}
          >
            <FolderOpen size={16} /> Open
          </button>
          <button className="toolbar-btn" onClick={saveProject}>
            <Save size={16} /> Save
          </button>
          <button
            className="toolbar-btn"
            disabled={deployBusy}
            onClick={deployProjectTags}
          >
            <CloudUpload size={16} />{" "}
            {deployBusy ? "Deploying…" : "Deploy PLC Tags"}
          </button>
          <span
            className="primary-btn"
            title="Thiết bị chỉ hoạt động theo lệnh PLC đã gắn trong Properties"
          >
            <Activity size={15} /> PLC CONTROL
          </span>
          <button className="toolbar-btn" onClick={resetSimulation}>
            <RotateCcw size={15} /> Reset process values
          </button>
          <input
            ref={fileRef}
            hidden
            type="file"
            accept=".json,application/json"
            onChange={(e) => loadProject(e.target.files?.[0])}
          />
        </div>
      </header>
      <PLCPanel />
      <div className="deploy-status">
        <CloudUpload size={13} />
        <span>{deploySummary}</span>
        <small>Deploy lại sau khi thay đổi tag hoặc mở project JSON.</small>
      </div>
      <div className={`main-layout ${showLibrary ? "" : "library-hidden"} ${propertiesVisible ? "" : "properties-hidden"}`}>
        {showLibrary && <aside className="library">
          <div className="side-heading">
            <div>
              <Layers3 size={17} />
              <b>Equipment Library</b>
            </div>
            <div className="library-heading-actions">
              <span className="count">{catalog.length}</span>
              <button className="panel-close-btn" title="Đóng Equipment Library" aria-label="Đóng Equipment Library" onClick={() => setShowLibrary(false)}>
                <X size={15} />
              </button>
            </div>
          </div>
          <div className="search-box">
            <Search size={15} />
            <input
              placeholder="Tìm thiết bị..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="library-hint">KÉO THẢ THIẾT BỊ VÀO WORKSPACE</div>
          <div className="equipment-list">
            {filteredCatalog.map((item) => (
              <div
                key={item.kind}
                className="equipment-card"
                draggable
                onDragStart={(e) => onDragStart(e, item.kind)}
                onClick={() => {
                  const id = `${item.kind}-${Date.now().toString().slice(-6)}`;
                  setNodes((ns) => [
                    ...ns,
                    {
                      id,
                      type: "device",
                      position: flow.screenToFlowPosition({
                        x: window.innerWidth / 2,
                        y: window.innerHeight / 2,
                      }),
                      data: createDevice(item.kind, id),
                    },
                  ]);
                  setSelectedNode(id);
                }}
              >
                <div
                  className={`equipment-icon equipment-icon-${item.kind}`}
                  style={{
                    color: item.color,
                    borderColor: item.color + "55",
                    background: item.color + "12",
                  }}
                >
                  {item.glyph}
                </div>
                <div className="equipment-info">
                  <b>{item.title}</b>
                  <small>{item.subtitle}</small>
                </div>
                <Plus size={15} className="add-icon" />
              </div>
            ))}
          </div>
          <div className="library-footer">
            <Cable size={15} />
            <span>Pipe được tạo bằng cách kéo từ cổng OUT sang IN</span>
          </div>
        </aside>}
        <main className="workspace-area">
          <div className="workspace-toolbar">
            <div className="breadcrumb">
              <span>Projects</span>
              <b>/</b>
              <strong>{projectName}</strong>
              <span className="dot-separator">•</span>
              <span>
                {nodes.length} devices · {edges.length} pipes
              </span>
            </div>
            <div className="canvas-tools">
              <button
                title={showLibrary ? "Đóng Equipment Library" : "Mở Equipment Library"}
                aria-label={showLibrary ? "Đóng Equipment Library" : "Mở Equipment Library"}
                className={showLibrary ? "panel-toggle active" : "panel-toggle"}
                onClick={() => setShowLibrary((v) => !v)}
              >
                <PanelLeft size={16} />
              </button>
              <button
                title="Fit view"
                onClick={() => flow.fitView({ padding: 0.2 })}
              >
                <Gauge size={16} />
              </button>
              <button title="Delete selected" onClick={deleteSelected}>
                <Trash2 size={16} />
              </button>
              <button title="Duplicate selected" onClick={duplicateSelected}>
                <Copy size={16} />
              </button>
              <button
                title={showProperties ? "Đóng Properties" : "Mở Properties"}
                aria-label={showProperties ? "Đóng Properties" : "Mở Properties"}
                className={showProperties ? "panel-toggle active" : "panel-toggle"}
                onClick={() => setShowProperties((v) => !v)}
              >
                <Settings2 size={16} />
              </button>
            </div>
          </div>
          <div className="canvas">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              nodeTypes={nodeTypes}
              onSelectionChange={onSelectionChange}
              onDragOver={onDragOver}
              onDrop={onDrop}
              fitView
              deleteKeyCode={["Backspace", "Delete"]}
              snapToGrid
              snapGrid={[15, 15]}
              defaultEdgeOptions={{ type: "smoothstep" }}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#26364a" gap={20} size={1} />
              <MiniMap
                nodeColor={(n) =>
                  catalog.find((c) => c.kind === (n.data as DeviceData)?.kind)
                    ?.color || "#64748b"
                }
                maskColor="rgba(4,10,20,.72)"
              />
              <Controls />
              <Panel position="top-left">
                <div
                  className={`canvas-label ${isRunning ? "runtime-active" : ""}`}
                >
                  <Activity size={14} /> PLC-CONTROLLED RUNTIME{" "}
                  <span>● WAITING / PLC COMMAND</span>
                </div>
              </Panel>
              <Panel position="bottom-left">
                <div className="status-pill">
                  <span className="status-dot" /> {toast}
                </div>
              </Panel>
            </ReactFlow>
          </div>
          <div className="bottom-status">
            <span>
              <span className="green-dot" /> PLC command control active
            </span>
            <span>Time: {simTime.toFixed(1)} s</span>
            <span>
              Speed:{" "}
              <input
                className="speed-slider"
                type="range"
                min="0.5"
                max="3"
                step="0.5"
                value={simSpeed}
                onChange={(e) => setSimSpeed(Number(e.target.value))}
              />{" "}
              {simSpeed.toFixed(1)}×
            </span>
            <span>Units: mm / L / °C</span>
            <span className="stage-label">
              STAGE 5.3 · BIDIRECTIONAL PLC SYNC
            </span>
          </div>
        </main>
        {propertiesVisible && (
          <aside className="properties">
            <div className="side-heading">
              <div>
                <Settings2 size={17} />
                <b>Properties</b>
              </div>
              <div className="properties-heading-actions">
                <span className="properties-sub">INSPECTOR</span>
                <button className="panel-close-btn" title="Đóng Properties" aria-label="Đóng Properties" onClick={() => setShowProperties(false)}>
                  <X size={15} />
                </button>
              </div>
            </div>
            {activeNode ? (
              <div className="property-content">
                <div className="selected-card">
                  <div className="selected-symbol">
                    {
                      catalog.find((c) => c.kind === activeNode.data.kind)
                        ?.glyph
                    }
                  </div>
                  <div>
                    <b>{activeNode.data.label}</b>
                    <small>
                      {activeNode.data.kind.toUpperCase()} · {activeNode.id}
                    </small>
                  </div>
                </div>
                <label className="field-label">Equipment name</label>
                <input
                  className="field-input"
                  value={activeNode.data.label}
                  onChange={(e) => updateNode({ label: e.target.value })}
                />
                <label className="field-label">Equipment ID / Tag prefix</label>
                <input
                  className="field-input"
                  value={activeNode.data.tagPrefix}
                  onChange={(e) => updateNode({ tagPrefix: e.target.value })}
                />
                <label className="field-label">Description</label>
                <input
                  className="field-input"
                  value={activeNode.data.description}
                  onChange={(e) => updateNode({ description: e.target.value })}
                />
                <div className="section-caption">DEVICE PARAMETERS</div>
                {(activeNode.data.kind === "tank" ||
                  activeNode.data.kind === "mixer") && (
                  <div className="tag-help">
                    Kích thước bồn có thể chỉnh tại Internal Radius và Internal
                    Height. Capacity được tự tính theo π × r² × h; thể tích hiện
                    tại được giữ nguyên nếu vẫn nằm trong dung tích mới. Áp suất
                    đáy cập nhật theo chiều cao chất lỏng thực tế.
                  </div>
                )}
                {Object.entries(activeNode.data.parameters)
                  .filter(
                    ([key]) =>
                      ![
                        "targetOpen",
                        "wasEnabled",
                        "coastdownCv",
                        "bottomPressureAbsolute",
                      ].includes(key),
                  )
                  .map(([key, value]) => {
                    const labels: Record<string, string> = {
                      capacity: "Capacity (L)",
                      volume: "Volume (L)",
                      level: "Level (%)",
                      levelSetpoint: "Level Setpoint (L)",
                      targetVolume: "Target Volume Command (L)",
                      fillTargetVolume: "Inferred Fill Target (L)",
                      fillRemainingSeconds: "Estimated Time Remaining (s)",
                      fillStatus: "Fill Status",
                      pumpCv: "Pump CV (%)",
                      actualRpm: "Actual Speed (RPM)",
                      speedPercent: "Actual Speed (%)",
                      rotorInertia: "Rotor Inertia (kg·m²)",
                      motorTorqueRated: "Rated Motor Torque (N·m)",
                      ratedLoadTorque: "Rated Load Torque (N·m)",
                      frictionTorque: "Friction Torque (N·m)",
                      maxFlowRate: "Max Flow Rate (L/min)",
                      ratedFlow: "Rated Flow (L/min)",
                      ratedHead: "Rated Head (m)",
                      shutoffHead: "Shutoff Head (m)",
                      ratedSpeed: "Rated Speed (RPM)",
                      efficiency: "Efficiency (0–1)",
                      pumpHead: "Pump Head (m)",
                      actualHead: "Actual Head (m)",
                      pumpElevation: "Pump Centerline Elevation (m)",
                      differentialPressure: "Differential Pressure (bar)",
                      tankElevation: "Tank Bottom Elevation (m)",
                      suctionPressure: "Suction Pressure (bar abs)",
                      dischargePressure: "Discharge Pressure (bar abs)",
                      pressureSurface: "Tank Surface Pressure (bar abs)",
                      bottomPressure: "Bottom Pressure (bar abs)",
                      bottomPressureGauge: "Bottom Pressure (bar gauge)",
                      bottomPressureAbsolute: "Bottom Pressure (bar abs)",
                      liquidHeight: "Liquid Height (m)",
                      radius: "Internal Radius (m)",
                      diameter: "Internal Diameter (m)",
                      height: "Internal Height (m)",
                      flowRate: "Flow Rate (L/min)",
                      temperatureCommand: "Temperature Command (%)",
                      maxHeatRate: "Max Heating Rate (°C/min)",
                      maxCoolRate: "Max Cooling Rate (°C/min)",
                      ambientTemp: "Ambient Temperature (°C)",
                      ambientReturnRate: "Ambient Return Rate (1/s)",
                      travelTime: "Valve Travel Time (s)",
                      outletTemp: "Outlet Temperature (°C)",
                      inletTemp: "Inlet Temperature (°C)",
                      opening: "Valve Position (%)",
                      power: "Output (%)",
                      rpm: "Speed Setpoint (RPM)",
                      actualRpm: "Actual Agitator Speed (RPM)",
                      accelerationRpmPerSec: "Agitator Acceleration (RPM/s)",
                      ratedSpeed: "Rated Agitator Speed (RPM)",
                      rotorInertia: "Agitator Rotor Inertia (kg·m²)",
                      motorTorqueRated: "Agitator Rated Motor Torque (N·m)",
                      ratedLoadTorque: "Agitator Rated Load Torque (N·m)",
                      frictionTorque: "Agitator Friction Torque (N·m)",
                      mixingTime: "Elapsed Mixing Time (s)",
                      mixingTimeCommand: "Mixing Time Command (s)",
                    };
                    const runtimeKeys = [
                      "running",
                      "open",
                      "enabled",
                      "rpm",
                      "actualRpm",
                      "accelerationRpmPerSec",
                      "speedPercent",
                      "volume",
                      "level",
                      "levelSetpoint",
                      "targetVolume",
                      "fillTargetVolume",
                      "fillRemainingSeconds",
                      "fillStatus",
                      "pumpCv",
                      "flowRate",
                      "pumpHead",
                      "actualHead",
                      "suctionPressure",
                      "dischargePressure",
                      "differentialPressure",
                      "temperatureCommand",
                      "outletTemp",
                      "opening",
                      "power",
                      "mixingTime",
                      "mixingTimeCommand",
                      "temperature",
                      "wasEnabled",
                      "bottomPressure",
                      "bottomPressureGauge",
                      "liquidHeight",
                      "diameter",
                      "capacity",
                      "ratedHead",
                      "shutoffHead",
                      "ratedSpeed",
                      "efficiency",
                    ];
                    const plcDriven = ["running", "open", "enabled", "rpm"].includes(
                      key,
                    );
                    const readOnly = runtimeKeys.includes(key);
                    if (typeof value === "boolean")
                      return (
                        <div className="parameter-row" key={key}>
                          <label>
                            {labels[key] || key}
                            {plcDriven ? " · PLC STATE" : ""}
                          </label>
                          <span
                            className={`parameter-state ${value ? "active" : ""}`}
                          >
                            {value ? "RUN / ON" : "STOP / OFF"}
                          </span>
                        </div>
                      );
                    return (
                      <div className="parameter-row" key={key}>
                        <label>{labels[key] || key}</label>
                        {readOnly ? (
                          <span className="parameter-value">
                            {key === "fillRemainingSeconds"
                              ? Number(value) > 0
                                ? `${Math.ceil(Number(value) / 60)} min ${Math.ceil(Number(value) % 60)} s`
                                : "—"
                              : typeof value === "number"
                                ? Number(value).toFixed(
                                    key === "level" ||
                                      key === "pumpCv" ||
                                      key === "temperatureCommand" ||
                                      key === "opening"
                                      ? 1
                                      : 2,
                                  )
                                : String(value)}
                          </span>
                        ) : (
                          <input
                            className="field-input compact"
                            type={typeof value === "number" ? "number" : "text"}
                            value={String(value)}
                            onChange={(e) => {
                              const newValue =
                                typeof value === "number"
                                  ? Number(e.target.value)
                                  : e.target.value;

                              updateParameter(key, newValue);

                              if (key === "maxFlowRate") {
                                updateParameter("ratedFlow", Number(newValue));
                              }
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                <div className="section-caption">
                  PLC TAG MAPPING · {activeNode.data.tags?.length || 0} TAGS
                </div>
                <div className="tag-help">
                  Command / PID = PLC → Web (READ). Feedback = Web → PLC
                  (WRITE). Target Volume của Buffer Tank và Mixing Time của
                  Mixing Tank được đọc từ PLC; thời gian nạp là dự báo, Web
                  không tự dừng bơm khi đạt mục tiêu. Buffer Tank và Mixing Tank
                  nhận nguyên liệu từ Ingredient Tank qua bơm.
                </div>
                {(activeNode.data.tags || []).map((tag) => (
                  <div className="tag-map-row" key={tag.key}>
                    <div className="tag-map-title">
                      <b>{tag.label}</b>
                      <small>
                        {tag.key} ·{" "}
                        {tag.direction === "read"
                          ? "PLC → Web · READ"
                          : "Web → PLC · WRITE"}
                      </small>
                    </div>
                    <input
                      className="field-input compact"
                      aria-label={`${tag.label} address`}
                      placeholder="DB1,X0.0"
                      value={tag.address}
                      onChange={(e) =>
                        updateTag(tag.key, { address: e.target.value })
                      }
                    />
                    <select
                      className="field-input compact"
                      value={tag.type}
                      onChange={(e) =>
                        updateTag(tag.key, {
                          type: e.target.value as DeviceTag["type"],
                        })
                      }
                    >
                      <option>BOOL</option>
                      <option>REAL</option>
                      <option>INT</option>
                      <option>DINT</option>
                      <option>TIME</option>
                    </select>
                  </div>
                ))}
                {activeNode.data.kind === "mixer" && (
                  <div className="tag-help">
                    TIME (Siemens) lưu dạng DINT milliseconds. Với Mixing Time, chọn kiểu TIME và nhập địa chỉ DBx,DINTbyte; Gateway tự đổi milliseconds sang seconds cho mô hình.
                  </div>
                )}
                <div className="device-runtime-actions">
                  <button
                    className="toolbar-btn"
                    disabled={
                      deviceBusy ||
                      !activeNode.data.tags?.some(
                        (t) => t.address.trim() && t.direction !== "write",
                      )
                    }
                    onClick={readDeviceTags}
                  >
                    <Activity size={13} />{" "}
                    {deviceBusy ? "Đang đọc" : "Read PLC commands"}
                  </button>
                </div>
                <div className="device-plc-message">
                  Không có công tắc điều khiển thiết bị tại đây. Web chỉ đọc
                  lệnh và PID từ PLC; không tự dừng bơm khi đạt Level Setpoint.
                  Feedback mô phỏng được ghi về PLC theo tag WRITE.
                </div>
                <div className="device-feedback">
                  <b>PLC COMMAND READ STATUS</b>
                  <span>{deviceMessage}</span>
                  {activeNode.data.plcValues &&
                    Object.entries(activeNode.data.plcValues).map(([k, v]) => (
                      <span key={k}>
                        {k}: <strong>{String(v)}</strong>
                      </span>
                    ))}
                </div>
                {activeNode.data.plcValues &&
                  Object.keys(activeNode.data.plcValues).length > 0 && (
                    <div className="device-feedback">
                      <b>LAST PLC READ VALUES</b>
                      {Object.entries(activeNode.data.plcValues).map(
                        ([k, v]) => (
                          <span key={k}>
                            {k}
                            <strong>{String(v)}</strong>
                          </span>
                        ),
                      )}
                    </div>
                  )}
                <div className="section-caption">CONNECTION PORTS</div>
                <div className="port-info">
                  <span>IN · OUT · TOP · BOTTOM</span>
                  <small>Hỗ trợ nối nhiều hướng</small>
                </div>
                <button className="danger-outline" onClick={deleteSelected}>
                  <Trash2 size={14} /> Delete equipment
                </button>
              </div>
            ) : activeEdge ? (
              <div className="property-content">
                <div className="selected-card">
                  <div className="selected-symbol pipe-symbol">↔</div>
                  <div>
                    <b>{activeEdge.data?.label || "Pipe"}</b>
                    <small>PIPE · {activeEdge.id}</small>
                  </div>
                </div>
                <label className="field-label">Pipe name</label>
                <input
                  className="field-input"
                  value={activeEdge.data?.label || "Pipe"}
                  onChange={(e) => updatePipe({ label: e.target.value })}
                />
                <label className="field-label">Diameter (mm)</label>
                <input
                  className="field-input"
                  type="number"
                  value={activeEdge.data?.diameter ?? 50}
                  onChange={(e) =>
                    updatePipe({ diameter: Number(e.target.value) })
                  }
                />
                <label className="field-label">Length (m)</label>
                <input
                  className="field-input"
                  type="number"
                  value={activeEdge.data?.length ?? 3}
                  onChange={(e) =>
                    updatePipe({ length: Number(e.target.value) })
                  }
                />
                <label className="field-label">Material</label>
                <select
                  className="field-input"
                  value={activeEdge.data?.material || "Stainless steel 304"}
                  onChange={(e) => updatePipe({ material: e.target.value })}
                >
                  <option>Stainless steel 304</option>
                  <option>Stainless steel 316L</option>
                  <option>Carbon steel</option>
                  <option>PVC</option>
                </select>
                <label className="field-label">Medium</label>
                <select
                  className="field-input"
                  value={activeEdge.data?.medium || "Liquid"}
                  onChange={(e) => updatePipe({ medium: e.target.value })}
                >
                  <option>Liquid</option>
                  <option>Water</option>
                  <option>Steam</option>
                  <option>Air</option>
                </select>
                <label className="field-label">Flow direction</label>
                <select
                  className="field-input"
                  value={activeEdge.data?.flowDirection || "forward"}
                  onChange={(e) =>
                    updatePipe({
                      flowDirection: e.target
                        .value as PipeData["flowDirection"],
                    })
                  }
                >
                  <option value="forward">Forward</option>
                  <option value="reverse">Reverse</option>
                </select>
                <div className="port-info">
                  <small>
                    Đường ống đang nối: {activeEdge.source} →{" "}
                    {activeEdge.target}
                  </small>
                </div>
                <button className="danger-outline" onClick={deleteSelected}>
                  <Trash2 size={14} /> Delete pipe
                </button>
              </div>
            ) : (
              <div className="empty-inspector">
                <div className="empty-icon">
                  <Box size={26} />
                </div>
                <b>No selection</b>
                <p>
                  Chọn một thiết bị hoặc đường ống trên workspace để chỉnh sửa
                  thông số.
                </p>
                <div className="tip">
                  <Zap size={14} /> Tip: Kéo thiết bị từ thư viện vào vùng thiết
                  kế.
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
      <footer className="app-footer">
        <span>
          INDUSTRIAL SIMULATOR <b>v0.4.0</b>
        </span>
        <span>DESIGN · CONNECT · CONFIGURE</span>
        <span>STAGE 5.3 · BIDIRECTIONAL PLC SYNC</span>
      </footer>
    </div>
  );
}
export default function App() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  );
}

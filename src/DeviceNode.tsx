import { memo, type CSSProperties } from "react";
import { Handle, Position, type NodeProps } from "reactflow";
import { catalog } from "./catalog";
import type { DeviceData } from "./types";

function EquipmentArt({
  kind,
  parameters,
}: {
  kind: DeviceData["kind"];
  parameters: DeviceData["parameters"];
}) {
  const common = {
    fill: "none",
    stroke: "#8daab4",
    strokeWidth: 2.2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (kind === "tank" || kind === "ingredientTank") {
    const level =
      kind === "ingredientTank"
        ? 100
        : Math.max(0, Math.min(100, Number(parameters.level ?? 0)));
    const fillHeight = (66 * level) / 100;
    const y = 80 - fillHeight;
    return (
      <svg viewBox="0 0 130 92" className="equipment-art" aria-hidden="true">
        <defs>
          <clipPath id={`tank-clip-${Math.round(level)}`}>
            <path d="M20 13v55c0 10 8 16 18 16h54c10 0 18-6 18-16V13z" />
          </clipPath>
        </defs>
        <ellipse
          cx="65"
          cy="13"
          rx="45"
          ry="8"
          fill="#eaf2f2"
          stroke="#8ca9ae"
          strokeWidth="2"
        />
        <path
          d="M20 13v55c0 10 8 16 18 16h54c10 0 18-6 18-16V13"
          fill="#f7fbfa"
          stroke="#8ca9ae"
          strokeWidth="2"
        />
        <g clipPath={`url(#tank-clip-${Math.round(level)})`}>
          <rect
            x="20"
            y={y}
            width="90"
            height={fillHeight + 4}
            fill={
              kind === "ingredientTank" ? "#34d399" : "#25b9c7"
            }
            opacity=".82"
          />
          <path
            d={`M22 ${y} Q42 ${y - 4} 65 ${y} T108 ${y}`}
            fill="none"
            stroke="#b7f5f4"
            strokeWidth="2"
          />
        </g>
        <path d="M20 13c0 5 20 9 45 9s45-4 45-9" {...common} />
      </svg>
    );
  }
  if (kind === "mixer") {
    const level = Math.max(0, Math.min(100, Number(parameters.level ?? 0)));

    // Đáy lòng bồn tại tọa độ Y = 124
    const tankBottomY = 124;

    // Chiều cao chất lỏng tối đa
    const maxLiquidHeight = 76;

    const liquidHeight = (maxLiquidHeight * level) / 100;
    const liquidY = tankBottomY - liquidHeight;
    return (
      <svg viewBox="0 0 130 130" className="equipment-art" aria-hidden="true">
        <defs>
          <clipPath id="mixer-tank-clip">
            <path d="M19 39h92v57c0 18-13 28-29 28H48c-16 0-29-10-29-28z" />
          </clipPath>
        </defs>
        <circle
          cx="65"
          cy="12"
          r="13"
          fill="#1d2d49"
          stroke="#7185a6"
          strokeWidth="2"
        />
        <text
          x="65"
          y="15"
          textAnchor="middle"
          fontSize="7"
          fill="#e9f3ff"
          fontWeight="700"
        >
          M-201
        </text>
        <path d="M65 25v13" stroke="#9bb2c7" strokeWidth="4" />
        <path
          d="M19 39h92v57c0 18-13 28-29 28H48c-16 0-29-10-29-28z"
          fill="#f8fbfa"
          stroke="#8ca9ae"
          strokeWidth="2.2"
        />
        <path
          d="M20 40h90"
          stroke="#13b8c4"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <g clipPath="url(#mixer-tank-clip)">
          <rect
            x="20"
            y={liquidY}
            width="90"
            height={liquidHeight + 2}
            fill="#25b9c7"
            opacity=".72"
          />
          <path
            d={`M22 ${liquidY} Q42 ${liquidY - 4} 65 ${liquidY} T108 ${liquidY}`}
            fill="none"
            stroke="#b7f5f4"
            strokeWidth="2"
          />
        </g>
        <path d="M65 39v66" stroke="#8da5b9" strokeWidth="4" />
        <rect x="60" y="78" width="10" height="34" rx="4" fill="#090f16" />
        {/* Cánh khuấy trục đứng: hai bản cánh song song với trục, quay quanh trục Y */}
        <g
          className={
            Number(parameters.actualRpm ?? 0) > 0.1
              ? "mixer-blades spinning"
              : "mixer-blades"
          }
          style={{
            animationDuration: `${600 / Math.max(Number(parameters.actualRpm ?? 0), 0.1)}s`,
            animationPlayState: Number(parameters.actualRpm ?? 0) > 0.1 ? "running" : "paused",
          }}
        >
          {/* Thanh liên kết ngang của cánh khuấy */}
          <rect x="43" y="88" width="44" height="5" rx="2.5" fill="#182a38" />
          {/* Hai bản cánh đứng */}
          <rect x="43" y="82" width="7" height="25" rx="2" fill="#263d4d" stroke="#9fb5c2" strokeWidth="1" />
          <rect x="80" y="82" width="7" height="25" rx="2" fill="#263d4d" stroke="#9fb5c2" strokeWidth="1" />
          {/* Moay-ơ nối với trục */}
          <circle cx="65" cy="90.5" r="4.5" fill="#d7e5ec" stroke="#263d4d" strokeWidth="1.5" />
        </g>
      </svg>
    );
  }
  if (kind === "heating" || kind === "cooling") {
    const hot = kind === "heating";
    const c = hot ? "#ee9a31" : "#45a9e8";
    return (
      <svg
        viewBox="0 0 88 92"
        className="equipment-art heat-art"
        aria-hidden="true"
      >
        <rect
          x="9"
          y="5"
          width="70"
          height="75"
          rx="17"
          fill={hot ? "#fff0d8" : "#e4f3ff"}
          stroke={c}
          strokeWidth="2.5"
        />
        <circle cx="65" cy="17" r="3.5" fill={hot ? "#e9bd79" : "#78c9fa"} />
        <path
          d="M25 28c17 0 5 11 22 17s-12 12 0 19 6 9 0 10"
          fill="none"
          stroke={c}
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <path
          d="M65 17v-8m-4 4h8m-7-7 6 6m0-6-6 6"
          stroke={c}
          strokeWidth="1.7"
          strokeLinecap="round"
          opacity={hot ? 0 : 1}
        />
      </svg>
    );
  }
  if (kind === "pump")
    return (
      <svg viewBox="0 0 110 82" className="equipment-art" aria-hidden="true">
        {/* Vỏ bơm */}
        <circle
          cx="48"
          cy="40"
          r="27"
          fill="#d9eaf4"
          stroke="#4b91c5"
          strokeWidth="4"
        />

        {/* Vùng cánh quạt */}
        <circle
          cx="48"
          cy="40"
          r="20"
          fill="#7daed0"
          stroke="#f1f7fb"
          strokeWidth="2"
        />

        {/* Cụm 3 cánh quạt đối xứng */}
        <g
          className={
            Number(parameters.actualRpm ?? 0) > 1
              ? "pump-impeller spinning"
              : "pump-impeller"
          }
          style={{
            animationDuration: `${900 / Math.max(Number(parameters.actualRpm ?? 0), 1)}s`,
            animationPlayState:
              Number(parameters.actualRpm ?? 0) > 0.1 ? "running" : "paused",
          }}
          fill="#f4fbff"
          stroke="#e5f3fb"
          strokeWidth="0.7"
          strokeLinejoin="round"
        >
          <path d="M48 36 C44 31 42 26 45 21 C51 22 55 27 53 33 C52 36 50 38 48 40 Z" />

          <path
            d="M48 36 C44 31 42 26 45 21 C51 22 55 27 53 33 C52 36 50 38 48 40 Z"
            transform="rotate(120 48 40)"
          />

          <path
            d="M48 36 C44 31 42 26 45 21 C51 22 55 27 53 33 C52 36 50 38 48 40 Z"
            transform="rotate(240 48 40)"
          />

          {/* Trục giữa */}
          <circle
            cx="48"
            cy="40"
            r="4.2"
            fill="#f8fdff"
            stroke="#d9eaf4"
            strokeWidth="1"
          />
        </g>

        {/* Đầu nối và đường ống */}
        <path
          d="M75 31h20v18H75"
          fill="#c6d5e2"
          stroke="#6e94b3"
          strokeWidth="2"
        />

        <path
          d="M18 40H8"
          stroke="#4b91c5"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </svg>
    );
  if (kind === "valve")
    return (
      <svg viewBox="0 0 90 82" className="equipment-art" aria-hidden="true">
        <path
          d="M45 10v15m-8-15h16"
          stroke="#6d8799"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          className={
            Number(parameters.opening ?? 0) > 0
              ? "valve-disc valve-open"
              : "valve-disc"
          }
          d="M45 25L23 42l22 17 22-17z"
          fill="#c8d5dc"
          stroke="#6f8998"
          strokeWidth="2.5"
        />
        <path
          d="M23 42H8m59 0h15"
          stroke="#8ba3ad"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path d="M45 25v-9" stroke="#6d8799" strokeWidth="3" />
      </svg>
    );
  return (
    <svg viewBox="0 0 100 80" className="equipment-art" aria-hidden="true">
      <circle
        cx="50"
        cy="40"
        r="25"
        fill="#e5f0f2"
        stroke="#68a9a9"
        strokeWidth="2"
      />
      <path d="M50 18v44M28 40h44" stroke="#68a9a9" strokeWidth="2" />
    </svg>
  );
}

function getPortGeometry(kind: DeviceData["kind"]) {
  // Coordinates are measured against the visible SVG artwork, not the full node box.
  // This keeps the pipe endpoints flush with the actual equipment body.
  switch (kind) {
    case "tank":
      return { left: 28, right: 115, y: 62 };
    case "ingredientTank":
      return { left: 28, right: 115, y: 62 };
    case "mixer":
      return { left: 28, right: 122, y: 73 };
    case "pump":
      return { left: 27, right: 116, y: 61 };
    case "valve":
      return { left: 28, right: 122, y: 61 };
    case "heating":
      return { left: 29, right: 103, y: 59 };
    case "cooling":
      return { left: 29, right: 103, y: 59 };
    default:
      return { left: 24, right: 126, y: 60 };
  }
}

function DeviceNode({ data, selected }: NodeProps<DeviceData>) {
  const item = catalog.find((x) => x.kind === data.kind)!;
  const ports = getPortGeometry(data.kind);
  return (
    <div
      className={`device-node device-${data.kind} ${selected ? "selected" : ""} ${data.parameters.running || data.parameters.enabled || ((data.kind === "pump" || data.kind === "mixer") && Number(data.parameters.actualRpm ?? 0) > 1) ? "device-running" : ""} ${data.parameters.fault ? "device-fault" : ""}`}
      style={{ "--device-color": item.color } as CSSProperties}
    >
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        style={{ left: ports.left, top: ports.y }}
      />
      <div className="device-art-wrap">
        <EquipmentArt kind={data.kind} parameters={data.parameters} />
      </div>
      <div className="device-label">{data.label}</div>
      <div className="device-meta">
        {data.tagPrefix}
        {data.kind === "tank"
          ? ` · ${Math.round(Number(data.parameters.level ?? 0))}% · ${Math.round(Number(data.parameters.volume ?? 0))} L`
          : data.kind === "ingredientTank"
            ? " · ALWAYS FULL"
            : data.kind === "pump"
              ? ` · ${data.parameters.running ? "RUN" : Number(data.parameters.actualRpm ?? 0) > 1 ? "COAST" : "STOP"}`
              : data.kind === "valve"
                ? ` · ${Math.round(Number(data.parameters.opening ?? 0))}%`
                : data.kind === "mixer"
                  ? ` · ${Math.round(Number(data.parameters.level ?? 0))}% · ${Math.round(Number(data.parameters.volume ?? 0))} L · ${Number(data.parameters.actualRpm ?? 0) > 1 ? `${Math.round(Number(data.parameters.actualRpm))} RPM${data.parameters.running ? "" : " · COAST"}` : "STOP"}`
                  : data.kind === "heating" || data.kind === "cooling"
                    ? ` · ${Number(data.parameters.outletTemp ?? 0).toFixed(1)}°C`
                    : ""}
      </div>
      <div className="device-ports">
        <span>IN</span>
        <span>OUT</span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        style={{ right: 150 - ports.right, top: ports.y }}
      />
    </div>
  );
}
export default memo(DeviceNode);

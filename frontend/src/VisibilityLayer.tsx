import { useId } from "react";
import { buildSceneVision } from "./sceneVision";
import { MapPoint } from "./types";

interface Props {
  vision: ReturnType<typeof buildSceneVision>;
  explored?: MapPoint[][];
  pan: MapPoint;
  zoom: number;
  isGm: boolean;
}

function points(polygon: MapPoint[]) {
  return polygon.map(({ x, y }) => x.toFixed(2) + "," + y.toFixed(2)).join(" ");
}

export function VisibilityLayer({ vision, explored = [], pan, zoom, isGm }: Props) {
  const id = useId();
  const { settings, sight, darkvision, lights } = vision;
  if (!settings.enabled) return null;
  const camera = "translate(" + pan.x + " " + pan.y + ") scale(" + zoom + ")";
  const clip = (name: string) => "url(#" + id + name + ")";
  const makeClip = (name: string, polygons: MapPoint[][]) => (
    <clipPath id={id + name} clipPathUnits="userSpaceOnUse">
      {polygons.map((polygon, i) => polygon.length > 0 && (
        <polygon key={i} transform={camera} points={points(polygon)} />
      ))}
    </clipPath>
  );

  return (
    <svg className="visibility-layer" aria-hidden="true" style={{
      transform: "translate(" + (-pan.x / zoom) + "px, " + (-pan.y / zoom) + "px) scale(" + (1 / zoom) + ")",
    }}>
      <defs>
        {makeClip("explored", explored)}
        {makeClip("sight", sight)}
        {makeClip("darkvision", darkvision)}
        {makeClip("illuminated", lights.map((light) => light.polygon))}
        {makeClip("glow", [...sight, ...darkvision])}
        <filter id={id + "soft"} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <mask id={id + "fog"} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
          <rect width="100%" height="100%" fill="white" />
          <g filter={"url(#" + id + "soft)"}>
            {explored.length > 0 && (
              <rect width="100%" height="100%" fill="#787878" clipPath={clip("explored")} />
            )}
            <rect width="100%" height="100%" fill="#383838" clipPath={clip("darkvision")} />
            {settings.ambient > 0 && (
              <rect
                width="100%" height="100%" fill="black" clipPath={clip("sight")}
                opacity={0.45 + settings.ambient * 0.0055}
              />
            )}
            <g clipPath={clip("sight")}>
              <rect width="100%" height="100%" fill="black" clipPath={clip("illuminated")} />
            </g>
          </g>
        </mask>
        {lights.map((light) => (
          <radialGradient
            key={light.id} id={id + light.id} gradientUnits="userSpaceOnUse"
            cx={light.x} cy={light.y} r={light.radius}
          >
            <stop offset="0%" stopColor={light.color} stopOpacity={0.62} />
            <stop offset="70%" stopColor={light.color} stopOpacity={0.26} />
            <stop offset="100%" stopColor={light.color} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>
      {!isGm && vision.dynamic && (
        <rect
          width="100%" height="100%" fill={settings.color}
          opacity={settings.opacity / 100} mask={clip("fog")}
        />
      )}
      <g clipPath={isGm || !vision.dynamic ? undefined : clip("glow")}>
        <g transform={camera}>
          {lights.map((light) => (
            <polygon key={light.id} points={points(light.polygon)} fill={clip(light.id)} />
          ))}
        </g>
      </g>
    </svg>
  );
}

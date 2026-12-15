import { FogRect, FogSettings, MapPoint, Scene, SceneToken, TokenVision, VisionBarrier } from "./types";

export const DEFAULT_FOG: FogSettings = {
  enabled: false, ambient: 100, color: "#0b132b", opacity: 100, gm_opacity: 42,
};

export const DEFAULT_VISION: TokenVision = {
  owner: "", range: 300, angle: 360, direction: 0, darkvision: 0, tremorsense: 0, see_invisible: false,
};

const TAU = 2 * Math.PI;
const EPSILON = 1e-5;
const RAY_OFFSET = 5e-4;
const ENDPOINT_SNAP = 1e-3;
const toRadians = (degrees: number) => degrees * Math.PI / 180;
const normalizeAngle = (angle: number) => ((angle % TAU) + TAU) % TAU;
const minus = (a: MapPoint, b: MapPoint): MapPoint => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: MapPoint, b: MapPoint) => a.x * b.y - a.y * b.x;
const distance = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const nameKey = (name: string) => name.trim().toLocaleLowerCase();

export function inFogArea(area: FogRect, point: MapPoint) {
  return point.x >= area.x && point.x < area.x + area.width
    && point.y >= area.y && point.y < area.y + area.height;
}

// Solves origin + t * ray = a + u * (b - a). Both endpoints count as obstacles.
function rayHit(origin: MapPoint, ray: MapPoint, barrier: VisionBarrier) {
  const segment = minus(barrier.b, barrier.a);
  const offset = minus(barrier.a, origin);
  const determinant = cross(ray, segment);
  if (Math.abs(determinant) < EPSILON) return Infinity;
  const t = cross(offset, segment) / determinant;
  const u = cross(offset, ray) / determinant;
  return t > EPSILON && u >= -ENDPOINT_SNAP && u <= 1 + ENDPOINT_SNAP ? t : Infinity;
}

function blocksSight(barrier: VisionBarrier) {
  return barrier.kind !== "window" && !barrier.open;
}

function edgePoints(barriers: VisionBarrier[]) {
  const points = barriers.flatMap(({ a, b }) => [a, b]);
  // Crossing barriers can change which segment is nearest between two endpoints.
  barriers.forEach((first, i) => {
    const ray = minus(first.b, first.a);
    for (let j = i + 1; j < barriers.length; j++) {
      const t = rayHit(first.a, ray, barriers[j]);
      if (t <= 1) points.push({ x: first.a.x + t * ray.x, y: first.a.y + t * ray.y });
    }
  });
  return points;
}

function visibilityPolygon(
  origin: MapPoint, radius: number, direction: number, angle: number,
  barriers: VisionBarrier[], vertices: MapPoint[],
) {
  if (radius <= 0) return [];
  const start = toRadians(direction - angle / 2);
  const spread = toRadians(angle);
  const steps = Math.max(2, Math.ceil(angle / 4));
  const rays = Array.from({ length: steps + 1 }, (_, i) => i * spread / steps);
  for (const vertex of vertices) {
    if (distance(origin, vertex) < EPSILON) continue;
    const heading = Math.atan2(vertex.y - origin.y, vertex.x - origin.x) - start;
    for (const offset of [-RAY_OFFSET, 0, RAY_OFFSET]) {
      const ray = normalizeAngle(heading + offset);
      if (ray <= spread) rays.push(ray);
    }
  }
  const sorted = rays.sort((a, b) => a - b).filter((r, i, arr) => i === 0 || r - arr[i - 1] > 1e-6);
  const points = sorted.map((heading) => {
    const ray = { x: Math.cos(start + heading), y: Math.sin(start + heading) };
    let length = radius;
    for (const barrier of barriers) length = Math.min(length, rayHit(origin, ray, barrier));
    return { x: origin.x + length * ray.x, y: origin.y + length * ray.y };
  });
  return angle === 360 ? points : [origin, ...points];
}

export function movementBlocked(scene: Scene, from: MapPoint, to: MapPoint) {
  const ray = minus(to, from);
  return scene.fog?.barriers?.some((barrier) => !barrier.open && rayHit(from, ray, barrier) <= 1) ?? false;
}

export function buildSceneVision(scene: Scene, viewer: string, isGm: boolean) {
  const settings = scene.fog?.settings ?? DEFAULT_FOG;
  const dynamic = settings.enabled && scene.tokens.some((token) => !!token.vision);
  const areas = scene.fog?.areas ?? [];
  const masked = (point: MapPoint) => areas.some((area) => inFogArea(area, point));
  const barriers = (scene.fog?.barriers ?? []).filter(blocksSight);
  const vertices = settings.enabled ? edgePoints(barriers) : [];
  const clearPath = (from: MapPoint, to: MapPoint) => {
    const ray = minus(to, from);
    return !barriers.some((barrier) => rayHit(from, ray, barrier) < 1);
  };
  const viewers = dynamic && !isGm ? scene.tokens.flatMap((token) => {
    const vision = token.vision;
    if (!vision || token.hidden || masked(token)) return [];
    if (vision.owner && nameKey(vision.owner) !== nameKey(viewer)) return [];
    return [{ token, vision }];
  }) : [];
  const controlled = new Set(viewers.map(({ token }) => token.id));
  const lights = settings.enabled ? (scene.fog?.lights ?? []).filter((light) => light.enabled) : [];
  const inCone = (from: MapPoint, to: MapPoint, vision: TokenVision) => {
    if (vision.angle === 360 || distance(from, to) < EPSILON) return true;
    const angle = Math.atan2(to.y - from.y, to.x - from.x) - toRadians(vision.direction - vision.angle / 2);
    return normalizeAngle(angle + EPSILON) <= toRadians(vision.angle) + EPSILON * 2;
  };
  const canSee = (token: SceneToken) => {
    if (isGm) return true;
    if (token.hidden || masked(token)) return false;
    if (!dynamic) return !token.invisible;
    if (controlled.has(token.id)) return true;
    const lit = settings.ambient > 0 || lights.some((light) =>
      distance(token, light) <= light.radius && clearPath(light, token)
    );
    return viewers.some(({ token: observer, vision }) => {
      const range = distance(observer, token);
      if (vision.tremorsense > 0 && range <= vision.tremorsense) return true;
      const visualRange = lit ? Math.max(vision.range, vision.darkvision) : vision.darkvision;
      return visualRange > 0 && range <= visualRange && (!token.invisible || vision.see_invisible)
        && inCone(observer, token, vision) && clearPath(observer, token);
    });
  };

  return {
    settings,
    dynamic,
    canSee,
    controlled,
    sight: viewers.map(({ token, vision }) => visibilityPolygon(
      token, vision.range, vision.direction, vision.angle, barriers, vertices,
    )),
    darkvision: viewers.map(({ token, vision }) => visibilityPolygon(
      token, vision.darkvision, vision.direction, vision.angle, barriers, vertices,
    )),
    lights: lights.map((light) => ({
      ...light,
      polygon: visibilityPolygon(light, light.radius, 0, 360, barriers, vertices),
    })),
    hasViewers: viewers.length > 0,
  };
}

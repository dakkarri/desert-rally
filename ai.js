// Simple but believable opponents: they hold a racing line, brake for curves,
// drift between lanes and jink around the player.
import { centreX, roadHeading, lateralOffset, ROAD_HALF } from './track.js';
import { clamp, wrapAngle } from './util.js';

export function aiInput(car, t, others) {
  const z = car.pos.z;
  const look = 22 + Math.abs(car.speed) * 0.25;
  const zAhead = z + look;

  // lane drift
  let lane = car.laneOffset + 5.5 * Math.sin(t * 0.55 + car.phase) + 2.5 * Math.sin(t * 1.7 + car.phase * 2.1);

  // avoid cars just ahead in the same lane
  for (const o of others) {
    if (o === car) continue;
    const dz = o.pos.z - car.pos.z;
    if (dz > 1 && dz < 16) {
      const dlat = lateralOffset(o.pos.x, o.pos.z) - lateralOffset(car.pos.x, car.pos.z);
      if (Math.abs(dlat) < 4.2) {
        lane -= Math.sign(dlat || (Math.random() - 0.5)) * 6.5;
      }
    }
  }
  lane = clamp(lane, -ROAD_HALF + 2.5, ROAD_HALF - 2.5);

  const targetX = centreX(zAhead) + lane;
  const desired = Math.atan2(targetX - car.pos.x, zAhead - z);
  let steer = clamp(wrapAngle(desired - car.heading) * 2.4, -1, 1);

  // slow down for curves: compare heading now vs further ahead
  const curve = Math.abs(wrapAngle(roadHeading(z + 90) - roadHeading(z)));
  const cornerFactor = clamp(1 - curve * 0.55, 0.62, 1);
  const targetSpeed = car.baseMax * cornerFactor * car.skill;
  const throttle = car.speed < targetSpeed ? 1 : 0;
  const brake = car.speed > targetSpeed * 1.14 ? 0.55 : 0;

  return { throttle, brake, steer, nitro: false };
}

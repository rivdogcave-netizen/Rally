// Ridgeline Rally — three rally-inspired cars. Pure data so it runs headlessly.
// Each car has a distinct drivetrain feel while staying arcade-controllable.

export const CAR_SPECS = [
  {
    id: 'rwd',
    name: 'VULPINE RS',
    cls: 'RWD',
    tagline: 'Rear-drive classic. Loose tail, big angles.',
    blurb: 'RWD · tail-happy on power',
    bodyStyle: 'coupe',
    topSpeed: 33.0,
    accel: 10.6,
    brake: 16.5,
    grip: 3.25,
    steer: 2.55,
    powerOversteer: 0.72, // rear grip loss under throttle
    liftOversteer: 0.76, // rear grip loss when lifting off
    powerUndersteer: 0.0,
    handbrakeGrip: 0.42,
    handbrakeYaw: 1.4,
    launch: 0.94,
    stability: 0.5,
    colors: { body: 0xd93b2f, stripe: 0xf2e8d0, roof: 0xf2e8d0, rim: 0xd8cfbb },
  },
  {
    id: 'fwd',
    name: 'SPARROW GTI',
    cls: 'FWD',
    tagline: 'Front-drive hot hatch. Planted and pointy.',
    blurb: 'FWD · stable, lifts a wheel',
    bodyStyle: 'hatch',
    topSpeed: 31.6,
    accel: 11.5,
    brake: 17.0,
    grip: 3.75,
    steer: 2.5,
    powerOversteer: 0.0,
    liftOversteer: 0.34,
    powerUndersteer: 0.85,
    handbrakeGrip: 0.48,
    handbrakeYaw: 1.28,
    launch: 1.0,
    stability: 0.62,
    colors: { body: 0x2f7fdc, stripe: 0xf4efdf, roof: 0xf4efdf, rim: 0xe6e0cf },
  },
  {
    id: 'awd',
    name: 'NORTHSTAR 4',
    cls: 'AWD',
    tagline: 'All-wheel grip monster. Fast out of anywhere.',
    blurb: 'AWD · huge traction, all-weather',
    bodyStyle: 'sedan',
    topSpeed: 32.6,
    accel: 12.4,
    brake: 17.5,
    grip: 4.05,
    steer: 2.45,
    powerOversteer: 0.1,
    liftOversteer: 0.3,
    powerUndersteer: 0.3,
    handbrakeGrip: 0.5,
    handbrakeYaw: 1.22,
    launch: 1.12,
    stability: 0.66,
    colors: { body: 0x2b8d5c, stripe: 0xf1d15a, roof: 0xf1d15a, rim: 0xe8e2d0 },
  },
];

export const DEFAULT_CAR_ID = CAR_SPECS[0].id;

export function getCarSpec(id) {
  return CAR_SPECS.find((c) => c.id === id) || CAR_SPECS[0];
}

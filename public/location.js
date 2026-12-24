'use strict';
// Where am I in the house? GPS is far too coarse indoors, so the phone counts steps
// and reads the compass, starting from a point the player taps on the plan.
const Walker = (() => {
  const STEP_M = 0.7;
  let me = null;        // { floor, x, y } in grid squares
  let heading = null;   // compass degrees, clockwise
  let zero = null;      // compass value when the player looks towards the top of the plan
  let listening = false;
  let gravity = 9.81, high = false, lastStep = 0;
  let cell = () => 0.5; // metres per grid square
  let changed = () => {};

  // The same limits as GRID in game.js.
  const clampX = (v) => Math.min(80, Math.max(-60, v));
  const clampY = (v) => Math.min(88, Math.max(-60, v));
  const angle = () => (heading === null || zero === null ? null : (heading - zero + 360) % 360);

  function step() {
    const a = angle();
    if (!me || a === null) return;
    const d = STEP_M / cell();
    me.x = clampX(me.x + Math.sin((a * Math.PI) / 180) * d);
    me.y = clampY(me.y - Math.cos((a * Math.PI) / 180) * d);
    changed();
  }

  // A step is a clear bump in the acceleration, at most three per second.
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null) return;
    const force = Math.hypot(g.x, g.y, g.z);
    gravity = gravity * 0.9 + force * 0.1;
    const bump = force - gravity;
    const now = Date.now();
    if (!high && bump > 1.2 && now - lastStep > 330) { high = true; lastStep = now; step(); }
    else if (high && bump < 0.3) high = false;
  }

  function onTurn(e) {
    if (typeof e.webkitCompassHeading === 'number') heading = e.webkitCompassHeading; // iPhone
    else if (e.alpha !== null) heading = 360 - e.alpha;
    else return;
    if (me && zero !== null) changed();
  }

  // Must be called from a tap: the iPhone only asks for the sensors then.
  async function listen() {
    for (const kind of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
      if (kind?.requestPermission && (await kind.requestPermission()) !== 'granted') return false;
    }
    if (!listening) {
      listening = true;
      addEventListener('devicemotion', onMotion);
      addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onTurn);
    }
    return true;
  }

  return {
    listen,
    step,
    init(opts) { cell = opts.cell; changed = opts.changed; },
    place(floor, x, y) { me = { floor, x: clampX(x), y: clampY(y) }; changed(); },
    // Remember which way "up on the plan" is. False if no compass answered.
    calibrate() { zero = heading; return zero !== null; },
    reset() { me = zero = null; },
    get position() { return me; },
    get direction() { return angle(); },
  };
})();

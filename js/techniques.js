// Short technique notes, written for this trainer. The structure follows the
// QuickerLaps "Essential 12" cheat sheets; the numbers match their sheets.
export const TECH = [
  { n: 1, t: 'Braking points', d: 'l-90', a: 'Pick a fixed marker and hit it every time.', b: 'Start with a point you know is too early. Move it about a car length later each run. The run where the exit gets worse tells you the marker before it was right. Squeeze to full pressure quickly while the car is straight.' },
  { n: 2, t: 'The racing line', d: 'l-exit', a: 'Outside, apex, outside.', b: 'The widest arc carries the most speed. Then bend that rule for what follows: before a long straight, apex later so you can be flat out sooner.' },
  { n: 3, t: 'Trail braking', d: 'l-trail', a: 'Trade brake for steering.', b: 'Braking puts weight on the front tyres, and weight is grip. Keep a little brake on as you turn in, and let it fade to nothing by the slowest point. Let go all at once and the nose goes light. On the road, the red line fades where the brake should. A controller trigger makes this easiest. On keys, hold the brake a moment into the turn.' },
  { n: 4, t: 'Find your lost time', d: 'laguna', a: 'One corner, one point, then compare again.', b: 'Drive a full lap and the report ranks every corner by time lost. Practise the one at the top. Fix the first thing on its list and ignore the rest.' },
  { n: 5, t: 'Session plan', d: 'classroom', a: 'Warm up, set a baseline, work on one thing, then put it together.', b: 'Do three steady laps first. Spend most of the session on a single corner. Finish with two or three full-pace laps and see what stuck.' },
  { n: 6, t: 'Throttle control', d: 'l-exit', a: 'Press once and only add.', b: 'Wait until the car points at the exit. Add power as you take steering away: the tyres cannot do both at full strength. If you have to lift, you went too early.' },
  { n: 7, t: 'Where to look', d: 'l-esses', a: 'Eyes one step ahead of the car.', b: 'Look at the apex before you turn, and at the exit before you reach the apex. The view here is shifted up the road so you can do the same.' },
  { n: 8, t: 'Understeer and oversteer', d: 'l-tight', a: 'Name the end that slid, and when.', b: 'Front sliding is understeer: ease the steering, or arrive slower. Rear sliding is oversteer: be smoother off the brake or onto the power. A red circle at a wheel is a sliding tyre.' },
  { n: 9, t: 'Weight transfer', d: 'l-next-b', a: 'Every input moves weight between the tyres.', b: 'Brakes load the front, throttle loads the rear, and turning loads the outside. Watch the circles at the wheels grow and shrink. The report then shows where the weight was at each point.' },
  { n: 10, t: 'Consistency', d: 'l-double', a: 'Repeat it, then speed it up.', b: 'The dots in each report are your recent attempts. A tight group means you can change one thing and trust the result. A wide spread means the next step is to repeat, not to push.' },
  { n: 12, t: 'The perfect corner', d: 'l-90', a: 'Brake, turn, trail, apex, exit.', b: 'Get the exit right first, then the apex, then the brake marker. A good exit forgives a careful entry. Nothing makes up for a bad exit.' },
];
export const SYMPTOMS = [
  ['I run wide on the exit', 'Apex too early, or power before the car is pointing the right way.', 'l-exit'],
  ['I keep missing the apex', 'Looking too late, or too much speed on entry.', 'l-90'],
  ['The front will not turn in', 'The brake came off too soon or too suddenly.', 'l-trail'],
  ['The rear slides on the power', 'Throttle before the wheel is straight.', 'l-exit'],
  ['I am slow down the straight', 'Late or hesitant throttle in the corner before it.', 'l-exit'],
  ['Linked corners feel messy', 'Using all the road on the first exit when the next corner needs it.', 'l-next-b'],
  ['My times are all over the place', 'No fixed markers, so every run is a new guess.', 'l-90'],
];

# Racing Line Trainer

A top-down driving trainer that shows where the time goes in each corner and what to change, instead of only a lap time.

- **Plan** a line by dragging points, and see its time as if driven perfectly.
- **Drive** a corner, restart instantly, and get one thing to fix first.
- **Compare cars** to see how driven wheels, power and weight move the best line.

Plain HTML, CSS and JavaScript. There is no build step.

    npm run serve        # http://localhost:8080
    npm test             # solver, physics and coaching checks
    npm run stamp        # refresh the ?v= tags on file links; run before every commit
    npm run precompute   # re-solve the stored ideal lines after changing cars, tracks or physics

## How it works

| File | Job |
| --- | --- |
| `js/car.js` | Cars, tyre grip, load transfer, and the performance envelope |
| `js/camera.js` | Calm view heading for driving: turns as little as the road allows |
| `js/paths.js` | Ready-made paths per turn, and which later turns change the line before them |
| `js/solver.js` | Finds the fastest line: speed profile plus an exact gradient of lap time |
| `js/sim.js` | The drivable car, using the same tyre and load maths |
| `js/analysis.js` | Compares a run with the ideal and writes the coaching |
| `js/tracks.js` | Track layouts as lengths and angles |
| `js/app.js`, `view.js`, `charts.js`, `input.js` | Interface, drawing, controls |

The ideal lap assumes a driver who holds the car exactly at its limit, so it is a target to approach. A robot driver in the full simulation gets within about 1 to 4% of it.

## Known limits

- Lime Rock Park and Laguna Seca are built from published lengths, widths and corner descriptions, not survey data. Corner positions and radii are approximate.
- No elevation or banking, tyre temperature or wear, fuel, or gear changes yet.

Technique notes follow the structure of the QuickerLaps "Essential 12" cheat sheets. Fonts: Barlow, SIL Open Font License (`fonts/OFL.txt`).

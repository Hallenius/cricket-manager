# Cricket Manager: match engine

The first piece of the match engine is a physics simulation of a single delivery. It covers release, flight (drag, Magnus, swing), the bounce off the pitch (restitution, friction, spin turn and seam movement), pitch variation, ball wear and weather.

It is plain TypeScript with no runtime dependencies, so the same engine can run headless for whole-match simulation and also drive the game UI. The Mac app in `mac-app/` opens the live page in its own window and keeps saves in files.

## Quick start (Mac)

1. Install Node.js 22.18 or newer (`brew install node`, or the installer from nodejs.org).
2. In this folder, run `npm install`.
3. Run `npm run lab` to build the visualiser and open it in your browser.

You don't need Node to play: open `dist/cricket-manager.html` for the game (a Sheffield Shield season, or a quick five-a-side match), or `dist/delivery-lab.html` for the Delivery lab. It opens in "Watch an over" mode: pick a strategy and bowlers and batters, then press Next over.

| Command | What it does |
|---|---|
| `npm test` | Runs the physics and bowler test suites, including the research calibration targets |
| `npm run demo` | Prints every preset delivery to the terminal. Add a pitch name and ball age: `npm run demo -- "Green seamer" 30` |
| `npm run build` | Rebuilds `dist/delivery-lab.html` and `dist/cricket-manager.html` |
| `npm run typecheck` | Type-checks everything |

## Layout

```
src/engine/physics/
  constants.ts   Pitch and ball dimensions from the Laws of Cricket
  params.ts      EVERY tunable coefficient, with notes (start here to tune)
  weather.ts     Air density and viscosity from temperature, pressure and humidity, plus wind
  ball.ts        Ball wear: lacquer, seam height, rough and shiny sides, hardness, brands
  pitch.ts       Pitch conditions, ageing by match day, cracks, footmarks, local variation
  aero.ts        Drag, Magnus lift, conventional, reverse and contrast swing
  bounce.ts      Impulse bounce with restitution, Coulomb friction, grip or skid, seam deflection
  delivery.ts    RK4 integrator, simulateDelivery(), and the aiming solver solveLaunch()
  presets.ts     Stock deliveries (swing, seam, bouncer, yorker, off-break, leg-break and so on)
src/engine/batting/
  shots.ts       Mock batter: judging the ball, shot selection, the full shot set, bat-ball collision, edges, where the body is
src/engine/match/
  over.ts        Ball-by-ball over simulation, umpiring (bowled, LBW review, wides, no-balls)
  fielding.ts    Field placement, catches and drops, ground fielding, running between the wickets
  commentary.ts  One line of commentary per ball
src/engine/physics/flight.ts  Fly a ball from any state (used for batter predictions and the ball off the bat, with an outfield surface)
src/engine/bowling/
  bowler.ts      Bowler attributes (1-20) and planDelivery(): turns attributes + intent into a release with execution error
  stamina.ts     Physical attributes, energy drain by action, rest and recovery, fatigue effects
  plan.ts        Length plans for the single-ball lab: the mix of targets a bowler chooses from
  strategies.ts  Test match bowling strategies, field settings and the bowler AI (chooseBall)
tests/           node:test suite
src/engine/players/
  player.ts      The Player (batting, bowling, mental, physical attributes), ratings, role names and current ability (CA, 1-200)
  generate.ts    Random players by archetype at a target CA, and the five-a-side test squads
  mental.ts      Mental attributes and their effects
src/engine/match/match.ts  A whole match: innings, captain's bowling changes, sessions and breaks, figures, result
visualiser/      Delivery lab (main.ts, index.html) and the game (app.ts, app.html: start screen, season hub, match day; matchcentre.ts: the match view; replay3d.ts: 3D wicket replays, drawn with scene3d.ts, world3d.ts, procgeo.ts, proctex.ts and post3d.ts; simworker.ts: background matches), bundled into dist/ by tools/build-visualiser.mjs
src/engine/tournament/  Sheffield Shield season: names, grounds and climate, 21-man squads and selection, fixtures, points, the final
src/engine/physics/stumps.ts  Stumps and bails when the ball hits the wicket
```

## Conventions

- SI units inside the engine (m, s, kg, rad). km/h is used only for input speed and readouts.
- x runs down the pitch from the bowler's middle stump (x = 0) to the batter's stumps (x = 22.56).
- y points to the bowler's left, which is the OFF side for a right-handed batter (a right-hander stands left shoulder to the bowler, facing the bowler's left) and the leg side for a left-hander.
- z points up.
- Every random effect comes from a seed, so any delivery can be replayed exactly.

## Using the engine

```ts
import { createPitch, PITCH_PRESETS, DELIVERY_PRESETS, ballAfterOvers, simulateDelivery, DEFAULT_WEATHER } from './src/engine/index.ts';

const pitch = createPitch(PITCH_PRESETS['Green seamer']);
const result = simulateDelivery(DELIVERY_PRESETS['Outswinger (new ball)'], {
  pitch, weather: DEFAULT_WEATHER, ball: ballAfterOvers(3, { brand: 'Dukes', pitchAbrasion: 0.3, outfieldAbrasion: 0.4, polishing: 0.8 }),
}, /* seed */ 42);

result.bounces[0]      // where it pitched, pace and bounce ratios, seam movement, grip or skid
result.air             // swing, drift and wind movement, speed lost in the air
result.atPoppingCrease // line, height and speed when it reaches the batter
result.final           // position, velocity and spin to hand to a batting model
```

If you give a `target` (length and line) instead of launch angles, the solver aims the ball there assuming no random effects. Bowler skill can then be added later as execution error on the target.

## Bowlers

Attributes use a Football Manager style 1-20 scale. Only technical attributes exist so far; mental, physical and hidden ones come later.

| Attribute | Effect in the engine |
|---|---|
| Control | Spread of length, line and speed around what the bowler meant. Mixed 60/40 with the delivery's own skill |
| Pace | Top speed: 20 is about 160 km/h, 17 is 150, 14 is 140, 11 is 130. Below 8 drops to 80-120 km/h for spinners |
| Bounce | Release height on top of body height (1.06 × height, ±0.11 m from Bounce) |
| Seam | Seam angle accuracy, seam stability, and how often the seam misfires (comes out wobbling). Also scales swing and cutter movement |
| Yorker, Bouncer | Accuracy of those lengths, which are harder to hit than a stock length |
| Outswing, Inswing | How close the seam gets to the ideal ~18° and how steady it stays |
| Leg cutter, Off cutter | How much cutting spin goes on the ball, so how far it moves off the pitch |
| Slower ball | How much pace comes off (14% to 25%) and how accurately |

Bowlers don't aim at one spot all day. A length plan (`LENGTH_PLANS`, `chooseTarget`) picks each ball's target. For example, the Test plan is mostly good length with some fuller and back-of-length balls and the odd short one, plus a little natural variation in the aim. Control error then goes on top. Even two identical balls landing on the same spot come off the pitch differently, because of surface texture, seam landing and bounce jitter. A test checks this.

Physical attributes (also 1-20):

| Attribute | Effect so far |
|---|---|
| Running speed | Mostly for fielding later. Adds a small pace modifier: ±4 km/h at the extremes |
| Strength | Mostly for batting later. Adds a small pace modifier: ±3.5 km/h at the extremes |
| Stamina | How fast energy drains and comes back. Each action has a cost: deliveries scale with speed², bouncers and yorkers cost extra, and running and fielding costs are ready for later. Rests restore a share of what's missing: between overs, drinks, lunch, tea, overnight |

Tiredness (`fatigueEffects`) is gentle above about 60% energy, then builds. When fully spent it costs up to 7% of pace, doubles length and line error, adds seam misfires and makes speed less consistent. A Stamina-10 quick ends an 8-over spell at about half energy; a Stamina-18 one stays much fresher over 8 but is down to about 55-60% after a 14-over marathon. A bowler mid-spell gets only the breather at fine leg between his overs, not the full rest of a bowler out of the attack. Pass the bowler's condition to `planDelivery` or `bowl`, which returns the condition after the ball.

Wobble seam and cross seam are extra delivery types driven by Seam. `bowl(bowler, { type, batter, wicket, lengthM?, lineOffM? }, conditions, seed)` plans and simulates one ball. Lines are given toward the batter's off side, so every delivery works for right- and left-handers, right- and left-arm, over and around the wicket.

## Batting (mock)

`playShot(delivery, batter, conditions, seed, { intent, shot?, fieldAzimuths? })` builds on the drives research report and covers the whole shot set:

- **No shot:** leave, duck, sway.
- **Defence:** forward defence, back-foot defence, fend, digging out a yorker. These use soft hands and a face angled down, so the ball drops dead within a few metres.
- **Working the ball:** push into the gap (front and back foot).
- **Straight bat:** straight, off, cover, square and on drives, back-foot drive and punches, flick off the pads, leg glance.
- **Cross bat:** square cut, late cut, pull, hook, sweep.

How a ball is played:

1. 0.2 s before contact the batter reads the ball. They predict the rest of the path with no swing or seam and an average bounce, with a judgement error that shrinks with skill.
2. `chooseShot` picks a shot from the predicted length, the line at the crease and the stumps, the height and the batter's intent ("survive", "balanced" or "attack"). Survivors leave balls they think miss off stump (good players leave closer to the stumps), defend balls at the stumps, work balls on the pads to leg, and punish half-volleys and short wide balls.
3. Attacking shots are aimed at the middle of a gap in the field near the shot's natural direction.
4. The bat face is set so the predicted ball goes to the target. Blocks are adjusted later than drives, so less late movement goes unseen.
5. Errors are added: timing (3.5-14 ms sd by skill), contact (1.5-5 cm sd, more for awkward shots) and the movement after the commit point. A share of the unseen movement (20% club, 65% elite) is corrected late with the hands. This is a tuning value.
6. A rigid bat-ball collision follows, with effective mass, COR, friction along the face and off-centre losses. Errors across the blade give thick edges, thin edges and misses. A straight bat has its toe out and handle in, so outside edges fly up toward the slips and inside edges go down onto pad or stumps. A cross bat is horizontal, so errors across it are vertical: top edges balloon and bottom edges go into the ground.
7. The ball flies with the normal aero model, then bounces and rolls on the outfield.

Each shot also places the batter's legs, body and head (`stance`), which is what the ball hits if it gets past the bat.

`playDrive` is the earlier drives-only batter. `MockBatter` (skill and power, 1-20) is a stand-in until batting attributes are designed. `SAMPLE_BATTERS` has six made-up batters, from elite to tail-ender.

## Bowling strategies (bowler AI)

`BOWLING_STRATEGIES` holds a standard Test plan plus eleven common Test match strategies:

- Fourth-stump channel (the corridor of uncertainty)
- Swing set-up: away, away, away, then the inswinger
- Attack the stumps
- Short-ball barrage from around the wicket with a leg-side trap
- Push back, then pitch up
- Dry up runs
- Tie up an end (hold an end cheaply, bowling to the field)
- Bait the drive
- Around the wicket, angling in to an opposite-handed batter
- Reverse swing, full and straight (old ball)
- Hit the deck with wobble seam

Each strategy sets a menu of balls (delivery type, length, line and weight) or a scripted sequence, which side of the wicket to bowl from, and a matching field. `chooseBall` is the bowler AI. It weights each option by the bowler's skill at it, scales lengths for pace, and adapts within the over: after a boundary it goes back to the stock ball, and after beating the bat it often bowls the same again.

**Tie up an end** (pace, and a spin version) is a holding job (`toField`). The bowler moves the line toward the side with more men saving runs (`lineToField`), leaves the plan about a third as often as usual, and doesn't try the "can't resist" bouncer. A target line set by the manager wins over the field. Each has its own field: a slip and a ring saving the single. Against set top-order batters on a balanced pitch it goes for about 2.5 an over for pace and 1.8 for spin (Standard Test plan 3.5, Dry up runs 2.7), with a wicket roughly every 110 to 130 balls.

## Overs, umpiring and fielding

`simulateOver(innings, seed, { conditions })` bowls six legal balls and returns every ball with its delivery, shot, outcome and a line of commentary, plus the innings state for the next over. Strike changes on odd runs and at the end of the over, a new batter comes in after a wicket, and the bowler's energy drains and recovers.

- **Umpire (`adjudicate`):** bowled; played on; LBW with a Hawk-Eye style review (pitched outside leg, impact outside the line while playing a shot, projected path, and umpire's call when only clipping); wides by reach; no-balls for overstepping and for bouncers over head height.
- **Fielding (`fieldShot`):** fielders react, accelerate, run and dive. Each catch has a chance that falls with ball speed, a short reaction time, awkward height and diving, so catches can be dropped. Otherwise the first fielder who can cut the ball off stops it, or it reaches the boundary. Runs depend on how long the ball takes to come back and on the batter's intent. The keeper and slips stand back for quicks and come up for medium pace.

All fielders are the same until fielding attributes exist.

## Mental attributes and bowler types

All 1-20, in `src/engine/players/mental.ts` (shared by bowlers and batters).

- **Decisions:** how well the bowler AI picks and aims balls (and how often it repeats a ball that beat the bat); for batters, shot selection and judgement of line and length.
- **Anticipation:** how much late movement a batter can still adjust to; a small part of judging whether a run is on; spinners' variations are misread less often. Ready for fielding reflexes.
- **Composure:** how much a bowler is rattled after being hit (rattled raises their error and pushes them off plan); batters under dot-ball pressure play fewer rash shots and are less affected by intimidation.
- **Teamwork and Leadership:** how often a bowler sticks to the plan (`offPlanChance`). How good an off-plan ball is depends on Decisions and Tactical awareness (below). A captain's Leadership lifts the team's mental attributes and damps being rattled.
- **Aggression:** quicks bowl up to about 2.5 km/h faster, bang it in short more often, tire faster, are less accurate if Control is low, and intimidate batters with short balls.
- **Determination:** lifts morale and gives a small boost in a losing position (`MentalContext.situation`, -1 to 1; not yet driven by a real match state).

**Bowler types (`style`):** fast, fast-medium, medium, off spin (finger spin, so left-arm orthodox is off spin bowled left-handed) and leg spin (wrist spin), each right or left arm. Spinners share Control, Pace and Bounce with the quicks, but use **Spin** (revs: turn and drift) and **Flight** (loop and airtime: slower through the air, more dip) instead of Seam. Their delivery skills are, for wrist spin, **Leg break, Wrong'un, Top spinner, Slider**, and for finger spin, **Off break, Doosra, Top spin, Arm ball** (`deliverySkill`; `PACE_ATTRS`, `WRIST_ATTRS`, `FINGER_ATTRS` list what each kind uses). Wrist spinners get more revs (`spinRevs`); finger spinners land the ball more accurately and misfire less. A variation's skill is also its disguise: how often batters misread it.

Spin plans (10): flight it and attack the stumps; outside off, turning away; into the rough; dry, flat and quick; tie up an end; bat-pad trap; the wrong'un set-up (wrist only); drift and the arm ball (finger only); negative line outside leg; buy a wicket. Each style gets its own strategies.

## Tactical awareness, umpires and DRS

**Tactical awareness** (`mental.tactical`, 1-20) is the quality of a player's own judgement when nobody has given them an order. It costs no current ability, grows with age, and saves from before it get each player's value on load (`giveTactical`). `src/engine/match/tactics.ts` holds the judgements:

- **Batters** (`batterMoments`, `readAsBatter`): rein it in shortly before a break, take on a struggling or tired bowler, and so on. `readChance` is how often a player spots the moment; a low rating misses it or picks the wrong one.
- **Bowlers** (`cleverBall`): Teamwork still sets how often they leave the plan. Awareness sets whether the ball they try is aimed at this batter's weakness.
- **Captains** (`captainSees`, `captainCalls`, `matchUp`, `planAgainst`): bowling match-ups, a plan for each batter, fields, the new ball, declarations, the follow-on and nightwatchmen. A captain who misses it falls back on the basic choice. The manager's orders always win. Leadership is morale and confidence only.

**Umpires** (`src/engine/match/umpires.ts`): `adjudicate` still gives the correct decision. An umpire rated 1, 2 or 3 then gets 15%, 9% or 3% of tight calls wrong (LBWs, thin edges, balls just past the bat): about one mistake a match. Two are drawn for each match from a domestic or a Test panel, and Test umpires are neutral.

**DRS** is for Tests only: each side has three unsuccessful reviews an innings, and umpire's call keeps the review. The batter decides when given out and the fielding captain when not (`wantsReview`): they see how the ball looked plus noise that shrinks with Tactical awareness. Expect three or four reviews a Test. Every review and mistake is kept in `MatchState.decisions` and the match report. A match without `umpires` (one in progress from an older save) is umpired perfectly.

## Field editor and captain

Fields are 11 spots (azimuth from the batter's stumps, distance) mirrored for left-handers. `FIELDS` has attacking, balanced and defensive presets for pace and spin plus each strategy's own field, and `Everyone around the bat` (four slips, gully, silly point, silly mid-off, silly mid-on and short leg, nobody saving runs) for the last session when the opposition are hanging on for the draw. That one works for pace and spin: with a spinner on, the slips and gully come up close and fan out. A `FieldChoice` is:
- `captain` (default): a captain with high Tactical awareness and Decisions (`captainNous`) sets the field built for the plan, an average one a generic field of the right mood, a weak one a loosely set balanced field.
- `preset`: a named field chosen by the manager.
- `custom`: spot by spot. In the Delivery lab, drag any fielder on the ground view (in "Watch an over" mode); the over is re-bowled with the new field and positions are renamed (`positionName`). `fieldWarnings` flags more than two fielders behind square on the leg side.

## Pitch wear

`PitchWear` (in `physics/pitch.ts`) builds up through an innings when `InningsState.wear` is set (`newWear()`):
- Every delivery adds to the follow-through rough at the end it's bowled to: right-arm over the wicket on the -y side (outside a left-hander's off stump), around the wicket on the +y side, left-arm the mirror. Quicks land much harder than spinners. Intensity is `1 - exp(-load / 220)`, deeper on a drier, older pitch.
- Balls pitched at an end scuff the surface (dustier, less even), and the pitch ages by a day every 90 overs.
- Overs alternate ends, so each end has its own wear.
- The rough grips (friction up to about 1.9x) and the ball bites in it (`roughBite`), so a spinner landing in the footmarks turns about half as much again, less predictably.

## Batter model

`MockBatter` adds **Footwork** (1-20), a **stance** preference (deep, balanced, in front of the crease; the manager can override it for everyone with `InningsState.stance`) and the mental attributes, which now include **Flair**. Skill and Power remain stand-ins for the batting technical attributes.
- **Footwork:** on lengths close to the front/back boundary, poor footwork often picks the wrong foot. Good footwork strides further to the pitch, goes deeper in the crease to spin, and against pace gets the front pad out of the line so the bat comes down past it (fewer LBWs); poor footwork plays around the pad.
- **Decisions:** scores off the bad balls (half-volleys, short and wide) and respects the good ones; poor judges chase wide good-length balls.
- **Anticipation:** picks up the flight earlier, so the batter can commit later and see more of the ball.
- **Teamwork:** how often they bat to the manager's intent rather than their own Aggression (Aggression 10 is balanced).
- **Leadership:** the batting captain lifts everyone a little and the batter at the other end a lot (`battingCaptainLeadership`, `MockBatter.captain`).
- **Aggression and Flair:** charging down the pitch to spinners (stumped if they miss with the keeper up), lofted drives, and from Flair reverse sweeps, switch hits, ramps over the keeper and slogs.
- **Determination:** digs in under dot-ball pressure (fewer rash shots, slightly sharper judgement) and lifts when wickets fall.
- **Stance:** in front of the crease gets to the pitch of the ball but gives less time; deep gives more time but less reach.

## Batting tempo, ends and the innings

- **Approach (`InningsState.tempo`):** Survive, Defensive, Natural game (each batter's Aggression sets the tempo, plus confidence against spin or pace from Footwork and Technique), Attacking, Reckless (swings at the good balls too). Or a **target run rate**: batters set a base tempo from the target and push on when behind it (more if aggressive) or ease off when ahead; good Decisions still respect the good balls. `tempoLevel` turns either into a 0-1.2 aggression level.
- **Per bowler (`tempoByBowler`):** a different approach against a named bowler: target the weak link or see off the danger man.
- **Two ends (`otherEnd`):** bowlers change ends every over, each with their own plan and energy.
- **Technique** (`MockBatter.technique`, defaults to `skill`): with Anticipation it sets execution (`handEye`: either at 20 carries a batter; both is best). Technique also makes the harder shots easier, and the more the ball moves late, the more the correction relies on Technique rather than hand-eye.
- **New ball:** taken automatically after 80 overs (`newBallAt`); ball wear runs from the age of the current ball.
- **Scorecard (`card`):** runs, balls, 4s, 6s and how out.
- **Lines:** a plan's line is where the bowler wants the ball as it reaches the batter, on the line from the hand, so plans work to left-handers too. Spinners allow for the turn they expect. Rough-targeting balls aim at the pitching point.

## Calibration

The defaults come from the project's research report, "Cricket ball physics for the match engine". The tests check these targets:

- Pace ratio off the pitch: 0.85 to 0.93
- Bounce angle ratio: 0.57 to 0.76
- Seam movement: 0.4° to 1.1° mean, and more on a green pitch
- Spin turn: 2° to 5° for a stock off-break, and more on a dusty turner
- About 10% of speed lost in the air at 150 km/h
- 0.2 to 0.5 m of new-ball swing
- Reverse swing toward the shiny side with an old ball at 140+ km/h, but conventional swing with a new ball

Conventional swing fades as the rough side scuffs (`conventionalLife` in `aero.ts`, `swingWornConventional` and `swingWornRoughness` in `params.ts`), down to a fifth of its strength by the time the ball is about 90% worn. Without it the difference between the two sides made an old ball swing more than a new one. Reverse swing isn't affected.

Humidity and cloud effects on swing are deliberately small. Wind tunnels show no measurable humidity effect, so they are tunable "game feel" terms in `params.ts`.

## Players, current ability and roles

Every player has batting (Technique, Footwork, and shot skills grouped under Front foot: defence, drive, flick, sweep, lofted drive; and Back foot: defence, drive, cut, pull and hook, glance), bowling, mental and physical attributes on 1-20. Current ability (CA, 1-200) is weighted to the position, as in Football Manager (`currentAbility`):

- **Main discipline:** a batter is weighed on batting (plus keeping, for a keeper), a bowler on bowling, and everyone on mental, physical and fielding attributes. The other discipline doesn't count, so nobody is given bowling to make up their CA. `CA_SCALE` levels batters and bowlers against each other, and above CA 130 each attribute point costs more and more, so a CA 185 batter has around three or four 20s out of 12 batting attributes, not all of them.
- **Second string:** being good at both is paid for on top (`secondStringCost`: 0.6 × (weaker discipline's skill − 4)^1.4). At CA 180 only a few all-rounders in a hundred are world class with bat and ball, spinning all-rounders more often.
- **Generated players:** a specialist's other discipline follows their level up to an ordinary professional's, then all but stops (`otherLevel`). All-rounders' rises with them; they usually lean one way, with the odd freak as good at both. Pure bowlers bat anywhere from hopeless (about 3 in 10) to able to hold a bat (about 1 in 5).
- **Growth:** `gameOf` reads what a player's game is built on (batting, bowling or both). Specialists pick up next to nothing at the other discipline unless they train for it.
- **Older saves:** every player keeps their CA and potential. `refitToPosition` brings a specialist's other discipline down and moves their main attributes to match, once on load (`season.caPosition`).

The game reads a player's role from their attributes: a batting role (e.g. Defensive-minded batsman, Accumulator, Tail-ender), a bowling role (e.g. Swing bowler, Enforcer, Flight-and-loop off spinner, or part-time when the bowling is weak) and a kind (batter, bowler, all-rounder).

`generateFiveAside(seed)` makes the test squads: five batters (openers, an anchor, stroke-makers, a hitter) and five bowlers (two or three quicks, a medium pacer, an off spinner and a leg spinner), each at a CA between 100 and 140.

Running speed sets how fast a pair runs between the wickets (the slower of the two sets the pace), so it decides how many runs come from a ball into a gap. Run-outs come later with fielder attributes.

## Fielding attributes

Every player has Catching, Throwing accuracy, Agility and Wicket-keeping (1-20), plus the mental attribute Concentration.
- `assignFielders` (match/fielding.ts) puts the best keeper behind the stumps, the other fast bowlers (`isQuick`: seam bowlers, and seam all-rounders unless the slips suit them best) in the outfield, deepest spots first and then mid-on and mid-off, the best reflex catchers (Catching, Anticipation, some Concentration and Agility) in close spots, first and second slip first, athletes (Running speed, Strength, Throwing, Catching) deep, and agile players in the ring. Spots without a squad player field as `AVERAGE_FIELDER`.
- Catching sets catch chance and how much harder diving, low, high and boundary-edge catches are. Anticipation speeds close-catcher reactions. Agility sets acceleration, reach, clean pick-ups (fumbles) and gather time. Running speed sets top speed. Strength sets throw speed; Throwing accuracy sets wayward returns and run-out throws.
- **Fielding traits** (`kind: 'field'`; from the attributes, two at most, older saves roll them once on load; all but Bullet Arm can be taught): Velcro Hands (diving, low, high and reflex catches cost 45% less of the usual penalty), Acrobat (dives further, 0.8 m more on the ground; 60% fewer fumbles), Bullet Arm (throws at the Strength 20 speed), Deadeye (+25 points on run-out throws, wins closer calls with a direct hit, fewer wayward returns). They also steer who fields where.
- Clicking a fielder on the ground view (match centre) shows who it is, the position and any fielding traits for three seconds.
- Run outs: poor running judges (batters' Decisions, plus a quarter weight of Anticipation) occasionally try a run that isn't there; an accurate throw beats them. About 4-5% of dismissals.
- Concentration: fielders get worse as the day goes on, bowlers' tiredness errors grow less, and batters lapse less after long innings.
- The `keeper` batter archetype generates wicket-keeper-batsmen; everyone else has a low keeping rating. Fielding roles (`Wicket-keeper`, `Slip cordon`, `Infielder`, `Outfielder`, `Fielder`) are read from the attribute shape.

## Sheffield Shield season

- Six states with fictional 21-man squads (`tournament/squads.ts`): 7 batters (always two keepers: a first choice with Wicket-keeping 15 or more and CA 100 or more, and a backup who can be any standard), 7 bowlers, 7 all-rounders; CA mostly 80-140 (median about 115), stars and raw youngsters from 60 to 180; ages mostly 21-30. Names (`names.ts`) are about three quarters Anglo-Celtic, with subcontinental, Muslim and the odd Mediterranean name.
- Grounds (`grounds.ts`): SCG, Junction Oval, the Gabba, Adelaide Oval, the WACA and Bellerive, each with its usual pitch and a monthly climate (average max temperature and 3 pm humidity, cloud, wind; Perth's afternoon sea breeze). Each match gets its own prepared pitch (greener early in the season) and weather for every session.
- Two lengths (`Season.mode`), saved apart: the short season below, and the full-length one (see Full-length season).
- Short season (`shield.ts`): single round robin over four days, then a five-day final at the top side's ground (a draw goes to them). Points: 6 win, 1 draw, 3 tie, plus first-innings bonus points over the first 100 overs (0.01 a run past 200, 0.1 a wicket). Quotient breaks ties.
- Four-day matches (`match/match.ts`, `FOUR_DAY`): two innings each, the follow-on at 150 (the manager decides; AI captains enforce unless their quicks are spent with lots of time left), declarations (the manager's button; AI captains declare when far enough ahead for the time left), draws when time runs out, and AI batting tempo by match situation.
- The manager's match is played in the match centre; the other matches of the round run in background workers.
- Saves go to the browser's local storage, and can be downloaded and loaded as a file.

## Match centre

`playNextOver(state, orders)` bowls one over of a match and returns the new state. The captain chooses bowlers (pace with the new ball, spin as it softens, tired bowlers rested) unless the manager names one. The manager's batting orders (approach, target run rate, per-bowler tempo, stance) and bowling orders (next bowler, plan per bowler, field) are optional. Lunch, tea and stumps come every 30 overs and rest everyone.

Shot skills (`src/engine/batting/skills.ts`) work like the bowlers' delivery skills: each one makes that shot cleaner to execute, and a batter weak at a shot often swaps it for a safer one (more so with good Decisions).

## Calibration

`npm run calibrate` plays 48 thirty-over sessions of generated specialist batters (CA 100-140) against a generated attack of three quicks and two spinners, and prints the numbers against real Test targets: run rate, dot balls, singles, boundaries, balls per wicket (pace and spin), leaves, plays and misses, edges, loose balls and how they're punished, and the spread of session totals. `tools/calibrate.ts` does the simulating; `tools/calibrate-report.ts` sums and prints.

Batter confidence (0-1) starts from Form (1-20) and grows with balls faced (`confidenceFor`). A new batter's timing and contact errors are about 40% larger than a set batter's, and they play more watchfully.

`npm run calibrate:fc` plays whole four-day Shield matches between generated state XIs and prints completed-innings totals (spread and median), first-innings median, run rate, draws, edges and plays-and-misses per ball, dismissal modes and batting averages by position. Targets: totals roughly 80-500 with a median near 300, top-six averages in the 40s. `tools/calibrate-fc.ts <seed> <matches>` simulates; `tools/calibrate-fc-report.ts` sums. Run several in parallel for a bigger sample.

## Match screen layout

- **Play bar** (`#playbar`): score, this over's dots and the Next ball, Watch over and Next over buttons. It sticks to the top while scrolling. Watch over (`watchOver`) plays the over in the 3D window ball by ball, and the scoreboard gets each ball once it has been seen. It stops at a wicket, and Finish the over plays the rest unseen.
- **Plan tile** (`renderPreview`): the bowler in a strip, then three steps: 1 whole team, 2 this bowler, 3 each batter. The more detailed step wins, as in `tempoFor` and `planOf` in `match/over.ts`. The line under each batter says what will apply and which step it comes from (batting roles, pre-match plans and the captain's choice included). The lock between step 3's two Field boxes (`sharedFields`) gives both batters one field against this bowler, including whoever comes in next. It beats a batter's "Every bowler" field while that bowler is on.
- **Orders tiles** (`renderOrders`): orders that no step overrides, plus dropdown lists. The side in action comes first and the other folds away, with its step 1 inside.

## First XI planner

Squad tab, **First XI planner** (`visualiser/planner.ts`; the logic is `src/engine/tournament/lineups.ts`, kept in `Season.lineups`).
- Eleven places in batting order. Every card shows age, batting, bowling and CA. Drag from the squad list into a place, drop one player on another to swap, or drop on the squad list to leave out. Pick, the arrows and the cross do the same without dragging. Undo steps back through changes.
- Several line-ups can be kept (copy, blank, rename, delete). Match day starts from the side in the manager's last match (`Season.lastXI`, kept by `keepSide` when the match starts): same eleven, batting order, captain, keeper, roles and reserves. The starred line-up (`lineups.first`) plays instead if it was chosen or edited since that match (`lineups.changed`, see `matchDayLineup`), and in the first match. `fillLineup` replaces anyone away like for like and fills open places. The selectors only pick when there is neither. Nothing is saved until the manager changes something. Match day can also load any saved line-up, and **Clear XI** there empties the side for that match only.
- Roles (`src/engine/players/roles.ts`) travel on `Team.batRoles` / `Team.bowlRoles`. Batting roles set a batter's approach while the team approach is Natural game; any other order wins. Bowling roles adjust the captain's choice of bowler (`roleScore`, used by `captainsBowler`). They are a starting point: the match plan cards in the match centre have a select per player, changing that match's copy from the next over. A side without roles, such as every AI side, plays exactly as before.
- Checks (`lineupChecks`): eleven picked, a specialist keeper (13+), openers, bowling options, a new-ball pair, spinners for the next pitch, the tail, anyone away. Balance (`lineupBalance`) is on the 1-20 scale, marked against the average of the other states' best sides, with arrows against the starred line-up.
- Compare: any two players side by side; `similarPlayers` suggests who does the same job (`playerDistance`).

## Full-length season and calendar

`newSeason(seed, managed, { mode: 'full' })` plays the real Shield's shape (`tournament/calendar.ts`): ten rounds, everyone home and away, then the five-day final. The dates follow the real 2026-27 fixture list, shifted each year to keep the same weekdays: six rounds from the Thursday nearest 8 October to early December, a break for the Big Bash and the home Tests, four rounds from February to mid-March, and the final in late March. Rounds 1, 3 and 5 are staggered by a day either way. Nobody plays more than three in a row at home or away.

- Each fixture has `start` and `end` (ISO dates). `seasonDate(season)` is today in the game: the day after the last match finished.
- The Fixtures page can list all matches, only the Shield (Domestic) or only Tests (International): `fixtureFilter` in `visualiser/app.ts`. The calendar strip above it always shows both.
- A year's development is the same as in the short season: the same six in-season blocks are spread over 11 rounds (`BlockContext.weight`).
- A bowler's tiredness from the last match fades with the days off, and is gone after a fortnight.
- **Call-ups:** a player picked for Australia is absent for the dates of the series (`addAbsences`), and any overlap with a Shield match rules them out of it (`unavailableFor`, `absenceFor`). AI selectors, "Pick for me" and the match day screen leave them out. `fixturesDuring(season, dates)` lists the Shield matches a tour clashes with. See International cricket.

## International cricket (`src/engine/tournament/international.ts`, `nations.ts`)

Part of the full-length season (`Season.intl`). The short season has none.

- **Teams:** the eight nations are numbered after the states (Australia is `AUS_TEAM`, 6), and a Test is an ordinary `Fixture` with `test` set. `squadOf(season, team)` and `sideOf(team)` work for any team. Australia's squad is a list of Shield players (`callUps`); the others keep a squad of sixteen. No other country's domestic cricket is simulated.
- **Reputation:** 0-1,000 per nation. The starting values come from Cricsheet's record of real Tests from December 2016 to December 2026 (398 matches): half opposition-adjusted results, half Tests won, then fitted to the tiers asked for. Australia 960, India 950, England 930, South Africa 870, New Zealand 800, Pakistan 690, Sri Lanka 680, West Indies 560.
- **Changes (`reputationChange`):** Elo with a home edge of 40 and K = 20, multiplied by 1 + gap/200 when the lower side wins. Between equals a win is worth about 10; West Indies beating Australia is worth about 50.
- **Players (`classLevel`):** reputation sets the usual CA of a new international, with a steeper rise and more stars from 850 (`ELITE_REPUTATION`). Other nations' squads play, age, retire and drop players each off-season, and newcomers arrive at the standard the reputation gives, so a change in reputation shows over several years. Australia's reputation sets the potential of the best youngsters in the Shield's yearly intake (`prospect`).
- **Styles (`NATIONS`):** each nation's favoured specialists are a few CA better (`strong`), and its players' attributes are tilted before scaling to their CA (`bat`, `bowl`), so the tilt is colour rather than extra quality.
- **Australia's players:** a new full season puts 18 players of international class into the state squads, three each (`seedNationalPlayers`). The squad comes out mostly 140-180, the odd one above, usually one youngster below.
- **Last season in the player pool:** the off-season throws the scorecards away, so `endSeason` leaves each player their Shield figures (`dev.last`, from `seasonLine`), which follow them to a new state. The pool shows them beside this season's from the second season. A second-season save from before this gets them worked out on load (`backfillLast`). Form carries over too, and the pool shows bowlers their bowling form. The selectors go by the same figure (`roleForm`): bowling form for bowlers, the average of both for all-rounders.
- **Tours (`tours.ts`, `ausTests`):** the real list up to 2030-31. 2026-27 and the 2027 Ashes have their published dates and grounds (the 150th Anniversary Test included, day-night as in real life); the series Cricket Australia announced in December 2026 for 2027-31 have dates of our own until theirs are out. Bangladesh aren't in the game, so Sri Lanka take their place in 2028-29 and in the undecided slot in 2030-31.
- **Tours from 2031-32** are worked out by turns, the same in every game. The Ashes are fixed, home and away in turn every two years (`ashesIn`). Otherwise whoever has waited longest is next (`takeTurns`): five Tests for India, four for the rest, or two countries sharing, two Tests and then three. Home summers fit in the Big Bash break, tours are in February and March and clash with Shield rounds 7-10, and England and the West Indies are toured from June. The Fixtures tab lists the next five seasons.
- **Older saves** move to these tours on load (`updateTours`): a series under way stays as it was, the rest of the season is replaced. Raise `TOURS` when the list changes.
- **Other nations (`worldTests`)** play one home and one away series each, around Australia's dates.
- **Results:** Australia's Tests are played by the match engine. The rest are settled by `testOdds`, from the difference in average CA. It was set by eye against 48 simulated Tests: the better side won 28 of the 29 with a gap above 10, and drew the other.
- **Managing Australia:** choose it when starting a full season, or win the Shield with a state and take the job from the overview at any time after (`takeAustraliaJob`; there is no way back). The hub steps through the calendar (`nextStep`): Shield rounds are played in the background, Tests are the manager's. Training stays with the states. For a state's manager, selectors pick Australia and the Tests are played in the background (`testsDue`).
- **Older full-season saves** get all this on load, starting with the next series that hasn't begun. Their players are left as they are, so Australia may start weaker than in a new game.

## Day-night Tests

A fixture with `dayNight` is played into the night with a pink ball. `MatchState.dayNight` holds the start of play and sunset, and everything else follows from it.

- **Which Tests (`dayNightTest` in `tours.ts`):** the 150th Anniversary Test in March 2027 (real), then one a home summer at Adelaide or the Gabba in turn. Cricket Australia has promised one a summer to 2031 but hasn't said where. No other country has any planned.
- **The Shield (`ensurePinkRound` in `shield.ts`):** round seven of a full season, the first after the Big Bash break, is day-night, as the real one is in February 2027. All three matches are, on whichever grounds the draw gives; Victoria play theirs at the MCG. The short season has none. Older saves get it unless the round has started. Shield batters are weaker, so at the Test settings they made too few runs: Shield pitches get no extra grass and the light troubles batters less (`SHIELD_GLARE`, fitted). 24 simulated matches gave 25.7 runs per wicket, against 29.2 for the same fixtures by day; the three real ones of 2024-25 gave 32.4, and all Shield matches since 2022-23 about 29.
- **The day (`clockAt`, `lightAt`):** 2 pm start (2.30 in Adelaide, 1.30 in Perth), tea after session one, dinner after session two. Twilight is 35 minutes before sunset to 30 after, from each ground's `lights` table, so it comes before dinner in Brisbane and well after it in Adelaide.
- **The ball (`PINK_BALL` in `ball.ts`):** shines and swings longer, seams more, scuffs slowly (hardly any reverse), softens sooner, grips less. Test pitches keep more grass on (`PINK_TEST_GRASS`).
- **The light:** more swing under lights (`swingLightsGain`), dew takes grip (`DEW_GRIP`), and the ball is harder to see, most of all at twilight (`DIM` in `over.ts`, `DIM_LIGHT` in `shots.ts`). The swing gain is game feel: wind tunnels find no effect from humidity.
- **Captains:** bat first more often, lean on their quicks after dusk, take the new ball under lights, and may declare for an hour or more at the opposition tonight (`aiShouldDeclare`), if their Tactical awareness sees it.
- **Calibration:** 16 simulated Tests (Adelaide, Gabba, MCG) against real ones:

| Runs per wicket | Session 1 | Session 2 | Session 3 | All |
|---|---|---|---|---|
| Real (Adelaide day-nighters to 2020, ESPNcricinfo; all from CricViz, 2020) | 28.7 | 33.4 | 29.4 | 28.0 |
| Game | 29.3 | 35.2 | 25.9 | 29.9 |

The same grounds by day averaged 36.0 in the game (12 Tests), measured before current ability was weighted by position, which lowered scoring. With this few matches each figure can be out by two or three runs.

- **On screen:** a Day-night tag on fixtures, times and night forecast on match day, a Light tile in the match centre, and dusk, floodlights and a pink ball in replays (`BallRecord.light`).

## Injuries (`src/engine/match/injury.ts`, `src/engine/tournament/injuries.ts`)

- **When:** in Shield matches and Tests, not quick matches. Each over can injure the bowler, a batter who is hit or running, or a fielder (`injuryInOver`), and a quick can finish a match with an overuse injury (`injuryAfterMatch`). At most two a side are hurt during a match.
- **Risk (`riskFor`):** recent overs (halving every fortnight), overs this match, energy, age, Stamina, injury proneness, and the five weeks after a return. `riskReport` gives the Low to Very high label on the squad and match day pages.
- **Reserves:** a line-up names a 12th man and a second reserve (`Lineup.reserves`, `pickReserves`).
- **Substitutes (`SubstituteRule`):** in the Shield, one injured player a side can be replaced by a like-for-like reserve until stumps on day two (day three of the final), as in Cricket Australia's trial. After that a reserve only fields, so the side is a bowler or batter short. Tests allow a full replacement for concussion only. Concussion replacements don't use up the injury one. The trial also lets the opposition make a tactical swap in reply; that isn't modelled.
- **Time out:** an injury is an `Absence` with reason `injury`, by date in the full season and by round (`rounds`) in the short one. Long injuries carry over into the next full season. A squad always keeps twelve fit, so an injury that would break that is shortened, or skipped in the short season.
- **Rates (`RATE`):** set in synthetic seasons. First-choice quicks are out about 10% of the time, spinners and batters about 2%, keepers about 4%, roughly half real life or less.
- **Older saves** pick injuries up from their next match. A match already in progress finishes without them.

## Season stats and scouting

`src/engine/tournament/stats.ts` rebuilds every player's season from the stored scorecards (`seasonStats(season)`), so stats never drift from results. Each batting card now records how the batter got out (`dismissal`: kind, bowler, pace or spin, line and length, shot, balls faced), balls faced by line and length (`zones`, key `pace|spin:length:line` -> balls, runs, outs) and against pace and spin (`vs`: balls, runs, outs, beaten). Weaknesses are never listed anywhere: see "Batting files and staff opinions" below.

In the game: the hub's **Stats** tab, filtered by state, has three pages. **Overview** has season totals, a pie of dismissals, pace against spin, runs per wicket by side, where the runs came from, averages by batting position and by innings of the match, and a map of the wicket balls; for one side it adds how its bowlers took wickets and every innings total. **Batting** and **Bowling** have leaderboards, pies, spreads of scores and hauls, average against strike rate, economy against strike rate, and the full tables. A player analysis page has the rest (innings chart with their average, their dismissals over the years, what the staff think, where their runs came from, wickets by innings, pace against spin, pitch maps of where they score, bowling figures, scouting notes). Match day has two tabs. **Selection** has the conditions, the toss, a form guide on the opposition (last five results, top three run scorers and wicket takers) and your XI. **Opposition and plans** has a scout's opinion on each of their batters (keepers and all-rounders included), the scouting team's bowling plan if there is one, and a report on their two key bowlers (`scoutBowler`), with a pre-match plan under each batter and one for the tail. The pages, bar charts and tooltips are in `visualiser/stats.ts`; the pies, columns, scatters and the sums behind them are in `visualiser/charts.ts`. Each kind of dismissal keeps its own colour everywhere (`--c1` to `--c7` in `app.html`, checked for colour blindness in both themes).

## Batting files and staff opinions (`batlog.ts` and `insights.ts` in `src/engine/tournament/`, `visualiser/insightsui.ts`)

No batter has a labelled weakness. Weaknesses come out of attributes and traits in the match engine, and finding them is part of the game.

- **Soft spots (`softSpot` in `batting/skills.ts`):** a shot well below the batter's own standard goes wrong more often than its rating alone says, so bowling to it takes wickets as well as saving runs. An evenly skilled batter has none. Against quick short bowling a poor pull shows whatever shot they pick.
- **The batting file (`batRecord`):** every dismissal with the bowler's type and arm, the length, line and movement of the ball, the shot, where it was caught and the balls faced. This season's is read from the scorecards. When a season ends it is packed into `season.batLog` (ten characters a dismissal, up to 12 seasons, only for players still in the game). Player pages show this season, the last three or all of them, with the league's usual figures to compare. Scorecards from before this was added have less detail.
- **The batting coach (`coachViews`)** looks at the last 30 dismissals over three seasons for something that happens more than usual, and suggests an attribute to train, with a button to make it the player's focus. A better coach notices sooner, is fooled less by a bad run, and names the right attribute more often.
- **Scouts (`scoutViews`)** say how they'd bowl to an opponent, as a hunch or with confidence. Their reading is the truth (`openings`, measured from trials of the engine) blurred by their judgement and how well the player is known. It holds for a season, and poor scouts are wrong more often than right.
- **The bowling plan (`scoutingPlan`):** with two scouts or more, their readings are averaged into a plan for the side you've picked and the pitch, shown in Opposition and plans. Take it whole, batter by batter, or not at all. Australia's manager has the team's analysts instead.

## All-time records (`src/engine/tournament/records.ts`, `visualiser/recordsui.ts`)

The hub's **Records** tab has every record since the game began: for the manager's side, the whole Shield, any state, or Australia's Tests. Its pages are Headlines (with the roll of honour), Batting, Bowling and fielding, Partnerships (one for each wicket), Teams (most Shields, an all-time table) and Oddities (bunnies, ducks, slowest innings, collapses, umpiring howlers).

A season's scorecards go when the next one starts, so `closeBook(season)` folds them into `season.book` in `startOffSeason`, packed into rows to keep saves small. `recordBook(season)` reads that and adds this season's matches so far each time, so nothing has to be updated after a match. Lists keep the ten best in each competition and the five best for each side. Partnerships are worked out from the batting order and the fall of wickets (`standsOf`); one that somebody retired hurt from is left out. A save from before there was a book starts from its players' careers and past champions (`earlierBook`), so records that need a scorecard begin with the season it was in then. To add a record, add its id to `ListId`, an `add(...)` in `foldMatch` or `fold`, and a board in `recordsui.ts`.

### Pre-match plans

`src/engine/match/prematch.ts`. For each opposition batter (and one plan for the tail, everyone in their side who is mainly a bowler) the manager can set the type of bowling to target them with (pace, swing, off spin, leg spin), a bowling plan from the strategies for that type, and a preset field. The plans are stored on the match (`MatchState.prePlans`) when it starts. Whenever the managed side bowls, `playNextOver` runs the orders through `withPrePlans`: with no bowler ordered, `plannedBowler` brings on the best fresh bowler of the planned type for the batter on strike (or the other batter), keeping the captain's choice if it already fits, and skipping anyone tired or at the end of a spell; each planned batter gets the plan and field against every bowler of that type (the field against every bowler when no type is set). Anything ordered in the match centre wins over the plan, and the bowling card there has a switch to stop following them.

## New ball, openers, sixes and workload

- **New ball:** `newBallDifficulty` (batting params) adds execution error against a fresh ball, fading over 20 overs and biting harder before a batter's eye is in.
- **Openers:** `defaultOrder` picks openers for Technique, Concentration, defence and patience, not simply the best batters, who usually bat 3 and 4.
- **Sixes:** batters choose to go big over the top (`bigHit`) when it's inviting (`loftInvite` in `match/over.ts`: soft ball, tired or weaker bowler, spin), weighted by their Aggression, Power (Strength) and how set they are. About 1.5 a match.
- **Bowling workload:** AI captains bowl spells (quicks about 5-8 overs by Stamina, spinners longer), rest bowlers between spells and keep anyone from bowling much more than a third of an innings. A bowler who bowled more than 35 overs in the previous match starts the next a little tired. Current ability above 160 is squashed, so a 170+ player is very rare.

## New ball, strike bowlers and fielding fatigue

- The new ball is due after 80 overs and the commentary announces it when it's taken. When you're bowling, the next-over card lets you take it or hold off, and simulations pause when it first becomes available.
- AI captains bring their strike quicks straight back for the new ball, unless they're tired (under 60% energy) or it's day 3+ on a dusty pitch.
- Fielders lose 1-2% energy an hour (less with high Stamina), partly recovered at lunch and tea and fully overnight, so a side that fielded all day bats a little tired.
- Drives are aimed down the ground: batters only steer them a little towards gaps, and better players pierce the field more often.
- Wicket replays show the bat swing, and the catching fielder runs to the ball and reaches or dives for it.
- Batters tire from time at the crease and every run run (both batters), and everyone gets energy back at lunch, tea and overnight.
- Bowler confidence (0-100%, 50 neutral): built by dot-ball streaks, maidens, wickets, edges, beating the bat and LBW shouts; drained by boundaries, easy runs and extras. It shows on the next-over card and in the squad lists.
- Dot-ball pressure is felt at both ends: a batter's own run of dots counts most, balls since the side last scored (at either end) add half as much, and each maiden in a row after the first adds a little more. Pressure brings rash shots from batters short of Composure (`dotPressure`).
- Set-ups (away, away... then the inswinger) are bowled at one batter. A single in the middle of one pauses it: the new batter starts their own set-up from ball one, and the first batter's picks up where it left off if they're back on strike within a few balls (more reliably with good Decisions), otherwise it starts again. Each broken set-up knocks the bowler's confidence, more as they pile up in a spell (Composure softens it), and a frustrated bowler with poor Decisions may skip the build-up and go straight for the trap ball.
- The wagon wheel shows every shot from its batter's point of view, so off-side shots sit on the off side for left- and right-handers alike.

## Player development (`src/engine/players/development.ts`, `src/engine/tournament/growth.ts`)

- **Potential ability (PA)**: hidden cap on CA, shown as a range that narrows each season a player is at the club. Plenty of headroom for teenagers, little at the peak.
- **Age curve**: technical growth fastest to 22, slowing 23-25, mostly done by 28 (shifted per player by a hidden peak age: bowlers 25-28, batters 26-30, all-rounders between); mentals keep growing slowly to about 32; physicals fade from 31 (pace first, technique from 34). Retirement possible from 33 (median about 36), certain at 40.
- **Growth towards potential** (`potentialPace`): the bigger the gap to PA and the fewer years to their peak age, the faster a player grows (up to 5x); a small gap on a youngster slows them (down to 0.25x), so most players reach PA in their peak window rather than at 20. A CA 117 teenager with PA 170 gets there around 25-28. PA is no longer cut to CA at each season roll-over (only age decline lowers it).
- **Training**: a discipline per player (General picks one for their role) decides which attributes grow; one individual focus attribute grows about twice as fast.
- **Match experience**: a block of development after every round (the final too) and four in the off-season. Playing in the XI speeds growth (about 2x over training alone), good performances a little more.
- **Skills used in matches** (`matchSkills` in `match/match.ts`, `performance` in `tournament/growth.ts`, `BlockContext.used`): each match keeps every player's most-used shots and deliveries (more for runs and wickets), plus Technique and Footwork for time at the crease, Control, Stamina and Seam or Spin for long spells, and Catching, Keeping or Throwing for dismissals in the field. A skill used to the full grows a bit over twice as fast in that block. The extra comes out of the player's other attributes, so a season's total growth is unchanged.
- **Uneven growth** (`growthLuck`, `stagger`): each attribute has easier and harder seasons (0.5x to 1.5x, the individual focus 0.8x to 1.2x) and good and bad blocks (0.4x to 1.6x), averaging 1. Progress toward the next point is spread out once per player, so attributes trained together no longer tick over together. In a simulated season players used to gain five or more points at once in most rounds they improved in; now it is mostly one or two. Average CA growth over five years is within about 0.7 of what it was at every age.
- **Hidden personality**: Professionalism (growth speed, slower decline), Pressure (with Composure), Consistency (day-to-day form swing), Big moments (the nineties, finals), Versatility (trained attributes below 10 catch up faster). Ambition, Loyalty and Injury proneness are stored for later. Temperament is folded into Pressure.
- **Traits**: Sweeps spinners, Leaves well outside off, Attacks the short ball, Uses feet to spinners, Bowls a heavy ball, Attacks the stumps. One taught per season; takes 4 blocks and can fail.
- **Form**: from the last five matches against what the player should score; bowling form sets a bowler's starting confidence.
- **Nicknames** (`src/engine/players/nicknames.ts`): flavour earned by feats. Once a player has been at the club more than a season (`dev.seasons >= 1`), each qualifying feat is a 1% chance (`NICKNAME_CHANCE`) of a nickname, shown between first and last name (Jack “The Enforcer” Doyle) and kept for good. The Finisher: not out at the end of a won chase that once needed 20+ runs per wicket left (at least 40 needed), with 30 or more (or a third of what was needed) made after that low point. The Maverick: a wicket with a ball bowled off the plan. The Enforcer: each bouncer wicket from the tenth in their career. The Magician: each wicket with the one that spins the other way (googly or doosra) from the tenth. The Little Master: over 5,000 career runs and under 175 cm; each match they bat in is a chance. Hot Hands: each catch from the 20th. Deadeye: each run-out from the 10th (the fielder who got to the ball). The Miser: 30+ matches, 100+ overs and a career economy under 3; each match they bowl in is a chance. Nugget: no reason at all, 0.2% each match played (`NUGGET_CHANCE`). The match records feats per player (`MatchState.feats`, `chaseLow`; `FixtureResult.feats`) and `afterResult` adds them to `dev.feats`. To add a nickname, add an entry to `NICKNAMES`: a feat counter and threshold, or an `eligible` test rolled each match they bat, bowl or play in (`on`), with an optional `chance`. The squad, selection and scouting lists, the player card and the post-match alert show it.
- **Season rollover** (`startOffSeason`, then `closeWindow`; `nextSeason` does both): contracts are settled, then off-season development, ageing and retirements. The four-week window follows, and when it shuts AI clubs promote from their second XIs (the manager's squad is left as it is) and the new fixture list and season review are ready.
- **Post-match development alert** (`visualiser/devnews.ts`): once the round's development block has run after the manager's match, the overview shows a card listing every attribute that went up in their squad (new value and gain, one row per player, sorted into batting, bowling, fielding, mental and physical; hover for the old value) and any trait lesson that finished, learned or not. Names link to the player in the squad tab; Done clears it. It is kept in the save until dismissed.

## Toss, heat, captaincy and batting variety

- **The toss** (`callToss`, `tossCoin`, `aiTossCall` in `tournament/shield.ts`): after naming the XI, the manager goes out for the toss. The home captain tosses and the away captain calls heads or tails; the winner bats or bowls. Once the coin is down the result is saved, so it can't be called again.
- **Heat** (`heatDrainFactor` in `bowling/stamina.ts`): bowlers' energy drains faster on hot, humid days, from Steadman's apparent temperature: nothing below about 24 °C "feels like", about 25% faster at 30 °C and 60% humidity, up to 60% faster. Short rests on the field recover a little slower too. The forecast says when bowlers will tire faster.
- **Captaincy** (`pitchRead`, `captainsBowler` in `match/match.ts`): AI captains read the pitch for pace (hardness, grass, moisture) and turn (dust, cracks, wear). On a quick, bouncy pitch they lean on the quicks and use spin for a holding spell; bowlers are kept on through their spell instead of being rotated every couple of overs, and a quick starting a new spell needs his legs back first.
- **Batting archetypes**: Opener, Top order, Middle order and Lower order (plus Anchor, Strokemaker, Hitter and Keeper), with matching training presets (Opening, Top-order, Middle-order and Lower-order batsman).
- **Traits**: Accumulator (works the ball into gaps, runs hard, rarely goes aerial), Counter puncher (comes in after a wicket and attacks, more so with the side in trouble), and Maverick (born with it, can't be taught: a batter goes over the top even with a fielder out, especially against spin; a spinner tries to rip it out of the rough at the cost of loose balls).
- **Tactician** (born, can't be taught; likelier with high Tactical awareness and some Flair; older saves roll it once on load): does nothing unless the player is captaining. `src/engine/match/gambits.ts` holds six unorthodox fields with balls to match (Catchers in front, Umbrella field, Leg-side ambush, Open midwicket, Drivers' catchers, Around the legs). Against a set top-order batter (45 balls, or 30 runs off 25) the captain tries one in about 40% of five-over stretches; Tactical awareness decides how well the choice suits the batter. The batter loses a little confidence working it out, less with Composure and awareness of their own. Only when the manager has left that bowler's plan and field to the captain. In trials a set batter averaged about 30 against a Tactician (Tactical awareness 16) and 45 to 50 against anyone else, and total scores fell a little.
- **Moving the feet** (`batting/footwork.ts`, `ShotResult.feet`): each batter has a **trigger movement** as the bowler lets go (back and across, a press on to the front leg, or none), a fixed habit that follows Footwork and their crease and foot traits; to spin it is only ever a small press. The feet can then get **stuck** (a half stride, or caught on the crease): likelier with poor Footwork, early in an innings, against pace, on an in-between length and after short balls. A stuck batter meets the ball further from where it pitched, with larger errors and less power. Coming down the pitch to spin, good movers leave late and can stop if it is dropped short; poor ones often go early and are committed. Commentary mentions the feet only when they mattered. Sources: Canberra's review of batting biomechanics (trigger movements in 70% of skilled and 20% of less skilled batters; stride starting about 0.38 s and landing about 0.13 s before contact), CricViz on playing spin.
- **Bowling actions in the 3D replay** (`visualiser/bowlaction.ts`, `BowlAction`): worked backwards from the release, so the ball leaves the hand exactly where the engine has it. Alternating footfalls, planted or swinging: the run-up (curving past the umpire), the gather off the front foot, the bound, back foot at the crease, a braced front foot part-behind the line (over it on a front-foot no ball), then the back leg coming through and a jog to the fielding spot. `styleOf` gives fast, fast-medium, medium, finger and wrist spin (`BallRecord.bowlerStyle`) their own speed, stride and bound, and each bowler, from their name, their own side-on or front-on shoulders, lean, front leg and front arm. Quicks run in at about 4.5 to 6.4 m/s (studies of fast bowlers: 4.8 to 6.8). It changes only the picture, not results. The Bowler's action camera follows it side-on.
- **Feet in the 3D replay** (`visualiser/footsteps.ts`): feet are planted or stepping, never sliding. Trigger, stride with a heel-first landing before contact, back heel lifting as the weight goes forward, back foot coming through after a full drive; back-foot shots step back and draw the front foot in; charging takes a step, a close and a stride.
- **Foot traits**: Prefers front foot and Prefers back foot are natural styles (born, can't be taught, never both): the batter's front/back boundary moves about 0.8 m (pace terms) toward their preferred foot, strongest around a good length, so they drive or punch more good-length balls and can be caught on the wrong foot. Plays spin off the back foot (teachable) moves it about 1.1 m back against spin only, goes 15 cm deeper in the crease to watch the turn, sweeps far less and comes down the pitch about a third as often. Spawn chances come from the gap between the player's front-foot and back-foot shot ratings (softened by good Footwork): about 12% of players prefer each foot and about 10% play spin off the back foot, more often if they already prefer the back foot. Saves from before these traits roll them once on load (`dev.footRolled`).
- **Slogger** (born, can't be taught): attacks whatever the plan (aggression level at least 0.85); blocks, pushes and most back-foot punches become a slog, lofted drive, pull or cut; reachable leaves are swung at about half the time; big-hit chance x2.5; the rare defensive shot is 40% less precise. Spawn chance comes from Strength, Aggression and lofted drive/pull over defence and Technique (about 6% of players, many of them tail-enders; never with Accumulator or Leaves well). Older saves roll it once on load (`dev.slogRolled`).
- **Good at batting with the tail** (`tailGuide`; born, can't be taught): while the player is in with a tail-ender (preferred place 8 or below), the tail-ender gets +1.5 to Technique, Footwork, every shot and the batting mentals (`guided` in `match/over.ts`). In trials a tail-ender's average went from about 6.4 to 8.5. Spawn chance follows where they bat (about 20% at Nos. 8-9, 14% at 6-7, 1-3% elsewhere), a little higher with good Teamwork, Composure and Leadership. Older saves roll it once on load (`dev.tailRolled`).

- **Batting-style traits and Metronome** (`batting/styles.ts`; rolled from attributes in `rollStyleTraits`, two at most, older saves roll them once on load, `dev.styleRolled`). Can be taught: Likes to target spin and Likes to target pace (+0.2 aggression level against that bowling, half that under orders) and Metronome. Born: Slow starter (level -0.22 fading over 60 balls, eye in at 65% of the speed, tight defence but poor attacking shots until set, fewer late lapses), Fast starter (level +0.42 fading over 40 balls; a quick start sends the captain's men back, `pushesFieldBack`), Likes to feel bat on ball (leaves about a third less) and Prefers to bat on off stump (pads on the line of the straight ball: about two to three times the LBWs, quicker scoring at the stumps for a skilled batter, a liability with poor Anticipation and Technique). Metronome for a bowler is 30% less error and about a third of the loose balls (from Control and hidden Consistency); for a batter, more nudges and quicker singles; an all-rounder gets both. Likes to keep shots along the ground (`alongGround`; can be taught, `dev.groundRolled`) turns most lofted drives, slogs and hooks into ground shots or leaves the bouncer alone, goes big about a quarter as often and rolls the wrists (3 degrees lower, 6% less power); it comes from drive over lofted drive, Technique and Concentration, and low Aggression. Prefers batting deep in crease and Prefers batting forward of crease (`deepCrease`, `forwardCrease`; can be taught, never both, `dev.creaseRolled`) decide where the player stands (`stanceOf`) and how well they play each length (`creaseError`): deep is up to 30% more precise against the short ball and up to 35% less against the full one; forward is up to 25% more precise against full and good-length balls and up to 40% less against a quick short one, with a risk of being stumped. Players already born with a deep or forward stance have the trait. The edge goes if the manager tells everyone to stand elsewhere. `clashes` lists pairs nobody has together, such as Slow and Fast starter. Over 12 whole matches the run rate was 2.95 (2.87 before) and the median completed innings 252 (230).

## Highlights

- **Highlights mode** (the switch under the Simulate buttons): Next over and every Simulate button run through the quiet balls and show each big moment in 3D, with the score before the ball and the result only once it has happened. It shows boundaries, wickets and reviews, or every run and wicket. Skip clip moves on, Simulate the rest carries on without clips, and closing the window stops play at that ball. The choice is remembered.
- **Watching back:** the session summary at lunch, tea and stumps has a button for the session's highlights, and stumps has one for the day. The Watch back row under the Simulate buttons has the session, day and match at any time.
- `visualiser/highlights.ts` decides what counts and which session a ball belongs to. A ball in full is about 100 KB, so the reel is kept in memory and not in the save: it survives leaving the match for the season screen, but not closing the game.

## TV graphics

- **Over any replay:** a wagon wheel for the batter, a pitch map for the bowler (to batters of that hand) and the innings' partnerships, in the score bar's colours. Each shows things as they stood at that ball. The three buttons under the replay put one up at any time; press it again to take it down.
- **Show automatically** (on by default, remembered) brings up the one that suits: the wagon wheel for runs, the pitch map for a wicket, or partnerships for a run-out or a broken stand of 30 or more. When an over is watched live, only boundaries, wickets and reviews get one. In highlights the clip holds a little longer so it can be read, and it never counts a ball before the clip has got to the moment.
- `src/engine/match/track.ts` keeps every ball of a watched match in about 45 bytes (roughly 100 KB for four days), so the graphics survive closing the game. A match already in progress starts counting from the next over, and the graphic says so. `visualiser/tvgraphics.ts` draws them.

## Replay figures

The players in the 3D replays (`visualiser/scene3d.ts`, `Figure`) are skinned meshes: one smooth body over a ten-bone skeleton (torso, neck, upper and lower arms and legs), plus rigid bones for the hands, feet and head. The replay's poses still drive them through the same points and two-bone IK; each bone is set from the joints it spans, and skin near a joint is shared between the two bones, so knees, elbows, hips and shoulders bend without seams.

Each player is drawn in three to five layers (cloth, skin, padded gear, helmet shell, steel), one draw call each. Kit colours are painted on the vertices, so players share materials, and players in the same kit share their shapes.

## How fielders get to the ball

`Take` in `visualiser/fieldmotion.ts` works out, once per ball, how the fielder the engine picked gets there: a run (or a shuffle for a short way) round to the ball, then a take standing, stooping, jumping or in a full-length dive. They dive when they'd otherwise have to run faster than 5.8 m/s, or for a wide one with no time to move. Close catchers may start as the ball is played. Afterwards the ball goes with the hands: in to the chest, or held up from the turf. The back and neck are always put back to their proper lengths (`solid`), so nobody stretches.

The engine settles a catch at the first point the fielder could reach at full speed. Replays don't show it there: `easiestTake` in `visualiser/replaytimeline.ts` follows the ball's flight for the easiest place to take it, so fielders wait for one that carries to them, go across for a wide one, and only come in or dive forward for one that would drop short. This changes the picture only, never who catches it or the odds. `tests/easiest-take.test.ts` checks it.

A dropped catch goes down when the ball reaches the hands; the engine's time for it includes 0.8 s to pick it up again. `tests/fieldmotion.test.ts` checks all of this.

## The look of the 3D view

There are no image or model files: everything is made in the browser when the first replay opens (well under a second on a computer).

- **Shapes** (`visualiser/procgeo.ts`): lofted, lathed and extruded, with simplex noise pushing surfaces about. The bat has a bowed face, a spine and a rounded toe; stumps and bails are turned; the ball has a raised seam. The legal and engine sizes are unchanged.
- **Textures** (`visualiser/proctex.ts`): `surface` paints a colour picture and a height picture with 2D canvas calls and works out the normal and roughness maps from the height.
- **The ground** (`visualiser/world3d.ts`): grass clumps, crowd, seats, crumbs of clay, clippings, litter, beams, lamps and trees are `InstancedMesh`es with random size and turn. The grass is one patch that follows the camera's subject and wraps round, so it covers the outfield at a fixed cost. The crowd is in 16 blocks, so only those in view are drawn. `Dirt` throws up crumbs and dust where the ball pitches, worked out from the time alone, so replays still scrub both ways.
- **Light**: `MeshStandardMaterial` or `MeshPhysicalMaterial` on everything solid, reflections from a drawn sky (with the sun or floodlights, stands and grass in it) through `PMREMGenerator`, soft shadows whose map is fitted to what the camera is looking at, and ACES tone mapping. The lights are deliberately low and the exposure 1.5, so sunlit whites stay under the bloom threshold.
- **Finishing** (`visualiser/post3d.ts`): `EffectComposer` with a render pass, `UnrealBloomPass` (threshold 0.85, strength 0.3) and an output pass. Only the floodlights, glints and (in day-night matches) the stumps' LEDs glow. `FogExp2` takes the colour of the bottom of the sky. The view redraws at its new size when the window changes, paused or not.
- **Speed**: touch devices get smaller textures, a smaller shadow map, simpler shapes and less scatter (`LITE`). On any device, if frames take too long the replay draws fewer pixels, then less grass, then no bloom (`keepUp` in `replay3d.ts`).
- `tests/visuals3d.test.ts` checks the noise, the shapes, the real sizes and the triangle budget for a player.

## Bat swings in the 3D view

`visualiser/batswing.ts` works out the striker's body and bat for every stroke. Each stroke is a few key positions (guard, backlift, downswing, ball, extension, wrap, finish) given as shoulder, hip, hand and blade angles, so the hands travel round the body in arcs.

- Pulls and hooks: the front leg clears, the hips open ahead of the shoulders, the blade comes round flat and the bat finishes over the front shoulder. Sweeps go down on the back knee. Flicks come down straight, then the wrists roll to leg. Glances are a short, soft turn of the face.
- At the ball, a small search moves the batter's feet, trunk and hands so the middle of the bat is on the ball, both hands reach the handle and the bat is clear of the body. Frames between keys are checked too, with a corrected key added where the bat would clip the batter.
- It is only for show: the engine still decides contact, and its boxes for the legs and body (LBWs) are unchanged.
- `tests/batswing.test.ts` checks the common strokes for right and left-handers.

## Sound in the 3D view

Only the 3D replays make sound (`visualiser/replaysound.ts`); the flat fallback view and the rest of the game are silent. Every sound is synthesised in the browser when first needed, so there are no audio files and the game stays one HTML file.

- `soundCues` turns a ball's timeline into cues: the pitch, the bat (middle, defensive block, thick edge or thin nick, louder with exit speed), pads and body, gloves, stumps, the fielders' appeal, and the crowd's "ooh", applause, cheer (four) and roar (wicket or six). `crowdLevel` moves the murmur underneath: a hush as the bowler arrives, a lift as the ball nears the rope or a catcher.
- Bat sounds (`willow`) are a handful of quickly damped blade modes with a crack on top, so they knock rather than ring. Their balance and decay were matched to stump-microphone sound in Sheffield Shield highlights.
- There are two crowds (`isBigCrowd`, from the match's `crowd` figure). **Internationals** have the constant hum of a full ground (`throng`: noise shaped by open mouths), with voices and massed clapping on top for cheers and roars. **Shield** matches have a soft wash of distant talk (no separate voices: with so few people they stood out as stuttering) and polite applause (`applause`: each person claps at their own steady rate) for runs, for a play and miss, and now and then as the bowler walks back. A Shield wicket is a shout from the players and a few dozen in the stand. The levels and tone were matched to broadcast highlights by measurement; no recorded audio is used.
- Cues fire as the replay's clock passes them, so they stay in step at any speed. Pausing, scrubbing and closing cut the sound; scrubbing itself is silent.
- The Sound button and volume slider sit beside Speed, and the choice is remembered (`cricket-manager.sound`).

## Batting plans and the next over's field

- **Scoring plan** (`BattingPlan` in `batting/shots.ts`, `plan` in the manager's batting orders): Attack the short ball (anything short is pulled, hooked or cut), Score through the leg side (off-side shots are swapped for flicks, whips and pulls, and wide balls left), or Score through the off side (the face opens to straighter balls). Placement shots and drives are also worked round toward the chosen side.
- **Field preview**: between overs, and before the first ball of an innings, the ground chart shows the field for the next over and who's bowling it, so the batters can plan. The over is simulated and thrown away to find it, so it matches what's then bowled.

## The dressing room (`src/engine/match/dressingroom.ts`)

- **Shouts** (the Shout button; `SHOUTS`, `sendShout`): one of seven short messages to the two batters in, working for six overs (`SHOUT_OVERS`), one at a time. `shoutChance` decides who takes it in: the manager's standing (`MatchState.respect`, from this season's results and past titles, `coachRespect`), then Teamwork; each message in the last 30 overs makes the next less likely to land. `shoutEffect` is what it does per ball, and is nothing at the wrong moment (no new ball, no part-timer). They reach the engine as `BattingOrders.shouts`, so one sent mid-over applies from the next ball.
- **Goals** (`goalOptions`, `settleStand`): put on 50, bat to the break, bat out ten overs, or reach a total by the break. Reaching it adds 0.1 to both batters' confidence and missing it takes 0.07 off, fading 12% an over (`InningsState.lift`). A total outlives a wicket; the others end with the stand.
- **Moods** (`batterMood`): one label for what matters most (hostile bowling, dot-ball pressure, plays and misses, the last 24 balls, time in) and a mindset (Positive, Balanced, Cautious) from the orders and the batter's nature. A label only describes; it changes nothing. `BallRecord.felt` lets it follow an over ball by ball.
- **Assistant coach** (`coachWatch`): while the manager's side bats, at most one note every two overs: a new angle, keeper up, short bowling, a leg-side trap, reverse swing, men round the bat, a spread field. Off switch in the batting orders.
- **Hide wagon wheel**: a button under The ground takes the run lines off so the field is easier to see. Remembered on the device.
- **Score order** (`visualiser/scores.ts`): team scores read wickets first (3/245). Settings on the main menu, or the button under the scorecard, switches to runs first (245/3), remembered on the device. The engine and saves always hold runs first, so anything on screen that shows a team score goes through `teamScore`, `teamScoreFor`, `scoresIn` or `fallText`. Bowling figures are wickets first either way.
- **Over or around the wicket** (`sideById`, `sideByPair` in the manager's bowling orders): a toggle in step 2 for the bowler and step 3 for each batter. Step 3 beats step 2, and either beats the plan, whose own side is used otherwise. Changes between balls apply from the next ball.
- **New angle** (`newAngle`): opposing captains who see it sometimes go round the wicket to a batter who has faced 36 balls.
- **Declaring** (`declareOutlook`): the pop-up shows the target, overs left, the rate they need and the overs for each wicket.
- **Session summary**: a second tab, State of the game (`stateHtml` in `matchcentre.ts`).

## Team talks (`src/engine/match/teamtalk.ts`)

- **When:** once a night at stumps (`talkDue`), from a tab in the stumps summary or the Team talk button beside Next over. It's optional. Not in the quick one-day match.
- **What:** six talks (`TALKS`). `talkEffect` weighs the day (`dayScore`, runs against wickets over the last 90 overs in the log) against the player: praise rings hollow after a bad day, the riot act works on determined players after one, and a night off settles the nervy. Respect scales it, up for kind words and down for hard ones, and the same talk two nights running is worth half.
- **Effect:** half of it is added to each bowler's confidence straight away, and half to each batter's for the next day (`talkLift`: in full until lunch, then fading to nothing by stumps). 40% of the match's total stays as morale (`talkMorale`, passed on as `FixtureResult.talked`).

## Press conferences and morale (`src/engine/tournament/media.ts`, `visualiser/pressui.ts`)

- **When:** the press want a word before and after each of the manager's matches (`pressDue`): two questions before, three after, one more for a final. It's optional. Sending the assistant, or not turning up, changes nothing. A conference is drawn once from the season's seed, saved after every answer and picked up where it left off.
- **Questions** (`preDrafts`, `postDrafts`) come from what happened: the result and its margin, a big innings or haul, a poor match, a collapse, a player left out, a youngster, an umpiring mistake, an injury, a run of results, form, contracts, the table, the pitch. What was asked lately is less likely to come up again. To add one, add a draft with a `PressTopic`, a weight and answers with different `Tone`s.
- **Answers:** each has a tone, and `reactionOf` gives what it does to a player. A public challenge or criticism depends on Determination, Ambition and Pressure; big talk on Pressure and Big moments; support on Loyalty. When a question is about one player, he feels it most. The same tone again and again is worth less each time (`STALE`).
- **Morale** (-1 to 1, the manager's squad only) moves only through answers and team talks. In `startFixture` it adds up to 2 points of form either way (`moraleForm`) and up to 0.06 to a bowler's starting confidence. A quarter of it goes after each match, and most of it over the winter. In 58 pairs of simulated matches, a whole squad at 1 rather than -1 made about two more runs a wicket, with no clear change in bowling or in matches won.
- **Standing:** answers add up to 0.15 either way to `MatchState.respect`, so they change who listens to messages from the dressing room.
- **A promise:** tipping your side to win before a match gives everyone a lift or a knock when the result comes in, and the press bring it up.
- **Media tab:** your headlines, how the squad feels, and the news.

## The news (`src/engine/tournament/news.ts`, shown in the Media tab by `pressui.ts`)

- It's there whether or not the manager talks to the press. All of it is worked out from the season as it stands: nothing is saved, and nothing in it changes the game. The seed only picks the wording and who the gossip is about.
- **Match recaps** (`matchRecaps`): a headline, a short story and the best player for every match, a round at a time, from the scorecards.
- **Transfer rumours** (`transferRumours`), each with a label. *Offer made*: a rival really has an offer in (the money stays private). *Paper talk*: a player in a final season who isn't playing, or who nobody has offered a deal. *Gossip*: made up, about a player who is under contract for longer.
- **In the news** (`newsItems`): the table and winning runs, leading run scorers and wicket-takers, Tests and Australia's squad, injuries from the latest round, a second XI youngster in form, and in the off-season who has signed where. Before round one, who is tipped to win.

## Session rust and milestones

- **Back from a break**: after lunch, tea or overnight, every batter's confidence takes a small dent (0.1) that fades over the first four overs of the session, so a few more wickets fall straight after a break.
- **Milestones** (`MatchState.milestones`, kept in the fixture result): fifties, hundreds (and every 50 after), five-wicket hauls, ten in the match and hat-tricks (three wicket-taking legal balls in a row by one bowler, across overs and innings). The match centre pops each one up as it happens, ball by ball when you're watching. At the next development block a milestone gives a little extra growth (`milestonePoints`: a fifty 0.5, a hundred 1, each further 50 0.5, five-for, ten-for and hat-trick 1 each; +10% growth a point, up to 3 points).

## Pitch report

`pitchReport(state)` (match/match.ts) says what the pitch is doing now: grass, moisture, hardness, dust and wear, cracks and uneven bounce (each now and at the start), how much it bounces, the rough at each end (outside each hand's off stump, and scuffing on a length), and a one-line read of who it helps. The match centre shows the line under the bowlers' energy; open it for the detail.

### Pitch map, mid-over orders, ball condition, all-rounder training

- **Pitch map:** the pitch report's detail draws the strip from above (`visualiser/pitchmap.ts`): rough at each end shaded by depth, the scuffed length hatched, cracks to scale. Data from `pitchReport(s).map`.
- **Changing orders mid-over:** ball by ball, the next-over card stays up and any change to plan, field or batting orders applies from the next ball. `playNextOver(s, opts, changes)` replays the over with `changes` (`{ fromBall, opts }`) switched in at that delivery; each ball has its own seed, so the balls already bowled are unchanged.
- **Ball condition:** `ballReport(s)` gives wear, hardness, a state (New, Swinging, Reversing, Soft, Old) and the swing the quicks actually got over the last five overs (logged per over in `innings.swingSeen`). "Reversing" needs a quarter of the quicks' balls reversing by 8 cm or more. When the new ball is due it advises keeping a reversing ball (or the old ball on a turning pitch) or taking the new one; AI captains follow that advice.
- **All-rounder training:** "Pace-bowling all-rounder" and "Spin-bowling all-rounder" presets train batting plus that style's bowling; "General" picks the right one for an all-rounder.

## Coaches (`src/engine/tournament/coaches.ts`)

- **Coaches tab** on the season screen, locked in the first season (it opens from season 2).
- **Candidates:** every player who retires at the end of a season, across the league (your own club's first). Each can be offered one job, in a free area; they answer at once. Acceptance averages about 70%: Loyalty helps with your own club's retirees and hurts with a rival's, and Professionalism and Ambition help either way (`acceptChance`, 30-95%). Offers lapse at the end of the next season.
- **Slots:** 3 to start (`START_COACH_SLOTS`; places 4 and 5 are bought on the Finance tab). Each coach takes one area: batting, pace bowling, spin bowling or fielding, one coach per area. Coaches can be moved to a free area or released.
- **Area boost:** every attribute in a coached area grows 15% faster with an ordinary coach (`COACH_AREA_BOOST`, for skill 12), and more or less with their skill (`coachPower`). Batting is `bat.*`, `ff.*`, `bf.*`; bowling is pace or spin by the player's style; fielding is `field.*`.
- **Specialty:** the coach's best technical attribute as a player (batting, own-style bowling and fielding; ties picked at random, seeded). Players training it, through their discipline or individual focus, grow it a further 30% (`COACH_SPECIALTY_BOOST`), whatever area the coach works in.
- Other states' coaches (staff.ts) can be hired away but do nothing for their own side: only the manager's coaches speed up growth. The boost goes into `developBlock` as `ctx.coachBoost`, in round blocks and the off-season. The player panel's Training section shows the boost a player gets.

## Contracts and the off-season window (`src/engine/tournament/contracts.ts`)

Used in the short and full-length Shield seasons. Contracts, money and scouting are added to older saves when they load (`ensureClub` in `club.ts`). Someone managing Australia doesn't see the club side; the states run themselves. All money is in thousands of dollars, and every figure is made up for the game, not taken from real contracts.

- **Salary cap:** the same for every state (`SALARY_CAP`, $3.00m). A state can add up to $150k of its own money for one season (`MAX_TOP_UP`). Players promoted from the second XI sit on rookie deals outside the cap. Squads hold at most 25 players, with no minimum.
- **Contracts** run one to three seasons. A player in the final season of a deal can get offers from any state, and decides after the final. Offers under 80% of the asking price are refused, an offer holds its money back until it is decided, and a state can have three offers out to other states' players (`MAX_PRECONTRACTS`).
- **What players weigh** (`appealOf`): money, game time, how the side is going and loyalty. A player who has been left out can go even when their state matches the offer.
- **Off-season window:** four weeks (`WINDOW_WEEKS`). Players nobody signed are free agents. They choose week by week, and their asking prices fall. Nobody fills the places left over.

## Finances (`src/engine/tournament/finances.ts`)

Everything is in thousands of dollars. Players' wages come out of the salary cap, which is separate from the club's own money.

- **In:** a yearly grant (`GRANT`), prize money by finishing place (`PRIZES`) and the gate at home matches. **Out:** coaches' and scouts' wages after the final, a capped wage top-up for next season, marketing, renovations, the home pitch, and places for more staff. The top-up limit and the small prize gap keep a rich side from running away with the league.
- `outlook` gives the season's money in and out so far and the expected balance at the end. The Finance tab opens with it. Only staff wages can overdraw the club, and an overdrawn club can't buy anything.
- `book` adds every payment to the ledger with a `kind`. `ensureFinance` brings older saves up to date and pays back what they spent on the training centre and youth academy, which are gone.

## Crowds (`src/engine/tournament/crowds.ts`)

- **`crowdFor`** gives the crowd at one of the manager's home matches: about `BASE_DAY` (900) a day, moved by interest in the side, place in the table, internationals playing (yours more than theirs), the condition of the ground, marketing, day-night matches, the final, the ticket price and a little chance. These figures are estimates made for the game, not real attendances.
- **Interest** (0-100) follows each match, home or away: the result, plus how exciting the cricket was (scoring rate, sixes, hundreds and big hauls, close finishes).
- **Ticket price** ($0-40, usually $10). `AFFLUENCE` (NSW and Victoria 3, Queensland and WA 2, SA and Tasmania 1) sets how quickly a dearer ticket empties the ground. The best price for money is about $13, $16 and $22. Cheap tickets add up to 18%.
- **A big crowd** lifts the home side: up to one point of form and a touch of confidence for the bowlers (`crowdLift`).
- **Marketing** (`CAMPAIGNS`) lasts a season, or one match for the big match push. **The ground** has a condition from 1 to 5, worth about 9% a level, that drops a level every five seasons. It can be renovated a level each season.

## Home pitch and youngsters (`src/engine/tournament/homepitch.ts`)

- Until the manager's first match of a season, the pitch editor on the Finance tab sets the soil, grass, moisture and rolling. `surfaceFrom` turns that into a surface. The local soil with its usual settings gives exactly the ground's usual pitch. It applies to the manager's matches at their own ground.
- `youthLean` gives second XI intakes a slight lean from their state's pitch: up to 4 points of ability and potential for batters, quicks or spinners, against the other states. What one kind gains the others give up. Sydney brings through the best spinners.

## Staff contracts (`src/engine/tournament/staff.ts`)

- Coaches and scouts sign for three seasons (`STAFF_YEARS`). The club's own retired players take the minimum wage. Anyone else names a figure and comes down a little with each offer, until they agree or run out of patience. Low offers use patience up faster.
- `rivalStaff` holds two coaches for each of the other states, for the manager to approach. They ask for about 25% over their worth.
- Skill grows about a third of a point a season (`seasoned`), slower for the best. In the last season of a contract they want a rise, or the market rate if that's more, and skilled staff may have another state after them. Without a new deal they leave after the season.

## Ground sizes (`src/engine/match/rope.ts`, `ROPES` in `grounds.ts`)

- Every ground has its own oval, straight and square of the wicket, from [cricketboundary.com](https://cricketboundary.com/grounds/biggest-and-smallest/) (CC BY-NC 4.0). Most were measured from satellite pictures, give or take 2 m. The P. Sara Oval has no figures and plays as a round 65 m ground.
- Fields are written for a round 65 m ground. `fitField` moves the deep fielders to suit the real one, and `unfitField` goes back for the field editor. The rope decides fours, sixes and boundary catches, and the replays and charts draw it.

## Second XI (`src/engine/tournament/second.ts`, `visualiser/secondui.ts`)

- **Who:** eleven players a state (`ensureSecond`, also for old saves). Three to five have a PA over 100 (`PROSPECTS`), a few are older club players whose PA stops at 80 (`SENIOR_CEILING`), and the rest are youngsters who won't pass 100.
- **Matches:** they play the first sides' league fixtures against the other second XIs. Scores and wickets are drawn from ratings and form, not bowled ball by ball. Figures are kept apart from first-class records.
- **Development:** a second XI match counts as 0.6 of a first-class one (`SECOND_XI_PLAYED`), so a youngster grows faster there than on the first squad's bench. Training, focus and traits can be set as for the first squad.
- **Promotion:** permanent, on a rookie deal for this season and next (ending sooner if they turn 24 first), outside the cap. The hole stays until the next intake.
- **Sending down** (`sendDown`, `bringBack`): up to five first-squad players (`MAX_SENT_DOWN`) can play for the second XI. They develop and find form there, can't play for the first XI until brought back, keep their contract, and return at the end of the season.
- **Youth contracts** end after the season in which a player is 23. They then need a professional deal, inside the cap, or they go. The manager makes offers on the Second XI and Finance pages, and can shortlist other states' second XI players in Scouting and offer when their contract ends.
- **Keeping them:** clubs fight for their own youngsters, harder the better they are (`wants` in `contracts.ts`), and the youngster would sooner stay (`HOME_PULL`). About one good youngster in five (`WAR_CHANCE`) has other states after them.
- **Off-season** (`ageSecond`, `intakeSecond`): at least three new faces (`MIN_INTAKE`), one of them with a future. Weaker players whose youth contract ends may stay on as older players.
- **Squads aren't topped up:** the manager signs or promotes, or goes short, and needs eleven available to play. AI clubs start each season with at least 19 (`promoteForSeason`) and call someone up if they drop below twelve fit players (`coverShortages`).

## Scouting (`src/engine/tournament/scouting.ts`)

- Other states' players show ranges for CA, PA and attributes. Playing against them narrows the ranges, and so does scouting.
- **Scouting tab:** search and shortlist from the first season. Scouts can be hired from season 2, from players who have retired; a scout's judgement leans on mental attributes over technical ones. Scouts work through the watch list, then a chosen state.
- **Shortlist button:** on opposition players in the match team sheets, the player pop-up and the match report.

## Sortable player lists (`visualiser/sorttable.ts`)

- **Sorting:** every player list (squad, match day, picking Australia, finance, free agents, scouting, coaches, season stats, team sheets, match report) sorts by any column. Click a heading to sort, again to reverse, and a third time to go back. A list is made sortable with `data-sorts="key"` on the table; cells sort by `data-v` if they have it, otherwise by the figure shown (a range by its middle). Ties keep the list's own order and blanks go last. The choice lasts until the page is reloaded.
- **Position** (`positionOf` in `player.ts`): BAT, WK, PCE, OS or LS. Every seamer, medium pacers included, is PCE. Finger spinners of either arm are OS and wrist spinners LS. All-rounders go by the stronger of batting and bowling, and a batter or all-rounder who keeps is WK.

## Match report and season summary (`visualiser/clubui.ts`)

- **Match report:** after each of the manager's matches: result, player of the match, scorecards, the opposition players who did most damage (shortlist or scout them there), development, injuries, table and other results.
- **Season summary:** after the final: table, awards, most improved, money earned and contracts to settle, then into the off-season.

## Preferred positions (`src/engine/players/positions.ts`)

- **Batting spots:** Opener (1-2), No. 3, Middle order (4-5), Lower middle (6-7), Lower order (8-9), Tail (10-11). **Bowling spots:** New ball (first two used), First change, Second change, Later on. Only players who bowl have a bowling one.
- **Attributes first:** `batFit` and `bowlFit` score each spot. Openers need defence, Concentration and patience beyond their general level, No. 3 wants class, keepers sit around 6-7; swing, seam and pace point to the new ball, control, cutters and Stamina to first change.
- **Familiarity (0-1):** each innings in a spot adds 4.5-10% of what's left (more for runs or wickets) and the others fade 1.5% (`recordSpots`, from the real batting and bowling order in the result, Shield and Tests). It counts for up to half as much as a perfect fit, so a neighbouring spot can become the favourite in roughly a season or two, and one that doesn't suit them at all may never. Older players start with some familiarity in their natural spot, and so do players in older saves. Stored in `dev.positions`.
- **Effect:** starting an innings in the preferred spot adds 4-8 points of confidence (`SPOT_CONFIDENCE`), batting (it fades into the usual getting-your-eye-in curve) and bowling (when first brought on in an innings). There is no penalty anywhere else.
- **Selectors:** `defaultOrder` leans toward players who prefer to open and puts a No. 3 at No. 3.
- **Screens:** the player profile shows both preferences with familiarity bars; the first XI planner and match day tick a batter who is in their spot.

## Colours and grass (`visualiser/app.html`, `visualiser/grass.ts`)

- **Surfaces, dark to light:** `--bg` (page), `--panel` (cards), `--raise` (buttons, inputs, draggable rows), `--line` (borders). Greens sit at about 80% of their original colour strength.
- **Grass:** `grass.ts` draws one seamless tile. `installGrass` puts it behind the page in the dark theme, and `paintOval` uses it with mown bands on the top-down grounds. Cards stay plain so text is easy to read.

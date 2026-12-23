# Scene renderer (PL6, ADR 0009)

The room scene drawn with three.js, to `docs/design/scene.md`. It only draws what the pure scene
model (`../model`) says: `RigLoop.step` calls the model's `stepRig` (frame-time clamp to 100 ms, motion
phase, `sceneFrame`, the turn-rate limiter `limitTurn`), and `SceneRig.apply` sets each beam to the
model's drawn direction.

| Module | What |
|---|---|
| `src/loop.ts`, `src/bursts.ts`, `src/light-calc.ts`, `src/tokens.ts` | Pure: the per-frame loop, bursts and the song-change dim, brightness calculations, tokens reader. No three.js, no DOM, no clock |
| `src/cross-calc.ts`, `src/stage-calc.ts`, `src/pattern-light-calc.ts`, `src/scene-shader.ts` | Pure: the 700 ms hue cross (the front's place, the energy ramp, the seek gate), the stage looks (before the start, off the list), a position pattern's parsing and numbers, the flash budget's live share (`src/budget-calc.ts`: which runs the model's scheduler places, and the hold around them), and the scene's one shader as strings |
| `src/marks-calc.ts`, `src/text-clock.ts`, `src/text-merge-calc.ts` | Pure: the one placement of the frame marks (`planMarks`: the merged change frames and drop frames, the countdown's seconds, the pattern count's beats, a person's actions), which the canvas's runs (`RunBudget`) and the text layer read alike; `TextClock`, which says on which frame the text steps and what it then shows (the class as it was on the last mark: `RigLoop.shown`, `SceneRenderer.textAt`); and P1 for the text (`mergeTextClass`: a merged-away interval is absent from the text, the score keeps a neutral block for it) |
| `src/aim.ts`, `src/fixtures.ts`, `src/rig.ts`, `src/text-mask.ts` | The three.js scene graph (no WebGL): 22 fixture pivots the model's directions turn, and one fullscreen quad whose shader (`scene-shader.ts`) draws every light in linear light as a luminance in one of two tokens, owns each pixel by the larger token share, tone-maps on luminance, applies the text cap (S2) as a scale in linear light and encodes to sRGB once (S5). `text-mask.ts` holds the cap rectangles as the shader's uniforms. The canvas is scaled up nearest-neighbour (`demo.css`) |
| `src/text-*-calc.ts`, `src/text-words.ts`, `src/text-view.ts`, `src/text-types.ts` | Pure: the text layer's rules. `textView` turns the class, the class clock and the link into every string and size class of the nine content items (S4); the pattern count (S14), the score (S3, S13), the fitting rules (S15, S16) and the dark-under-text mask's numbers (S2) |
| `layer/` | The text layer's DOM, the only place that builds nodes (a `div` or a `span` by text, class and style), fenced by its own lint block; `text.css` places them in shares of the window and names no colour of its own |
| `src/renderer.ts` | `SceneRenderer`: the canvas, the animation frame, the quality level's render scale |
| `demo/`, `tools/` | The demo page, the Node and browser frame logs, the screenshots |

Mounting: `new SceneRenderer(canvas, { tokens: readSceneTokens(getComputedStyle(root)) })`, then
`start(() => feed)`, where the feed is the class clock's state (`Feed` in `src/loop.ts`). The page
must load the screens lane's `tokens.css` (zone colours and `--light-1` are read from it, never kept
here). `readSceneTokens(...).missing` names the scene tokens `tokens.css` does not hold yet.

The text layer: the shell gives `textView` a `TextInput` (the class in the room window's words, `src/text-types.ts`),
passes the view to `TextLayer.update`, and hands `TextLayer.boxes()` to `SceneRenderer.setTextBoxes`, so the light under
every line of text is held to `--scene-text-cap`. The page loads `layer/text.css` after `tokens.css`. Demo parameters:
`class=long` (sixteen minutes with real lengths), `class=worst` (the worst case of "Fitting"), `mask=0` (the scene
without the mask), `text=0` (the scene without text).

```bash
npm ci
npm test            # lint, types, unit tests (incl. the Node frame log), then the browser run
npm run test:unit   # no browser: the drive, rule and gate tests
npm run test:shots  # builds dist/, then screenshots/ and artifacts/frame-log-browser.csv in headless Chrome
npm run test:shots -- flash steady   # the named stages only
```

The browser run is made of stages (`tools/shot-stages.ts`): `pictures` (the trap self-test, the scene and text
screenshots and their page checks, the beam floor), `flash` (S6 and S5), `steady`, `frame-log` (also the
unmasked-text check and reduced motion) and `shared-1-sway`, `shared-1-decay`, `shared-1-cut` and
`shared-1-sweep`. Without a name every stage runs; an unknown or repeated name fails. A run of some stages
writes only their files, and `artifacts/shared-one.json` holds only the shared-1 gates that were run.

The browser run also checks the text layer on the real page, for each zone at 16:9, 16:10 and 4:3 and for the worst
case in each link state (`tools/text-shots.ts`): cap heights (S1), the colour of every line (S2, S12), the safe area
(S15), overlaps and cut-off text (S16), and the light under the text over 120 frames and more in zones 4 and 7 with
the mask and without it (S2). Screenshots: `screenshots/text-*.png`.

The browser run gates S6 too, strictly (`tools/flash-shots.ts`, counted by `tools/luminance-steps.ts`): the luminance steps of the whole frame as shown (the canvas and the text layer over it: the page is played up to each text step, the layer is taken as a screenshot over black and over white, `tools/png.ts` and `tools/text-overlay.ts`, and blended over the canvas of every frame as the browser blends it), in
linear light, on every moment of the demo class (beats in every zone, every interval change, the drop, the song change that is also an
interval change, the light-only burst, the breakdown, the pattern, the end), locked with the beat and coasting, in 40 regions (the whole screen,
the four quadrants, every 1/3 x 1/3 window at a 1/6 stride, the 1/3 strips). A change is a monotone run of more than 10 % of its larger end, each
direction, placed at the frame where it first passes 10 %, with no duration gate; the run fails above 3 in any sliding second. The table is in
`artifacts/flash-steps.json`; the gate also asserts at least one white burst, with the budget on, where the scheduler has room (the drops at 40 s (None level) and 58 s, the light-only burst at 80 s (None level)). The scheduler that decides which runs the rig makes is the model's (`../model/src/flash-marks.ts`,
`flash-runs.ts`, with a property test). Screenshots wait for the gel's CSS transition to end (`tools/settle.ts`), so each one is final.

`artifacts/frame-log.csv` (Node), `artifacts/frame-log-browser.csv` (with `budget=off`, every run fits) and `artifacts/frame-log-browser-budget-on.csv` (the product's own) hold the highest beam speed of
each second; the runs fail above 30 degrees a second plus 2 percent.

The browser run checks S5 on the rendered pixels of every frame of the S6 runs (`tools/s5-fit.ts`: every pixel is `a x token + w x white` in linear light within 1 code value, 0 failing pixels). The S6 runs play in a 480 x 270 window and the frame log in 640 x 360: software GL draws the fullscreen shader slowly, and neither the beams' speed nor the luminance counts depend on the size.

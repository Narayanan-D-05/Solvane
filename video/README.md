# Videos

Builds the pitch and technical videos. Narration is Fish Audio (voice
`bef874658e3d45878ec53a1f52e1b6dc`, key `FISH_API_KEY` in the project `.env`). Outputs go to
`out/`, which git ignores.

Requires Node 22, ffmpeg and Google Chrome.

```sh
cd video && npm install
node render-diagrams.mjs        # docs/diagrams and diagrams/*.mmd -> out/frames
node voice.mjs pitch            # narration; cached per line in cache/voice
node voice.mjs technical
```

Demo clips need the local demo running (`npm run demo` and the web app on port 5190):

```sh
node record-demo.mjs trade buy          # while markets are open
node record-demo.mjs claim withdraw     # after they settle (about 12 minutes)
```

Captured terminal output for the slides lives in `out/capture/` (program tests, e2e result, CLI
output). Then:

```sh
node slides.mjs
node assemble.mjs pitch                 # -> out/pitch.mp4 and out/pitch.srt
node assemble.mjs technical
node check-sync.mjs                     # independent check: speech vs scene starts
```

To change what is said, edit `scripts/pitch.mjs` or `scripts/technical.mjs` and re-run
`assemble.mjs`: only edited lines are re-voiced. Each scene's picture is cut to exactly its
narration length, and the assembler fails if picture and sound end up out of sync or over five
minutes.

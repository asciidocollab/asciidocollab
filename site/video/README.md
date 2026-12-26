# The website's videos

The sources of the clips on the website. What a run produces goes to `build/`, which git ignores.

| Path              | What it is                                                                          |
|-------------------|-------------------------------------------------------------------------------------|
| `script.json`     | The narration, the captions and how names are pronounced                            |
| `sample-project/` | The AsciiDoc guide on screen, and the script that makes its Git history             |
| `music/`          | The background music, see below                                                     |
| `tts/`            | Turns the narration into speech                                                     |
| `editor/`         | Puts recordings, speech, music and captions together                                |

The recording scripts are in `apps/web/e2e/demo/site/`, and `site/storyboard.md` says what each clip shows. The finished
clips are in the `site-media` release on GitHub. Recordings are not kept: recording again gives a new take with
slightly different timing.

## Make a clip

You need the development setup from `CONTRIBUTING.md`, Playwright's Chromium, Python 3.12, and `ffmpeg` with libx264,
libvpx-vp9 and libopus. The export clip also needs `pdftoppm`, and the assistants clip needs `tmux` and Claude Code.
Each step starts from the root of the repository. To install Chromium:
`pnpm --filter @asciidocollab/web exec playwright install chromium`.

1. Make the speech. The recorder needs its `durations.json` even for the hero, which has no speech. The voice model is
   353 MB, from the [`model-files-v1.0` release of kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0).

   ```bash
   cd site/video
   mkdir -p build/voice
   python3.12 -m venv build/voice/venv
   build/voice/venv/bin/pip install kokoro-onnx==0.6.1 soundfile==0.14.0
   for file in kokoro-v1.0.onnx voices-v1.0.bin; do
     curl -fL -o "build/voice/$file" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$file"
   done
   build/voice/venv/bin/python tts/narrate.py build/voice/kokoro-v1.0.onnx build/voice/voices-v1.0.bin script.json build/audio
   ```

2. The export and themes clips show a PDF, so they need the PDF engine. Starting `scripts/dev.sh` once builds it.

3. Start the stack with `scripts/e2e-stack-up.sh` and leave it running. Record in another terminal. Name the clip
   as `<clip>.video`: a run without a name, or with only `hero`, also replaces pictures of the website, in `site/ui/img`
   and `site/www`.

   ```bash
   cd apps/web
   export NEXT_PUBLIC_API_URL=http://localhost:4100 MAILPIT_URL=http://localhost:8126
   export ASCIIDOCOLLAB_DEV_GIT_REMOTE_PORT=4120 ASCIIDOCOLLAB_DEV_GIT_REMOTE_TOKEN=e2e-git-token
   export ASCIIDOCOLLAB_MCP_PORT=4105 ASCIIDOCOLLAB_AGENT_INTERNAL_SECRET=e2e-local-agent-internal-secret-not-for-production
   pnpm exec playwright test -c playwright.site-video.config.ts hero.video
   ```

4. Render. The clip comes out in `build/out/` as `.mp4`, `.webm` and a poster.

   ```bash
   pnpm --filter @asciidocollab/site-video render hero
   ```

To publish, replace the files in the `site-media` release and start the Website workflow by hand.

## Music

`music/calm-currents.mp3` is [Calm Currents](https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/calm-currents-lofi-relax-calm/)
by HoliznaCC0, from the album Public Domain Lofi, under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

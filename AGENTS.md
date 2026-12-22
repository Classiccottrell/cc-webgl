# cc-webgl — agent instructions

This is the one instruction file for agents working here: Codex reads it directly and Claude Code loads it through `CLAUDE.md`. Edit it here, never in `CLAUDE.md`. [BRIEF.md](BRIEF.md) holds the goal, constraints and acceptance criteria, and [README.md](README.md) documents the API.

## Commands

- `npm run check` is the merge gate. It runs both typechecks, the unit tests and the build, then confirms that `dist/` carries this checkout's commit. Run it before opening a pull request: there is no CI.
- `npm test`, `npm run typecheck`, `npm run build`, and `npm run dev` for the example app.

## How consumers get this code

- Projects link this checkout with `"cc-webgl": "file:../cc-webgl"` and import `dist/`, not `src/`. After merging or pulling `main`, run `npm run build` in the checkout the consumers link to, or they keep running the old code.
- `import { BUILD } from 'cc-webgl'` gives the commit a consumer is running and whether that build had uncommitted changes. When a consumer behaves differently from production, compare `BUILD.commit` with `git rev-parse HEAD` here first.
- Forma's deploy builds the cc-webgl commit pinned in Forma's `package.json` (`ccWebgl.ref`), not the tip of `main`, so a merge here reaches the live Forma site only once Forma bumps that pin. A deployed consumer that checks out cc-webgl without a pin builds from `main`. A local review matches production only when the linked checkout is at the commit that consumer deploys.
- Point a consumer at a branch only while reviewing that branch: `ln -sfn <path> node_modules/cc-webgl`. Point it back with `ln -sfn ../../cc-webgl node_modules/cc-webgl` once the branch merges, and remove the branch's worktree.

## Rules

- Keep the constraints in BRIEF.md:
  - `three` stays a peer dependency.
  - `FrameScheduler` owns the only animation loop.
  - Every GPU resource has a disposal path.
  - The core barrel never imports `./react` or `./matter`.
  - Quality tiers are never chosen by user-agent sniffing.
- Open each pull request against `main`. A pull request stacked on another branch merges into that branch, not `main`.
- Unit tests run in happy-dom, which has no WebGL. Check shader and rendering changes by rendering the built module in headless Chromium with SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`). Abort unless `UNMASKED_RENDERER_WEBGL` names SwiftShader. On the development machine, a WebGL page in a desktop browser can take down the session.

# ADHD+

A custom, workspace-first interface for the [T3 Code](https://t3.codes) desktop app. Your threads, agents, projects and settings stay as they are. ADHD+ changes the way the web frontend organizes and presents them.

<p align="center">
  <img src="./docs/adhd-confused.webp" width="620" alt="A confused person with spinning eyes and a question mark" />
</p>

ADHD+ is unofficial. It is based on T3 Code's source code, but it is not affiliated with, endorsed by or maintained by T3 Tools, Inc.

## What is different

- Workspaces replace the crowded group rail as the primary way to filter work.
- Projects expand into sections, with section colors and thread tints that match T3's default group treatment.
- Workspace pins can be dragged off the rail to unpin them.
- Workspace badges and notifications can be controlled per workspace.
- The sidebar keeps project context visible while giving thread titles the room they need.

## Install the custom frontend

You need a recent Nightly version of T3 Code with custom frontends enabled.

1. Install the repository dependencies.

   ```sh
   vp install
   ```

2. Build the frontend.

   ```sh
   cd apps/web
   vp build
   ```

3. In T3 Code, choose **View > Use Custom Frontend…**, then select this folder:

   ```text
   apps/web/dist
   ```

Use **View > Restore Bundled Frontend** to return to T3 Code's bundled interface.

## Source layout

The implementation of ADHD+ lives in `apps/web`. The shared sidebar state used by that bundle lives in `packages/client-runtime`. The rest of the repository is the buildable T3 Code workspace required by the frontend and its development tooling.

To inspect the focused changes:

```sh
git diff 3d592c3f6405fc5fd3e51c00d76ab255c98f9fb2 -- apps/web packages/client-runtime
```

## License and trademarks

The source remains under the repository's MIT license. T3 Code's name and logo belong to T3 Tools, Inc. See [TRADEMARK.md](TRADEMARK.md) before publishing a branded build.

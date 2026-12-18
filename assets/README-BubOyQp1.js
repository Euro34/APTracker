var e=`# AP Tracker

AP Tracker is a browser-based application that reconstructs the 3D path of a moving object from two ordinary videos. Start by filming the same action from two different angles with a box of known size in view. In each video, mark the box's corners and the object's position, and the application works out the object's (x, y, z) position over time. Positions are given in the same unit as the inputted box's dimensions.

The results can be viewed as a table, plotted with trendlines, exported as CSV, or replayed in an interactive 3D viewer that also shows where each camera was.

- Live app: [https://euro34.github.io/APTracker/](https://euro34.github.io/APTracker/)
- Built with TypeScript, Vite, [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) (frame timestamps), [OpenCV.js](https://docs.opencv.org/4.x/d5/d10/tutorial_js_root.html) (auto-tracking), [ml-matrix](https://github.com/mljs/matrix) (linear algebra), and [three.js](https://threejs.org/) (3D views).

### **Everything runs locally in the browser. Videos are never uploaded to a server.**

---

## Contents

- [Running locally](#running-locally)
- [How to use it](#how-to-use-it)
- [Keyboard shortcuts and mouse controls](#keyboard-shortcuts-and-mouse-controls)
- [Settings](#settings)
- [Limitations and sources of error](#limitations-and-sources-of-error)
- [How it works (the math)](#how-it-works-the-math)
- [License](#license)

---

## Running locally

Requires Node.js (LTS).

\`\`\`bash
npm install
\`\`\`

To start the dev server

\`\`\`bash
npm run dev
\`\`\`

To build and run

\`\`\`bash
npm run build    # type-check and build to dist/
npm run preview  # serve the built dist/
\`\`\`

Pushing to \`main\` builds the app and deploys it to GitHub Pages (see [.github/workflows/deploy.yml](.github/workflows/deploy.yml)).

---

## How to use it

The main page contains 6 steps and a readiness check that shows each one as not started, in-progress, or done. Steps 1 to 6 happen in the app. Step 0 happens before, and it matters the most for accuracy.

### Step 0: Record the videos

You need two videos of the same action, filmed at the same time from two different perspectives.

1. **Pick a reference object.** Use a rectangular box with known width, length, and height; all of them have to be non-zero. A cube or carton with sharp, easy-to-see corners works well. The bigger it is relative to the space the object moves through, the better.
   
2. **Place the reference object** in or next to the area where the action happens, ideally near the middle. Accuracy drops the farther the target travels from the box (see [limitations](#limitations-and-sources-of-error)).
   
3. **Set up two cameras at different angles.** Put them roughly 60° to 90° apart around the scene. If both cameras look from nearly the same direction, depth can become very inaccurate.
   
4. **Check what each camera sees.** In both videos:
   
   - The whole action must stay in frame from start to finish.
   - At least 6 corners of the box must be visible (an opaque box shows at most 7 at a time); the more, the better.
5. **Keep the cameras still and fixed.** Use a tripod, a stand, or something to keep it stationary; don't zoom or refocus during the recording, and turn off digital or electronic image stabilization if possible. The app works out one fixed camera model per video, so any camera movement breaks the calibration.
   
6. **Make sure that you can sync the videos.** Record a sharp, brief event that both cameras can see, such as a hand clap, a light flash, a slate snap, or the moment the object hit the ground. You will line both videos up using this event in step 2.
   
7. **Use good capture settings.**
   
   - Use the highest frame rate possible.
   - Use a fast shutter speed and good lighting to reduce motion blur.
   - Avoid ultra-wide or fisheye lenses, because the app does not correct lens distortion.
8. **Write down the box dimensions** in the unit you want your results in (for example, cm or m).
   

### Step 1: Upload videos

Click the upload area, or drag and drop, to add both videos (MP4, MOV, AVI). The first one becomes **Camera A** and the second **Camera B**. Remove a video with the ✕ on its preview card.

After upload, the app uses ffmpeg.wasm to read the exact timestamp of every frame. A progress bar shows while this runs, and long videos can take a while. These timestamps are what let the app handle cameras with different or variable frame rates.

### Step 2: Sync and trim

Open the **Sync Editor**. The goal is for both trimmed clips to start at the same real-world moment and last the same amount of time.

1. Set both videos **Start** to be that event. Drag the trim handles on the timeline, or use the ‹ › buttons next to Start and End to move one frame at a time. You can also drag the selected window to shift it while keeping its length.
2. Click **Match duration** to shorten the longer clip so both have the same duration. The step shows as done once the two durations are within 0.05 s of each other.
3. Turn on **Link** (the chain button). This link videos' trims to each other, so moving one video shifts both.
4. Set the **Start** and **End** of the linked clip to before and after the action consecutively.
5. Use the **Both** player controls to check the sync. Stepping with ⏴/⏵ moves the lower-frame-rate video one frame and moves the other video to the nearest matching frame.

The start/end/duration summary on the main page shows the values in seconds.

### Step 3: Reference object dimensions

Enter the **Width (x)**, **Length (y)**, and **Height (z)** of the reference box in the same unit as the desired output's unit. The axes are color-coded: x is red, y is green, and z is blue.

The world coordinate system is attached to the box:

- The origin (0, 0, 0) is the **Bottom · Front · Left** corner;
- +x runs along the width toward the right;
- +y runs along the length toward the back;
- +z runs up the height.

### Step 4: Mark reference corners

Open the **Reference Object Marker**.

1. Choose **Camera A** or **Camera B** at the bottom-left (the source selection).
2. Scrub to a frame where the box corners are clearly visible.
3. Pick a corner from the list. The 3D widget highlights which corner that is.
4. Left-click the exact corner in the video. Move in with the scroll wheel for precision.
5. Repeat until you have marked **at least 6 corners in each video**. Marking every visible corner improves accuracy.

**Touch mode** (the crosshair button under the delete button, or **Settings → Controls**) is easier on a phone or tablet: a crosshair stays fixed in the middle of the video, you drag the video until the corner sits under it, then press **Mark** (or \`Enter\`). Taps and clicks don't place marks in this mode.

While marking, dashed guide lines are drawn from the cursor (from the crosshair in touch mode) to the already-marked neighboring corners, and the box's edges are extended toward their vanishing points. To remove a mark, middle-click it or use the delete button.

**Make sure** the corners marked in video A and video B are the same physical corner of the box in the real world. Choosing different physical corners in each video will give mismatched coordinate systems and break the result.

**Check** that the lines toward the vanishing point cross at a single point where the hidden corner should be.

### Step 5: Mark the target object

Open the **Target Marker** and choose Camera A or B.

- **Manual marking:** left-click the target in the frame. With **Auto Forwarding** on (the default), the video moves to the next frame after each click, so you can click your way through the action.
- **Auto Track:** Once the previous frame is marked, this predicts the target's position in the current frame.
- **Continuously Track:** repeats the Auto Track frame after frame until tracking fails, the clip ends, or you click it again to stop.
- **Touch mode:** turn on with the crosshair button under the delete button. Drag the video until the target sits under the fixed crosshair, then press **Mark** (or \`Enter\`). Auto Forwarding works the same way.
- Remove a wrong mark by middle-clicking it or with the delete button.

Check auto-tracked marks by eye. Gaps longer than about 1.5 frames of the lower fps camera are left empty in the result. You need at least one mark in each video to calculate, but for useful results, mark the target throughout the action in both videos.

### Step 6: Calculate and review

Click **Calculate**. If anything changed afterwards, the button switch to in-progress to show the result is out of date. Click Calculate again to update it. The result is the same as the inputted reference dimension unit.

- **View Table:** lists time and x, y, z for every frame where a position could be computed.
  - Plot any column against another and add a trendline (linear, polynomial of order 2 to 6, exponential, logarithmic, or power), with its equation and R².
  - Click a row or a point to hide it from the plot. Hidden points are still included in the CSV.
  - Click the equation to show or hide the trendline.
  - **Download CSV** exports all rows at full precision.
- **3D Visualize:** replays the trajectory in 3D together with the reference box, axes, a ground grid, a drop line to the floor, and the two camera positions and viewing directions.
  - Use **Follow target** to keep the view centered on the ball.
  - The HUD shows t, x, y, z, and speed (in inputted unit per second).
  - Click a camera to see the scene from its point of view. This is a quick visual check of the calibration.

### Saving and loading a session

**Export** (toolbar) saves the whole session as a JSON file: frame timestamps, trims, box dimensions, all marks and the result. Each video under 50 MB is embedded in the file. Larger videos are left out, and you will have to upload them again after importing. **Import** restores a saved session and replaces the current one.

---

## Keyboard shortcuts and mouse controls

The keys below are the defaults. Every shortcut can be changed in **Settings → Keyboard**. Shortcuts are ignored while you type in a text field (except Esc in the 3D Visualizer) and while Cmd, Ctrl, or Alt is held down.

### Mouse controls

| Where | Input | Action |
| --- | --- | --- |
| Reference / Target Marker video | Left-click | Place a mark (selected corner or target on this frame) |
|  | Middle-click | Delete the mark under the cursor |
|  | Scroll | Zoom toward the cursor (up to 20× by default) |
|  | Right-drag | Pan |
| Marker video in touch mode | Left-drag / one-finger drag | Pan the video under the crosshair |
|  | Pinch / scroll | Zoom |
|  | **Mark** button | Place a mark at the crosshair |
| Table Viewer | Click row or point | Hide / show that point in the plot |
|  | Click equation | Hide / show the trendline |
|  | Double-click plot | Reset the plot view |
| 3D Visualizer | Left-drag | Orbit |
|  | Right-drag | Pan |
|  | Scroll | Move toward the cursor |
|  | Click a camera | View the scene from that camera |
|  | Click view cube | Snap to that face, edge, or corner direction |

### Keyboard shortcuts (Sync Editor)

| Default Key | Action |
| --- | --- |
| \`Space\` | Play / pause both videos |
| \`←\` | Previous frame (both videos) |
| \`→\` | Next frame (both videos) |
| \`[\` | Jump both videos to the trim start |
| \`]\` | Jump both videos to the trim end |
| \`L\` | Link / unlink the trims |
| \`M\` | Match duration |

### Keyboard shortcuts (Reference Object Marker)

| Default Key | Action |
| --- | --- |
| \`Space\` | Play / pause |
| \`←\` | Previous frame |
| \`→\` | Next frame |
| \`Delete\` or \`Backspace\` | Delete the mark of the selected corner |
| \`↑\` / \`↓\` | Select the previous / next corner |
| \`1\` to \`8\` | Select a corner directly (in the order of the corner list) |
| \`Enter\` | Mark at the crosshair (touch mode) |
| \`Tab\` | Switch between Camera A and Camera B |

### Keyboard shortcuts (Target Marker)

| Default Key | Action |
| --- | --- |
| \`Space\` | Play / pause |
| \`←\` | Previous frame |
| \`→\` | Next frame |
| \`Delete\` or \`Backspace\` | Delete the mark on the current frame |
| \`T\` | Auto track the current frame |
| \`A\` | Turn auto forwarding on or off |
| \`Enter\` | Mark at the crosshair (touch mode) |
| \`Tab\` | Switch between Camera A and Camera B |

### Keyboard shortcuts (3D Visualizer)

| Default Key | Action |
| --- | --- |
| \`Space\` | Play / pause |
| \`←\` | Previous frame |
| \`→\` | Next frame |
| \`[\` | Jump to the first frame |
| \`]\` | Jump to the last frame |
| \`,\` | Slower playback (0.1×, 0.25×, 0.5×, 1×, 2×, 4×) |
| \`.\` | Faster playback |
| \`F\` | Fit the trajectory and reference object in view |
| \`P\` | Show / hide the side panel |
| \`Esc\` | Leave camera view |

---

## Settings

Open **Settings** with the gear button in the toolbar. Changes apply immediately and are saved in your browser. Every setting has a revert button that resets it to its default. Each page also has a reset button, and **Reset all** resets everything.

| Category | What you can change |
| --- | --- |
| General | Warning before leaving the page while videos are loaded, reduced motion |
| Appearance | Accent color, 3D Visualizer and diagram backgrounds, grid color, reference object color, camera A/B colors, X/Y/Z axis colors, target mark color, mark size |
| Controls | Scroll-zoom sensitivity, inverted scroll zoom, and maximum zoom for the video viewports and the plot. Touch mode (crosshair marking) for the marker pages. Orbit, zoom, and pan sensitivity and camera smoothing for the 3D views. The frame step used by the previous / next frame buttons and keys |
| Keyboard | Up to two keys for each Sync Editor, Reference Object Marker, Target Marker and 3D Visualizer action. If a key is already in use, it moves to the new action |
| 3D Visualizer | Default playback speed, default field of view, whether gaps are interpolated by default, and whether the position readout and the view cube are shown |

---

## Limitations and sources of error

### Known limitations

- **The Safari video player can get stuck.** In Safari, the video in the Reference Object Marker or Target Marker sometimes freezes and stops responding to seeking or frame stepping. Fix this by clicking the camera that is already selected in the source selection (Camera A / Camera B) again. This reloads the video player.
- **"Play Both" is not synchronized in Safari.** In the Sync Editor, playing both videos at once can drift apart in Safari. Use the frame-step controls to check the sync instead.
- **Cameras must be static.** Each video gets one fixed projection matrix. Camera movement, zooming, refocusing, or digital stabilization during the recording invalidates it.
- **Two cameras only.** Exactly two views are used. There is no third camera for redundancy.
- **Large videos.** Frame timestamps are extracted with ffmpeg.wasm inside the browser, which loads the whole file into memory. Very long or very large videos are slow to process and may fail in the browser. Session export only embeds videos under 50 MB.
- **Auto Track is basic.** It follows a single point with optical flow from the previous frame. It loses the target with fast motion, motion blur, occlusion, or low contrast, and when the target looks similar to its background.
- **The 3D Visualizer uses the current corner marks for the camera positions.** If you change the reference marks after calculating, the camera positions shown can differ from the ones used for the (now stale) result.

### Where the error comes from

Roughly in order of how much they usually matter:

- **Camera placement (geometry).** The closer the two cameras' viewing directions are to each other, the more a small marking error turns into a large depth error. To minimize this effect aim for 60° to 90° between them.
- **No lens distortion correction.** The camera model is an ideal pinhole. Wide-angle or fisheye footage bends straight lines, and this shows up directly as a position error, worst near the edges of the frame. To fix it, avoid using a lens with high non-linear distortion and avoid using the edge of the frame.
- **Sync is limited to whole frames.** Trims snap to frames, so the two clips can be offset by up to about half a frame interval of the lower fps camera. To minimize the error, use the highest FPS setting possible.
- **Reference corner marking.** Each projection matrix is fitted to only 6 to 8 clicked points. A few pixels of error on a corner shift the whole calibration. Zoom in, mark every visible corner, and use the guidelines.
- **Distance from the reference object.** The calibration is most accurate inside near the reference box and gets worse the farther the target moves from it. Use the largest box possible for reference to minimize the error.
- **Target marking.** Clicking a slightly different part of the object in each view, or in each frame, adds noise. Aim for the same physical point (for example, the center of a ball) in both videos.
- **Interpolation.** When one camera has no mark at a given time, its position is linearly interpolated in the image between neighboring frames. This assumes straight-line motion between frames.
- **Rolling shutter and motion blur.** are **not** modelled. Rolling shutter skews fast-moving objects, and blur makes the target's center ambiguous.

Speed in the 3D Visualizer is a finite difference between neighboring frames, so it amplifies frame-to-frame position noise.

---

## How it works (the math)

The pipeline is:

1. Match the two videos in time.
2. Calibrate each camera from the reference box.
3. Triangulate each matched pair of image points into a 3D point.

All of this lives in [src/core/](src/core/).

### 1\\. Coordinates

**Image coordinates.** Every click is stored as a normalized image coordinate:

$$u = \\frac{x_\\text{px}}{W}, \\qquad v = \\frac{y_\\text{px}}{H}, \\qquad u, v \\in [0, 1] $$

where $W \\times H$ is the video resolution and $v$ grows downward. This makes marks independent of display size and zoom.

**World coordinates.** These are attached to the reference box with the origin at the Bottom-Front-Left corner. The 8 corners are indexed $i = 0 \\ldots 7$, with bit 0 for x, bit 1 for y, and bit 2 for z:

$$\\mathbf{X}_i = \\big( (i \\,\\&\\, 1)\\, w,\\ \\ ((i \\gg 1) \\,\\&\\, 1)\\, l,\\ \\ ((i \\gg 2) \\,\\&\\, 1)\\, h \\big) $$

with $w, l, h$ the width, length, and height you entered.

### 2\\. Camera model

Each camera is modelled as a pinhole projection by a $3 \\times 4$ matrix $P$, in homogeneous coordinates:

$$s \\begin{bmatrix} u \\\\ v \\\\ 1 \\end{bmatrix} = P \\begin{bmatrix} X \\\\ Y \\\\ Z \\\\ 1 \\end{bmatrix}, \\qquad P = \\begin{bmatrix} \\mathbf{p}_1^\\top \\\\ \\mathbf{p}_2^\\top \\\\ \\mathbf{p}_3^\\top \\end{bmatrix} $$

$P$ is defined only up to scale, so it has 11 degrees of freedom. Together these cover position, orientation, focal lengths, principal point, and skew.

### 3\\. Calibration: Direct Linear Transform

([ReferenceObject.ts](src/core/ReferenceObject.ts))

Dividing out $s$ gives, for each marked corner $(u, v) \\leftrightarrow (X, Y, Z)$:

$$u = \\frac{\\mathbf{p}_1 \\cdot \\tilde{\\mathbf{X}}}{\\mathbf{p}_3 \\cdot \\tilde{\\mathbf{X}}}, \\qquad v = \\frac{\\mathbf{p}_2 \\cdot \\tilde{\\mathbf{X}}}{\\mathbf{p}_3 \\cdot \\tilde{\\mathbf{X}}} $$

where $\\tilde{\\mathbf{X}} = (X, Y, Z, 1)$. Multiplying out makes this linear in the 12 entries of $P$, stacked as a vector $\\mathbf{p}$. Each correspondence gives two rows:

$$\\begin{bmatrix} -X & -Y & -Z & -1 & 0 & 0 & 0 & 0 & uX & uY & uZ & u \\\\ 0 & 0 & 0 & 0 & -X & -Y & -Z & -1 & vX & vY & vZ & v \\end{bmatrix} \\mathbf{p} = \\mathbf{0} $$

Stacking $n$ corners gives a $2n \\times 12$ matrix $A$. The solution is the least-squares one:

$$\\hat{\\mathbf{p}} = \\arg\\min_{\\|\\mathbf{p}\\| = 1} \\|A\\mathbf{p}\\| $$

This is the right singular vector of $A$ for its smallest singular value, i.e., the last column of $V$ in $A = U \\Sigma V^\\top$.

With 11 unknowns and 2 equations per point, at least 6 points are needed: 12 equations, slightly overdetermined so the fit averages out some marking noise. The points must not all lie on one plane. This is why the box needs a real height and why corners from at least two faces are required. Six or more corners of a box always satisfy this.

The fit is done separately for Camera A and Camera B, giving $P_A$ and $P_B$.

### 4\\. Matching the two videos in time

([Triangulation.ts](src/core/Triangulation.ts))

Frame times come from the video stream itself (ffmpeg's \`pts_time\` for every frame). Times are measured from each video's trimmed start, so $t = 0$ is the sync event in both clips.

The camera with the lower frame rate is the **master**, and the result has one entry per master frame. For each master frame time $t$, each camera's target position is looked up as follows:

- If that camera has a mark at exactly $t$, it is used;
- Otherwise, find the nearest marked frames before and after, at $t_0 \\le t \\le t_1$, and interpolate linearly in the image:

$$\\mathbf{m}(t) = \\mathbf{m}_0 + \\frac{t - t_0}{t_1 - t_0} (\\mathbf{m}_1 - \\mathbf{m}_0) $$

- If $t_1 - t_0 > 1.5 / f_\\text{min}$ (more than 1.5 frame intervals of the slower camera), or $t$ is outside the marked range, there is no position at $t$.

This handles cameras with different frame rates (for example, 30 fps and 240 fps), variable frame rates, and frames you skipped while marking.

### 5\\. Triangulation

([Triangulation.ts](src/core/Triangulation.ts))

Given a matched pair $(u_A, v_A)$ and $(u_B, v_B)$, the 3D point $\\tilde{\\mathbf{X}}$ must satisfy the projection equations for both cameras. Rearranging each into linear form gives four equations:

$$\\begin{bmatrix} u_A\\, \\mathbf{p}_3^{A\\top} - \\mathbf{p}_1^{A\\top} \\\\ v_A\\, \\mathbf{p}_3^{A\\top} - \\mathbf{p}_2^{A\\top} \\\\ u_B\\, \\mathbf{p}_3^{B\\top} - \\mathbf{p}_1^{B\\top} \\\\ v_B\\, \\mathbf{p}_3^{B\\top} - \\mathbf{p}_2^{B\\top} \\end{bmatrix} \\tilde{\\mathbf{X}} = \\mathbf{0} $$

That is 4 equations for 3 unknowns. Because of noise, the two viewing rays almost never meet exactly. The same SVD trick gives the least-squares solution $\\tilde{\\mathbf{X}} = (X', Y', Z', W')$, which is converted back to ordinary coordinates:

$$(X, Y, Z) = \\left( \\frac{X'}{W'},\\ \\frac{Y'}{W'},\\ \\frac{Z'}{W'} \\right) $$

The result is in the same units as the box dimensions.

The narrower the angle between the two rays, the more nearly parallel the two pairs of rows become. The system then becomes poorly conditioned, which is why camera placement matters so much for depth accuracy.

### 6\\. Recovering camera positions for the 3D view

([CameraPose.ts](src/core/CameraPose.ts))

To draw the cameras, each $P$ is split into intrinsics and pose, $P \\sim K[R \\mid \\mathbf{t}]$. Write $P = [M \\mid \\mathbf{p}_4]$ and scale it so the third row of $M$ has unit length. Flip the sign if needed so that $\\det M > 0$. Let $\\mathbf{m}_1, \\mathbf{m}_2, \\mathbf{m}_3$ be the rows of $M$. Then:

$$\\mathbf{r}_3 = \\mathbf{m}_3, \\quad c_y = \\mathbf{m}_2 \\cdot \\mathbf{r}_3, \\quad f_y = \\| \\mathbf{m}_2 - c_y \\mathbf{r}_3 \\|, \\quad \\mathbf{r}_2 = \\frac{\\mathbf{m}_2 - c_y \\mathbf{r}_3}{f_y}, \\quad \\mathbf{r}_1 = \\mathbf{r}_2 \\times \\mathbf{r}_3 $$

$$c_x = \\mathbf{m}_1 \\cdot \\mathbf{r}_3, \\quad f_x = \\big\\| \\mathbf{m}_1 - c_x \\mathbf{r}_3 - (\\mathbf{m}_1 \\cdot \\mathbf{r}_2)\\, \\mathbf{r}_2 \\big\\|, \\quad \\mathbf{C} = -M^{-1} \\mathbf{p}_4 $$

Here:

- $\\mathbf{C}$ is the camera center in world coordinates;
- $\\mathbf{r}_1, \\mathbf{r}_2, \\mathbf{r}_3$ are the image right, image down, and viewing directions;
- $f_x, f_y$ are the focal lengths and $(c_x, c_y)$ the principal point, all in normalized image units. Skew is dropped.

The ray through image point $(u, v)$ has direction $\\mathbf{r}_3 + \\frac{u - c_x}{f_x} \\mathbf{r}_1 + \\frac{v - c_y}{f_y} \\mathbf{r}_2$. This ray is used to draw each camera's viewing frustum and to set the field of view when you look through a camera.

### 7\\. Speed and trendlines

**Speed** in the 3D Visualizer is the distance between neighboring triangulated points divided by the time between them:

$$v_k = \\frac{\\| \\mathbf{X}_k - \\mathbf{X}_{k-1} \\|}{t_k - t_{k-1}} $$

**Trendlines** in the Table Viewer ([Trendline.ts](src/core/Trendline.ts)) are least-squares fits:

- **Linear and polynomial** fits solve the Vandermonde system $A\\mathbf{c} \\approx \\mathbf{y}$, with $A_{ij} = x_i^{\\,j}$, directly.
- **Exponential** $y = a e^{bx}$, **power** $y = a x^b$, and **logarithmic** $y = a \\ln x + b$ are linearized first (take $\\ln y$, $\\ln x$, or both) and fitted with a straight line.

$R^2 = 1 - SS_\\text{res} / SS_\\text{tot}$. For the exponential and power fits it is computed on the linearized data ($\\ln y$), so it is not directly comparable with the $R^2$ of the other fit types.

---

## License

GNU General Public License v2.0. See [LICENSE](LICENSE).`;export{e as default};
import * as THREE from 'three';

const modes = {
  mesh: { label: '個別のMesh', maxCount: 50000 },
  instanced: { label: 'InstancedMesh', maxCount: 500000 },
  bundle: { label: 'BundleGroup', maxCount: 50000 },
  lines: { label: '個別のライン', maxCount: 50000 },
};

const seed = 20250501;
const spread = 50;
const warmupFrames = 30;
const targetFps = 59;

function getViewport() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pixelRatio = window.devicePixelRatio;
  return {
    width,
    height,
    pixelRatio,
    pixelWidth: Math.floor(width * pixelRatio),
    pixelHeight: Math.floor(height * pixelRatio),
  };
}

function waitForStableViewport(signal) {
  return new Promise((resolve, reject) => {
    let previous = getViewport();
    let stableSince;
    let requestId;

    function abort() {
      cancelAnimationFrame(requestId);
      reject(signal.reason);
    }

    function check(timestamp) {
      const current = getViewport();
      if (stableSince === undefined || current.width !== previous.width ||
          current.height !== previous.height || current.pixelRatio !== previous.pixelRatio) {
        stableSince = timestamp;
        previous = current;
      }

      // モバイルSafariでは、初回のツールバー描画でビューポートが変わる。
      if (timestamp - stableSince >= 300) {
        signal.removeEventListener('abort', abort);
        resolve(current);
      } else {
        requestId = requestAnimationFrame(check);
      }
    }

    signal.addEventListener('abort', abort, { once: true });
    requestId = requestAnimationFrame(check);
  });
}

function createRandom() {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function createWorkload(scene, mode, count) {
  const random = createRandom();
  const coordinate = () => (random() - 0.5) * spread;
  const root = mode === 'bundle' ? new THREE.BundleGroup() : new THREE.Group();

  if (mode === 'bundle') {
    // 子の回転を反映しつつ、バンドルの描画コマンドは再利用する。
    root.static = false;
  }

  scene.add(root);

  if (mode === 'lines') {
    const material = new THREE.LineBasicMaterial({ color: 0xffffff });
    for (let i = 0; i < count; i++) {
      const points = [
        new THREE.Vector3(coordinate(), coordinate(), coordinate()),
        new THREE.Vector3(coordinate(), coordinate(), coordinate()),
      ];
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      root.add(new THREE.Line(geometry, material));
    }
    return {
      update() {},
      dispose() {
        root.children.forEach((line) => line.geometry.dispose());
        material.dispose();
        root.removeFromParent();
      },
    };
  }

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshNormalMaterial();
  const instanced = mode === 'instanced' ? new THREE.InstancedMesh(geometry, material, count) : null;
  const transforms = new Float32Array(count * 7);
  const position = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3(1, 1, 1);

  if (instanced) {
    instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    instanced.frustumCulled = false;
    root.add(instanced);
  }

  for (let i = 0; i < count; i++) {
    const offset = i * 7;
    position.set(coordinate(), coordinate(), coordinate()).toArray(transforms, offset);
    axis.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
    if (axis.lengthSq() === 0) axis.set(1, 0, 0);
    axis.normalize().toArray(transforms, offset + 3);
    transforms[offset + 6] = random() * 0.02 + 0.005;

    if (!instanced) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.fromArray(transforms, offset);
      // BundleGroupは子を個別にカリングしない。カメラに収まる全個体を各方式で描画する。
      mesh.frustumCulled = false;
      root.add(mesh);
    }
  }

  return {
    update(frame) {
      for (let i = 0; i < count; i++) {
        const offset = i * 7;
        axis.fromArray(transforms, offset + 3);
        rotation.setFromAxisAngle(axis, transforms[offset + 6] * frame);
        if (instanced) {
          position.fromArray(transforms, offset);
          matrix.compose(position, rotation, scale);
          instanced.setMatrixAt(i, matrix);
        } else {
          root.children[i].quaternion.copy(rotation);
        }
      }
      if (instanced) instanced.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      instanced?.dispose();
      geometry.dispose();
      material.dispose();
      root.removeFromParent();
    },
  };
}

function measureFrames(renderer, scene, camera, workload, intervalCount, signal) {
  return new Promise((resolve, reject) => {
    let frame = 0;
    let firstTimestamp;
    let requestId;

    function abort() {
      cancelAnimationFrame(requestId);
      reject(signal.reason);
    }

    function step(timestamp) {
      try {
        workload.update(frame);
        renderer.render(scene, camera);

        if (frame === warmupFrames) firstTimestamp = timestamp;

        if (frame === warmupFrames + intervalCount) {
          signal.removeEventListener('abort', abort);
          resolve(intervalCount * 1000 / (timestamp - firstTimestamp));
          return;
        }

        frame++;
        requestId = requestAnimationFrame(step);
      } catch (error) {
        signal.removeEventListener('abort', abort);
        reject(error);
      }
    }

    signal.addEventListener('abort', abort, { once: true });
    requestId = requestAnimationFrame(step);
  });
}

async function findMaxObjects(measure, maxCount) {
  // 60 Hz環境のわずかな計測誤差を許容し、負荷の軽い個数から上限を探す。
  let best = 0;
  let upper = Math.min(256, maxCount);

  while (await measure(upper) >= targetFps) {
    best = upper;
    if (best === maxCount) return best;
    upper = Math.min(best * 2, maxCount);
  }

  while (upper - best > Math.max(1, Math.ceil(best * 0.02))) {
    const count = Math.floor((best + upper) / 2);
    if (await measure(count) >= targetFps) {
      best = count;
    } else {
      upper = count;
    }
  }
  return best;
}

export async function runBenchmark(backend, mode) {
  const status = document.getElementById('status-info');
  const details = document.getElementById('gpu-info-span');
  const drawCalls = document.getElementById('drawcall-info-span');
  const { label, maxCount } = modes[mode];
  const controller = new AbortController();
  const { signal } = controller;
  let viewport;
  let renderer;
  let workload;

  function abortForResize() {
    const current = getViewport();
    if (current.pixelWidth !== viewport.pixelWidth || current.pixelHeight !== viewport.pixelHeight) {
      controller.abort(new Error('描画解像度が変わりました。再読み込みして計測してください。'));
    }
  }

  function abortWhenHidden() {
    if (document.hidden) {
      controller.abort(new Error('ページが非表示になりました。表示した状態で再読み込みしてください。'));
    }
  }

  function abortForContextLoss() {
    controller.abort(new Error('描画コンテキストが失われました。再読み込みして計測してください。'));
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const countParam = params.get('count');
    const fixedCount = countParam === null ? null : Number(countParam);
    if (fixedCount !== null && (!/^\d+$/.test(countParam) || !Number.isSafeInteger(fixedCount) || fixedCount < 1 || fixedCount > maxCount)) {
      throw new Error(`countには1から${maxCount.toLocaleString('ja-JP')}までの整数を指定してください。`);
    }

    const webgpu = backend === 'WebGPU';
    const options = { antialias: true };
    if (webgpu) {
      renderer = new THREE.WebGPURenderer(options);
      const onDeviceLost = renderer.onDeviceLost.bind(renderer);
      renderer.onDeviceLost = (info) => {
        onDeviceLost(info);
        abortForContextLoss();
      };
    } else {
      renderer = new THREE.WebGLRenderer(options);
      renderer.domElement.addEventListener('webglcontextlost', abortForContextLoss);
    }

    document.addEventListener('visibilitychange', abortWhenHidden);
    abortWhenHidden();
    signal.throwIfAborted();

    if (webgpu) {
      await renderer.init();
      if (!renderer.backend.isWebGPUBackend) {
        throw new Error('WebGPUを初期化できませんでした。');
      }
    }

    signal.throwIfAborted();
    viewport = await waitForStableViewport(signal);
    signal.throwIfAborted();
    const { width, height, pixelRatio } = viewport;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000);
    document.body.appendChild(renderer.domElement);
    window.addEventListener('resize', abortForResize);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 10000);
    const bounds = spread / 2 + 1;
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    // 縦長画面でも回転するキューブがすべて視野に収まる距離を使う。
    camera.position.z = bounds + bounds / (Math.tan(halfFov) * Math.min(1, camera.aspect));
    details.textContent = `${backend} / ${label} · Three.js r${THREE.REVISION} · ${renderer.domElement.width} × ${renderer.domElement.height} px`;

    async function measure(count, intervals) {
      signal.throwIfAborted();
      workload?.dispose();
      workload = createWorkload(scene, mode, count);
      status.textContent = `${count.toLocaleString('ja-JP')}個を計測中…`;
      const fps = await measureFrames(renderer, scene, camera, workload, intervals, signal);
      abortForResize();
      signal.throwIfAborted();
      return fps;
    }

    if (fixedCount !== null) {
      const fps = await measure(fixedCount, 120);
      status.textContent = `${fixedCount.toLocaleString('ja-JP')}個 · 平均 ${fps.toFixed(2)} FPS`;
      status.dataset.fps = String(fps);
    } else {
      const count = await findMaxObjects((candidate) => measure(candidate, 30), maxCount);
      if (count > 0) {
        const fps = await measure(count, 120);
        const limit = count === maxCount ? '（計測上限）' : '';
        const result = `${count.toLocaleString('ja-JP')}個${limit} · 平均 ${fps.toFixed(2)} FPS`;
        status.textContent = fps >= targetFps
          ? `約60 FPSの目安: ${result}`
          : `再計測で約60 FPSに届きませんでした。 ${result}`;
      } else {
        status.textContent = '1個でも約60 FPSに達しませんでした。';
      }
    }

    if (mode !== 'bundle' && workload) {
      const renderInfo = renderer.info.render;
      const calls = webgpu ? renderInfo.drawCalls : renderInfo.calls;
      drawCalls.textContent = `描画呼び出し: ${calls.toLocaleString('ja-JP')}回`;
    }
    status.dataset.state = 'done';
  } catch (error) {
    status.textContent = `計測できませんでした。 ${error.message}`;
    status.dataset.state = 'error';
    workload?.dispose();
    await renderer?.dispose();
  } finally {
    renderer?.domElement.removeEventListener('webglcontextlost', abortForContextLoss);
    window.removeEventListener('resize', abortForResize);
    document.removeEventListener('visibilitychange', abortWhenHidden);
  }
}

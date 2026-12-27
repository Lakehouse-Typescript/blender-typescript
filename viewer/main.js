import * as T from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"

const $ = (id) => document.getElementById(id)
const canvas = document.querySelector("canvas"),
  status = $("status")
const scrub = $("scrub"),
  play = $("play"),
  sliderButtons = [play, $("back"), $("next"), scrub]
const data = atob($("asset").textContent),
  sample = Uint8Array.from(data, (c) => c.charCodeAt(0)).buffer
$("asset").remove()
function start() {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.NeutralToneMapping
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(27, 1, 0.01, 500)
  const env = new RoomEnvironment(),
    pmrem = new T.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(env, 0.035).texture
  scene.environmentIntensity = 0.35
  env.dispose()
  pmrem.dispose()
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.1
  controls.enablePan = false
  controls.maxPolarAngle = Math.PI * 0.53
  const hemi = new T.HemisphereLight(0xfffdf4, 0xbccad4, 1.24)
  const key = new T.DirectionalLight(0xfff4df, 2.55),
    edge = new T.DirectionalLight(0xf2faff, 1.8)
  key.castShadow = true
  key.shadow.mapSize.set(1536, 1536)
  scene.add(hemi, key, edge, key.target, edge.target)
  const shadow = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial({ opacity: 0.135 }))
  shadow.receiveShadow = true
  shadow.rotation.x = -Math.PI / 2
  scene.add(shadow)
  const clay = new T.MeshStandardMaterial({ color: 0xe8e2d7, roughness: 0.62 })
  const wire = new T.MeshBasicMaterial({ color: 0x285049, wireframe: true })
  const manager = new T.LoadingManager()
  manager.setURLModifier((url) => {
    if (!/^(blob:|data:)/.test(url)) throw new Error("Use a self-contained GLB with embedded assets.")
    return url
  })
  const loader = new GLTFLoader(manager)
  const fps = 24,
    center = new T.Vector3()
  let dirty = true
  controls.addEventListener("change", () => {
    dirty = true
  })
  let radius = 2.2,
    root,
    mixer,
    action,
    duration = 0,
    time = 0,
    playing = false,
    downloadUrl,
    style = "material",
    generation = 0
  const originals = new Map()
  function setStyle(mode) {
    style = mode
    dirty = true
    for (const [mesh, mat] of originals)
      mesh.material = mode === "material" ? mat : mode === "clay" ? clay : wire
    shadow.visible = mode !== "wire"
    document
      .querySelectorAll("[data-style]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.style === mode)))
  }
  function home() {
    const v = new T.Vector3(0.39, 0.35, 1).normalize()
    const height = radius * Math.max(2.82, 2.4 / camera.aspect)
    const d = height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)))
    controls.target.copy(center)
    camera.position.copy(center).addScaledVector(v, d)
    camera.near = radius / 100
    camera.far = d * 20
    camera.updateProjectionMatrix()
    controls.minDistance = radius * 0.55
    controls.maxDistance = d * 5
    camera.lookAt(center)
    controls.update()
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    dirty = true
    camera.aspect = w / h
    renderer.setSize(w, h, false)
    home()
  }
  function run(value) {
    playing = !!(value && duration)
    play.setAttribute("aria-label", playing ? "Pause" : "Play")
    play.title = (playing ? "Pause" : "Play") + " (space)"
    play.querySelector("path").setAttribute("d", playing ? "M5 4h5v16H5zm9 0h5v16h-5z" : "M6 3v18l15-9z")
  }
  function seek(seconds) {
    dirty = true
    time = Math.max(0, Math.min(duration, seconds))
    if (action) {
      action.paused = false
      action.enabled = true
      mixer.setTime(time)
    }
    const f = Math.min(Number(scrub.max), Math.round(time * fps) + 1)
    if (scrub.value !== String(f) || $("frame").dataset.last !== scrub.max) {
      scrub.value = String(f)
      $("frame").dataset.last = scrub.max
      $("frame").innerHTML = String(f).padStart(scrub.max.length, "0") + " <span>/ " + scrub.max + "</span>"
      scrub.style.setProperty("--position", (100 * (f - 1)) / Math.max(1, Number(scrub.max) - 1) + "%")
    }
  }
  function dispose(old) {
    if (!old) return
    scene.remove(old)
    const textures = new Set(),
      materials = new Set()
    for (const [mesh, m] of originals) {
      mesh.geometry.dispose()
      for (const mat of Array.isArray(m) ? m : [m]) materials.add(mat)
    }
    for (const mat of materials) {
      for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value)
      mat.dispose()
    }
    for (const t of textures) t.dispose()
    originals.clear()
  }
  async function load(bytes, name, example = false) {
    const job = ++generation
    status.textContent = "Loading scene…"
    status.hidden = false
    try {
      const view = new DataView(bytes)
      if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2)
        throw new Error("Choose a binary glTF 2.0 file.")
      const gltf = await loader.parseAsync(bytes, "")
      if (job !== generation) return
      const next = gltf.scene
      example ||= !!(
        next.getObjectByName("Helmet") &&
        next.getObjectByName("Chassis") &&
        next.getObjectByName("Landing_circle")
      )
      next.updateMatrixWorld(true)
      let triangleCount = 0
      const meshes = new Map()
      next.traverse((o) => {
        if (o.isLight || (example && o.name === "Backdrop")) o.visible = false
        if (!o.isMesh || !o.visible) return
        o.castShadow = true
        o.receiveShadow = true
        meshes.set(o, o.material)
        triangleCount += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
      })
      if (!meshes.size) throw new Error("Choose a GLB containing a mesh.")
      const bounds = new T.Box3()
      for (const m of meshes.keys()) bounds.expandByObject(m)
      dispose(root)
      root = next
      scene.add(root)
      for (const [m, mat] of meshes) originals.set(m, mat)
      bounds.getCenter(center)
      radius = Math.max(0.001, bounds.getSize(new T.Vector3()).length() / 2)
      if (example) {
        center.set(0.06, 1.69, 0)
        radius = 2.15
      }
      shadow.position.set(center.x, bounds.min.y - 0.001 * radius, center.z)
      shadow.scale.setScalar(radius * 24)
      for (const light of [key, edge]) light.target.position.copy(center)
      key.position.copy(center).addScaledVector(new T.Vector3(-1.35, 2.9, 1.95), radius)
      edge.position.copy(center).addScaledVector(new T.Vector3(1.5, 0.8, -1.7), radius)
      const extent = radius * 1.8
      Object.assign(key.shadow.camera, {
        left: -extent,
        right: extent,
        top: extent,
        bottom: -extent,
        near: 0.01 * radius,
        far: radius * 9,
      })
      key.shadow.camera.updateProjectionMatrix()
      key.shadow.normalBias = 0.003 * radius
      key.shadow.bias = -0.00025
      key.shadow.radius = 5
      setStyle(style)
      resize()
      mixer = new T.AnimationMixer(next)
      const clip = gltf.animations[0]
      duration = clip?.duration ?? 0
      action = duration ? mixer.clipAction(clip) : null
      if (action) {
        action.setLoop(T.LoopOnce, 1)
        action.clampWhenFinished = true
        action.play()
      }
      scrub.max = String(Math.max(1, Math.round(duration * fps) + 1))
      for (const el of sliderButtons) el.disabled = !duration
      seek(0)
      run(!!duration && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      $("name").textContent = name
      $("stats").innerHTML =
        meshes.size +
        " " +
        (meshes.size === 1 ? "mesh" : "meshes") +
        "<i></i>" +
        Math.round(triangleCount).toLocaleString("en-US") +
        " triangles"
      $("fps").textContent = duration ? "24 fps" : "Still"
      if (downloadUrl) URL.revokeObjectURL(downloadUrl)
      downloadUrl = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }))
      $("download").href = downloadUrl
      $("download").download = name
      status.hidden = true
    } catch (error) {
      if (job !== generation) return
      status.textContent = error.message
      setTimeout(() => {
        if (root && job === generation) status.hidden = true
      }, 3500)
    }
  }
  $("open").onclick = () => $("file").click()
  $("file").onchange = async (event) => {
    const file = event.target.files[0]
    if (file) await load(await file.arrayBuffer(), file.name)
    event.target.value = ""
  }
  $("home").onclick = home
  $("expand").onclick = async () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  if (!document.fullscreenEnabled) $("expand").hidden = true
  document.querySelectorAll("[data-style]").forEach((b) => (b.onclick = () => setStyle(b.dataset.style)))
  play.onclick = () => run(!playing)
  scrub.oninput = () => {
    run(false)
    seek((Number(scrub.value) - 1) / fps)
  }
  const step = (k) => {
    run(false)
    seek((Math.round(time * fps) + k) / fps)
  }
  $("back").onclick = () => step(-1)
  $("next").onclick = () => step(1)
  window.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.matches("button,input,a")) return
    if (e.key === " ") {
      e.preventDefault()
      run(!playing)
    }
    if (e.key === "ArrowLeft") step(-1)
    if (e.key === "ArrowRight") step(1)
    if (e.key.toLowerCase() === "r") home()
  })
  new ResizeObserver(resize).observe(canvas)
  let last = performance.now()
  renderer.setAnimationLoop((now) => {
    if (playing) seek((time + Math.min(0.1, Math.max(0, now - last) / 1000)) % duration)
    last = now
    controls.update()
    if (dirty) {
      renderer.render(scene, camera)
      dirty = false
    }
  })
  load(sample, "Robot.glb", true)
}
try {
  start()
} catch (error) {
  status.textContent = "WebGL 2 is required. " + error.message
}

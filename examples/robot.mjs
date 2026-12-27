import {
  Scene,
  box,
  plane,
  cylinder,
  uvSphere,
  torus,
  lathe,
  lookAt,
  rgb,
  mul,
  sub,
  add,
} from "blender-typescript"

// The head, antenna and gripper pivot in their own local coordinates.
export function makeRobot() {
  const s = new Scene({
    width: 960,
    height: 720,
    start: 1,
    end: 49,
    fps: 24,
    background: rgb("#92bbcf"),
    ambient: 0.26,
  })
  const paint = (name, color, roughness = 0.45, metallic = 0.05, glow = 0) =>
    s.addMaterial(name, { color: rgb(color), roughness, metallic, emission: mul(rgb(color), glow) })
  const orange = paint("Saffron", "#ff781c", 0.34, 0.12)
  const porcelain = paint("Porcelain", "#fff0cf", 0.32, 0.06)
  const graphite = paint("Graphite", "#243345", 0.4, 0.5)
  const rubber = paint("Rubber", "#162432", 0.64, 0)
  const metal = paint("Nickel", "#b6c7c7", 0.3, 0.72)
  const glass = paint("Glass", "#0e2232", 0.26, 0.35)
  const green = paint("Sea glass", "#38c8bd", 0.31, 0.21)
  const led = paint("Display", "#a4ffe8", 0.27, 0, 1.5)
  const light = paint("Beacon", "#ff3924", 0.34, 0.12, 0.65)
  const floor = paint("Cyclorama", "#549298", 0.82, 0)
  const half = Math.PI / 2
  const mesh = (name, geo, material, location, parent, rotation) =>
    s.addMesh(name, geo, { location, material, parent, rotation })
  const block = (name, dims, r, mat, p, parent, rot) => mesh(name, box(dims, r, 4), mat, p, parent, rot)
  const ball = (name, r, mat, p, parent) => mesh(name, uvSphere(r, 24, 12), mat, p, parent)
  const tube = (name, r, len, mat, p, parent, rot) => mesh(name, cylinder(r, len, 64), mat, p, parent, rot)
  const rod = (name, r, mat, a, b, parent) =>
    tube(name, r, Math.hypot(...sub(a, b)), mat, mul(add(a, b), 0.5), parent, lookAt(a, b))
  const ring = (name, r, t, mat, p, parent, rot) => mesh(name, torus(r, t, 64, 10), mat, p, parent, rot)

  mesh("Backdrop", plane(200), floor, [0, 0, 0])
  const plinth = [
    [0, -0.1],
    [1.87, -0.1],
    [1.92, -0.09],
    [1.95, -0.05],
    [1.95, 0.05],
    [1.92, 0.09],
    [1.87, 0.1],
    [0, 0.1],
  ]
  mesh("Pedestal", lathe(plinth, 112), graphite, [0, 0, 0.12])
  tube("Inlay", 1.81, 0.035, porcelain, [0, 0, 0.23])
  ring("Trim", 1.937, 0.022, orange, [0, 0, 0.18])
  ring("Landing circle", 1.51, 0.012, green, [0, 0, 0.246])
  for (let i = 0; i < 40; i++) {
    const t = (i * Math.PI) / 20
    block(
      "Tick " + i,
      [0.024, i % 5 ? 0.055 : 0.12, 0.009],
      0,
      i % 5 ? graphite : orange,
      [1.66 * Math.sin(t), -1.66 * Math.cos(t), 0.249],
      undefined,
      [0, 0, t],
    )
  }

  s.addEmpty("Chassis", { location: [0, 0, 1.51] })
  for (const [label, d] of [
    ["Left", -1],
    ["Right", 1],
  ]) {
    const x = d * 0.38
    block(label + " tread", [0.61, 0.88, 0.18], 0.08, rubber, [x, -0.09, 0.345])
    block(label + " boot", [0.64, 0.89, 0.34], 0.15, porcelain, [x, -0.09, 0.51])
    block(label + " toe", [0.41, 0.055, 0.095], 0.027, orange, [x, -0.526, 0.5])
    tube(label + " ankle", 0.205, 0.43, graphite, [x, 0, 0.78])
    for (let i = 0; i < 3; i++) ring(label + " rib " + i, 0.205, 0.025, metal, [x, 0, 0.74 + i * 0.074])
    ball(label + " shoulder", 0.231, graphite, [0.7 * d, 0, 0.16], "Chassis")
  }
  block("Belly", [1.33, 0.85, 1.03], 0.27, porcelain, [0, 0, 0], "Chassis")
  block("Control panel", [0.91, 0.09, 0.46], 0.044, graphite, [0, -0.42, 0.01], "Chassis")
  block("Charge meter", [0.3, 0.05, 0.28], 0.024, green, [-0.214, -0.477, 0.01], "Chassis")
  for (let i = 0; i < 3; i++)
    block(
      "Bar " + i,
      [0.043, 0.025, 0.075 + 0.045 * i],
      0.011,
      led,
      [-0.29 + i * 0.076, -0.502, -0.05 + 0.0225 * i],
      "Chassis",
    )
  for (let i = 0; i < 4; i++)
    block("Speaker " + i, [0.048, 0.045, 0.21], 0.021, metal, [0.065 + i * 0.081, -0.47, 0.015], "Chassis")
  tube("Neck", 0.32, 0.33, graphite, [0, 0, 0.601], "Chassis")
  ring("Collar", 0.354, 0.052, orange, [0, 0, 0.514], "Chassis")
  s.addEmpty("Head", { location: [0, 0, 1.262], parent: "Chassis" })
  block("Helmet", [1.98, 1.32, 1.34], 0.38, orange, [0, 0, 0], "Head")
  block("Rim", [1.77, 0.41, 1.087], 0.204, porcelain, [0, -0.492, -0.015], "Head")
  block("Visor", [1.635, 0.4, 0.965], 0.197, graphite, [0, -0.541, -0.015], "Head")
  block("Screen", [1.53, 0.39, 0.87], 0.192, glass, [0, -0.567, -0.015], "Head")
  for (const d of [-1, 1]) {
    tube("Earpiece " + d, 0.386, 0.18, graphite, [0.972 * d, 0, -0.02], "Head", [0, half, 0])
    tube("Cap " + d, 0.317, 0.135, porcelain, [1.078 * d, 0, -0.02], "Head", [0, half, 0])
    ring("Earpiece trim " + d, 0.213, 0.028, metal, [1.149 * d, 0, -0.02], "Head", [0, half, 0])
    tube("Hub " + d, 0.138, 0.035, green, [1.149 * d, 0, -0.02], "Head", [0, half, 0])
    const name = "Eye " + d
    block(name, [0.165, 0.09, 0.31], 0.045, led, [d * 0.315, -0.758, 0.051], "Head")
    for (const [f, z] of [
      [1, 1],
      [29, 1],
      [31, 0.12],
      [33, 1],
      [49, 1],
    ])
      s.keyframe(name, "scale", f, [1, 1, z])
  }
  for (let i = 0; i < 8; i++) {
    const mouth = (u) => [0.153 * Math.sin(u), -0.77, -0.094 - 0.112 * Math.cos(u)]
    rod("Smile " + i, 0.023, led, mouth(-1 + i * 0.25), mouth(-1 + (i + 1) * 0.25), "Head")
  }
  tube("Aerial base", 0.119, 0.115, graphite, [0.5, 0.05, 0.692], "Head")
  rod("Aerial", 0.037, metal, [0.5, 0.05, 0.71], [0.566, 0.05, 1.04], "Head")
  ball("Signal", 0.124, light, [0.566, 0.05, 1.064], "Head")
  for (const [f, a] of [
    [1, 0.085],
    [13, -0.24],
    [25, 0.2],
    [37, 0.3],
    [49, 0.085],
  ])
    s.keyframe("Head", "rotation", f, [0.025, -0.05, a])
  for (const [label, d] of [
    ["Rest", -1],
    ["Wave", 1],
  ]) {
    const elbow = [1.125 * d, -0.087, d < 0 ? -0.273 : -0.061]
    rod(label + " piston", 0.157, metal, [0.755 * d, 0, 0.134], elbow, "Chassis")
    ball(label + " hinge", 0.195, graphite, elbow, "Chassis")
    s.addEmpty(label, { parent: "Chassis", location: elbow, rotation: [0, d < 0 ? -2.88 : 0.48, 0] })
    tube(label + " sleeve", 0.169, 0.45, orange, [0, 0, 0.293], label)
    ring(label + " seal", 0.157, 0.037, graphite, [0, 0, 0.501], label)
    tube(label + " wrist", 0.119, 0.206, metal, [0, 0, 0.568], label)
    block(label + " palm", [0.405, 0.295, 0.276], 0.093, porcelain, [0, 0, 0.708], label)
    for (let i = -1; i <= 1; i++)
      block(
        label + " finger " + i,
        [0.113, 0.18, 0.284 - Math.abs(i) * 0.04],
        0.052,
        porcelain,
        [i * 0.155, -0.005, 0.924],
        label,
        [0, i * 0.21, 0],
      )
    block(label + " thumb", [0.173, 0.161, 0.24], 0.066, orange, [-d * 0.177, -0.076, 0.791], label, [
      0,
      -0.84 * d,
      0,
    ])
  }
  for (const [f, angle] of [
    [1, 0.54],
    [9, 0.144],
    [17, 0.697],
    [25, 0.172],
    [33, 0.66],
    [41, 0.132],
    [49, 0.54],
  ])
    s.keyframe("Wave", "rotation", f, [0.12, angle, 0])
  const eye = [4.6, -11.5, 5.8],
    aim = [0.075, 0, 1.73]
  s.addCamera("Camera", { location: eye, rotation: lookAt(eye, aim), lens: 63 })
  for (const [name, location, energy, size, color] of [
    ["Key", [-3.9, -4.8, 8.1], 395, 4.3, "#fff1db"],
    ["Fill", [5, -2, 5.5], 225, 4, "#ccecff"],
    ["Edge", [0.8, 3.7, 6.2], 435, 3.5, "#ffe7bc"],
  ]) {
    s.addLight(name, {
      kind: "area",
      location,
      rotation: lookAt(location, aim),
      energy,
      color: rgb(color),
      size,
    })
  }
  return s
}

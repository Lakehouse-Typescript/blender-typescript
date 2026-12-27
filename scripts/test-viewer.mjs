import { strict as assert } from "node:assert"
import { existsSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"
import { Scene, cube, writeGLB } from "blender-typescript"

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_BIN ??
    [chromium.executablePath(), "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p)),
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1160, height: 800 },
    reducedMotion: "reduce",
    offline: true,
  })
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push("Network request " + r.url())
  })
  await page.goto(pathToFileURL("build/studio/viewer.html").href)
  const byName = (name) => page.getByRole("button", { name, exact: true })
  const stats = page.locator("#stats"),
    range = page.getByRole("slider")
  await page.locator("#status").waitFor({ state: "hidden", timeout: 20000 })
  assert.match(await stats.innerText(), /117 meshes/)
  assert.equal(await range.inputValue(), "1")
  await byName("Next frame").click()
  assert.equal(await range.inputValue(), "2")
  await byName("Previous frame").click()
  assert.equal(await range.inputValue(), "1")
  await byName("Play").click()
  await page.waitForFunction(() => Number(document.querySelector("#scrub").value) > 2)
  await byName("Pause").click()
  await range.press("End")
  assert.equal(await range.inputValue(), "49")
  await range.press("Home")
  const canvas = page.locator("canvas")
  const material = await canvas.screenshot()
  for (const name of ["Clay", "Wireframe", "Material"]) {
    const button = byName(name)
    await button.click()
    assert.equal(await button.getAttribute("aria-pressed"), "true")
    if (name !== "Material") assert.notDeepEqual(await canvas.screenshot(), material)
  }
  await page.mouse.move(530, 340)
  await page.mouse.down()
  await page.mouse.move(690, 395, { steps: 6 })
  await page.mouse.up()
  assert.notDeepEqual(await canvas.screenshot(), material)
  await byName("Reset view").click()
  await page.setViewportSize({ width: 375, height: 720 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  const styles = await page.locator("#styles").boundingBox(),
    tools = await page.locator(".tools").boundingBox()
  assert.ok(styles.x + styles.width < tools.x)
  const scene = new Scene()
  scene.addMesh("Cube", cube())
  const bytes = Buffer.from(writeGLB(scene))
  const input = page.locator("#file")
  await input.setInputFiles({ name: "Cube.glb", mimeType: "model/gltf-binary", buffer: bytes })
  await page.getByText("1 mesh", { exact: false }).waitFor()
  assert.equal(await byName("Play").isDisabled(), true)
  assert.match(await stats.innerText(), /12 triangles/)
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download GLB" }).click(),
  ])
  assert.deepEqual(readFileSync(await download.path()), bytes)
  await input.setInputFiles({ name: "bad.glb", mimeType: "model/gltf-binary", buffer: Buffer.from("bad") })
  await page.getByText("Choose a binary glTF 2.0 file.").waitFor()
  assert.deepEqual(errors, [])
  console.log(
    "Verified offline desktop and mobile layouts, playback, scrubbing, orbit, shading, import and byte-identical download.",
  )
} finally {
  await browser.close()
}

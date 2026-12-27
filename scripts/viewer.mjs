import { build } from "esbuild"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { writeGLB } from "blender-typescript"
import { makeRobot } from "../examples/robot.mjs"

const model = Buffer.from(writeGLB(makeRobot())).toString("base64")
const font = await readFile(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "base64",
)
const licenses = await Promise.all(
  ["three", "@fontsource-variable/inter"].map((p) => readFile("node_modules/" + p + "/LICENSE", "utf8")),
)
const bundle = await build({
  entryPoints: ["viewer/main.js"],
  bundle: true,
  format: "iife",
  platform: "browser",
  write: false,
  minify: true,
  legalComments: "inline",
})
const template = await readFile("viewer/index.html", "utf8")
for (const key of ["{{MODEL}}", "{{FONT}}", "{{LICENSES}}", "/* VIEWER_BUNDLE */"]) {
  if (!template.includes(key)) throw new Error("Missing viewer template entry " + key)
}
const html = template
  .replace("{{FONT}}", () => font)
  .replace("{{MODEL}}", () => model)
  .replace("{{LICENSES}}", () => licenses.join("\n"))
  .replace("/* VIEWER_BUNDLE */", () => bundle.outputFiles[0].text.replaceAll("</script", "<\\/script"))
await mkdir("build/studio", { recursive: true })
await writeFile("build/studio/viewer.html", html)
console.log("Open build/studio/viewer.html in a browser.")

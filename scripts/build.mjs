import { copyFileSync, chmodSync } from "node:fs"
copyFileSync("src/bridge.py", "dist/bridge.py")
chmodSync("dist/cli.js", 0o755)

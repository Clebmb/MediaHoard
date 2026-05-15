import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const staticDir = path.join(projectRoot, ".next", "static");
const publicDir = path.join(projectRoot, "public");
const tauriResourceDir = path.join(projectRoot, "src-tauri", "resources");
const runtimeDir = path.join(tauriResourceDir, "runtime");
const serverDir = path.join(tauriResourceDir, "server");
const mpvResourceDir = path.join(tauriResourceDir, "mpv");

const copyDir = async (source, destination) => {
  await fs.mkdir(destination, { recursive: true });
  const entries = await fs.readdir(source, { withFileTypes: true });

  for (const entry of entries) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);

    if (entry.isDirectory()) {
      await copyDir(sourcePath, destinationPath);
      continue;
    }

    await fs.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.copyFile(sourcePath, destinationPath);
  }
};

const ensureExists = async (targetPath, label) => {
  try {
    await fs.access(targetPath);
  } catch {
    throw new Error(`${label} not found at ${targetPath}. Run npm run build first.`);
  }
};

const main = async () => {
  await ensureExists(standaloneDir, "Next standalone output");

  const mpvTempDir = path.join(projectRoot, ".next", "mediahoard-tauri-mpv-resources");
  await fs.rm(mpvTempDir, { recursive: true, force: true });
  try {
    await copyDir(mpvResourceDir, mpvTempDir);
  } catch {}

  await fs.rm(tauriResourceDir, { recursive: true, force: true });
  await fs.mkdir(runtimeDir, { recursive: true });
  await fs.mkdir(serverDir, { recursive: true });

  await copyDir(standaloneDir, serverDir);

  try {
    await copyDir(staticDir, path.join(serverDir, ".next", "static"));
  } catch {}

  try {
    await copyDir(publicDir, path.join(serverDir, "public"));
  } catch {}

  try {
    await copyDir(mpvTempDir, mpvResourceDir);
  } catch {}
  await fs.rm(mpvTempDir, { recursive: true, force: true });

  const ffmpegPackageDir = path.join(projectRoot, "node_modules", "ffmpeg-static");
  const ffprobePackageDir = path.join(projectRoot, "node_modules", "ffprobe-static");
  await copyDir(ffmpegPackageDir, path.join(serverDir, "node_modules", "ffmpeg-static"));
  await copyDir(ffprobePackageDir, path.join(serverDir, "node_modules", "ffprobe-static"));

  const nodeSource = process.execPath;
  const nodeTarget = path.join(runtimeDir, process.platform === "win32" ? "node.exe" : "node");
  await fs.copyFile(nodeSource, nodeTarget);

  const marker = {
    preparedAt: new Date().toISOString(),
    nodeSource,
    standaloneDir,
  };
  await fs.writeFile(path.join(tauriResourceDir, "runtime.json"), JSON.stringify(marker, null, 2));
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

// 빌드 후 Electron 바이너리에 보안 Fuse 적용 (afterPack hook)
const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");
const path = require("path");

module.exports = async function afterPack(context) {
  const { appOutDir, packager } = context;
  const platform = packager.platform.nodeName;

  let binaryName;
  if (platform === "win32") {
    binaryName = "Tikke.exe";
  } else if (platform === "darwin") {
    binaryName = path.join("Tikke.app", "Contents", "MacOS", "Tikke");
  } else {
    binaryName = "tikke";
  }

  const binaryPath = path.join(appOutDir, binaryName);

  console.log(`[fuses] Applying to: ${binaryPath}`);

  await flipFuses(binaryPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    // EnableEmbeddedAsarIntegrityValidation: electron-builder가 asar 해시를 바이너리에
    // 임베딩해야 동작함. 로컬 dist:win 테스트 후 정상 확인되면 true로 변경할 것.
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  console.log("[fuses] Applied: RunAsNode=off, Inspect=off, AsarIntegrity=off(대기), OnlyFromAsar=on");
};

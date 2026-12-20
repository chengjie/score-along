# ScoreAlong（循谱）· Mac 发布和更新

公开版从 **1.0.0** 起使用独立版本线，面向 macOS 13 及以上的 Apple Silicon Mac。仓库提供源码、依赖锁文件、素材来源和更新验证公钥。默认构建使用轻量分析，不含可选 ONNX 模型权重。仓库不含更新私钥、Apple 签名凭证或个人练习资料。

## 首次使用与数据迁移

应用标识为 `org.scorealong.desktop`。首次安装请直接打开可信来源的 `ScoreAlong.app`。建议放在个人可写目录，保留文件名。构建输出目录会在下次构建时被重写。

ScoreAlong 使用独立的数据、备份和更新目录。从更名前的应用切换过来时，即使版本号相同，也需要手动迁移。请保留原应用，分开放置两个版本。

1. 在旧版「偏好设置 → 完整数据备份」选择「加密导出」并妥善保管口令。也可选择「导出完整备份」生成未加密的本地文件。完整备份包含入库曲谱、书签、偏好、手动保存的录音和自录音色，大小上限为 256 MB。
2. 在 ScoreAlong 的「偏好设置 → 完整数据备份」中点「选择完整备份」，选中刚导出的文件。使用加密文件时输入口令，再点「确认完整恢复」。
3. 核对曲库、录音和自录音色后再决定是否保留旧版。更新器会忽略旧名称的安装包。不要通过重命名应用、替换更新包或复制更新目录来迁移数据。

## 本机更新

在访达按 ⇧⌘G，打开 `~/Library/Application Support/org.scorealong.desktop/Releases/`。将同一公开版的更新包与配套签名放在这里。例如，安装 1.0.0 后，下一次补丁更新可使用 `ScoreAlong-1.0.1-arm64.zip` 和 `ScoreAlong-1.0.1-arm64.zip.sig`。GitHub 自动生成的源码压缩包不能用于应用更新。

- 启动时只检查本机目录。默认在「偏好设置 → 本机更新」确认安装，也可以选择启动时自动安装。只考虑高于当前版本的三段数字版本，优先选择有配套签名的最高版本。若文件损坏，移走该对文件后重新检查。
- 安装程序在应用同级的私有临时目录验签，解压后核对应用标识、版本、程序名、架构和 macOS 代码签名，再运行启动自检。签名失败、自检超时或目录不可写时保留原应用。
- 安装通过同卷原子交换完成。启动命令失败时会尝试回退。若新版启动后出现问题，可在访达按 ⇧⌘. 显示隐藏目录，从应用旁的 `.ScoreAlong-previous-旧版本-时间戳` 取回原应用。回退前退出应用并移走对应更新包。回退程序不会回滚数据，升级前请先做完整备份。
- 构建选项 `SCOREALONG_UPDATE_HTTPS` 只用于显示预留地址。应用不会联网获取更新或上传用户资料。

## 从源码验证

在项目根目录执行以下命令。需要 Node.js 24 或更新版本、Rust、Xcode 命令行工具和用于界面测试的 Chromium。首次安装依赖时需要网络。已有 Chromium 时可以通过 `CHROME_PATH` 指定可执行文件，跳过安装浏览器这一步。

```bash
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:ui
npm run test:features
node scripts/worklet-smoke.mjs
npm run mac:build
bash scripts/verify-mac.sh
bash scripts/release.sh --check
```

本机构建使用临时签名。最后一条命令离线检查版本、应用标识、架构、代码签名、许可清单、权限文件及更新公钥。缺少私钥时会明确提示跳过配对检查。显式设置了 `SCOREALONG_UPDATE_KEY` 或存在默认私钥时，密钥必须可用且与公钥匹配。以上命令均不会执行 Apple 公证或发布到 GitHub。

## 维护更新签名

更新使用 RSA 3072 和 SHA-256，与 Apple 代码签名独立。应用编入 [更新公钥](src-tauri/update-public.pem)。发布方应将对应私钥单独保管并安全备份，用 `SCOREALONG_UPDATE_KEY` 指定私钥的绝对路径。脚本也兼容已被 Git 忽略的 `.release-keys/update.pem`。请勿将私钥提交到仓库或放入应用、发布目录和更新包。

独立维护分支时，先在 [Tauri 配置](src-tauri/tauri.conf.json) 使用自己的应用标识，界面中的备用目录会随配置更新。请同步修改相关文档。自行生成并保管独立密钥对，仅用新公钥替换 `src-tauri/update-public.pem`。首次发布前重新构建并验证。更换公钥后，旧客户端无法验证新密钥签发的更新，需要手动安装带新公钥的应用。

发布新版本时，先用 `node scripts/version.mjs X.Y.Z` 同步版本号，再重新构建并运行上述验证。不要复用已发布版本号。

### 验证更新流程

已有当前版本配套签名文件时，可直接指定其所在目录，无需提供更新私钥。

```bash
bash scripts/verify-update.sh /path/to/signed-release
```

持有匹配私钥的维护者可以不传目录，脚本会从当前本地构建生成临时 ZIP 和配套签名。

```bash
export SCOREALONG_UPDATE_KEY="/path/to/your/private-key.pem"
bash scripts/verify-update.sh
```

脚本只在独立的系统临时目录模拟从 0.0.0 升级到当前版本。测试会检查应用标识、篡改拒绝、模拟启动失败后的回退、正常升级、旧应用保留和重复安装拦截。不会选择历史构建、替换用户的应用或写入实际更新目录。这项检查验证更新机制，不能代替跨版本数据迁移测试。

签名覆盖 ZIP 的实际字节。若要给已准备好的当前版本更新包签名，可使用 `bash scripts/sign-update.sh /path/to/ScoreAlong-X.Y.Z-arm64.zip`，签名后不要重新压缩。

## Apple 公证和对外分发

公开版本应从不含本地权重的干净检出构建。先复核[第三方许可和素材来源](licenses/SOURCES.md)及生成的 `licenses/ThirdParty.txt`，尤其是待复核条目。请勿将本机增强版当作公开版分发。

只有发布方明确决定向 Apple 上传应用进行公证时，才执行 `bash scripts/release.sh --submit`。此步骤需要匹配的更新私钥、Developer ID Application 身份和已保存在钥匙串的 notarytool 凭证。用 `APPLE_IDENTITY` 和 `NOTARY_PROFILE` 指定身份全名与凭证配置名。

提交脚本检查原应用与待提交副本，发现 ONNX 文件或模型目录内额外资源时会中止。通过检查后，脚本启用 Hardened Runtime，保留音频输入权限，签名并向 Apple 提交公证。公证通过后附票并检查 Gatekeeper，再打包并生成更新签名。输出位于构建目录下独立的 `notary.*` 文件夹。脚本不会发布 GitHub Release。分发前请在干净的 Mac 上验证首次启动、麦克风授权、离线功能和本机更新。

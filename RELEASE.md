# ScoreAlong（循谱）· Mac 发布和更新

公开版从 **1.0.0** 起使用独立版本线。**1.0.9 起**，Apple Silicon 和 Intel Mac 各有独立安装包，都要求 macOS 13 或更高版本。1.0.8 及以前的公开安装包仅支持 Apple Silicon。默认构建使用轻量分析，不含可选 ONNX 模型权重。仓库不含更新私钥、Apple 签名凭证或个人练习资料。

在苹果菜单中打开「关于本机」。看到 Apple 芯片时下载 `arm64`，看到 Intel 处理器时下载 `x86_64`。[官网](https://chengjie.github.io/score-along/#get)在浏览器能明确报告架构时推荐对应安装包，也提供手动选择。最新正式版缺少对应文件时，请勿改装另一种架构。

## 首次使用与数据迁移

应用标识为 `org.scorealong.desktop`。首次安装请直接打开可信来源的 `ScoreAlong.app`。建议放在个人可写目录，保留文件名。构建输出目录会在下次构建时被重写。

ScoreAlong 使用独立的数据和备份目录。从更名前的应用切换过来时，即使版本号相同，也需要手动迁移。请保留原应用，分开放置两个版本。

1. 在旧版「偏好设置 → 完整数据备份」选择「加密导出」并妥善保管口令。也可选择「导出完整备份」生成未加密的本地文件。完整备份包含入库曲谱、书签、偏好、手动保存的录音和自录音色，大小上限为 256 MB。
2. 在 ScoreAlong 的「偏好设置 → 完整数据备份」中点「选择完整备份」，选中刚导出的文件。使用加密文件时输入口令，再点「确认完整恢复」。
3. 核对曲库、录音和自录音色后再决定是否保留旧版。重命名应用或替换安装包无法迁移数据。

## 软件更新

循谱启动时保持离线。在「偏好设置 → 软件更新」点「检查 GitHub 更新」后，应用通过 `/repos/chengjie/score-along/releases/latest` 查询 [GitHub Releases 上的最新正式版](https://github.com/chengjie/score-along/releases/latest)。检查和下载不会上传曲谱、录音或备份。应用包不包含模型，相同清单的独立模型可跨版本使用。

应用内安装要求版本标签为高于当前版本的 `vX.Y.Z`，并附带[同一架构的更新包和配套签名](#发布到-github-releases)。检查和确认安装时都按当前应用的编译目标选择附件。即使通过 Rosetta 运行 Intel 版，也只接受 `x86_64`。找不到匹配的 ZIP 或签名时，应用会提示查看发布页，不会改用另一种架构。点「确认安装并重启」后，循谱才会下载文件并显示进度。使用 1.0.6 或更早公开版的用户需先手动升级一次。

### 安装与回退

- 安装程序在应用同级的私有临时目录验签，解压后核对应用标识、版本、程序名、架构和 macOS 代码签名，再运行启动自检。签名失败、自检超时或目录不可写时保留原应用。
- 安装通过同卷原子交换完成。启动命令失败时会尝试回退。若新版启动后出现问题，请先退出应用，在访达按 ⇧⌘. 显示隐藏目录，从应用旁的 `.ScoreAlong-previous-旧版本-时间戳` 取回原应用。回退程序不会回滚数据，升级前请先做完整备份。

## 从源码验证

在项目根目录执行以下命令。需要 Node.js 24 或更新版本、Rust、Xcode 命令行工具和用于界面测试的 Chromium。首次安装依赖时需要网络。已有 Chromium 时可以通过 `CHROME_PATH` 指定可执行文件，跳过安装浏览器这一步。

```bash
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:ui
npm run test:features
node scripts/website-smoke.mjs
node scripts/worklet-smoke.mjs
npm run mac:build
bash scripts/verify-mac.sh
bash scripts/release.sh --check
```

日常 `npm run mac:build` 只构建 `arm64`。两种架构的开发包均保留本地符号，使用临时签名。最后一条命令离线检查版本、应用标识、单一架构、代码签名、许可清单、权限文件及更新公钥。缺少私钥时会明确提示跳过配对检查。显式设置了 `SCOREALONG_UPDATE_KEY` 或存在默认私钥时，密钥必须可用且与公钥匹配。以上命令均不会执行 Apple 公证或发布到 GitHub。

在 Apple Silicon 上准备 Intel 构建时，首次安装对应 Rust 目标。启动 Intel 应用和运行 Intel 升级测试需要 Rosetta。单独验证 Intel 版可执行以下命令。

```bash
rustup target add x86_64-apple-darwin
npm run mac:build:intel
SCOREALONG_ARCH=x86_64 bash scripts/verify-mac.sh
SCOREALONG_ARCH=x86_64 bash scripts/release.sh --check
```

两个架构的 [应用输出目录](docs/development.md#本地运行) 相互独立。两个包共享前端构建目录和第三方声明，请顺序执行构建。完整发布应在能运行两种架构的 Apple Silicon Mac 上进行。

## 符号和镜像

从 1.0.9 起，`--github` 和 `--submit` 对每个架构执行相同的打包步骤。

1. 构建带源码行号的应用和独立 dSYM。脚本核对架构、Mach-O UUID 和调试信息，并将完整符号包保存在仓库根目录的 `.release-symbols/vX.Y.Z/<架构>/<UUID>/score-along.dSYM`。同版本重建时按 UUID 区分，保留旧包。请私下备份该目录，清理本地未跟踪文件前先确认备份。不要提交或上传 dSYM。
2. 只在发布副本上执行 `strip -S -x`，保留运行所需的外部符号。清理后重新签名并复核 UUID、签名与启动。选择公证时，清理发生在 Developer ID 签名和提交公证之前。开发应用和归档符号保持原样。
3. 从同一个签名后的应用制作更新 ZIP 和安装镜像。先创建 UDZO 临时镜像，再用 `hdiutil convert -format ULMO` 转成 LZMA 压缩的 DMG，核对格式并校验最终镜像。不要把临时镜像或符号放进应用、更新包或发布附件目录。

改动打包流程后，在能运行两种架构的 Mac 上执行 `bash scripts/release.sh --verify-packaging`。命令在本地构建、归档、清理符号、临时签名并启动验证两个架构，生成测试 ZIP 和 DMG。测试包位于本次工作目录的 `test-only/`，测试符号位于同级 `symbols/`。该命令不用更新私钥，不执行公证、更新签名或模拟升级。正式发布仍须完成下方的更新验证。

### 用 dSYM 定位崩溃

从崩溃报告的 Binary Images 找到 `score-along` 的架构、UUID 和加载地址，选择相同版本、架构和 UUID 的符号包。用 `xcrun dwarfdump --uuid` 复核，随后用 `atos` 将崩溃帧的指令地址还原到源码位置。下列变量须按报告填写，地址使用十六进制。

```bash
symbols=".release-symbols/v$version/$arch/$uuid/score-along.dSYM"
xcrun dwarfdump --uuid "$symbols"
xcrun atos -arch "$arch" -o "$symbols"/Contents/Resources/DWARF/* -l "$load_address" "$frame_address"
```

## 维护更新签名

更新使用 RSA 3072 和 SHA-256，与 Apple 代码签名独立。应用编入 [更新公钥](src-tauri/update-public.pem)。发布方应将对应私钥单独保管并安全备份，用 `SCOREALONG_UPDATE_KEY` 指定私钥的绝对路径。脚本也兼容已被 Git 忽略的 `.release-keys/update.pem`。请勿将私钥提交到仓库或放入应用、发布目录和更新包。

独立维护分支时，先在 [Tauri 配置](src-tauri/tauri.conf.json) 使用自己的应用标识，将更新检查、下载和发布页指向自己的仓库，同步修改相关文档。自行生成并保管独立密钥对，仅用新公钥替换 `src-tauri/update-public.pem`。首次发布前重新构建并验证。更换公钥后，旧客户端无法验证新密钥签发的更新，需要手动安装带新公钥的应用。

发布新版本时，先用 `node scripts/version.mjs X.Y.Z` 同步版本号，再重新构建并运行上述验证。不要复用已发布版本号。

### 验证更新流程

维护者可使用 `scripts/verify-update.sh` 在隔离环境中模拟升级。已有当前版本的 ZIP 和配套签名时，可直接指定其所在目录，无需提供更新私钥。

```bash
bash scripts/verify-update.sh /path/to/signed-release
SCOREALONG_ARCH=x86_64 bash scripts/verify-update.sh /path/to/signed-release
```

持有匹配私钥的维护者可以不传目录，脚本会从当前本地构建生成临时 ZIP 和配套签名。

```bash
export SCOREALONG_UPDATE_KEY="/path/to/your/private-key.pem"
bash scripts/verify-update.sh
SCOREALONG_ARCH=x86_64 bash scripts/verify-update.sh
```

脚本使用所选架构的本地应用和 Rust 测试程序，只在系统临时目录模拟从 0.0.0 升级到当前版本。测试会检查应用标识、架构、篡改拒绝、模拟启动失败后的回退、正常升级、旧应用保留和重复安装拦截。脚本不会替换用户的应用。GitHub 下载和跨版本数据迁移需另行验证。

签名覆盖 ZIP 的实际字节。若需单独签名，可运行 `bash scripts/sign-update.sh /path/to/ScoreAlong-X.Y.Z-arm64.zip` 或对 Intel 包传入 `ScoreAlong-X.Y.Z-x86_64.zip`。脚本会核对文件名、应用版本和主程序架构。签名后不要重新压缩或交换两个包的签名。

## Apple 公证和对外分发

公开版本应从不含本地权重的干净检出构建。先复核[第三方许可和素材来源](licenses/SOURCES.md)及生成的 `licenses/ThirdParty.txt`，尤其是待复核条目。请勿将本机增强版当作公开版分发。

只有发布方明确决定向 Apple 上传两种架构的应用进行公证时，才用 `bash scripts/release.sh --submit` 代替下方的 `npm run mac:release`。此步骤需要匹配的更新私钥、Developer ID Application 身份和已保存在钥匙串的 notarytool 凭证。用 `APPLE_IDENTITY` 和 `NOTARY_PROFILE` 指定身份全名与凭证配置名。

提交脚本检查原应用与待提交副本，发现 ONNX 文件或模型目录内额外资源时会中止。通过检查后，脚本启用 Hardened Runtime，保留音频输入权限，签名并向 Apple 提交公证。公证通过后附票并检查 Gatekeeper，再用同一份已公证应用生成该架构的 DMG 和更新 ZIP。脚本不会发布 GitHub Release。分发前请在干净的 Mac 上验证首次启动、麦克风授权和离线功能。

### 发布到 GitHub Releases

在已验证的 `vX.Y.Z` 标签对应提交上，确认工作区干净、版本一致、已安装两个 Rust 目标并已配置匹配的更新私钥。执行一次以下命令。

```bash
npm run mac:release
```

该命令调用 `bash scripts/release.sh --github`，在本机依次构建 arm64 和 x86_64。每种架构从同一份已验证的应用生成 DMG 和 ZIP，签名后逐一验签并[模拟升级](#验证更新流程)，另检查磁盘映像完整性。任一步失败都应暂停发布。成功时脚本输出 SHA-256 摘要和本次独立的 `release-vX.Y.Z.*/github-vX.Y.Z/` 目录，不会上传文件或调用 Apple 公证服务。

在 [GitHub Releases](https://github.com/chengjie/score-along/releases) 为同一个标签创建正式版，仅附上上述目录中的六个文件。核对文件名、版本、摘要及两个 DMG 内的应用架构，确认齐全后再发布为最新正式版。

| 芯片 | 安装包 | 在线更新包 | 更新签名 |
| --- | --- | --- | --- |
| Apple Silicon | `ScoreAlong-X.Y.Z-arm64.dmg` | `ScoreAlong-X.Y.Z-arm64.zip` | `ScoreAlong-X.Y.Z-arm64.zip.sig` |
| Intel | `ScoreAlong-X.Y.Z-x86_64.dmg` | `ScoreAlong-X.Y.Z-x86_64.zip` | `ScoreAlong-X.Y.Z-x86_64.zip.sig` |

保持 arm64 附件的命名，以便 1.0.7 和 1.0.8 客户端继续更新。仅推送标签、保留草稿或发布预发布版都不会提供应用更新。不要上传更新私钥、公证中间文件或整个构建目录。

发布后，检查官网推荐和手动选择是否指向正确的两个 DMG。分别用支持 GitHub 更新的同架构旧版副本检查下载、验签、重启、架构、旧版保留及再次检查时的「当前已是最新版本」提示。1.0.9 首次发布 Intel 版时无同架构旧版，改验全新安装和启动，仍需完成发布前的 Intel 模拟升级。

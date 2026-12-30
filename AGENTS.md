# ScoreAlong（循谱） 工程约定

先读 README.md、[开发与贡献规范](CONTRIBUTING.md)、docs/development.md 和 licenses/SOURCES.md。开发与测试仅使用本项目和隔离的模拟数据。

## Git 协作

- **一个目录。** 始终在 `score-along/` 内切换分支，不新建临时开发目录或额外的 Git 工作树。开始前用 `git status -sb`、`git remote -v` 核对分支和远程，更新远程引用并比较 `HEAD...origin/main`。保留已有修改，避免跨版本混入。
- **一个版本一个分支。** 每批开发共用 `release/X.Y.Z`，例如 `release/1.0.1`。先查本地和远程，已有分支就继续使用。仅在新版本开始时从最新的 `origin/main` 创建版本分支。同一版本新增任务不另开分支。
- **一个问题一次提交。** 按路径或差异块暂存，检查 `git diff --cached --check` 和 `git diff --cached`。提交标题用 `类型(范围): 动作和结果`，例如 `fix(notation): 修复跨行延音线断开`。
- **一个版本一个主线 PR。** 本批开发完成后，在版本分支运行 `node scripts/version.mjs X.Y.Z`，按 [RELEASE.md](RELEASE.md) 验证后单独提交版本文件。推送版本分支，向 `chengjie/score-along:main` 提一个汇总 PR，后续修改更新同一 PR。最新的 `verify`、`browser` 均通过且评审意见已解决后，默认 Squash and merge。不要直接推送主线。
- **一个版本一个标签。** 合并后在同一目录切回 `main` 并快进同步。确认该版主线合并提交通过检查后，在该提交上创建并推送带注释的 `vX.Y.Z` 标签。核对标签及分支提交后，清理本地和远程版本分支。不要移动或覆盖已发布标签。
- 提交、推送、合并、打标签、清理分支和发布按本次任务的授权范围执行。交付时说明验证结果、未验证项、提交和推送状态，以及仍留在本地的改动。

## 正式版发布

- 每次发布 GitHub 正式版时，必须在同一个 `vX.Y.Z` Release 中提供同一构建的 DMG 安装包、在线升级包 `ScoreAlong-X.Y.Z-arm64.zip` 和该 ZIP 的配套签名 `ScoreAlong-X.Y.Z-arm64.zip.sig`。文件名中的版本号须与标签一致。
- 发布前按 [RELEASE.md](RELEASE.md#验证更新流程) 验签并模拟升级。缺少升级包或签名、验签失败或模拟升级失败时，暂停发布。更新私钥不得上传。
- 发布为 GitHub 最新正式版后，用支持在线升级的旧版应用副本验证检查更新、下载、验签和安装，确认重启后显示新版本。

## 工程检查

- 领域计算使用 MIDI 数值和原始 Hz，音名仅用于显示。使用单调时间戳，缺帧不能算作持续发声。口琴改动覆盖吹吸、推键、重复音和末孔两种配置。
- 麦克风由用户主动启用。处理取消、授权拒绝和页面退出，只有用户明确保存时才持久化录音。自动化使用模拟输入。
- 数据库和备份格式独立于应用版本。改动结构时保留旧记录，补充迁移测试。界面变化检查 1220×806 与 940×660。
- 提交前运行 npm run check 与 npm run check:public。涉及前端时另跑 npm run test:ui 和对应专项。桌面改动用 npm run mac:build 和 bash scripts/verify-mac.sh 验证。
- 保留锁文件及第三方声明。禁止提交个人曲谱和录音、凭证、模型权重、测试产物和构建目录。

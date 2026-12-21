# ScoreAlong（循谱） 工程约定

先读 README.md、[开发与贡献规范](CONTRIBUTING.md)、docs/development.md 和 licenses/SOURCES.md。开发与测试仅使用本项目和隔离的模拟数据。

## Git 协作

- 开始前用 `git status -sb` 和 `git remote -v` 核对分支、已有改动和主仓库。新任务从最新主线创建 `类型/英文短语` 短期分支。已有其他任务时用独立工作树，保留原分支和未提交内容。
- 一次提交只处理一个问题，按路径或差异块暂存，检查 `git diff --cached --check` 和 `git diff --cached`。提交与 PR 标题用 `类型(范围): 动作和结果`，例如 `fix(notation): 修复跨行延音线断开`。
- 推送工作分支，向 `chengjie/score-along:main` 提 PR。核对最新的 `verify`、`browser` 均通过并解决评审意见后，默认 Squash and merge。不要直接推送主线或改写已发布标签。
- 交付时分别说明已验证、未验证、已提交、已推送和仍留在本地的改动。提交、推送、合并和发布按本次任务的授权范围执行。

## 工程检查

- 领域计算使用 MIDI 数值和原始 Hz，音名仅用于显示。使用单调时间戳，缺帧不能算作持续发声。口琴改动覆盖吹吸、推键、重复音和末孔两种配置。
- 麦克风由用户主动启用。处理取消、授权拒绝和页面退出，只有用户明确保存时才持久化录音。自动化使用模拟输入。
- 数据库和备份格式独立于应用版本。改动结构时保留旧记录，补充迁移测试。界面变化检查 1220×806 与 940×660。
- 提交前运行 npm run check 与 npm run check:public。涉及前端时另跑 npm run test:ui 和对应专项。桌面改动用 npm run mac:build 和 bash scripts/verify-mac.sh 验证。
- 保留锁文件及第三方声明。禁止提交个人曲谱和录音、凭证、模型权重、测试产物和构建目录。
